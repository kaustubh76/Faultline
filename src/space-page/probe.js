/**
 * Day-1 probe: development builds only, deleted in Phase 2 (WP3). See docs/verified.md, S1–S3.
 *
 * Answers, from the browser and as the person viewing the page:
 *  - S2a: can the page read Jira through requestJira, and how fast?
 *  - S1 + S2b: what does the seeded site hold, and how long does a whole collection take here?
 *  - S2c + S3a: which curated Teamwork Graph team queries return data?
 *
 * The report holds statuses, counts, timings and work item keys only: no names, account ids
 * or comment text. It goes to the `probe` resolver, which writes one line to `forge logs`.
 */
import { requestJira, requestTeamworkGraph, invoke, view, rovo } from '@forge/bridge';
import { bridgeJiraClient } from './jira-client.js';
import { collect, BUDGETS } from '../data/collect.js';
import { analyse } from '../engine/faultline.js';

const ONCE = 'faultline-probe-v2';
const now = () => Math.round(performance.now());
const errText = (e) => String(e?.message ?? e).slice(0, 300);

export async function maybeProbe() {
  let ctx;
  try {
    ctx = await view.getContext();
  } catch {
    return;
  }
  if (ctx?.environmentType !== 'DEVELOPMENT') return;
  try {
    if (sessionStorage.getItem(ONCE)) return;
  } catch { /* storage blocked: probe anyway */ }
  let report;
  try {
    report = await runProbe(ctx);
  } catch (e) {
    report = { fatal: errText(e) };
  }
  // Mark it done only once the report reached the backend, so a failed run is retried.
  const res = await invoke('probe', report).catch(() => null);
  if (res?.ok) try { sessionStorage.setItem(ONCE, String(Date.now())); } catch { /* ignore */ }
}

async function timed(fn) {
  const t = now();
  try {
    return { ok: true, ...(await fn()), ms: now() - t };
  } catch (e) {
    return { ok: false, error: errText(e), status: e?.status, ms: now() - t };
  }
}

async function runProbe(ctx) {
  const project = ctx.extension?.project ?? {};
  const report = {
    probe: 1,
    module: ctx.moduleKey,
    space: project.key,
    rovo: await rovo.isEnabled().then(Boolean).catch((e) => `error: ${errText(e)}`),
  };

  // S2a: three plain reads as the viewer.
  const raw = async (path, init) => {
    const res = await requestJira(path, { ...init, headers: { Accept: 'application/json', 'Content-Type': 'application/json' } });
    const body = await res.json().catch(() => null);
    return { status: res.status, body };
  };
  let firstKey = null;
  report.jira = {
    myself: await timed(async () => ({ status: (await raw('/rest/api/3/myself')).status })),
    search: await timed(async () => {
      const r = await raw('/rest/api/3/search/jql', { method: 'POST', body: JSON.stringify({ jql: `project = "${project.key}" ORDER BY updated DESC`, fields: ['summary'], maxResults: 5 }) });
      firstKey = r.body?.issues?.[0]?.key ?? null;
      return { status: r.status, rows: r.body?.issues?.length ?? null };
    }),
  };
  report.jira.comments = firstKey
    ? await timed(async () => {
      const r = await raw(`/rest/api/3/issue/${encodeURIComponent(firstKey)}/comment?maxResults=5`);
      return { status: r.status, total: r.body?.total ?? null };
    })
    : { skipped: 'no work items in this space' };

  // S1 + S2b: the real collection, site-wide, in the browser.
  const statuses = {};
  let requests = 0;
  const client = bridgeJiraClient(requestJira, { onCall: (_p, s) => { requests++; statuses[s] = (statuses[s] ?? 0) + 1; } });
  report.site = await timed(async () => {
    const projects = await client.get('/rest/api/3/project/search?maxResults=100');
    const t = now();
    const { snapshot, notes, stats } = await collect({
      client,
      jql: 'issueLinkType is not EMPTY ORDER BY updated DESC',
      budget: { ...BUDGETS.page, seed: 150, people: 50, threads: 500, ms: 60000 },
    });
    const collectMs = now() - t;
    const byKey = new Map(snapshot.workItems.map((w) => [w.key, w]));
    const cross = snapshot.links.filter((l) => byKey.get(l.from)?.project !== byKey.get(l.to)?.project);
    const humans = snapshot.people.filter((p) => p.kind === 'human').length;
    const result = analyse(snapshot);
    const verdict = result.faultLines.some((f) => f.crossTeam && f.risk >= 50) ? 'GOOD'
      : cross.length ? 'PARTIAL' : 'EMPTY';
    return {
      spaces: (projects.values ?? []).map((p) => p.key),
      collectMs,
      requests,
      statuses,
      stats,
      notes: notes.slice(0, 10),
      links: snapshot.links.length,
      crossSpaceLinks: cross.length,
      linkTypes: [...new Set(snapshot.links.map((l) => l.type))].slice(0, 10),
      people: { humans, other: snapshot.people.length - humans },
      interactions: snapshot.interactions.length,
      congruence: Math.round(result.congruence * 100),
      requirements: result.requirements.length,
      top: result.faultLines.slice(0, 8).map((f) => ({ from: f.from, to: f.to, risk: f.risk, state: f.state, crossTeam: f.crossTeam })),
      verdict,
    };
  });

  // S2c + S3a: curated Teamwork Graph team queries, from the browser.
  report.twg = await twgProbe(ctx, project);
  return report;
}

const TEAM = '... on AtlassianTeam { id displayName }';
const USER = '... on AtlassianUser { accountId }';
const conn = (field, args, frag) =>
  `${field}(${args}, first: 25) { edges { node { __typename ${frag} } } pageInfo { hasNextPage endCursor } }`;

async function gql(name, args, frag, variables) {
  return timed(async () => {
    const decl = Object.keys(variables).map((k) => `$${k}: ID!`).join(', ');
    const query = `query faultline_${name}(${decl}) { ${conn(name, args, frag)} }`;
    const res = await requestTeamworkGraph(query, variables);
    // The bridge returns the GraphQL body; be tolerant of a fetch-like Response too.
    const body = typeof res?.json === 'function' ? await res.json() : res;
    const c = body?.data ? Object.values(body.data)[0] : null;
    const e = body?.errors?.[0];
    return {
      rows: c?.edges?.length ?? null,
      types: [...new Set((c?.edges ?? []).map((x) => x?.node?.__typename))],
      hasNextPage: c?.pageInfo?.hasNextPage ?? null,
      error: e ? `${e.message ?? ''} ${JSON.stringify(e.extensions ?? {})}`.slice(0, 300) : undefined,
      firstId: c?.edges?.[0]?.node?.id,
    };
  });
}

async function twgProbe(ctx, project) {
  const out = {};
  const spaceAri = `ari:cloud:jira:${ctx.cloudId}:project/${project.id}`;
  out.teamsBySpace = await gql('atlassianTeamsBySpace', 'spaceAri: $spaceAri', TEAM, { spaceAri });
  out.userInTeams_accountId = await gql('atlassianUserInTeams', 'userId: $userId', TEAM, { userId: ctx.accountId });
  out.userInTeams_ari = await gql('atlassianUserInTeams', 'userId: $userId', TEAM, { userId: `ari:cloud:identity::user/${ctx.accountId}` });
  const teamAri = out.teamsBySpace.firstId ?? out.userInTeams_ari.firstId ?? out.userInTeams_accountId.firstId;
  if (teamAri) {
    out.teamMembers = await gql('atlassianTeamMembers', 'teamAri: $teamAri', USER, { teamAri });
    out.spacesByTeam = await gql('spacesByAtlassianTeam', 'teamAri: $teamAri', '', { teamAri });
  } else {
    out.teamMembers = { skipped: 'no team found' };
  }
  // Team ARIs are not personal, but keep the log to shapes only.
  for (const v of Object.values(out)) if (v && 'firstId' in v) v.firstId = v.firstId ? 'present' : 'none';
  return out;
}
