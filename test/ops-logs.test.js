// The probes are gone (16 Dec); what stays in `forge logs` is one line per action call, per new
// link and per hourly run: outcomes and counts only, never inputs, keys, ids or names.
import test from 'node:test';
import assert from 'node:assert/strict';
import { action, isRefusal } from '../src/actions/index.js';
import { linkLogFields } from '../src/triggers/issuelink.js';
import { bridgeLogFields } from '../src/triggers/jobs.js';
import { notFound } from '../src/service.js';

const recorder = () => {
  const lines = [];
  return { lines, log: (tag, fields, level = 'log') => lines.push({ tag, fields, level }) };
};

test('FAULTLINE_ACTION: ok, refused and error, with no inputs or ids; only real failures are errors', async () => {
  const r = recorder();
  const payload = (extra = {}) => ({ issueKey: 'PAY-142', context: { cloudId: 'c-1', moduleKey: 'who-to-talk-to', ...extra } });

  assert.deepEqual(await action('who-to-talk-to', async () => ({ verdict: 'fine' }), r)(payload({ jira: { issueKey: 'PAY-142' } })), { verdict: 'fine' });
  assert.deepEqual(await action('check-coordination', async () => { throw new Error('Give a work item key, for example PAY-142.'); }, r)(payload()),
    { error: 'Give a work item key, for example PAY-142.' });
  assert.deepEqual(await action('find-fault-lines', async () => { throw notFound("There's no space NOPE, or you can't see it."); }, r)(payload()),
    { error: "There's no space NOPE, or you can't see it." });
  assert.deepEqual(await action('open-bridge', async () => ({ error: 'The sample org is fictional.' }), r)(payload()), { error: 'The sample org is fictional.' });
  const boom = Object.assign(new Error('Jira 500 on /rest/api/3/search/jql for 5b10ac8d82e05b22cc7d4ef5'), { status: 500 });
  assert.match((await action('find-fault-lines', async () => { throw boom; }, r)(payload())).error, /^Jira 500/);

  const actions = r.lines.filter((l) => l.tag === 'FAULTLINE_ACTION').map((l) => l.fields);
  assert.deepEqual(actions.map((f) => [f.action, f.outcome, f.jiraContext]), [
    ['who-to-talk-to', 'ok', true],
    ['check-coordination', 'refused', false],
    ['find-fault-lines', 'refused', false],
    ['open-bridge', 'refused', false],
    ['find-fault-lines', 'error', false],
  ]);
  for (const f of actions) {
    assert.deepEqual(Object.keys(f).sort(), ['action', 'jiraContext', 'ms', 'outcome']);
    assert.ok(Number.isFinite(f.ms) && f.ms >= 0);
  }
  const errors = r.lines.filter((l) => l.tag === 'FAULTLINE_ERROR');
  assert.equal(errors.length, 1, 'a refusal is an answer, not an error');
  assert.equal(errors[0].level, 'error');
  assert.doesNotMatch(errors[0].fields.message, /5b10ac8d82e05b22cc7d4ef5/, 'scrubbed');
  assert.doesNotMatch(JSON.stringify(r.lines), /PAY-142|c-1/, 'no inputs or ids in any line');

  assert.equal(isRefusal(new Error('Give a sprint of "current", "next" or "backlog".')), true);
  assert.equal(isRefusal(notFound('MOBL-999 doesn\'t exist, or you can\'t see it.')), true);
  assert.equal(isRefusal(Object.assign(new Error('Jira 404 on /rest/api/3/issue/X'), { status: 404 })), false, "Jira's own 404 is not a refusal we wrote");
});

test('FAULTLINE_LINK: whether the trigger commented, why, and the risk; never the work item keys', () => {
  assert.deepEqual(linkLogFields({ verdict: 'risky', risk: 92, commented: 'PAY-142', link: { from: 'IDN-77', to: 'PAY-142' } }), { commented: true, reason: 'risky', risk: 92 });
  assert.deepEqual(linkLogFields({ verdict: 'covered', risk: 12, link: { from: 'A-1', to: 'B-1' } }), { commented: false, reason: 'covered', risk: 12 });
  assert.deepEqual(linkLogFields({ skipped: 'self-generated' }), { commented: false, reason: 'self-generated', risk: null });
  assert.doesNotMatch(JSON.stringify(linkLogFields({ verdict: 'risky', risk: 92, commented: 'PAY-142', link: { from: 'IDN-77', to: 'PAY-142' } })), /PAY-142|IDN-77/);
});

test('FAULTLINE_BRIDGES: counts of what the hourly follow-up did', () => {
  assert.deepEqual(bridgeLogFields([]), { checked: 0, nudged: 0, connected: 0, stale: 0 });
  assert.deepEqual(bridgeLogFields([
    { id: 'A-1__B-1', status: 'nudged', action: 'nudge' },
    { id: 'A-2__B-2', status: 'connected', action: null },
    { id: 'A-3__B-3', status: 'stale', action: null },
    { id: 'A-4__B-4', status: 'open', action: null },
  ]), { checked: 4, nudged: 1, connected: 1, stale: 1 });
});
