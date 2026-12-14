/**
 * Orchestration shared by resolvers, Rovo actions, triggers and the background queue.
 *
 * Where the work happens:
 *  - work item panel: computed live (small, bounded scope) as the user, with the Teamwork Graph;
 *  - space page: served from a stored result, refreshed in the background (queue consumer, as
 *    the app, Jira signals) and enriched with the graph whenever a user opens the page;
 *  - bridges: an hourly job checks whether the owners connected and nudges once if not.
 */
import { Queue } from '@forge/events';
import { forgeClient } from './data/client.js';
import { collect, BUDGETS } from './data/collect.js';
import { twgEnricher } from './data/twg.js';
import { store } from './data/cache.js';
import { getComments, addComment, ISSUE_KEY, PROJECT_KEY } from './data/jira.js';
import { analyse } from './engine/faultline.js';
import { evaluateBridge, nudgeComment } from './engine/bridges.js';
import { openBridge as postBridge } from './bridge.js';
import { summarise } from './summary.js';

export { summarise };

const FRESH_MS = 60 * 60 * 1000;      // refresh in the background after an hour
const MAX_AGE_MS = 6 * 60 * 60 * 1000; // recompute live after six hours
const queue = new Queue({ key: 'faultline-recompute' });

const spaceKey = (pk) => `space:${pk}`;
const bridgeKey = (from, to) => `bridge:${from}__${to}`;

export function checkKey(key) { if (!ISSUE_KEY.test(key)) throw new Error('Give a work item key, for example PAY-142.'); return key; }
export function checkProject(pk) { if (!PROJECT_KEY.test(pk)) throw new Error('Give a Jira space key, for example PAY.'); return pk; }

/** A fresh enricher per request, as the user, with no shared cache (WP3). */
function enricher(cloudId) {
  return twgEnricher({ cloudId });
}

/** Work item panel: live, small scope, as the user, with the Teamwork Graph. */
export async function issueView({ key, cloudId }) {
  checkKey(key);
  const twg = enricher(cloudId);
  const { snapshot, notes } = await collect({ client: forgeClient('user'), jql: `key = ${key}`, twg, budget: BUDGETS.panel });
  const result = analyse(snapshot);
  const mine = result.faultLines.filter((f) => f.from === key || f.to === key);
  const deps = result.requirements.filter((r) => r.from === key || r.to === key);
  const bridges = await Promise.all(deps.map((r) => store.get(bridgeKey(r.from, r.to))));
  return {
    ...summarise(snapshot, { ...result, faultLines: mine }, [...new Set([...notes, ...twg.notes])]),
    key,
    dependencies: deps.length,
    bridges: bridges.filter(Boolean).map((b) => ({ from: b.from, to: b.to, status: b.status, openedAt: b.openedAt, connectedAt: b.connectedAt ?? null })),
  };
}

/** Space page: stored result first; compute live only when there is nothing usable. */
export async function spaceView({ projectKey, cloudId, force = false }) {
  checkProject(projectKey);
  await markActive(projectKey);
  const cached = await store.get(spaceKey(projectKey));
  const age = cached ? Date.now() - Date.parse(cached.computedAt) : Infinity;
  if (cached && !force && age < MAX_AGE_MS) {
    if (age > FRESH_MS) await enqueue(projectKey);
    return { ...cached, cached: true, bridges: await openBridgesFor(cached) };
  }
  const twg = enricher(cloudId);
  const jql = `project = ${projectKey} AND issueLinkType is not EMPTY AND statusCategory != Done ORDER BY duedate ASC`;
  const { snapshot, notes, stats } = await collect({ client: forgeClient('user'), jql, twg, budget: BUDGETS.page });
  const view = summarise(snapshot, analyse(snapshot), [...new Set([...notes, ...twg.notes])], { stats, source: 'live' });
  await store.set(spaceKey(projectKey), view).catch(() => {});
  if (notes.length) await enqueue(projectKey); // the background job has a bigger budget
  return { ...view, cached: false, bridges: await openBridgesFor(view) };
}

/** Queue consumer: the full-size computation, as the app (Jira signals). */
export async function recomputeSpace(projectKey) {
  checkProject(projectKey);
  const jql = `project = ${projectKey} AND issueLinkType is not EMPTY AND statusCategory != Done ORDER BY duedate ASC`;
  const { snapshot, notes, stats } = await collect({ client: forgeClient('app'), jql, budget: BUDGETS.background });
  const view = summarise(snapshot, analyse(snapshot), notes, { stats, source: 'background' });
  await store.set(spaceKey(projectKey), view);
  return view;
}

export async function enqueue(projectKey) {
  try { await queue.push({ body: { projectKey } }); } catch { /* rate limited: the hourly job catches up */ }
}

async function markActive(projectKey) {
  const list = (await store.get('spaces:active')) ?? [];
  if (!list.includes(projectKey)) await store.set('spaces:active', [...list, projectKey].slice(-50)).catch(() => {});
}

export async function activeSpaces() {
  return (await store.get('spaces:active')) ?? [];
}

/** Open a bridge as the user, store it for the follow-up loop. */
export async function openBridgeView({ from, to, cloudId }) {
  checkKey(from); checkKey(to);
  const client = forgeClient('user');
  const { snapshot } = await collect({ client, jql: `key in (${from},${to})`, twg: enricher(cloudId), budget: BUDGETS.panel });
  const fault = analyse(snapshot).requirements.find((r) => r.from === from && r.to === to);
  if (!fault) return { ok: false, message: `No open dependency from ${from} to ${to}.` };
  const existing = await store.get(bridgeKey(from, to));
  if (existing && existing.status !== 'stale') return { ok: true, already: true, bridge: existing };
  const bridge = await postBridge(client, snapshot, fault);
  await store.set(bridgeKey(from, to), bridge);
  const open = (await store.get('bridges:open')) ?? [];
  await store.set('bridges:open', [...open.filter((k) => k !== `${from}__${to}`), `${from}__${to}`].slice(-200));
  return { ok: true, bridge };
}

async function openBridgesFor(view) {
  const keys = [...view.faultLines, ...(view.covered ?? [])].map((f) => bridgeKey(f.from, f.to));
  const found = await Promise.all(keys.slice(0, 60).map((k) => store.get(k)));
  return found.filter(Boolean).map((b) => ({ from: b.from, to: b.to, status: b.status, openedAt: b.openedAt, connectedAt: b.connectedAt ?? null }));
}

/** Hourly: has each open bridge connected? Nudge once after 48h; go quiet after 7 days. */
export async function checkBridges(nowMs = Date.now()) {
  const client = forgeClient('app');
  const open = (await store.get('bridges:open')) ?? [];
  const still = [];
  const report = [];
  for (const id of open) {
    const [from, to] = id.split('__');
    const bridge = await store.get(bridgeKey(from, to));
    if (!bridge) continue;
    const comments = [
      ...(await getComments(client, from).catch(() => [])),
      ...(await getComments(client, to).catch(() => [])),
    ];
    const next = evaluateBridge(bridge, comments, nowMs);
    if (next.action === 'nudge') await addComment(client, to, nudgeComment(bridge, bridge.names ?? {})).catch(() => {});
    if (next.changed) {
      await store.set(bridgeKey(from, to), { ...bridge, status: next.status, ...(next.status === 'connected' ? { connectedAt: new Date(nowMs).toISOString() } : {}) });
    }
    if (next.status === 'open' || next.status === 'nudged') still.push(id);
    report.push({ id, status: next.status, action: next.action });
  }
  await store.set('bridges:open', still);
  return report;
}
