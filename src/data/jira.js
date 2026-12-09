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
 * Interactions found in a comment thread: everyone who commented in the same thread has
 * talked, and every @mention is a direct interaction.
 */
export function interactionsFromComments(comments, assignee) {
  const out = [];
  const authors = [];
  for (const c of comments) {
    const author = c.author?.accountId;
    if (!author) continue;
    authors.push({ id: author, at: c.created });
    for (const m of mentionsIn(c.body)) if (m !== author) out.push({ a: author, b: m, channel: 'mention', at: c.created });
  }
  const participants = new Set(authors.map((x) => x.id));
  if (assignee) participants.add(assignee);
  const ids = [...participants];
  const latest = authors.reduce((m, x) => (x.at > m ? x.at : m), '');
  // Everyone in a thread has "talked", but a thread of k people is a weaker tie per pair
  // than a 1:1 exchange: weight each pair 1/(k-1), the usual projection of a group onto pairs.
  const active = ids.filter((id) => authors.some((x) => x.id === id));
  const w = active.length > 1 ? 1 / (active.length - 1) : 1;
  for (let i = 0; i < active.length; i++)
    for (let j = i + 1; j < active.length; j++)
      out.push({ a: active[i], b: active[j], channel: 'comment', at: latest, w });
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
