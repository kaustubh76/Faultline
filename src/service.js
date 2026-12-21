/**
 * Orchestration shared by resolvers, Rovo actions and the hourly job.
 *
 * Privacy (WP3): everything Faultline shows a person is read from Jira AS that person
 * (api.asUser), and anything kept for them is kept under their account id. Nothing computed
 * for one person is ever served to another, so Faultline shows you only what you can see.
 *  - work item panel: computed live (small scope);
 *  - space page and find-fault-lines: computed live per viewer, kept 15 minutes per viewer (one
 *    record per space, filter and viewer: space:<key>[:sprint-…][:epic-…]:<accountId>);
 *  - bridges: one record each (bridge:<from>__<to>); the hourly job follows them up as the app
 *    and only ever posts the one nudge comment.
 *
 * Every function takes optional dependencies ({ client, kv, twg }) so tests can run it
 * without Forge.
 */
import { forgeClient } from './data/client.js';
import { collect, BUDGETS, TEAMS_SKIPPED, TEAM_FIELD_NOTE, TEAM_FIELD_AND_LINKED_NOTE, NO_LINKED_TEAMS, SOME_LINKED_TEAMS } from './data/collect.js';
import { twgEnricher } from './data/twg.js';
import { store, MINUTES } from './data/cache.js';
import { getComments, addComment, searchIssues, epicEnd, ISSUE_KEY, PROJECT_KEY } from './data/jira.js';
import { readSite } from './data/site.js';
import { analyse, congruenceTrend } from './engine/faultline.js';
import { evaluateBridge, nudgeComment } from './engine/bridges.js';
import { openBridge as postBridge } from './bridge.js';
import { summarise } from './summary.js';
import { viewFilter, hasFilter, filterJql, filterId, applyWindow } from './window.js';

export { summarise };

export const VIEW_TTL_MS = 15 * 60 * 1000;
const bridgeKey = (from, to) => `bridge:${from}__${to}`;

export function checkKey(key) { if (!ISSUE_KEY.test(key)) throw new Error('Give a work item key, for example PAY-142.'); return key; }
export function checkProject(pk) { if (!PROJECT_KEY.test(pk)) throw new Error('Give a Jira space key, for example PAY.'); return pk; }

/** A fresh Teamwork Graph enricher per request, as the user, with no shared cache. */
const enricher = (cloudId) => twgEnricher({ cloudId });
export const merge = (notes, twg) => {
  const all = [...new Set([...notes, ...(twg?.notes ?? [])])];
  // Teams from the Team field make "each space stands in for a team" untrue; a refusal later in the
  // request (a person's teams) makes "no team is linked" a claim we can no longer make.
  if (all.includes(TEAM_FIELD_NOTE) || all.includes(TEAM_FIELD_AND_LINKED_NOTE)) return all.filter((n) => n !== TEAMS_SKIPPED);
  return all.includes(TEAMS_SKIPPED) ? all.filter((n) => n !== NO_LINKED_TEAMS && n !== SOME_LINKED_TEAMS) : all;
};
const bridgeSummary = (b) => ({ from: b.from, to: b.to, status: b.status, openedAt: b.openedAt, connectedAt: b.connectedAt ?? null, ...(b.agenda ? { agenda: b.agenda } : {}) });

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

/**
 * Jira's search answers 200 with no work items for a key or space that doesn't exist (older sites
 * answer 400), which would read as "no dependencies" or "congruence 100%". So an empty or refused
 * search is checked once with a direct read, as the user: a 404 there means it doesn't exist or
 * this person can't see it, and the answer is a refusal (status 404, notFound). Any other outcome
 * keeps the answer as it was. The normal path never pays for this.
 */
export const notFound = (message) => Object.assign(new Error(message), { status: 404, notFound: true });
async function mustExist(client, path, message) {
  const missing = await client.get(path).then(() => false, (e) => e?.status === 404);
  if (missing) throw notFound(message);
}
const itemExists = (client, key) => mustExist(client, `/rest/api/3/issue/${encodeURIComponent(key)}?fields=summary`, `${key} doesn't exist, or you can't see it.`);
const spaceExists = (client, pk) => mustExist(client, `/rest/api/3/project/${encodeURIComponent(pk)}`, `There's no space ${pk}, or you can't see it.`);

/** One work item and its dependencies, as the user (Rovo actions and MCP tools). */
export async function itemSnapshot({ key, cloudId }, { client = forgeClient('user'), twg = enricher(cloudId), budget = BUDGETS.action } = {}) {
  checkKey(key);
  let got;
  try {
    got = await collect({ client, jql: `key = ${key}`, twg, budget });
  } catch (e) {
    if (e?.status === 400) await itemExists(client, key);
    throw e;
  }
  if (!got.stats.seed) await itemExists(client, key);
  return { snapshot: got.snapshot, notes: merge(got.notes, twg) };
}

/**
 * Space page and find-fault-lines: as the viewer. A result less than 15 minutes old is kept
 * for that viewer only (space:<key>:<accountId>, with a KVS expiry); Refresh forces a new read.
 * filter: { sprint, epic } (see window.js) narrows it to a sprint, the backlog or an epic, kept
 * under its own key (space:<key>:sprint-current:<accountId>), never served as the whole space.
 */
export async function spaceView({ projectKey, cloudId, accountId = null, force = false, filter = null }, deps = {}) {
  checkProject(projectKey);
  return keptView({ base: `space:${projectKey}`, clause: `project = ${projectKey}`, filter, cloudId, accountId, force,
    exists: (client) => spaceExists(client, projectKey) }, deps);
}

/**
 * "My work": the dependencies of the viewer's own open work items, in every space they can see.
 * As the viewer (currentUser() is whoever asks), kept 15 minutes for that viewer only.
 */
export async function myView({ cloudId, accountId = null, force = false, filter = null }, deps = {}) {
  return keptView({ base: 'mine', clause: 'assignee = currentUser()', filter, cloudId, accountId, force, extra: { scope: 'mine' } }, deps);
}

/** One epic and its child work items, in whichever spaces they live (find-fault-lines with an epic and no space). */
export async function epicView({ cloudId, accountId = null, force = false, filter = null }, deps = {}) {
  if (!viewFilter(filter ?? {}).epic) throw new Error('Give a work item key for the epic, for example MOBL-2.');
  return keptView({ base: 'epic', clause: null, filter, cloudId, accountId, force }, deps);
}

const ORDER = 'AND statusCategory != Done ORDER BY duedate ASC, updated DESC';

async function keptView({ base, clause, filter: raw, cloudId, accountId, force, extra = {}, exists = null },
  { client = forgeClient('user'), kv = store, twg = enricher(cloudId), budget = BUDGETS.page, nowMs = Date.now() } = {}) {
  const filter = viewFilter(raw ?? {}); // checked again here: nothing unchecked reaches JQL
  const key = accountId ? [base, filterId(filter), accountId].filter(Boolean).join(':') : null;
  if (key && !force) {
    const kept = await kv.get(key);
    if (kept && nowMs - Date.parse(kept.computedAt) < VIEW_TTL_MS) return { ...kept, cached: true, bridges: await bridgesFor(kept, kv) };
  }
  // Only the site's dependency and relates link types (not clones or duplicates), soonest first.
  const clauses = [clause, ...filterJql(filter)].filter(Boolean).join(' AND ');
  const jql = (site) => `${clauses} AND ${site.linkClause} ${ORDER}`;
  let site = null;
  let epic = null;
  if (hasFilter(filter)) {
    site = await readSite(client); // read once here, for the epic and for collect
    if (filter.epic) epic = await epicInfo(client, filter.epic, site);
  }
  let view;
  try {
    view = { ...(await computeView({ client, jql, twg, budget, nowMs, site, filter, epic })), ...extra };
  } catch (e) {
    if (e?.status === 400 && exists) await exists(client); // a space that doesn't exist, on a site that says so with 400
    // A space without sprints (or without Jira Software) makes Jira refuse the sprint clause.
    if (e?.status === 400 && filter.sprint) throw Object.assign(new Error('Give a space key that exists and plans in sprints: Jira refused the sprint filter.'), { status: 400 });
    throw e;
  }
  if (exists && !view.stats?.seed) await exists(client); // nothing found: is the space there at all? Never kept if not.
  if (key) await kv.set(key, view, MINUTES(15)).catch(() => {});
  return { ...view, cached: false, bridges: await bridgesFor(view, kv) };
}

/** The epic's title and when it has to be done (due date, Target end, sprint or release). */
async function epicInfo(client, key, site) {
  const fields = ['summary', 'duedate', 'fixVersions', site.fields?.sprint, site.fields?.targetEnd].filter(Boolean);
  const found = await searchIssues(client, `key = ${key}`, 1, fields).catch((e) => { if (e?.status === 400) return []; throw e; });
  if (!found.length) throw notFound(`Epic ${key} doesn't exist, or you can't see it.`);
  const f = found[0].fields ?? {};
  return { summary: f.summary ?? null, end: epicEnd(f, site) };
}

async function computeView({ client, jql, twg, budget, nowMs, site = null, filter = null, epic = null }) {
  const { snapshot, notes, stats } = await collect({ client, jql, twg, budget, site });
  const now = new Date(nowMs).toISOString();
  const view = summarise(snapshot, analyse(snapshot), merge(notes, twg), { stats, source: 'live', computedAt: now, trend: congruenceTrend(snapshot, { now }) });
  return applyWindow(view, snapshot, filter, { now: nowMs, epic });
}

/**
 * Open a bridge as the user and keep its record for the follow-up loop. The two keys may come in
 * either order (an agent asked to "bridge MOBL-4 and MOBL-8" can swap them): the dependency's own
 * direction decides which side blocks, and the record is kept under that direction.
 */
export async function openBridgeView({ from, to, cloudId, agenda = null }, { client = forgeClient('user'), kv = store, twg = enricher(cloudId) } = {}) {
  checkKey(from); checkKey(to);
  const { snapshot } = await collect({ client, jql: `key in (${from},${to})`, twg, budget: BUDGETS.panel });
  const { requirements } = analyse(snapshot);
  const fault = requirements.find((r) => r.from === from && r.to === to)
    ?? requirements.find((r) => r.from === to && r.to === from);
  if (!fault) return { ok: false, message: `No open dependency between ${from} and ${to}.` };
  const existing = await kv.get(bridgeKey(fault.from, fault.to));
  if (existing && existing.status !== 'stale') return { ok: true, already: true, bridge: existing };
  const bridge = await postBridge(client, snapshot, fault, undefined, { agenda });
  await kv.set(bridgeKey(fault.from, fault.to), bridge);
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
