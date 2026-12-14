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
