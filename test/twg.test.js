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
