// Part B: sprint, backlog and epic views for find-fault-lines (inputs `sprint` and `epic`).
import test from 'node:test';
import assert from 'node:assert/strict';
import { startMockJira } from './mock-jira.mjs';
import { fetchClient } from '../src/data/fetch-client.js';
import { openSprintOf, epicEnd } from '../src/data/jira.js';
import { viewFilter, filterJql, filterId, hasFilter, SPRINT_JQL } from '../src/window.js';
import { spaceView, myView, epicView } from '../src/service.js';
import { faultLinesAnswer } from '../src/actions/answers.js';
import { findFaultLines, SAMPLE_UNFILTERED } from '../src/actions/index.js';

const DAY = 86400000;
const NOW = Date.now();
const inDays = (n) => new Date(NOW + n * DAY).toISOString();
const dayIn = (n) => inDays(n).slice(0, 10);

function memoryKv() {
  const m = new Map();
  return { m, get: async (k) => m.get(k) ?? null, set: async (k, v) => { m.set(k, v); }, list: async (p) => [...m].filter(([k]) => k.startsWith(p)).map(([, v]) => v) };
}

/** Records every JQL the client sends. */
const recording = (client) => {
  const jql = [];
  return { jql, get: client.get, post: (path, body) => { if (body?.jql) jql.push(body.jql); return client.post(path, body); } };
};

const sprint12 = { id: 12, name: 'Sprint 12', state: 'active', startDate: inDays(-8), endDate: inDays(6) };
const sprint13 = { id: 13, name: 'Sprint 13', state: 'future', startDate: inDays(7), endDate: inDays(20) };
const sprint11 = { id: 11, name: 'Sprint 11', state: 'closed', endDate: inDays(-9) };

/**
 * APP plans in sprints; API and LIB are the other teams. Nobody on either side has talked, so every
 * dependency is a fault line. APP-9 is an epic due in 25 days.
 *   current sprint: APP-1 waits on API-1 (release in 30 days: after the sprint), APP-2 on API-2 (due in 3)
 *   next sprint:    APP-3 waits on API-3 (no date at all)
 *   backlog:        APP-4 (left over from closed Sprint 11) waits on API-1; APP-5 (never planned) on LIB-1
 *   epic APP-9:     its children APP-1 and APP-6 (waits on API-2), and APP-9 itself waits on LIB-2 (due in 40)
 */
async function windowSite() {
  const jira = await startMockJira();
  const s = jira.state;
  for (const id of ['ana', 'bo', 'cy', 'di']) s.users.set(`${id}@t.test`, { accountId: `acc-${id}`, displayName: id });
  for (const [key, n] of [['APP', 0], ['API', 1], ['LIB', 2]]) s.projects.set(key, { key, name: key, id: String(10000 + n) });
  let n = 100;
  const item = (key, who, extra = {}) => s.issues.set(key, { id: String(++n), key, project: key.split('-')[0], summary: `Work ${key}`, assignee: `acc-${who}`, reporter: `acc-${who}`, priority: 'High', updated: new Date(NOW).toISOString(), labels: [], ...extra });
  item('APP-1', 'ana', { sprints: [sprint12], parent: 'APP-9' });
  item('APP-2', 'bo', { sprints: [sprint12] });
  item('APP-3', 'bo', { sprints: [sprint13] });
  item('APP-4', 'ana', { sprints: [sprint11] });
  item('APP-5', 'bo');
  item('APP-6', 'bo', { parent: 'APP-9' });
  item('APP-9', 'ana', { summary: 'Checkout epic', duedate: dayIn(25) });
  item('API-1', 'cy', { fixVersions: [{ name: '3.0', released: false, releaseDate: dayIn(30) }] });
  item('API-2', 'cy', { duedate: dayIn(3) });
  item('API-3', 'di');
  item('LIB-1', 'di', { duedate: dayIn(10) });
  item('LIB-2', 'di', { duedate: dayIn(40) });
  const blocks = (blocker, waits) => s.links.push({ id: String(500 + s.links.length), type: 'Blocks', inward: blocker, outward: waits });
  blocks('API-1', 'APP-1');
  blocks('API-2', 'APP-2');
  blocks('API-3', 'APP-3');
  blocks('API-1', 'APP-4');
  blocks('LIB-1', 'APP-5');
  blocks('API-2', 'APP-6');
  blocks('LIB-2', 'APP-9');
  const as = (id) => fetchClient({ site: jira.url, email: `${id}@t.test`, token: 't' });
  return { ...jira, as };
}

const pair = (view, from, to) => view.faultLines.find((f) => f.from === from && f.to === to);
const keys = (view) => view.faultLines.map((f) => `${f.from}>${f.to}`).sort();

test('the two inputs, checked: plain words for a sprint, a work item key for an epic, "Give a …" for anything else', () => {
  assert.deepEqual(viewFilter({}), { sprint: null, epic: null });
  assert.equal(hasFilter(viewFilter({ sprint: '', epic: ' ' })), false);
  const words = { current: 'current', 'This sprint': 'current', ACTIVE: 'current', next: 'next', 'future sprints': 'next', upcoming: 'next', backlog: 'backlog', unplanned: 'backlog' };
  for (const [raw, want] of Object.entries(words)) assert.equal(viewFilter({ sprint: raw }).sprint, want, raw);
  assert.throws(() => viewFilter({ sprint: 'Sprint 24' }), { message: 'Give a sprint of "current", "next" or "backlog".' });
  assert.equal(viewFilter({ epic: ' mobl-2 ' }).epic, 'MOBL-2');
  for (const bad of ['MOBL', 'MOBL-2) OR project = X', 'MOBL-2 OR key = A-1', '"MOBL-2"']) {
    assert.throws(() => viewFilter({ epic: bad }), { message: /^Give a work item key for the epic/ }, bad);
  }
  const f = viewFilter({ sprint: 'current', epic: 'MOBL-2' });
  assert.deepEqual(filterJql(f), ['(key = MOBL-2 OR parent = MOBL-2)', 'sprint in openSprints()']);
  assert.equal(filterId(f), 'sprint-current:epic-MOBL-2');
  assert.match(`space:MOBL:${filterId(f)}:557058:abc-123`, /^[a-zA-Z0-9:._\s\-#]+$/, 'a valid Forge KVS key');
  assert.match(SPRINT_JQL.backlog, /sprint is EMPTY OR \(sprint not in openSprints\(\) AND sprint not in futureSprints\(\)\)/, 'the backlog includes work left over from closed sprints');
});

test('a work item\'s sprint, and when an epic ends', () => {
  const site = { fields: { sprint: 'cf_s', targetEnd: 'cf_t' } };
  assert.deepEqual(openSprintOf({ cf_s: [sprint11, sprint12] }, site), { name: 'Sprint 12', state: 'active', ends: dayIn(6) });
  assert.deepEqual(openSprintOf({ cf_s: [{ ...sprint13, name: 'Later', startDate: inDays(21) }, sprint13] }, site).name, 'Sprint 13', 'the earliest future sprint');
  assert.equal(openSprintOf({ cf_s: [sprint11] }, site), null, 'closed sprints are history');
  assert.equal(openSprintOf({ cf_s: [sprint12] }), null, 'no Sprint field on the site');
  assert.deepEqual(epicEnd({ duedate: '2027-01-15', cf_t: '2027-01-05' }, site), { at: '2027-01-15', kind: 'due', label: null }, 'a due date set on the epic wins');
  assert.deepEqual(epicEnd({ cf_t: '2027-01-05' }, site), { at: '2027-01-05', kind: 'target', label: null }, 'then Target end');
  assert.deepEqual(epicEnd({ fixVersions: [{ name: '1.0', released: false, releaseDate: '2027-01-20' }] }, site), { at: '2027-01-20', kind: 'release', label: '1.0' });
  assert.equal(epicEnd({}, site), null);
});

test('current sprint: only the sprint\'s work, its end date and days left, and which blockers land too late', async () => {
  const jira = await windowSite();
  try {
    const kv = memoryKv();
    const client = recording(jira.as('ana'));
    const view = await spaceView({ projectKey: 'APP', accountId: 'acc-ana', filter: { sprint: 'current' } }, { client, kv, twg: null, nowMs: NOW });
    assert.match(client.jql[0], /^project = APP AND sprint in openSprints\(\) AND issueLinkType in \(.+\) AND statusCategory != Done ORDER BY duedate ASC, updated DESC$/);
    assert.equal(view.stats.seed, 2, 'APP-1 and APP-2: the sprint, and nothing else');
    assert.deepEqual(keys(view), ['API-1>APP-1', 'API-2>APP-2']);
    assert.deepEqual(view.window, { workItems: 2, sprint: 'current', sprints: [{ name: 'Sprint 12', ends: dayIn(6), daysLeft: 6, workItems: 2 }] });
    const late = pair(view, 'API-1', 'APP-1');
    assert.equal(late.beforeSprintEnds, false, 'API-1 ships in a release after the sprint ends');
    assert.deepEqual(late.blockerDue, { due: dayIn(30), dueKind: 'release', dueLabel: '3.0', dueKey: 'API-1' });
    assert.equal(pair(view, 'API-2', 'APP-2').beforeSprintEnds, true, 'API-2 is due before the sprint ends');
    assert.equal('beforeEpicEnds' in late, false, 'no epic, nothing to compare with');

    assert.deepEqual([...kv.m.keys()], ['space:APP:sprint-current:acc-ana'], 'its own record: never served as the whole space');
    const whole = await spaceView({ projectKey: 'APP', accountId: 'acc-ana' }, { client, kv, twg: null, nowMs: NOW });
    assert.equal(whole.cached, false);
    assert.equal(whole.window, undefined, 'the whole space has no window');
    assert.ok(client.jql.some((q) => /^project = APP AND issueLinkType in \(.+\) AND statusCategory != Done ORDER BY duedate ASC, updated DESC$/.test(q)), 'the whole-space query is as before');
    assert.ok(kv.m.has('space:APP:acc-ana'));
    const again = await spaceView({ projectKey: 'APP', accountId: 'acc-ana', filter: { sprint: 'this sprint' } }, { client, kv, twg: null, nowMs: NOW + 60000 });
    assert.equal(again.cached, true, 'the same filter in other words is the same record');
  } finally {
    jira.server.close();
  }
});

test('next sprint and the backlog', async () => {
  const jira = await windowSite();
  try {
    const deps = { client: jira.as('ana'), kv: memoryKv(), twg: null, nowMs: NOW };
    const next = await spaceView({ projectKey: 'APP', filter: { sprint: 'next' } }, deps);
    assert.deepEqual(keys(next), ['API-3>APP-3']);
    assert.deepEqual(next.window.sprints, [{ name: 'Sprint 13', ends: dayIn(20), daysLeft: 20, workItems: 1 }]);
    const unplanned = pair(next, 'API-3', 'APP-3');
    assert.equal(unplanned.blockerDue, null);
    assert.equal(unplanned.beforeSprintEnds, false, 'a blocker with no date at all is not planned to land in time');

    const backlog = await spaceView({ projectKey: 'APP', filter: { sprint: 'backlog' } }, deps);
    assert.deepEqual(keys(backlog), ['API-1>APP-4', 'API-2>APP-6', 'LIB-1>APP-5', 'LIB-2>APP-9'], 'never planned, or left over from a closed sprint');
    assert.deepEqual(backlog.window, { workItems: 4, sprint: 'backlog' });
    assert.ok(backlog.faultLines.every((f) => !('beforeSprintEnds' in f)), 'no sprint end to compare with');
    assert.ok(backlog.faultLines.every((f) => 'blockerDue' in f), 'but when each blocker lands is still there');
  } finally {
    jira.server.close();
  }
});

test('an epic: the epic and its children in any space, when it ends, and which blockers land after that', async () => {
  const jira = await windowSite();
  try {
    const kv = memoryKv();
    const client = recording(jira.as('ana'));
    const view = await epicView({ accountId: 'acc-ana', filter: { epic: 'app-9' } }, { client, kv, twg: null, nowMs: NOW });
    assert.equal(client.jql[0], 'key = APP-9', 'the epic itself, for its title and end');
    assert.match(client.jql[1], /^\(key = APP-9 OR parent = APP-9\) AND issueLinkType in/);
    assert.deepEqual(keys(view), ['API-1>APP-1', 'API-2>APP-6', 'LIB-2>APP-9']);
    assert.deepEqual(view.window.epic, { key: 'APP-9', summary: 'Checkout epic', ends: dayIn(25), endsBy: 'due', daysLeft: 25 });
    assert.equal(pair(view, 'API-1', 'APP-1').beforeEpicEnds, false, 'release in 30 days, epic due in 25');
    assert.equal(pair(view, 'API-2', 'APP-6').beforeEpicEnds, true);
    assert.equal(pair(view, 'LIB-2', 'APP-9').beforeEpicEnds, false, "the epic's own dependency counts");
    assert.deepEqual([...kv.m.keys()], ['epic:epic-APP-9:acc-ana']);

    const both = await spaceView({ projectKey: 'APP', filter: { epic: 'APP-9', sprint: 'current' } }, { client, kv: memoryKv(), twg: null, nowMs: NOW });
    assert.deepEqual(keys(both), ['API-1>APP-1'], 'the epic\'s work in the current sprint');
    assert.equal(pair(both, 'API-1', 'APP-1').beforeSprintEnds, false);
    assert.equal(pair(both, 'API-1', 'APP-1').beforeEpicEnds, false);

    jira.state.issues.get('APP-9').duedate = null;
    jira.state.issues.get('APP-9').targetEnd = dayIn(35);
    const target = await epicView({ filter: { epic: 'APP-9' } }, { client, kv: memoryKv(), twg: null, nowMs: NOW });
    assert.deepEqual(target.window.epic, { key: 'APP-9', summary: 'Checkout epic', ends: dayIn(35), endsBy: 'target', daysLeft: 35 });
    assert.equal(pair(target, 'API-1', 'APP-1').beforeEpicEnds, true, 'release in 30 days, Target end in 35');

    await assert.rejects(epicView({ filter: { epic: 'APP-99' } }, { client, kv: memoryKv(), twg: null, nowMs: NOW }), { message: "Epic APP-99 doesn't exist, or you can't see it.", status: 404, notFound: true });
    await assert.rejects(epicView({ filter: { sprint: 'current' } }, { client, kv: memoryKv(), twg: null }), { message: /^Give a work item key for the epic/ });
  } finally {
    jira.server.close();
  }
});

test('my work in the current sprint, and a sprint filter Jira refuses becomes plain words', async () => {
  const jira = await windowSite();
  try {
    const kv = memoryKv();
    const client = recording(jira.as('ana'));
    const mine = await myView({ accountId: 'acc-ana', filter: { sprint: 'current' } }, { client, kv, twg: null, nowMs: NOW });
    assert.match(client.jql[0], /^assignee = currentUser\(\) AND sprint in openSprints\(\) AND issueLinkType/);
    assert.deepEqual(keys(mine), ['API-1>APP-1'], "Ana's sprint work only");
    assert.equal(mine.scope, 'mine');
    assert.deepEqual([...kv.m.keys()], ['mine:sprint-current:acc-ana']);

    const base = jira.as('ana');
    const refusing = { get: base.get, post: async (path, body) => { if (/sprint in/.test(body?.jql ?? '')) throw Object.assign(new Error('Jira 400'), { status: 400 }); return base.post(path, body); } };
    const quiet = console.warn;
    console.warn = () => {};
    try {
      await assert.rejects(spaceView({ projectKey: 'APP', filter: { sprint: 'current' } }, { client: refusing, kv: memoryKv(), twg: null }), { message: /^Give a space key that exists and plans in sprints/, status: 400 });
    } finally {
      console.warn = quiet;
    }
  } finally {
    jira.server.close();
  }
});

test('the answer: what the window covers, when it ends, late blockers first; unchanged without a filter', async () => {
  const jira = await windowSite();
  try {
    const deps = { client: jira.as('ana'), kv: memoryKv(), twg: null, nowMs: NOW };
    const sprint = faultLinesAnswer(await spaceView({ projectKey: 'APP', filter: { sprint: 'current' } }, deps), { space: 'APP' });
    assert.equal(sprint.window.about, 'Work items in APP in the current sprint.');
    assert.deepEqual(sprint.window.sprints, [{ name: 'Sprint 12', ends: dayIn(6), daysLeft: 6, workItems: 2 }]);
    assert.equal(sprint.openFaultLines, 2);
    assert.deepEqual(sprint.faultLines.map((f) => f.dependency), ['API-1 blocks APP-1', 'API-2 blocks APP-2'], 'what could derail the sprint comes first');
    assert.ok(sprint.faultLines[1].risk >= sprint.faultLines[0].risk, 'even ahead of a riskier one that lands in time');
    assert.equal(sprint.window.lateBlockers, 1);
    const late = sprint.faultLines.find((f) => f.dependency === 'API-1 blocks APP-1');
    assert.equal(late.blockerDeadline, `Release 3.0 on ${dayIn(30)} (API-1)`);
    assert.equal(late.beforeSprintEnds, false);

    const epic = faultLinesAnswer(await epicView({ filter: { epic: 'APP-9' } }, deps));
    assert.equal(epic.window.about, 'Epic APP-9 (Checkout epic) and its work items.');
    assert.equal(epic.window.epic.endsBy, 'due');
    const mine = faultLinesAnswer(await myView({ filter: { sprint: 'backlog' } }, deps), { mine: true });
    assert.equal(mine.window.about, 'Your work items not in an active or future sprint (the backlog).');

    const whole = faultLinesAnswer(await spaceView({ projectKey: 'APP' }, deps), { space: 'APP' });
    assert.equal('window' in whole, false);
    for (const f of whole.faultLines) for (const k of ['blockerDeadline', 'beforeSprintEnds', 'beforeEpicEnds']) assert.equal(k in f, false, k);
  } finally {
    jira.server.close();
  }
});

test('find-fault-lines: refusals in plain words, and the sample says it has no sprints', async () => {
  const quiet = console.log;
  const quietErr = console.error;
  console.log = () => {};
  console.error = () => {};
  try {
    assert.match((await findFaultLines({ sprint: 'Sprint 24', projectKey: 'APP' })).error, /^Give a sprint of "current", "next" or "backlog"/);
    assert.match((await findFaultLines({ epic: 'not a key' })).error, /^Give a work item key for the epic/);
    assert.match((await findFaultLines({ sprint: 'current', context: {} })).error, /^Give a Jira space key for the sprint/, 'a sprint belongs to a space');
    const sample = await findFaultLines({ dataset: 'sample', sprint: 'current' });
    assert.equal(sample.error, undefined);
    assert.equal(sample.dataset, 'sample');
    assert.ok(sample.notes.includes(SAMPLE_UNFILTERED));
    assert.equal((await findFaultLines({ dataset: 'sample' })).notes.includes(SAMPLE_UNFILTERED), false);
  } finally {
    console.log = quiet;
    console.error = quietErr;
  }
});

test('an overdue blocker is never "in time": it is flagged, counted as late and listed first, even in the backlog', async () => {
  const { applyWindow } = await import('../src/window.js');
  const sprint = { name: 'Sprint 12', state: 'active', ends: dayIn(6) };
  const w = (key, extra) => ({ key, inScope: false, sprint: null, dueDate: null, dueKind: null, dueLabel: null, ...extra });
  const snapshot = {
    workItems: [
      w('A-1', { inScope: true, sprint, dueDate: dayIn(6), dueKind: 'sprint', dueLabel: 'Sprint 12' }),
      w('A-2', { inScope: true, sprint, dueDate: dayIn(6), dueKind: 'sprint', dueLabel: 'Sprint 12' }),
      w('B-1', { dueDate: dayIn(-2), dueKind: 'due' }), // still open two days after it was due
      w('B-2', { dueDate: dayIn(3), dueKind: 'due' }),
      w('B-3', { dueDate: dayIn(0), dueKind: 'due' }), // due today: not overdue yet
    ],
  };
  const line = (from, to, risk) => ({ from, to, linkType: 'blocks', risk, state: 'gap', due: null, explanation: '', bridge: null });
  const view = { congruence: 0.5, requirements: 3, computedAt: new Date(NOW).toISOString(), faultLines: [line('B-2', 'A-2', 90), line('B-3', 'A-2', 80), line('B-1', 'A-1', 50)] };

  const current = applyWindow(view, snapshot, { sprint: 'current', epic: null }, { now: NOW });
  const by = (v, from) => v.faultLines.find((f) => f.from === from);
  assert.equal(by(current, 'B-1').blockerOverdue, true);
  assert.equal(by(current, 'B-1').beforeSprintEnds, false, 'its date is before the sprint ends, but it has already slipped');
  assert.equal(by(current, 'B-2').beforeSprintEnds, true);
  assert.equal('blockerOverdue' in by(current, 'B-2'), false);
  assert.equal(by(current, 'B-3').beforeSprintEnds, true, 'due today is still in time');
  const answer = faultLinesAnswer(current, { space: 'A' });
  assert.equal(answer.faultLines[0].dependency, 'B-1 blocks A-1', 'overdue first, ahead of riskier lines that land in time');
  assert.equal(answer.faultLines[0].blockerOverdue, true);
  assert.equal(answer.window.lateBlockers, 1);

  const backlog = faultLinesAnswer(applyWindow(view, snapshot, { sprint: 'backlog', epic: null }, { now: NOW }), { space: 'A' });
  assert.equal(backlog.faultLines[0].dependency, 'B-1 blocks A-1', 'with no end to compare with, an overdue blocker still leads');
  assert.equal('beforeSprintEnds' in backlog.faultLines[0], false);
  assert.equal(backlog.window.lateBlockers, 1);
});
