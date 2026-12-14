/**
 * Day-1 probe, backend half: development only, deleted in Phase 2 (WP3). See docs/verified.md.
 * Logs the browser report as one `FAULTLINE_PROBE` line, and runs the same curated Teamwork Graph
 * team queries through api.asUser() so we can compare backend and browser. Shapes only: no names,
 * account ids or comment text.
 */
import api from '@forge/api';
import { scrub } from './log.js';

const TEAM = '... on AtlassianTeam { id }';

async function backendGql(name, args, variables) {
  const started = Date.now();
  try {
    const decl = Object.keys(variables).map((k) => `$${k}: ID!`).join(', ');
    const op = `faultline_${name}`;
    const query = `query ${op}(${decl}) { ${name}(${args}, first: 25) { edges { node { __typename ${TEAM} } } pageInfo { hasNextPage } } }`;
    const res = await api.asUser().requestTeamworkGraph(query, variables, op);
    const body = await res.json().catch(() => null);
    const c = body?.data ? Object.values(body.data)[0] : null;
    const e = body?.errors?.[0];
    return {
      status: res.status,
      rows: c?.edges?.length ?? null,
      error: e ? `${e.message ?? ''} ${JSON.stringify(e.extensions ?? {})}`.slice(0, 300) : undefined,
      ms: Date.now() - started,
    };
  } catch (err) {
    return { error: String(err?.message ?? err).slice(0, 300), ms: Date.now() - started };
  }
}

export async function probeResolver({ payload, context }) {
  const project = context.extension?.project ?? {};
  const backend = {
    teamsBySpace: await backendGql('atlassianTeamsBySpace', 'spaceAri: $spaceAri', { spaceAri: `ari:cloud:jira:${context.cloudId}:project/${project.id}` }),
    userInTeams_accountId: await backendGql('atlassianUserInTeams', 'userId: $userId', { userId: context.accountId }),
    userInTeams_ari: await backendGql('atlassianUserInTeams', 'userId: $userId', { userId: `ari:cloud:identity::user/${context.accountId}` }),
  };
  console.log(probeLine({ at: new Date().toISOString(), browser: payload, backend }));
  return { ok: true };
}

/**
 * The one FAULTLINE_PROBE line. Error texts from Jira and the graph can quote account ids or
 * resource ids (14 Dec: an "Invalid ARI" error did), so the whole line is scrubbed.
 */
export function probeLine(report) {
  return `FAULTLINE_PROBE ${scrub(JSON.stringify(report), 30000)}`;
}

/** S4: the shape of an event or action payload. Key names, ids and flags only. */
export function payloadShape(p) {
  const keys = (o) => (o && typeof o === 'object' ? Object.keys(o) : []);
  const link = p?.issueLink;
  return {
    keys: keys(p),
    eventType: p?.eventType,
    selfGenerated: p?.selfGenerated,
    hasAtlassianId: p ? 'atlassianId' in p : false,
    issueLink: link ? { keys: keys(link), id: link.id, sourceIssueId: link.sourceIssueId, destinationIssueId: link.destinationIssueId, type: link.issueLinkType?.name ?? link.issueLinkType } : undefined,
    contextKeys: keys(p?.context),
    moduleKey: p?.context?.moduleKey,
    actionKey: p?.context?.actionKey ?? p?.actionKey,
    jiraKeys: keys(p?.context?.jira),
    inputKeys: keys(p).filter((k) => k !== 'context'),
  };
}
