import test from 'node:test';
import assert from 'node:assert/strict';
import { toWorkItem, linksOf, interactionsFromComments, mentionsIn, isFaultlineComment } from '../src/data/jira.js';
import { bridgeComment } from '../src/bridge.js';
import { analyse } from '../src/engine/faultline.js';

const issue = (key, project, assignee, links = [], extra = {}) => ({
  key,
  fields: {
    summary: `${key} summary`,
    assignee: assignee ? { accountId: assignee.id, displayName: assignee.name, accountType: assignee.type ?? 'atlassian' } : null,
    status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } },
    duedate: '2026-12-16',
    priority: { name: 'High' },
    project: { key: project, id: '100', name: project },
    issuelinks: links,
    ...extra,
  },
});

const blocks = { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' };

test('Jira issues and links map to Faultline work items and dependencies', () => {
  const a = issue('IDN-77', 'IDN', { id: 'u-mei', name: 'Mei' }, [{ type: blocks, outwardIssue: { key: 'PAY-142' } }]);
  const b = issue('PAY-142', 'PAY', { id: 'u-arjun', name: 'Arjun' }, [{ type: blocks, inwardIssue: { key: 'IDN-77' } }]);
  assert.deepEqual(linksOf(a), [{ from: 'IDN-77', to: 'PAY-142', type: 'blocks' }]);
  assert.deepEqual(linksOf(b), [{ from: 'IDN-77', to: 'PAY-142', type: 'blocks' }]);
  const w = toWorkItem(a);
  assert.equal(w.team, 'IDN');
  assert.equal(w.assignee, 'u-mei');
  const relates = issue('X-1', 'X', null, [{ type: { name: 'Relates' }, outwardIssue: { key: 'Y-1' } }]);
  assert.equal(linksOf(relates)[0].type, 'relates');
});

test('agents arrive as accountType app and are treated as agents', () => {
  const w = toWorkItem(issue('MOB-31', 'MOB', { id: 'u-bot', name: 'Copilot', type: 'app' }));
  assert.equal(w.assigneeType, 'app');
});

test('comment threads and mentions become interactions', () => {
  const adf = (mention) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'mention', attrs: { id: mention } }] }] });
  const comments = [
    { author: { accountId: 'u1' }, created: '2026-12-01T10:00:00Z', body: adf('u3') },
    { author: { accountId: 'u2' }, created: '2026-12-02T10:00:00Z', body: { type: 'doc', content: [] } },
  ];
  const out = interactionsFromComments(comments, 'u2');
  assert.ok(out.some((x) => x.channel === 'mention' && x.a === 'u1' && x.b === 'u3'));
  assert.ok(out.some((x) => x.channel === 'comment' && [x.a, x.b].sort().join() === 'u1,u2'));
  assert.deepEqual([...mentionsIn(adf('zz'))], ['zz']);
});

test('a busy thread counts less per pair than a 1:1 exchange', () => {
  const c = (id) => ({ author: { accountId: id }, created: '2026-12-01T10:00:00Z', body: { type: 'doc', content: [] } });
  const pair = interactionsFromComments([c('a'), c('b')], null);
  const crowd = interactionsFromComments([c('a'), c('b'), c('c'), c('d'), c('e')], null);
  assert.equal(pair[0].w, 1);
  assert.equal(crowd.length, 10);
  assert.equal(crowd[0].w, 0.25);
});

test('end to end from Jira-shaped data: an unlinked pair across spaces is a fault line', () => {
  const issues = [
    issue('IDN-77', 'IDN', { id: 'u-mei', name: 'Mei' }, [{ type: blocks, outwardIssue: { key: 'PAY-142' } }]),
    issue('PAY-142', 'PAY', { id: 'u-arjun', name: 'Arjun' }),
  ];
  const workItems = issues.map((i) => toWorkItem(i));
  const people = [
    { id: 'u-mei', name: 'Mei', kind: 'human', teams: ['IDN'] },
    { id: 'u-arjun', name: 'Arjun', kind: 'human', teams: ['PAY'] },
  ];
  const r = analyse({ teams: [{ id: 'IDN', name: 'IDN' }, { id: 'PAY', name: 'PAY' }], people, workItems, links: linksOf(issues[0]), interactions: [] }, { now: '2026-12-07T00:00:00Z' });
  assert.equal(r.faultLines.length, 1);
  assert.equal(r.faultLines[0].state, 'gap');
});

test('bridge comment mentions both owners and the broker, never an agent', () => {
  const peopleById = new Map([
    ['a', { id: 'a', name: 'Arjun', kind: 'human' }],
    ['b', { id: 'b', name: 'Mei', kind: 'human' }],
    ['p', { id: 'p', name: 'Priya', kind: 'human' }],
  ]);
  const doc = bridgeComment({ fault: { a: 'a', b: 'b', broker: { id: 'p' }, state: 'gap' }, peopleById, otherKey: 'IDN-77', due: '2026-12-16' });
  const mentions = JSON.stringify(doc).match(/"type":"mention"/g) ?? [];
  assert.equal(mentions.length, 3);
  assert.match(JSON.stringify(doc), /Priya has worked with both sides/);
});

test('bridge comment: each side states the dependency its own way round', () => {
  const peopleById = new Map([['a', { id: 'a', name: 'Arjun', kind: 'human' }], ['b', { id: 'b', name: 'Mei', kind: 'human' }]]);
  const fault = { from: 'IDN-77', to: 'PAY-142', a: 'a', b: 'b', state: 'gap' };
  const first = (doc) => doc.content[0].content.map((n) => n.text).join('');
  const onBlocker = first(bridgeComment({ fault, peopleById, otherKey: 'PAY-142' }));
  const onBlocked = first(bridgeComment({ fault, peopleById, otherKey: 'IDN-77' }));
  assert.ok(onBlocker.startsWith('Faultline: PAY-142 depends on this work.'), onBlocker);
  assert.ok(onBlocked.startsWith('Faultline: this work depends on IDN-77.'), onBlocked);
  for (const t of [onBlocker, onBlocked]) assert.ok(isFaultlineComment({ body: { content: [{ content: [{ type: 'text', text: t }] }] } }), 'still recognised as Faultline\'s own');
});

test("Faultline's own comments and app authors are not evidence that people talk", () => {
  const p = (...content) => ({ type: 'doc', content: [{ type: 'paragraph', content }] });
  const text = (t) => ({ type: 'text', text: t });
  const mention = (id) => ({ type: 'mention', attrs: { id } });
  const at = '2026-12-01T10:00:00Z';
  const bridge = { author: { accountId: 'arjun', accountType: 'atlassian' }, created: at, body: p(text('Faultline: this work depends on IDN-77. '), mention('mei'), text(' and '), mention('arjun')) };
  const nudge = { author: { accountId: 'app1', accountType: 'app' }, created: at, body: p(mention('priya'), text(', two days ago Faultline suggested you connect '), mention('mei')) };
  const alert = { author: { accountId: 'app1', accountType: 'app' }, created: at, body: p(text('Faultline: new cross-team dependency (IDN-77 blocks PAY-142), risk 93/100.')) };
  const bot = { author: { accountId: 'bot', accountType: 'app' }, created: at, body: p(text('Build passed for '), mention('mei')) };
  const human = { author: { accountId: 'mei', accountType: 'atlassian' }, created: at, body: p(text('Thursday works.')) };
  assert.deepEqual(interactionsFromComments([bridge, nudge, alert, bot], null), [], 'nothing from Faultline or apps');
  assert.deepEqual(interactionsFromComments([bridge, human], null), [], 'one real author is not a conversation');
  assert.ok(isFaultlineComment(bridge) && isFaultlineComment(nudge) && isFaultlineComment(alert) && !isFaultlineComment(human));
});

test('a pair is as recent as the OLDER of the two latest comments', () => {
  const c = (id, created) => ({ author: { accountId: id }, created, body: { type: 'doc', content: [] } });
  const out = interactionsFromComments([c('a', '2026-09-18T10:00:00Z'), c('b', '2026-12-06T10:00:00Z'), c('b', '2026-10-01T10:00:00Z')], null);
  assert.equal(out.length, 1);
  assert.equal(out[0].at, '2026-09-18T10:00:00Z', 'a spoke 80 days ago, b yesterday: the pair counts as 80 days ago');
  const again = interactionsFromComments([c('a', '2026-09-18T10:00:00Z'), c('a', '2026-12-05T10:00:00Z'), c('b', '2026-12-06T10:00:00Z')], null);
  assert.equal(again[0].at, '2026-12-05T10:00:00Z', "each person's LATEST comment is what counts");
});
