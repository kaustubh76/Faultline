import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// Every function in manifest.yml must load and export its handler. Node applies the same
// ES-module rules as the Forge bundle (package.json "type": "module"), so a module that
// crashes on load here crashes in Forge too. The first deploy found exactly that:
// `import Resolver from '@forge/resolver'` gave the CommonJS exports object, not the class.
const manifest = fs.readFileSync(new URL('../manifest.yml', import.meta.url), 'utf8');
const handlers = [...manifest.matchAll(/^\s+handler:\s*([\w/-]+)\.(\w+)\s*$/gm)].map((m) => ({ file: m[1], name: m[2] }));

test('manifest lists the function handlers', () => {
  assert.ok(handlers.length >= 4, `found ${handlers.length} handlers`);
});

for (const { file, name } of handlers) {
  test(`handler ${file}.${name} loads and is a function`, async () => {
    const mod = await import(new URL(`../src/${file}.js`, import.meta.url));
    assert.equal(typeof mod[name], 'function', `${file}.js must export a function named ${name}`);
  });
}

// The space page's inputs (src/resolvers/index.js): a sprint narrows the view, nothing else does,
// and a bad value comes back as a plain 400 the page can show.
const pageContext = { extension: { project: { key: 'MOBL' } }, cloudId: 'cloud-1', accountId: 'acc-1' };

test('projectFaults: a sprint passes a filter; no sprint leaves the view and its cache key as they were', async () => {
  const { spaceInput } = await import('../src/resolvers/index.js');
  const { filterId } = await import('../src/window.js');
  const plain = spaceInput({ payload: {}, context: pageContext });
  assert.deepEqual(plain, { projectKey: 'MOBL', cloudId: 'cloud-1', accountId: 'acc-1', force: false, filter: { sprint: null, epic: null } });
  assert.equal(filterId(plain.filter), '', 'no sprint: the same cache key as before');
  assert.equal(spaceInput({ payload: { force: true }, context: pageContext }).force, true);
  const sprint = spaceInput({ payload: { sprint: 'Next', epic: 'MOBL-2' }, context: pageContext });
  assert.deepEqual(sprint.filter, { sprint: 'next', epic: null }, 'only the sprint: the page has no epic input');
  assert.equal(filterId(sprint.filter), 'sprint-next');
  assert.throws(() => spaceInput({ payload: { sprint: 'someday' }, context: pageContext }),
    (e) => e.status === 400 && /^Give a sprint of/.test(e.message));
});

test('projectFaults: a bad sprint is { error, status: 400 } for the page, never a crash', async () => {
  const { handler } = await import('../src/resolvers/index.js');
  const saved = console.error;
  console.error = () => {}; // safe() logs the refusal as FAULTLINE_ERROR
  try {
    const out = await handler({ call: { functionKey: 'projectFaults', payload: { sprint: 'sprint 99 OR project = X' } }, context: pageContext });
    assert.deepEqual(out, { error: 'Give a sprint of "current", "next" or "backlog".', status: 400 });
  } finally {
    console.error = saved;
  }
});

test('openBridge: the page can send what to settle; anything but text is left out', async () => {
  const { bridgeInput } = await import('../src/resolvers/index.js');
  const ctx = { cloudId: 'cloud-1' };
  assert.deepEqual(bridgeInput({ payload: { from: 'MOBL-4', to: 'MOBL-8', agenda: 'Agree the token format' }, context: ctx }),
    { from: 'MOBL-4', to: 'MOBL-8', cloudId: 'cloud-1', agenda: 'Agree the token format' });
  assert.equal(bridgeInput({ payload: { from: 'MOBL-4', to: 'MOBL-8' }, context: ctx }).agenda, null);
  assert.equal(bridgeInput({ payload: { from: 'MOBL-4', to: 'MOBL-8', agenda: { a: 1 } }, context: ctx }).agenda, null);
  assert.equal(bridgeInput({ payload: { from: 'MOBL-4', to: 'MOBL-8', agenda: 'x'.repeat(900) }, context: ctx }).agenda.length, 400);
});
