#!/usr/bin/env node
/**
 * Copies the public site's settings from .env to the Vercel project (production and preview),
 * so secrets never pass through a chat, a terminal echo or the repo. Values are sent on stdin and
 * never printed; secrets are stored as "sensitive" (Vercel won't show them again).
 *
 *   npm run web:env              set every listed name that .env has
 *   npm run web:env -- --dry-run say which names would be set, and which are missing
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadEnvFile } from '../web/dev-server.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SECRET = ['JIRA_API_TOKEN', 'GEMINI_API_KEY', 'FAULTLINE_WRITE_PASSCODE'];
const PLAIN = ['JIRA_EMAIL', 'JIRA_SITE', 'JIRA_BASE_URL', 'FAULTLINE_SPACES', 'FAULTLINE_DEFAULT_SPACE', 'GEMINI_MODEL'];
const NEEDED = ['JIRA_EMAIL', 'JIRA_API_TOKEN', 'GEMINI_API_KEY', 'FAULTLINE_WRITE_PASSCODE'];
const TARGETS = ['production', 'preview'];
const DRY = process.argv.includes('--dry-run');

const env = loadEnvFile(path.join(root, '.env'));
const linked = path.join(root, 'demo/dist/.vercel/project.json');
if (!fs.existsSync(linked)) { console.error('demo/dist is not linked to a Vercel project (run "vercel link" there).'); process.exit(1); }

function add(name, value, target, sensitive) {
  return new Promise((resolve) => {
    const args = ['env', 'add', name, target, '--force', '--yes', sensitive ? '--sensitive' : '--no-sensitive'];
    const child = spawn('vercel', args, { cwd: path.join(root, 'demo/dist'), stdio: ['pipe', 'ignore', 'pipe'] });
    let err = '';
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => resolve({ ok: false, why: e.message }));
    child.on('close', (code) => resolve({ ok: code === 0, why: err.split('\n').filter((l) => /error|Error/.test(l)).join(' ').slice(0, 160) }));
    child.stdin.end(value);
  });
}

const missing = NEEDED.filter((n) => !env[n]);
let failed = 0;
for (const name of [...SECRET, ...PLAIN]) {
  if (!env[name]) continue;
  if (DRY) { console.log(`would set ${name}${SECRET.includes(name) ? ' (sensitive)' : ''}`); continue; }
  for (const target of TARGETS) {
    const r = await add(name, env[name], target, SECRET.includes(name));
    console.log(`${r.ok ? '✔' : '✖'} ${name} → ${target}${r.ok ? '' : `: ${r.why || 'failed'}`}`);
    if (!r.ok) failed++;
  }
}
if (missing.length) console.log(`\nNot in .env yet: ${missing.join(', ')}`);
process.exit(failed ? 1 : 0);
