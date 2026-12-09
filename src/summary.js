/** Pure: turns an analysis into the compact, display-ready view the UI and Rovo use. */

/** Compact, display-ready result (also what gets stored; keep it well under 240 KB). */
export function summarise(snapshot, result, notes, extra = {}) {
  const name = new Map(snapshot.people.map((p) => [p.id, p.name]));
  const team = new Map(snapshot.teams.map((t) => [t.id, t.name]));
  return {
    congruence: result.congruence,
    requirements: result.requirements.length,
    faultLines: result.faultLines.slice(0, 50).map((f) => ({
      from: f.from, to: f.to, state: f.state, risk: f.risk, due: f.due, crossTeam: f.crossTeam,
      fromTeam: team.get(f.fromTeam) ?? f.fromTeam, toTeam: team.get(f.toTeam) ?? f.toTeam,
      owners: [name.get(f.a) ?? 'Unassigned', name.get(f.b) ?? 'Unassigned'],
      bridge: f.broker ? name.get(f.broker.id) : null,
      steward: f.steward ? name.get(f.steward.id) : null,
      explanation: f.explanation,
    })),
    covered: result.requirements.filter((r) => r.coverage >= 1).slice(0, 50).map((r) => ({
      from: r.from, to: r.to, owners: [name.get(r.a), name.get(r.b)],
    })),
    teamMatrix: result.teamMatrix.map((c) => ({
      teams: c.teams, names: c.teams.map((t) => team.get(t) ?? t),
      required: +c.required.toFixed(2), actual: +c.actual.toFixed(2),
      coverage: c.coverage, links: c.links, gap: c.gap,
    })),
    notes: [...new Set(notes)].slice(0, 6),
    computedAt: new Date().toISOString(),
    ...extra,
  };
}
