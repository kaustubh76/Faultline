import test from 'node:test';
import assert from 'node:assert/strict';
import { withTimeout } from '../src/data/timeout.js';
import { scrub } from '../src/log.js';
import { safe, clientError } from '../src/resolvers/safe.js';
import { twgEnricher, TEAMS_NOTE } from '../src/data/twg.js';
import { collect, BUDGETS } from '../src/data/collect.js';

/** Captures console output for one call, so tests can read the log lines. */
async function captured(fn) {
  const lines = [];
  const saved = { log: console.log, warn: console.warn, error: console.error };
  for (const level of Object.keys(saved)) console[level] = (...a) => lines.push({ level, text: a.join(' ') });
  try { return { result: await fn(), lines }; } finally { Object.assign(console, saved); }
}

test('withTimeout: passes a fast answer through, gives up on a slow one with timeout: true', async () => {
  assert.equal(await withTimeout(Promise.resolve(7), 50), 7);
  await assert.rejects(withTimeout(new Promise(() => {}), 20, 'Teams lookup'), (e) => e.timeout === true && /Teams lookup took longer/.test(e.message));
});

test('scrub: no account ids, resource ids or emails reach the logs', () => {
  const s = scrub('User 5b10ac8d82e05b22cc7d4ef5 and 712020:2b2b1c3d-4e5f-6789-abcd-ef0123456789 at ari:cloud:identity::user/abc, mail mei@example.com');
  assert.doesNotMatch(s, /5b10ac8d|712020:|ari:cloud:identity|mei@example/);
  assert.ok(scrub('x'.repeat(500)).length <= 301);
});

test('safe: a thrown error becomes { error } for the page and one FAULTLINE_ERROR log line', async () => {
  const boom = Object.assign(new Error('Jira 403 on /rest/api/3/issue/PAY-1 for 5b10ac8d82e05b22cc7d4ef5'), { status: 403 });
  const { result, lines } = await captured(() => safe('projectFaults', async () => { throw boom; })({ context: { environmentType: 'DEVELOPMENT' } }));
  assert.equal(result.status, 403);
  assert.match(result.error, /Jira 403/);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].level, 'error');
  const logged = JSON.parse(lines[0].text.replace(/^FAULTLINE_ERROR /, ''));
  assert.deepEqual([logged.resolver, logged.env, logged.status], ['projectFaults', 'DEVELOPMENT', 403]);
  assert.doesNotMatch(logged.message, /5b10ac8d/, 'account id scrubbed');
  const ok = await safe('x', async () => ({ fine: true }))({});
  assert.deepEqual(ok, { fine: true });
});

test('clientError: logs only the message, where, mode and build, scrubbed', async () => {
  const { lines } = await captured(() => clientError({ where: 'render', mode: 'weird', build: 'abc1234', message: 'x of mei@example.com', data: { secret: 1 } }, { environmentType: 'DEVELOPMENT' }));
  const logged = JSON.parse(lines[0].text.replace(/^FAULTLINE_CLIENT_ERROR /, ''));
  assert.deepEqual(Object.keys(logged).sort(), ['build', 'env', 'message', 'mode', 'where']);
  assert.equal(logged.mode, 'real');
  assert.doesNotMatch(logged.message, /mei@/);
});

test('Teamwork Graph: per person it asks for teams only (Jira-only signals)', async () => {
  const ops = [];
  const gql = async (_q, _v, op) => { ops.push(op); return { status: 200, json: async () => ({ data: { x: { edges: [{ node: { id: 't1', displayName: 'Payments' } }], pageInfo: { hasNextPage: false } } } }) }; };
  const twg = twgEnricher({ cloudId: 'c', gql });
  const r = await twg.forPerson('acc-1');
  assert.deepEqual(ops, ['faultline_userTeams']);
  assert.deepEqual(r, { teams: [{ id: 't1', name: 'Payments' }], interactions: [] });
});

test('Teamwork Graph: errors and hangs give one plain note, not raw GraphQL text', async () => {
  const erroring = twgEnricher({ cloudId: 'c', gql: async () => ({ status: 200, json: async () => ({ errors: [{ message: 'Cannot query field atlassianTeamsBySpace' }] }) }) });
  const { result, lines } = await captured(() => erroring.teamForSpace({ id: '10000' }));
  assert.equal(result, null);
  assert.deepEqual(erroring.notes, [TEAMS_NOTE]);
  assert.match(lines[0].text, /^FAULTLINE_TWG .*Cannot query field/);

  const hanging = twgEnricher({ cloudId: 'c', callMs: 20, gql: () => new Promise(() => {}) });
  const t0 = Date.now();
  await captured(async () => { await hanging.teamForSpace({ id: '1' }); await hanging.forPerson('a'); });
  assert.ok(Date.now() - t0 < 1000, 'gave up quickly');
  assert.deepEqual(hanging.notes, [TEAMS_NOTE], 'one note, however many failures');
});

test('collect: a Teams lookup that never answers cannot stall the page', async () => {
  const issue = (key, project, assignee, links = []) => ({
    key,
    fields: { summary: key, project: { id: project, key: project, name: project }, assignee: { accountId: assignee, displayName: assignee, accountType: 'atlassian' }, issuelinks: links, status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } } },
  });
  const a = issue('PAY-1', 'PAY', 'acc-a', [{ type: { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' }, inwardIssue: { key: 'IDN-1' } }]);
  const b = issue('IDN-1', 'IDN', 'acc-b');
  const client = {
    post: async (_p, body) => ({ issues: /key in/.test(body.jql) ? [b] : /assignee/.test(body.jql) ? [] : [a], isLast: true }),
    get: async () => ({ comments: [] }),
  };
  const never = { notes: [], teamForSpace: () => new Promise(() => {}), forPerson: () => new Promise(() => {}) };
  const t0 = Date.now();
  const { result } = await captured(() => collect({ client, jql: 'key = PAY-1', twg: never, budget: { ...BUDGETS.panel, twgMs: 30 } }));
  assert.ok(Date.now() - t0 < 2000, `took ${Date.now() - t0} ms`);
  assert.deepEqual(result.snapshot.teams.map((t) => t.id).sort(), ['IDN', 'PAY'], 'each space stands in for a team');
  assert.equal(result.notes.filter((n) => n === TEAMS_NOTE).length, 1);
  assert.equal(result.snapshot.links.length, 1);
});

test('collect: the answer says where teams came from when the graph links no team to the spaces (16 Dec)', async () => {
  const { NO_LINKED_TEAMS, SOME_LINKED_TEAMS, TEAM_FIELD_NOTE } = await import('../src/data/collect.js');
  const issue = (key, project, assignee, links = []) => ({
    key,
    fields: { summary: key, project: { id: project, key: project, name: project }, assignee: { accountId: assignee, displayName: assignee, accountType: 'atlassian' }, issuelinks: links, status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } } },
  });
  const a = issue('PAY-1', 'PAY', 'acc-a', [{ type: { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' }, inwardIssue: { key: 'IDN-1' } }]);
  const b = issue('IDN-1', 'IDN', 'acc-b');
  const client = {
    post: async (_p, body) => ({ issues: /key in/.test(body.jql) ? [b] : /assignee/.test(body.jql) ? [] : [a], isLast: true }),
    get: async () => ({ comments: [] }),
  };
  const graph = (linked) => ({ notes: [], teamForSpace: async (p) => linked[p.key] ?? null, forPerson: async () => ({ teams: [], interactions: [] }) });
  const run = async (twg) => (await collect({ client, jql: 'key = PAY-1', twg, budget: BUDGETS.panel })).notes;

  assert.deepEqual(await run(graph({})), [NO_LINKED_TEAMS], 'the graph answered and linked none');
  // 21 Dec: a team from the graph is always credited by name.
  assert.deepEqual(await run(graph({ PAY: { id: 'ari:team/1', name: 'Payments' } })), [SOME_LINKED_TEAMS, 'From the Teamwork Graph: PAY is linked to the Atlassian Team Payments.']);
  assert.deepEqual(await run(graph({ PAY: { id: 'ari:team/1', name: 'Payments' }, IDN: { id: 'ari:team/2', name: 'Identity' } })),
    ['From the Teamwork Graph: PAY is linked to the Atlassian Team Payments; IDN is linked to the Atlassian Team Identity.'], 'every space has its team: only the credit');
  assert.deepEqual(await run(null), [], 'no graph in this context (the app, tests): no claim about it');
  assert.ok(!(await run(graph({}))).includes(TEAM_FIELD_NOTE));
});

test('notes: a later "Teams aren\'t available" retracts "no team is linked"; the Team field retracts both', async () => {
  const { merge } = await import('../src/service.js');
  const { NO_LINKED_TEAMS, TEAM_FIELD_NOTE, TEAMS_SKIPPED } = await import('../src/data/collect.js');
  assert.deepEqual(merge([NO_LINKED_TEAMS], { notes: [TEAMS_NOTE] }), [TEAMS_SKIPPED]);
  assert.deepEqual(merge([NO_LINKED_TEAMS], { notes: [] }), [NO_LINKED_TEAMS]);
  assert.deepEqual(merge([TEAM_FIELD_NOTE], { notes: [TEAMS_NOTE] }), [TEAM_FIELD_NOTE]);
});
