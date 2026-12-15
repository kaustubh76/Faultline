import test from 'node:test';
import assert from 'node:assert/strict';
import { seededJira } from './helpers.mjs';
import { collect, BUDGETS } from '../src/data/collect.js';
import { analyse } from '../src/engine/faultline.js';

const LEDGER = 'Move ledger writes to idempotency keys';
const TOKENS = 'Rotating refresh tokens (token refresh v2)';

test('collect: the talk map includes conversations on OTHER work items (ego network)', async () => {
  const jira = await seededJira();
  try {
    const pay = jira.keyOf(LEDGER);
    const idn = jira.keyOf(TOKENS);

    // Before: Arjun and Mei have never talked anywhere -> fault line, Priya suggested as bridge.
    const before = await collect({ client: jira.admin, jql: `key = ${pay}`, budget: BUDGETS.panel });
    const r0 = analyse(before.snapshot).requirements.find((r) => r.from === idn && r.to === pay);
    assert.equal(r0.state, 'gap');
    assert.equal(r0.broker?.id, jira.accountOf('priya'));

    // Arjun and Mei now talk, but on a THIRD work item that is not part of the dependency.
    // (A version of collect that only read comments on in-scope items missed exactly this.)
    const other = jira.keyOf('Ledger read replicas');
    await jira.as('arjun').post(`/rest/api/3/issue/${other}/comment`, { body: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'mention', attrs: { id: jira.accountOf('mei') } }, { type: 'text', text: ' token format question' }] }] } });
    await jira.as('mei').post(`/rest/api/3/issue/${other}/comment`, { body: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'They rotate on every use now.' }] }] } });

    const after = await collect({ client: jira.admin, jql: `key = ${pay}`, budget: BUDGETS.panel });
    const r1 = analyse(after.snapshot).requirements.find((r) => r.from === idn && r.to === pay);
    assert.equal(r1.state, 'direct', 'a conversation anywhere in their recent work counts');
    assert.ok(after.stats.egoIssues > 0, 'read beyond the dependency itself');
  } finally {
    jira.server.close();
  }
});

test('collect: respects its budget and says so instead of silently truncating', async () => {
  const jira = await seededJira();
  try {
    const tiny = { seed: 100, people: 2, egoPerPerson: 3, threads: 4, ms: 20000 };
    const { notes, stats } = await collect({ client: jira.admin, jql: 'issueLinkType is not EMPTY', budget: tiny });
    assert.ok(stats.threads <= 4);
    assert.ok(notes.some((n) => /first 2 of/.test(n)), notes.join(' | '));
    assert.ok(notes.some((n) => /Read 4 of/.test(n)), notes.join(' | '));
  } finally {
    jira.server.close();
  }
});

test('collect: stops before a deadline and reports partial data', async () => {
  const jira = await seededJira();
  try {
    let t = 0;
    const clock = () => (t += 1000); // every call to now() advances one second
    // Owner searches go four at a time and comment threads eight at a time, so collect reads the
    // clock once per batch: a 6 s budget runs out part-way through.
    const { notes } = await collect({ client: jira.admin, jql: 'issueLinkType is not EMPTY', budget: { ...BUDGETS.page, ms: 6000 }, now: clock });
    assert.ok(notes.some((n) => /Time budget reached/.test(n)), notes.join(' | '));
  } finally {
    jira.server.close();
  }
});

test('collect: owner searches run four at a time, and the talk map does not depend on which answer comes first', async () => {
  const jira = await seededJira();
  try {
    let inFlight = 0;
    let most = 0;
    let seq = 0;
    const base = jira.admin;
    const client = {
      get: base.get,
      post: async (path, body) => {
        const ego = /^\(assignee = /.test(body?.jql ?? '');
        // Within each batch the first search answers last, so completion order is reversed.
        if (ego) { inFlight++; most = Math.max(most, inFlight); await new Promise((r) => setTimeout(r, 70 - (seq++ % 4) * 20)); }
        try { return await base.post(path, body); } finally { if (ego) inFlight--; }
      },
    };
    const parallel = await collect({ client, jql: 'issueLinkType is not EMPTY', budget: BUDGETS.page });
    assert.equal(most, 4, 'four owner searches in flight at once');
    const plain = await collect({ client: base, jql: 'issueLinkType is not EMPTY', budget: BUDGETS.page });
    const pairs = (snap) => snap.interactions.map((i) => `${i.a}|${i.b}|${i.channel}`);
    assert.deepEqual(pairs(parallel.snapshot), pairs(plain.snapshot), 'same interactions, in the same order');
    assert.equal(parallel.stats.egoIssues, plain.stats.egoIssues);
  } finally {
    jira.server.close();
  }
});

