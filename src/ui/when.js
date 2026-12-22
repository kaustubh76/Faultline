/** Relative dates for deadlines, shared by the queue, the case file and the ship-window runway. Pure. */
const DAY = 86400000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Midnight UTC of an ISO date or timestamp, in ms (NaN when missing). */
export const dayOf = (at) => {
  const t = typeof at === 'number' ? at : Date.parse(String(at ?? '').slice(0, 10));
  return Number.isFinite(t) ? Math.floor(t / DAY) * DAY : NaN;
};

/** Whole days from `now` to `due` (negative when past), or null. */
export function daysUntil(due, now) {
  const d = dayOf(due);
  const n = dayOf(now);
  return Number.isFinite(d) && Number.isFinite(n) ? Math.round((d - n) / DAY) : null;
}

/** "22 Dec" (and the year when it differs from `now`'s). */
export function shortDate(at, now = null) {
  const t = dayOf(at);
  if (!Number.isFinite(t)) return '';
  const d = new Date(t);
  const year = now != null && new Date(dayOf(now)).getUTCFullYear() !== d.getUTCFullYear() ? ` ${d.getUTCFullYear()}` : '';
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}${year}`;
}

/** "in 3 d", "today", "tomorrow", "2 d ago" */
export function inDays(n) {
  if (n == null) return '';
  if (n === 0) return 'today';
  if (n === 1) return 'tomorrow';
  if (n === -1) return 'yesterday';
  return n > 0 ? `in ${n} d` : `${-n} d ago`;
}

/** What a dependency's deadline is, relative to now: "Sprint 24 ends in 3 d", "due 2 d ago". */
export function deadlineIn(f, now) {
  if (!f?.due) return null;
  const n = daysUntil(f.due, now);
  const when = inDays(n);
  if (f.dueKind === 'sprint') return `${f.dueLabel ?? 'sprint'} ends ${when}`;
  if (f.dueKind === 'release') return `release ${f.dueLabel ? `${f.dueLabel} ` : ''}${n < 0 ? 'was' : 'is'} ${when}`;
  return n < 0 ? `overdue, due ${when}` : `due ${when}`;
}

/** How urgent a deadline is, for colour: 'past' | 'soon' (≤ 7 d) | 'near' (≤ 14 d) | 'later' | null. */
export function urgencyOf(f, now) {
  const n = f?.due ? daysUntil(f.due, now) : null;
  if (n == null) return null;
  return n < 0 ? 'past' : n <= 7 ? 'soon' : n <= 14 ? 'near' : 'later';
}
