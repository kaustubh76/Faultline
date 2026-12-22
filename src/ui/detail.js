/**
 * Fault-line rows and their in-place detail view, as HTML strings. Pure and browser-safe,
 * shared by the space page and the demo site. No inline style attributes: Forge Custom UI
 * runs under a strict CSP, so bars are drawn as small SVGs.
 *
 * Interactive parts carry data attributes; the page wires the events:
 *   [data-toggle=key]  expand or collapse a row     [data-bridge=key]  open a bridge
 *   [data-ask=key]     ask the Broker               [data-open=KEY]    open a work item
 */
import { esc, riskClass, STATE, BRIDGE, VERB, pct, keyOf, initials, adfToHtml, deadlineText } from './format.js';

const FACTOR_MAX = { link: 1, urgency: 2, priority: 1.5, cross: 1 };
const LINK_NAME = { blocks: 'Blocks', depends: 'Depends on', relates: 'Relates to' };

const bar = (frac, cls = '') => `<svg class="bar" viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden="true"><rect class="track" width="100" height="8" rx="2"/><rect class="fill ${cls}" width="${Math.max(2, Math.round(Math.min(1, frac) * 100))}" height="8" rx="2"/></svg>`;

const item = (key, sample) => (sample ? `<b>${esc(key)}</b>` : `<a href="#" data-open="${esc(key)}">${esc(key)}</a>`);

function title(f, sample) {
  return `${item(f.from, sample)} ${esc(VERB[f.linkType] ?? 'blocks')} ${item(f.to, sample)}`;
}

export function evidence(f) {
  if (f.state === 'agent-owned') return `<p>An agent owns one side. Agents don't have hallway conversations, so this dependency needs an accountable human whatever the talk map says.</p>`;
  if (f.state === 'unowned') return `<p>One side has no assignee, so no one owns the conversation yet.</p>`;
  const c = f.counts ?? {};
  return `<p>${esc(f.owners?.[0])} ↔ ${esc(f.owners?.[1])}, in Jira over the last 90 days:</p>
    <ul class="ev"><li><b>${c.comment ?? 0}</b> shared comment ${c.comment === 1 ? 'thread' : 'threads'}</li><li><b>${c.mention ?? 0}</b> ${c.mention === 1 ? 'mention' : 'mentions'}</li></ul>
    <p class="muted small">About two recent comment threads or mentions count as talking; older ones count for less.</p>`;
}

export function whyRisk(f) {
  const x = f.factors;
  if (!x) return '';
  const row = (label, value, frac, cls) => `<div class="fx"><span>${label}</span>${bar(frac, cls)}<span class="num">×${value.toFixed(2)}</span></div>`;
  const weight = x.link * x.urgency * x.priority * x.cross;
  const open = 1 - (f.coverage ?? 0);
  return `<div class="fxs">
    ${row(esc(LINK_NAME[f.linkType] ?? 'Link'), x.link, x.link / FACTOR_MAX.link)}
    ${row(f.due ? esc(deadlineText(f)) : 'No due date, sprint or release', x.urgency, x.urgency / FACTOR_MAX.urgency)}
    ${row('Priority', x.priority, x.priority / FACTOR_MAX.priority)}
    ${row(f.crossTeam ? 'Crosses teams' : 'Same team', x.cross, x.cross / FACTOR_MAX.cross)}
    ${row(`Not covered by talk (${pct(open)})`, open, open, 'hot')}
  </div>
  <p class="muted small">Risk = 100 × weight ${weight.toFixed(2)} × ${pct(open)} not covered ÷ 2.5, capped at 100: <b>${f.risk}</b>.</p>`;
}

export function whoBridges(f) {
  if (f.steward) return `<p><b>${esc(f.steward)}</b> is the human on the agent's team with the most contact with the other side, and the right person to own this conversation.</p>`;
  if (f.bridge) return `<p><b>${esc(f.bridge)}</b> has recent comment threads or mentions with both owners, the strongest two-step link between them.</p>`;
  return `<p>No one in the talk map has recent contact with both sides. A bridge still comments on both work items and mentions both owners.</p>`;
}

export function timeline(b) {
  if (!b) return '<p class="muted">No bridge yet.</p>';
  const steps = b.status === 'looped-in'
    ? [['Bridge opened', b.openedAt], ['Accountable human replied', b.connectedAt]]
    : b.status === 'stale'
      ? [['Bridge opened', b.openedAt], ['Bridge person nudged'], ['Went quiet after 7 days']]
      : b.status === 'connected'
        ? [['Bridge opened', b.openedAt], ['Owners talking', b.connectedAt]]
        : b.status === 'nudged'
          ? [['Bridge opened', b.openedAt], ['Bridge person nudged'], ['Waiting for the owners to talk']]
          : [['Bridge opened', b.openedAt], ['Checking back in 2 days']];
  const last = steps.length - 1;
  const waiting = b.status === 'open' || b.status === 'nudged';
  return `<ol class="tl">${steps.map(([label, at], i) =>
    `<li class="${i < last || !waiting ? 'done' : 'next'}${i === last ? ' now' : ''}">${esc(label)}${at ? ` <span class="muted">${esc(String(at).slice(0, 10))}</span>` : ''}</li>`).join('')}</ol>`;
}

/** A simulated comment thread (sample org and demo only). */
export function renderThread(thread = []) {
  if (!thread.length) return '';
  return `<div class="thread" aria-label="Comments">${thread.map((c) => `
    <div class="cmt ${c.kind === 'bridge' ? 'app' : ''}">
      <span class="av" aria-hidden="true">${esc(c.kind === 'bridge' ? 'FL' : initials(c.author))}</span>
      <div><div class="small"><b>${esc(c.author)}</b> <span class="muted">just now</span></div>${adfToHtml(c.adf)}${c.note ? `<p class="muted small">${esc(c.note)}</p>` : ''}</div>
    </div>`).join('')}</div>`;
}

export function renderDetail(f, { bridge = null, thread = [] } = {}) {
  return `<div class="detail" id="d-${esc(keyOf(f))}">
    <div class="dgrid">
      <section><h4>Evidence</h4>${evidence(f)}</section>
      <section><h4>Why risk ${f.risk}</h4>${whyRisk(f)}</section>
      <section><h4>Who can bridge it</h4>${whoBridges(f)}<h4>Bridge</h4>${timeline(bridge)}</section>
    </div>
    ${renderThread(thread)}
  </div>`;
}

function actions(f, { bridge, rovo, busy }) {
  const k = esc(keyOf(f));
  const label = f.steward ? `Loop in ${esc(f.steward)}` : f.bridge ? `Open a bridge via ${esc(f.bridge)}` : 'Open a bridge';
  const main = bridge
    ? `<span class="chip ${esc(bridge.status)}">${esc(BRIDGE[bridge.status] ?? bridge.status)}</span>`
    : `<button class="btn" data-bridge="${k}"${busy ? ' disabled' : ''}>${busy ? 'Opening…' : label}</button>`;
  return main + (rovo ? `<button class="btn subtle" data-ask="${k}">Ask the Broker</button>` : '');
}

function toggle(f, expanded) {
  const k = esc(keyOf(f));
  return `<button class="btn subtle" data-toggle="${k}" aria-expanded="${expanded}" aria-controls="d-${k}">${expanded ? 'Hide details' : 'Details'}</button>`;
}

/** One fault line, with its detail view when expanded. */
export function renderRow(f, { expanded = false, bridge = null, thread = [], rovo = false, sample = false, highlight = false, busy = false } = {}) {
  return `<article class="fl${expanded ? ' open' : ''}${highlight ? ' new' : ''}" data-key="${esc(keyOf(f))}">
    <div class="risk ${riskClass(f.risk)}" aria-label="Risk ${f.risk} of 100">${f.risk}</div>
    <div class="body">
      <h3>${title(f, sample)}</h3>
      <p class="meta">${esc(f.fromTeam)} → ${esc(f.toTeam)} · ${esc(STATE[f.state] ?? f.state)}${f.due ? ` · ${esc(deadlineText(f, { short: true }))}` : ''}${f.started ? ' <span class="chip started">Work started</span>' : ''}</p>
      <p>${esc(f.explanation)}</p>
      <div class="actions">${actions(f, { bridge, rovo, busy })}${toggle(f, expanded)}</div>
      ${expanded ? renderDetail(f, { bridge, thread }) : ''}
    </div>
  </article>`;
}

/** A dependency whose bridge worked: the owners now talk. Shown in green where the fault line was. */
export function renderHealedRow(c, { expanded = false, bridge = null, thread = [], sample = false } = {}) {
  const k = esc(keyOf(c));
  return `<article class="fl healed${expanded ? ' open' : ''}" data-key="${k}">
    <div class="risk lo" aria-label="Covered">✓</div>
    <div class="body">
      <h3>${title(c, sample)}</h3>
      <p class="meta">${esc(c.fromTeam)} → ${esc(c.toTeam)} · Talking${c.due ? ` · ${esc(deadlineText(c, { short: true }))}` : ''}</p>
      <p>${esc(c.owners?.[0])} and ${esc(c.owners?.[1])} are talking now. The bridge worked.</p>
      <div class="actions"><span class="chip connected">${esc(BRIDGE.connected)}</span><button class="btn subtle" data-toggle="${k}" aria-expanded="${expanded}" aria-controls="d-${k}">${expanded ? 'Hide details' : 'Details'}</button></div>
      ${expanded ? `<div class="detail" id="d-${k}"><h4>Bridge</h4>${timeline(bridge)}${renderThread(thread)}</div>` : ''}
    </div>
  </article>`;
}

/** A dependency that was never a problem, for "Show covered dependencies". */
export function renderCoveredRow(c, { sample = false } = {}) {
  return `<article class="fl covered" data-key="${esc(keyOf(c))}">
    <div class="risk lo" aria-label="Covered">✓</div>
    <div class="body">
      <h3>${title(c, sample)}</h3>
      <p class="meta">${esc(c.fromTeam)} → ${esc(c.toTeam)} · Talking</p>
      <p>${c.owners?.[0] === c.owners?.[1] ? `${esc(c.owners?.[0])} owns both sides.` : `${esc(c.owners?.[0])} and ${esc(c.owners?.[1])} are in recent contact.`}</p>
    </div>
  </article>`;
}

