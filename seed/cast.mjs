#!/usr/bin/env node
/**
 * The small real cast for the live demo site (Phase 4, decided 14 Dec): you plus two persona
 * accounts post a handful of real comments and links in three small spaces, so Faultline finds a
 * real fault line with a real bridge person, a real covered dependency, and a live
 * "open a bridge -> reply -> Connected" moment.
 *
 * Communication only counts when people do it (app comments are ignored), so every comment is
 * posted AS its author, with that person's API token. Tokens live only in seed/cast.json
 * (gitignored) and are never printed.
 *
 *   seed/cast.json (copy seed/cast.example.json):
 *   { "site": "https://<site>.atlassian.net",
 *     "you":   { "email": "...", "token": "..." },    <- your account: Arjun's side, Payments
 *     "mei":   { "email": "...", "token": "..." },    <- persona 1: Identity
 *     "priya": { "email": "...", "token": "..." } }   <- persona 2: Platform, the bridge person
 *
 *   npm run cast                 seed (refuses if already seeded; reset first)
 *   npm run cast -- --dry-run    print what it would do
 *   npm run cast -- reply        Mei replies to you on the blocked work item (the "Connected" moment)
 *   npm run cast -- reply --both ... and you answer, so it is a two-way conversation
 *   npm run cast -- reset        delete every work item labelled faultline-seed (spaces stay)
 *
 * The story (checked by test/cast.test.js against the mock Jira and the real engine):
 *   - NW Identity "Rotating refresh tokens" (Mei) BLOCKS NW Payments "Move ledger writes" (you).
 *     You and Mei have never talked: a fault line, risk 90+. Priya has worked with both of you, so
 *     she is the suggested bridge, but her one exchange with Mei is not enough to count as the
 *     two of you being connected.
 *   - NW Platform "Upgrade Postgres to 16" (Priya) BLOCKS NW Payments "Ledger read replicas" (you).
 *     You and Priya talk on that work item: covered, green on the map.
 */
import fs from 'node:fs';
import { APP_UUID } from '../src/ui/agents.js';

export const LABEL = 'faultline-seed';
export const DEV_ENV = '79eb2a56-c21e-4120-bb77-4dd8d4437f1b'; // development environment id (forge environments list)
export const SPACES = [
  { key: 'NWPAY', name: 'NW Payments' },
  { key: 'NWIDN', name: 'NW Identity' },
  { key: 'NWPLT', name: 'NW Platform' },
];
export const ITEMS = [
  { id: 'tokens', space: 'NWIDN', owner: 'mei', summary: 'Rotating refresh tokens (token refresh v2)', dueIn: 9, priority: 'High' },
  { id: 'sso', space: 'NWIDN', owner: 'mei', summary: 'SSO for the merchant dashboard', dueIn: 21, priority: 'Medium' },
  { id: 'ledger', space: 'NWPAY', owner: 'you', summary: 'Move ledger writes to idempotency keys', dueIn: 11, priority: 'High' },
  { id: 'replicas', space: 'NWPAY', owner: 'you', summary: 'Ledger read replicas', dueIn: 24, priority: 'Medium' },
  { id: 'postgres', space: 'NWPLT', owner: 'priya', summary: 'Upgrade Postgres to 16', dueIn: 16, priority: 'Medium' },
];
export const LINKS = [
  { from: 'tokens', to: 'ledger' },     // the fault line
  { from: 'postgres', to: 'replicas' }, // covered
];
// Posted in this order, before any link exists (so the link trigger sees a real talk map).
export const THREADS = [
  { on: 'replicas', by: 'priya', mention: 'you', text: 'replica lag numbers are in: p95 under 200 ms on the staging cluster.' },
  { on: 'replicas', by: 'you', text: 'Thanks, that unblocks the read path. Is the upgrade window still next week?' },
  { on: 'replicas', by: 'priya', text: 'Yes, Tuesday. I will put the runbook here.' },
  { on: 'sso', by: 'priya', text: 'The rate limiter will sit in front of the SSO callback too.' },
  { on: 'sso', by: 'mei', text: 'Noted, I will keep the callback idempotent.' },
];
export const REPLY = { on: 'ledger', by: 'mei', mention: 'you', text: 'happy to sync. Thursday 10:30 works for me, and I will share the token rollout plan before then.' };
export const ANSWER = { on: 'ledger', by: 'you', text: 'Great, see you Thursday.' };

const args = process.argv.slice(2);
const DRY = args.includes('--dry-run');
const MODE = args.find((a) => !a.startsWith('--')) ?? 'seed';
const CFG_PATH = process.env.FAULTLINE_CAST_CONFIG ?? new URL('./cast.json', import.meta.url);
const ROLES = ['you', 'mei', 'priya'];

function readConfig() {
  if (DRY && !fs.existsSync(CFG_PATH)) return { site: 'https://example.atlassian.net', you: {}, mei: {}, priya: {} };
  if (!fs.existsSync(CFG_PATH)) throw new Error('No seed/cast.json: copy seed/cast.example.json and fill it in (tokens stay on your machine).');
  const cfg = JSON.parse(fs.readFileSync(CFG_PATH, 'utf8'));
  if (!/^https:\/\/[\w-]+\.atlassian\.net\/?$|^http:\/\/127\.0\.0\.1:\d+$/.test(cfg.site ?? '')) throw new Error('cast.json: "site" must look like https://<site>.atlassian.net');
  for (const r of ROLES) if (!cfg[r]?.email || !cfg[r]?.token) throw new Error(`cast.json: "${r}" needs "email" and "token"`);
  cfg.site = cfg.site.replace(/\/$/, '');
  return cfg;
}

const cfg = readConfig();
const auth = (u) => `Basic ${Buffer.from(`${u.email}:${u.token}`).toString('base64')}`;

async function jira(role, method, path, body) {
  if (DRY) { console.log(`[dry] ${role} ${method} ${path}`); return { key: 'DRY-1', id: '1', accountId: `dry-${role}`, displayName: role, values: [], issues: [], transitions: [] }; }
  const res = await fetch(cfg.site + path, {
    method,
    headers: { Authorization: auth(cfg[role]), Accept: 'application/json', 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const text = (await res.text()).slice(0, 300);
    throw Object.assign(new Error(`${role}: ${method} ${path.split('?')[0]} -> ${res.status} ${text}`), { status: res.status, text });
  }
  return res.status === 204 ? {} : res.json();
}

const text = (t) => ({ type: 'text', text: t });
const comment = (t, mentionId) => ({ type: 'doc', version: 1, content: [{ type: 'paragraph', content: [...(mentionId ? [{ type: 'mention', attrs: { id: mentionId } }, text(', ')] : []), text(t)] }] });
const isoDay = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);

/** Each role's account, checked before anything is written. Fails naming the role. */
async function accounts() {
  const ids = {};
  for (const r of ROLES) {
    let me;
    try { me = await jira(r, 'GET', '/rest/api/3/myself'); } catch (e) { throw new Error(`The "${r}" account in cast.json can't sign in (${e.status ?? e.message}). Check its email and API token.`); }
    ids[r] = me.accountId;
    console.log(`${r.padEnd(5)} = ${me.displayName}`);
  }
  if (new Set(Object.values(ids)).size !== ROLES.length) throw new Error('cast.json: you, mei and priya must be three different accounts.');
  return ids;
}

async function seeded() {
  if (DRY) return [];
  const r = await jira('you', 'POST', '/rest/api/3/search/jql', { jql: `labels = ${LABEL} ORDER BY created ASC`, fields: ['summary'], maxResults: 100 });
  return r.issues ?? [];
}

async function seed() {
  const ids = await accounts();
  if ((await seeded()).length) throw new Error(`Already seeded (work items labelled ${LABEL} exist). Run "npm run cast -- reset" first.`);

  // 1. Spaces (company-managed Kanban; you lead). Existing ones are reused.
  const existing = DRY ? [] : (await jira('you', 'GET', '/rest/api/3/project/search?maxResults=100')).values.map((p) => p.key);
  for (const s of SPACES) {
    if (existing.includes(s.key)) continue;
    await jira('you', 'POST', '/rest/api/3/project', {
      key: s.key, name: s.name, leadAccountId: ids.you, projectTypeKey: 'software',
      projectTemplateKey: 'com.pyxis.greenhopper.jira:gh-simplified-kanban-classic', assigneeType: 'UNASSIGNED',
    });
    console.log(`Created space ${s.key} (${s.name})`);
  }

  // 2. Work items: assigned, prioritised, In Progress, labelled, due relative to today.
  const keys = {};
  for (const w of ITEMS) {
    const fields = { project: { key: w.space }, summary: w.summary, issuetype: { name: 'Task' }, duedate: isoDay(w.dueIn), labels: [LABEL], assignee: { accountId: ids[w.owner] } };
    let made;
    try { made = await jira('you', 'POST', '/rest/api/3/issue', { fields: { ...fields, priority: { name: w.priority } } }); } catch (e) {
      if (!/priority/i.test(e.text ?? '')) throw e;
      made = await jira('you', 'POST', '/rest/api/3/issue', { fields }); // this site's priorities differ: leave the default
    }
    keys[w.id] = made.key;
    try {
      const t = (await jira('you', 'GET', `/rest/api/3/issue/${made.key}/transitions`)).transitions ?? [];
      const go = t.find((x) => /in progress/i.test(x.name) || /in progress/i.test(x.to?.name ?? ''));
      if (go) await jira('you', 'POST', `/rest/api/3/issue/${made.key}/transitions`, { transition: { id: go.id } });
    } catch { /* the workflow differs: leave the status */ }
    console.log(`${made.key}  ${w.summary}  (${w.owner})`);
  }

  // 3. Conversation, as the people themselves, BEFORE the links.
  for (const c of THREADS) {
    await jira(c.by, 'POST', `/rest/api/3/issue/${keys[c.on]}/comment`, { body: comment(c.text, c.mention ? ids[c.mention] : null) });
  }
  console.log(`Posted ${THREADS.length} comments as you, Mei and Priya.`);

  // 4. Dependencies. Jira's inward/outward naming on POST is easy to get backwards, so the first
  //    link is read back and the direction flipped if needed (as in seed.mjs).
  let flip = false;
  for (const [i, l] of LINKS.entries()) {
    const [blocker, blocked] = [keys[l.from], keys[l.to]];
    await jira('you', 'POST', '/rest/api/3/issueLink', { type: { name: 'Blocks' }, inwardIssue: { key: flip ? blocked : blocker }, outwardIssue: { key: flip ? blocker : blocked } });
    if (i === 0 && !DRY) {
      const got = await jira('you', 'GET', `/rest/api/3/issue/${blocker}?fields=issuelinks`);
      if (!(got.fields.issuelinks ?? []).some((x) => x.outwardIssue?.key === blocked)) {
        flip = true;
        const bad = got.fields.issuelinks.find((x) => x.inwardIssue?.key === blocked);
        if (bad) await jira('you', 'DELETE', `/rest/api/3/issueLink/${bad.id}`);
        await jira('you', 'POST', '/rest/api/3/issueLink', { type: { name: 'Blocks' }, inwardIssue: { key: blocked }, outwardIssue: { key: blocker } });
        console.log('Link direction flipped to match this site.');
      }
    }
  }
  console.log(`Linked: ${keys.tokens} blocks ${keys.ledger}; ${keys.postgres} blocks ${keys.replicas}.`);
  console.log(`\nOpen the Faultline page in NW Payments:\n  ${cfg.site}/jira/software/projects/NWPAY/apps/${APP_UUID}/${DEV_ENV}`);
}

async function findKey(id) {
  const w = ITEMS.find((x) => x.id === id);
  const hit = (await seeded()).find((i) => i.fields?.summary === w.summary);
  if (!hit) throw new Error('Not seeded yet: run "npm run cast" first.');
  return hit.key;
}

async function reply() {
  const ids = await accounts();
  const key = DRY ? 'DRY-1' : await findKey(REPLY.on);
  await jira(REPLY.by, 'POST', `/rest/api/3/issue/${key}/comment`, { body: comment(REPLY.text, ids[REPLY.mention]) });
  console.log(`Mei replied to you on ${key}.`);
  if (args.includes('--both')) {
    await jira(ANSWER.by, 'POST', `/rest/api/3/issue/${key}/comment`, { body: comment(ANSWER.text) });
    console.log(`You answered on ${key}.`);
  } else {
    console.log('Answer her on that work item yourself to make it a two-way conversation, then Refresh the Faultline page.');
  }
}

async function reset() {
  await accounts();
  const items = await seeded();
  for (const i of items) await jira('you', 'DELETE', `/rest/api/3/issue/${i.key}?deleteSubtasks=true`);
  console.log(`Deleted ${items.length} work items labelled ${LABEL} (their comments and links go with them). The spaces stay.`);
}

const run = { seed, reply, reset }[MODE];
if (!run) {
  console.error(`Unknown mode "${MODE}". Use: (nothing), reply, reset.`);
  process.exit(2);
}
run().catch((e) => { console.error(`\n${e.message}`); process.exit(1); });
