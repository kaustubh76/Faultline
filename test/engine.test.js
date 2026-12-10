import test from 'node:test';
import assert from 'node:assert/strict';
import { analyse, buildTies, simulateBridge, whoToTalkTo, urgency, pairKey } from '../src/engine/faultline.js';
import { demoSnapshot, DEMO_NOW } from '../src/engine/scenario.js';

const opts = { now: DEMO_NOW };

test('tie strength decays with age and ignores old interactions', () => {
  const ties = buildTies(
    [
      { a: 'x', b: 'y', channel: 'comment', at: '2026-12-07T09:00:00Z' },  // today: 2.0
      { a: 'y', b: 'x', channel: 'comment', at: '2026-11-07T09:00:00Z' },  // 30 days: 1.0
      { a: 'x', b: 'y', channel: 'mention', at: '2026-06-01T09:00:00Z' },  // > 90 days: ignored
    ],
    opts
  );
  const t = ties.get(pairKey('x', 'y'));
  assert.ok(Math.abs(t.strength - 3) < 1e-9);
  assert.equal(t.counts.comment, 2);
  assert.equal(t.counts.mention, undefined);
});

test('urgency rises as the due date approaches', () => {
  const now = Date.parse(DEMO_NOW);
  assert.equal(urgency(null, now), 1);
  assert.equal(urgency('2027-03-01', now), 1);
  assert.equal(urgency('2026-12-01', now), 2);
  assert.ok(urgency('2026-12-17', now) > 1.5);
});

test('demo org: the Identity -> Payments dependency is the top human fault line', () => {
  const r = analyse(demoSnapshot(), opts);
  const top = r.faultLines.find((f) => f.state === 'gap');
  assert.equal(top.from, 'IDN-77');
  assert.equal(top.to, 'PAY-142');
  assert.equal(top.broker.id, 'priya');
  assert.ok(top.risk >= 80, `risk ${top.risk}`);
  assert.match(top.explanation, /no shared comment threads or mentions in 90 days/);
  assert.doesNotMatch(top.explanation, /PR|meeting|page/);
});

test('agent-owned work is never treated as covered, and names an accountable human', () => {
  const r = analyse(demoSnapshot(), opts);
  const mob = r.requirements.find((q) => q.to === 'MOB-31');
  assert.equal(mob.state, 'agent-owned');
  assert.equal(mob.coverage, 0);
  assert.equal(mob.steward.id, 'zoe');
});

test('chatter that no dependency needs does not count as coverage', () => {
  const r = analyse(demoSnapshot(), opts);
  const platMob = r.teamMatrix.find((c) => c.teams.join() === 'mob,plat');
  assert.ok(platMob.actual > 5, 'Platform and Mobile do talk');
  assert.equal(platMob.gap, 'fault', 'but the dependency between them is still uncovered');
});

test('healthy cross-team dependencies are covered directly', () => {
  const r = analyse(demoSnapshot(), opts);
  const d = r.requirements.find((q) => q.to === 'DATA-9');
  assert.equal(d.state, 'direct');
  assert.equal(d.risk, 0);
});

test('bridging the top fault line raises congruence', () => {
  const snap = demoSnapshot();
  const before = analyse(snap, opts);
  const top = before.faultLines.find((f) => f.from === 'IDN-77');
  const after = simulateBridge(snap, top, opts);
  assert.ok(after.congruence > before.congruence + 0.1);
  assert.equal(after.requirements.find((q) => q.from === 'IDN-77').state, 'direct');
});

test('done work creates no requirement', () => {
  const snap = demoSnapshot();
  snap.workItems = snap.workItems.map((w) => (['IDN-77', 'PAY-142'].includes(w.key) ? { ...w, status: 'Done' } : w));
  const r = analyse(snap, opts);
  assert.equal(r.requirements.find((q) => q.from === 'IDN-77'), undefined);
});

test('whoToTalkTo lists the counterparts of a work item for coding agents', () => {
  const out = whoToTalkTo(demoSnapshot(), ['PAY-142'], opts);
  const idn = out.find((x) => x.workItem === 'IDN-77');
  assert.equal(idn.owner, 'Mei Chen');
  assert.equal(idn.bridge, 'Priya Nair');
});

test('empty site: no links means perfect congruence and no fault lines', () => {
  const r = analyse({ people: [], teams: [], workItems: [], links: [], interactions: [] }, opts);
  assert.equal(r.congruence, 1);
  assert.equal(r.faultLines.length, 0);
});
