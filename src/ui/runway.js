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
const ORDER = { late: 0, tight: 1, nodate: 2, soon: 3, ok: 4, healed: 5 };

/**
 * One lane's status, from the window fields (sprint views) or the deadline alone.
 * tight: the work it waits on is still open and due on the sprint's last day (or the day before).
 * @param opts.ends  the end dates of the sprints in view
 */
export function laneOf(f, now, { ends = [] } = {}) {
  const land = f.blockerDue?.due ?? null;
  if (f.healed) return { tone: 'healed', land, text: '✓ Talking now: the bridge worked' };
  if (f.blockerOverdue) return { tone: 'late', land, text: `The work it waits on is overdue (due ${shortDate(land, now)})` };
  if (f.beforeSprintEnds === false) {
    return land ? { tone: 'late', land, text: `Blocker lands ${shortDate(land, now)}, after the sprint ends` } : { tone: 'nodate', land, text: 'Blocker has no date: nothing says it lands in this sprint' };
  }
  if (f.beforeSprintEnds === true) {
    const margin = Math.min(...ends.map((e) => daysUntil(e, land)).filter((n) => n != null && n >= 0)); // days from landing to the end
    if (Number.isFinite(margin) && margin <= 1) {
      const today = daysUntil(land, now) === 0;
      return { tone: 'tight', land, text: today ? 'Still open, due today: the sprint\'s last day' : `Still open, due ${shortDate(land, now)}: ${margin ? 'the day before the sprint ends' : 'the sprint\'s last day'}` };
    }
    return { tone: 'ok', land, text: `Blocker lands ${shortDate(land, now)}, before the sprint ends` };
  }
  if (!f.due) return { tone: 'nodate', land, text: 'No due date, sprint or release' };
  const n = daysUntil(f.due, now);
  if (n < 0) return { tone: 'late', land, text: `Deadline passed ${inDays(n)} (${shortDate(f.due, now)})` };
  return { tone: n <= 7 ? 'soon' : 'ok', land, text: `Deadline ${shortDate(f.due, now)}, ${inDays(n)}` };
}

/** "ends today", "ends in 3 d", "ended 2 d ago" */
const endsText = (at, now) => { const n = daysUntil(at, now); return n == null ? '' : n === 0 ? 'ends today' : n > 0 ? `ends ${inDays(n)}` : `ended ${inDays(n)}`; };

/** The sentence over the runway. */
function summary(view, lanes, scope, now) {
  const open = lanes.filter((l) => l.tone !== 'healed');
  const late = open.filter((l) => l.tone === 'late').length;
  const tight = open.filter((l) => l.tone === 'tight').length;
  const sprints = view.window?.sprints ?? [];
  if (view.window?.sprint && view.window.sprint !== 'backlog') {
    if (!sprints.length) return `No ${view.window.sprint === 'next' ? 'planned' : 'active'} sprint in ${esc(scope)}, so there is no end date to measure against.`;
    const names = sprints.map((s) => `${esc(s.name)} (${endsText(s.ends, now)})`).join(' and ');
    if (!open.length) return `No open fault lines in ${names}.`;
    if (!late && !tight) return `All ${open.length} open fault ${open.length === 1 ? 'line lands' : 'lines land'} before ${names} ends, with room to spare. Still worth a conversation.`;
    const parts = [late && `${late} ${late === 1 ? 'lands' : 'land'} after the end or ${late === 1 ? 'is' : 'are'} overdue`, tight && `${tight} ${tight === 1 ? 'is' : 'are'} still open on the last day`].filter(Boolean);
    return `<b>${late + tight} of ${open.length}</b> open fault ${open.length === 1 ? 'line' : 'lines'} could derail ${names}: ${parts.join(', and ')}.`;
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
export function renderRunway(view, { now = Date.now(), scope = 'this space', healed = [] } = {}) {
  const ends = (view?.window?.sprints ?? []).map((s) => s.ends).filter(Boolean);
  const healedKeys = new Set(healed.map((h) => `${h.from}>${h.to}`));
  const lanes = [
    ...(view?.faultLines ?? []).filter((f) => f.risk >= OPEN_RISK && !healedKeys.has(`${f.from}>${f.to}`)),
    ...healed.map((h) => ({ ...h, healed: true })),
  ]
    .map((f) => ({ f, ...laneOf(f, now, { ends }) }))
    .sort((a, b) => ORDER[a.tone] - ORDER[b.tone] || b.f.risk - a.f.risk);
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
    // Same day: the deadline becomes a ring around the blocker's dot, so neither hides the other.
    const same = Number.isFinite(a) && a === d;
    const due = same ? `<line class="mk ring" x1="${x(d)}" y1="14" x2="${x(d)}" y2="14" vector-effect="non-scaling-stroke"/><line class="mk gapring" x1="${x(d)}" y1="14" x2="${x(d)}" y2="14" vector-effect="non-scaling-stroke"/>` : mark(d, 'due');
    return `<li class="lane ${tone}" data-key="${esc(`${f.from}>${f.to}`)}">
      <button type="button" class="lane-l" data-select="${esc(`${f.from}>${f.to}`)}" data-tab-to="triage">
        <span class="lane-keys">${esc(f.from)} <span class="q-verb">${esc(VERB[f.linkType] ?? 'blocks')}</span> ${esc(f.to)}</span>
        <span class="lane-who">${esc(f.owners?.[0] ?? 'Unassigned')} ↔ ${esc(f.owners?.[1] ?? 'Unassigned')}${f.healed ? '' : ` · risk ${f.risk}`}</span>
      </button>
      <svg class="lane-t" viewBox="0 0 ${W} 28" preserveAspectRatio="none" aria-hidden="true">
        <line class="rw-base" x1="0" y1="14" x2="${W}" y2="14" vector-effect="non-scaling-stroke"/>
        ${ends.map((e) => vline(dayOf(e), 'rw-end')).join('')}${vline(today, 'rw-today')}${span}${due}${mark(a, `blocker ${tone}`)}
      </svg>
      <span class="lane-r ${tone}">${esc(text)}</span>
    </li>`;
  }).join('');

  const sprints = view?.window?.sprints ?? [];
  const heads = sprints.length ? `<div class="rw-sprints">${sprints.map((sp) => `<span class="rw-sprint${daysUntil(sp.ends, now) === 0 ? ' today' : ''}"><b>${esc(sp.name)}</b> · ${esc(endsText(sp.ends, now))} · ${sp.workItems} work ${sp.workItems === 1 ? 'item' : 'items'}</span>`).join('')}</div>` : '';
  return `<p class="rw-sum">${summary(view ?? {}, lanes, scope, now)}</p>${heads}
    ${lanes.length ? `<div class="rw-axis" aria-hidden="true"><span>${shortDate(t0, now)}</span><span>${shortDate(t1, now)}</span></div>
    <ol class="rw-lanes">${rows}</ol>
    <p class="rw-legend"><span><i class="lg blocker"></i>work it waits on lands</span><span><i class="lg due"></i>deadline</span><span><i class="lg today"></i>today, ${shortDate(today, now)}</span>${ends.length ? '<span><i class="lg end"></i>sprint ends</span>' : ''}</p>` : ''}`;
}
