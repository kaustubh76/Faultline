import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { startMockJira } from './mock-jira.mjs';
import { people } from '../src/engine/scenario.js';
import { fetchClient } from '../src/data/fetch-client.js';

const run = promisify(execFile);

/** A mock Jira seeded with the Northwind Pay scenario by the real seed script. */
export async function seededJira() {
  const mock = await startMockJira();
  const users = Object.fromEntries(people.filter((p) => p.kind === 'human').map((p) => [p.id, { email: `${p.id}@demo.test`, token: 't' }]));
  const cfgPath = path.join(os.tmpdir(), `faultline-seed-${process.pid}-${Date.now()}.json`);
  fs.writeFileSync(cfgPath, JSON.stringify({ site: mock.url, admin: { email: 'admin@demo.test', token: 't' }, users }));
  const seed = await run('node', ['seed/seed.mjs'], { env: { ...process.env, FAULTLINE_SEED_CONFIG: cfgPath } });
  const keyOf = (summary) => [...mock.state.issues.values()].find((i) => i.summary === summary)?.key;
  const accountOf = (personaId) => `acc-${personaId}`;
  const as = (personaId) => fetchClient({ site: mock.url, email: `${personaId}@demo.test`, token: 't' });
  return { ...mock, seedOutput: seed.stdout, keyOf, accountOf, as, admin: as('admin') };
}
