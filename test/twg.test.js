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
