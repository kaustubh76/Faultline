/**
 * Jira data for Faultline: work items, dependency links, and the communication
 * that lives in Jira itself (comment threads and @mentions).
 *
 * Every function takes a `client` with get(path) and post(path, body) that return parsed JSON,
 * so the same code runs in Forge (see client.js) and in tests against a mock Jira.
 */

export const FIELDS = ['summary', 'assignee', 'reporter', 'status', 'duedate', 'priority', 'project', 'issuelinks', 'updated', 'fixVersions'];

/**
 * What a Jira link type means for Faultline, from its name and its wording ("blocks" /
 * "is blocked by"), which every issuelinks entry carries:
 *  - dependency: one item has to finish before the other (Blocks, or custom "Dependency",
 *    "Prerequisite", "Requires" types);
 *  - relates: kept as a weak tie (Relates);
 *  - ignore: links Jira and Jira Service Management make for other reasons (Cloners, Duplicate,
 *    Problem/Incident, Issue split, …). They are not a reason for two people to talk.
 * subjectBlocks: in "THIS <outward wording> OTHER", does THIS have to finish first? "blocks",
 * "is required by" say yes; "depends on", "is blocked by", "requires" say no. With no wording to
 * go on (tests, odd sites) the name decides, as it always did: THIS blocks OTHER.
 */
const DEPENDENCY = /block|depend|prerequisite|requir|\bneed/i;
const RELATES = /relat/i;
const WAITS = /blocked by|depends on|dependent on|\brequires\b|\bneeds\b|waits (?:for|on)|has (?:a )?prerequisite/i;
const FIRST = /\bblocks\b|required (?:by|for)|needed (?:by|for)|prerequisite (?:for|of|to)|is a prerequisite|depended on by|dependency (?:of|for)|\benables\b/i;

export function classifyLink(type) {
  const name = String(type?.name ?? '');
  const inward = String(type?.inward ?? '');
  const outward = String(type?.outward ?? '');
  const text = `${name} ${inward} ${outward}`.trim();
  if (!text) return { kind: 'relates', subjectBlocks: true }; // nothing to go on: the old default
  if (!DEPENDENCY.test(text)) return { kind: RELATES.test(text) ? 'relates' : 'ignore', subjectBlocks: true };
  let subjectBlocks = true;
  if (WAITS.test(outward)) subjectBlocks = false;
  else if (FIRST.test(outward)) subjectBlocks = true;
  else if (WAITS.test(inward)) subjectBlocks = true; // the inward wording waits, so the outward one goes first
  else if (FIRST.test(inward)) subjectBlocks = false;
  return { kind: 'dependency', subjectBlocks };
}

/** Jira work item keys and account ids are validated before they go into JQL or paths. */
export const ISSUE_KEY = /^[A-Z][A-Z0-9_]+-\d+$/;
export const PROJECT_KEY = /^[A-Z][A-Z0-9_]+$/;
const ACCOUNT_ID = /^[A-Za-z0-9:_-]+$/;

export async function searchIssues(client, jql, max = 100, fields = FIELDS) {
  const out = [];
  let nextPageToken;
  do {
    const page = await client.post('/rest/api/3/search/jql', {
      jql, fields, maxResults: Math.min(100, max - out.length), nextPageToken,
    });
    out.push(...(page.issues ?? []));
    nextPageToken = page.isLast === false || page.nextPageToken ? page.nextPageToken : undefined;
  } while (nextPageToken && out.length < max);
  return out;
}

export async function getComments(client, key) {
  const res = await client.get(`/rest/api/3/issue/${encodeURIComponent(key)}/comment?maxResults=100&orderBy=-created`);
  return res.comments ?? [];
}

/**
 * The work an owner has touched in the last 90 days: assigned, reported or watched.
 * This is where their conversations live, far beyond the one dependency we are scoring.
 */
export function egoJql(accountId, days = 90) {
  if (!ACCOUNT_ID.test(accountId)) throw new Error('bad account id');
  const a = `"${accountId}"`;
  return `(assignee = ${a} OR reporter = ${a} OR watcher = ${a}) AND updated >= -${days}d ORDER BY updated DESC`;
}

/** Walk an ADF document and collect mentioned account ids. */
export function mentionsIn(adf, out = new Set()) {
  if (!adf || typeof adf !== 'object') return out;
  if (adf.type === 'mention' && adf.attrs?.id) out.add(adf.attrs.id);
  for (const c of adf.content ?? []) mentionsIn(c, out);
  return out;
}

const day = (s) => (typeof s === 'string' && !Number.isNaN(Date.parse(s)) ? s.slice(0, 10) : null);
const byDate = (x, y) => (x.at < y.at ? -1 : x.at > y.at ? 1 : 0);

/**
 * The date a work item has to be ready by: the earliest of its due date, the end of the open sprint
 * it is planned in, and the release date of its unreleased fix version. Software teams often leave
 * the due date empty and plan by sprint and release instead.
 * @param site from readSite(): which custom field holds the sprint (null: due dates and releases only)
 * @returns {{at: 'YYYY-MM-DD', kind: 'due'|'sprint'|'release', label: string|null}|null}
 */
export function deadlineOf(fields = {}, site = null) {
  const options = [];
  const due = day(fields.duedate);
  if (due) options.push({ at: due, kind: 'due', label: null });
  const sprints = site?.fields?.sprint ? fields[site.fields.sprint] : null;
  for (const s of Array.isArray(sprints) ? sprints : []) {
    const end = day(s?.endDate);
    if (end && /^(active|future)$/i.test(s?.state ?? '')) options.push({ at: end, kind: 'sprint', label: s.name ?? null });
  }
  for (const v of Array.isArray(fields.fixVersions) ? fields.fixVersions : []) {
    const at = day(v?.releaseDate);
    if (at && !v.released && !v.archived) options.push({ at, kind: 'release', label: v.name ?? null });
  }
  return options.sort(byDate)[0] ?? null; // a stable sort: on a tie the due date wins
}

/**
 * The sprint a work item is planned in: its active sprint, else its earliest future one.
 * @returns {{name: string|null, state: 'active'|'future', ends: 'YYYY-MM-DD'|null}|null}
 */
export function openSprintOf(fields = {}, site = null) {
  const list = site?.fields?.sprint ? fields[site.fields.sprint] : null;
  const open = (Array.isArray(list) ? list : []).filter((s) => /^(active|future)$/i.test(s?.state ?? ''))
    .map((s) => ({ name: s.name ?? null, state: s.state.toLowerCase(), ends: day(s.endDate), starts: day(s.startDate) }));
  const pick = open.find((s) => s.state === 'active')
    ?? open.sort((x, y) => String(x.starts ?? x.ends ?? '9').localeCompare(String(y.starts ?? y.ends ?? '9')))[0];
  return pick ? { name: pick.name, state: pick.state, ends: pick.ends } : null;
}

/**
 * When an epic has to be done: its due date, else its Target end (Jira Plans and the timeline),
 * else the earliest of its sprint and release.
 * @returns {{at: 'YYYY-MM-DD', kind: 'due'|'target'|'sprint'|'release', label: string|null}|null}
 */
export function epicEnd(fields = {}, site = null) {
  const due = day(fields.duedate);
  if (due) return { at: due, kind: 'due', label: null };
  const target = site?.fields?.targetEnd ? day(fields[site.fields.targetEnd]) : null;
  if (target) return { at: target, kind: 'target', label: null };
  return deadlineOf(fields, site);
}

/** The work item's Atlassian team from the Jira Team field, when the site has one and it is set. */
export function itemTeam(fields = {}, site = null) {
  const v = site?.fields?.team ? fields[site.fields.team] : null;
  if (!v || typeof v !== 'object' || v.id == null) return null;
  return { id: `team:${v.id}`, name: v.name ?? v.title ?? 'Team' };
}

/**
 * Convert a Jira issue to a Faultline work item. The team is the item's Team field value when set,
 * otherwise teamOf(its space) (an Atlassian team for the space, or the space itself).
 */
export function toWorkItem(issue, teamOf = (projectKey) => projectKey, site = null) {
  const f = issue.fields;
  const category = f.status?.statusCategory?.key;
  const done = category === 'done';
  const deadline = deadlineOf(f, site);
  const team = itemTeam(f, site);
  return {
    key: issue.key,
    id: issue.id ?? null, // numeric id: Jira events name work items by id
    summary: f.summary,
    assignee: f.assignee?.accountId ?? null,
    assigneeName: f.assignee?.displayName ?? null,
    assigneeType: f.assignee?.accountType ?? null, // 'app' for agents and bots
    team: team?.id ?? teamOf(f.project?.key),
    teamName: team?.name ?? null,
    teamSet: !!team, // from the Team field (see analyse: only then can one space hold two teams)
    project: f.project?.key,
    dueDate: deadline?.at ?? null,
    dueKind: deadline?.kind ?? null,
    dueLabel: deadline?.label ?? null,
    priority: f.priority?.name ?? 'Medium',
    status: done ? 'Done' : f.status?.name ?? 'To Do',
    started: category === 'indeterminate', // In Progress, In Review, …: work has begun
    sprint: openSprintOf(f, site), // for sprint views: which sprint, and when it ends
  };
}

/**
 * Dependency links of one issue, normalised to {from (has to finish first), to (waits), type}.
 * type is 'blocks' for every dependency, whatever the site calls it, or 'relates'. Links of other
 * kinds (clones, duplicates, incidents) are left out: see classifyLink.
 */
export function linksOf(issue) {
  const out = [];
  for (const l of issue.fields.issuelinks ?? []) {
    const { kind, subjectBlocks } = classifyLink(l.type);
    if (kind === 'ignore') continue;
    const type = kind === 'dependency' ? 'blocks' : 'relates';
    // Jira: outwardIssue present => "THIS <outward wording> outwardIssue" (e.g. THIS blocks X);
    // inwardIssue present => "THIS <inward wording> inwardIssue" (e.g. THIS is blocked by Y).
    const other = l.outwardIssue?.key ?? l.inwardIssue?.key;
    if (!other) continue;
    const thisFirst = l.outwardIssue ? subjectBlocks : !subjectBlocks;
    out.push(thisFirst ? { from: issue.key, to: other, type } : { from: other, to: issue.key, type });
  }
  return out;
}

/**
 * Faultline's own comments (bridges, nudges, new-link alerts) all start with "Faultline" or are a
 * nudge. They are never evidence that two people talk: a bridge comment mentions both owners,
 * and counting it would erase the very fault line it was opened for.
 */
export function isFaultlineComment(c) {
  const first = c?.body?.content?.[0]?.content ?? [];
  const firstText = first.find((n) => n.type === 'text')?.text ?? '';
  return /^Faultline[: ]/.test(firstText) || /Faultline suggested you connect|a reminder that \S+ blocks/.test(JSON.stringify(c?.body ?? ''));
}

const ms = (at) => { const t = Date.parse(at); return Number.isNaN(t) ? 0 : t; };

/**
 * Interactions found in a comment thread: everyone who commented in the same thread has
 * talked, and every @mention is a direct interaction.
 *  - Apps (accountType "app": Faultline itself, bots, agents posting as apps) and Faultline's own
 *    comments don't count: they are not two people talking.
 *  - A pair's thread interaction is dated by the OLDER of the two people's latest comments, so
 *    someone who spoke 80 days ago and someone who spoke yesterday count as 80 days ago.
 */
export function interactionsFromComments(comments, assignee) { // eslint-disable-line no-unused-vars
  const out = [];
  const latest = new Map(); // author -> their latest comment time in this thread
  for (const c of comments) {
    const author = c.author?.accountId;
    if (!author || c.author?.accountType === 'app' || isFaultlineComment(c)) continue;
    if (!latest.has(author) || ms(c.created) > ms(latest.get(author))) latest.set(author, c.created);
    for (const m of mentionsIn(c.body)) if (m !== author) out.push({ a: author, b: m, channel: 'mention', at: c.created });
  }
  // Everyone in a thread has "talked", but a thread of k people is a weaker tie per pair
  // than a 1:1 exchange: weight each pair 1/(k-1), the usual projection of a group onto pairs.
  const active = [...latest.keys()];
  const w = active.length > 1 ? 1 / (active.length - 1) : 1;
  for (let i = 0; i < active.length; i++) {
    for (let j = i + 1; j < active.length; j++) {
      const [x, y] = [latest.get(active[i]), latest.get(active[j])];
      out.push({ a: active[i], b: active[j], channel: 'comment', at: ms(x) <= ms(y) ? x : y, w });
    }
  }
  return out;
}

/** Post an ADF comment. */
export function addComment(client, key, adfBody) {
  return client.post(`/rest/api/3/issue/${encodeURIComponent(key)}/comment`, { body: adfBody });
}

/** Add a watcher. Needs "Manage watchers" permission for someone else; callers treat failure as soft. */
export function addWatcher(client, key, accountId) {
  return client.post(`/rest/api/3/issue/${encodeURIComponent(key)}/watchers`, accountId);
}
