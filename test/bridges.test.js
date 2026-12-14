import test from 'node:test';
import assert from 'node:assert/strict';
import { seededJira } from './helpers.mjs';
import { collect, BUDGETS } from '../src/data/collect.js';
import { analyse } from '../src/engine/faultline.js';
import { openBridge } from '../src/bridge.js';
import { evaluateBridge, nudgeComment, NUDGE_AFTER_MS, STALE_AFTER_MS } from '../src/engine/bridges.js';
import { getComments, addComment } from '../src/data/jira.js';

const HOUR = 3600 * 1000;
const base = { from: 'IDN-1', to: 'PAY-1', a: 'mei', b: 'arjun', broker: 'priya', openedAt: '2026-12-10T10:00:00Z', status: 'open' };
const c = (author, at, mention) => ({
  author: { accountId: author }, created: at,
  body: { type: 'doc', content: mention ? [{ type: 'paragraph', content: [{ type: 'mention', attrs: { id: mention } }] }] : [] },
});
const t0 = Date.parse(base.openedAt);

test('bridge state machine: open -> nudged at 48h -> connected on contact', () => {
  assert.deepEqual(evaluateBridge(base, [], t0 + 10 * HOUR), { status: 'open', action: null, changed: false });
  const n = evaluateBridge(base, [], t0 + NUDGE_AFTER_MS + HOUR);
  assert.equal(n.status, 'nudged'); assert.equal(n.action, 'nudge');
  // A nudged bridge is never nudged twice.
  assert.equal(evaluateBridge({ ...base, status: 'nudged' }, [], t0 + NUDGE_AFTER_MS + 5 * HOUR).action, null);
  // A mention from one owner to the other counts as contact.
  const done = evaluateBridge({ ...base, status: 'nudged' }, [c('arjun', '2026-12-12T12:00:00Z', 'mei')], t0 + 60 * HOUR);
  assert.equal(done.status, 'connected');
});

test('contact before the bridge opened does not count; both owners speaking after it does', () => {
  assert.equal(evaluateBridge(base, [c('arjun', '2026-12-09T10:00:00Z', 'mei')], t0 + HOUR).status, 'open');
  assert.equal(evaluateBridge(base, [c('arjun', '2026-12-10T11:00:00Z'), c('mei', '2026-12-10T12:00:00Z')], t0 + 3 * HOUR).status, 'connected');
  assert.equal(evaluateBridge(base, [c('arjun', '2026-12-10T11:00:00Z'), c('priya', '2026-12-10T12:00:00Z')], t0 + 3 * HOUR).status, 'open');
});

test('a bridge that never connects goes quiet after 7 days', () => {
  assert.equal(evaluateBridge({ ...base, status: 'nudged' }, [], t0 + STALE_AFTER_MS + HOUR).status, 'stale');
});

test('end to end on a mock Jira: open a bridge, owners connect, the loop closes', async () => {
  const jira = await seededJira();
  try {
    const pay = jira.keyOf('Move ledger writes to idempotency keys');
    const idn = jira.keyOf('Rotating refresh tokens (token refresh v2)');
    const arjun = jira.as('arjun');
    const { snapshot } = await collect({ client: arjun, jql: `key in (${idn},${pay})`, budget: BUDGETS.panel });
    const fault = analyse(snapshot).requirements.find((r) => r.from === idn && r.to === pay);
    await new Promise((r) => setTimeout(r, 25)); // the bridge opens after the seeded history
    const bridge = await openBridge(arjun, snapshot, fault);

    assert.equal(bridge.a, jira.accountOf('mei'));
    assert.equal(bridge.b, jira.accountOf('arjun'));
    assert.equal(bridge.broker, jira.accountOf('priya'));
    assert.equal(bridge.watchersAdded, 2, 'each owner now watches the other side');
    assert.ok(jira.state.watchers.get(pay).includes(jira.accountOf('mei')));
    const posted = (await getComments(arjun, pay)).at(-1);
    assert.match(JSON.stringify(posted.body), /Faultline will check back in two days/);

    // The bridge comment mentions both owners, but it is Faultline talking, not them:
    // reading the same two work items again, the fault line is still a gap (audit row A).
    const again = await collect({ client: arjun, jql: `key in (${idn},${pay})`, budget: BUDGETS.panel });
    const still = analyse(again.snapshot).requirements.find((r) => r.from === idn && r.to === pay);
    assert.equal(still.state, 'gap', 'opening a bridge does not erase its own fault line');

    // No contact yet, 49 hours later: nudge the bridge person.
    const all = async () => [...(await getComments(arjun, idn)), ...(await getComments(arjun, pay))];
    const later = Date.now() + NUDGE_AFTER_MS + HOUR;
    const n = evaluateBridge(bridge, await all(), later);
    assert.equal(n.action, 'nudge');
    await addComment(arjun, pay, nudgeComment(bridge, bridge.names));
    assert.match(JSON.stringify((await getComments(arjun, pay)).at(-1).body), /Could you make the introduction/);

    // Mei replies to Arjun on the blocked work item: connected.
    await jira.as('mei').post(`/rest/api/3/issue/${pay}/comment`, { body: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'mention', attrs: { id: jira.accountOf('arjun') } }, { type: 'text', text: ' Thursday works.' }] }] } });
    assert.equal(evaluateBridge({ ...bridge, status: 'nudged' }, await all(), later).status, 'connected');
  } finally {
    jira.server.close();
  }
});
