/**
 * Faultline space page (Custom UI): the two-layer map inside Jira.
 * Two modes: "This space" (real data via resolvers) and "Sample org" (Northwind Pay, computed
 * here in the browser with the same engine, clearly labelled, with a playground).
 * State, loading and events live here; all markup comes from the shared src/ui modules.
 *
 * The demo site runs this same page: <body data-embed="demo"> starts it in Sample org only,
 * and every sample render fires a "faultline:sample" event for the demo's extra sections.
 */
import { invoke, view, router, rovo, showFlag } from '@forge/bridge';
import { renderMap, renderSpark, cellKey, cellInFocus } from '../ui/map.js';
import { renderRow, renderHealedRow, renderCoveredRow } from '../ui/detail.js';
import { esc, pct, ago, keyOf, inFocus, summaryText, OPEN_RISK, HIGH_RISK } from '../ui/format.js';
import * as pg from '../ui/playground.js';
import { withTimeout } from '../data/timeout.js';
import { MCP_COMMAND, SKILL_PATH } from '../ui/agents.js';
import SKILL from '../../skills/faultline/SKILL.md';

const AGENT = { type: 'forge', agentKey: 'faultline-broker', agentName: 'Faultline Broker' };
const EMBED = document.body.dataset.embed ?? null;
/* global __FAULTLINE_BUILD__ */
const BUILD = typeof __FAULTLINE_BUILD__ === 'string' ? __FAULTLINE_BUILD__ : 'local';
const LOAD_MS = 30000; // Forge stops a resolver at 25 s; this is the page's own safety net

const $ = (id) => document.getElementById(id);
/** What the live modes read: one space, or your own work items across spaces ("My work"). */
const scope = () => (ui.mode === 'mine' ? 'your work' : 'this space');
const reduced = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const ui = {
  mode: EMBED === 'demo' ? 'sample' : 'real',
  layer: 'both',
  focus: null,            // null | { team } | { pair }
  expanded: new Set(),    // fault-line keys with their details open
  busy: new Set(),        // real bridges being opened
  highOnly: false,
  showCovered: false,
  highlight: null,        // key of a just-added dependency
  healed: new Set(),      // team pairs that just turned from fault to covered
};
let data = null;
let sample = pg.createSample();
let epoch = 0;            // bumps on reset and mode switch, so pending sample replies are dropped
let rovoOn = false;
let shownCong = null;
let ticker = null;
let loadSeq = 0;          // each load gets a number; a late answer for an older load is dropped

// ---------- loading ----------

function loading() {
  const t0 = Date.now();
  const say = () => {
    const s = Math.round((Date.now() - t0) / 1000);
    $('status').textContent = `Reading the work map and the talk map… ${s} s${s >= 12 ? ' (a big space can take up to 30 s)' : ''}`;
  };
  say();
  clearInterval(ticker);
  ticker = setInterval(say, 1000);
  if (!data) {
    // Nothing from this mode on screen yet: don't leave the other mode's map and numbers up.
    setCong(null);
    $('spark').setAttribute('hidden', '');
    for (const id of ['nfault', 'ndeps']) $(id).textContent = '–';
    $('headline').textContent = 'Mapping who depends on whom, and who talks to whom…';
    $('map').innerHTML = '';
    $('pairs').innerHTML = '';
    $('playground').hidden = true;
    $('sample-banner').hidden = true;
  }
  $('faults').innerHTML = '<div class="skel"></div><div class="skel"></div><div class="skel"></div>';
}

async function load(force = false) {
  const mine = ++loadSeq;
  const mode = ui.mode;
  const keep = force && data && !data.sample ? data : null; // a failed Refresh keeps what was shown
  $('main').setAttribute('aria-busy', 'true');
  try {
    let next;
    if (mode === 'sample') next = pg.sampleView(sample);
    else {
      loading();
      next = mode === 'mine'
        ? await withTimeout(invoke('myFaults', { force }), LOAD_MS, 'Reading your work')
        : await withTimeout(invoke('projectFaults', { force }), LOAD_MS, 'Reading this space');
      if (!next || next.error) {
        throw Object.assign(new Error(next?.error ?? 'No answer from Faultline.'), { status: next?.status, timeout: !!next?.timeout, logged: !!next?.error });
      }
    }
    if (mine !== loadSeq) return; // you switched mode or reloaded meanwhile
    data = next;
    render();
  } catch (e) {
    if (mine !== loadSeq) return;
    if (!e.logged) report(e, 'load');
    if (keep) {
      data = keep;
      render();
      showFlag({ id: 'refresh-failed', title: "Couldn't refresh", description: failText(e), type: 'warning', isAutoDismiss: true });
    } else showError(e);
  } finally {
    if (mine === loadSeq) {
      clearInterval(ticker);
      $('main').setAttribute('aria-busy', 'false');
    }
  }
}

// ---------- failures ----------

function failText(e) {
  if (e?.timeout) return `Faultline took too long to read ${scope()}. Big spaces sometimes do on the first visit; trying again usually works.`;
  if (e?.status === 401 || e?.status === 403) return `Jira didn't let Faultline read some of the work items in ${scope()} with your permissions.`;
  if (e?.status === 429) return 'Jira asked Faultline to slow down. Wait a minute, then try again.';
  return e?.message || 'Something went wrong.';
}

/** Clears whatever was on screen and explains the failure, with a way forward. */
function showError(e) {
  data = null;
  clearInterval(ticker);
  hideTip();
  setCong(null);
  $('spark').setAttribute('hidden', '');
  for (const id of ['nfault', 'ndeps']) $(id).textContent = '–';
  $('headline').textContent = ui.mode === 'sample' ? "The sample org couldn't be drawn." : `Faultline couldn't read ${scope()}.`;
  $('status').textContent = '';
  $('map').innerHTML = '';
  $('pairs').innerHTML = '';
  $('notes-wrap').hidden = true;
  $('playground').hidden = true;
  $('sample-banner').hidden = true;
  $('focus-chip').innerHTML = '';
  const second = ui.mode === 'sample' || EMBED === 'demo' ? '' : '<button class="btn subtle" id="try-sample">See it on the sample org</button>';
  $('faults').innerHTML = `<div class="empty err" role="alert"><b>Couldn't load Faultline.</b><p>${esc(failText(e))}</p><div class="row"><button class="btn" id="retry">${ui.mode === 'sample' ? 'Start the sample again' : 'Try again'}</button>${second}</div></div>`;
}

const reported = new Set();
/** Sends a page failure to `forge logs` (FAULTLINE_CLIENT_ERROR): message only, no data. */
function report(e, where) {
  const message = String(e?.message ?? e ?? 'unknown').slice(0, 300);
  console.error('Faultline', where, e);
  if (EMBED || reported.has(message) || reported.size >= 5) return;
  reported.add(message);
  Promise.resolve().then(() => invoke('clientError', { where, message, build: BUILD, mode: ui.mode })).catch(() => {});
}

// ---------- rendering ----------

function headline(d) {
  const mine = d.scope === 'mine';
  if (!d.requirements) return mine ? 'None of your open work items has a dependency right now.' : 'No open dependencies in this space yet.';
  const gap = d.faultLines.find((f) => f.state === 'gap' && f.crossTeam);
  if (gap) {
    const quiet = gap.counts?.comment || gap.counts?.mention ? 'the two owners are barely in touch' : "the two owners haven't been in touch in 90 days";
    return mine ? `${gap.from} blocks ${gap.to} across ${gap.fromTeam} and ${gap.toTeam}, and ${quiet}.` : `${gap.toTeam} is blocked by ${gap.fromTeam}, and ${quiet}.`;
  }
  const agent = d.faultLines.find((f) => f.state === 'agent-owned' && f.risk >= OPEN_RISK);
  if (agent) return `${agent.toTeam} is blocked by ${agent.fromTeam} on work an agent owns, so no human is having that conversation yet.`;
  const open = d.faultLines.filter((f) => f.risk >= OPEN_RISK);
  if (open.length) return `${open.length} ${open.length === 1 ? 'dependency needs' : 'dependencies need'} attention; the riskiest is ${open[0].from} → ${open[0].to}.`;
  return 'Every dependency here is covered by real conversation.';
}

/** ": read 42 work items and 18 comment threads" from collect()'s stats, when present. */
function readText(st) {
  if (!st) return '';
  const items = (st.seed ?? 0) + (st.linked ?? 0);
  return `: read ${items} work item${items === 1 ? '' : 's'} and ${st.threads ?? 0} comment thread${st.threads === 1 ? '' : 's'}`;
}

function setCong(v) {
  const el = $('cong');
  if (v == null) { el.textContent = '–'; shownCong = null; return; }
  const to = Math.round(v * 100 + 1e-9);
  if (shownCong == null || reduced() || shownCong === to) { el.textContent = `${to}%`; shownCong = to; return; }
  const from = shownCong;
  const t0 = performance.now();
  shownCong = to;
  const step = (t) => {
    const k = Math.min(1, (t - t0) / 900);
    el.textContent = `${Math.round(from + (to - from) * k)}%`;
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/** Re-renders, then puts keyboard focus back on the same control if it was replaced. */
function keepFocus(fn) {
  const a = document.activeElement;
  const attr = ['team', 'pair', 'toggle', 'bridge', 'ask'].find((k) => a?.dataset?.[k] !== undefined);
  const val = attr ? a.dataset[attr] : null;
  fn();
  if (!attr || document.activeElement === a && a.isConnected) return;
  const sel = (k, v) => `[data-${k}="${globalThis.CSS?.escape ? CSS.escape(v) : v}"]`;
  (document.querySelector(sel(attr, val)) ?? (attr === 'bridge' ? document.querySelector(sel('toggle', val)) : null))?.focus();
}

/** Draws everything; if odd data breaks the drawing, shows the error card instead of half a page. */
function render() {
  try { draw(); } catch (e) { report(e, 'render'); showError(e); }
}

function draw() {
  const d = data;
  if (!d) return;
  $('sample-banner').hidden = !d.sample || EMBED === 'demo';
  setCong(d.requirements ? d.congruence : null);
  const spark = renderSpark(d.requirements ? d.trend : null);
  $('spark').innerHTML = spark.svg;
  $('spark').setAttribute('aria-label', spark.label);
  $('spark').toggleAttribute('hidden', !spark.svg); // an SVG element has no .hidden property
  $('nfault').textContent = d.faultLines.filter((f) => f.risk >= OPEN_RISK).length;
  $('ndeps').textContent = d.requirements;
  $('status').textContent = d.sample
    ? 'Sample data: Northwind Pay, 5 teams, 13 people, 2 agents. Not your Jira.'
    : d.live
      ? `Read ${ago(d.computedAt)} from the demo Jira site, through the Faultline demo account${readText(d.stats)}. Refresh reads it again.`
      : d.scope === 'mine'
        ? `Your open work items and what they depend on, in every space you can see. Computed ${ago(d.computedAt)} as you${readText(d.stats)}${d.cached ? '. Refresh reads it again' : ''}.`
        : `Computed ${ago(d.computedAt)} as you, from what you can see in Jira${readText(d.stats)}${d.cached ? '. Refresh reads it again' : ''}.`;
  $('headline').textContent = headline(d);
  $('notes').innerHTML = (d.notes ?? []).map((n) => `<li>${esc(n)}</li>`).join('');
  $('notes-wrap').hidden = !(d.notes ?? []).length;
  keepFocus(() => { drawMap(); renderFocusChip(); renderFaults(); renderPairs(); });
  renderPlayground();
  if (d.sample) document.dispatchEvent(new CustomEvent('faultline:sample', { detail: { sample, view: d } }));
  else document.dispatchEvent(new CustomEvent('faultline:view', { detail: { view: d } })); // the public site's live sections
}

function drawMap() {
  const s = $('map');
  s.innerHTML = renderMap(data, { layer: ui.layer, focus: ui.focus, width: s.clientWidth || 600, height: s.clientHeight || 360, healed: ui.healed });
  const legend = $('legend-graph');
  if (legend) legend.hidden = !(data?.teamMatrix ?? []).some((c) => c.graph?.some(Boolean));
}

function focusName() {
  if (ui.focus?.team) {
    const c = data.teamMatrix.find((x) => x.teams.includes(ui.focus.team));
    return c ? c.names[c.teams.indexOf(ui.focus.team)] : ui.focus.team;
  }
  const c = data.teamMatrix.find((x) => cellKey(x) === ui.focus?.pair);
  return c ? c.names.join(' ↔ ') : ui.focus?.pair;
}

function renderFocusChip() {
  $('focus-chip').innerHTML = ui.focus
    ? `<button class="fchip" data-clear aria-label="Stop focusing on ${esc(focusName())}">${ui.focus.team ? 'Team' : 'Pair'}: ${esc(focusName())} <span aria-hidden="true">✕</span></button>`
    : '';
}

/** The fault lines the list shows: open ones (risk 30+), in focus, after the filters. */
const visibleFaults = (d) => d.faultLines.filter((f) => inFocus(f, ui.focus) && (ui.showCovered || f.risk >= OPEN_RISK) && (!ui.highOnly || f.risk >= HIGH_RISK));

let spaceKey = null; // from the Forge context, for the summary's title
function summaryTitle() {
  const where = ui.mode === 'sample' ? 'Northwind Pay sample org' : ui.mode === 'mine' ? 'my work' : spaceKey ?? 'this space';
  return `Faultline: ${where}${ui.focus ? ` (${ui.focus.team ? 'team' : 'pair'} ${focusName()})` : ''}`;
}

/** F6: the list as plain text. The text also lands in a textarea, so it can be copied by hand. */
function copySummary() {
  const text = summaryText(data, visibleFaults(data), { title: summaryTitle() });
  $('summary-text').value = text;
  copyText(text, $('summary-text'), 'Summary copied');
}

function renderFaults() {
  const d = data;
  if (!d.requirements) {
    $('faults').innerHTML = d.scope === 'mine'
      ? `<div class="empty"><b>Nothing to coordinate on your work.</b><p>None of the open work items assigned to you blocks, or is blocked by, other work. When one does, it shows up here with who to talk to.</p><button class="btn subtle" id="try-sample">See it on the sample org</button></div>`
      : `<div class="empty"><b>Nothing to coordinate yet.</b><p>Faultline looks at work items in this space that block, or are blocked by, other work. Link work items with "blocks", then press Refresh.</p><button class="btn" id="try-sample">See it on the sample org</button></div>`;
    return;
  }
  const bridges = d.bridges ?? [];
  const bridgeOf = (f) => bridges.find((b) => b.from === f.from && b.to === f.to) ?? null;
  const thread = (f) => (d.sample ? sample.threads[keyOf(f)] ?? [] : []);
  // Open fault lines (risk 30+) always; low-risk ones only with "Show covered and low-risk".
  const faults = visibleFaults(d);
  const healed = bridges.filter((b) => b.status === 'connected')
    .map((b) => (d.covered ?? []).find((c) => c.from === b.from && c.to === b.to)).filter(Boolean)
    .filter((c) => inFocus(c, ui.focus));
  const covered = ui.showCovered ? (d.covered ?? []).filter((c) => inFocus(c, ui.focus) && !healed.includes(c)) : [];
  const rows = [
    ...healed.map((c) => renderHealedRow(c, { expanded: ui.expanded.has(keyOf(c)), bridge: bridgeOf(c), thread: thread(c), sample: d.sample })),
    ...faults.map((f) => renderRow(f, {
      expanded: ui.expanded.has(keyOf(f)), bridge: bridgeOf(f), thread: thread(f), sample: d.sample,
      rovo: rovoOn, highlight: ui.highlight === keyOf(f), busy: ui.busy.has(keyOf(f)),
    })),
    ...covered.map((c) => renderCoveredRow(c, { sample: d.sample })),
  ];
  if (rows.length) { $('faults').innerHTML = rows.join(''); return; }
  const filtered = ui.focus || ui.highOnly;
  $('faults').innerHTML = filtered
    ? `<div class="empty"><b>No fault lines for this filter.</b><p>${ui.focus ? `Nothing risky touches ${esc(focusName())}.` : 'No fault line is high risk.'}</p><button class="btn subtle" id="clear-filters">Show everything</button></div>`
    : (() => {
      const low = d.faultLines.filter((f) => f.risk < OPEN_RISK).length;
      return low
        ? `<div class="empty"><b>No open fault lines.</b><p>${low} low-risk ${low === 1 ? 'dependency is' : 'dependencies are'} hidden: tick "Show covered and low-risk" to see ${low === 1 ? 'it' : 'them'}.</p></div>`
        : `<div class="empty"><b>No fault lines.</b><p>Every dependency ${d.scope === 'mine' ? 'of your work' : 'in this space'} has owners who have talked recently.</p></div>`;
    })();
}

function renderPairs() {
  const rows = data.teamMatrix
    .filter((c) => c.required > 0 && (!ui.focus?.team || cellInFocus(c, ui.focus)))
    .sort((a, b) => (a.coverage ?? 0) - (b.coverage ?? 0));
  $('pairs').innerHTML = rows.length
    ? `<table><thead><tr><th>Teams</th><th class="num">Dependencies</th><th class="num">Covered</th><th>State</th></tr></thead><tbody>${rows.map((c) => {
      const k = cellKey(c);
      return `<tr${ui.focus?.pair === k ? ' class="sel"' : ''}><td><button class="linkish" data-pair="${esc(k)}" aria-pressed="${ui.focus?.pair === k}">${esc(c.names.join(' ↔ '))}</button></td><td class="num">${c.links}</td><td class="num">${pct(c.coverage)}</td><td><span class="chip ${c.gap === 'fault' ? 'stale' : 'connected'}">${c.gap === 'fault' ? 'Fault line' : 'Covered'}</span></td></tr>`;
    }).join('')}</tbody></table>`
    : '<p class="muted">No cross-team dependencies.</p>';
}

// ---------- the sample playground ----------

let pickersFilled = false;
function renderPlayground() {
  const on = ui.mode === 'sample';
  $('playground').hidden = !on;
  if (!on) return;
  if (!pickersFilled) {
    const opts = pg.sampleItems(sample).map((w) => `<option value="${esc(w.key)}">${esc(w.key)} · ${esc(w.summary)}</option>`).join('');
    for (const id of ['pg-from', 'pg-to', 'pg-agent']) $(id).innerHTML = opts;
    $('pg-from').value = 'PLAT-12';
    $('pg-to').value = 'IDN-77';
    $('pg-agent').value = 'PAY-142';
    pickersFilled = true;
  }
  renderAgent();
}

function renderAgent() {
  const key = $('pg-agent').value;
  if (!key) return;
  const v = pg.agentView(sample, key);
  $('pg-term').innerHTML = `<span class="c">&gt; implement ${esc(key)}</span>\n<span class="p">● Faultline · who-to-talk-to</span>(issueKey: "${esc(key)}")\n${esc(JSON.stringify({ consult: v.consult }, null, 2))}\n\n<span class="v">Agent: ${esc(v.verdict)}</span>`;
}

function addLink(e) {
  e.preventDefault();
  const from = $('pg-from').value;
  const to = $('pg-to').value;
  const r = pg.addLink(sample, from, to);
  const t = pg.verdictText(r.verdict);
  const out = $('pg-out');
  out.hidden = false;
  out.className = `verdict ${t.tone}`;
  out.innerHTML = `<p><b>${esc(t.title)}</b></p>${t.body ? `<p>${esc(t.body)}</p>` : ''}${r.verdict.ok ? '<p class="muted small">The map and the list above now include it.</p>' : ''}`;
  if (!r.verdict.ok) return;
  sample = r.state;
  ui.highlight = `${from}>${to}`;
  data = pg.sampleView(sample);
  render();
  announce(t.title);
  setTimeout(() => { ui.highlight = null; }, 2600);
}

function resetSample() {
  epoch++;
  sample = pg.createSample();
  Object.assign(ui, { focus: null, highlight: null, healed: new Set() });
  ui.expanded.clear();
  $('pg-out').hidden = true;
  data = pg.sampleView(sample);
  render();
  announce('The sample org is back to its starting state.');
}

/** Copies text; where the clipboard is blocked (some iframes), selects `el` for Cmd/Ctrl+C. */
async function copyText(text, el, what = 'Copied') {
  try {
    await navigator.clipboard.writeText(text);
    showFlag({ id: 'copied', title: what, type: 'success', isAutoDismiss: true });
  } catch {
    if (el instanceof HTMLTextAreaElement) {
      el.hidden = false;
      el.focus();
      el.select();
    } else {
      const r = document.createRange();
      r.selectNodeContents(el);
      const s = getSelection();
      s.removeAllRanges();
      s.addRange(r);
    }
    showFlag({ id: 'copy', title: 'Text selected: press Cmd+C or Ctrl+C to copy', type: 'info', isAutoDismiss: true });
  }
}
const copyTerm = () => copyText($('pg-term').textContent, $('pg-term'));

// ---------- actions ----------

function announce(msg) {
  $('live').textContent = '';
  setTimeout(() => { $('live').textContent = msg; }, 50);
}

function setFocus(focus) {
  ui.focus = focus;
  hideTip();
  keepFocus(() => { drawMap(); renderFocusChip(); renderFaults(); renderPairs(); });
  if (focus) announce(`Showing only ${focusName()}.`);
}

const sameFocus = (a, b) => (a?.team ?? a?.pair) === (b?.team ?? b?.pair) && !!a?.team === !!b?.team;

function toggleRow(key) {
  if (ui.expanded.has(key)) ui.expanded.delete(key);
  else ui.expanded.add(key);
  keepFocus(renderFaults);
}

const faultCells = (d) => new Set(d.teamMatrix.filter((c) => c.gap === 'fault').map(cellKey));

async function sampleBridge(key) {
  const [from, to] = key.split('>');
  const started = pg.startBridge(sample, from, to);
  if (started.error) return;
  const mine = epoch;
  sample = started.state;
  ui.expanded.add(key);
  data = pg.sampleView(sample);
  render();
  announce(`Bridge opened: Faultline commented on ${from} and ${to}. Waiting for a reply.`);
  await wait(reduced() ? 400 : 1600);
  if (mine !== epoch || ui.mode !== 'sample' || !data) return;
  const done = pg.finishBridge(sample, from, to);
  if (done.state === sample) return;
  const prev = data;
  sample = done.state;
  data = pg.sampleView(sample);
  const before = faultCells(prev);
  const after = faultCells(data);
  ui.healed = new Set([...before].filter((k) => !after.has(k)));
  render();
  setTimeout(() => { ui.healed = new Set(); }, 2000);
  announce(done.healed
    ? `${done.replier} replied, so the owners are talking. Congruence ${pct(prev.congruence)} → ${pct(data.congruence)}.`
    : `${done.replier} replied and owns the conversation. The work stays on the list while an agent owns it.`);
}

async function realBridge(key) {
  const f = data.faultLines.find((x) => keyOf(x) === key);
  if (!f) return;
  ui.busy.add(key);
  keepFocus(renderFaults);
  const res = await invoke('openBridge', { from: f.from, to: f.to }).catch((e) => ({ error: String(e) }));
  ui.busy.delete(key);
  if (res?.error || res?.ok === false) {
    showFlag({ id: `e-${key}`, title: "Couldn't open the bridge", description: res.error ?? res.message, type: 'error', isAutoDismiss: true });
    keepFocus(renderFaults);
    return;
  }
  showFlag({ id: `b-${key}`, title: res.already ? 'Bridge already open' : 'Bridge opened', description: `Commented on ${f.from} and ${f.to}. Faultline checks back in two days.`, type: 'success', isAutoDismiss: true });
  data.bridges = [...(data.bridges ?? []).filter((b) => !(b.from === f.from && b.to === f.to)),
    { from: f.from, to: f.to, status: res.bridge?.status ?? 'open', openedAt: res.bridge?.openedAt ?? new Date().toISOString() }];
  ui.expanded.add(key);
  keepFocus(renderFaults);
  announce(`Bridge opened on ${f.from} and ${f.to}.`);
  document.dispatchEvent(new CustomEvent('faultline:bridge', { detail: { from: f.from, to: f.to } }));
}

function ask(key) {
  const f = data.faultLines.find((x) => keyOf(x) === key);
  if (!f) return;
  const prompt = data.sample
    ? `Using the sample dataset (dataset "sample"), explain the fault line ${f.from} blocks ${f.to} in the Northwind Pay sample org, and what I should do about it.`
    : `Why is ${f.from} blocking ${f.to} a fault line, and what should I do about it?`;
  rovo.open({ ...AGENT, prompt }).catch(() => showFlag({ id: 'rovo', title: 'Rovo is not available on this site', type: 'warning', isAutoDismiss: true }));
}

function setMode(m) {
  if (EMBED === 'demo' && m !== 'sample') return;
  epoch++;
  ui.mode = m;
  ui.focus = null;
  shownCong = null;
  data = null;
  for (const b of document.querySelectorAll('[data-mode]')) b.setAttribute('aria-pressed', String(b.dataset.mode === m));
  $('summary-text').hidden = true;
  $('refresh').hidden = m === 'sample';
  load();
}

// ---------- tooltip ----------

const tip = $('tip');
function showTip(el, x, y) {
  const label = el.getAttribute('aria-label');
  if (!label) return;
  tip.textContent = label.replace(/ (Show only this (pair|team)|Show all teams)\.$/, '');
  tip.hidden = false;
  const fig = $('mapfig').getBoundingClientRect();
  const left = Math.min(x - fig.left + 14, fig.width - tip.offsetWidth - 6);
  const top = Math.min(y - fig.top + 14, fig.height - tip.offsetHeight - 6);
  tip.style.left = `${Math.max(6, left)}px`;
  tip.style.top = `${Math.max(6, top)}px`;
}
function hideTip() { tip.hidden = true; }

const target = (e) => e.target?.closest?.('[data-pair],[data-team]');
$('map').addEventListener('mousemove', (e) => { const t = target(e); if (t) showTip(t, e.clientX, e.clientY); else hideTip(); });
$('map').addEventListener('mouseleave', hideTip);
$('map').addEventListener('focusin', (e) => { const t = target(e); if (!t) return; const r = t.getBoundingClientRect(); showTip(t, r.left + r.width / 2, r.top + r.height / 2); });
$('map').addEventListener('focusout', hideTip);

// ---------- events ----------

document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-team],[data-pair],[data-clear],button,a');
  if (!t || !data && !t.dataset.mode && !['try-sample', 'retry', 'mcp-copy', 'skill-copy'].includes(t.id)) return;
  const d = t.dataset;
  if (d.team !== undefined) { const f = { team: d.team }; setFocus(sameFocus(ui.focus, f) ? null : f); return; }
  if (d.pair !== undefined) { const f = { pair: d.pair }; setFocus(sameFocus(ui.focus, f) ? null : f); return; }
  if (d.clear !== undefined || t.id === 'clear-filters') {
    ui.highOnly = false;
    $('high-only').checked = false;
    setFocus(null);
    return;
  }
  if (d.open) { e.preventDefault(); if (!data?.sample) router.navigate(`/browse/${d.open}`); return; }
  if (d.toggle) { toggleRow(d.toggle); return; }
  if (d.bridge) { if (data.sample) sampleBridge(d.bridge); else realBridge(d.bridge); return; }
  if (d.ask) { ask(d.ask); return; }
  if (d.layer) {
    ui.layer = d.layer;
    for (const b of document.querySelectorAll('[data-layer]')) b.setAttribute('aria-pressed', String(b === t));
    if (data) drawMap();
    return;
  }
  if (d.mode) { setMode(d.mode); return; }
  if (t.id === 'try-sample') { setMode('sample'); return; }
  if (t.id === 'retry') { if (ui.mode === 'sample') { epoch++; sample = pg.createSample(); } load(); return; }
  if (t.id === 'refresh') { load(true); return; }
  if (t.id === 'copy-summary') { copySummary(); return; }
  if (t.id === 'pg-reset') { resetSample(); return; }
  if (t.id === 'pg-copy') { copyTerm(); return; }
  if (t.id === 'mcp-copy') { copyText(MCP_COMMAND, $('mcp-cmd'), 'Command copied'); return; }
  if (t.id === 'skill-copy') copyText(SKILL, $('skill-text'), 'SKILL.md copied');
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { hideTip(); if (ui.focus) setFocus(null); return; }
  const t = e.target;
  if ((e.key === 'Enter' || e.key === ' ') && t?.closest?.('svg') && (t.dataset?.team !== undefined || t.dataset?.pair !== undefined)) {
    e.preventDefault();
    t.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  }
});

$('high-only').addEventListener('change', (e) => { ui.highOnly = e.target.checked; keepFocus(renderFaults); });
$('show-covered').addEventListener('change', (e) => { ui.showCovered = e.target.checked; keepFocus(renderFaults); });
$('add-link').addEventListener('submit', addLink);
$('pg-agent').addEventListener('change', renderAgent);

new ResizeObserver(() => data && drawMap()).observe($('mapfig'));
addEventListener('error', (e) => report(e.error ?? e.message, 'window'));
addEventListener('unhandledrejection', (e) => report(e.reason, 'promise'));
$('build').textContent = `Build ${BUILD}`;
$('mcp-cmd').textContent = MCP_COMMAND;
$('skill-path').textContent = SKILL_PATH;
$('skill-text').value = SKILL;
if (EMBED === 'demo') {
  for (const b of document.querySelectorAll('[data-mode]')) b.closest('.seg').hidden = true;
  $('refresh').hidden = true;
}
// Outside Jira (the public site) "you" would be the site's shared account: no "My work" there.
if (EMBED) document.querySelector('[data-mode="mine"]')?.setAttribute('hidden', '');
view.theme?.enable?.().catch(() => {});
Promise.resolve().then(() => view.getContext?.()).then((c) => { spaceKey = c?.extension?.project?.key ?? null; }).catch(() => {});
rovo.isEnabled().then((on) => { rovoOn = !!on; if (data) keepFocus(renderFaults); }).catch(() => {});
load();
