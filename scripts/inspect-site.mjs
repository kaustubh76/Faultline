#!/usr/bin/env node
/**
 * Read-only check of a Jira site: what Faultline would see, before deploying anything.
 *
 * Run it on your Codegeist demo site (from `forge site provision`). Every participant's demo
 * site starts with the same seeded data, so if Faultline finds real fault lines here, judges
 * will see them on their own sites too.
 *
 *   ATLASSIAN_SITE=https://xxx.atlassian.net ATLASSIAN_EMAIL=you@example.com \
 *   ATLASSIAN_API_TOKEN=... node scripts/inspect-site.mjs [--json report.json]
 *
 * Uses the same API token as `forge login`. It only reads.
 */
import fs from 'node:fs';
import { collect, BUDGETS } from '../src/data/collect.js';
import { fetchClient } from '../src/data/fetch-client.js';
import { analyse } from '../src/engine/faultline.js';

const site = process.env.ATLASSIAN_SITE?.replace(/\/$/, '');
const email = process.env.ATLASSIAN_EMAIL;
const token = process.env.ATLASSIAN_API_TOKEN;
if (!site || !email || !token) {
  console.error('Set ATLASSIAN_SITE, ATLASSIAN_EMAIL and ATLASSIAN_API_TOKEN.');
  process.exit(1);
}
const client = fetchClient({ site, email, token });

const projects = await client.get('/rest/api/3/project/search?maxResults=100');
console.log(`\nSite: ${site}`);
console.log(`Spaces: ${projects.values.map((p) => p.key).join(', ') || 'none'}`);

// Same collection code the app's background job runs (Jira signals; no Teamwork Graph from a script).
const { snapshot, notes, stats } = await collect({ client, jql: 'issueLinkType is not EMPTY ORDER BY updated DESC', budget: BUDGETS.background });
const byKey = new Map(snapshot.workItems.map((w) => [w.key, w]));
const cross = snapshot.links.filter((l) => byKey.get(l.from)?.project !== byKey.get(l.to)?.project);
const humans = snapshot.people.filter((p) => p.kind === 'human');
console.log(`Work items with links: ${stats.seed} (+${stats.linked} linked from elsewhere)`);
console.log(`Dependencies: ${snapshot.links.length} (${cross.length} across spaces)`);
console.log(`Talk map: ${stats.threads} comment threads read, ${stats.egoIssues} from owners' wider activity`);
console.log(`People: ${snapshot.people.length} (${humans.length} human, ${snapshot.people.length - humans.length} agent or app)`);
for (const n of notes) console.log(`Note: ${n}`);

const result = analyse(snapshot);
console.log(`\nFaultline, Jira signals only (no Teamwork Graph from a script):`);
console.log(`  Congruence: ${Math.round(result.congruence * 100)}% over ${result.requirements.length} open dependencies`);
for (const f of result.faultLines.slice(0, 8)) console.log(`  [${String(f.risk).padStart(3)}] ${f.from} -> ${f.to}  ${f.state}. ${f.explanation}`);

const verdict =
  result.faultLines.some((f) => f.crossTeam && f.risk >= 50) ? 'GOOD: the seeded data already has cross-space fault lines. Demo on it directly.'
  : cross.length ? 'PARTIAL: cross-space links exist but look covered or low risk. Add a few links with the seed script.'
  : 'EMPTY: no cross-space dependencies. Use seed/seed.mjs to create the Northwind Pay scenario.';
console.log(`\n${verdict}\n`);

const jsonAt = process.argv.indexOf('--json');
if (jsonAt > 0) {
  fs.writeFileSync(process.argv[jsonAt + 1], JSON.stringify({ projects: projects.values.map((p) => p.key), stats, notes, links: snapshot.links, workItems: snapshot.workItems, result: { congruence: result.congruence, faultLines: result.faultLines } }, null, 2));
}
