/**
 * Faultline scoring engine.
 *
 * Implements socio-technical congruence (Cataldo, Herbsleb et al.) on Jira data, with
 * Atlassian Teams from the Teamwork Graph to tell teams apart:
 *
 *   coordination requirements  CR = TA x TD x TA^T
 *     (who NEEDS to talk, derived from work-item dependencies and assignees)
 *   actual coordination        CA
 *     (who DOES talk: shared Jira comment threads and @mentions)
 *   congruence                 = weighted share of requirements that CA covers
 *
 * Pure functions, no I/O. Runs unchanged in Forge functions and in the browser.
 */

/** Jira signals only (a decision, 9 Dec): shared comment threads and @mentions. */
export const CHANNEL_WEIGHTS = {
  comment: 2,      // commented in the same Jira thread
  mention: 2,      // @mentioned each other
};

export const LINK_WEIGHTS = { blocks: 1.0, depends: 0.9, relates: 0.4 };

/** One definition everywhere (page, panel, Broker, MCP): a fault line is "open" from risk 30. */
export const OPEN_RISK = 30;
export const HIGH_RISK = 70;

export const DEFAULTS = {
  now: null,            // ISO string; defaults to Date.now()
  windowDays: 90,       // ignore interactions older than this
  halfLifeDays: 30,     // recency decay for tie strength
  directThreshold: 2.0, // tie strength that counts as "they talk"
};

const DAY = 86400000;

/** Canonical key for an unordered pair. */
export const pairKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/**
 * A dependency is covered when its owners talk enough that it carries no risk. Coverage reaches 1
 * at the talking threshold, but every interaction decays from the moment it happens, so a reply
 * posted seconds ago sits just under it (1.99999 of 2.0). Its risk rounds to 0: that is covered
 * too, so a fresh reply never reads as "not enough to count as talking".
 */
export const isCovered = (r) => r.coverage >= 1 || r.risk === 0;

/**
 * Tie strength between people from timestamped interactions,
 * recency-weighted with an exponential half-life.
 * Returns Map<pairKey, {strength, counts:{channel:n}}>.
 */
export function buildTies(interactions, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const now = o.now ? Date.parse(o.now) : Date.now();
  const ties = new Map();
  for (const it of interactions) {
    if (!it.a || !it.b || it.a === it.b) continue;
    const age = (now - Date.parse(it.at)) / DAY;
    if (!(age >= 0) || age > o.windowDays) continue;
    // it.w scales an interaction, e.g. a busy thread counts less per pair (see jira.js).
    const w = (CHANNEL_WEIGHTS[it.channel] ?? 1) * (it.w ?? 1) * Math.pow(0.5, age / o.halfLifeDays);
    const k = pairKey(it.a, it.b);
    const t = ties.get(k) ?? { strength: 0, counts: {} };
    t.strength += w;
    t.counts[it.channel] = (t.counts[it.channel] ?? 0) + 1;
    ties.set(k, t);
  }
  return ties;
}

const tieOf = (ties, a, b) => (a && b ? ties.get(pairKey(a, b))?.strength ?? 0 : 0);

/** Urgency multiplier from a due date: 1.0 far away, up to 2.0 when due now or overdue. */
export function urgency(dueDate, nowMs) {
  const due = dueDate ? Date.parse(dueDate) : NaN;
  if (Number.isNaN(due)) return 1; // no date, or one that doesn't parse: no urgency, never NaN
  const days = (due - nowMs) / DAY;
  if (days <= 0) return 2;
  if (days >= 60) return 1;
  return 1 + (60 - days) / 60;
}

/**
 * Priority weight by name: Jira's current scheme, the classic one (Blocker … Trivial) that many
 * sites still use, and Critical / Informational as seen on the demo site (15 Dec). Anything else
 * counts as Medium.
 */
export const PRIORITY = {
  Highest: 1.5, Blocker: 1.5, Critical: 1.5,
  High: 1.25, Major: 1.25,
  Medium: 1,
  Low: 0.8, Minor: 0.8,
  Lowest: 0.6, Trivial: 0.6, Informational: 0.6,
};

/**
 * Best broker between a and b: the person c maximising min(tie(a,c), tie(c,b))
 * (the strongest two-hop path). Agents cannot broker.
 */
export function findBroker(people, ties, a, b, exclude = []) {
  let best = null;
  for (const p of people) {
    if (p.id === a || p.id === b || p.kind === 'agent' || exclude.includes(p.id)) continue;
    const left = tieOf(ties, a, p.id);
    const right = tieOf(ties, p.id, b);
    const score = Math.min(left, right);
    if (score > 0 && (!best || score > best.score)) best = { id: p.id, score, left, right };
  }
  return best;
}

/**
 * Team-level broker for when an assignee is missing or an agent:
 * the human with the strongest ties into BOTH teams.
 */
function findTeamBroker(people, ties, teamA, teamB, exclude = []) {
  const members = (t) => people.filter((p) => p.kind !== 'agent' && p.teams.includes(t));
  const intoTeam = (pid, t) => members(t).reduce((s, m) => s + (m.id === pid ? 0 : tieOf(ties, pid, m.id)), 0);
  let best = null;
  for (const p of people) {
    if (p.kind === 'agent' || exclude.includes(p.id)) continue;
    const l = p.teams.includes(teamA) ? 99 : intoTeam(p.id, teamA);
    const r = p.teams.includes(teamB) ? 99 : intoTeam(p.id, teamB);
    const score = Math.min(l, r);
    if (score > 0 && (!best || score > best.score)) best = { id: p.id, score: Math.min(score, 99) };
  }
  return best;
}

/**
 * Accountable human for agent-owned work: the agent's human teammate with the
 * strongest tie to the person on the other side of the dependency. Null when no teammate
 * has any tie to them: naming an arbitrary teammate would be a guess, not a finding.
 */
export function findSteward(people, ties, team, otherHuman) {
  let best = null;
  for (const p of people) {
    if (p.kind === 'agent' || !p.teams.includes(team)) continue;
    const score = otherHuman ? tieOf(ties, p.id, otherHuman) : 0;
    if (score > 0 && (!best || score > best.score)) best = { id: p.id, score };
  }
  return best;
}

/**
 * Analyse an org snapshot.
 * @param {{people, teams, workItems, links, interactions}} snap
 * @returns {{congruence, requirements, faultLines, teamMatrix, ties}}
 */
export function analyse(snap, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const nowMs = o.now ? Date.parse(o.now) : Date.now();
  const people = snap.people;
  const personById = new Map(people.map((p) => [p.id, p]));
  const itemByKey = new Map(snap.workItems.map((w) => [w.key, w]));
  const ties = buildTies(snap.interactions, o);

  const requirements = [];
  for (const link of snap.links) {
    const from = itemByKey.get(link.from);
    const to = itemByKey.get(link.to);
    if (!from || !to) continue;
    // Either side finished: the blocker is resolved, or the blocked work no longer waits.
    if (from.status === 'Done' || to.status === 'Done') continue;

    const a = from.assignee ?? null;
    const b = to.assignee ?? null;
    const pa = a ? personById.get(a) : null;
    const pb = b ? personById.get(b) : null;
    const crossTeam = isCrossTeam(from, to);
    // The deadline that matters is the earlier one, and where it comes from (due date, sprint, release).
    const first = [from, to].filter((w) => w.dueDate).sort((x, y) => (x.dueDate < y.dueDate ? -1 : x.dueDate > y.dueDate ? 1 : 0))[0] ?? null;
    const due = first?.dueDate ?? null;
    // The parts of the weight, kept so the UI can show why a dependency is risky.
    const factors = {
      link: LINK_WEIGHTS[link.type] ?? 0.5,
      urgency: urgency(due, nowMs),
      priority: Math.max(PRIORITY[from.priority] ?? 1, PRIORITY[to.priority] ?? 1),
      cross: crossTeam ? 1 : 0.5,
    };
    const weight = factors.link * factors.urgency * factors.priority * factors.cross;

    const agentOwned = pa?.kind === 'agent' || pb?.kind === 'agent';
    const unowned = !pa || !pb;
    const direct = agentOwned || unowned || a === b ? 0 : tieOf(ties, a, b);
    let coverage;
    let state;
    let broker = null;
    if (a && a === b) {
      coverage = 1; state = 'same-person';
    } else if (agentOwned) {
      coverage = 0; state = 'agent-owned';
    } else if (unowned) {
      coverage = 0; state = 'unowned';
    } else if (direct >= o.directThreshold) {
      coverage = 1; state = 'direct';
    } else {
      // Below the threshold, coverage grows smoothly with the direct tie (no jump at the
      // threshold); a strong colleague in common guarantees at least half.
      broker = findBroker(people, ties, a, b);
      const viaBroker = !!broker && broker.score >= o.directThreshold;
      coverage = Math.max(direct / o.directThreshold, viaBroker ? 0.5 : 0);
      state = viaBroker ? 'via-broker' : 'gap';
    }
    let steward = null;
    if (state === 'agent-owned') {
      // Who is the accountable human on the agent's side? The teammate of the
      // agent with the strongest tie to the human on the other side.
      const agentSide = pa?.kind === 'agent' ? from : to;
      const otherHuman = pa?.kind === 'agent' ? (pb?.kind === 'human' ? b : null) : (pa?.kind === 'human' ? a : null);
      steward = findSteward(people, ties, agentSide.team, otherHuman);
    } else if (!broker && state !== 'direct' && state !== 'same-person') {
      const human = (x) => (x && x.kind !== 'agent' ? x.id : null);
      const ha = human(pa);
      const hb = human(pb);
      broker = ha && hb ? findBroker(people, ties, ha, hb) : null;
      if (!broker) broker = findTeamBroker(people, ties, from.team, to.team, [a, b]);
    }

    const counts = a && b ? ties.get(pairKey(a, b))?.counts ?? {} : {};
    requirements.push({
      link, from: from.key, to: to.key, fromTeam: from.team, toTeam: to.team,
      a, b, crossTeam, due, weight, factors, direct, coverage, state, broker, steward, counts,
      dueKind: first ? first.dueKind ?? 'due' : null, dueLabel: first?.dueLabel ?? null, dueKey: first?.key ?? null,
      // The blocked work has begun while its blocker is still open: talk now, not at the handover.
      started: isStarted(to),
      risk: Math.round(100 * Math.min(1, (weight * (1 - coverage)) / 2.5)),
    });
  }

  const total = requirements.reduce((s, r) => s + r.weight, 0);
  const met = requirements.reduce((s, r) => s + r.weight * r.coverage, 0);
  const congruence = total ? met / total : 1;

  const faultLines = requirements
    .filter((r) => !isCovered(r))
    .sort((x, y) => y.risk - x.risk || y.weight - x.weight)
    .map((r) => ({ ...r, explanation: explain(r, personById, snap.teams) }));

  return { congruence, requirements, faultLines, teamMatrix: teamMatrix(snap, ties, requirements), ties };
}

/** Work has begun on an item: In Progress (or any status in that category) and not done. */
const isStarted = (w) => w.status !== 'Done' && (w.started ?? w.status === 'In Progress');

/**
 * Different teams own the two sides. Items in different spaces belong to different teams unless the
 * Team field says otherwise; inside one space, only two different Team field values make it
 * cross-team (a space where only some items have a Team set must not invent cross-team links).
 */
function isCrossTeam(from, to) {
  if (from.project && from.project === to.project && !(from.teamSet && to.teamSet)) return false;
  return from.team !== to.team;
}

/** Required coordination vs actual tie strength for every team pair. */
export function teamMatrix(snap, ties, requirements) {
  const out = new Map();
  const ensure = (x, y) => {
    const k = pairKey(x, y);
    if (!out.has(k)) out.set(k, { teams: [x, y].sort(), required: 0, actual: 0, links: 0, forward: 0 });
    return out.get(k);
  };
  for (const r of requirements) {
    if (!r.crossTeam) continue;
    const cell = ensure(r.fromTeam, r.toTeam);
    cell.required += r.weight;
    cell.met = (cell.met ?? 0) + r.weight * r.coverage;
    cell.links += 1;
    if (r.fromTeam === cell.teams[0]) cell.forward += 1; // direction, for the map's arrows
  }
  const teamsOf = new Map(snap.people.map((p) => [p.id, p.teams]));
  for (const [k, t] of ties) {
    const [a, b] = k.split('|');
    for (const ta of teamsOf.get(a) ?? []) {
      for (const tb of teamsOf.get(b) ?? []) {
        if (ta === tb) continue;
        ensure(ta, tb).actual += t.strength;
      }
    }
  }
  return [...out.values()].map((c) => {
    const coverage = c.required > 0 ? (c.met ?? 0) / c.required : null;
    return {
      ...c,
      coverage,
      // fault = work needs this pair to coordinate and it mostly isn't happening;
      // chatter = they talk but no dependency needs it (fine, but not a safety net).
      gap: coverage === null ? 'chatter' : coverage < 0.75 ? 'fault' : 'healthy',
    };
  });
}

const plural = (n = 0, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function name(personById, id) {
  return personById.get(id)?.name ?? 'Unassigned';
}

/** Jira evidence between two people, for example "2 shared comment threads and 1 mention". */
export function evidenceText(counts = {}) {
  const parts = [
    counts.comment ? plural(counts.comment, 'shared comment thread') : null,
    counts.mention ? plural(counts.mention, 'mention') : null,
  ].filter(Boolean);
  return parts.join(' and ');
}

/**
 * Where a dependency's deadline comes from, in words: "Sprint 12 ends 2026-12-18 (APP-1)",
 * "Release 2.4 on 2026-12-20 (APP-2)" or "Due 2026-12-18 (APP-1)". Plain text: escape it for HTML.
 * Takes anything with due, dueKind, dueLabel and dueKey (a requirement or a summarised fault line).
 */
export function deadlineText(r, { short = false } = {}) {
  if (!r?.due) return null;
  if (short) { // for meta lines: "first due …", "Sprint 12 ends …", "release 2.4 on …"
    if (r.dueKind === 'sprint') return `${r.dueLabel ?? 'sprint'} ends ${r.due}`;
    if (r.dueKind === 'release') return `release ${r.dueLabel ? `${r.dueLabel} ` : ''}on ${r.due}`;
    return `first due ${r.due}`;
  }
  const on = r.dueKey ? ` (${r.dueKey})` : '';
  if (r.dueKind === 'sprint') return `${r.dueLabel ?? 'Sprint'} ends ${r.due}${on}`;
  if (r.dueKind === 'release') return `Release ${r.dueLabel ? `${r.dueLabel} ` : ''}on ${r.due}${on}`;
  return `Due ${r.due}${on}`;
}

function explain(r, personById, teams) {
  const team = (t) => teams.find((x) => x.id === t)?.name ?? t;
  const parts = [];
  const days = DEFAULTS.windowDays;
  const pair = `${name(personById, r.a)} and ${name(personById, r.b)}`;
  const ev = evidenceText(r.counts);
  if (r.state === 'agent-owned') {
    parts.push(`An agent owns one side of this dependency, so no one is having the hallway conversation.`);
  } else if (r.state === 'unowned') {
    parts.push(`One side of this dependency has no assignee.`);
  } else if (r.state === 'via-broker') {
    parts.push(ev
      ? `${pair} have ${ev} in ${days} days, so they are connected mainly through a colleague.`
      : `${pair} have no direct contact in ${days} days; they are connected only through a colleague.`);
  } else {
    parts.push(ev
      ? `${pair} have only ${ev} in ${days} days, not enough to count as talking.`
      : `${pair} have no shared comment threads or mentions in ${days} days.`);
  }
  if (r.started) parts.push(`Work on ${r.to} has started while ${r.from} is still open.`);
  if (r.crossTeam) {
    // Credit the Teamwork Graph where a team came from it (a team linked to the space).
    const graph = [r.fromTeam, r.toTeam].filter((t) => teams.find((x) => x.id === t)?.source === 'graph');
    const from = graph.length === 2 ? ' (both from the Teamwork Graph)' : graph.length ? ` (${team(graph[0])} from the Teamwork Graph)` : '';
    parts.push(`Crosses ${team(r.fromTeam)} and ${team(r.toTeam)}${from}.`);
  }
  if (r.steward) parts.push(`Accountable human to loop in: ${name(personById, r.steward.id)}.`);
  else if (r.state === 'agent-owned') parts.push(`No accountable human is known yet: ask the agent's team who owns its work.`);
  if (r.broker) parts.push(`Best bridge: ${name(personById, r.broker.id)}.`);
  return parts.join(' ');
}

/**
 * WP8: congruence of TODAY's dependencies at the end of each of the last `weeks` weeks, counting
 * only conversations up to that day. Rebuilt from data already read: nothing is stored.
 * @returns [{ at: ISO date, congruence }] oldest first; the last point is today.
 */
export function congruenceTrend(snap, opts = {}, weeks = 5) {
  const o = { ...DEFAULTS, ...opts };
  const nowMs = o.now ? Date.parse(o.now) : Date.now();
  const out = [];
  for (let k = weeks - 1; k >= 0; k--) {
    const t = nowMs - k * 7 * DAY;
    const interactions = snap.interactions.filter((i) => Date.parse(i.at) <= t);
    const { congruence, requirements } = analyse({ ...snap, interactions }, { ...o, now: new Date(t).toISOString() });
    out.push({ at: new Date(t).toISOString().slice(0, 10), congruence: requirements.length ? congruence : null });
  }
  return out;
}

/** What-if: the congruence if a broker introduction turns a gap into a direct tie. */
export function simulateBridge(snap, req, opts = {}) {
  const now = opts.now ?? new Date().toISOString();
  const extra = [];
  if (req.a && req.b && req.state !== 'agent-owned') {
    extra.push({ a: req.a, b: req.b, channel: 'comment', at: now }, { a: req.a, b: req.b, channel: 'mention', at: now });
  }
  return analyse({ ...snap, interactions: [...snap.interactions, ...extra] }, { ...opts, now });
}

/** For coding agents via MCP: who must be consulted before changing these work items. */
export function whoToTalkTo(snap, keys, opts = {}) {
  const res = analyse(snap, opts);
  const people = new Map(snap.people.map((p) => [p.id, p]));
  const touched = res.requirements.filter((r) => keys.includes(r.from) || keys.includes(r.to));
  return touched.map((r) => {
    const other = keys.includes(r.from) ? r.to : r.from;
    const otherAssignee = keys.includes(r.from) ? r.b : r.a;
    return {
      workItem: other,
      relation: r.link.type,
      // Which side blocks which, worded as check-coordination words it: "MOBL-40 blocks MOBL-43".
      // Without it an agent saw only "blocks" and could tell the story backwards.
      dependency: `${r.from} ${r.link.type === 'relates' ? 'relates to' : 'blocks'} ${r.to}`,
      owner: people.get(otherAssignee)?.name ?? 'Unassigned',
      ownerIsAgent: people.get(otherAssignee)?.kind === 'agent',
      coordination: r.state,
      risk: r.risk,
      bridge: r.broker ? people.get(r.broker.id)?.name : null,
      // For agent-owned work: the human to talk to instead of the agent.
      accountable: r.steward ? people.get(r.steward.id)?.name ?? null : null,
      deadline: deadlineText(r),
      workStarted: !!r.started,
    };
  });
}
