import test from 'node:test';
import assert from 'node:assert/strict';
import { twgEnricher, TEAMS_NOTE } from '../src/data/twg.js';

const page = (nodes, next) => ({ status: 200, json: async () => ({ data: { x: { edges: nodes.map((node) => ({ node })), pageInfo: { hasNextPage: !!next, endCursor: next ?? null } } } }) });

test('Teamwork Graph: follows pages until hasNextPage is false', async () => {
  const seen = [];
  const gql = async (_q, v) => {
    seen.push(v.after);
    return v.after ? page([{ id: 't2', displayName: 'Two' }]) : page([{ id: 't1', displayName: 'One' }], 'c1');
  };
  const r = await twgEnricher({ cloudId: 'c', gql }).forPerson('acc');
  assert.deepEqual(r.teams.map((t) => t.id), ['t1', 't2']);
  assert.deepEqual(seen, [null, 'c1']);
});

test('Teamwork Graph: retries after a rate limit, then gives up with one plain note', async () => {
  let n = 0;
  const flaky = async () => (++n === 1 ? { status: 429, json: async () => ({}) } : page([{ id: 't1', displayName: 'One' }]));
  const ok = twgEnricher({ cloudId: 'c', gql: flaky });
  assert.equal((await ok.teamForSpace({ id: '1' })).id, 't1');
  assert.deepEqual(ok.notes, []);

  const limited = twgEnricher({ cloudId: 'c', gql: async () => ({ status: 200, json: async () => ({ errors: [{ message: 'RATE_LIMITED' }] }) }) });
  const saved = console.warn;
  console.warn = () => {};
  try { assert.equal(await limited.teamForSpace({ id: '1' }), null); } finally { console.warn = saved; }
  assert.deepEqual(limited.notes, [TEAMS_NOTE]);
});

test('Teamwork Graph: a person is asked for by user ARI, not bare account id', async () => {
  const seen = [];
  const gql = async (_q, v) => { seen.push(v.userId); return page([]); };
  await twgEnricher({ cloudId: 'c', gql }).forPerson('712020:abc');
  assert.deepEqual(seen, ['ari:cloud:identity::user/712020:abc']);
});

test('Teamwork Graph: after one refusal the request stops asking (circuit breaker)', async () => {
  let calls = 0;
  const refusing = async () => { calls++; return { status: 200, json: async () => ({ errors: [{ message: 'The underlying service teamsV2 status code is: 403' }] }) }; };
  const twg = twgEnricher({ cloudId: 'c', gql: refusing });
  const saved = console.warn;
  console.warn = () => {};
  try {
    assert.equal(await twg.teamForSpace({ id: '1' }), null);
    for (const id of ['a', 'b', 'c']) assert.deepEqual((await twg.forPerson(id)).teams, []);
  } finally { console.warn = saved; }
  assert.equal(calls, 1, 'one call, not one per owner');
  assert.deepEqual(twg.notes, [TEAMS_NOTE]);
  const fresh = twgEnricher({ cloudId: 'c', gql: refusing });
  console.warn = () => {};
  try { await fresh.teamForSpace({ id: '1' }); } finally { console.warn = saved; }
  assert.equal(calls, 2, 'a new request (new enricher) tries again');
});

test('Teamwork Graph: a refused later page keeps page 1, adds no note, and the next person is still asked (16 Dec)', async () => {
  const asked = [];
  const gql = async (_q, v) => {
    asked.push([v.userId, v.after]);
    if (v.after) return { status: 200, json: async () => ({ errors: [{ message: 'Value annotated with @ARI did not contain valid ARI: 0f0f0f0f-0000-4000-8000-000000000000' }] }) };
    return page([{ id: `t-${v.userId.slice(-1)}`, displayName: 'Team' }], 'cursor-1');
  };
  const lines = [];
  const saved = console.warn;
  console.warn = (l) => lines.push(l);
  try {
    const twg = twgEnricher({ cloudId: 'c', gql });
    assert.deepEqual((await twg.forPerson('acc-a')).teams.map((t) => t.id), ['t-a'], 'page 1 still counts');
    assert.deepEqual((await twg.forPerson('acc-b')).teams.map((t) => t.id), ['t-b'], 'the breaker did not trip');
    assert.deepEqual(twg.notes, [], 'Teams were read, so no "not available" note');
  } finally { console.warn = saved; }
  assert.equal(asked.length, 4);
  assert.match(lines[0], /^FAULTLINE_TWG .*"page":1,"cursor":true/);
  assert.doesNotMatch(lines.join('\n'), /acc-a|acc-b|cursor-1/, 'no ids or cursor values in the log');
});

test('Teamwork Graph: an error about one person skips that person only; a site-wide refusal still trips the breaker', async () => {
  const { siteWide } = await import('../src/data/twg.js');
  const bad = { status: 200, json: async () => ({ errors: [{ message: 'Value annotated with @ARI did not contain valid ARI: 0f0f0f0f-0000-4000-8000-000000000000' }] }) };
  const asked = [];
  const gql = async (_q, v) => { asked.push(v.userId); return v.userId.endsWith('a') || v.userId.endsWith('c') ? bad : page([{ id: 't-b', displayName: 'B' }]); };
  const lines = [];
  const saved = console.warn;
  console.warn = (l) => lines.push(l);
  try {
    const twg = twgEnricher({ cloudId: 'c', gql });
    assert.deepEqual((await twg.forPerson('acc-a')).teams, []);
    assert.deepEqual((await twg.forPerson('acc-b')).teams.map((t) => t.id), ['t-b'], 'the next person is still read');
    assert.deepEqual((await twg.forPerson('acc-c')).teams, []);
    assert.deepEqual(twg.notes, [], 'one bad record is not "Teams aren\'t available"');
  } finally { console.warn = saved; }
  assert.equal(asked.length, 3);
  assert.equal(lines.length, 1, 'one log line per kind of failure per request');
  assert.match(lines[0], /"siteWide":false/);

  for (const m of ['The underlying service teamsV2 status code is: 403', 'Forbidden', 'Missing scope read:graph:team:atlassian', 'Teamwork Graph userTeams timed out after 5000 ms', 'rate limited', 'Cannot query field atlassianTeamsBySpace', "Field 'atlassianUserInTeams' in type 'Query' is undefined", 'The underlying service teamsV2 status code is: 503']) assert.equal(siteWide(m), true, m);
  for (const m of ['Value annotated with @ARI did not contain valid ARI: x', 'Semantic Error: Invalid ARI string: <account>']) assert.equal(siteWide(m), false, m);
});
