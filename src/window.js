/**
 * Sprint, backlog and epic views for find-fault-lines (inputs `sprint` and `epic`). Pure: no Forge.
 *  - viewFilter checks both inputs, so nothing unchecked ever reaches JQL;
 *  - filterJql / filterId: the JQL clauses for a filter, and its part of a cache key;
 *  - applyWindow: what the view covers (its sprints and when they end, the epic and when it ends),
 *    and for each fault line whether the work it waits on is planned to land before that end.
 *    That is the question for a sprint: a blocker planned after the sprint ends derails it.
 */
import { ISSUE_KEY } from './data/jira.js';

const SPRINT_WORDS = [
  ['current', /^(current|this|active|open|now)( sprint)?$/],
  ['next', /^(next|future|upcoming|coming)( sprints?)?$/],
  ['backlog', /^(backlog|unplanned|no sprint|none)$/],
];

export const SPRINT_JQL = {
  current: 'sprint in openSprints()',
  next: 'sprint in futureSprints()',
  // Not in an active or future sprint: never planned, or left over from a closed one.
  backlog: '(sprint is EMPTY OR (sprint not in openSprints() AND sprint not in futureSprints()))',
};

/** The two inputs, checked. Throws "Give a …" (a plain 400 on the public site) on anything else. */
export function viewFilter(p = {}) {
  const rawSprint = String(p?.sprint ?? '').trim().toLowerCase();
  const rawEpic = String(p?.epic ?? '').trim().toUpperCase();
  let sprint = null;
  if (rawSprint) {
    sprint = SPRINT_WORDS.find(([, re]) => re.test(rawSprint))?.[0] ?? null;
    if (!sprint) throw new Error('Give a sprint of "current", "next" or "backlog".');
  }
  if (rawEpic && !ISSUE_KEY.test(rawEpic)) throw new Error('Give a work item key for the epic, for example MOBL-2.');
  return { sprint, epic: rawEpic || null };
}

export const hasFilter = (f) => !!(f?.sprint || f?.epic);

/** JQL clauses, ANDed after the space or "mine" clause. The epic's own links count too. */
export const filterJql = (f) => [f?.epic && `(key = ${f.epic} OR parent = ${f.epic})`, f?.sprint && SPRINT_JQL[f.sprint]].filter(Boolean);

/** A filter's part of a cache key (Forge KVS keys allow letters, digits, ':', '-', '_', '.', '#'). */
export const filterId = (f) => [f?.sprint && `sprint-${f.sprint}`, f?.epic && `epic-${f.epic}`].filter(Boolean).join(':');

const DAY = 86400000;
const daysFrom = (today, at) => (at ? Math.round((Date.parse(at) - Date.parse(today)) / DAY) : null);
const SPRINT_STATE = { current: 'active', next: 'future' };

/**
 * @param view     a summarise() view of the filtered query
 * @param snapshot the collect() snapshot it came from (work items carry inScope and sprint)
 * @param filter   viewFilter() result
 * @param epic     { summary, end: epicEnd() } when filtering by epic
 * @returns the view with `window` and, on each blocking fault line, blockerDue, blockerOverdue
 *          (still open after its own deadline) and beforeSprintEnds / beforeEpicEnds where there
 *          is an end to compare with (false for an overdue blocker or one with no date)
 */
export function applyWindow(view, snapshot, filter, { now = Date.now(), epic = null } = {}) {
  if (!hasFilter(filter)) return view;
  const today = new Date(now).toISOString().slice(0, 10);
  const items = new Map(snapshot.workItems.map((w) => [w.key, w]));
  const inScope = snapshot.workItems.filter((w) => w.inScope);
  const state = SPRINT_STATE[filter.sprint] ?? null;
  const window = { workItems: inScope.length, ...(filter.sprint ? { sprint: filter.sprint } : {}) };

  if (state) {
    const groups = new Map(); // one space can run parallel sprints, one per board
    for (const w of inScope) {
      if (w.sprint?.state !== state) continue;
      const k = `${w.sprint.name}|${w.sprint.ends}`;
      const g = groups.get(k) ?? { name: w.sprint.name, ends: w.sprint.ends, daysLeft: daysFrom(today, w.sprint.ends), workItems: 0 };
      g.workItems++;
      groups.set(k, g);
    }
    window.sprints = [...groups.values()]
      .sort((a, b) => b.workItems - a.workItems || String(a.ends ?? '9').localeCompare(String(b.ends ?? '9')))
      .slice(0, 5);
  }
  if (filter.epic) {
    const end = epic?.end ?? null;
    window.epic = { key: filter.epic, summary: epic?.summary ?? null, ends: end?.at ?? null, endsBy: end?.kind ?? null, daysLeft: daysFrom(today, end?.at) };
  }

  // The sprint this fault line is about: the waiting side's, when it is in the view, else the blocker's.
  const sprintEnd = (f) => [items.get(f.to), items.get(f.from)]
    .find((w) => w?.inScope && w.sprint?.state === state && w.sprint.ends)?.sprint.ends ?? null;

  const faultLines = view.faultLines.map((f) => {
    if (f.linkType === 'relates') return f; // no direction: nothing waits on anything
    const blocker = items.get(f.from);
    const blockerDue = blocker?.dueDate ? { due: blocker.dueDate, dueKind: blocker.dueKind, dueLabel: blocker.dueLabel, dueKey: blocker.key } : null;
    const out = { ...f, blockerDue };
    // Still open after its own deadline: no plan says when it lands, so it isn't in time for anything.
    const overdue = !!blockerDue && blockerDue.due < today;
    if (overdue) out.blockerOverdue = true;
    const inTime = (end) => !!blockerDue && !overdue && blockerDue.due <= end;
    const sprintEnds = state ? sprintEnd(f) : null;
    if (sprintEnds) out.beforeSprintEnds = inTime(sprintEnds);
    if (window.epic?.ends) out.beforeEpicEnds = inTime(window.epic.ends);
    return out;
  });
  return { ...view, window, faultLines };
}
