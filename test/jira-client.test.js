import test from 'node:test';
import assert from 'node:assert/strict';
import { seededJira } from './helpers.mjs';
import { bridgeJiraClient } from '../src/space-page/jira-client.js';
import { collect, BUDGETS } from '../src/data/collect.js';
import { analyse } from '../src/engine/faultline.js';

/** A stand-in for @forge/bridge requestJira: relative path in, fetch Response out. */
const fakeRequestJira = (responses) => {
  const seen = [];
  const fn = async (path, init) => {
    seen.push({ path, init });
    const r = responses.shift();
    return new Response(r.body === undefined ? null : JSON.stringify(r.body), { status: r.status });
  };
  return Object.assign(fn, { seen });
};

test('bridge client: GET and POST send JSON and parse the reply', async () => {
  const rj = fakeRequestJira([{ status: 200, body: { accountId: 'x' } }, { status: 200, body: { issues: [] } }]);
  const c = bridgeJiraClient(rj);
  assert.deepEqual(await c.get('/rest/api/3/myself'), { accountId: 'x' });
  assert.deepEqual(await c.post('/rest/api/3/search/jql', { jql: 'project = PAY' }), { issues: [] });
  assert.equal(rj.seen[1].init.method, 'POST');
  assert.equal(rj.seen[1].init.body, JSON.stringify({ jql: 'project = PAY' }));
  assert.equal(rj.seen[0].init.headers.Accept, 'application/json');
});

test('bridge client: 204 and empty bodies give {}, errors carry the status, onCall sees each request', async () => {
  const calls = [];
  const rj = fakeRequestJira([{ status: 204 }, { status: 200 }, { status: 403, body: { errorMessages: ['no'] } }]);
  const c = bridgeJiraClient(rj, { onCall: (path, status) => calls.push([path, status]) });
  assert.deepEqual(await c.post('/rest/api/3/issue/PAY-1/watchers', 'id'), {});
  assert.deepEqual(await c.get('/rest/api/3/empty'), {});
  await assert.rejects(c.get('/rest/api/3/issue/IDN-7?fields=summary'), (e) => e.status === 403 && /Jira 403 on \/rest\/api\/3\/issue\/IDN-7$/.test(e.message));
  assert.deepEqual(calls.map((x) => x[1]), [204, 200, 403]);
});

test('bridge client: collect() and analyse() run through it against the mock Jira', async () => {
  const jira = await seededJira();
  try {
    // requestJira takes a site-relative path; route it to the mock server through its admin client.
    const viaMock = async (path, init) => {
      try {
        const body = init?.method === 'POST' ? await jira.admin.post(path, JSON.parse(init.body)) : await jira.admin.get(path);
        return new Response(JSON.stringify(body), { status: 200 });
      } catch (e) {
        return new Response(null, { status: e.status ?? 500 });
      }
    };
    let n = 0;
    const client = bridgeJiraClient(viaMock, { onCall: () => n++ });
    const { snapshot } = await collect({ client, jql: 'issueLinkType is not EMPTY ORDER BY updated DESC', budget: BUDGETS.page });
    const r = analyse(snapshot);
    assert.ok(r.requirements.length > 0, 'dependencies found');
    assert.ok(r.faultLines.some((f) => f.crossTeam && f.risk >= 50), 'the seeded fault line shows up');
    assert.ok(n > 3, 'requests were counted');
  } finally {
    jira.server.close();
  }
});
