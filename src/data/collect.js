/**
 * Build a Faultline snapshot (people, teams, work items, links, interactions).
 *
 * Two maps, two scopes:
 *  - the WORK map is the dependencies in scope (one work item, or one space);
 *  - the TALK map is everything the owners of those dependencies touched in the last 90 days
 *    (their "ego network"), because people talk on many other tickets, not just this one.
 *
 * Bounded by a budget and a deadline so it never blows the Forge invocation limit; when the
 * budget runs out it returns what it has with a note, never silently.
 */
import { searchIssues, getComments, toWorkItem, linksOf, interactionsFromComments, egoJql, FIELDS } from './jira.js';
import { readSite, ANY_LINK } from './site.js';
import { withTimeout } from './timeout.js';

export const TEAMS_SKIPPED = "Atlassian Teams aren't available to Faultline on this site, so each space stands in for a team."; // same text as twg.js TEAMS_NOTE
const TWG_MS = 5000; // one graph lookup, however many pages and retries it needs
const EGO_PARALLEL = 4; // owner searches in flight at once (comment threads go 8 at a time)
export const TEAM_FIELD_NOTE = 'Teams come from the Team field where it is set, and from the space elsewhere.';
/** The Team field on some work items, and an Atlassian Team linked to a space (Teamwork Graph) on others. */
export const TEAM_FIELD_AND_LINKED_NOTE = 'Teams come from the Team field where it is set, and otherwise from the Atlassian Team linked to the space, or the space itself.';
/** The graph answered, but no Atlassian Team is linked to the spaces in view (16 Dec: DESIGN, ENGS). */
export const NO_LINKED_TEAMS = 'No Atlassian Team is linked to these spaces, so each space stands in for a team.';
export const SOME_LINKED_TEAMS = 'Teams come from the Atlassian Teams linked to a space, and from the space elsewhere.';
/** Which spaces took their team from the Teamwork Graph, by name: the graph's part is never invisible. */
export function graphTeamsNote(pairs) {
  const named = pairs.slice(0, 3).map(([space, team]) => `${space} is linked to the Atlassian Team ${team}`);
  const more = pairs.length > 3 ? `, and ${pairs.length - 3} more` : '';
  return `From the Teamwork Graph: ${named.join('; ')}${more}.`;
}

export const BUDGETS = {
  panel: { seed: 20, people: 12, egoPerPerson: 12, threads: 90, ms: 18000 },
  page: { seed: 60, people: 25, egoPerPerson: 10, threads: 150, ms: 20000 },
  // Rovo actions and MCP tools: answer well inside the time Rovo Chat waits.
  action: { seed: 40, people: 15, egoPerPerson: 8, threads: 100, ms: 12000 },
  background: { seed: 300, people: 80, egoPerPerson: 25, threads: 1200, ms: 600000 },
};

/**
 * @param {object} p
 * @param {{get, post}} p.client   Jira client (forgeClient or fetchClient)
 * @param {string|function} p.jql  seed work items (the work map), or (site) => JQL, so a query can ask
 *                                 for the site's own dependency link types (site.linkClause)
 * @param {object=} p.twg          optional Teamwork Graph enricher (user context only)
 * @param {object=} p.budget       one of BUDGETS
 * @param {object=} p.site         readSite() result, when the caller already has it
 */
export async function collect({ client, jql, twg = null, budget = BUDGETS.panel, now = Date.now, site = null }) {
  const started = now();
  const timeLeft = () => budget.ms - (now() - started);
  const notes = [];
  const stats = { seed: 0, linked: 0, egoIssues: 0, threads: 0, people: 0 };

  // 0. The site's link types and Sprint/Team fields (fail-soft: plain behaviour without them).
  site ??= await readSite(client);
  const fields = [...FIELDS, site.fields?.sprint, site.fields?.team].filter(Boolean);

  // 1. Work map: seed items and their dependencies (one hop, across spaces).
  const seed = await seedSearch(client, jql, site, budget.seed, fields);
  stats.seed = seed.length;
  const issues = new Map(seed.map((i) => [i.key, i]));
  const links = [];
  for (const i of seed) links.push(...linksOf(i));
  const missing = [...new Set(links.flatMap((l) => [l.from, l.to]))].filter((k) => !issues.has(k));
  for (let i = 0; i < missing.length; i += 90) {
    for (const it of await searchIssues(client, `key in (${missing.slice(i, i + 90).join(',')})`, 100, fields)) issues.set(it.key, it);
  }
  stats.linked = issues.size - seed.length;
  const uniqueLinks = [...new Map(links.map((l) => [`${l.from}>${l.to}`, l])).values()]
    .filter((l) => issues.has(l.from) && issues.has(l.to));

  // 2. Teams: the space each work item lives in, upgraded to Atlassian teams when the graph knows.
  const teams = new Map();
  const teamOfProject = new Map();
  const skipTeams = (e) => {
    if (e) console.warn(`FAULTLINE_TWG ${JSON.stringify({ step: 'teams', timeout: !!e.timeout })}`);
    if (!notes.includes(TEAMS_SKIPPED)) notes.push(TEAMS_SKIPPED);
    return null;
  };
  for (const i of issues.values()) {
    const proj = i.fields.project;
    if (!proj || teamOfProject.has(proj.key)) continue;
    let team = null;
    if (twg && timeLeft() > 6000) team = await withTimeout(twg.teamForSpace(proj), budget.twgMs ?? TWG_MS, 'Teams lookup').catch(skipTeams);
    else if (twg) skipTeams();
    // Where each team came from: 'graph' (linked to the space), 'field' (Team field) or 'space'.
    team = team ? { ...team, source: 'graph' } : { id: proj.key, name: proj.name ?? proj.key, source: 'space' };
    teamOfProject.set(proj.key, team.id);
    teams.set(team.id, team);
  }
  const seedKeys = new Set(seed.map((i) => i.key));
  const workItems = [...issues.values()].map((i) => ({
    ...toWorkItem(i, (pk) => teamOfProject.get(pk) ?? pk, site),
    inScope: seedKeys.has(i.key), // matched the query (a sprint, an epic); the rest are the other sides
  }));
  // Teams from the Jira Team field: one space can hold several teams.
  for (const w of workItems) if (w.teamSet && !teams.has(w.team)) teams.set(w.team, { id: w.team, name: w.teamName, source: 'field' });
  // A team linked to the space (from the graph) shows as a team other than the space key.
  if (workItems.some((w) => w.teamSet)) notes.push(workItems.some((w) => !w.teamSet && w.team !== w.project) ? TEAM_FIELD_AND_LINKED_NOTE : TEAM_FIELD_NOTE);
  // Where teams came from, when neither the Team field nor a refusal already says so: answers never
  // leave a reader guessing why two spaces count as two teams.
  else if (twg && !notes.includes(TEAMS_SKIPPED) && workItems.some((w) => w.team === w.project)) {
    notes.push(workItems.some((w) => w.team !== w.project) ? SOME_LINKED_TEAMS : NO_LINKED_TEAMS);
  }
  const fromGraph = [...teamOfProject].filter(([pk, id]) => teams.get(id)?.source === 'graph' && workItems.some((w) => w.project === pk && !w.teamSet));
  if (fromGraph.length) notes.push(graphTeamsNote(fromGraph.map(([pk, id]) => [pk, teams.get(id).name])));

  // 3. People: the owners of every work item in the work map.
  const people = new Map();
  const addPerson = (id, name, type, team) => {
    if (!id) return;
    if (!people.has(id)) people.set(id, { id, name: name ?? 'Unknown', kind: type === 'app' ? 'agent' : 'human', teams: team ? [team] : [] });
    else if (team && !people.get(id).teams.includes(team)) people.get(id).teams.push(team);
  };
  for (const w of workItems) addPerson(w.assignee, w.assigneeName, w.assigneeType, w.team);
  const owners = [...new Set(uniqueLinks.flatMap((l) => [byKey(workItems, l.from)?.assignee, byKey(workItems, l.to)?.assignee]).filter(Boolean))]
    .filter((id) => people.get(id)?.kind === 'human');

  // 4. Talk map: every thread the owners touched recently, not just the ones in scope.
  const threads = new Map(); // key -> assignee
  for (const w of workItems) threads.set(w.key, w.assignee);
  // Four owners at a time: each search is one Jira round trip, and far from the site those add up.
  // Results are merged in owner order, so the talk map doesn't depend on which answer came first.
  let ownersScanned = 0;
  const scan = owners.slice(0, budget.people);
  for (let i = 0; i < scan.length; i += EGO_PARALLEL) {
    if (timeLeft() < 4000) { notes.push(`Time budget reached: talk map covers ${ownersScanned} of ${owners.length} owners.`); break; }
    const batch = scan.slice(i, i + EGO_PARALLEL);
    const found = await Promise.all(batch.map((id) => searchIssues(client, egoJql(id), budget.egoPerPerson)
      .catch((e) => { notes.push(`Couldn't read one owner's recent work (${e.message}).`); return []; })));
    for (const ego of found) for (const it of ego) if (!threads.has(it.key)) { threads.set(it.key, it.fields.assignee?.accountId ?? null); stats.egoIssues++; }
    ownersScanned += batch.length;
  }
  if (owners.length > budget.people) notes.push(`Talk map covers the first ${budget.people} of ${owners.length} owners.`);

  const interactions = [];
  const keys = [...threads.keys()].slice(0, budget.threads);
  if (threads.size > budget.threads) notes.push(`Read ${budget.threads} of ${threads.size} comment threads.`);
  for (let i = 0; i < keys.length; i += 8) {
    if (timeLeft() < 2500) { notes.push(`Time budget reached after ${i} of ${keys.length} threads.`); break; }
    const batch = keys.slice(i, i + 8);
    const results = await Promise.all(batch.map((k) => getComments(client, k).catch(() => [])));
    batch.forEach((k, j) => {
      const comments = results[j];
      if (!comments.length) return;
      stats.threads++;
      interactions.push(...interactionsFromComments(comments, threads.get(k)));
      for (const c of comments) addPerson(c.author?.accountId, c.author?.displayName, c.author?.accountType, null);
    });
  }

  // 5. Teamwork Graph: the Atlassian Teams each owner belongs to (user context only).
  if (twg) {
    for (const id of owners.slice(0, budget.people)) {
      if (timeLeft() < 3000) { notes.push('Time budget reached before every owner\'s Atlassian Teams were read.'); break; }
      const extra = await withTimeout(twg.forPerson(id), Math.min(budget.twgMs ?? TWG_MS, timeLeft() - 2000), 'Teams lookup').catch(skipTeams);
      if (!extra) continue;
      for (const t of extra.teams ?? []) {
        if (!teams.has(t.id)) teams.set(t.id, { ...t, source: 'graph' });
        const p = people.get(id);
        if (p && !p.teams.includes(t.id)) p.teams.push(t.id);
      }
      interactions.push(...(extra.interactions ?? []));
    }
  }
  for (const p of people.values()) if (!p.teams.length) p.teams.push('unknown');

  stats.people = people.size;
  return {
    snapshot: { teams: [...teams.values()], people: [...people.values()], workItems, links: uniqueLinks, interactions },
    notes,
    stats,
  };
}

/**
 * The seed search. A query built from the site's link types (issueLinkType in (…)) that Jira
 * refuses falls back once to "any link", so an odd link type name can never break the page.
 */
async function seedSearch(client, jql, site, max, fields) {
  if (typeof jql !== 'function') return searchIssues(client, jql, max, fields);
  try {
    return await searchIssues(client, jql(site), max, fields);
  } catch (e) {
    if (e?.status !== 400 || site.linkClause === ANY_LINK) throw e;
    console.warn(`FAULTLINE_SITE ${JSON.stringify({ step: 'link-clause', status: 400 })}`);
    return searchIssues(client, jql({ ...site, linkClause: ANY_LINK }), max, fields);
  }
}

function byKey(items, key) {
  return items.find((w) => w.key === key);
}
