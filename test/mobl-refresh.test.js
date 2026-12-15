import test from 'node:test';
import assert from 'node:assert/strict';
import { planChanges, restoreChanges, connectorSteps, applyChanges, jira, teamFor, TEAMS, SPRINTS, day } from '../seed/mobl-refresh.mjs';

const F = { team: 'cf_team', jaTeam: 'cf_ja', sprint: 'cf_sprint', start: 'cf_start' };
const TODAY = '2026-12-15';
const me = { accountId: 'acc-me', displayName: 'You' };
const sprint1 = { id: 1, name: 'MOBL Sprint 1', state: 'active' };
const sprint2 = { id: 2, name: 'MOBL Sprint 2', state: 'future' };

const item = (key, { type = 'Story', cat = 'new', parent, ja, sprints, team, fix, assignee, due, start, subtask = false } = {}) => ({
  key,
  fields: {
    summary: `${key} summary`,
    issuetype: { name: type, subtask },
    status: { statusCategory: { key: cat } },
    parent: parent ? { key: parent } : null,
    [F.jaTeam]: ja ? { value: ja } : null,
    [F.sprint]: sprints ?? null,
    [F.team]: team ?? null,
    fixVersions: fix ?? [],
    assignee: assignee ?? { accountId: 'acc-mitch', displayName: 'Mitch Davis' },
    duedate: due ?? null,
    [F.start]: start ?? null,
  },
});

function state(issues, extra = {}) {
  return {
    fields: F,
    issues,
    linked: extra.linked ?? [],
    sprints: [{ ...sprint1, startDate: '2024-04-01T00:00:00Z', endDate: '2024-04-30T00:00:00Z', goal: '' }, { ...sprint2, startDate: null, endDate: null, goal: '' }],
    sprintIds: { 'MOBL Sprint 1': 1, 'MOBL Sprint 2': 2, ...(extra.sprintIds ?? {}) },
    version: { id: '10', name: 'Version 1.0', startDate: '2025-11-17', releaseDate: '2025-12-05' },
    editable: extra.editable,
  };
}
const change = (plan, key) => plan.changes.find((c) => c.key === key);

test('mobl refresh: teams follow the epic, security stories go to Vault, unboarded work joins Baltimore', () => {
  const issues = [
    item('MOBL-2', { type: 'Epic', ja: 'Cowboys' }),
    item('MOBL-4', { type: 'Epic', cat: 'indeterminate', ja: 'Cowboys' }),
    item('MOBL-8', { parent: 'MOBL-1', ja: 'Cowboys', sprints: [sprint1] }),
    item('MOBL-12', { parent: 'MOBL-4', cat: 'indeterminate', ja: 'Cowboys', sprints: [sprint1] }),
    item('MOBL-43', { parent: 'MOBL-2', sprints: [sprint1] }),
    item('MOBL-44', { parent: 'MOBL-43', subtask: true, type: 'Sub-task', sprints: [sprint1] }),
    item('MOBL-99', { type: 'Task' }),
    item('MOBL-56', { type: 'Task' }),
    item('MOBL-30', { ja: 'Cowboys', sprints: [sprint1] }),
  ];
  const byKey = new Map(issues.map((i) => [i.key, i]));
  assert.equal(teamFor(byKey.get('MOBL-8'), byKey, F.jaTeam), 'vault', 'a security story under the iOS epic');
  assert.equal(teamFor(byKey.get('MOBL-12'), byKey, F.jaTeam), 'orbit');
  assert.equal(teamFor(byKey.get('MOBL-44'), byKey, F.jaTeam), 'vault', 'a sub-task follows its parent');
  assert.equal(teamFor(byKey.get('MOBL-99'), byKey, F.jaTeam), 'vault', 'no epic, no board yet: Baltimore');
  assert.equal(teamFor(byKey.get('MOBL-56'), byKey, F.jaTeam), 'orbit', 'a stray UI task goes to the UI team');
  assert.equal(teamFor(byKey.get('MOBL-30'), byKey, F.jaTeam), 'orbit', 'no epic, already on Cowboys: stays');
  const rerun = item('MOBL-98', { type: 'Story', ja: 'Baltimore' });
  assert.equal(teamFor(rerun, new Map([['MOBL-98', rerun]]), F.jaTeam), 'vault', 'a second run keeps what the first one decided');

  const plan = planChanges(state(issues, { sprintIds: { 'Baltimore Sprint 24': 24, 'Baltimore Sprint 25': 25 } }), { today: TODAY, me });
  const m8 = change(plan, 'MOBL-8');
  assert.equal(m8.set[F.team], TEAMS.vault.id);
  assert.deepEqual(m8.set[F.jaTeam], { value: 'Baltimore' });
  assert.equal(m8.set[F.sprint], 24, 'into the current Baltimore sprint');
  assert.deepEqual(m8.set.fixVersions, [{ id: '10' }]);
  assert.deepEqual(m8.set.assignee, { accountId: 'acc-me' });
  assert.equal(m8.was.assignee.accountId, 'acc-mitch', 'the backup keeps the old owner');

  const m12 = change(plan, 'MOBL-12');
  assert.equal(m12.set[F.team], TEAMS.orbit.id);
  assert.ok(!(F.jaTeam in m12.set), 'already on Cowboys');
  assert.ok(!(F.sprint in m12.set), 'Cowboys keeps its sprint; only its dates move');

  const m44 = change(plan, 'MOBL-44');
  assert.ok(!(F.sprint in m44.set), 'Jira keeps sub-tasks in their parent sprint');
  assert.deepEqual(m44.set[F.jaTeam], { value: 'Baltimore' }, 'so the Baltimore board shows it');
  assert.ok(!(F.team in m44.set), "Jira gives a sub-task its parent's team and refuses to set it");

  assert.equal(change(plan, 'MOBL-99').set[F.sprint], undefined, 'already in the backlog: no sprint change');
  assert.equal(change(plan, 'MOBL-2').set[F.sprint], undefined);
});

test('mobl refresh: missing sprints are named, never guessed; uneditable fields are skipped and listed', async () => {
  const issues = [item('MOBL-2', { type: 'Epic', ja: 'Cowboys', due: '2024-07-07', start: '2024-04-21' }), item('MOBL-43', { parent: 'MOBL-2', sprints: [sprint1] })];
  const plan = planChanges(state(issues, { editable: { 'MOBL-2': [F.team, F.jaTeam, F.sprint], 'MOBL-43': [F.team, F.jaTeam, F.sprint, 'fixVersions', 'assignee'] } }), { today: TODAY, me });
  assert.equal(change(plan, 'MOBL-43').set[F.sprint], '<Baltimore Sprint 24>');
  assert.ok(plan.skipped.some((s) => /MOBL-2: Start date/.test(s)) && plan.skipped.some((s) => /MOBL-2: Due date/.test(s)));
  assert.ok(!('duedate' in change(plan, 'MOBL-2').set));
  await assert.rejects(applyChanges({ put: async () => assert.fail('nothing is written') }, plan.changes.filter((c) => c.key === 'MOBL-43'), F, () => {}), /Create the Baltimore sprints first/);
});

test('mobl refresh: dates are offsets from today; a second run plans nothing; restore is the exact inverse', () => {
  const editable = { 'MOBL-2': [F.team, F.jaTeam, F.sprint, F.start, 'duedate'], 'MC-42': ['duedate'] };
  const issues = [item('MOBL-2', { type: 'Epic', ja: 'Cowboys', due: '2024-07-07', start: '2024-04-21' })];
  const linked = [{ key: 'MC-42', fields: { summary: 'Marketing Campaign Launch', duedate: '2025-11-12' } }];
  const plan = planChanges(state(issues, { linked, editable }), { today: TODAY, me });
  const epic = change(plan, 'MOBL-2');
  assert.equal(epic.set[F.start], day(TODAY, -14));
  assert.equal(epic.set.duedate, '2027-01-15');
  assert.equal(change(plan, 'MC-42').set.duedate, '2027-01-08');

  // Apply the plan to the data, then plan again: nothing left to do.
  const after = structuredClone(issues);
  after[0].fields[F.team] = { id: TEAMS.vault.id, name: 'Team Vault' };
  after[0].fields[F.jaTeam] = { value: 'Baltimore' };
  after[0].fields[F.start] = epic.set[F.start];
  after[0].fields.duedate = epic.set.duedate;
  const linkedAfter = [{ key: 'MC-42', fields: { summary: 'x', duedate: '2027-01-08' } }];
  assert.equal(planChanges(state(after, { linked: linkedAfter, editable }), { today: TODAY, me }).changes.length, 0);

  const undo = restoreChanges({ changes: plan.changes });
  assert.deepEqual(undo.find((c) => c.key === 'MOBL-2').set, epic.was);
  assert.equal(undo.find((c) => c.key === 'MC-42').set.duedate, '2025-11-12');
});

test('mobl refresh: the sprint and release steps for the Atlassian connector', () => {
  const steps = connectorSteps(state([]), { today: TODAY });
  assert.match(steps[0], /create boardId 4 name "Baltimore Sprint 24" 2026-12-09T09:00:00.000\+0530 .. 2026-12-22T18:00:00.000\+0530/);
  assert.match(steps.join('\n'), /update sprintId 1 "MOBL Sprint 1" 2024-04-01..2024-04-30 -> 2026-12-09/);
  assert.match(steps.join('\n'), /Version 1.0 \(id 10\) 2025-11-17..2025-12-05 -> 2026-12-01 .. 2027-01-15/);
  assert.equal(SPRINTS.current.to - SPRINTS.current.from, 13, 'a two-week sprint');
  assert.match(steps.join('\n'), /manageJiraSprint start Baltimore Sprint 24/);

  // After the refresh: every step reads "ok", nothing is asked twice.
  const done = state([]);
  done.sprints = [
    { id: 5206, name: 'Baltimore Sprint 24', state: 'active', startDate: '2026-12-09T03:30:00.000Z', endDate: '2026-12-22T12:30:00.000Z' },
    { id: 5207, name: 'Baltimore Sprint 25', state: 'future', startDate: '2026-12-23T03:30:00.000Z', endDate: '2027-01-05T12:30:00.000Z' },
    { ...sprint1, startDate: '2026-12-09T03:30:00.000Z', endDate: '2026-12-22T12:30:00.000Z' },
    { ...sprint2, startDate: '2026-12-23T03:30:00.000Z', endDate: '2027-01-05T12:30:00.000Z' },
  ];
  done.sprintIds = { ...done.sprintIds, 'Baltimore Sprint 24': 5206, 'Baltimore Sprint 25': 5207 };
  done.version = { ...done.version, startDate: '2026-12-01', releaseDate: '2027-01-15' };
  const again = connectorSteps(done, { today: TODAY });
  assert.ok(again.every((s) => s.startsWith('ok: ')), again.join('\n'));
  assert.match(again.join('\n'), /ok: Baltimore Sprint 24 is active/);
});

test('mobl refresh: every write is read back; 429 waits; notifications are retried on when refused', async () => {
  const calls = [];
  const store = { fields: { cf_team: null, duedate: '2025-11-12' } };
  let n = 0;
  const fetchImpl = async (url, init) => {
    calls.push(`${init.method} ${url.replace('http://j', '')}`);
    if (init.method === 'PUT' && n++ === 0) return new Response('', { status: 429, headers: { 'retry-after': '0' } });
    if (init.method === 'PUT' && url.includes('notifyUsers=false') && url.includes('MC-42')) return new Response('{"errorMessages":["You cannot disable notifications"]}', { status: 403 });
    if (init.method === 'PUT') { Object.assign(store.fields, JSON.parse(init.body).fields); return new Response(null, { status: 204 }); }
    return Response.json({ fields: { ...store.fields, cf_team: store.fields.cf_team ? { id: store.fields.cf_team, name: 'Team Vault' } : null } });
  };
  const client = jira({ base: 'http://j', email: 'e', token: 't' }, { fetchImpl, wait: async () => {} });
  await applyChanges(client, [{ key: 'MOBL-2', set: { cf_team: TEAMS.vault.id }, was: {}, lines: [] }], F, () => {});
  await applyChanges(client, [{ key: 'MC-42', set: { duedate: '2027-01-08' }, was: {}, lines: [] }], F, () => {});
  assert.deepEqual(calls.filter((c) => c.startsWith('PUT')), [
    'PUT /rest/api/3/issue/MOBL-2?notifyUsers=false',
    'PUT /rest/api/3/issue/MOBL-2?notifyUsers=false',
    'PUT /rest/api/3/issue/MC-42?notifyUsers=false',
    'PUT /rest/api/3/issue/MC-42',
  ]);
  const liar = jira({ base: 'http://j', email: 'e', token: 't' }, { fetchImpl: async (u, i) => (i.method === 'PUT' ? new Response(null, { status: 204 }) : Response.json({ fields: { duedate: null } })) });
  await assert.rejects(applyChanges(liar, [{ key: 'MC-42', set: { duedate: '2027-01-08' }, was: {}, lines: [] }], F, () => {}), /didn't keep duedate/);
});

test('mobl refresh: years-old due dates move to the end of the sprint, or go for backlog work', () => {
  const editable = Object.fromEntries(['MOBL-12', 'MOBL-21', 'MOBL-57', 'MOBL-36'].map((k) => [k, [F.team, F.jaTeam, F.sprint, 'duedate', 'fixVersions']]));
  const issues = [
    item('MOBL-12', { parent: 'MOBL-4', cat: 'indeterminate', ja: 'Cowboys', sprints: [sprint1], due: '2023-04-03' }),
    item('MOBL-21', { parent: 'MOBL-4', ja: 'Cowboys', sprints: [sprint2], due: '2024-01-10' }),
    item('MOBL-57', { type: 'Task', ja: 'Baltimore', due: '2023-05-01' }),
    item('MOBL-36', { ja: 'Cowboys', cat: 'done', sprints: [sprint1], due: '2023-02-01' }),
  ];
  const plan = planChanges(state(issues, { editable }), { today: TODAY, me });
  assert.equal(change(plan, 'MOBL-12').set.duedate, '2026-12-22', 'the current sprint ends 22 Dec');
  assert.equal(change(plan, 'MOBL-21').set.duedate, '2027-01-05', 'the next sprint ends 5 Jan');
  assert.equal(change(plan, 'MOBL-57').set.duedate, null, 'backlog work loses a date it never met');
  assert.ok(!('duedate' in (change(plan, 'MOBL-36')?.set ?? {})), 'done work keeps its history');
});
