import test from 'node:test';
import assert from 'node:assert/strict';
import { seededJira } from './helpers.mjs';
import { handleLink } from '../src/triggers/issuelink.js';
import { getComments } from '../src/data/jira.js';

const RATE_LIMITER = 'Rate limiter for the public API';          // PLAT, Raj
const TOKENS = 'Rotating refresh tokens (token refresh v2)';      // IDN, Mei: already blocks PAY-142 at risk 90+
const LEDGER = 'Move ledger writes to idempotency keys';          // PAY, Arjun

/** A fresh in-memory KVS for each test. */
const memoryKv = () => {
  const m = new Map();
  return { get: async (k) => m.get(k) ?? null, set: async (k, v) => { m.set(k, v); } };
};

/** Adds "from blocks to" (or another type) to the mock and returns the Jira event for it. */
function link(jira, fromKey, toKey, type = 'Blocks', extra = {}) {
  const id = String(900000 + jira.state.links.length);
  jira.state.links.push({ id, type, inward: fromKey, outward: toKey }); // mock: inward = the blocker
  const idOf = (k) => jira.state.issues.get(k).id;
  return { id, sourceIssueId: idOf(fromKey), destinationIssueId: idOf(toKey), issueLinkType: { name: type }, eventType: 'avi:jira:created:issuelink', selfGenerated: false, ...extra };
}

test('the trigger comments on the NEW risky link, not on an older, riskier one', async () => {
  const jira = await seededJira();
  try {
    const plat = jira.keyOf(RATE_LIMITER);
    const idn = jira.keyOf(TOKENS);
    const before = (await getComments(jira.admin, idn)).length;
    const r = await handleLink(link(jira, plat, idn), { client: jira.admin, kv: memoryKv() });
    assert.equal(r.verdict, 'risky');
    assert.equal(r.commented, idn);
    const posted = (await getComments(jira.admin, idn)).slice(before);
    assert.equal(posted.length, 1);
    const body = JSON.stringify(posted[0].body);
    assert.match(body, new RegExp(`${plat} blocks ${idn}`), 'about the new link');
    assert.doesNotMatch(body, new RegExp(jira.keyOf(LEDGER)), 'not about the older IDN -> PAY fault line');
    assert.doesNotMatch(body, /Priya|Arjun|Mei|Best bridge|\d+ (shared comment|mention)/, 'no names, no counts');
  } finally {
    jira.server.close();
  }
});

test('relates links, self-generated events and repeats are ignored', async () => {
  const jira = await seededJira();
  try {
    const plat = jira.keyOf(RATE_LIMITER);
    const idn = jira.keyOf(TOKENS);
    const kv = memoryKv();
    const count = async () => (await getComments(jira.admin, idn)).length;
    const start = await count();

    const relates = await handleLink(link(jira, plat, idn, 'Relates'), { client: jira.admin, kv });
    assert.equal(relates.verdict, 'weak-link');

    const self = await handleLink(link(jira, plat, idn, 'Blocks', { selfGenerated: true }), { client: jira.admin, kv });
    assert.deepEqual(self, { skipped: 'self-generated' });

    const ev = link(jira, plat, idn);
    assert.equal((await handleLink(ev, { client: jira.admin, kv })).verdict, 'risky');
    assert.deepEqual(await handleLink(ev, { client: jira.admin, kv }), { skipped: 'already handled' });
    assert.equal(await count(), start + 1, 'exactly one comment');
  } finally {
    jira.server.close();
  }
});

test('a same-team blocks link gets no comment', async () => {
  const jira = await seededJira();
  try {
    const a = jira.keyOf(LEDGER);
    const b = jira.keyOf('Ledger read replicas'); // PAY too
    const r = await handleLink(link(jira, b, a), { client: jira.admin, kv: memoryKv() });
    assert.ok(['same-team', 'covered'].includes(r.verdict), r.verdict);
  } finally {
    jira.server.close();
  }
});
