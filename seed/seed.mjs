#!/usr/bin/env node
/**
 * Seed a Jira Cloud demo site with the "Northwind Pay" scenario.
 *
 * Communication only counts when real people do it, so comments are posted AS each
 * persona. Invite up to 10 users to a free site (email aliases work, e.g.
 * you+arjun@gmail.com), create an API token for each, and list them in seed/users.json:
 *
 *   { "site": "https://your-site.atlassian.net",
 *     "admin": { "email": "you@gmail.com", "token": "..." },
 *     "users": { "arjun": { "email": "you+arjun@gmail.com", "token": "..." }, ... } }
 *
 * Spaces PAY, IDN, PLAT, MOB, DATA are created if missing (you need admin on the site;
 * you have it on your `forge site provision` demo site).
 * Then: node seed/seed.mjs            (creates issues, links, comments)
 *       node seed/seed.mjs --dry-run  (prints what it would do)
 */
import fs from 'node:fs';
import { workItems, links, buildInteractions, people, DEMO_NOW } from '../src/engine/scenario.js';

const DRY = process.argv.includes('--dry-run');
const CFG_PATH = process.env.FAULTLINE_SEED_CONFIG ?? new URL('./users.json', import.meta.url);
const cfg = DRY && !fs.existsSync(CFG_PATH)
  ? { site: 'https://example.atlassian.net', admin: {}, users: {} }
  : JSON.parse(fs.readFileSync(CFG_PATH));

const auth = (u) => 'Basic ' + Buffer.from(`${u.email}:${u.token}`).toString('base64');

async function jira(user, method, path, body) {
  if (DRY) { console.log(`[dry] ${user?.email ?? 'admin'} ${method} ${path}`); return { key: 'DRY-1', id: '1', accountId: 'dry' }; }
  const res = await fetch(cfg.site + path, {
    method,
    headers: { Authorization: auth(user), Accept: 'application/json', 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${await res.text()}`);
  return res.status === 204 ? {} : res.json();
}

const adf = (text, mentionId) => ({
  type: 'doc', version: 1,
  content: [{ type: 'paragraph', content: [
    ...(mentionId ? [{ type: 'mention', attrs: { id: mentionId } }, { type: 'text', text: ' ' }] : []),
    { type: 'text', text },
  ] }],
});

const LINES = [
  'Picked this up, starting with the migration plan.',
  'Can you check the approach in the description?',
  'First pass is done, details are in the work item.',
  'Left a couple of questions above.',
  'Looks good to me, closing this out after testing.',
  'Moving the sync to Thursday.',
];

async function main() {
  // 1. Resolve account ids for personas.
  const ids = {};
  for (const p of people) {
    const u = cfg.users[p.id];
    if (!u) continue;
    const me = await jira(u, 'GET', '/rest/api/3/myself');
    ids[p.id] = me.accountId;
  }
  console.log(`Personas with accounts: ${Object.keys(ids).length}/${people.filter((p) => p.kind === 'human').length}`);

  // 2. Spaces: create any that are missing (company-managed Kanban; you are the lead).
  const admin = await jira(cfg.admin, 'GET', '/rest/api/3/myself');
  const existing = DRY ? [] : (await jira(cfg.admin, 'GET', '/rest/api/3/project/search?maxResults=100')).values.map((p) => p.key);
  const SPACES = { PAY: 'Payments', IDN: 'Identity', PLAT: 'Platform', MOB: 'Mobile', DATA: 'Data and Risk' };
  for (const [key, name] of Object.entries(SPACES)) {
    if (existing.includes(key)) continue;
    await jira(cfg.admin, 'POST', '/rest/api/3/project', {
      key, name, leadAccountId: admin.accountId, projectTypeKey: 'software',
      projectTemplateKey: 'com.pyxis.greenhopper.jira:gh-simplified-kanban-classic', assigneeType: 'UNASSIGNED',
    });
    console.log(`Created space ${key} (${name})`);
  }

  // 3. Create work items (agents stay unassigned here; assign them to an agent in Jira by hand).
  const keyMap = {};
  for (const w of workItems) {
    const project = w.key.split('-')[0];
    const created = await jira(cfg.admin, 'POST', '/rest/api/3/issue', {
      fields: {
        project: { key: project },
        summary: w.summary,
        issuetype: { name: 'Task' },
        duedate: w.dueDate,
        ...(ids[w.assignee] ? { assignee: { accountId: ids[w.assignee] } } : {}),
      },
    });
    keyMap[w.key] = created.key;
    console.log(`${w.key} -> ${created.key}${ids[w.assignee] ? '' : '  (assign an agent or leave for the demo)'}`);
  }

  // 4. Dependencies. Jira's inward/outward naming on POST is notoriously easy to get
  //    backwards, so create the first link, read it back, and flip if needed.
  let flip = false;
  for (const [i, l] of links.entries()) {
    const [blocker, blocked] = [keyMap[l.from], keyMap[l.to]];
    await jira(cfg.admin, 'POST', '/rest/api/3/issueLink', {
      type: { name: l.type === 'blocks' ? 'Blocks' : 'Relates' },
      inwardIssue: { key: flip ? blocked : blocker },
      outwardIssue: { key: flip ? blocker : blocked },
    });
    if (i === 0 && !DRY) {
      const got = await jira(cfg.admin, 'GET', `/rest/api/3/issue/${blocker}?fields=issuelinks`);
      const ok = (got.fields.issuelinks ?? []).some((x) => x.outwardIssue?.key === blocked);
      if (!ok) {
        flip = true;
        const bad = got.fields.issuelinks.find((x) => x.inwardIssue?.key === blocked);
        if (bad) await jira(cfg.admin, 'DELETE', `/rest/api/3/issueLink/${bad.id}`);
        await jira(cfg.admin, 'POST', '/rest/api/3/issueLink', {
          type: { name: 'Blocks' }, inwardIssue: { key: blocked }, outwardIssue: { key: blocker },
        });
        console.log('Link direction flipped to match this site.');
      }
    }
  }

  // 5. Communication: comment threads posted by the real personas.
  //    Each interaction in the scenario becomes a short exchange on an issue one of them owns.
  const owned = (pid) => workItems.find((w) => w.assignee === pid)?.key;
  let n = 0;
  const weak = new Set();
  // Jira cannot backdate comments, so replaying a 60-day-old exchange would make it look like
  // it happened today. Only replay recent history; older ties have mostly decayed anyway.
  const RECENT_DAYS = 45;
  const ageDays = (at) => (Date.parse(DEMO_NOW) - Date.parse(at)) / 86400000;
  for (const it of buildInteractions()) {
    if (!['comment', 'mention'].includes(it.channel)) continue; // Jira signals only
    const old = ageDays(it.at) > RECENT_DAYS;
    const ua = cfg.users[it.a];
    const ub = cfg.users[it.b];
    const where = keyMap[owned(it.a) ?? owned(it.b)];
    if (!ua || !ub || !where || n > 160) continue;
    if (old) {
      // An old, decayed tie: replay it as the weakest trace Jira can show, one comment in the
      // other person's thread with no mention and no reply.
      const key = `${it.a}|${it.b}`;
      if (weak.has(key)) continue;
      weak.add(key);
      await jira(ua, 'POST', `/rest/api/3/issue/${keyMap[owned(it.b) ?? owned(it.a)]}/comment`, { body: adf(LINES[n % LINES.length]) });
      continue;
    }
    await jira(ua, 'POST', `/rest/api/3/issue/${where}/comment`, { body: adf(LINES[n % LINES.length], ids[it.b]) });
    await jira(ub, 'POST', `/rest/api/3/issue/${where}/comment`, { body: adf(LINES[(n + 3) % LINES.length]) });
    n++;
  }
  console.log(`Seeded ${workItems.length} work items, ${links.length} dependencies, ${n} comment exchanges.`);
}

main().catch((e) => { console.error(e.message); process.exit(1); });
