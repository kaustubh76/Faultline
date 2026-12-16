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
import { pickBase, GATEWAY } from '../seed/cast-auth.mjs';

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

test('a dry run with no seed/cast.json says so, at the start and the end', async () => {
  const missing = path.join(os.tmpdir(), `faultline-cast-none-${process.pid}.json`);
  fs.rmSync(missing, { force: true });
  const out = await run('node', ['seed/cast.mjs', '--dry-run'], { env: { ...process.env, FAULTLINE_CAST_CONFIG: missing } });
  const banner = 'DRY RUN with placeholder settings: nothing was written, and seed/cast.json is missing.';
  assert.equal(out.stdout.split(banner).length - 1, 2, out.stdout);
  assert.ok(out.stdout.trimEnd().endsWith(banner), 'the last thing it says');
});

test('check refuses --dry-run: it is only useful signed in for real', async () => {
  await assert.rejects(run('node', ['seed/cast.mjs', 'check', '--dry-run']), /check never writes anything\. Run "npm run cast -- check" without --dry-run/);
});

test('cast check signs in all three accounts and writes nothing', async () => {
  const jira = await startMockJira();
  const cfgPath = path.join(os.tmpdir(), `faultline-cast-check-${process.pid}.json`);
  const who = { you: 'arjun@demo.test', mei: 'mei@demo.test', priya: 'priya@demo.test' };
  fs.writeFileSync(cfgPath, JSON.stringify({ site: jira.url, ...Object.fromEntries(Object.entries(who).map(([r, email]) => [r, { email, token: 't' }])) }));
  const cast = (...a) => run('node', ['seed/cast.mjs', ...a], { env: { ...process.env, FAULTLINE_CAST_CONFIG: cfgPath } });
  try {
    const before = await cast('check');
    assert.match(before.stdout, /you\s+= arjun\nmei\s+= mei\npriya = priya/);
    assert.match(before.stdout, /the "mei" account is named "mei", not "Mei Chen"/);
    assert.match(before.stdout, /NWPAY will be created/);
    assert.match(before.stdout, /Couldn't tell whether your account can create spaces/, 'the mock has no permissions call');
    assert.match(before.stdout, /Not seeded yet/);
    assert.match(before.stdout, /Nothing was written\.$/m);
    const writes = jira.state.log.filter((l) => !l.startsWith('GET ') && l !== 'POST /rest/api/3/search/jql');
    assert.deepEqual(writes, [], 'check only reads');
    assert.equal(jira.state.issues.size, 0);

    const seeded = await cast();
    assert.match(seeded.stdout, /Seeded http:\/\/127\.0\.0\.1:\d+: 3 new spaces \(0 reused\), 5 work items \([A-Z]+-\d+(, [A-Z]+-\d+){4}\), 5 comments, 2 links\./);
    const after = await cast('check');
    assert.match(after.stdout, /NWPAY exists \(it will be reused\)/);
    assert.match(after.stdout, /Already seeded: 5 work items labelled faultline-seed/);
  } finally {
    jira.server.close();
    fs.rmSync(cfgPath, { force: true });
  }
});

test('"you" can be left out of cast.json: it is the JIRA_EMAIL account', async () => {
  const jira = await startMockJira();
  const cfgPath = path.join(os.tmpdir(), `faultline-cast-env-${process.pid}.json`);
  fs.writeFileSync(cfgPath, JSON.stringify({ site: jira.url, mei: { email: 'mei@demo.test', token: 't' }, priya: { email: 'priya@demo.test', token: 't' } }));
  try {
    const out = await run('node', ['seed/cast.mjs', 'check'], { env: { ...process.env, FAULTLINE_CAST_CONFIG: cfgPath, JIRA_EMAIL: 'arjun@demo.test', JIRA_API_TOKEN: 't' } });
    assert.match(out.stdout, /you\s+= arjun \(the JIRA_EMAIL account\)\nmei\s+= mei\npriya = priya/);
    assert.match(out.stdout, /Nothing was written\.$/m);
  } finally {
    jira.server.close();
    fs.rmSync(cfgPath, { force: true });
  }
});

// A plain API token works at the site; a token "with scopes" gets a 401 there and works only
// through Atlassian's gateway. pickBase finds which, per account.
test('pickBase: a plain token stays on the site, a scoped one goes through the gateway', async () => {
  const fake = (routes) => {
    const calls = [];
    const f = async (url, init = {}) => {
      calls.push({ url, auth: init.headers?.Authorization });
      const [status, body] = routes[url] ?? [404, {}];
      return { ok: status < 300, status, json: async () => body };
    };
    return { f, calls };
  };
  const site = 'https://demo.atlassian.net';
  const me = { accountId: 'a1', displayName: 'Arjun' };

  let { f, calls } = fake({ [`${site}/rest/api/3/myself`]: [200, me] });
  assert.deepEqual(await pickBase(site, 'Basic x', f), { base: site, kind: 'plain', me });
  assert.equal(calls.length, 1);

  ({ f, calls } = fake({
    [`${site}/rest/api/3/myself`]: [401, {}],
    [`${site}/_edge/tenant_info`]: [200, { cloudId: 'c-123' }],
    [`${GATEWAY}/c-123/rest/api/3/myself`]: [200, me],
  }));
  assert.deepEqual(await pickBase(site, 'Basic x', f), { base: 'https://api.atlassian.com/ex/jira/c-123', kind: 'scoped', me });
  assert.equal(calls.at(-1).auth, 'Basic x', 'the same token, sent to the gateway');

  ({ f } = fake({ [`${site}/rest/api/3/myself`]: [401, {}], [`${site}/_edge/tenant_info`]: [200, { cloudId: 'c-123' }], [`${GATEWAY}/c-123/rest/api/3/myself`]: [401, {}] }));
  assert.deepEqual(await pickBase(site, 'Basic wrong', f), { status: 401 }, 'a wrong token fails both ways');

  ({ f, calls } = fake({ ['http://127.0.0.1:9/rest/api/3/myself']: [401, {}] }));
  assert.deepEqual(await pickBase('http://127.0.0.1:9', 'Basic x', f), { status: 401 });
  assert.equal(calls.length, 1, 'no gateway for a site that is not on atlassian.net');
});
