#!/usr/bin/env node
/**
 * Make the MOBL ("Mobile Dev") space on the demo site a working, current Jira space (decided 15 Dec).
 *
 * Found on the site: the "MOBL Baltimore" board (filter: Team (Jira Align) = Baltimore) matched no
 * work item, so it had no backlog, sprints or timeline; the "MOBL Cowboys" board's sprints were dated
 * 2023-2024; and no item used the Atlassian Team field, so Faultline saw MOBL as one team.
 *
 * This script edits work items only, as the token's owner (.env: JIRA_EMAIL, JIRA_API_TOKEN,
 * JIRA_BASE_URL), with notifications off. Sprints and the release are changed through the Atlassian
 * MCP connector (manageJiraSprint, manageJiraProjectVersion); --dry-run prints those steps too.
 *
 *   node seed/mobl-refresh.mjs                 dry run: every change, old -> new (default)
 *   node seed/mobl-refresh.mjs --apply         save a backup to seed/backups/, then write
 *   node seed/mobl-refresh.mjs --restore FILE  put every work item field back as the backup has it
 *   (add --today=YYYY-MM-DD to plan from another day; dates are offsets from "today")
 *
 * Teams (Atlassian Team field) follow the epic: authentication and the application form are Team
 * Vault, which is the Baltimore board's work; UI and dashboards are Team Orbit; the iOS and Android
 * upgrades are Team Nova. Faultline then sees real cross-team dependencies inside MOBL.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PROJECT = 'MOBL';
export const BOARDS = { baltimore: 4, cowboys: 2 };

// Atlassian teams on one-atlas-dzhu (searchTeams, 15 Dec). Faultline reads the Team field.
export const TEAMS = {
  vault: { id: '0972c6f7-99bb-462c-81e3-fc601b84e31c', name: 'Team Vault', board: 'Baltimore' },
  orbit: { id: '66998f2a-44d9-42a1-94c7-3fc32cd6bfcd', name: 'Team Orbit', board: 'Cowboys' },
  nova: { id: '986d2c48-62bf-428c-aea5-f797a729a273', name: 'Team Nova', board: 'Cowboys' },
};
export const EPIC_TEAM = { 'MOBL-1': 'nova', 'MOBL-2': 'vault', 'MOBL-3': 'orbit', 'MOBL-4': 'orbit', 'MOBL-5': 'nova', 'MOBL-6': 'vault', 'MOBL-52': 'orbit' };
// Work whose team its epic doesn't decide: security stories filed under the iOS epic belong to the
// security team, and the stray tasks go where their subject belongs.
export const ITEM_TEAM = {
  'MOBL-8': 'vault', 'MOBL-15': 'vault', 'MOBL-17': 'vault', 'MOBL-37': 'vault',
  'MOBL-51': 'orbit', 'MOBL-53': 'orbit', 'MOBL-56': 'orbit', 'MOBL-55': 'nova', 'MOBL-54': 'vault', 'MOBL-57': 'vault',
};
// The security stories that ship with the authentication work in Version 1.0.
export const SECURITY = ['MOBL-8', 'MOBL-15', 'MOBL-17'];
export const ASSIGN_TO_YOU = ['MOBL-8', 'MOBL-43'];
// Baltimore's next sprint: the application form and the duplicate-bill fix.
export const NEXT_SPRINT = ['MOBL-23', 'MOBL-37'];
export const RELEASE = 'Version 1.0';

// Offsets in days from "today" (15 Dec 2026 when decided).
export const SPRINTS = {
  current: { name: 'Baltimore Sprint 24', from: -6, to: 7, goal: 'Login, two-factor authentication and password security for Version 1.0' },
  next: { name: 'Baltimore Sprint 25', from: 8, to: 21, goal: 'Customer application form and the billing fixes' },
  cowboysCurrent: { id: 1, name: 'MOBL Sprint 1', from: -6, to: 7, goal: 'UI revisions and the iOS upgrade notes' },
  cowboysNext: { id: 2, name: 'MOBL Sprint 2', from: 8, to: 21, goal: 'Firefox performance and the home screen logo' },
};
export const VERSION_DATES = { from: -14, to: 31 };
export const EPIC_DATES = {
  'MOBL-2': [-14, 31], 'MOBL-4': [-22, 24], 'MOBL-1': [-6, 52], 'MOBL-6': [8, 45],
  'MOBL-5': [21, 76], 'MOBL-3': [28, 90], 'MOBL-52': [35, 73],
};
export const LINKED_DUE = { 'MC-8': 15, 'MC-41': 31, 'MC-42': 24, 'LEO-10': 13 };

export const day = (today, n) => {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

const DONE = 'done';
const ids = (list) => (list ?? []).map((v) => v.id).sort().join(',');
const openSprintOf = (sprints) => (sprints ?? []).filter((s) => /^(active|future)$/i.test(s.state)).at(-1) ?? null;

/**
 * Which team a MOBL work item belongs to: its own override, else its epic's team. Sub-tasks follow
 * their parent. Work with no epic stays with Cowboys (Orbit) if a board already had it, otherwise
 * it is Baltimore's (Vault): those are the 19 work items no board showed.
 */
export function teamFor(issue, byKey, jaField) {
  const f = issue.fields;
  if (f.issuetype?.subtask && f.parent?.key && byKey.has(f.parent.key)) return teamFor(byKey.get(f.parent.key), byKey, jaField);
  if (ITEM_TEAM[issue.key]) return ITEM_TEAM[issue.key];
  if (EPIC_TEAM[issue.key]) return EPIC_TEAM[issue.key];
  if (EPIC_TEAM[f.parent?.key]) return EPIC_TEAM[f.parent.key];
  // Only "Cowboys" means another board had it; "Baltimore" (set by an earlier run) is Vault's, so a
  // second run plans nothing.
  return f[jaField]?.value === 'Cowboys' ? 'orbit' : 'vault';
}

/** Which sprint a work item should sit in: a sprint name, null for the backlog, or undefined to leave it. */
export function sprintFor(issue, team) {
  const f = issue.fields;
  if (f.issuetype?.subtask) return undefined; // Jira keeps sub-tasks in their parent's sprint
  if (f.issuetype?.name === 'Epic') return null; // epics belong on the timeline, not in a sprint
  if (team !== 'vault') return undefined; // Cowboys keeps its sprints; only their dates change
  if (NEXT_SPRINT.includes(issue.key)) return SPRINTS.next.name;
  const started = f.status?.statusCategory?.key !== 'new';
  const forRelease = f.parent?.key === 'MOBL-2' || SECURITY.includes(issue.key);
  if (started || forRelease) return SPRINTS.current.name;
  return null; // the rest of Baltimore's work waits in its backlog
}

/**
 * Every work item change, as { key, summary, set: {field: value}, was: {field: value}, lines }.
 * Pure: state comes in (see readState), so the tests drive it with plain objects.
 */
export function planChanges(state, { today, me }) {
  const { issues, linked, fields, sprintIds, version, editable } = state;
  const byKey = new Map(issues.map((i) => [i.key, i]));
  const changes = [];
  const add = (issue, field, value, was, line) => {
    let c = changes.find((x) => x.key === issue.key);
    if (!c) changes.push(c = { key: issue.key, summary: issue.fields.summary, set: {}, was: {}, lines: [] });
    c.set[field] = value;
    c.was[field] = was;
    c.lines.push(line);
  };
  // Jira refuses a field that isn't on the work item's edit screen, so those are skipped and listed.
  const skipped = [];
  const canEdit = (key, field) => {
    const ok = editable?.[key] ? editable[key].includes(field) : true;
    if (!ok) skipped.push(`${key}: ${field === fields.start ? 'Start date' : field === 'duedate' ? 'Due date' : field} is not on its edit screen`);
    return ok;
  };
  const addIf = (issue, field, ...rest) => { if (canEdit(issue.key, field)) add(issue, field, ...rest); };

  for (const issue of issues) {
    const f = issue.fields;
    const team = teamFor(issue, byKey, fields.jaTeam);
    const t = TEAMS[team];
    const teamNow = f[fields.team] ?? null;
    // Jira gives a sub-task its parent's team and refuses to set it directly.
    if (!f.issuetype?.subtask && teamNow?.id !== t.id) addIf(issue, fields.team, t.id, teamNow?.id ?? null, `team: ${teamNow?.name ?? '-'} -> ${t.name}`);
    const boardNow = f[fields.jaTeam]?.value ?? null;
    if (boardNow !== t.board) addIf(issue, fields.jaTeam, { value: t.board }, boardNow ? { value: boardNow } : null, `board: ${boardNow ?? '-'} -> ${t.board}`);

    const want = sprintFor(issue, team);
    const now = openSprintOf(f[fields.sprint]);
    if (want !== undefined && (want ?? null) !== (now?.name ?? null)) {
      const id = want ? sprintIds[want] ?? `<${want}>` : null;
      addIf(issue, fields.sprint, id, now?.id ?? null, `sprint: ${now?.name ?? 'backlog'} -> ${want ?? 'backlog'}`);
    }

    const releaseWork = team === 'vault' && f.issuetype?.name !== 'Epic' && !f.issuetype?.subtask
      && f.status?.statusCategory?.key !== DONE && (f.parent?.key === 'MOBL-2' || SECURITY.includes(issue.key));
    const fix = (f.fixVersions ?? []).map((v) => ({ id: v.id }));
    if (releaseWork && version && !fix.some((v) => v.id === version.id)) {
      addIf(issue, 'fixVersions', [...fix, { id: version.id }], fix, `fixVersion: + ${version.name}`);
    }

    if (ASSIGN_TO_YOU.includes(issue.key) && me && f.assignee?.accountId !== me.accountId) {
      addIf(issue, 'assignee', { accountId: me.accountId }, f.assignee ? { accountId: f.assignee.accountId } : null, `assignee: ${f.assignee?.displayName ?? '-'} -> you (${me.displayName})`);
    }

    // A due date that passed years ago would make every dependency look overdue. Work in a sprint is
    // due when its sprint ends; backlog work has no due date until it is planned.
    if (!EPIC_DATES[issue.key] && f.duedate && f.duedate < today && f.status?.statusCategory?.key !== DONE) {
      const sprintName = want !== undefined ? want : now?.name ?? null;
      const end = !sprintName ? null
        : [SPRINTS.current.name, SPRINTS.cowboysCurrent.name].includes(sprintName) ? day(today, SPRINTS.current.to)
          : [SPRINTS.next.name, SPRINTS.cowboysNext.name].includes(sprintName) ? day(today, SPRINTS.next.to) : null;
      addIf(issue, 'duedate', end, f.duedate, `due date: ${f.duedate} -> ${end ?? 'none (backlog)'}`);
    }

    const dates = EPIC_DATES[issue.key];
    if (dates) {
      const [s, e] = dates.map((n) => day(today, n));
      if (f[fields.start] !== s) addIf(issue, fields.start, s, f[fields.start] ?? null, `start date: ${f[fields.start] ?? '-'} -> ${s}`);
      if (f.duedate !== e) addIf(issue, 'duedate', e, f.duedate ?? null, `due date: ${f.duedate ?? '-'} -> ${e}`);
    }
  }

  for (const issue of linked) {
    const n = LINKED_DUE[issue.key];
    if (n === undefined) continue;
    const due = day(today, n);
    if (issue.fields.duedate !== due) addIf(issue, 'duedate', due, issue.fields.duedate ?? null, `due date: ${issue.fields.duedate ?? '-'} -> ${due}`);
  }
  return { changes, skipped };
}

/**
 * The sprint and release steps, done through the Atlassian MCP connector (printed, not run here).
 * A step that is already done reads "ok: ...", so a re-run after the refresh reads clean.
 */
export function connectorSteps(state, { today }) {
  const iso = (n, end) => `${day(today, n)}T${end ? '18:00' : '09:00'}:00.000+0530`;
  const steps = [];
  for (const k of ['current', 'next']) {
    const s = SPRINTS[k];
    steps.push(state.sprintIds[s.name]
      ? `ok: ${s.name} exists (id ${state.sprintIds[s.name]})`
      : `manageJiraSprint create boardId ${BOARDS.baltimore} name "${s.name}" ${iso(s.from)} .. ${iso(s.to, true)} goal "${s.goal}"`);
  }
  const current = state.sprints.find((x) => x.name === SPRINTS.current.name && x.state !== 'closed');
  steps.push(current?.state === 'active'
    ? `ok: ${SPRINTS.current.name} is active`
    : `manageJiraSprint start ${SPRINTS.current.name} (after the work items move in)`);
  for (const k of ['cowboysCurrent', 'cowboysNext']) {
    const s = SPRINTS[k];
    const was = state.sprints.find((x) => x.id === s.id);
    const from = was?.startDate?.slice(0, 10) ?? '-';
    const to = was?.endDate?.slice(0, 10) ?? '-';
    steps.push(from === day(today, s.from) && to === day(today, s.to)
      ? `ok: ${s.name} runs ${from}..${to}`
      : `manageJiraSprint update sprintId ${s.id} "${s.name}" ${from}..${to} -> ${iso(s.from)} .. ${iso(s.to, true)}`);
  }
  const v = state.version;
  const [vFrom, vTo] = [day(today, VERSION_DATES.from), day(today, VERSION_DATES.to)];
  if (v) steps.push(v.startDate === vFrom && v.releaseDate === vTo
    ? `ok: ${v.name} runs ${vFrom}..${vTo}`
    : `manageJiraProjectVersion update ${v.name} (id ${v.id}) ${v.startDate ?? '-'}..${v.releaseDate ?? '-'} -> ${vFrom} .. ${vTo}`);
  return steps;
}

/** The same fields, set back to what the backup recorded. */
export function restoreChanges(backup) {
  return backup.changes.map((c) => ({ key: c.key, summary: c.summary, set: c.was, was: c.set, lines: c.lines.map((l) => `undo ${l}`) }));
}

// ---------------------------------------------------------------- Jira

export function jira({ base, email, token }, { fetchImpl = fetch, wait = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const auth = `Basic ${Buffer.from(`${email}:${token}`).toString('base64')}`;
  const call = async (method, p, body, tries = 0) => {
    const res = await fetchImpl(base + p, { method, headers: { Authorization: auth, Accept: 'application/json', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    if (res.status === 429 && tries < 4) { await wait(Number(res.headers.get('retry-after') ?? 2) * 1000); return call(method, p, body, tries + 1); }
    const text = await res.text();
    if (!res.ok) throw Object.assign(new Error(`Jira ${res.status} on ${method} ${p.split('?')[0]}: ${text.slice(0, 300)}`), { status: res.status });
    return text ? JSON.parse(text) : {};
  };
  return { get: (p) => call('GET', p), post: (p, b) => call('POST', p, b), put: (p, b) => call('PUT', p, b) };
}

export async function readState(client) {
  const all = await client.get('/rest/api/3/field');
  const byName = (re, custom) => all.find((x) => re.test(x.name) && (!custom || x.schema?.custom?.endsWith(custom)))?.id ?? null;
  const fields = {
    team: byName(/^Team$/, 'atlassian-team'),
    jaTeam: byName(/^Team \(Jira Align\)$/),
    sprint: byName(/^Sprint$/, 'gh-sprint'),
    start: byName(/^Start date$/, 'datepicker'),
  };
  for (const [k, v] of Object.entries(fields)) if (!v) throw new Error(`The site has no ${k} field this script expects.`);
  const want = ['summary', 'status', 'issuetype', 'assignee', 'parent', 'duedate', 'fixVersions', ...Object.values(fields)];
  const search = async (jql) => {
    const out = []; let nextPageToken;
    do {
      const r = await client.post('/rest/api/3/search/jql', { jql, maxResults: 100, fields: want, nextPageToken });
      out.push(...r.issues); nextPageToken = r.nextPageToken;
    } while (nextPageToken);
    return out;
  };
  const issues = await search(`project = ${PROJECT} ORDER BY key ASC`);
  const linked = await search(`key in (${Object.keys(LINKED_DUE).join(',')})`);
  const sprints = [];
  for (const board of Object.values(BOARDS)) {
    const r = await client.get(`/rest/agile/1.0/board/${board}/sprint?maxResults=50`);
    for (const s of r.values ?? []) if (!sprints.some((x) => x.id === s.id)) sprints.push({ id: s.id, name: s.name, state: s.state, startDate: s.startDate ?? null, endDate: s.endDate ?? null, goal: s.goal ?? '', board });
  }
  const sprintIds = Object.fromEntries(sprints.filter((s) => s.state !== 'closed').map((s) => [s.name, s.id]));
  const versions = await client.get(`/rest/api/3/project/${PROJECT}/versions`);
  const version = versions.find((v) => v.name === RELEASE) ?? null;
  const me = await client.get('/rest/api/3/myself');
  // Which fields each work item's edit screen allows (Due date and Start date were missing on MOBL).
  const editable = {};
  const keys = [...issues, ...linked].map((i) => i.key);
  for (let i = 0; i < keys.length; i += 6) {
    await Promise.all(keys.slice(i, i + 6).map(async (key) => {
      const m = await client.get(`/rest/api/3/issue/${key}/editmeta`).catch(() => null);
      if (m) editable[key] = Object.keys(m.fields ?? {});
    }));
  }
  return { fields, issues, linked, sprints, sprintIds, version: version && { id: version.id, name: version.name, startDate: version.startDate ?? null, releaseDate: version.releaseDate ?? null }, me: { accountId: me.accountId, displayName: me.displayName }, editable };
}

/**
 * Write one work item's fields with notifications off, then read it back. Turning notifications off
 * needs project admin; on another space's work item Jira may refuse that, so it is retried with them on.
 */
async function writeOne(client, c, fields) {
  try {
    await client.put(`/rest/api/3/issue/${c.key}?notifyUsers=false`, { fields: c.set });
  } catch (e) {
    if (!/notif/i.test(e.message) || ![400, 403].includes(e.status)) throw e;
    await client.put(`/rest/api/3/issue/${c.key}`, { fields: c.set });
  }
  const back = await client.get(`/rest/api/3/issue/${c.key}?fields=${Object.keys(c.set).join(',')}`);
  const bad = Object.entries(c.set).filter(([k, v]) => {
    const got = back.fields?.[k];
    if (k === fields.team) return (got?.id ?? null) !== v;
    if (k === fields.jaTeam) return (got?.value ?? null) !== (v?.value ?? null);
    if (k === fields.sprint) return (openSprintOf(got)?.id ?? null) !== v;
    if (k === 'assignee') return (got?.accountId ?? null) !== (v?.accountId ?? null);
    if (k === 'fixVersions') return ids(got) !== ids(v);
    return (got ?? null) !== v;
  }).map(([k]) => k);
  if (bad.length) throw new Error(`${c.key}: Jira didn't keep ${bad.join(', ')} (read back after writing).`);
}

export async function applyChanges(client, changes, fields, log = console.log) {
  let n = 0;
  for (const c of changes) {
    const unresolved = Object.values(c.set).some((v) => typeof v === 'string' && v.startsWith('<'));
    if (unresolved) throw new Error(`${c.key}: a sprint doesn't exist yet (${Object.values(c.set).find((v) => typeof v === 'string' && v.startsWith('<'))}). Create the Baltimore sprints first.`);
    await writeOne(client, c, fields);
    n++;
    log(`  ✔ ${c.key} ${c.lines.join(' | ')}`);
  }
  return n;
}

// ---------------------------------------------------------------- CLI

async function main(argv) {
  const { loadEnvFile } = await import('../web/dev-server.mjs');
  const { readConfig, jiraReady } = await import('../web/config.js');
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const cfg = readConfig({ ...loadEnvFile(path.join(root, '.env')), ...process.env });
  if (!jiraReady(cfg)) throw new Error('Set JIRA_EMAIL, JIRA_API_TOKEN (and JIRA_BASE_URL for a scoped token) in .env.');
  const client = jira(cfg);
  const today = argv.find((a) => a.startsWith('--today='))?.slice(8) ?? new Date().toISOString().slice(0, 10);
  const restoreAt = argv.indexOf('--restore');

  if (restoreAt >= 0) {
    const file = argv[restoreAt + 1];
    const backup = JSON.parse(fs.readFileSync(file, 'utf8'));
    const changes = restoreChanges(backup);
    console.log(`Restore from ${file}: ${changes.length} work items.`);
    for (const c of changes) console.log(`  ${c.key} ${c.lines.join(' | ')}`);
    console.log('\nSprints and the release, as they were (set back with the Atlassian MCP connector):');
    for (const s of backup.state.sprints) console.log(`  #${s.id} ${s.name} [${s.state}] ${s.startDate ?? '-'}..${s.endDate ?? '-'} goal ${JSON.stringify(s.goal)}`);
    if (backup.state.version) console.log(`  ${backup.state.version.name}: ${backup.state.version.startDate ?? '-'}..${backup.state.version.releaseDate ?? '-'}`);
    if (!argv.includes('--apply')) { console.log('\nDry run. Add --apply to write.'); return; }
    await applyChanges(client, changes, backup.state.fields);
    console.log('Work items restored.');
    return;
  }

  const state = await readState(client);
  const { changes, skipped } = planChanges(state, { today, me: state.me });
  console.log(`MOBL refresh, planned from ${today}: ${changes.length} work items change.\n`);
  for (const c of changes) console.log(`  ${c.key.padEnd(8)} ${c.summary.slice(0, 38).padEnd(38)} ${c.lines.join(' | ')}`);
  if (skipped.length) console.log(`\nSkipped (add the field to the edit screen, then run again):\n  ${skipped.join('\n  ')}`);
  console.log('\nSprints and the release (Atlassian MCP connector):');
  for (const s of connectorSteps(state, { today })) console.log(`  ${s}`);
  if (!argv.includes('--apply')) { console.log('\nDry run. Add --apply to save a backup and write.'); return; }
  if (!changes.length) { console.log('\nNothing to change: the work items are already as planned.'); return; }

  const dir = path.join(root, 'seed', 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `mobl-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(file, JSON.stringify({ today, state: { fields: state.fields, sprints: state.sprints, version: state.version }, changes }, null, 2));
  console.log(`\nBackup: ${path.relative(root, file)}`);
  const n = await applyChanges(client, changes, state.fields);
  console.log(`Done: ${n} work items updated. Undo: node seed/mobl-refresh.mjs --restore ${path.relative(root, file)} --apply`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main(process.argv.slice(2)).catch((e) => { console.error(`mobl-refresh: ${e.message}`); process.exit(1); });
}
