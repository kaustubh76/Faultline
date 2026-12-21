// The Broker that briefs (21 Dec): work item titles in every answer, the bridge brief ("To settle"),
// and the team seams for "which teams need to talk?".
import test from 'node:test';
import assert from 'node:assert/strict';
import { seededJira } from './helpers.mjs';
import { collect, BUDGETS } from '../src/data/collect.js';
import { analyse } from '../src/engine/faultline.js';
import { openBridge, bridgeComment, cleanAgenda, AGENDA_MAX } from '../src/bridge.js';
import { nudgeComment } from '../src/engine/bridges.js';
import { getComments, isFaultlineComment, mentionsIn } from '../src/data/jira.js';
import { teamSeams } from '../src/actions/answers.js';
import { findFaultLines, checkCoordination, whoToTalkTo } from '../src/actions/index.js';

const quiet = async (fn) => { const saved = console.log; console.log = () => {}; try { return await fn(); } finally { console.log = saved; } };
const sample = { dataset: 'sample', context: {} };
const textOf = (doc) => JSON.stringify(doc);

test('cleanAgenda: one plain line, no "To settle:" twice, at most 200 characters cut at a word', () => {
  assert.equal(cleanAgenda('  Agree the token\n format\tby 16 Dec  '), 'Agree the token format by 16 Dec');
  assert.equal(cleanAgenda('To settle: agree the format'), 'agree the format');
  assert.equal(cleanAgenda('Agenda:  agree the format'), 'agree the format');
  assert.equal(cleanAgenda('bell\u0007and\u0000nul'), 'bell and nul');
  for (const empty of [null, undefined, '', '   ', 'To settle:']) assert.equal(cleanAgenda(empty), null);
  const long = cleanAgenda(`${'word '.repeat(80)}end`);
  assert.ok(long.length <= AGENDA_MAX, `${long.length} chars`);
  assert.ok(long.endsWith('…'));
  assert.doesNotMatch(long, /\s…$/, 'cut at a word, no dangling space');
});

test('the bridge comment: "To settle" is a third paragraph of plain text, and it is still Faultline talking', () => {
  const people = new Map([['a', { id: 'a', name: 'Mei Chen', kind: 'human' }], ['b', { id: 'b', name: 'Arjun Mehta', kind: 'human' }], ['p', { id: 'p', name: 'Priya Nair', kind: 'human' }]]);
  const fault = { from: 'IDN-77', to: 'PAY-142', a: 'a', b: 'b', broker: { id: 'p' }, state: 'gap', dueKind: 'release', dueLabel: 'Identity 3.2', dueKey: 'IDN-77' };
  const without = bridgeComment({ fault, peopleById: people, otherKey: 'PAY-142', due: '2026-12-16' });
  assert.equal(without.content.length, 2, 'no agenda: the comment is as before');
  const doc = bridgeComment({ fault, peopleById: people, otherKey: 'PAY-142', due: '2026-12-16', agenda: 'Agree the refresh-token format @Arjun relies on, before 16 Dec' });
  assert.equal(doc.content.length, 3);
  const brief = doc.content[2].content;
  assert.deepEqual(brief[0], { type: 'text', text: 'To settle: ', marks: [{ type: 'strong' }] });
  assert.equal(brief[1].type, 'text', 'plain text: an "@name" in the agenda cannot ping anyone');
  assert.ok(isFaultlineComment({ body: doc }), 'still recognised as Faultline\'s own comment');
  assert.deepEqual([...mentionsIn(doc)].sort(), ['a', 'b', 'p'], 'mentions only the owners and the bridge person');
});

test('end to end: the brief is posted on both work items, kept on the record, and repeated in the nudge', async () => {
  const jira = await seededJira();
  try {
    const pay = jira.keyOf('Move ledger writes to idempotency keys');
    const idn = jira.keyOf('Rotating refresh tokens (token refresh v2)');
    const arjun = jira.as('arjun');
    const { snapshot } = await collect({ client: arjun, jql: `key in (${idn},${pay})`, budget: BUDGETS.panel });
    const fault = analyse(snapshot).requirements.find((r) => r.from === idn && r.to === pay);
    const agenda = 'To settle:  Agree the refresh-token format the ledger relies on,\nbefore the Identity release.';
    const bridge = await openBridge(arjun, snapshot, fault, undefined, { agenda });
    assert.equal(bridge.agenda, 'Agree the refresh-token format the ledger relies on, before the Identity release.');
    for (const key of [idn, pay]) {
      const posted = (await getComments(arjun, key)).at(-1);
      assert.match(textOf(posted.body), /To settle: .*Agree the refresh-token format the ledger relies on, before the Identity release\./);
    }
    const nudge = nudgeComment(bridge, bridge.names);
    assert.match(textOf(nudge), /To settle: Agree the refresh-token format/);
    assert.ok(isFaultlineComment({ body: nudge }), 'the nudge is still Faultline talking');
    const plain = await openBridge(arjun, snapshot, fault);
    assert.equal('agenda' in plain, false, 'no agenda, no field');
  } finally {
    jira.server.close();
  }
});

test('titles: every answer names its work items, the sample included', async () => {
  const f = await quiet(() => findFaultLines(sample));
  assert.deepEqual(f.faultLines[0].titles, { 'IDN-77': 'Rotating refresh tokens (token refresh v2)', 'PAY-142': 'Move ledger writes to idempotency keys' });
  assert.ok(f.faultLines.every((x) => Object.keys(x.titles).length === 2));
  const c = await quiet(() => checkCoordination({ ...sample, issueKey: 'PAY-142' }));
  assert.equal(c.title, 'Move ledger writes to idempotency keys');
  assert.equal(c.dependencies.find((d) => d.otherSide === 'IDN-77').otherSideTitle, 'Rotating refresh tokens (token refresh v2)');
  const w = await quiet(() => whoToTalkTo({ ...sample, issueKey: 'PAY-142' }));
  assert.equal(w.title, 'Move ledger writes to idempotency keys');
  assert.equal(w.consult[0].title, 'Rotating refresh tokens (token refresh v2)');
});

test('team seams: the team pairs that need each other most and talk least, from the answer and from a matrix', async () => {
  const f = await quiet(() => findFaultLines(sample));
  assert.ok(f.teamSeams.length >= 1 && f.teamSeams.length <= 3);
  assert.match(f.teamSeams[0].teams, / ↔ /);
  assert.match(f.teamSeams[0].covered, /^\d+%$/);
  const cell = (a, b, required, coverage, links, gap = 'fault') => ({ teams: [a, b], names: [a, b], required, coverage, links, gap });
  const seams = teamSeams([
    cell('Web', 'Pay', 2, 0.5, 2), // 1.0 uncovered
    cell('Ops', 'Pay', 3, 0, 1), // 3.0 uncovered: first
    cell('Web', 'Ops', 1, 1, 1, 'healthy'), // covered: never a seam
    cell('Data', 'Web', 0.5, 0, 1),
    cell('Data', 'Ops', 0.2, 0, 1),
  ]);
  assert.deepEqual(seams, [
    { teams: 'Ops ↔ Pay', dependencies: 1, covered: '0%' },
    { teams: 'Web ↔ Pay', dependencies: 2, covered: '50%' },
    { teams: 'Data ↔ Web', dependencies: 1, covered: '0%' },
  ]);
  assert.deepEqual(teamSeams([]), []);
});
