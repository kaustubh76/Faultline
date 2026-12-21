import test from 'node:test';
import assert from 'node:assert/strict';
import { seededJira } from './helpers.mjs';
import { spaceView, openBridgeView, checkBridges, VIEW_TTL_MS } from '../src/service.js';

/** In-memory KVS with the same surface as src/data/cache.js store. */
function memoryKv() {
  const m = new Map();
  return {
    m,
    get: async (k) => m.get(k) ?? null,
    set: async (k, v) => { m.set(k, v); },
    list: async (prefix) => [...m].filter(([k]) => k.startsWith(prefix)).map(([, v]) => v),
  };
}

/** Wraps a Jira client and counts its calls. */
function counting(client) {
  const c = { calls: 0 };
  c.get = (...a) => { c.calls++; return client.get(...a); };
  c.post = (...a) => { c.calls++; return client.post(...a); };
  return c;
}

test('the space page is computed per viewer and kept for that viewer only', async () => {
  const jira = await seededJira();
  try {
    const kv = memoryKv();
    const client = counting(jira.admin);
    const at = Date.now();
    const deps = { client, kv, twg: null, nowMs: at };
    const first = await spaceView({ projectKey: 'PAY', accountId: 'u-1' }, deps);
    assert.equal(first.cached, false);
    assert.ok(first.requirements > 0, 'read the space');
    assert.ok(kv.m.has('space:PAY:u-1'));
    assert.ok(![...kv.m.keys()].includes('space:PAY'), 'never one result shared by everyone');

    const calls = client.calls;
    const again = await spaceView({ projectKey: 'PAY', accountId: 'u-1' }, { ...deps, nowMs: at + 60000 });
    assert.equal(again.cached, true);
    assert.equal(client.calls, calls, 'a minute later the same viewer gets their kept result');

    const other = await spaceView({ projectKey: 'PAY', accountId: 'u-2' }, deps);
    assert.equal(other.cached, false, "another viewer never gets the first viewer's result");
    assert.ok(kv.m.has('space:PAY:u-2'));

    const later = await spaceView({ projectKey: 'PAY', accountId: 'u-1' }, { ...deps, nowMs: at + VIEW_TTL_MS + 1000 });
    assert.equal(later.cached, false, 'after 15 minutes it is read again');
    const forced = await spaceView({ projectKey: 'PAY', accountId: 'u-1', force: true }, deps);
    assert.equal(forced.cached, false, 'Refresh reads again');

    const anonymous = await spaceView({ projectKey: 'PAY' }, { ...deps, kv: memoryKv() });
    assert.equal(anonymous.cached, false);
  } finally {
    jira.server.close();
  }
});

test('bridges: one record each, followed up by listing the prefix', async () => {
  const jira = await seededJira();
  try {
    const kv = memoryKv();
    const pay = jira.keyOf('Move ledger writes to idempotency keys');
    const idn = jira.keyOf('Rotating refresh tokens (token refresh v2)');
    const res = await openBridgeView({ from: idn, to: pay }, { client: jira.as('arjun'), kv, twg: null });
    assert.equal(res.ok, true);
    assert.ok(kv.m.has(`bridge:${idn}__${pay}`));
    assert.equal(kv.m.has('bridges:open'), false, 'no shared list to lose an update from');
    const again = await openBridgeView({ from: idn, to: pay }, { client: jira.as('arjun'), kv, twg: null });
    assert.equal(again.already, true, 'a second click does not comment twice');

    const swapped = await openBridgeView({ from: pay, to: idn }, { client: jira.as('arjun'), kv, twg: null });
    assert.equal(swapped.already, true, 'the keys in the other order find the same bridge');

    kv.m.set('bridge:X-1__Y-1', { from: 'X-1', to: 'Y-1', status: 'connected', openedAt: '2026-12-01T00:00:00Z' });
    const report = await checkBridges(Date.now() + 49 * 3600 * 1000, { client: jira.admin, kv });
    assert.deepEqual(report.map((r) => r.id), [`${idn}__${pay}`], 'only open bridges are followed up');
    assert.equal(report[0].action, 'nudge');
    assert.equal(kv.m.get(`bridge:${idn}__${pay}`).status, 'nudged');
  } finally {
    jira.server.close();
  }
});

test('bridges: the two keys may come in either order; the dependency decides which side blocks', async () => {
  const jira = await seededJira();
  try {
    const kv = memoryKv();
    const pay = jira.keyOf('Move ledger writes to idempotency keys');
    const idn = jira.keyOf('Rotating refresh tokens (token refresh v2)');
    const count = (k) => (jira.state.comments.get(k) ?? []).length;
    const plain = (k) => jira.state.comments.get(k).at(-1).body.content
      .flatMap((p) => p.content).map((n) => n.text ?? n.attrs?.text ?? '').join('');
    const [p0, i0] = [count(pay), count(idn)];

    // Asked the wrong way round, as an agent told to "bridge PAY and IDN" might: IDN blocks PAY.
    const res = await openBridgeView({ from: pay, to: idn }, { client: jira.as('arjun'), kv, twg: null });
    assert.equal(res.ok, true);
    assert.deepEqual([res.bridge.from, res.bridge.to], [idn, pay], "kept in the dependency's own direction");
    assert.ok(kv.m.has(`bridge:${idn}__${pay}`));
    assert.equal(kv.m.has(`bridge:${pay}__${idn}`), false);
    assert.deepEqual([count(idn) - i0, count(pay) - p0], [1, 1], 'one comment on each side');
    assert.match(plain(idn), new RegExp(`^Faultline: ${pay} depends on this work\\.`), 'the blocker hears who depends on it');
    assert.match(plain(pay), new RegExp(`^Faultline: this work depends on ${idn}\\.`), 'the blocked side hears what it waits on');

    const again = await openBridgeView({ from: idn, to: pay }, { client: jira.as('arjun'), kv, twg: null });
    assert.equal(again.already, true);
    assert.deepEqual([count(idn) - i0, count(pay) - p0], [1, 1], 'and never comments twice');
  } finally {
    jira.server.close();
  }
});

test('bridges: the brief travels from the agent to both comments, the record and "did it work?" (21 Dec)', async () => {
  const jira = await seededJira();
  try {
    const kv = memoryKv();
    const pay = jira.keyOf('Move ledger writes to idempotency keys');
    const idn = jira.keyOf('Rotating refresh tokens (token refresh v2)');
    const agenda = 'Agree the refresh-token format the ledger relies on, before the Identity release.';
    const res = await openBridgeView({ from: idn, to: pay, agenda }, { client: jira.as('arjun'), kv, twg: null });
    assert.equal(res.bridge.agenda, agenda);
    assert.equal(kv.m.get(`bridge:${idn}__${pay}`).agenda, agenda, 'kept for the follow-up loop');
    for (const k of [idn, pay]) assert.match(JSON.stringify(jira.state.comments.get(k).at(-1).body), /To settle: /);
    // A second request with a different brief opens nothing and changes nothing.
    const again = await openBridgeView({ from: idn, to: pay, agenda: 'something else' }, { client: jira.as('arjun'), kv, twg: null });
    assert.equal(again.already, true);
    assert.equal(again.bridge.agenda, agenda);
    // "Did it work?": the view's open bridges carry the brief, so the Broker can say what was to be settled.
    const view = await spaceView({ projectKey: pay.split('-')[0], accountId: jira.accountOf('arjun'), force: true }, { client: jira.as('arjun'), kv, twg: null });
    const listed = view.bridges.find((b) => b.from === idn && b.to === pay);
    assert.equal(listed?.agenda, agenda);
    assert.equal(listed.status, 'open');
  } finally {
    jira.server.close();
  }
});
