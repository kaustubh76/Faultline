// Phase 5b, F2/F4/F6: deadline words, the "mine" scope for the Broker and MCP, the copyable summary.
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyse, deadlineText } from '../src/engine/faultline.js';
import { demoSnapshot, DEMO_NOW } from '../src/engine/scenario.js';
import { summarise } from '../src/summary.js';
import { summaryText } from '../src/ui/format.js';
import { faultLinesAnswer, coordinationAnswer, consultAnswer, MINE_SCOPE } from '../src/actions/answers.js';
import { isMine } from '../src/actions/index.js';
import { sampleFaultLines } from '../src/actions/sample.js';

const sampleView = () => {
  const snap = demoSnapshot();
  return summarise(snap, analyse(snap, { now: DEMO_NOW }), [], { computedAt: DEMO_NOW });
};

test('deadline words: due date, sprint end or release, and where they come from', () => {
  assert.equal(deadlineText({ due: null }), null);
  assert.equal(deadlineText({ due: '2026-12-18', dueKind: 'due', dueKey: 'A-1' }), 'Due 2026-12-18 (A-1)');
  assert.equal(deadlineText({ due: '2026-12-18', dueKind: 'sprint', dueLabel: 'Sprint 12', dueKey: 'A-1' }), 'Sprint 12 ends 2026-12-18 (A-1)');
  assert.equal(deadlineText({ due: '2026-12-20', dueKind: 'release', dueLabel: '2.4', dueKey: 'B-2' }), 'Release 2.4 on 2026-12-20 (B-2)');
  assert.equal(deadlineText({ due: '2026-12-18' }), 'Due 2026-12-18', 'old stored views have no kind or key');
  assert.equal(deadlineText({ due: '2026-12-18', dueKind: 'sprint', dueLabel: 'Sprint 12' }, { short: true }), 'Sprint 12 ends 2026-12-18');
  assert.equal(deadlineText({ due: '2026-12-18' }, { short: true }), 'first due 2026-12-18');
});

test('the Broker and MCP say where a deadline comes from, and when the blocked work has started', () => {
  const answer = sampleFaultLines();
  const head = answer.faultLines.find((f) => f.dependency === 'IDN-77 blocks PAY-142');
  assert.equal(head.deadline, 'Release Identity 3.2 on 2026-12-16 (IDN-77)');
  assert.equal(head.workStarted, true);
  const snap = demoSnapshot();
  const coord = coordinationAnswer(snap, 'PAY-142', { now: DEMO_NOW });
  assert.ok(coord.dependencies.every((d) => 'deadline' in d));
  const consult = consultAnswer(snap, 'PAY-142', { now: DEMO_NOW });
  assert.equal(consult.consult.find((o) => o.workItem === 'IDN-77').deadline, 'Release Identity 3.2 on 2026-12-16 (IDN-77)');
});

test('scope "mine": recognised in plain words, and the answer says what it covers', () => {
  for (const s of ['mine', 'Mine', ' my ', 'my work', 'me']) assert.equal(isMine({ scope: s }), true, s);
  for (const s of [undefined, '', 'space', 'PAY']) assert.equal(isMine({ scope: s }), false, String(s));
  const mine = faultLinesAnswer(sampleView(), { mine: true });
  assert.equal(mine.space, null);
  assert.equal(mine.scope, MINE_SCOPE);
  const space = faultLinesAnswer(sampleView(), { space: 'PAY' });
  assert.equal(space.space, 'PAY');
  assert.equal('scope' in space, false);
});

test('Copy summary: the fault lines on screen as plain text, with deadlines, bridges and no counts', () => {
  const view = { ...sampleView(), bridges: [{ from: 'IDN-80', to: 'MOB-35', status: 'nudged' }] };
  const open = view.faultLines.filter((f) => f.risk >= 30);
  const text = summaryText(view, open, { title: 'Faultline: PAY', date: new Date('2026-12-15T09:00:00Z') });
  const lines = text.split('\n');
  assert.equal(lines[0], 'Faultline: PAY, 2026-12-15');
  assert.equal(lines[1], 'Congruence 58%. 3 open fault lines in 8 dependencies.');
  assert.match(text, /1\. IDN-77 blocks PAY-142: risk 93, not talking\n {3}Mei Chen and Arjun Mehta\. Release Identity 3\.2 on 2026-12-16 \(IDN-77\)\. Work started\.\n {3}Bridge: Priya Nair\./);
  assert.match(text, /Accountable human: Zoe Laurent\./, 'agent-owned work names the accountable human');
  assert.match(text, /Bridge: Ben Adeyemi \(bridge open, nudged once\)\./);
  assert.doesNotMatch(text, /comment thread|mention|<|>/, 'no counts, no markup');
  assert.match(summaryText(view, [], { title: 'Faultline: my work' }), /No fault lines to talk about\.$/);
});
