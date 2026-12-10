import test from 'node:test';
import assert from 'node:assert/strict';
import { analyse } from '../src/engine/faultline.js';
import { demoSnapshot, DEMO_NOW } from '../src/engine/scenario.js';
import { summarise } from '../src/summary.js';
import { createSample, sampleView } from '../src/ui/playground.js';
import { newLinkFault, RISK_TO_COMMENT } from '../src/triggers/score-link.js';

test('risk factors multiply to the weight', () => {
  for (const r of analyse(demoSnapshot(), { now: DEMO_NOW }).requirements) {
    const x = r.factors;
    assert.ok(Math.abs(x.link * x.urgency * x.priority * x.cross - r.weight) < 1e-12, r.from);
  }
});

test('fault lines carry the detail the UI shows, with Jira channels only', () => {
  const v = sampleView(createSample());
  const f = v.faultLines.find((x) => x.from === 'IDN-77');
  assert.deepEqual(Object.keys(f.counts).sort(), ['comment', 'mention']);
  assert.equal(f.linkType, 'blocks');
  assert.equal(f.fromTeamId, 'idn');
  assert.equal(f.toTeamId, 'pay');
  assert.equal(f.coverage, 0);
  assert.ok(f.factors.urgency > 1.5);
  assert.ok(v.teamMatrix.every((c) => c.forward >= 0 && c.forward <= c.links));
  assert.ok(v.covered.every((c) => c.fromTeamId && c.toTeamId && c.owners.length === 2));
});

test('sample mode and real mode produce the same shape', () => {
  const snap = demoSnapshot();
  const real = summarise(snap, analyse(snap, { now: DEMO_NOW }), []);
  const sample = sampleView(createSample());
  assert.deepEqual(Object.keys(real.faultLines[0]).sort(), Object.keys(sample.faultLines[0]).sort());
  assert.deepEqual(Object.keys(real.teamMatrix[0]).sort(), Object.keys(sample.teamMatrix[0]).sort());
  assert.equal(sample.sample, true);
});

test('the trigger comments only on risky cross-team blocks or depends links', () => {
  const snap = demoSnapshot();
  const r = analyse(snap, { now: DEMO_NOW });
  const head = newLinkFault(r, { from: 'IDN-77', to: 'PAY-142', type: 'blocks' });
  assert.equal(head.comment, true);
  assert.ok(head.fault.risk >= RISK_TO_COMMENT);
  assert.equal(newLinkFault(r, { from: 'PAY-150', to: 'DATA-9', type: 'blocks' }).reason, 'covered');
  assert.equal(newLinkFault(r, { from: 'PLAT-25', to: 'MOB-40', type: 'relates' }).reason, 'weak-link');
  assert.equal(newLinkFault(r, { from: 'IDN-80', to: 'MOB-35', type: 'blocks' }).reason, 'low-risk');
  assert.equal(newLinkFault(r, { from: 'X-1', to: 'Y-1', type: 'blocks' }).reason, 'done');
});
