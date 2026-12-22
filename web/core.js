/**
 * The public site's server: the same Faultline code that runs inside Jira, pointed at the demo
 * Jira site through one account, behind five endpoints. Framework-free: each handler takes plain
 * input and returns { status, body, cache }, so tests and the local dev server call it directly
 * and web/vercel.js adapts it to Vercel functions.
 *
 *   space(query)  GET  /api/space?key=NWPAY[&force=1][&sprint=current]  the space page view (live, as the demo account)
 *   item(query)   GET  /api/item?key=NWPAY-3[&fresh=1]  one work item: fields, comments, Faultline panel
 *   bridge(body)  POST /api/bridge {from,to,passcode[,agenda]}  opens a real bridge (passcode-gated)
 *   chat(body)    POST /api/chat {messages,space}       the Broker: Gemini + Faultline's read tools
 *   tool(query)   GET  /api/tool?name=find-fault-lines&projectKey=NWPAY…  one read action, run directly
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { spaceView, epicView, issueView, openBridgeView, itemSnapshot, checkKey, checkProject } from '../src/service.js';
import { viewFilter, hasFilter } from '../src/window.js';
import { SAMPLE_UNFILTERED, isMine } from '../src/actions/index.js';
import { BUDGETS } from '../src/data/collect.js';
import { getComments, linksOf, isFaultlineComment } from '../src/data/jira.js';
import { faultLinesAnswer, coordinationAnswer, consultAnswer } from '../src/actions/answers.js';
import { isSample, sampleFaultLines, sampleCoordination, sampleConsult } from '../src/actions/sample.js';
import { scrub, logLine } from '../src/log.js';
import { readConfig, jiraReady, projectOf } from './config.js';
import { requestClient } from './client.js';
import { jiraKv } from './jira-kv.js';
import { commentText } from './adf.js';
import { limiter } from './limits.js';
import { runChat, sitePrompt, ChatError } from './gemini.js';

const upper = (x) => String(x ?? '').trim().toUpperCase();
const MAX_MESSAGE = 500;
const MAX_TURNS = 8;

/**
 * The read actions the tool console runs, by their Rovo action key, with the inputs each takes.
 * open-bridge is left out on purpose: it writes, and runs only after a person confirms.
 */
const CONSOLE_TOOLS = {
  'find-fault-lines': { fn: 'find_fault_lines', inputs: ['projectKey', 'scope', 'sprint', 'epic', 'dataset'] },
  'check-coordination': { fn: 'check_coordination', inputs: ['issueKey', 'dataset'] },
  'who-to-talk-to': { fn: 'who_to_talk_to', inputs: ['issueKey', 'dataset'] },
};
const MAX_INPUT = 100;

class Refusal extends Error {
  constructor(status, message, extra = {}) { super(message); this.status = status; this.extra = extra; }
}
const refuse = (status, message, extra) => { throw new Refusal(status, message, extra); };

const sameSecret = (given, expected) => {
  const h = (s) => createHash('sha256').update(String(s ?? '')).digest();
  return timingSafeEqual(h(given), h(expected)) && String(given ?? '').length > 0;
};

export function createApi({ env = process.env, fetchImpl = fetch, prompt = '', now = () => Date.now() } = {}) {
  const config = readConfig(env);
  const limits = {
    force: limiter({ max: 6, windowMs: 60_000, now }),
    chat: limiter({ max: 8, windowMs: 60_000, now }),
    chatHour: limiter({ max: 40, windowMs: 3_600_000, now }),
    chatAll: limiter({ max: 400, windowMs: 3_600_000, now }),
    bridge: limiter({ max: 10, windowMs: 3_600_000, now }),
    tool: limiter({ max: 20, windowMs: 60_000, now }),
  };
  const modelHealth = new Map(); // Gemini models that were overloaded lately are tried last
  const client = () => requestClient(config, { fetchImpl });
  const deps = (c) => ({ client: c, kv: jiraKv(c, { now }), twg: null });
  const live = (space) => ({ space, spaces: config.spaces, jiraSite: config.site, writes: !!config.passcode });

  const needJira = () => { if (!jiraReady(config)) refuse(503, "The live site isn't connected to Jira yet.", { notConnected: true }); };
  const allowSpace = (pk) => {
    checkProject(pk);
    if (!config.spaces.includes(pk)) refuse(404, `${pk} isn't one of the spaces on this demo site (${config.spaces.join(', ')}).`);
    return pk;
  };
  const validKey = (raw) => {
    const key = upper(raw);
    try { checkKey(key); } catch (e) { refuse(400, e.message); }
    return key;
  };
  const allowKey = (raw) => {
    const key = validKey(raw);
    allowSpace(projectOf(key));
    return key;
  };

  /** Turns anything thrown into the answer the page shows. Jira's status is kept for its wording. */
  const fail = (where, e) => {
    if (e instanceof Refusal) return { status: e.status, body: { error: e.message, ...e.extra } };
    if (e instanceof ChatError) return { status: e.status, body: { error: e.message } };
    if (e?.timeout || e?.name === 'TimeoutError') {
      return { status: 504, body: { error: 'Jira took too long to answer. Trying again usually works.', timeout: true } };
    }
    if (/^Give a /.test(e?.message ?? '')) return { status: 400, body: { error: e.message } };
    // A work item, space or epic that doesn't exist (or that the demo account can't see): a plain refusal.
    if (e?.notFound) return { status: 404, body: { error: e.message, notFound: true } };
    logLine('FAULTLINE_WEB_ERROR', { where, status: e?.status ?? null, message: scrub(e?.message ?? e) }, 'error');
    if (e?.status === 401) return { status: 502, body: { error: "Jira rejected the public site's credentials.", status: 401 } };
    if (e?.status) return { status: 502, body: { error: `Jira answered ${e.status}.`, status: e.status } };
    return { status: 500, body: { error: 'Something went wrong on the Faultline server.' } };
  };

  async function space(query = {}, ip = 'unknown') {
    try {
      needJira();
      const asked = query.key ? allowSpace(upper(query.key)) : null;
      const force = query.force === '1' || query.force === true;
      if (force && !limits.force.take(ip)) refuse(429, 'Refreshed a moment ago. Wait a minute, then try again.');
      // A sprint view (current, next, backlog): anything else is refused ("Give a …") before JQL.
      // Only the asked or default space: an empty sprint is an answer, not a reason to try another.
      const filter = viewFilter({ sprint: query.sprint });
      if (hasFilter(filter)) {
        const pk = asked ?? config.defaultSpace ?? config.spaces[0];
        const view = await spaceView({ projectKey: pk, cloudId: null, accountId: null, force: true, filter },
          { ...deps(client()), budget: BUDGETS.page, nowMs: now() });
        return { status: 200, body: { ...view, live: live(pk) }, cache: force ? 'none' : 'short' };
      }
      // No space named: the preferred one, else the first in the list that has dependencies.
      const order = asked ? [asked] : [...new Set([config.defaultSpace, ...config.spaces].filter(Boolean))];
      let empty = null;
      let lastError = null;
      const c = client(); // one client per request: the site's settings are read once, not per space tried
      for (const pk of order) {
        try {
          const view = await spaceView({ projectKey: pk, cloudId: null, accountId: null, force: true },
            { ...deps(c), budget: BUDGETS.page, nowMs: now() });
          const body = { ...view, live: live(pk) };
          if (asked || view.requirements > 0 || pk === config.defaultSpace) return { status: 200, body, cache: force ? 'none' : 'short' };
          empty ??= body;
        } catch (e) {
          // A listed space that doesn't exist on the site (yet) is skipped when none was asked for.
          // spaceView says so with notFound (Jira's search returns no issues for a missing space);
          // older sites refused the search with a 400.
          if (asked || !(e?.notFound || e?.status === 400)) throw e;
          lastError = e;
        }
      }
      if (empty) return { status: 200, body: empty, cache: 'short' };
      throw lastError ?? new Refusal(404, 'None of the listed spaces exist on the demo site.');
    } catch (e) {
      return fail('space', e);
    }
  }

  async function item(query = {}) {
    try {
      needJira();
      const key = allowKey(query.key);
      const c = client();
      const fields = 'summary,assignee,reporter,status,duedate,priority,project,issuelinks';
      const [view, issue, comments] = await Promise.all([
        issueView({ key, cloudId: null }, deps(c)),
        c.get(`/rest/api/3/issue/${encodeURIComponent(key)}?fields=${fields}`),
        getComments(c, key),
      ]).catch((e) => {
        // Jira answers 404 for a work item that doesn't exist or that the demo account can't see.
        if (e?.notFound || e?.status === 404) refuse(404, `${key} doesn't exist, or you can't see it.`, { notFound: true });
        throw e;
      });
      const f = issue.fields ?? {};
      const summaryOf = new Map((f.issuelinks ?? []).flatMap((l) => [l.inwardIssue, l.outwardIssue]).filter(Boolean)
        .map((i) => [i.key, i.fields?.summary ?? null]));
      const links = linksOf({ key, fields: f }).filter((l) => l.type === 'blocks');
      const side = (k) => ({ key: k, summary: summaryOf.get(k) ?? null });
      const touches = (x) => x.from === key || x.to === key;
      // Mentions can be stored without their text: name them from the people this item shows.
      const names = new Map([...comments.map((cm) => cm.author), f.assignee, f.reporter]
        .filter((p) => p?.accountId && p.displayName).map((p) => [p.accountId, p.displayName]));
      return {
        status: 200,
        cache: query.fresh === '1' ? 'none' : 'item',
        body: {
          key,
          url: `${config.site}/browse/${key}`,
          summary: f.summary ?? key,
          space: f.project?.name ?? projectOf(key),
          status: f.status?.name ?? null,
          assignee: f.assignee?.displayName ?? 'Unassigned',
          due: f.duedate ?? null,
          priority: f.priority?.name ?? null,
          blockedBy: links.filter((l) => l.to === key).map((l) => side(l.from)),
          blocks: links.filter((l) => l.from === key).map((l) => side(l.to)),
          comments: [...comments]
            .sort((a, b) => Date.parse(a.created) - Date.parse(b.created))
            .slice(-8)
            .map((cm) => ({
              author: cm.author?.displayName ?? 'Someone',
              app: cm.author?.accountType === 'app',
              faultline: isFaultlineComment(cm),
              at: cm.created,
              text: commentText(cm.body, 600, names),
            })),
          faultLines: view.faultLines,
          covered: (view.covered ?? []).filter(touches),
          bridges: view.bridges ?? [],
          notes: view.notes ?? [],
          live: live(projectOf(key)),
        },
      };
    } catch (e) {
      return fail('item', e);
    }
  }

  async function bridge(body = {}, ip = 'unknown') {
    try {
      needJira();
      if (!config.passcode) refuse(403, 'Opening bridges from the public site is switched off.');
      if (!limits.bridge.take(ip)) refuse(429, 'Too many tries from here. Wait a while, then try again.');
      if (!sameSecret(body.passcode, config.passcode)) refuse(401, 'That passcode is not right.', { passcode: true });
      // Dependencies cross spaces, so one side may live outside the demo spaces. One side must be
      // on the allowlist, and openBridgeView posts only for a real open dependency between the two.
      const from = validKey(body.from);
      const to = validKey(body.to);
      if (!config.spaces.includes(projectOf(from)) && !config.spaces.includes(projectOf(to))) allowSpace(projectOf(to));
      // What the two owners need to settle: posted in both comments as "To settle" (cleaned in bridge.js).
      const agenda = typeof body.agenda === 'string' ? body.agenda.slice(0, 400) : null;
      const res = await openBridgeView({ from, to, cloudId: null, agenda }, deps(client()));
      if (!res.ok) return { status: 200, body: { ok: false, message: res.message } };
      logLine('FAULTLINE_WEB_BRIDGE', { from, to, already: !!res.already });
      const b = res.bridge;
      return {
        status: 200,
        body: { ok: true, already: !!res.already, bridge: { from: b.from, to: b.to, status: b.status, openedAt: b.openedAt, ...(b.agenda ? { agenda: b.agenda } : {}) } },
      };
    } catch (e) {
      return fail('bridge', e);
    }
  }

  /** The Broker's tools: the same code as the Rovo actions, on the demo site or the sample org. */
  const toolsFor = (space) => ({
    // sprint (current, next, backlog) and epic narrow the view, as in the Rovo action; anything else
    // is refused by viewFilter ("Give a …") before it reaches JQL.
    async find_fault_lines({ projectKey, dataset, sprint, epic } = {}) {
      const filter = viewFilter({ sprint, epic });
      if (isSample({ dataset })) {
        const answer = sampleFaultLines();
        return hasFilter(filter) ? { ...answer, notes: [...answer.notes, SAMPLE_UNFILTERED] } : answer;
      }
      const d = { ...deps(client()), budget: BUDGETS.action, nowMs: now() };
      if (filter.epic && !projectKey) {
        allowKey(filter.epic); // an epic names its own space, which must be one of the demo spaces
        return faultLinesAnswer(await epicView({ cloudId: null, accountId: null, force: true, filter }, d));
      }
      const pk = allowSpace(upper(projectKey || space));
      const view = await spaceView({ projectKey: pk, cloudId: null, accountId: null, force: true, filter }, d);
      return faultLinesAnswer(view, { space: pk });
    },
    async check_coordination({ issueKey, dataset } = {}) {
      if (isSample({ dataset })) return sampleCoordination(issueKey);
      const key = allowKey(issueKey);
      const { snapshot, notes } = await itemSnapshot({ key, cloudId: null }, { client: client(), twg: null });
      return { ...coordinationAnswer(snapshot, key), notes };
    },
    async who_to_talk_to({ issueKey, dataset } = {}) {
      if (isSample({ dataset })) return sampleConsult(issueKey);
      const key = allowKey(issueKey);
      const { snapshot, notes } = await itemSnapshot({ key, cloudId: null }, { client: client(), twg: null });
      return { ...consultAnswer(snapshot, key), notes };
    },
  });

  async function chat(body = {}, ip = 'unknown') {
    try {
      if (!config.gemini.key) refuse(503, "The Broker isn't connected on this site yet.");
      const messages = Array.isArray(body.messages) ? body.messages : [];
      const history = messages
        .filter((m) => m && (m.role === 'user' || m.role === 'model') && typeof m.text === 'string' && m.text.trim())
        .slice(-MAX_TURNS)
        .map((m) => ({ role: m.role, text: m.text.trim().slice(0, m.role === 'user' ? MAX_MESSAGE : 2000) }));
      if (!history.length || history.at(-1).role !== 'user') refuse(400, 'Ask the Broker a question.');
      if (messages.at(-1)?.text?.length > MAX_MESSAGE) refuse(400, `Keep questions under ${MAX_MESSAGE} characters.`);
      if (!limits.chat.take(ip) || !limits.chatHour.take(ip)) refuse(429, "You're asking quickly. Wait a minute, then ask again.");
      if (!limits.chatAll.take()) refuse(429, 'The Broker has answered a lot this hour. Try again later.');
      const space = config.spaces.includes(upper(body.space)) ? upper(body.space) : (config.defaultSpace ?? config.spaces[0]);
      const started = now();
      const out = await runChat({
        key: config.gemini.key,
        models: config.gemini.models,
        health: modelHealth,
        system: sitePrompt(prompt, { space, spaces: config.spaces }),
        history,
        tools: toolsFor(space),
        fetchImpl,
        now,
      });
      logLine('FAULTLINE_WEB_CHAT', { ms: now() - started, model: out.model, tools: out.used.map((u) => u.name) });
      return { status: 200, body: out };
    } catch (e) {
      return fail('chat', e);
    }
  }

  /**
   * The tool console: one read action run directly, with the inputs given, so a visitor sees what
   * the Broker sees. The sample dataset needs no Jira. open-bridge is refused: it writes.
   */
  async function tool(query = {}, ip = 'unknown') {
    try {
      const name = String(query.name ?? '').trim().toLowerCase();
      if (name === 'open-bridge') {
        refuse(400, 'open-bridge writes to Jira and runs only after a person confirms, so it isn\'t in the console. Use "Open a bridge" on a fault line instead.');
      }
      const spec = Object.hasOwn(CONSOLE_TOOLS, name) ? CONSOLE_TOOLS[name] : null;
      if (!spec) refuse(400, `There is no tool called ${name.slice(0, 40) || '(none)'}. Use find-fault-lines, check-coordination or who-to-talk-to.`);
      if (!limits.tool.take(ip)) refuse(429, "You're running tools quickly. Wait a minute, then try again.");
      // Only this tool's inputs, and only the ones given: an empty field is left out.
      const input = {};
      for (const k of spec.inputs) {
        const v = typeof query[k] === 'string' ? query[k].trim().slice(0, MAX_INPUT) : '';
        if (v) input[k] = v;
      }
      const sample = isSample(input);
      if (!sample && isMine(input)) refuse(400, 'There is no "my work" on the public site: every visitor reads Jira as the same demo account. Leave scope empty to read a space.');
      delete input.scope; // anything but "mine" means a space, as in the Rovo action; the sample is all of one org
      // No work item open here for the action to fall back on, as there is in Jira.
      if (spec.inputs.includes('issueKey') && !input.issueKey) refuse(400, 'Give a work item key, for example NWPAY-3 (or PAY-142 in the sample).');
      if (!sample) needJira();
      const space = config.spaces.includes(upper(query.space)) ? upper(query.space) : (config.defaultSpace ?? config.spaces[0]);
      const started = now();
      let result;
      try {
        result = await toolsFor(space)[spec.fn](input);
      } catch (e) {
        // A key that isn't in the sample org is a missing work item too, not a server fault.
        if (sample && /is not in the sample org/.test(e?.message ?? '')) refuse(404, e.message, { notFound: true });
        throw e;
      }
      const ms = now() - started;
      logLine('FAULTLINE_WEB_TOOL', { tool: name, ms, sample });
      return { status: 200, cache: 'short', body: { tool: name, input, result, ms } };
    } catch (e) {
      return fail('tool', e);
    }
  }

  return { config, space, item, bridge, chat, tool };
}
