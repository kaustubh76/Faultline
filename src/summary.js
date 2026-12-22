/** Pure: turns an analysis into the compact, display-ready view the UI and Rovo use. */
import { isCovered } from './engine/faultline.js';

const JIRA_CHANNELS = ['comment', 'mention'];
const round = (x, d = 2) => +Number(x ?? 0).toFixed(d);
/** A work item title, one line, at most 80 characters. */
export const clip = (t, n = 80) => {
  const s = String(t ?? '').replace(/\s+/g, ' ').trim();
  return s ? (s.length > n ? `${s.slice(0, n - 1)}…` : s) : null;
};

/** Compact, display-ready result (also what gets stored; keep it well under 240 KB). */
export function summarise(snapshot, result, notes, extra = {}) {
  const name = new Map(snapshot.people.map((p) => [p.id, p.name]));
  const team = new Map(snapshot.teams.map((t) => [t.id, t.name]));
  const fromGraph = new Set(snapshot.teams.filter((t) => t.source === 'graph').map((t) => t.id));
  // Work item titles, so people and agents read "MOBL-4 User Interface Revisions", not a bare key.
  const title = new Map((snapshot.workItems ?? []).map((w) => [w.key, clip(w.summary)]));
  const common = (r) => ({
    from: r.from, to: r.to, due: r.due, crossTeam: r.crossTeam,
    fromTitle: title.get(r.from) ?? null, toTitle: title.get(r.to) ?? null,
    fromTeam: team.get(r.fromTeam) ?? r.fromTeam, toTeam: team.get(r.toTeam) ?? r.toTeam,
    fromTeamId: r.fromTeam, toTeamId: r.toTeam,
    linkType: r.link?.type ?? 'blocks',
    // Where the deadline comes from: a due date, a sprint's end or a release (see deadlineOf).
    dueKind: r.dueKind ?? (r.due ? 'due' : null), dueLabel: r.dueLabel ?? null, dueKey: r.dueKey ?? null,
    started: !!r.started,
  });
  return {
    congruence: result.congruence,
    requirements: result.requirements.length,
    faultLines: result.faultLines.slice(0, 50).map((f) => ({
      ...common(f),
      state: f.state, risk: f.risk,
      owners: [name.get(f.a) ?? 'Unassigned', name.get(f.b) ?? 'Unassigned'],
      bridge: f.broker ? name.get(f.broker.id) : null,
      steward: f.steward ? name.get(f.steward.id) : null,
      explanation: f.explanation,
      // Why this risk, for the detail view. Counts are the ones the explanation already states.
      coverage: round(f.coverage),
      factors: f.factors ? Object.fromEntries(Object.entries(f.factors).map(([k, v]) => [k, round(v)])) : null,
      counts: Object.fromEntries(JIRA_CHANNELS.map((c) => [c, f.counts?.[c] ?? 0])),
    })),
    covered: result.requirements.filter(isCovered).slice(0, 50).map((r) => ({
      ...common(r),
      owners: [name.get(r.a) ?? 'Unassigned', name.get(r.b) ?? 'Unassigned'],
    })),
    teamMatrix: result.teamMatrix.map((c) => ({
      teams: c.teams, names: c.teams.map((t) => team.get(t) ?? t),
      // Only when the graph supplied one of the two teams, so stored views stay small.
      ...(c.teams.some((t) => fromGraph.has(t)) ? { graph: c.teams.map((t) => fromGraph.has(t)) } : {}),
      required: round(c.required), actual: round(c.actual),
      coverage: c.coverage, links: c.links, forward: c.forward ?? 0, gap: c.gap,
    })),
    notes: [...new Set(notes)].slice(0, 6),
    computedAt: new Date().toISOString(),
    ...extra,
  };
}
