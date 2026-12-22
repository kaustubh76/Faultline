/**
 * Triage: the queue of fault lines and the case file for the one selected. HTML strings, pure and
 * browser-safe, shared by the Jira space page and the public site. No style= attributes.
 *
 * Interactive parts carry data attributes; the page wires the events:
 *   [data-select=key]  select a row             [data-bridge=key]  open a bridge (or its composer)
 *   [data-ask=key]     ask the Broker           [data-open=KEY]    open a work item
 *   [data-brief=key]   copy the brief           [data-post=key]    post the bridge from the composer
 *   [data-cancel=key]  close the composer
 */
import { esc, STATE, BRIDGE, VERB, keyOf, deadlineText, OPEN_RISK, HIGH_RISK } from './format.js';
import { evidence, whyRisk, whoBridges, timeline, renderThread } from './detail.js';
import { renderAnatomy } from './anatomy.js';
import { riskRing } from './ring.js';
import { deadlineIn, urgencyOf, daysUntil, shortDate } from './when.js';

const clipT = (t, n = 46) => { const s = String(t ?? ''); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
const keyHtml = (key, sample) => (sample ? `<b>${esc(key)}</b>` : `<a href="#" data-open="${esc(key)}">${esc(key)}</a>`);

/** The queue's filter chips, as predicates over a fault line. */
export const FILTERS = {
  all: { label: 'All', test: () => true },
  high: { label: 'High risk', test: (f) => f.risk >= HIGH_RISK },
  soon: { label: 'Due ≤ 14 d', test: (f, { now }) => { const n = f.due ? daysUntil(f.due, now) : null; return n != null && n <= 14; } },
  started: { label: 'Work started', test: (f) => !!f.started },
  agent: { label: 'Agent-owned', test: (f) => f.state === 'agent-owned' },
  bridged: { label: 'Bridged', test: (f, { bridgeOf }) => !!bridgeOf?.(f) },
};

/** The header's numbers: open fault lines, high risk, due within 14 days (or overdue), work started. */
export function briefStats(view, now) {
  const open = (view?.faultLines ?? []).filter((f) => f.risk >= OPEN_RISK);
  return {
    open: open.length,
    high: open.filter((f) => f.risk >= HIGH_RISK).length,
    soon: open.filter((f) => FILTERS.soon.test(f, { now })).length,
    started: open.filter((f) => f.started).length,
    loopsClosed: (view?.bridges ?? []).filter((b) => b.status === 'connected' || b.status === 'looped-in').length,
  };
}

function sideChips(f, { kind, bridge, now }) {
  const out = [];
  const u = urgencyOf(f, now);
  if (f.due && kind === 'fault') out.push(`<span class="when ${u ?? ''}">${esc(deadlineIn(f, now))}</span>`);
  if (f.started && kind === 'fault') out.push('<span class="chip started">Work started</span>');
  if (bridge) out.push(`<span class="chip ${esc(bridge.status)}">${esc(BRIDGE[bridge.status] ?? bridge.status)}</span>`);
  return out.join('');
}

/**
 * One row of the queue.
 * @param kind 'fault' | 'healed' (the bridge worked) | 'covered' (never a problem)
 */
export function renderQueueRow(f, { kind = 'fault', selected = false, bridge = null, highlight = false, now = Date.now() } = {}) {
  const k = esc(keyOf(f));
  const titles = [f.fromTitle, f.toTitle].filter(Boolean).map((t) => clipT(t, 40));
  const state = kind === 'fault' ? STATE[f.state] ?? f.state : 'Talking';
  const due = f.due ? ` · ${esc(deadlineText(f, { short: true }))}` : '';
  return `<article class="fl q ${kind}${selected ? ' sel' : ''}${highlight ? ' new' : ''}" data-key="${k}">
    <button type="button" class="q-btn" data-select="${k}" aria-pressed="${selected}" aria-controls="case">
      ${riskRing(f.risk, { size: 40, covered: kind !== 'fault' })}
      <span class="q-main">
        <span class="q-keys">${esc(f.from)} <span class="q-verb">${esc(VERB[f.linkType] ?? 'blocks')}</span> ${esc(f.to)}</span>
        ${titles.length ? `<span class="q-title">${esc(titles.join(' → '))}</span>` : ''}
        <span class="meta">${esc(f.fromTeam)} → ${esc(f.toTeam)} · ${esc(state)}${due}</span>
        <span class="q-side">${sideChips(f, { kind, bridge, now })}</span>
      </span>
    </button>
  </article>`;
}

/** What a bridge will post, before it is posted, with the optional "To settle" line. */
export function renderComposer(f, { busy = false, now = Date.now() } = {}) {
  const k = esc(keyOf(f));
  const [a, b] = f.owners ?? [];
  const third = f.steward ?? f.bridge;
  const people = [a, b, third].filter((p, i, all) => p && p !== 'Unassigned' && all.indexOf(p) === i);
  const by = f.due ? ` before ${shortDate(f.due, now)}` : '';
  return `<form class="composer" data-composer="${k}">
    <p class="composer-lede">Faultline posts <b>one comment on ${esc(f.from)}</b> and <b>one on ${esc(f.to)}</b>, as you. Each mentions ${people.map((p) => `<b>${esc(p)}</b>`).join(', ') || 'both owners'}, proposes a 15-minute sync, and Faultline checks back in two days.</p>
    <label class="field"><span>To settle <i>(optional, posted in both comments)</i></span>
      <input name="agenda" maxlength="200" autocomplete="off" placeholder="${esc(`Agree what ${f.to} needs from ${f.from}${by}`)}"></label>
    <div class="actions"><button class="btn" type="submit" data-post="${k}"${busy ? ' disabled' : ''}>${busy ? 'Posting…' : 'Post the bridge'}</button><button class="btn subtle" type="button" data-cancel="${k}">Cancel</button></div>
  </form>`;
}

function nextAction(f, { kind, bridge, rovo, busy, composing, now }) {
  const k = esc(keyOf(f));
  if (kind === 'covered') return `<p class="muted">${f.owners?.[0] === f.owners?.[1] ? 'One person owns both sides.' : 'The two owners are in recent contact.'} Nothing to do.</p>`;
  if (kind === 'healed') {
    const looped = bridge?.status === 'looped-in';
    return `<div class="actions"><span class="chip ${looped ? 'looped-in' : 'connected'}">${esc(BRIDGE[looped ? 'looped-in' : 'connected'])}</span><span class="muted small">${looped ? 'The accountable human replied and owns the conversation.' : `${esc(f.owners?.[0])} and ${esc(f.owners?.[1])} are talking now. The bridge worked.`}</span></div>${bridge?.agenda ? `<p class="small"><b>To settle:</b> ${esc(bridge.agenda)}</p>` : ''}${timeline(bridge)}`;
  }
  const label = f.steward ? `Loop in ${f.steward}` : f.bridge ? `Open a bridge via ${f.bridge}` : 'Open a bridge';
  const main = bridge
    ? `<span class="chip ${esc(bridge.status)}">${esc(BRIDGE[bridge.status] ?? bridge.status)}</span>`
    : composing ? '' : `<button class="btn" data-bridge="${k}"${busy ? ' disabled' : ''}>${busy ? 'Opening…' : esc(label)}</button>`;
  const quiet = bridge?.status === 'stale';
  const ask = rovo ? `<button class="btn${quiet ? '' : ' subtle'}" data-ask="${k}">${quiet ? 'Ask the Broker for the next step' : 'Ask the Broker'}</button>` : '';
  return `<div class="actions">${main}${ask}<button class="btn subtle" data-brief="${k}">Copy brief</button></div>
    ${composing && !bridge ? renderComposer(f, { busy, now }) : ''}
    ${bridge ? `${quiet ? '<p class="small quiet-note">The bridge went quiet after 7 days: the owners still haven\'t talked. Consider asking the two team leads, or a sharper "To settle".</p>' : ''}${bridge.agenda ? `<p class="small"><b>To settle:</b> ${esc(bridge.agenda)}</p>` : ''}${timeline(bridge)}` : ''}`;
}

/**
 * The case file for the selected fault line: anatomy, the next best action, why the risk, evidence.
 * @param opts.kind 'fault' | 'healed' | 'covered'
 */
export function renderCase(f, { kind = 'fault', bridge = null, thread = [], sample = false, rovo = false, busy = false, composing = false, now = Date.now() } = {}) {
  if (!f) return '';
  const verb = VERB[f.linkType] ?? 'blocks';
  const when = f.due ? `${esc(deadlineText(f))}${kind === 'fault' ? ` · <b class="when ${urgencyOf(f, now) ?? ''}">${esc(deadlineIn(f, now))}</b>` : ''}` : 'No due date, sprint or release';
  const state = kind === 'fault' ? STATE[f.state] ?? f.state : kind === 'healed' ? 'Talking now' : 'Talking';
  return `<div class="case-in ${kind}" id="d-${esc(keyOf(f))}" data-case="${esc(keyOf(f))}">
    <header class="case-h">
      ${riskRing(f.risk, { size: 64, covered: kind !== 'fault' })}
      <div class="case-hd">
        <p class="kicker">${esc(state)} · ${esc(f.fromTeam)} → ${esc(f.toTeam)}</p>
        <h3>${keyHtml(f.from, sample)} <span class="q-verb">${esc(verb)}</span> ${keyHtml(f.to, sample)}</h3>
        <p class="case-due">${when}${f.started && kind === 'fault' ? ' <span class="chip started">Work started</span>' : ''}</p>
      </div>
    </header>
    ${renderAnatomy(f, { kind, sample })}
    ${kind === 'fault' ? `<p class="case-expl">${esc(f.explanation)}</p>` : ''}
    <section class="case-act" aria-label="Next best action"><h4>Next best action</h4>${nextAction(f, { kind, bridge, rovo, busy, composing, now })}</section>
    ${kind === 'fault' ? `<div class="case-grid">
      <section><h4>Why risk ${f.risk}</h4>${whyRisk(f)}</section>
      <section><h4>Evidence</h4>${evidence(f)}<h4>Who can bridge it</h4>${whoBridges(f)}</section>
    </div>` : ''}
    ${renderThread(thread)}
  </div>`;
}
