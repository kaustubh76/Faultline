import test from 'node:test';
import assert from 'node:assert/strict';
import { createSample, sampleView, startBridge, finishBridge, addLink, verdictText, agentView, analyseSample } from '../src/ui/playground.js';

const headline = (v) => v.faultLines.find((f) => f.from === 'IDN-77' && f.to === 'PAY-142');

test('a bridge heals the headline fault line only once the other owner replies', () => {
  let s = createSample();
  const before = sampleView(s);
  assert.equal(headline(before).state, 'gap');

  const started = startBridge(s, 'IDN-77', 'PAY-142');
  s = started.state;
  const mid = sampleView(s);
  assert.ok(headline(mid), 'the bridge comment alone changes nothing');
  assert.equal(mid.congruence, before.congruence);
  assert.equal(mid.bridges[0].status, 'open');
  assert.equal(s.threads['IDN-77>PAY-142'][0].kind, 'bridge');

  const done = finishBridge(s, 'IDN-77', 'PAY-142');
  s = done.state;
  const after = sampleView(s);
  assert.equal(done.replier, 'Mei Chen');
  assert.equal(headline(after), undefined, 'the reply is real contact, so the gap is gone');
  assert.ok(after.covered.some((c) => c.from === 'IDN-77' && c.to === 'PAY-142'));
  assert.ok(after.congruence > before.congruence + 0.1);
  assert.equal(after.bridges[0].status, 'connected');
});

test('an agent-owned bridge loops in the accountable human and stays on the list', () => {
  let s = startBridge(createSample(), 'PLAT-12', 'MOB-31').state;
  const done = finishBridge(s, 'PLAT-12', 'MOB-31');
  assert.equal(done.replier, 'Zoe Laurent');
  assert.equal(done.healed, false);
  s = done.state;
  const f = sampleView(s).faultLines.find((x) => x.to === 'MOB-31');
  assert.equal(f.state, 'agent-owned');
  assert.equal(s.bridges[0].status, 'looped-in');
});

test('adding a dependency gives the trigger verdict', () => {
  const s = createSample();
  const risky = addLink(s, 'PLAT-12', 'IDN-77');
  assert.equal(risky.verdict.reason, 'risky');
  assert.equal(verdictText(risky.verdict).tone, 'bad');
  assert.ok(analyseSample(risky.state).faultLines.some((f) => f.from === 'PLAT-12' && f.to === 'IDN-77'));

  assert.equal(addLink(s, 'PAY-150', 'PAY-155').verdict.reason, 'covered');
  assert.equal(addLink(s, 'MOB-40', 'MOB-35', 'relates').verdict.reason, 'weak-link');
  assert.equal(addLink(s, 'PAY-142', 'PAY-142').verdict.ok, false);
  assert.equal(addLink(s, 'IDN-77', 'PAY-142').verdict.ok, false, 'already exists');
});

test('the playground never changes the starting sample', () => {
  const s = createSample();
  const json = JSON.stringify(s);
  startBridge(s, 'IDN-77', 'PAY-142');
  addLink(s, 'PLAT-12', 'IDN-77');
  assert.equal(JSON.stringify(s), json);
  assert.deepEqual(createSample(), JSON.parse(json));
});

test('a coding agent learns who to talk to before changing PAY-142', () => {
  const v = agentView(createSample(), 'PAY-142');
  assert.equal(v.consult[0].workItem, 'IDN-77');
  assert.equal(v.consult[0].owner, 'Mei Chen');
  assert.match(v.verdict, /check with Mei Chen \(IDN-77\)/);
  const mob = agentView(createSample(), 'PLAT-12');
  assert.match(mob.verdict, /Zoe Laurent, accountable for the agent's MOB-31/);
  assert.match(agentView(createSample(), 'PLAT-20').verdict, /covered/);
});
