import test from 'node:test';
import assert from 'node:assert/strict';
import { analyse, buildTies, simulateBridge, whoToTalkTo, urgency, pairKey, findSteward, PRIORITY } from '../src/engine/faultline.js';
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

test('either side being Done ends the dependency', () => {
  for (const done of ['IDN-77', 'PAY-142']) {
    const snap = demoSnapshot();
    snap.workItems = snap.workItems.map((w) => (w.key === done ? { ...w, status: 'Done' } : w));
    assert.equal(analyse(snap, opts).requirements.find((q) => q.from === 'IDN-77' && q.to === 'PAY-142'), undefined, `${done} Done`);
  }
});

/** Two owners in different teams with a given number of comment threads today. */
function pairWith(threads) {
  return {
    teams: [{ id: 't1', name: 'One' }, { id: 't2', name: 'Two' }],
    people: [{ id: 'a', name: 'A', kind: 'human', teams: ['t1'] }, { id: 'b', name: 'B', kind: 'human', teams: ['t2'] }],
    workItems: [
      { key: 'A-1', assignee: 'a', team: 't1', dueDate: '2026-12-20', priority: 'High', status: 'In Progress' },
      { key: 'B-1', assignee: 'b', team: 't2', dueDate: '2026-12-20', priority: 'High', status: 'In Progress' },
    ],
    links: [{ from: 'A-1', to: 'B-1', type: 'blocks' }],
    interactions: [{ a: 'a', b: 'b', channel: 'comment', at: DEMO_NOW, w: threads }],
  };
}

test('coverage has no jump at the "they talk" threshold', () => {
  const cov = (w) => analyse(pairWith(w), opts).requirements[0].coverage;
  // comment weight 2 x w: threshold 2.0 is w = 1.
  assert.ok(Math.abs(cov(0.999) - cov(1)) < 0.01, `${cov(0.999)} vs ${cov(1)}`);
  assert.ok(cov(0.25) > 0 && cov(0.25) < cov(0.5) && cov(0.5) < cov(0.9), 'grows with the tie');
  assert.equal(cov(1.5), 1);
});

test('a due date that does not parse gives no urgency, never NaN', () => {
  assert.equal(urgency('not a date', Date.parse(DEMO_NOW)), 1);
  assert.equal(urgency(null, Date.parse(DEMO_NOW)), 1);
  const snap = pairWith(0);
  snap.workItems[0].dueDate = '2026-13-45';
  const r = analyse(snap, opts).requirements[0];
  assert.ok(Number.isFinite(r.risk) && Number.isFinite(r.weight), `risk ${r.risk}`);
});

test('no explanation anywhere in the sample mentions PRs, reviews, meetings or pages', () => {
  for (const f of analyse(demoSnapshot(), opts).faultLines) {
    assert.doesNotMatch(f.explanation, /pull request|\bPR\b|review|meeting|calendar|Confluence|page/i, `${f.from}: ${f.explanation}`);
  }
});

test('no accountable human is named for agent work when no teammate knows the other side', () => {
  const people = [{ id: 'h1', kind: 'human', teams: ['t'] }, { id: 'bot', kind: 'agent', teams: ['t'] }, { id: 'x', kind: 'human', teams: ['u'] }];
  assert.equal(findSteward(people, new Map(), 't', 'x'), null);
  const snap = pairWith(0);
  snap.people.push({ id: 'bot', name: 'Bot', kind: 'agent', teams: ['t1'] });
  snap.workItems[0].assignee = 'bot';
  const f = analyse(snap, opts).faultLines[0];
  assert.equal(f.state, 'agent-owned');
  assert.equal(f.steward, null);
  assert.match(f.explanation, /No accountable human is known yet/);
});

test('WP8: the five-week trend ends at today and stays in range', async () => {
  const { congruenceTrend } = await import('../src/engine/faultline.js');
  const snap = demoSnapshot();
  const t = congruenceTrend(snap, opts);
  assert.equal(t.length, 5);
  assert.equal(t.at(-1).at, DEMO_NOW.slice(0, 10));
  assert.ok(Math.abs(t.at(-1).congruence - analyse(snap, opts).congruence) < 0.001, 'last point is today');
  assert.ok(t.every((p) => p.congruence >= 0 && p.congruence <= 1));
  assert.deepEqual(congruenceTrend({ people: [], teams: [], workItems: [], links: [], interactions: [] }, opts).map((p) => p.congruence), [null, null, null, null, null]);
});

test('priority: the classic scheme and Critical weigh like their modern names; unknown names are Medium', () => {
  const risk = (priority) => {
    const snap = {
      teams: [{ id: 'A', name: 'A' }, { id: 'B', name: 'B' }],
      people: [{ id: 'a', name: 'A', teams: ['A'], kind: 'human' }, { id: 'b', name: 'B', teams: ['B'], kind: 'human' }],
      workItems: [{ key: 'A-1', assignee: 'a', team: 'A', priority }, { key: 'B-1', assignee: 'b', team: 'B', priority: 'Lowest' }],
      links: [{ from: 'B-1', to: 'A-1', type: 'blocks' }],
      interactions: [],
    };
    return analyse(snap, opts).requirements[0].risk;
  };
  assert.equal(risk('Critical'), risk('Highest'));
  assert.equal(risk('Blocker'), risk('Highest'));
  assert.equal(risk('Major'), risk('High'));
  assert.equal(risk('Something else'), risk('Medium'));
  assert.ok(PRIORITY.Informational < PRIORITY.Medium && PRIORITY.Minor === PRIORITY.Low && PRIORITY.Trivial === PRIORITY.Lowest);
});
