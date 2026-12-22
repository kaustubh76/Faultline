import test from 'node:test';
import assert from 'node:assert/strict';
import { analyse, isCovered } from '../src/engine/faultline.js';
import { demoSnapshot, DEMO_NOW } from '../src/engine/scenario.js';
import { summarise } from '../src/summary.js';
import { coordinationAnswer } from '../src/actions/answers.js';

const opts = { now: DEMO_NOW };
const minutesBefore = (m) => new Date(Date.parse(DEMO_NOW) - m * 60_000).toISOString();

// The headline sample fault line: Mei (IDN-77) blocks Arjun (PAY-142); they have never talked.
function withMention(at) {
  const snap = demoSnapshot();
  snap.interactions = [...snap.interactions, { a: 'arjun', b: 'mei', channel: 'mention', at }];
  return snap;
}

test('a reply seconds old covers the dependency: risk 0 is not a fault line', () => {
  // Live on 22 Dec: the owner's reply mentioning the other owner decayed to 1.99999 of the 2.0
  // threshold, so the dependency stayed a "fault line" at risk 0, explained as "only 1 mention in
  // 90 days, not enough to count as talking", next to a bridge that said Connected.
  const snap = withMention(minutesBefore(2));
  const r = analyse(snap, opts);
  const q = r.requirements.find((x) => x.from === 'IDN-77' && x.to === 'PAY-142');
  assert.ok(q.coverage < 1 && q.coverage > 0.999, `coverage ${q.coverage}`);
  assert.equal(q.risk, 0);
  assert.ok(isCovered(q));
  assert.equal(r.faultLines.some((f) => f.from === 'IDN-77' && f.to === 'PAY-142'), false);

  const view = summarise(snap, r, []);
  assert.ok(view.covered.some((c) => c.from === 'IDN-77' && c.to === 'PAY-142'), 'listed as covered');
  assert.equal(view.faultLines.some((f) => f.from === 'IDN-77' && f.to === 'PAY-142'), false);

  const dep = coordinationAnswer(snap, 'PAY-142', opts).dependencies.find((d) => d.otherSide === 'IDN-77');
  assert.equal(dep.risk, 0);
  assert.equal(dep.explanation, 'The two owners are in recent contact.');
});

test('a single mention a month old still leaves a fault line, and says why', () => {
  const snap = withMention(minutesBefore(30 * 24 * 60));
  const r = analyse(snap, opts);
  const f = r.faultLines.find((x) => x.from === 'IDN-77' && x.to === 'PAY-142');
  assert.ok(f, 'still a fault line');
  assert.ok(f.risk > 0 && !isCovered(f));
  assert.match(f.explanation, /1 mention/);
});

test('covered: at the threshold, or so close that the risk rounds to 0', () => {
  assert.equal(isCovered({ coverage: 1, risk: 0 }), true);
  assert.equal(isCovered({ coverage: 0.99999, risk: 0 }), true);
  assert.equal(isCovered({ coverage: 0.5, risk: 12 }), false);
  assert.equal(isCovered({ coverage: 0, risk: 93 }), false);
});

test('the sample org is unchanged: same fault lines, risks and congruence', () => {
  const r = analyse(demoSnapshot(), opts);
  assert.deepEqual(
    r.faultLines.map((f) => `${f.from}>${f.to}:${f.risk}`),
    ['IDN-77>PAY-142:93', 'PLAT-12>MOB-31:92', 'IDN-80>MOB-35:36', 'PLAT-25>MOB-40:18'],
  );
  assert.equal(r.congruence.toFixed(4), '0.5753');
});
