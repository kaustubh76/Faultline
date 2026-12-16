import test from 'node:test';
import assert from 'node:assert/strict';
import { findFaultLines, checkCoordination, whoToTalkTo, openBridge } from '../src/actions/index.js';

// The handlers print one FAULTLINE_ACTION line per call; keep the test output clean.
const quiet = async (fn) => { const saved = console.log; console.log = () => {}; try { return await fn(); } finally { console.log = saved; } };
const sample = { dataset: 'sample', context: {} };

test('find-fault-lines on the sample: labelled, open fault lines only, riskiest first', async () => {
  const r = await quiet(() => findFaultLines(sample));
  assert.equal(r.dataset, 'sample');
  assert.match(r.note, /Sample data/);
  assert.deepEqual(r.faultLines.map((f) => f.risk), [93, 92, 36], 'risk 30+ only');
  assert.equal(r.faultLines[0].dependency, 'IDN-77 blocks PAY-142');
  assert.equal(r.faultLines[0].bridge, 'Priya Nair');
  assert.equal(r.faultLines[1].accountableHuman, 'Zoe Laurent', 'agent-owned work names its accountable human');
  assert.equal(r.congruence, '58%');
  assert.equal(r.trend.length, 5, 'five weekly points');
  assert.equal(r.trend.at(-1).congruence, '58%');
});

test('who-to-talk-to and check-coordination on the sample', async () => {
  const w = await quiet(() => whoToTalkTo({ ...sample, issueKey: 'pay-142' }));
  assert.equal(w.dataset, 'sample');
  assert.equal(w.consult[0].owner, 'Mei Chen');
  assert.match(w.verdict, /Before I change code for PAY-142, I should check with Mei Chen \(IDN-77\)/);
  const p = await quiet(() => whoToTalkTo({ ...sample, issueKey: 'PLAT-12' }));
  assert.match(p.verdict, /Zoe Laurent, accountable for the agent's MOB-31/, 'the agent-owned side names its accountable human');
  const c = await quiet(() => checkCoordination({ ...sample, issueKey: 'PAY-142' }));
  assert.match(c.summary, /of \d+ dependencies need attention/);
  assert.equal(c.dependencies[0].dependency, 'IDN-77 blocks PAY-142');
  assert.match(c.dependencies[0].explanation, /no shared comment threads or mentions/);
});

test('the sample refuses what would be wrong on fictional data', async () => {
  const unknown = await quiet(() => whoToTalkTo({ ...sample, issueKey: 'ABC-1' }));
  assert.match(unknown.error, /not in the sample org/);
  const bridge = await quiet(() => openBridge({ ...sample, fromKey: 'IDN-77', toKey: 'PAY-142' }));
  assert.match(bridge.error, /fictional/);
});
