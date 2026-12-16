#!/usr/bin/env node
/**
 * npm run deploy:prod: what judges install. Refuses anything that isn't committed, so production
 * is always a commit you can name:
 *   1. the working tree is clean (git status --porcelain is empty);
 *   2. npm test;
 *   3. the UI build reproduces the committed bundle byte for byte (else the commit is stale);
 *   4. forge lint;
 *   5. forge deploy -e production.
 * Run `forge install --upgrade -e production` afterwards only if the CLI says an install needs it.
 */
import { execSync } from 'node:child_process';

const run = (cmd) => execSync(cmd, { stdio: 'inherit' });
const out = (cmd) => execSync(cmd, { encoding: 'utf8' }).trim();
const stop = (why) => { console.error(`\ndeploy:prod stopped: ${why}`); process.exit(1); };
const FORGE = './node_modules/.bin/forge'; // never a bare `forge`: on this Mac that is Foundry

if (out('git status --porcelain')) stop('commit or stash your changes first; production deploys only committed code.');
const sha = out('git rev-parse --short HEAD');
console.log(`Deploying ${sha} to production.`);

run('npm test');
run('node scripts/build-ui.mjs');
if (out('git status --porcelain')) stop('the build changed the committed bundle: rebuild, commit, then deploy.');
run(`${FORGE} lint`);
run(`${FORGE} deploy --non-interactive -e production`);
console.log(`\nProduction is at ${sha}. Check: ${FORGE} install list`);
