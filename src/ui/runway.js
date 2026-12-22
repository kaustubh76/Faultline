/**
 * The ship window: for each open fault line, when the work it waits on lands and when the deadline is,
 * against today and the end of each sprint in view. Late lanes come first. Each lane's track is a
 * small SVG scaled to the width (markers are zero-length round-capped lines with non-scaling strokes,
 * so they stay round); all text is HTML, so it stays readable on a phone. No style= attributes.
 */
import { esc, VERB, OPEN_RISK } from './format.js';
import { dayOf, daysUntil, shortDate, inDays } from './when.js';

const DAY = 86400000;
const W = 1000;
const ORDER = { late: 0, nodate: 1, soon: 2, ok: 3 };

/** One lane's status, from the window fields (sprint views) or the deadline alone. */
export function laneOf(f, now) {
  const land = f.blockerDue?.due ?? null;
  if (f.blockerOverdue) return { tone: 'late', land, text: `The work it waits on is overdue (due ${shortDate(land, now)})` };
  if (f.beforeSprintEnds === false) {
    return land ? { tone: 'late', land, text: `Blocker lands ${shortDate(land, now)}, after the sprint ends` } : { tone: 'nodate', land, text: 'Blocker has no date: nothing says it lands in this sprint' };
  }
  if (f.beforeSprintEnds === true) return { tone: 'ok', land, text: `Blocker lands ${shortDate(land, now)}, before the sprint ends` };
  if (!f.due) return { tone: 'nodate', land, text: 'No due date, sprint or release' };
  const n = daysUntil(f.due, now);
  if (n < 0) return { tone: 'late', land, text: `Deadline passed ${inDays(n)} (${shortDate(f.due, now)})` };
  return { tone: n <= 7 ? 'soon' : 'ok', land, text: `Deadline ${shortDate(f.due, now)}, ${inDays(n)}` };
}

/** The sentence over the runway. */
function summary(view, lanes, scope) {
  const late = lanes.filter((l) => l.tone === 'late').length;
  const sprints = view.window?.sprints ?? [];
  if (view.window?.sprint && view.window.sprint !== 'backlog') {
    if (!sprints.length) return `No ${view.window.sprint === 'next' ? 'planned' : 'active'} sprint in ${esc(scope)}, so there is no end date to measure against.`;
    const names = sprints.map((s) => `${esc(s.name)} (ends ${shortDate(s.ends, Date.parse(view.computedAt))})`).join(' and ');
    if (!lanes.length) return `No open fault lines in ${names}.`;
    return late
      ? `<b>${late} of ${lanes.length}</b> open fault ${lanes.length === 1 ? 'line' : 'lines'} could derail ${names}: the work ${late === 1 ? 'it waits' : 'they wait'} on is overdue or lands after the end.`
      : `All ${lanes.length} open fault ${lanes.length === 1 ? 'line lands' : 'lines land'} before ${names} ends. Still worth a conversation.`;
  }
  if (!lanes.length) return 'No open fault lines with a deadline.';
  return late
    ? `<b>${late} of ${lanes.length}</b> open fault ${lanes.length === 1 ? 'line is' : 'lines are'} past ${late === 1 ? 'its' : 'their'} deadline.`
    : `Deadlines for the ${lanes.length} open fault ${lanes.length === 1 ? 'line' : 'lines'}, most at risk first.`;
}

/**
 * @param view  summarise() output; sprint views also carry window and per-line blockerDue,
 *              blockerOverdue and beforeSprintEnds (src/window.js)
 * @param opts.now   "today" in ms (the sample's is fixed)
 * @param opts.scope the space name, for sentences
 */
export function renderRunway(view, { now = Date.now(), scope = 'this space' } = {}) {
  const lanes = (view?.faultLines ?? [])
    .filter((f) => f.risk >= OPEN_RISK)
    .map((f) => ({ f, ...laneOf(f, now) }))
    .sort((a, b) => ORDER[a.tone] - ORDER[b.tone] || b.f.risk - a.f.risk);
  const ends = (view?.window?.sprints ?? []).map((s) => s.ends).filter(Boolean);
  const today = dayOf(now);
  const dates = [today, ...ends.map(dayOf), ...lanes.flatMap((l) => [dayOf(l.land), dayOf(l.f.due)])].filter(Number.isFinite);
  let t0 = Math.min(...dates) - DAY;
  let t1 = Math.max(...dates) + 2 * DAY;
  if (t1 - t0 < 14 * DAY) t1 = t0 + 14 * DAY;
  if (t1 - t0 > 150 * DAY) { t0 = Math.max(t0, today - 30 * DAY); t1 = t0 + 150 * DAY; }
  const x = (t) => Math.round(20 + ((Math.min(t1, Math.max(t0, t)) - t0) / (t1 - t0)) * (W - 40));
  const vline = (t, cls) => `<line class="${cls}" x1="${x(t)}" y1="0" x2="${x(t)}" y2="28" vector-effect="non-scaling-stroke"/>`;
  const mark = (t, cls) => (Number.isFinite(t) ? `<line class="mk ${cls}" x1="${x(t)}" y1="14" x2="${x(t)}" y2="14" vector-effect="non-scaling-stroke"/>` : '');

  const rows = lanes.map(({ f, tone, land, text }) => {
    const a = dayOf(land);
    const d = dayOf(f.due);
    const span = Number.isFinite(a) && Number.isFinite(d) ? `<line class="rw-gap ${tone}" x1="${x(Math.min(a, d))}" y1="14" x2="${x(Math.max(a, d))}" y2="14" vector-effect="non-scaling-stroke"/>` : '';
    return `<li class="lane ${tone}" data-key="${esc(`${f.from}>${f.to}`)}">
      <button type="button" class="lane-l" data-select="${esc(`${f.from}>${f.to}`)}" data-tab-to="triage">
        <span class="lane-keys">${esc(f.from)} <span class="q-verb">${esc(VERB[f.linkType] ?? 'blocks')}</span> ${esc(f.to)}</span>
        <span class="lane-who">${esc(f.owners?.[0] ?? 'Unassigned')} ↔ ${esc(f.owners?.[1] ?? 'Unassigned')} · risk ${f.risk}</span>
      </button>
      <svg class="lane-t" viewBox="0 0 ${W} 28" preserveAspectRatio="none" aria-hidden="true">
        <line class="rw-base" x1="0" y1="14" x2="${W}" y2="14" vector-effect="non-scaling-stroke"/>
        ${ends.map((e) => vline(dayOf(e), 'rw-end')).join('')}${vline(today, 'rw-today')}${span}${mark(d, 'due')}${mark(a, `blocker ${tone}`)}
      </svg>
      <span class="lane-r ${tone}">${esc(text)}</span>
    </li>`;
  }).join('');

  return `<p class="rw-sum">${summary(view ?? {}, lanes, scope)}</p>
    ${lanes.length ? `<div class="rw-axis" aria-hidden="true"><span>${shortDate(t0, now)}</span><span>${shortDate(t1, now)}</span></div>
    <ol class="rw-lanes">${rows}</ol>
    <p class="rw-legend"><span><i class="lg blocker"></i>work it waits on lands</span><span><i class="lg due"></i>deadline</span><span><i class="lg today"></i>today, ${shortDate(today, now)}</span>${ends.length ? '<span><i class="lg end"></i>sprint ends</span>' : ''}</p>` : ''}`;
}
