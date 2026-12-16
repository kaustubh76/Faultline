/**
 * Teamwork Graph client (curated team queries, asUser only). Faultline reads Atlassian Teams
 * from the graph; who talks to whom comes from Jira comments and mentions (collect.js).
 *
 * Gotchas this client handles (see community thread "the failures that return HTTP 200"):
 *  - operation names must look like company_operation, or you get HTTP 200 + errors
 *  - a missing scope silently drops rows, so "empty" is never treated as "no data" for scoring
 *  - 25-row pages: keep paging while hasNextPage
 *  - rate limits (~4 req/s after a burst): retry with backoff
 *  - a slow call is abandoned after 5 s; the page then treats each space as a team
 * Errors go to `forge logs` (FAULTLINE_TWG); the page shows one plain note instead of raw
 * GraphQL messages.
 */
import api from '@forge/api';
import { withTimeout } from './timeout.js';
import { scrub, logLine } from '../log.js';

const PREFIX = 'faultline_';
const CALL_MS = 5000;
export const TEAMS_NOTE = "Atlassian Teams aren't available to Faultline on this site, so each space stands in for a team.";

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
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * A refusal that holds for the whole site (no access, a missing scope, the teams service down, a
 * timeout, rate limits that outlast the retries: 14 Dec, a 403) adds one plain note and trips the
 * request's circuit breaker, because asking again for every owner only costs time.
 * So are schema errors ("Cannot query field …": the site's graph lacks the API) and 5xx from
 * the teams service. Anything else is about one record (16 Dec, 06:45-06:53Z: "Value annotated
 * with @ARI did not contain valid ARI" for one person's teams, gone ten minutes later): that
 * person is skipped, everyone else's teams are still read, and nothing claims the graph is
 * unavailable.
 * A later page failing keeps what page 1 gave. One log line per kind of failure per request.
 */
const SITE_WIDE = /\b40[13]\b|forbidden|unauthori[sz]ed|scope|permission|not (allowed|enabled|permitted|available)|timed? ?out|rate.?limit|cannot query field|is undefined|unknown type|FieldUndefined|status code is: 5\d\d/i;
export const siteWide = (message) => SITE_WIDE.test(String(message ?? ''));

function failed(notes, name, message, io, page = 0, { thrown = false } = {}) {
  const whole = thrown || siteWide(message);
  const kind = `${name}:${whole ? 'site' : 'record'}:${page > 0}`;
  if (!io?.logged?.has(kind)) {
    if (io) (io.logged ??= new Set()).add(kind);
    logLine('FAULTLINE_TWG', { query: name, page, cursor: page > 0, siteWide: whole, message: scrub(message) }, 'warn');
  }
  if (page > 0 || !whole) return null;
  if (!notes.includes(TEAMS_NOTE)) notes.push(TEAMS_NOTE);
  if (io) io.dead = true;
  return null;
}

async function call(name, variables, notes, io, page = 0) {
  if (io.dead) return null;
  for (let attempt = 0; attempt < 3; attempt++) {
    let res;
    let body;
    try {
      res = await withTimeout(io.gql(Q[name], variables, `${PREFIX}${name}`), io.ms ?? CALL_MS, `Teamwork Graph ${name}`);
      body = await res.json().catch(() => ({}));
    } catch (e) {
      return failed(notes, name, e?.message ?? e, io, page, { thrown: true });
    }
    const rateLimited = res.status === 429 || (body.errors ?? []).some((e) => /RATE_LIMIT/i.test(JSON.stringify(e)));
    if (rateLimited) { await sleep(400 * 2 ** attempt); continue; }
    if (body.errors?.length) return failed(notes, name, body.errors[0].message ?? 'error', io, page);
    return body.data ? Object.values(body.data)[0] : null;
  }
  return failed(notes, name, 'rate limited', io, page);
}

async function all(name, variables, notes, io, maxPages = 4) {
  const nodes = [];
  let after = null;
  for (let page = 0; page < maxPages; page++) {
    const conn = await call(name, { ...variables, first: 25, after }, notes, io, page);
    if (!conn) break;
    for (const e of conn.edges ?? []) if (e?.node) nodes.push(e.node);
    if (!conn.pageInfo?.hasNextPage) break;
    after = conn.pageInfo.endCursor;
  }
  return nodes;
}

const forgeGql = (query, variables, operationName) => api.asUser().requestTeamworkGraph(query, variables, operationName);

/** Atlassian teams linked to a Jira space (project). */
// A fresh io per call unless the caller shares one (an enricher shares one per request).
export const teamsBySpace = (spaceAri, notes, io = { gql: forgeGql }) => all('teamsBySpace', { spaceAri }, notes, io);
export const teamMembers = (teamAri, notes, io = { gql: forgeGql }) => all('teamMembers', { teamAri }, notes, io);
export const userTeams = (userId, notes, io = { gql: forgeGql }) => all('userTeams', { userId }, notes, io);

/** atlassianUserInTeams wants the user's ARI, not a bare account id ("Invalid ARI", 14 Dec). */
export const userAri = (accountId) => (String(accountId).startsWith('ari:') ? String(accountId) : `ari:cloud:identity::user/${accountId}`);

/** ARI for a Jira space (project). */
export const spaceAri = (cloudId, projectId) => `ari:cloud:jira:${cloudId}:project/${projectId}`;

/**
 * The enricher collect() uses in user context: the team of each space and the teams of each
 * person, each cached for 6 hours. `gql` and `callMs` are injectable for tests.
 */
export function twgEnricher({ cloudId, cache, gql = forgeGql, callMs = CALL_MS }) {
  const notes = [];
  const io = { gql, ms: callMs };
  const memo = (key, fn) => (cache ? cache(key, fn) : fn());
  return {
    notes,
    async teamForSpace(proj) {
      if (!cloudId || !proj?.id) return null;
      const found = await memo(`twg:spaceTeams:${proj.id}`, () => teamsBySpace(spaceAri(cloudId, proj.id), notes, io));
      return found?.[0] ? { id: found[0].id, name: found[0].displayName } : null;
    },
    async forPerson(accountId) {
      const tms = await memo(`twg:userTeams:${accountId}`, () => userTeams(userAri(accountId), notes, io));
      return { teams: (tms ?? []).map((t) => ({ id: t.id, name: t.displayName })), interactions: [] };
    },
  };
}
