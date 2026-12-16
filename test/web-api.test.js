import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { startMockJira } from './mock-jira.mjs';
import { createApi } from '../web/core.js';
import { readConfig } from '../web/config.js';
import { requestClient } from '../web/client.js';
import { jiraKv, readBridge, isBridgeComment } from '../web/jira-kv.js';
import { DECLARATIONS, MAX_ROUNDS } from '../web/gemini.js';
import { startServer } from '../web/dev-server.mjs';

const run = promisify(execFile);
const TOKEN = 'tok-secret-1234567890';
const PASS = 'open sesame';
const PROMPT = fs.readFileSync(new URL('../assets/agent-prompt.md', import.meta.url), 'utf8');

/** The mock Jira with the real cast seeded into it (NWPAY, NWIDN, NWPLT), as on the live site. */
async function castJira() {
  const jira = await startMockJira();
  const cfgPath = path.join(os.tmpdir(), `faultline-web-${process.pid}-${Date.now()}.json`);
  const who = { you: 'arjun@demo.test', mei: 'mei@demo.test', priya: 'priya@demo.test' };
  fs.writeFileSync(cfgPath, JSON.stringify({ site: jira.url, ...Object.fromEntries(Object.entries(who).map(([r, email]) => [r, { email, token: 't' }])) }));
  const cast = (...a) => run('node', ['seed/cast.mjs', ...a], { env: { ...process.env, FAULTLINE_CAST_CONFIG: cfgPath } });
  await cast();
  const keyOf = (prefix) => [...jira.state.issues.values()].find((i) => i.summary.startsWith(prefix)).key;
  const close = () => { jira.server.close(); fs.rmSync(cfgPath, { force: true }); };
  return { jira, cast, keyOf, close, env: { JIRA_SITE: jira.url, JIRA_EMAIL: who.you, JIRA_API_TOKEN: TOKEN, FAULTLINE_SPACES: 'NWPAY,NWIDN,NWPLT', FAULTLINE_WRITE_PASSCODE: PASS } };
}

/** A stand-in for Gemini's REST API that replays scripted turns; Jira calls go to the mock. */
function fakeGemini(script) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    if (!String(url).startsWith('https://generativelanguage.googleapis.com/')) return fetch(url, init);
    const body = JSON.parse(init.body);
    calls.push({ url: String(url), headers: init.headers, body });
    const next = script(calls.length, body);
    if (next.status) return new Response(JSON.stringify({ error: { message: 'scripted' } }), { status: next.status });
    return new Response(JSON.stringify(next), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  return { fetchImpl, calls };
}
const say = (text) => ({ candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason: 'STOP' }] });
const callTool = (name, args = {}) => ({ candidates: [{ content: { role: 'model', parts: [{ functionCall: { name, args, id: 'c1' } }] } }] });
const ask = (text) => ({ messages: [{ role: 'user', text }], space: 'NWPAY' });

const noSecrets = (body, extra = []) => {
  const s = JSON.stringify(body);
  for (const bad of [TOKEN, PASS, 'acc-', '@demo.test', ...extra]) assert.ok(!s.includes(bad), `response leaks ${bad}`);
};

test('config: allowlist, defaults and a scoped-token base URL', () => {
  const c = readConfig({ FAULTLINE_SPACES: 'nwpay, bad key ,MOBL', JIRA_SITE: 'https://x.atlassian.net/', JIRA_BASE_URL: 'https://api.atlassian.com/ex/jira/abc/' });
  assert.deepEqual(c.spaces, ['NWPAY', 'MOBL']);
  assert.equal(c.site, 'https://x.atlassian.net');
  assert.equal(c.base, 'https://api.atlassian.com/ex/jira/abc');
  assert.deepEqual(c.gemini.models, ['gemini-3-flash-preview', 'gemini-3.5-flash-lite', 'gemini-flash-lite-latest']);
  assert.deepEqual(readConfig({ GEMINI_MODEL: 'a-1, b.2 ,bad model' }).gemini.models, ['a-1', 'b.2']);
  assert.equal(readConfig({}).passcode, '', 'no passcode: writes stay off');
});

test('not configured: the site says so instead of failing', async () => {
  const api = createApi({ env: {} });
  const s = await api.space({ key: 'NWPAY' });
  assert.equal(s.status, 503);
  assert.equal(s.body.notConnected, true);
  assert.equal((await api.chat(ask('hi'))).status, 503);
  assert.equal((await api.item({ key: 'NWPAY-1' })).status, 503);
});

test('space and item: the live story from Jira, no secrets, the allowlist holds', async () => {
  const site = await castJira();
  try {
    const api = createApi({ env: site.env });
    const s = await api.space({ key: 'nwpay' });
    assert.equal(s.status, 200, JSON.stringify(s.body));
    assert.equal(s.cache, 'short');
    assert.equal(s.body.live.space, 'NWPAY');
    assert.deepEqual(s.body.live.spaces, ['NWPAY', 'NWIDN', 'NWPLT']);
    assert.equal(s.body.live.writes, true);
    const tokens = site.keyOf('Rotating refresh tokens');
    const ledger = site.keyOf('Move ledger writes');
    const fault = s.body.faultLines.find((f) => f.from === tokens && f.to === ledger);
    assert.ok(fault, 'the fault line is there');
    assert.ok(fault.risk >= 80, `risk ${fault.risk}`);
    assert.equal(fault.bridge, 'priya', 'Priya is the bridge');
    assert.ok(s.body.covered.some((c) => c.from === site.keyOf('Upgrade Postgres')), 'the covered link');
    noSecrets(s.body);

    const auto = await api.space({});
    assert.equal(auto.status, 200);
    assert.equal(auto.body.live.space, 'NWPAY', 'no space named: the first one with dependencies');

    assert.equal((await api.space({ key: 'MOBL' })).status, 404, 'not on the allowlist');
    assert.equal((await api.space({ key: 'bad key' })).status, 400);

    const i = await api.item({ key: ledger.toLowerCase() });
    assert.equal(i.status, 200, JSON.stringify(i.body));
    assert.equal(i.body.key, ledger);
    assert.equal(i.body.url, `${site.jira.url}/browse/${ledger}`);
    assert.ok(i.body.blockedBy.some((b) => b.key === tokens), 'blocked by the tokens work');
    assert.ok(i.body.faultLines.some((f) => f.from === tokens), 'the panel shows the fault line');
    assert.deepEqual(i.body.comments, [], 'nobody has commented on the ledger work yet');
    assert.ok(i.body.covered.every((c) => c.from === ledger || c.to === ledger), 'covered is about this item only');
    noSecrets(i.body);
    const replicas = await api.item({ key: site.keyOf('Ledger read replicas') });
    assert.equal(replicas.status, 200);
    assert.deepEqual(replicas.body.comments.map((c) => c.author), ['priya', 'arjun', 'priya'], 'the real thread, oldest first');
    assert.match(replicas.body.comments[0].text, /replica lag numbers/);
    assert.ok(replicas.body.covered.some((c) => c.to === replicas.body.key), 'covered: the two owners talk');
    noSecrets(replicas.body);
    assert.equal((await api.item({ key: 'MOBL-1' })).status, 404);
    assert.equal((await api.item({ key: 'nonsense' })).status, 400);
  } finally {
    site.close();
  }
});

test('Refresh is rate-limited per visitor', async () => {
  const site = await castJira();
  try {
    const api = createApi({ env: site.env });
    for (let n = 0; n < 6; n++) assert.equal((await api.space({ key: 'NWPAY', force: '1' }, 'ip-1')).status, 200);
    const seventh = await api.space({ key: 'NWPAY', force: '1' }, 'ip-1');
    assert.equal(seventh.status, 429);
    assert.equal((await api.space({ key: 'NWPAY', force: '1' }, 'ip-2')).status, 200, 'other visitors are not affected');
  } finally {
    site.close();
  }
});

test('bridges: passcode-gated, posted to Jira, read back from Jira, then Connected', async () => {
  const site = await castJira();
  try {
    const tokens = site.keyOf('Rotating refresh tokens');
    const ledger = site.keyOf('Move ledger writes');
    const nComments = () => [...site.jira.state.comments.values()].reduce((n, l) => n + l.length, 0);
    const before = nComments();

    const off = createApi({ env: { ...site.env, FAULTLINE_WRITE_PASSCODE: '' } });
    assert.equal((await off.bridge({ from: tokens, to: ledger, passcode: '' })).status, 403, 'no passcode configured: writes off');

    // Only the blocked item's space is on the allowlist: dependencies cross spaces, and so do bridges.
    const space = ledger.split('-')[0];
    assert.notEqual(tokens.split('-')[0], space, 'the blocker lives in another space');
    const api = createApi({ env: { ...site.env, FAULTLINE_SPACES: space } });
    assert.equal((await api.bridge({ from: tokens, to: ledger })).status, 401);
    const wrong = await api.bridge({ from: tokens, to: ledger, passcode: 'open sesame!' });
    assert.equal(wrong.status, 401);
    assert.equal(wrong.body.passcode, true);
    assert.equal(nComments(), before, 'a wrong passcode posts nothing');
    assert.equal((await api.bridge({ from: 'MOBL-1', to: 'MOBL-2', passcode: PASS })).status, 404, 'neither side on the allowlist');
    const unlinked = await api.bridge({ from: 'MOBL-1', to: ledger, passcode: PASS });
    assert.equal(unlinked.status, 200);
    assert.equal(unlinked.body.ok, false, 'one side allowed, but no dependency between them');
    assert.match(unlinked.body.message, /No open dependency/);
    assert.equal(nComments(), before, 'nothing posted without a real dependency');

    const client = requestClient(readConfig(site.env));
    assert.equal(await jiraKv(client).get(`bridge:${tokens}__${ledger}`), null, 'no bridge yet');

    const opened = await api.bridge({ from: tokens, to: ledger, passcode: PASS });
    assert.equal(opened.status, 200, JSON.stringify(opened.body));
    assert.equal(opened.body.ok, true);
    assert.equal(opened.body.already, false);
    assert.equal(opened.body.bridge.status, 'open');
    noSecrets(opened.body);
    assert.equal(nComments(), before + 2, 'one comment on each work item');
    const posted = site.jira.state.comments.get(ledger).at(-1);
    assert.ok(isBridgeComment(posted, tokens), 'the comment is recognised as the bridge');
    const onBlocker = site.jira.state.comments.get(tokens).at(-1);
    const firstLine = onBlocker.body.content[0].content.filter((n) => n.type === 'text').map((n) => n.text).join('');
    assert.ok(firstLine.startsWith(`Faultline: ${ledger} depends on this work.`), `the blocker side reads the right way round: ${firstLine}`);
    assert.ok(isBridgeComment(onBlocker, ledger));
    const oldForm = { body: { content: [{ content: [{ type: 'text', text: `Faultline: this work depends on ${ledger}. ` }] }] } };
    assert.ok(isBridgeComment(oldForm, ledger), 'bridges posted in the earlier wording still count');

    const again = await api.bridge({ from: tokens, to: ledger, passcode: PASS });
    assert.equal(again.body.already, true, 'read back from Jira: never posted twice');
    assert.equal(nComments(), before + 2);

    const rec = await readBridge(requestClient(readConfig(site.env)), tokens, ledger);
    assert.equal(rec.status, 'open');
    assert.equal(rec.ownCommentIds.length, 2);
    assert.equal(rec.a, 'acc-mei');
    assert.equal(rec.b, 'acc-arjun');

    const view = await api.space({ key: space });
    assert.ok(view.body.bridges.some((b) => b.from === tokens && b.to === ledger && b.status === 'open'), 'the page shows the bridge');

    await site.cast('reply', '--both');
    const ledgerItem = await api.item({ key: ledger, fresh: '1' });
    assert.ok(ledgerItem.body.comments.some((c) => c.text.startsWith('@arjun, happy to sync')), 'a mention stored without its text is named');
    const done = await readBridge(requestClient(readConfig(site.env)), tokens, ledger);
    assert.equal(done.status, 'connected', 'the owners talked after the bridge opened');
    assert.ok(done.connectedAt);
    const healed = await api.space({ key: space });
    assert.ok(healed.body.covered.some((c) => c.from === tokens && c.to === ledger), 'the fault line is covered now');
    assert.ok(healed.body.bridges.some((b) => b.from === tokens && b.status === 'connected'));
  } finally {
    site.close();
  }
});

test('bridge attempts are rate-limited per visitor', async () => {
  const api = createApi({ env: { JIRA_EMAIL: 'a@b.c', JIRA_API_TOKEN: 'x', FAULTLINE_WRITE_PASSCODE: PASS, JIRA_SITE: 'http://127.0.0.1:9' } });
  for (let n = 0; n < 10; n++) assert.equal((await api.bridge({ from: 'NWPAY-1', to: 'NWPAY-2', passcode: 'no' }, 'ip')).status, 401);
  assert.equal((await api.bridge({ from: 'NWPAY-1', to: 'NWPAY-2', passcode: PASS }, 'ip')).status, 429, 'even the right passcode waits');
});

test('chat: Gemini calls Faultline\'s tools on live data and answers from them', async () => {
  const site = await castJira();
  try {
    const g = fakeGemini((n, body) => {
      if (n === 1) return callTool('find_fault_lines');
      const result = body.contents.at(-1).parts[0].functionResponse.response.result;
      return say(`Top: **${result.faultLines[0].dependency}** at risk ${result.faultLines[0].risk}.`);
    });
    const api = createApi({ env: { ...site.env, GEMINI_API_KEY: 'g-key', GEMINI_MODEL: 'gemini-test' }, fetchImpl: g.fetchImpl, prompt: PROMPT });
    const out = await api.chat(ask('Where are our fault lines?'), 'ip-c');
    assert.equal(out.status, 200, JSON.stringify(out.body));
    assert.match(out.body.reply, /blocks .* at risk \d+/);
    assert.deepEqual(out.body.used, [{ name: 'find_fault_lines', target: '' }]);
    assert.equal(g.calls.length, 2);
    const first = g.calls[0];
    assert.equal(first.url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent');
    assert.equal(first.headers['x-goog-api-key'], 'g-key');
    assert.match(first.body.systemInstruction.parts[0].text, /You are Faultline Broker/);
    assert.match(first.body.systemInstruction.parts[0].text, /looking at space NWPAY/);
    assert.match(first.body.systemInstruction.parts[0].text, /no "my work" here/, 'the site says "mine" means nothing for a shared account');
    assert.deepEqual(first.body.tools[0].functionDeclarations.map((d) => d.name), ['find_fault_lines', 'check_coordination', 'who_to_talk_to']);
    for (const d of first.body.tools[0].functionDeclarations) assert.ok(!('scope' in d.parameters.properties), `${d.name} has no scope on the public site`);
    const response = g.calls[1].body.contents.at(-1).parts[0].functionResponse;
    assert.equal(response.id, 'c1', 'the call id goes back with the answer');
    assert.equal(response.response.result.space, 'NWPAY', 'the tool read the live space');
    assert.equal(g.calls[1].body.contents.at(-2).role, 'model', "Gemini's own turn is sent back unchanged");
    noSecrets(out.body, ['g-key']);
  } finally {
    site.close();
  }
});

test('chat: sprint, backlog and epic views, checked before JQL, on the demo spaces only', async () => {
  const site = await castJira();
  try {
    const seen = [];
    const calls = [
      { projectKey: 'NWPAY', sprint: 'current' },
      { sprint: 'someday' },
      { epic: 'MOBL-2' },
      { epic: 'MOBL-2 OR project = X' },
      { sprint: 'backlog', dataset: 'sample' },
    ];
    // Five tool calls are more than one question may make: three on the first question, two on the next.
    let next = 0;
    let thisQuestion = 0;
    const g = fakeGemini((n, body) => {
      const part = body.contents.at(-1).parts[0];
      if (part.functionResponse) seen.push(part.functionResponse.response);
      else thisQuestion = 0;
      if (next < calls.length && thisQuestion < 3) { thisQuestion++; return callTool('find_fault_lines', calls[next++]); }
      return say('Done.');
    });
    const api = createApi({ env: { ...site.env, GEMINI_API_KEY: 'k' }, fetchImpl: g.fetchImpl, prompt: PROMPT });
    assert.equal((await api.chat(ask('What could derail the current sprint?'), 'ip-w')).status, 200);
    assert.equal((await api.chat(ask('And the epic?'), 'ip-w')).status, 200);
    const [sprint, bad, outside, injected, sample] = seen;
    assert.equal(sprint.result.space, 'NWPAY');
    assert.match(sprint.result.window.about, /current sprint/);
    assert.equal(typeof sprint.result.window.workItems, 'number');
    assert.match(bad.result.error, /^Give a /, 'an unknown sprint value is refused in plain words');
    assert.match(outside.result.error, /isn't one of the spaces/, 'an epic outside the demo spaces is refused');
    assert.match(injected.result.error, /^Give a /, 'nothing unchecked reaches JQL');
    assert.ok(sample.result.notes.some((n) => /no sprints or epics/.test(n)), 'the sample org says it has nothing to filter');
    const decl = g.calls[0].body.tools[0].functionDeclarations.find((d) => d.name === 'find_fault_lines');
    assert.deepEqual(Object.keys(decl.parameters.properties), ['projectKey', 'sprint', 'epic', 'dataset']);
  } finally {
    site.close();
  }
});

test('not found: a missing work item or space is refused in plain words, never shown as fine', async () => {
  const site = await castJira();
  try {
    const api = createApi({ env: { ...site.env, FAULTLINE_SPACES: 'NWGONE,NWPAY,NWIDN,NWPLT' } });
    const item = await api.item({ key: 'NWPAY-999' });
    assert.equal(item.status, 404, JSON.stringify(item.body));
    assert.equal(item.body.error, "NWPAY-999 doesn't exist, or you can't see it.");

    const gone = await api.space({ key: 'NWGONE' });
    assert.equal(gone.status, 404, JSON.stringify(gone.body));
    assert.equal(gone.body.error, "There's no space NWGONE, or you can't see it.");
    assert.equal(gone.body.notFound, true);

    const auto = await api.space({});
    assert.equal(auto.status, 200, JSON.stringify(auto.body));
    assert.equal(auto.body.live.space, 'NWPAY', 'a listed space that doesn\'t exist is skipped when none was asked for');

    const seen = [];
    const g = fakeGemini((n, body) => {
      if (n === 1) return callTool('check_coordination', { issueKey: 'NWPAY-999' });
      if (n === 2) { seen.push(body.contents.at(-1).parts[0].functionResponse.response.result); return callTool('find_fault_lines', { projectKey: 'NWGONE' }); }
      seen.push(body.contents.at(-1).parts[0].functionResponse.response.result);
      return say('Neither exists.');
    });
    const chat = createApi({ env: { ...site.env, FAULTLINE_SPACES: 'NWGONE,NWPAY,NWIDN,NWPLT', GEMINI_API_KEY: 'k' }, fetchImpl: g.fetchImpl, prompt: PROMPT });
    const out = await chat.chat(ask('Check NWPAY-999 and the NWGONE space'), 'ip-nf');
    assert.equal(out.status, 200, JSON.stringify(out.body));
    assert.equal(seen[0].error, "NWPAY-999 doesn't exist, or you can't see it.", 'the Broker hears the refusal, not "no dependencies"');
    assert.equal(seen[1].error, "There's no space NWGONE, or you can't see it.", 'not "congruence 100%"');
  } finally {
    site.close();
  }
});

test('chat: sample dataset, allowlist errors go to the model, and no write tool exists', async () => {
  const site = await castJira();
  try {
    const seen = [];
    const g = fakeGemini((n, body) => {
      if (n === 1) return callTool('check_coordination', { issueKey: 'PAY-142', dataset: 'sample' });
      if (n === 2) { seen.push(body.contents.at(-1).parts[0].functionResponse.response.result); return callTool('find_fault_lines', { projectKey: 'MOBL' }); }
      seen.push(body.contents.at(-1).parts[0].functionResponse.response.result);
      return say('Done.');
    });
    const api = createApi({ env: { ...site.env, GEMINI_API_KEY: 'k' }, fetchImpl: g.fetchImpl, prompt: PROMPT });
    const out = await api.chat(ask('Explain PAY-142 in the sample'), 'ip-s');
    assert.equal(out.status, 200, JSON.stringify(out.body));
    assert.equal(seen[0].dataset, 'sample', 'sample answers are labelled');
    assert.match(seen[1].error, /isn't one of the spaces/);
    assert.ok(!DECLARATIONS.some((d) => /bridge|open|comment|create/i.test(d.name)), 'read-only tools');
  } finally {
    site.close();
  }
});

test('chat: rounds are capped, the AI service\'s limits become plain words, input is checked', async () => {
  const site = await castJira();
  try {
    const loop = fakeGemini(() => callTool('find_fault_lines'));
    const api = createApi({ env: { ...site.env, GEMINI_API_KEY: 'k' }, fetchImpl: loop.fetchImpl, prompt: PROMPT });
    const out = await api.chat(ask('loop forever'), 'ip-l');
    assert.equal(out.status, 502);
    assert.equal(loop.calls.length, MAX_ROUNDS + 1);
    assert.equal(loop.calls.at(-1).body.toolConfig.functionCallingConfig.mode, 'NONE', 'the last round must answer in words');

    const busy = createApi({ env: { ...site.env, GEMINI_API_KEY: 'k' }, fetchImpl: fakeGemini(() => ({ status: 429 })).fetchImpl });
    const b = await busy.chat(ask('hi'), 'ip-b');
    assert.equal(b.status, 429);
    assert.match(b.body.error, /busy/);

    const ok = createApi({ env: { ...site.env, GEMINI_API_KEY: 'k' }, fetchImpl: fakeGemini(() => say('ok')).fetchImpl });
    assert.equal((await ok.chat({ messages: [] })).status, 400);
    assert.equal((await ok.chat({ messages: [{ role: 'model', text: 'hi' }] })).status, 400, 'the last turn must be the person');
    assert.equal((await ok.chat(ask('x'.repeat(501)))).status, 400);
    for (let n = 0; n < 8; n++) assert.equal((await ok.chat(ask('hi'), 'ip-r')).status, 200);
    assert.equal((await ok.chat(ask('hi'), 'ip-r')).status, 429, 'eight a minute per visitor');
  } finally {
    site.close();
  }
});

test('chat: an overloaded model hands over to the next, without reading Jira twice', async () => {
  const site = await castJira();
  try {
    const run = async (failFirst) => {
      let jiraReads = 0;
      const g = fakeGemini((n, body) => {
        if (failFirst && n === 2) return { status: 503 }; // the first model fails after its tool call
        const fr = body.contents.at(-1).parts[0].functionResponse;
        return fr ? say(`ok from ${fr.response.result.space}`) : callTool('find_fault_lines');
      });
      const counting = (url, init) => { if (!String(url).includes('generativelanguage')) jiraReads++; return g.fetchImpl(url, init); };
      const api = createApi({ env: { ...site.env, GEMINI_API_KEY: 'k', GEMINI_MODEL: 'm-one,m-two' }, fetchImpl: counting, prompt: PROMPT });
      const out = await api.chat(ask('Where are our fault lines?'), 'ip-f');
      return { api, g, out, reads: () => jiraReads };
    };
    const plain = await run(false);
    assert.equal(plain.out.body.model, 'm-one');
    const fell = await run(true);
    assert.equal(fell.out.status, 200, JSON.stringify(fell.out.body));
    assert.equal(fell.out.body.model, 'm-two');
    assert.equal(fell.out.body.reply, 'ok from NWPAY');
    assert.deepEqual(fell.g.calls.map((c) => c.url.match(/models\/([\w.-]+):/)[1]), ['m-one', 'm-one', 'm-two', 'm-two']);
    assert.equal(fell.reads(), plain.reads(), 'the retry reused the tool result: Jira was read once');
    await fell.api.chat(ask('And now?'), 'ip-f');
    assert.match(fell.g.calls.at(-2).url, /m-two/, 'the overloaded model is tried last for a while');
  } finally {
    site.close();
  }
});

test('http: methods, cache headers and bad JSON through the real server', async () => {
  const site = await castJira();
  const api = createApi({ env: site.env });
  const { server, url } = await startServer({ api, root: os.tmpdir() });
  try {
    const r = await fetch(`${url}/api/space?key=NWPAY`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('cache-control'), 'no-cache', 'browsers always ask again');
    assert.match(r.headers.get('vercel-cdn-cache-control'), /max-age=60/, 'only the CDN keeps it');
    assert.equal(r.headers.get('x-robots-tag'), 'noindex');
    assert.equal((await r.json()).live.space, 'NWPAY');
    const f = await fetch(`${url}/api/space?key=NWPAY&force=1`);
    assert.equal(f.headers.get('cache-control'), 'no-store');
    assert.equal(f.headers.get('vercel-cdn-cache-control'), null, 'Refresh is never kept');
    const e = await fetch(`${url}/api/space?key=ZZZ`);
    assert.equal(e.status, 404);
    assert.equal(e.headers.get('cache-control'), 'no-store', 'errors are never cached');
    assert.equal((await fetch(`${url}/api/space`, { method: 'POST' })).status, 405);
    assert.equal((await fetch(`${url}/api/bridge`, { method: 'POST', body: '{nope' })).status, 400);
    assert.equal((await fetch(`${url}/api/nothing`)).status, 404);
  } finally {
    server.close();
    site.close();
  }
});
