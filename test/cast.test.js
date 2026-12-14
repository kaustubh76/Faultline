import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { startMockJira } from './mock-jira.mjs';
import { fetchClient } from '../src/data/fetch-client.js';
import { collect, BUDGETS } from '../src/data/collect.js';
import { analyse } from '../src/engine/faultline.js';

const run = promisify(execFile);

// The live cast (seed/cast.mjs), run for real against the mock Jira, then read back the way the
// space page reads it (collect -> analyse, as you). This is the story the video depends on.
test('the small real cast: a fault line with Priya as bridge, a covered link, then Connected', async () => {
  const jira = await startMockJira();
  const cfgPath = path.join(os.tmpdir(), `faultline-cast-${process.pid}.json`);
  const who = { you: 'arjun@demo.test', mei: 'mei@demo.test', priya: 'priya@demo.test' };
  fs.writeFileSync(cfgPath, JSON.stringify({ site: jira.url, ...Object.fromEntries(Object.entries(who).map(([r, email]) => [r, { email, token: 't' }])) }));
  const cast = (...a) => run('node', ['seed/cast.mjs', ...a], { env: { ...process.env, FAULTLINE_CAST_CONFIG: cfgPath } });
  const you = fetchClient({ site: jira.url, email: who.you, token: 't' });
  const read = async () => {
    const { snapshot } = await collect({ client: you, jql: 'project = NWPAY AND issueLinkType is not EMPTY AND statusCategory != Done ORDER BY duedate ASC', budget: BUDGETS.page });
    const r = analyse(snapshot);
    const by = (summary) => snapshot.workItems.find((w) => w.summary.startsWith(summary)).key;
    const req = (a, b) => r.requirements.find((q) => q.from === by(a) && q.to === by(b));
    return { r, req };
  };
  try {
    const out = await cast();
    assert.match(out.stdout, /Created space NWPAY/);
    assert.match(out.stdout, /Link direction flipped/, 'the mock uses the reversed convention; the cast must detect it');
    assert.equal(jira.state.issues.size, 5);
    assert.ok([...jira.state.issues.values()].every((i) => i.labels.includes('faultline-seed')));
    await assert.rejects(cast(), /Already seeded/, 'never seeds twice');

    let { r, req } = await read();
    const fault = req('Rotating refresh tokens', 'Move ledger writes');
    assert.equal(fault.state, 'gap', 'you and Mei have never talked');
    assert.ok(fault.risk >= 80, `risk ${fault.risk}`);
    assert.equal(fault.broker?.id, 'acc-priya', 'Priya is the suggested bridge');
    assert.equal(req('Upgrade Postgres', 'Ledger read replicas').coverage, 1, 'you and Priya talk: covered');
    assert.ok(r.congruence < 0.6);

    const reply = await cast('reply', '--both');
    assert.match(reply.stdout, /Mei replied to you/);
    ({ req } = await read());
    assert.equal(req('Rotating refresh tokens', 'Move ledger writes').coverage, 1, 'after the reply and answer: connected');

    const reset = await cast('reset');
    assert.match(reset.stdout, /Deleted 5 work items/);
    assert.equal(jira.state.issues.size, 0);
  } finally {
    jira.server.close();
    fs.rmSync(cfgPath, { force: true });
  }
});

test('the cast refuses a bad config before writing anything', async () => {
  const cfgPath = path.join(os.tmpdir(), `faultline-cast-bad-${process.pid}.json`);
  fs.writeFileSync(cfgPath, JSON.stringify({ site: 'https://x.atlassian.net', you: { email: 'a', token: 'b' }, mei: { email: 'c' } }));
  try {
    await assert.rejects(run('node', ['seed/cast.mjs'], { env: { ...process.env, FAULTLINE_CAST_CONFIG: cfgPath } }), /"mei" needs "email" and "token"/);
  } finally {
    fs.rmSync(cfgPath, { force: true });
  }
});
