/**
 * Day-1 probes in the hourly job (Phases 1d and 1e, docs/verified.md). Deleted in Phase 2.
 *
 * heartbeat: one FAULTLINE_HOURLY line, proving the install's functions run and their output
 *   reaches `forge logs`; lists the site's space keys and types (no names).
 * selfTest (once per SELFTEST_ID; a reinstall wipes storage, so it runs again):
 *   A. does Jira deliver product events to this install? Links two PLAT work items that have no
 *      links (Relates, same space: never a comment), then removes the link. If events arrive, the
 *      issue-link trigger logs FAULTLINE_PROBE_TRIGGER.
 *   B. best effort: does the site list Faultline's UI modules? (GraphQL gateway, as the app)
 */
import api, { route } from '@forge/api';
import { store } from './data/cache.js';

const APP = 'bc746c7d-ea02-4923-90db-b8e49ec83118';
const SELFTEST_ID = 'selftest-1';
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

export async function selfTest(cloudId) {
  if (await store.get(SELFTEST_ID)) return;
  await store.set(SELFTEST_ID, new Date().toISOString()).catch(() => {});
  const out = { id: SELFTEST_ID, at: new Date().toISOString() };
  try { out.events = await eventTest(); } catch (e) { out.events = { error: short(e) }; }
  try { out.modules = await moduleTest(cloudId); } catch (e) { out.modules = { error: short(e) }; }
  console.log(`FAULTLINE_SELFTEST ${JSON.stringify(out)}`);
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
