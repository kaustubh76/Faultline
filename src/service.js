/**
 * Orchestration shared by resolvers, Rovo actions and the hourly job.
 *
 * Privacy (WP3): everything Faultline shows a person is read from Jira AS that person
 * (api.asUser), and anything kept for them is kept under their account id. Nothing computed
 * for one person is ever served to another, so Faultline shows you only what you can see.
 *  - work item panel: computed live (small scope);
 *  - space page and find-fault-lines: computed live per viewer, kept 15 minutes per viewer;
 *  - bridges: one record each (bridge:<from>__<to>); the hourly job follows them up as the app
 *    and only ever posts the one nudge comment.
 *
 * Every function takes optional dependencies ({ client, kv, twg }) so tests can run it
 * without Forge.
 */
import { forgeClient } from './data/client.js';
import { collect, BUDGETS } from './data/collect.js';
import { twgEnricher } from './data/twg.js';
import { store, MINUTES } from './data/cache.js';
import { getComments, addComment, ISSUE_KEY, PROJECT_KEY } from './data/jira.js';
import { analyse, congruenceTrend } from './engine/faultline.js';
import { evaluateBridge, nudgeComment } from './engine/bridges.js';
import { openBridge as postBridge } from './bridge.js';
import { summarise } from './summary.js';

export { summarise };

export const VIEW_TTL_MS = 15 * 60 * 1000;
const viewKey = (pk, accountId) => `space:${pk}:${accountId}`;
const bridgeKey = (from, to) => `bridge:${from}__${to}`;

export function checkKey(key) { if (!ISSUE_KEY.test(key)) throw new Error('Give a work item key, for example PAY-142.'); return key; }
export function checkProject(pk) { if (!PROJECT_KEY.test(pk)) throw new Error('Give a Jira space key, for example PAY.'); return pk; }

/** A fresh Teamwork Graph enricher per request, as the user, with no shared cache. */
const enricher = (cloudId) => twgEnricher({ cloudId });
const merge = (notes, twg) => [...new Set([...notes, ...(twg?.notes ?? [])])];
const bridgeSummary = (b) => ({ from: b.from, to: b.to, status: b.status, openedAt: b.openedAt, connectedAt: b.connectedAt ?? null });

/** Work item panel: live, small scope, as the user. */
export async function issueView({ key, cloudId }, { client = forgeClient('user'), kv = store, twg = enricher(cloudId) } = {}) {
  checkKey(key);
  const { snapshot, notes } = await collect({ client, jql: `key = ${key}`, twg, budget: BUDGETS.panel });
  const result = analyse(snapshot);
  const mine = result.faultLines.filter((f) => f.from === key || f.to === key);
  const deps = result.requirements.filter((r) => r.from === key || r.to === key);
  const bridges = await Promise.all(deps.map((r) => kv.get(bridgeKey(r.from, r.to))));
  return {
    ...summarise(snapshot, { ...result, faultLines: mine }, merge(notes, twg)),
    key,
    dependencies: deps.length,
    bridges: bridges.filter(Boolean).map(bridgeSummary),
  };
}

/** One work item and its dependencies, as the user (Rovo actions and MCP tools). */
export async function itemSnapshot({ key, cloudId }, { client = forgeClient('user'), twg = enricher(cloudId), budget = BUDGETS.action } = {}) {
  checkKey(key);
  const { snapshot, notes } = await collect({ client, jql: `key = ${key}`, twg, budget });
  return { snapshot, notes: merge(notes, twg) };
}

/**
 * Space page and find-fault-lines: as the viewer. A result less than 15 minutes old is kept
 * for that viewer only (space:<key>:<accountId>, with a KVS expiry); Refresh forces a new read.
 */
export async function spaceView({ projectKey, cloudId, accountId = null, force = false },
  { client = forgeClient('user'), kv = store, twg = enricher(cloudId), budget = BUDGETS.page, nowMs = Date.now() } = {}) {
  checkProject(projectKey);
  const key = accountId ? viewKey(projectKey, accountId) : null;
  if (key && !force) {
    const kept = await kv.get(key);
    if (kept && nowMs - Date.parse(kept.computedAt) < VIEW_TTL_MS) return { ...kept, cached: true, bridges: await bridgesFor(kept, kv) };
  }
  const jql = `project = ${projectKey} AND issueLinkType is not EMPTY AND statusCategory != Done ORDER BY duedate ASC`;
  const { snapshot, notes, stats } = await collect({ client, jql, twg, budget });
  const view = summarise(snapshot, analyse(snapshot), merge(notes, twg), { stats, source: 'live', computedAt: new Date(nowMs).toISOString(), trend: congruenceTrend(snapshot, { now: new Date(nowMs).toISOString() }) });
  if (key) await kv.set(key, view, MINUTES(15)).catch(() => {});
  return { ...view, cached: false, bridges: await bridgesFor(view, kv) };
}

/** Open a bridge as the user and keep its record for the follow-up loop. */
export async function openBridgeView({ from, to, cloudId }, { client = forgeClient('user'), kv = store, twg = enricher(cloudId) } = {}) {
  checkKey(from); checkKey(to);
  const { snapshot } = await collect({ client, jql: `key in (${from},${to})`, twg, budget: BUDGETS.panel });
  const fault = analyse(snapshot).requirements.find((r) => r.from === from && r.to === to);
  if (!fault) return { ok: false, message: `No open dependency from ${from} to ${to}.` };
  const existing = await kv.get(bridgeKey(from, to));
  if (existing && existing.status !== 'stale') return { ok: true, already: true, bridge: existing };
  const bridge = await postBridge(client, snapshot, fault);
  await kv.set(bridgeKey(from, to), bridge);
  return { ok: true, bridge };
}

/** The stored bridges for the dependencies in a view (targeted reads, at most 60). */
async function bridgesFor(view, kv) {
  const keys = [...view.faultLines, ...(view.covered ?? [])].map((f) => bridgeKey(f.from, f.to));
  const found = await Promise.all([...new Set(keys)].slice(0, 60).map((k) => kv.get(k)));
  return found.filter(Boolean).map(bridgeSummary);
}

/**
 * Hourly: has each open bridge connected? Nudge once after 48 h; go quiet after 7 days.
 * Bridges are listed by key prefix: there is no shared list to lose an update from.
 */
export async function checkBridges(nowMs = Date.now(), { client = forgeClient('app'), kv = store } = {}) {
  const report = [];
  for (const bridge of await kv.list('bridge:')) {
    if (!bridge?.from || !bridge?.to || (bridge.status !== 'open' && bridge.status !== 'nudged')) continue;
    const comments = [
      ...(await getComments(client, bridge.from).catch(() => [])),
      ...(await getComments(client, bridge.to).catch(() => [])),
    ];
    const next = evaluateBridge(bridge, comments, nowMs);
    if (next.action === 'nudge') await addComment(client, bridge.to, nudgeComment(bridge, bridge.names ?? {})).catch(() => {});
    if (next.changed) {
      await kv.set(bridgeKey(bridge.from, bridge.to), { ...bridge, status: next.status, ...(next.status === 'connected' ? { connectedAt: new Date(nowMs).toISOString() } : {}) });
    }
    report.push({ id: `${bridge.from}__${bridge.to}`, status: next.status, action: next.action });
  }
  return report;
}
