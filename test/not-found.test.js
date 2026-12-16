// S6 (16 Dec): Jira's search answers 200 with nothing for a key or space that doesn't exist, which
// read as "no dependencies" and "congruence 100%". An empty (or, on older sites, refused) search is
// now checked once with a direct read, and a 404 there is a refusal.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startMockJira } from './mock-jira.mjs';
import { fetchClient } from '../src/data/fetch-client.js';
import { itemSnapshot, spaceView } from '../src/service.js';
import { faultLinesAnswer, coordinationAnswer, consultAnswer, agentVerdict } from '../src/actions/answers.js';
import { summaryText } from '../src/ui/format.js';

function memoryKv() {
  const m = new Map();
  return { m, get: async (k) => m.get(k) ?? null, set: async (k, v) => { m.set(k, v); }, list: async (p) => [...m].filter(([k]) => k.startsWith(p)).map(([, v]) => v) };
}

/** APP-1 waits on API-1; APP-2 has no links; QUIET is a space with no linked work. */
async function site() {
  const jira = await startMockJira();
  const s = jira.state;
  for (const id of ['ana', 'cy']) s.users.set(`${id}@t.test`, { accountId: `acc-${id}`, displayName: id });
  for (const [key, n] of [['APP', 0], ['API', 1], ['QUIET', 2]]) s.projects.set(key, { key, name: key, id: String(10000 + n) });
  let n = 100;
  const item = (key, who) => s.issues.set(key, { id: String(++n), key, project: key.split('-')[0], summary: `Work ${key}`, assignee: `acc-${who}`, reporter: `acc-${who}`, priority: 'High', updated: new Date().toISOString(), labels: [] });
  item('APP-1', 'ana'); item('APP-2', 'ana'); item('API-1', 'cy'); item('QUIET-1', 'cy');
  s.links.push({ id: '500', type: 'Blocks', inward: 'API-1', outward: 'APP-1' });
  return { jira, client: fetchClient({ site: jira.url, email: 'ana@t.test', token: 't' }) };
}

const refused = (message) => ({ message, status: 404, notFound: true });
const reads = (jira, path) => jira.state.log.filter((l) => l === `GET ${path}`).length;

test('a work item that does not exist is refused, not reported as having no dependencies', async () => {
  const { jira, client } = await site();
  try {
    await assert.rejects(itemSnapshot({ key: 'APP-99' }, { client, twg: null }), refused("APP-99 doesn't exist, or you can't see it."));
    await assert.rejects(itemSnapshot({ key: 'NOPE-1' }, { client, twg: null }), refused("NOPE-1 doesn't exist, or you can't see it."));

    // A real work item with no links is still "no dependencies", and the normal path reads nothing extra.
    const quiet = await itemSnapshot({ key: 'APP-2' }, { client, twg: null });
    assert.equal(coordinationAnswer(quiet.snapshot, 'APP-2').summary, 'APP-2 has no dependencies.');
    const linked = await itemSnapshot({ key: 'APP-1' }, { client, twg: null });
    assert.equal(coordinationAnswer(linked.snapshot, 'APP-1').dependencies.length, 1);
    assert.equal(reads(jira, '/rest/api/3/issue/APP-2') + reads(jira, '/rest/api/3/issue/APP-1'), 0, 'found by the search: no existence read');
  } finally {
    jira.server.close();
  }
});

test('a space that does not exist is refused and never kept; an empty real space says congruence n/a', async () => {
  const { jira, client } = await site();
  try {
    const kv = memoryKv();
    await assert.rejects(spaceView({ projectKey: 'NOPE', accountId: 'acc-ana' }, { client, kv, twg: null }), refused("There's no space NOPE, or you can't see it."));
    await assert.rejects(spaceView({ projectKey: 'NOPE', accountId: 'acc-ana', filter: { sprint: 'next' } }, { client, kv, twg: null }), refused("There's no space NOPE, or you can't see it."));
    assert.equal(kv.m.size, 0, 'a refusal is never kept');

    const empty = await spaceView({ projectKey: 'QUIET', accountId: 'acc-ana' }, { client, kv, twg: null });
    const answer = faultLinesAnswer(empty, { space: 'QUIET' });
    assert.equal(answer.dependencies, 0);
    assert.equal(answer.congruence, 'n/a', 'no dependencies is not "100%"');
    assert.equal(summaryText(empty, []).split('\n')[1], 'No dependencies in view, so no congruence to measure.');

    const app = await spaceView({ projectKey: 'APP', accountId: 'acc-ana' }, { client, kv, twg: null });
    assert.equal(faultLinesAnswer(app, { space: 'APP' }).dependencies, 1);
    assert.match(faultLinesAnswer(app, { space: 'APP' }).congruence, /^\d+%$/);
    assert.equal(reads(jira, '/rest/api/3/project/APP'), 0, 'found by the search: no existence read');
  } finally {
    jira.server.close();
  }
});

test('older sites that refuse the search with 400 get the same refusal; a failed existence read keeps the answer', async () => {
  const { jira, client } = await site();
  try {
    const status = (code) => Object.assign(new Error(`Jira ${code}`), { status: code });
    const old = { ...client, post: (path, body) => (/NOPE/.test(body?.jql ?? '') ? Promise.reject(status(400)) : client.post(path, body)) };
    await assert.rejects(spaceView({ projectKey: 'NOPE' }, { client: old, kv: memoryKv(), twg: null }), refused("There's no space NOPE, or you can't see it."));
    await assert.rejects(itemSnapshot({ key: 'NOPE-1' }, { client: old, twg: null }), refused("NOPE-1 doesn't exist, or you can't see it."));

    // The check is a safety net: if Jira can't answer it, the view stands as it was.
    const flaky = { ...client, get: (path) => (/\/project\/|\/issue\//.test(path) ? Promise.reject(status(503)) : client.get(path)) };
    assert.equal((await spaceView({ projectKey: 'NOPE' }, { client: flaky, kv: memoryKv(), twg: null })).requirements, 0);
    assert.equal((await itemSnapshot({ key: 'APP-99' }, { client: flaky, twg: null })).snapshot.workItems.length, 0);
  } finally {
    jira.server.close();
  }
});

test('the coding-agent verdict names each person once, and accountable is only on agent-owned work', () => {
  const o = (workItem, owner, risk, extra = {}) => ({ workItem, owner, ownerIsAgent: false, risk, ...extra });
  assert.equal(
    agentVerdict('MOBL-43', [o('MOBL-40', 'Mitch Davis', 50), o('MOBL-47', 'Mitch Davis', 40)]),
    'MOBL-43 has a dependency worth a quick check with Mitch Davis (MOBL-40, MOBL-47), but nothing blocking.',
  );
  assert.equal(
    agentVerdict('PAY-1', [o('IDN-1', 'Mei', 90), o('BOT-1', 'bot', 80, { ownerIsAgent: true, accountable: 'Zoe' }), o('BOT-2', 'bot', 75, { ownerIsAgent: true, accountable: 'Zoe' }), o('IDN-2', 'Mei', 72)]),
    "Before I change code for PAY-1, I should check with Mei (IDN-1, IDN-2) and Zoe, accountable for the agent's BOT-1 and BOT-2: there's little or no recent contact on that dependency.",
  );

  const snap = {
    teams: [{ id: 'A', name: 'A' }, { id: 'B', name: 'B' }],
    people: [{ id: 'p1', name: 'Ana', teams: ['A'], kind: 'human' }, { id: 'p2', name: 'Cy', teams: ['B'], kind: 'human' }],
    workItems: [{ key: 'A-1', assignee: 'p1', team: 'A', priority: 'High' }, { key: 'B-1', assignee: 'p2', team: 'B', priority: 'High' }],
    links: [{ from: 'B-1', to: 'A-1', type: 'blocks' }],
    interactions: [],
  };
  const consult = consultAnswer(snap, 'A-1').consult;
  assert.equal(consult.length, 1);
  assert.equal(consult[0].owner, 'Cy');
  assert.ok(!('accountable' in consult[0]), 'a person owns it: no accountable field to misread as "no owner"');
});
