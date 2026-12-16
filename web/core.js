/**
 * The public site's server: the same Faultline code that runs inside Jira, pointed at the demo
 * Jira site through one account, behind four endpoints. Framework-free: each handler takes plain
 * input and returns { status, body, cache }, so tests and the local dev server call it directly
 * and web/vercel.js adapts it to Vercel functions.
 *
 *   space(query)  GET  /api/space?key=NWPAY[&force=1]   the space page view (live, as the demo account)
 *   item(query)   GET  /api/item?key=NWPAY-3[&fresh=1]  one work item: fields, comments, Faultline panel
 *   bridge(body)  POST /api/bridge {from,to,passcode}   opens a real bridge (passcode-gated)
 *   chat(body)    POST /api/chat {messages,space}       the Broker: Gemini + Faultline's read tools
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { spaceView, epicView, issueView, openBridgeView, itemSnapshot, checkKey, checkProject } from '../src/service.js';
import { viewFilter, hasFilter } from '../src/window.js';
import { SAMPLE_UNFILTERED } from '../src/actions/index.js';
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
      const res = await openBridgeView({ from, to, cloudId: null }, deps(client()));
      if (!res.ok) return { status: 200, body: { ok: false, message: res.message } };
      logLine('FAULTLINE_WEB_BRIDGE', { from, to, already: !!res.already });
      const b = res.bridge;
      return { status: 200, body: { ok: true, already: !!res.already, bridge: { from: b.from, to: b.to, status: b.status, openedAt: b.openedAt } } };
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

  return { config, space, item, bridge, chat };
}
