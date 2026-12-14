/**
 * Day-1 probes in the hourly job (Phases 1d and 1e, docs/verified.md). Deleted in Phase 2.
 *
 * heartbeat: one FAULTLINE_HOURLY line, proving the install's functions run and their output
 *   reaches `forge logs`; lists the site's space keys and types (no names).
 * selfTest: development only; each test runs once (KVS flag; a reinstall wipes storage):
 *   selftest-1 A. does Jira deliver product events to this install? Links two PLAT work items that
 *      have no links (Relates, same space: never a comment), then removes the link. If events
 *      arrive, the issue-link trigger logs FAULTLINE_PROBE_TRIGGER. (13 Dec: yes.)
 *   selftest-1 B. best effort: does the site list Faultline's UI modules? (13 Dec: no scope.)
 *   selftest-2 S1. what does the seeded data hold? collect + analyse per software space, as the
 *      app, logged as counts, work item keys and risks only (FAULTLINE_S1).
 *   selftest-3 S1b. who wrote the seeded comments? Author account types and how many threads
 *      have two or more human authors, in MOBL and MC (FAULTLINE_S1B, counts only).
 */
import api, { route, getAppContext } from '@forge/api';
import { store } from './data/cache.js';
import { forgeClient } from './data/client.js';
import { collect } from './data/collect.js';
import { analyse } from './engine/faultline.js';
import { mentionsIn, isFaultlineComment } from './data/jira.js';

const APP = 'bc746c7d-ea02-4923-90db-b8e49ec83118';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const short = (e) => String(e?.message ?? e).slice(0, 200);

export async function heartbeat(extra = {}) {
  const line = { at: new Date().toISOString(), node: process.version, ...extra };
  try {
    const res = await api.asApp().requestJira(route`/rest/api/3/project/search?maxResults=50`);
    const body = await res.json().catch(() => ({}));
    if (res.ok) line.spaces = (body.values ?? []).map((p) => ({ key: p.key, type: p.projectTypeKey, style: p.style }));
    else line.error = `Jira ${res.status}`;
  } catch (e) {
    line.error = short(e);
  }
  console.log(`FAULTLINE_HOURLY ${JSON.stringify(line)}`);
}

function environmentType() {
  try { return getAppContext()?.environmentType ?? null; } catch { return null; }
}

/** Runs each test id once, and only in the development environment. */
async function once(id, fn) {
  if (await store.get(id)) return;
  await store.set(id, new Date().toISOString()).catch(() => {});
  await fn();
}

export async function selfTest(cloudId) {
  if (environmentType() !== 'DEVELOPMENT') return;
  await once('selftest-1', async () => {
    const out = { id: 'selftest-1', at: new Date().toISOString() };
    try { out.events = await eventTest(); } catch (e) { out.events = { error: short(e) }; }
    try { out.modules = await moduleTest(cloudId); } catch (e) { out.modules = { error: short(e) }; }
    console.log(`FAULTLINE_SELFTEST ${JSON.stringify(out)}`);
  });
  await once('selftest-2', s1Test);
  await once('selftest-3', talkTest);
}

/** S1b: is the seeded conversation written by people, or by an app? Counts only. */
async function talkTest() {
  const found = await jira(route`/rest/api/3/search/jql`, {
    method: 'POST',
    body: JSON.stringify({ jql: 'project in (MOBL, MC) AND issueLinkType is not EMPTY ORDER BY updated DESC', fields: ['summary'], maxResults: 40 }),
  });
  const keys = (found.body.issues ?? []).map((i) => i.key);
  const byType = {};
  const humans = new Set();
  let comments = 0; let threads = 0; let twoHumans = 0; let humanMentions = 0; let faultline = 0;
  for (const key of keys) {
    const res = await jira(route`/rest/api/3/issue/${key}/comment?maxResults=100`);
    const list = res.body.comments ?? [];
    if (!list.length) continue;
    threads++;
    const here = new Set();
    for (const c of list) {
      comments++;
      const type = c.author?.accountType ?? 'none';
      byType[type] = (byType[type] ?? 0) + 1;
      if (isFaultlineComment(c)) faultline++;
      if (type === 'atlassian' && c.author?.accountId) {
        here.add(c.author.accountId);
        humans.add(c.author.accountId);
        for (const m of mentionsIn(c.body)) if (m !== c.author.accountId) humanMentions++;
      }
    }
    if (here.size >= 2) twoHumans++;
  }
  console.log(`FAULTLINE_S1B ${JSON.stringify({ searched: keys.length, threads, comments, byType, faultline, humanAuthors: humans.size, threadsWithTwoHumans: twoHumans, humanMentions })}`);
}

/** S1: what Faultline finds on the seeded data, per software space, as the page would see it. */
async function s1Test() {
  const projects = await jira(route`/rest/api/3/project/search?maxResults=50&typeKey=software`);
  const keys = (projects.body.values ?? []).map((p) => p.key).filter((k) => /^[A-Z][A-Z0-9_]+$/.test(k));
  const budget = { seed: 60, people: 25, egoPerPerson: 10, threads: 150, ms: 60000 };
  for (const key of keys.slice(0, 8)) {
    const t0 = Date.now();
    const line = { space: key };
    try {
      const jql = `project = ${key} AND issueLinkType is not EMPTY AND statusCategory != Done ORDER BY duedate ASC`;
      const { snapshot, notes, stats } = await collect({ client: forgeClient('app'), jql, budget });
      const r = analyse(snapshot);
      const cross = r.requirements.filter((q) => q.crossTeam);
      Object.assign(line, {
        ms: Date.now() - t0,
        stats,
        people: snapshot.people.length,
        agents: snapshot.people.filter((p) => p.kind === 'agent').length,
        unassigned: snapshot.workItems.filter((w) => !w.assignee).length,
        links: snapshot.links.length,
        dependencies: r.requirements.length,
        crossTeam: cross.length,
        open: r.faultLines.filter((f) => f.risk >= 30).length,
        high: r.faultLines.filter((f) => f.risk >= 70).length,
        congruence: r.congruence,
        top: r.faultLines.slice(0, 5).map((f) => ({ from: f.from, to: f.to, risk: f.risk, state: f.state, cross: f.crossTeam, broker: !!f.broker })),
        notes: notes.length,
      });
      line.verdict = line.high >= 1 && line.crossTeam >= 3 ? 'GOOD' : line.dependencies ? 'PARTIAL' : 'EMPTY';
    } catch (e) {
      Object.assign(line, { ms: Date.now() - t0, error: short(e) });
    }
    console.log(`FAULTLINE_S1 ${JSON.stringify(line)}`);
  }
}

async function jira(path, init) {
  const res = await api.asApp().requestJira(path, {
    ...init,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  });
  const body = res.status === 204 ? {} : await res.json().catch(() => ({}));
  return { status: res.status, body };
}

async function eventTest() {
  const found = await jira(route`/rest/api/3/search/jql`, {
    method: 'POST',
    body: JSON.stringify({ jql: 'project = PLAT AND issueLinkType is EMPTY AND statusCategory != Done ORDER BY created DESC', fields: ['summary'], maxResults: 2 }),
  });
  const keys = (found.body.issues ?? []).map((i) => i.key);
  if (keys.length < 2) return { skipped: `found ${keys.length} unlinked PLAT work items (search ${found.status})` };
  const types = await jira(route`/rest/api/3/issueLinkType`);
  const type = (types.body.issueLinkTypes ?? []).find((t) => /relat/i.test(t.name)) ?? (types.body.issueLinkTypes ?? []).find((t) => !/block|depend/i.test(t.name));
  if (!type) return { skipped: `no Relates-style link type (types ${types.status})` };
  const [a, b] = keys;
  const made = await jira(route`/rest/api/3/issueLink`, {
    method: 'POST',
    body: JSON.stringify({ type: { name: type.name }, inwardIssue: { key: a }, outwardIssue: { key: b } }),
  });
  const result = { from: a, to: b, type: type.name, created: made.status };
  await sleep(20000); // long enough for the trigger to see it
  const issue = await jira(route`/rest/api/3/issue/${a}?fields=issuelinks`);
  const link = (issue.body.fields?.issuelinks ?? []).find((l) => (l.outwardIssue?.key ?? l.inwardIssue?.key) === b);
  result.deleted = link ? (await jira(route`/rest/api/3/issueLink/${link.id}`, { method: 'DELETE' })).status : 'link not found';
  return result;
}

async function moduleTest(cloudId) {
  if (!cloudId) return { error: 'no cloudId in the scheduled trigger event' };
  const query = `query faultline_extensions($contextIds: [ID!]!) {
    extensionContexts(contextIds: $contextIds) {
      page: extensionsByType(type: "jira:projectPage") { id }
      panel: extensionsByType(type: "jira:issuePanel") { id }
      agent: extensionsByType(type: "rovo:agent") { id }
    } }`;
  const res = await api.asApp().requestGraph(query, { contextIds: [`ari:cloud:jira::site/${cloudId}`] });
  const body = await res.json().catch(() => ({}));
  if (body.errors?.length) return { status: res.status, error: short(body.errors[0].message) };
  const ctx = body.data?.extensionContexts?.[0] ?? {};
  const count = (list) => ({ all: (list ?? []).length, faultline: (list ?? []).filter((x) => String(x.id).includes(APP)).length });
  return { status: res.status, page: count(ctx.page), panel: count(ctx.panel), agent: count(ctx.agent) };
}
