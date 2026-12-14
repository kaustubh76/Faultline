/**
 * Jira data for Faultline: work items, dependency links, and the communication
 * that lives in Jira itself (comment threads and @mentions).
 *
 * Every function takes a `client` with get(path) and post(path, body) that return parsed JSON,
 * so the same code runs in Forge (see client.js) and in tests against a mock Jira.
 */

export const FIELDS = ['summary', 'assignee', 'reporter', 'status', 'duedate', 'priority', 'project', 'issuelinks', 'updated'];

/** Links whose type we treat as a dependency. Everything else is "relates". */
const DEPENDENCY_TYPES = /block|depend/i;

/** Jira work item keys and account ids are validated before they go into JQL or paths. */
export const ISSUE_KEY = /^[A-Z][A-Z0-9_]+-\d+$/;
export const PROJECT_KEY = /^[A-Z][A-Z0-9_]+$/;
const ACCOUNT_ID = /^[A-Za-z0-9:_-]+$/;

export async function searchIssues(client, jql, max = 100) {
  const out = [];
  let nextPageToken;
  do {
    const page = await client.post('/rest/api/3/search/jql', {
      jql, fields: FIELDS, maxResults: Math.min(100, max - out.length), nextPageToken,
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

/** Convert a Jira issue to a Faultline work item. Team defaults to the space key. */
export function toWorkItem(issue, teamOf = (projectKey) => projectKey) {
  const f = issue.fields;
  const done = f.status?.statusCategory?.key === 'done';
  return {
    key: issue.key,
    id: issue.id ?? null, // numeric id: Jira events name work items by id
    summary: f.summary,
    assignee: f.assignee?.accountId ?? null,
    assigneeName: f.assignee?.displayName ?? null,
    assigneeType: f.assignee?.accountType ?? null, // 'app' for agents and bots
    team: teamOf(f.project?.key),
    project: f.project?.key,
    dueDate: f.duedate ?? null,
    priority: f.priority?.name ?? 'Medium',
    status: done ? 'Done' : f.status?.name ?? 'To Do',
  };
}

/** Dependency links of one issue, normalised to {from (blocks), to (is blocked), type}. */
export function linksOf(issue) {
  const out = [];
  for (const l of issue.fields.issuelinks ?? []) {
    const type = DEPENDENCY_TYPES.test(l.type?.name ?? '') ? 'blocks' : 'relates';
    // Jira: outwardIssue present => this issue "<outward> outwardIssue" (e.g. this blocks X)
    if (l.outwardIssue) out.push({ from: issue.key, to: l.outwardIssue.key, type });
    if (l.inwardIssue) out.push({ from: l.inwardIssue.key, to: issue.key, type });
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
