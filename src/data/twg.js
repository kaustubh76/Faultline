/**
 * Teamwork Graph client (curated queries, asUser only).
 *
 * Gotchas this client handles (see community thread "the failures that return HTTP 200"):
 *  - operation names must look like company_operation, or you get HTTP 200 + errors
 *  - a missing scope silently drops rows, so "empty" is never treated as "no data" for scoring
 *  - 25-row pages: keep paging while hasNextPage
 *  - rate limits (~4 req/s after a burst): retry with backoff
 *
 * VERIFY ON DAY 1 in https://<site>.atlassian.net/gateway/api/graphql/twg (GraphQL explorer):
 *  the node fragments for pull requests and calendar events below are written from the
 *  curated-query list; field names may differ. Teams and members follow a tested example.
 */
import api from '@forge/api';

const PREFIX = 'faultline_';

const Q = {
  teamsBySpace: `query ${PREFIX}teamsBySpace($spaceAri: ID!, $first: Int, $after: String) {
    atlassianTeamsBySpace(spaceAri: $spaceAri, first: $first, after: $after) {
      edges { node { ... on AtlassianTeam { id displayName } } }
      pageInfo { hasNextPage endCursor } } }`,
  teamMembers: `query ${PREFIX}teamMembers($teamAri: ID!, $first: Int, $after: String) {
    atlassianTeamMembers(teamAri: $teamAri, first: $first, after: $after) {
      edges { node { ... on AtlassianUser { accountId name } } }
      pageInfo { hasNextPage endCursor } } }`,
  userTeams: `query ${PREFIX}userTeams($userId: ID!, $first: Int, $after: String) {
    atlassianUserInTeams(userId: $userId, first: $first, after: $after) {
      edges { node { ... on AtlassianTeam { id displayName } } }
      pageInfo { hasNextPage endCursor } } }`,
  // VERIFY: PR node shape (author / reviewers)
  userPullRequests: `query ${PREFIX}userPullRequests($userId: ID!, $since: String, $first: Int, $after: String) {
    atlassianUserPullRequests(userId: $userId, since: $since, first: $first, after: $after) {
      edges { node { __typename ... on ExternalPullRequest { id lastUpdated author { accountId } reviewers { accountId } } } }
      pageInfo { hasNextPage endCursor } } }`,
  // VERIFY: calendar event node shape (attendees)
  userMeetings: `query ${PREFIX}userMeetings($userId: ID!, $window: String!, $first: Int, $after: String) {
    atlassianUserLinkedExternalCalendarEvents(userId: $userId, window: $window, first: $first, after: $after) {
      edges { node { __typename ... on ExternalCalendarEvent { id eventStartTime attendees { accountId } } } }
      pageInfo { hasNextPage endCursor } } }`,
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(name, variables, notes) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await api.asUser().requestTeamworkGraph(Q[name], variables, `${PREFIX}${name}`);
    const body = await res.json().catch(() => ({}));
    const rateLimited = res.status === 429 || (body.errors ?? []).some((e) => /RATE_LIMIT/i.test(JSON.stringify(e)));
    if (rateLimited) { await sleep(400 * 2 ** attempt); continue; }
    if (body.errors?.length) { notes.push(`${name}: ${body.errors[0].message ?? 'error'}`); return null; }
    return body.data ? Object.values(body.data)[0] : null;
  }
  notes.push(`${name}: rate limited`);
  return null;
}

async function all(name, variables, notes, maxPages = 4) {
  const nodes = [];
  let after = null;
  for (let page = 0; page < maxPages; page++) {
    const conn = await call(name, { ...variables, first: 25, after }, notes);
    if (!conn) break;
    for (const e of conn.edges ?? []) if (e?.node) nodes.push(e.node);
    if (!conn.pageInfo?.hasNextPage) break;
    after = conn.pageInfo.endCursor;
  }
  return nodes;
}

/** Atlassian teams linked to a Jira space (project). */
export const teamsBySpace = (spaceAri, notes) => all('teamsBySpace', { spaceAri }, notes);
export const teamMembers = (teamAri, notes) => all('teamMembers', { teamAri }, notes);
export const userTeams = (userId, notes) => all('userTeams', { userId }, notes);

/** PR review interactions for a user over the last 90 days. */
export async function prInteractions(userId, notes) {
  const prs = await all('userPullRequests', { userId, since: 'P90D' }, notes);
  const out = [];
  for (const pr of prs) {
    const ids = [pr.author?.accountId, ...(pr.reviewers ?? []).map((r) => r.accountId)].filter(Boolean);
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++)
      out.push({ a: ids[i], b: ids[j], channel: 'pr_review', at: pr.lastUpdated ?? new Date().toISOString() });
  }
  return out;
}

/** Meeting interactions (shared calendar events) for a user. */
export async function meetingInteractions(userId, notes) {
  const events = await all('userMeetings', { userId, window: 'P90D' }, notes);
  const out = [];
  for (const ev of events) {
    const ids = (ev.attendees ?? []).map((x) => x.accountId).filter(Boolean);
    if (ids.length > 12) continue; // all-hands are not coordination
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++)
      out.push({ a: ids[i], b: ids[j], channel: 'meeting', at: ev.eventStartTime ?? new Date().toISOString() });
  }
  return out;
}

/** ARI for a Jira space (project). */
export const spaceAri = (cloudId, projectId) => `ari:cloud:jira:${cloudId}:project/${projectId}`;

/**
 * The enricher collect() uses in user context: team per space, and per person their
 * teams, PR-review interactions and meeting interactions, each cached for 6 hours.
 */
export function twgEnricher({ cloudId, cache }) {
  const notes = [];
  const memo = (key, fn) => (cache ? cache(key, fn) : fn());
  return {
    notes,
    async teamForSpace(proj) {
      if (!cloudId || !proj?.id) return null;
      const found = await memo(`twg:spaceTeams:${proj.id}`, () => teamsBySpace(spaceAri(cloudId, proj.id), notes));
      return found?.[0] ? { id: found[0].id, name: found[0].displayName } : null;
    },
    async forPerson(accountId) {
      const [tms, prs, meet] = await Promise.all([
        memo(`twg:userTeams:${accountId}`, () => userTeams(accountId, notes)),
        memo(`twg:prs:${accountId}`, () => prInteractions(accountId, notes)),
        memo(`twg:meet:${accountId}`, () => meetingInteractions(accountId, notes)),
      ]);
      return {
        teams: (tms ?? []).map((t) => ({ id: t.id, name: t.displayName })),
        interactions: [...(prs ?? []), ...(meet ?? [])],
      };
    },
  };
}
