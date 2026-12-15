/**
 * What each Rovo action / MCP tool answers, built from engine output. Pure (no Forge), shared by
 * the Jira path (src/actions/index.js), the sample dataset (src/actions/sample.js) and the
 * space page's coding-agent preview, so all three say the same thing.
 */
import { analyse, whoToTalkTo, deadlineText, OPEN_RISK, HIGH_RISK } from '../engine/faultline.js';

const pct = (x) => `${Math.round(x * 100 + 1e-9)}%`; // 0.575 * 100 is 57.4999… in floating point
const verb = (type) => (type === 'relates' ? 'relates to' : 'blocks');
export const SAMPLE_NOTE = 'Sample data: Northwind Pay, a fictional org that ships with Faultline. Not your Jira.';

export const MINE_SCOPE = 'Your open work items and what they depend on, in every space you can see.';

/** find-fault-lines, from a summarise() view. Lists open fault lines only (risk 30+). */
export function faultLinesAnswer(view, { space = null, sample = false, mine = false } = {}) {
  const late = (f) => f.blockerOverdue === true || f.beforeSprintEnds === false || f.beforeEpicEnds === false;
  let open = view.faultLines.filter((f) => f.risk >= OPEN_RISK);
  // A sprint or epic view puts first what could derail it: work waited on that is overdue, or lands
  // after the end.
  if (view.window) open = [...open.filter(late), ...open.filter((f) => !late(f))];
  return {
    ...(sample ? { dataset: 'sample', note: SAMPLE_NOTE } : {}),
    space: mine ? null : space,
    ...(mine ? { scope: MINE_SCOPE } : {}),
    ...(view.window ? { window: windowAnswer(view.window, { space, mine, lateBlockers: open.filter(late).length }) } : {}),
    congruence: pct(view.congruence),
    ...(view.trend ? { trend: view.trend.filter((p) => p.congruence != null).map((p) => ({ week: p.at, congruence: pct(p.congruence) })) } : {}),
    dependencies: view.requirements,
    openFaultLines: open.length,
    computedAt: view.computedAt,
    faultLines: open.slice(0, 8).map((f) => ({
      dependency: `${f.from} ${verb(f.linkType)} ${f.to}`,
      risk: f.risk,
      state: f.state,
      due: f.due,
      deadline: deadlineText(f), // "Sprint 12 ends 2026-12-18 (APP-1)": due date, sprint or release
      ...(f.started ? { workStarted: true } : {}),
      // Sprint and epic views: when the work it waits on is planned to land, and whether that's in time.
      ...('blockerDue' in f ? { blockerDeadline: f.blockerDue ? deadlineText(f.blockerDue) : null } : {}),
      ...(f.blockerOverdue ? { blockerOverdue: true } : {}),
      ...('beforeSprintEnds' in f ? { beforeSprintEnds: f.beforeSprintEnds } : {}),
      ...('beforeEpicEnds' in f ? { beforeEpicEnds: f.beforeEpicEnds } : {}),
      explanation: f.explanation,
      bridge: f.bridge,
      ...(f.state === 'agent-owned' ? { accountableHuman: f.steward ?? 'not known yet' } : {}),
    })),
    openBridges: view.bridges ?? [],
    notes: view.notes ?? [],
  };
}

const SPRINT_SCOPE = { current: ' in the current sprint', next: ' in the next sprint', backlog: ' not in an active or future sprint (the backlog)' };

/** What a sprint, backlog or epic view covers, and when it ends (from window.js). */
export function windowAnswer(w, { space = null, mine = false, lateBlockers = 0 } = {}) {
  const epic = w.epic ? `epic ${w.epic.key}${w.epic.summary ? ` (${w.epic.summary})` : ''}` : null;
  const who = mine ? `Your work items${epic ? ` under ${epic}` : ''}`
    : epic ? `${epic[0].toUpperCase()}${epic.slice(1)} and its work items${space ? ` in ${space}` : ''}`
      : `Work items${space ? ` in ${space}` : ''}`;
  return {
    about: `${who}${SPRINT_SCOPE[w.sprint] ?? ''}.`,
    ...(w.sprint ? { sprint: w.sprint } : {}),
    ...(w.sprints ? { sprints: w.sprints } : {}), // [{ name, ends, daysLeft, workItems }]
    ...(w.epic ? { epic: w.epic } : {}), // { key, summary, ends, endsBy, daysLeft }
    workItems: w.workItems,
    lateBlockers,
  };
}

/** check-coordination: every dependency of one work item, how its owners coordinate, and the risk. */
export function coordinationAnswer(snapshot, key, opts = {}) {
  const r = analyse(snapshot, opts);
  const name = (id) => snapshot.people.find((p) => p.id === id)?.name ?? 'Unassigned';
  const dependencies = r.requirements
    .filter((q) => q.from === key || q.to === key)
    .sort((x, y) => y.risk - x.risk)
    .map((q) => {
      const fault = r.faultLines.find((f) => f.from === q.from && f.to === q.to);
      return {
        dependency: `${q.from} ${verb(q.link.type)} ${q.to}`,
        otherSide: q.from === key ? q.to : q.from,
        owners: [name(q.a), name(q.b)],
        coordination: q.state,
        risk: q.risk,
        open: q.risk >= OPEN_RISK,
        deadline: deadlineText(q),
        ...(q.started ? { workStarted: true } : {}),
        explanation: fault && q.coverage < 1 ? fault.explanation : 'The two owners are in recent contact.',
        bridge: q.broker ? name(q.broker.id) : null,
        ...(q.state === 'agent-owned' ? { accountableHuman: q.steward ? name(q.steward.id) : 'not known yet' } : {}),
      };
    });
  const open = dependencies.filter((d) => d.open).length;
  return {
    workItem: key,
    summary: dependencies.length ? `${open} of ${dependencies.length} dependencies need attention.` : `${key} has no dependencies.`,
    dependencies,
  };
}

/** The one-line verdict a coding agent gives before changing code for a work item. */
export function agentVerdict(key, consult) {
  const who = (o) => (o.ownerIsAgent ? (o.accountable ? `${o.accountable}, accountable for the agent's ${o.workItem}` : `the team that owns the agent's ${o.workItem}`) : `${o.owner} (${o.workItem})`);
  const urgent = consult.filter((o) => o.risk >= HIGH_RISK);
  if (urgent.length) return `Before I change code for ${key}, I should check with ${urgent.map(who).join(' and ')}: there's little or no recent contact on that dependency.`;
  if (consult.some((o) => o.risk >= OPEN_RISK)) return `${key} has a dependency worth a quick check with ${consult.filter((o) => o.risk >= OPEN_RISK).map(who).join(' and ')}, but nothing blocking.`;
  return consult.length ? `The dependencies of ${key} are covered by recent conversation, so I can go ahead.` : `${key} has no dependencies, so I can go ahead.`;
}

/** who-to-talk-to: the people to consult before changing a work item, riskiest first. */
export function consultAnswer(snapshot, key, opts = {}) {
  const consult = whoToTalkTo(snapshot, [key], opts)
    .sort((a, b) => b.risk - a.risk)
    .map((o) => (o.ownerIsAgent && !o.accountable ? { ...o, accountable: 'not known yet' } : o));
  return { workItem: key, consult, verdict: agentVerdict(key, consult.map((o) => (o.accountable === 'not known yet' ? { ...o, accountable: null } : o))) };
}
