/**
 * What this Jira site calls things, read once per request as the caller:
 *  - its link types: which are dependencies (and which way round), which merely relate, which to
 *    ignore (clones, duplicates, incidents), so the space query asks only for links that matter;
 *  - the ids of its Sprint and Team fields, so deadlines can come from sprints and teams from the
 *    Team field.
 * Two small reads (/issueLinkType, /field). Either failing falls back to the plain behaviour
 * (any linked item, due dates and releases only, spaces as teams): never to an error.
 * Browser-safe: no Forge imports.
 */
import { classifyLink } from './jira.js';
import { withTimeout } from './timeout.js';

export const ANY_LINK = 'issueLinkType is not EMPTY';
const SITE_MS = 5000;

const SPRINT_FIELD = /gh-sprint$/;
const TEAM_FIELD = /atlassian-team$|teams-custom-field-team$/;
const TARGET_END_FIELD = /jpo-custom-field-baseline-end$/; // "Target end" (Jira Plans, the timeline)

/** The site as Faultline assumed it before reading anything: what tests and fakes get. */
export const PLAIN_SITE = Object.freeze({ linkTypes: null, linkClause: ANY_LINK, fields: Object.freeze({ sprint: null, team: null, targetEnd: null }) });

/** A JQL string literal: double quotes, with quotes and backslashes escaped. */
export const jqlString = (s) => `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

/** `issueLinkType in ("blocks", "is blocked by", …)` over the dependency and relates wordings. */
export function linkClause(linkTypes) {
  const words = [...new Set((linkTypes ?? [])
    .filter((t) => t.kind !== 'ignore')
    .flatMap((t) => [t.inward, t.outward])
    .filter((w) => typeof w === 'string' && w.trim()))];
  return words.length ? `issueLinkType in (${words.map(jqlString).join(', ')})` : ANY_LINK;
}

/** Pure: the site from the two raw responses (either may be null or junk). */
export function siteFrom(typesRes, fieldsRes) {
  const linkTypes = Array.isArray(typesRes?.issueLinkTypes)
    ? typesRes.issueLinkTypes.filter((t) => t && typeof t === 'object')
      .map((t) => ({ name: t.name ?? null, inward: t.inward ?? null, outward: t.outward ?? null, ...classifyLink(t) }))
    : null;
  const fields = Array.isArray(fieldsRes) ? fieldsRes : [];
  const find = (re, type) => fields.find((f) => re.test(f?.schema?.custom ?? '') || (type && f?.schema?.type === type && f?.custom))?.id ?? null;
  return {
    linkTypes,
    linkClause: linkClause(linkTypes),
    fields: { sprint: find(SPRINT_FIELD), team: find(TEAM_FIELD, 'team'), targetEnd: find(TARGET_END_FIELD) },
  };
}

export async function readSite(client) {
  const soft = (path) => withTimeout(Promise.resolve().then(() => client.get(path)), SITE_MS, 'Reading Jira settings').catch(() => null);
  const [types, fields] = await Promise.all([soft('/rest/api/3/issueLinkType'), soft('/rest/api/3/field')]);
  return siteFrom(types, fields);
}

/** Counts only, for logs: never names of people, never field values. */
export function siteShape(site) {
  const kinds = { dependency: 0, relates: 0, ignore: 0 };
  for (const t of site?.linkTypes ?? []) kinds[t.kind] = (kinds[t.kind] ?? 0) + 1;
  return { linkTypes: site?.linkTypes ? kinds : null, sprintField: !!site?.fields?.sprint, teamField: !!site?.fields?.team };
}
