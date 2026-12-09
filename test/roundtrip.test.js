import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { startMockJira } from './mock-jira.mjs';
import { people } from '../src/engine/scenario.js';

const run = promisify(execFile);

test('seed -> inspect round trip on a mock Jira finds the headline fault line', async () => {
  const { server, url, state } = await startMockJira();
  try {
    const users = Object.fromEntries(people.filter((p) => p.kind === 'human').map((p) => [p.id, { email: `${p.id}@demo.test`, token: 't' }]));
    const cfgPath = path.join(os.tmpdir(), `faultline-seed-${process.pid}.json`);
    fs.writeFileSync(cfgPath, JSON.stringify({ site: url, admin: { email: 'admin@demo.test', token: 't' }, users }));

    const seed = await run('node', ['seed/seed.mjs'], { env: { ...process.env, FAULTLINE_SEED_CONFIG: cfgPath } });
    assert.match(seed.stdout, /Created space PAY/);
    assert.match(seed.stdout, /Link direction flipped/, 'mock uses the reversed convention; seed must detect it');
    assert.equal(state.issues.size, 14);
    assert.equal(state.links.length, 8);

    const env = { ...process.env, ATLASSIAN_SITE: url, ATLASSIAN_EMAIL: 'admin@demo.test', ATLASSIAN_API_TOKEN: 't' };
    const out = path.join(os.tmpdir(), `faultline-report-${process.pid}.json`);
    const insp = await run('node', ['scripts/inspect-site.mjs', '--json', out], { env });
    assert.match(insp.stdout, /GOOD: the seeded data already has cross-space fault lines/);
    const report = JSON.parse(fs.readFileSync(out, 'utf8'));
    const keyOf = (scenarioKey) => [...state.issues.values()].find((i) => i.summary === {
      'IDN-77': 'Rotating refresh tokens (token refresh v2)', 'PAY-142': 'Move ledger writes to idempotency keys' }[scenarioKey]).key;
    const top = report.result.faultLines.find((f) => f.from === keyOf('IDN-77') && f.to === keyOf('PAY-142'));
    assert.ok(top, 'IDN-77 -> PAY-142 is a fault line after a real round trip');
    assert.equal(top.state, 'gap');
    assert.ok(top.risk >= 70, `risk ${top.risk}`);
    const healthy = report.result.faultLines.find((f) => f.to === [...state.issues.values()].find((i) => i.summary === 'Fraud score v3 features').key);
    assert.equal(healthy, undefined, 'Payments -> Data dependency is covered by real comment threads');
  } finally {
    server.close();
  }
});
