/**
 * Faultline space page (Custom UI): a console for one Jira space.
 *  - Header: the verdict, four numbers, and the two-layer team map (what blocks what, who talks).
 *  - Triage: the fault lines riskiest first, and a case file for the one selected.
 *  - Ship window: does the work each dependency waits on land before the sprint ends?
 *  - Teams: the team seams and team pairs.
 *  - Agents: the Rovo agent, skills, actions and MCP tools, from the app's own manifest.
 * Modes: "This space" and "My work" (real data via resolvers) and "Sample org" (Northwind Pay,
 * computed here in the browser with the same engine, clearly labelled, with a playground).
 * State, loading and events live here; all markup comes from the shared src/ui modules.
 *
 * The public site runs this same page (<body data-embed="live">) through demo/live-bridge.js, and adds
 * its own pieces through events: faultline:view / faultline:sample (what is on screen),
 * faultline:select (the case file shows a fault line), faultline:bridge, faultline:try (run an action).
 */
import { invoke, view, router, rovo, showFlag } from '@forge/bridge';
import { renderMap, renderSpark, cellKey, cellInFocus } from '../ui/map.js';
import { renderQueueRow, renderCase, FILTERS, briefStats } from '../ui/triage.js';
import { renderRunway } from '../ui/runway.js';
import { renderCapabilities, capabilityGraph, capabilityEdges, related } from '../ui/capabilities.js';
import { renderAgentHero, renderSkills, SKILL_PROMPTS } from '../ui/agentHero.js';
import { renderLoop } from '../ui/loop.js';
import { esc, pct, ago, keyOf, inFocus, summaryText, OPEN_RISK } from '../ui/format.js';
import * as pg from '../ui/playground.js';
import { withTimeout } from '../data/timeout.js';
import { MCP_COMMAND, SKILL_PATH } from '../ui/agents.js';
import SKILL from '../../skills/faultline/SKILL.md';
import MANIFEST from 'virtual:agent-manifest';

const AGENT = { type: 'forge', agentKey: 'faultline-broker', agentName: 'Faultline Broker' };
const EMBED = document.body.dataset.embed ?? null;
/* global __FAULTLINE_BUILD__ */
const BUILD = typeof __FAULTLINE_BUILD__ === 'string' ? __FAULTLINE_BUILD__ : 'local';
const LOAD_MS = 30000; // Forge stops a resolver at 25 s; this is the page's own safety net
const TABS = ['triage', 'ship', 'teams', 'agents'];

const $ = (id) => document.getElementById(id);
/** What the live modes read: one space, or your own work items across spaces ("My work"). */
const scope = () => (ui.mode === 'mine' ? 'your work' : 'this space');
const reduced = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** "Today" for relative dates: the sample org's is fixed. */
const nowOf = (d) => (d?.sample ? Date.parse(pg.DEMO_NOW) : Date.now());

const ui = {
  mode: EMBED === 'demo' ? 'sample' : 'real',
  tab: 'triage',
  layer: 'both',
  focus: null,            // null | { team } | { pair }
  filter: 'all',          // a FILTERS key
  selected: null,         // key of the fault line in the case file
  composing: null,        // key whose bridge composer is open
  busy: new Set(),        // real bridges being opened
  showCovered: false,
  highlight: null,        // key of a just-added dependency
  healed: new Set(),      // team pairs that just turned from fault to covered
  sprint: 'current',      // Ship window
  cap: 'agent',           // Agents: the selected node
};
let data = null;
let sample = pg.createSample();
let epoch = 0;            // bumps on reset and mode switch, so pending sample replies are dropped
let rovoOn = false;
let shownCong = null;
let ticker = null;
let loadSeq = 0;          // each load gets a number; a late answer for an older load is dropped
const ship = new Map();   // `${mode}:${sprint}` -> { view } | { error } | { loading }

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
    for (const id of ['nfault', 'ndeps', 'nhigh', 'nsoon', 'nstarted']) $(id).textContent = '–';
    $('headline').textContent = 'Mapping who depends on whom, and who talks to whom…';
    $('map').innerHTML = '';
    $('pairs').innerHTML = '';
    $('seams').innerHTML = '';
    $('case').innerHTML = '';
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
    if (force) for (const k of [...ship.keys()]) if (k.startsWith(`${mode}:`)) ship.delete(k);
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
  for (const id of ['nfault', 'ndeps', 'nhigh', 'nsoon', 'nstarted']) $(id).textContent = '–';
  $('headline').textContent = ui.mode === 'sample' ? "The sample org couldn't be drawn." : `Faultline couldn't read ${scope()}.`;
  $('status').textContent = '';
  $('map').innerHTML = '';
  $('pairs').innerHTML = '';
  $('seams').innerHTML = '';
  $('case').innerHTML = '';
  $('tabn-triage').textContent = '';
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
  const attr = ['team', 'pair', 'select', 'bridge', 'ask', 'cap', 'filter'].find((k) => a?.dataset?.[k] !== undefined);
  const val = attr ? a.dataset[attr] : null;
  fn();
  if (!attr || document.activeElement === a && a.isConnected) return;
  const sel = (k, v) => `[data-${k}="${globalThis.CSS?.escape ? CSS.escape(v) : v}"]`;
  (document.querySelector(sel(attr, val)) ?? (attr === 'bridge' ? document.querySelector(sel('select', val)) : null))?.focus();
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
  const st = briefStats(d, nowOf(d));
  $('nfault').textContent = st.open;
  $('ndeps').textContent = d.requirements;
  $('nhigh').textContent = st.high;
  $('nsoon').textContent = st.soon;
  $('nstarted').textContent = st.started;
  const closed = healedOf(d).length;
  $('nloops').textContent = closed ? `✓ ${closed} ${closed === 1 ? 'loop' : 'loops'} closed by a bridge` : '';
  $('tabn-triage').textContent = st.open || '';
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
  keepFocus(() => { drawMap(); renderFocusChip(); renderTriage(); renderTeams(); });
  renderPlayground();
  if (ui.tab === 'ship') renderShip();
  if (ui.tab === 'agents') renderLoopPanel();
  if (d.sample) document.dispatchEvent(new CustomEvent('faultline:sample', { detail: { sample, view: d } }));
  else document.dispatchEvent(new CustomEvent('faultline:view', { detail: { view: d } })); // the public site's live sections
}

function drawMap() {
  const s = $('map');
  s.innerHTML = renderMap(data, { layer: ui.layer, focus: ui.focus, width: s.clientWidth || 600, height: s.clientHeight || 330, healed: ui.healed });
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

// ---------- triage ----------

const bridgeOf = (f) => (data?.bridges ?? []).find((b) => b.from === f.from && b.to === f.to) ?? null;
const threadOf = (f) => (data?.sample ? sample.threads[keyOf(f)] ?? [] : []);

/** The fault lines the queue shows: open ones (risk 30+), in focus, after the filter chip. */
function visibleFaults(d) {
  const ctx = { now: nowOf(d), bridgeOf };
  const test = FILTERS[ui.filter]?.test ?? FILTERS.all.test;
  return d.faultLines.filter((f) => inFocus(f, ui.focus) && (ui.showCovered || f.risk >= OPEN_RISK) && test(f, ctx));
}

/**
 * Bridges that worked (the owners talk now, or the accountable human replied): shown green, first.
 * The dependency is usually in `covered`, but a fresh reply can leave it a hair under full coverage,
 * so it is looked up in both lists.
 */
const CLOSED = new Set(['connected', 'looped-in']);
function healedOf(d) {
  return (d.bridges ?? []).filter((b) => CLOSED.has(b.status))
    .map((b) => (d.covered ?? []).find((c) => c.from === b.from && c.to === b.to)
      ?? (b.status === 'connected' ? d.faultLines.find((f) => f.from === b.from && f.to === b.to && f.risk < OPEN_RISK) : null))
    .filter(Boolean);
}

/** Every row in the queue, in order: healed bridges, open fault lines, then (on request) covered work. */
function queueRows(d) {
  const healed = healedOf(d).filter((c) => inFocus(c, ui.focus) && (ui.filter === 'all' || ui.filter === 'bridged'));
  const covered = ui.showCovered && ui.filter === 'all' ? (d.covered ?? []).filter((c) => inFocus(c, ui.focus) && !healed.includes(c)) : [];
  return [
    ...healed.map((f) => ({ f, kind: 'healed' })),
    ...visibleFaults(d).filter((f) => !healed.includes(f)).map((f) => ({ f, kind: 'fault' })),
    ...covered.map((f) => ({ f, kind: 'covered' })),
  ];
}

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

function copyBrief(key) {
  const f = data.faultLines.find((x) => keyOf(x) === key);
  if (!f) return;
  const text = summaryText(data, [f], { title: `${summaryTitle()}: ${f.from} → ${f.to}` });
  $('summary-text').value = text;
  copyText(text, $('summary-text'), 'Brief copied');
}

function renderTriage() {
  const d = data;
  for (const b of document.querySelectorAll('[data-filter]')) b.setAttribute('aria-pressed', String(b.dataset.filter === ui.filter));
  for (const b of document.querySelectorAll('[data-tile]')) b.classList.toggle('on', b.dataset.tile !== 'all' && b.dataset.tile === ui.filter);
  if (!d.requirements) {
    $('case').innerHTML = '';
    $('faults').innerHTML = d.scope === 'mine'
      ? `<div class="empty"><b>Nothing to coordinate on your work.</b><p>None of the open work items assigned to you blocks, or is blocked by, other work. When one does, it shows up here with who to talk to.</p><button class="btn subtle" id="try-sample">See it on the sample org</button></div>`
      : `<div class="empty"><b>Nothing to coordinate yet.</b><p>Faultline looks at work items in this space that block, or are blocked by, other work. Link work items with "blocks", then press Refresh.</p><button class="btn" id="try-sample">See it on the sample org</button></div>`;
    return;
  }
  const rows = queueRows(d);
  if (!rows.some((r) => keyOf(r.f) === ui.selected)) {
    ui.selected = (rows.find((r) => r.kind === 'fault') ?? rows[0])?.f ? keyOf((rows.find((r) => r.kind === 'fault') ?? rows[0]).f) : null;
    ui.composing = null;
  }
  const now = nowOf(d);
  if (rows.length) {
    $('faults').innerHTML = rows.map(({ f, kind }) => renderQueueRow(f, {
      kind, now, selected: keyOf(f) === ui.selected, bridge: bridgeOf(f), highlight: ui.highlight === keyOf(f),
    })).join('');
  } else {
    const filtered = ui.focus || ui.filter !== 'all';
    const low = d.faultLines.filter((f) => f.risk < OPEN_RISK).length;
    $('faults').innerHTML = filtered
      ? `<div class="empty"><b>No fault lines for this filter.</b><p>${ui.focus ? `Nothing risky touches ${esc(focusName())}.` : `No fault line matches "${esc(FILTERS[ui.filter]?.label)}".`}</p><button class="btn subtle" id="clear-filters">Show everything</button></div>`
      : low
        ? `<div class="empty"><b>No open fault lines.</b><p>${low} low-risk ${low === 1 ? 'dependency is' : 'dependencies are'} hidden: tick "Show covered and low-risk" to see ${low === 1 ? 'it' : 'them'}.</p></div>`
        : `<div class="empty"><b>No fault lines.</b><p>Every dependency ${d.scope === 'mine' ? 'of your work' : 'in this space'} has owners who have talked recently.</p></div>`;
  }
  renderCaseFile(rows);
}

function renderCaseFile(rows = queueRows(data)) {
  const row = rows.find((r) => keyOf(r.f) === ui.selected);
  if (!row) { $('case').innerHTML = ''; return; }
  const k = keyOf(row.f);
  $('case').innerHTML = renderCase(row.f, {
    kind: row.kind, bridge: bridgeOf(row.f), thread: threadOf(row.f), sample: !!data.sample, now: nowOf(data),
    rovo: rovoOn && row.kind === 'fault', busy: ui.busy.has(k), composing: ui.composing === k,
  });
  document.dispatchEvent(new CustomEvent('faultline:select', { detail: { fault: row.f, kind: row.kind, sample: !!data.sample } }));
}

function select(key, { scroll = false } = {}) {
  if (!key || key === ui.selected) return;
  ui.selected = key;
  if (ui.composing !== key) ui.composing = null;
  for (const el of document.querySelectorAll('#faults .fl')) {
    const on = el.dataset.key === key;
    el.classList.toggle('sel', on);
    el.querySelector('[data-select]')?.setAttribute('aria-pressed', String(on));
  }
  renderCaseFile();
  if (scroll && globalThis.matchMedia?.('(max-width: 900px)').matches) $('case').scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'start' });
}

/** j/k: the next or previous row in the queue. */
function step(dir) {
  const keys = [...document.querySelectorAll('#faults .fl')].map((el) => el.dataset.key);
  if (!keys.length) return;
  const i = keys.indexOf(ui.selected);
  const next = keys[Math.max(0, Math.min(keys.length - 1, (i < 0 ? 0 : i + dir)))];
  select(next);
  document.querySelector(`[data-select="${CSS.escape(next)}"]`)?.focus();
}

// ---------- teams ----------

function renderTeams() {
  const rows = data.teamMatrix
    .filter((c) => c.required > 0 && (!ui.focus?.team || cellInFocus(c, ui.focus)))
    .sort((a, b) => (a.coverage ?? 0) - (b.coverage ?? 0));
  $('pairs').innerHTML = rows.length
    ? `<table><thead><tr><th>Teams</th><th class="num">Dependencies</th><th class="num">Covered</th><th>State</th></tr></thead><tbody>${rows.map((c) => {
      const k = cellKey(c);
      return `<tr${ui.focus?.pair === k ? ' class="sel"' : ''}><td><button class="linkish" data-pair="${esc(k)}" aria-pressed="${ui.focus?.pair === k}">${esc(c.names.join(' ↔ '))}</button></td><td class="num">${c.links}</td><td class="num">${pct(c.coverage)}</td><td><span class="chip ${c.gap === 'fault' ? 'stale' : 'connected'}">${c.gap === 'fault' ? 'Fault line' : 'Covered'}</span></td></tr>`;
    }).join('')}</tbody></table>`
    : '<p class="muted">No cross-team dependencies.</p>';
  // Seams: where teams need each other most and talk least (the same order as the Broker's teamSeams).
  const seams = data.teamMatrix.filter((c) => c.gap === 'fault')
    .map((c) => ({ c, open: c.required * (1 - (c.coverage ?? 0)) }))
    .sort((x, y) => y.open - x.open || y.c.links - x.c.links).slice(0, 3);
  $('seams').innerHTML = seams.length
    ? seams.map(({ c }, i) => `<button type="button" class="seam linkish-card" data-pair="${esc(cellKey(c))}"><span class="kicker">Seam ${i + 1}</span><b>${esc(c.names.join(' ↔ '))}</b><span class="bigpct">${pct(c.coverage)}</span><span class="muted small"> covered by talk · ${c.links} ${c.links === 1 ? 'dependency' : 'dependencies'}</span></button>`).join('')
    : '<p class="muted">No team seams: every pair of teams that depends on each other also talks.</p>';
}

// ---------- ship window ----------

async function renderShip() {
  const d = data;
  const el = $('runway');
  for (const b of document.querySelectorAll('[data-sprint]')) {
    b.setAttribute('aria-pressed', String(b.dataset.sprint === ui.sprint));
    b.disabled = !d || !!d.sample || ui.mode === 'mine';
  }
  if (!d) { el.innerHTML = ''; return; }
  const where = d.sample ? 'the sample org' : ui.mode === 'mine' ? 'your work' : spaceKey ?? d.live?.space ?? 'this space';
  if (d.sample || ui.mode === 'mine') {
    // No sprint filter here: the sample's work has no sprints, and My work spans many boards.
    el.innerHTML = `${renderRunway(d, { now: nowOf(d), scope: where, healed: healedOf(d) })}<p class="muted small">${d.sample ? 'The sample org has no sprints, so this shows each dependency against its own deadline.' : 'My work spans boards, so this shows each dependency against its own deadline.'}</p>`;
    return;
  }
  const k = `${ui.mode}:${ui.sprint}`;
  const got = ship.get(k);
  if (got?.view) {
    const w = got.view.window;
    // No sprint to measure against: still show each dependency against its own deadline.
    el.innerHTML = w?.sprint && w.sprint !== 'backlog' && !(w.sprints ?? []).length
      ? `<p class="rw-sum">No ${w.sprint === 'next' ? 'planned' : 'active'} sprint in ${esc(where)}, so here is each open fault line against its own deadline.</p>${renderRunway(d, { now: Date.now(), scope: where, healed: healedOf(d) }).replace(/^<p class="rw-sum">[\s\S]*?<\/p>/, '')}`
      : renderRunway(got.view, { now: Date.now(), scope: where, healed: healedOf(got.view) });
    return;
  }
  if (got?.error) {
    el.innerHTML = `<div class="empty err" role="alert"><b>Couldn't read the sprint.</b><p>${esc(got.error)}</p><button class="btn" data-ship-retry>Try again</button></div>`;
    return;
  }
  el.innerHTML = '<p class="muted">Reading the sprint from Jira…</p><div class="skel"></div><div class="skel"></div>';
  if (got?.loading) return;
  ship.set(k, { loading: true });
  const res = await withTimeout(invoke('projectFaults', { sprint: ui.sprint }), LOAD_MS, 'Reading the sprint').catch((e) => ({ error: failText(e) }));
  ship.set(k, res && !res.error ? { view: res } : { error: res?.error ?? 'No answer from Faultline.' });
  if (ui.tab === 'ship' && `${ui.mode}:${ui.sprint}` === k) renderShip();
}

// ---------- agents ----------

const GRAPH = capabilityGraph(MANIFEST);
const EDGES = capabilityEdges(GRAPH);

function renderAgents() {
  if (!$('agent-hero').innerHTML) {
    $('agent-hero').innerHTML = renderAgentHero(MANIFEST);
    $('skills').innerHTML = renderSkills(MANIFEST);
  }
  renderCaps();
  renderLoopPanel();
}

function renderCaps() {
  $('caps').innerHTML = renderCapabilities(MANIFEST, { selected: ui.cap, site: EMBED === 'live' });
  requestAnimationFrame(drawWires);
}

function renderLoopPanel() {
  const where = data?.sample ? 'the sample org' : ui.mode === 'mine' ? 'your work' : spaceKey ?? data?.live?.space ?? 'this space';
  $('loop').innerHTML = data ? renderLoop(data.bridges ?? [], { sample: !!data.sample, scope: where, now: nowOf(data) }) : '<div class="skel"></div>';
}

/** Draws the "uses" links between the columns of the agent diagram (attributes only, CSP-safe). */
function drawWires() {
  const g = document.querySelector('#caps .cap-graph');
  const svg = g?.querySelector('.cap-wires');
  if (!svg) return;
  const box = g.getBoundingClientRect();
  if (box.width < 40 || box.height < 40) return; // the tab is hidden
  const sel = GRAPH.has(ui.cap) ? ui.cap : 'agent';
  const lit = related(GRAPH, sel);
  const rect = (id) => g.querySelector(`[data-cap="${CSS.escape(id)}"]`)?.getBoundingClientRect();
  const r = (n) => Math.round(n * 10) / 10;
  const paths = [];
  for (const e of EDGES) {
    const a = rect(e.from);
    const b = rect(e.to);
    if (!a || !b || a.right > b.left - 6) continue; // same column (or stacked on a phone): no wire
    const x1 = a.right - box.left;
    const y1 = a.top + a.height / 2 - box.top;
    const x2 = b.left - box.left;
    const y2 = b.top + b.height / 2 - box.top;
    const dx = (x2 - x1) / 2;
    // Lit: the selected node's own links, plus who reaches it (so the path in is visible too).
    const on = e.from === sel || e.to === sel || (e.from.startsWith('caller:') && lit.has(e.to) && lit.has(e.from) && GRAPH.get(sel)?.kind !== 'action');
    paths.push(`<path class="wire${on ? ' lit' : ''}" d="M${r(x1)} ${r(y1)} C${r(x1 + dx)} ${r(y1)} ${r(x2 - dx)} ${r(y2)} ${r(x2)} ${r(y2)}"/>`);
  }
  svg.setAttribute('viewBox', `0 0 ${r(box.width)} ${r(box.height)}`);
  svg.setAttribute('width', r(box.width));
  svg.setAttribute('height', r(box.height));
  // Lit wires last, so they draw on top.
  svg.innerHTML = paths.filter((p) => !p.includes(' lit')).join('') + paths.filter((p) => p.includes(' lit')).join('');
}

/** A skill's "Try it": its typical question to the Broker; open-a-bridge drafts one in Triage. */
function trySkill(key) {
  const space = spaceKey ?? data?.live?.space ?? 'this space';
  const open = (data?.faultLines ?? []).filter((f) => f.risk >= OPEN_RISK && !bridgeOf(f));
  const top = open[0] ?? data?.faultLines?.[0];
  if (key === 'open-a-bridge') {
    if (!data || !top) { askRovo('Open a bridge on my riskiest dependency'); return; }
    setTab('triage');
    select(keyOf(top));
    bridge(keyOf(top));
    $('view-triage').scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'start' });
    return;
  }
  const item = top ? [top.to, top.from].find((k) => !data?.live || k.startsWith(`${space}-`)) ?? top.to : 'this work item';
  if (data?.sample) {
    // The sample org has no sprints: its review question is about the whole org.
    askRovo(key === 'review-sprint-coordination'
      ? 'Using the sample dataset, where are the fault lines in the sample org, riskiest first?'
      : `Using the sample dataset, who should I talk to before I start ${item}?`);
    return;
  }
  askRovo((SKILL_PROMPTS[key] ?? 'What can Faultline do here?').replace('{space}', space).replace('{key}', item));
}

// ---------- tabs ----------

function setTab(tab, { focus = false } = {}) {
  if (!TABS.includes(tab)) return;
  ui.tab = tab;
  for (const t of TABS) {
    const b = $(`tab-${t}`);
    b.setAttribute('aria-selected', String(t === tab));
    b.tabIndex = t === tab ? 0 : -1;
    $(`view-${t}`).hidden = t !== tab;
  }
  if (focus) $(`tab-${tab}`).focus();
  if (tab === 'ship') renderShip();
  if (tab === 'agents') renderAgents();
  if (EMBED === 'live') history.replaceState(null, '', `${location.pathname}${location.search}#/${tab}`);
  document.dispatchEvent(new CustomEvent('faultline:tab', { detail: { tab } }));
}

// ---------- the sample playground ----------

let pickersFilled = false;
function renderPlayground() {
  const on = ui.mode === 'sample';
  $('playground').hidden = !on;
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
  $('pg-term').innerHTML = `<span class="c">&gt; implement ${esc(key)}</span>\n<span class="p">● Faultline · who-to-talk-to</span>(issueKey: "${esc(key)}", dataset: "sample")\n${esc(JSON.stringify({ consult: v.consult }, null, 2))}\n\n<span class="v">Agent: ${esc(v.verdict)}</span>`;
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
  out.innerHTML = `<p><b>${esc(t.title)}</b></p>${t.body ? `<p>${esc(t.body)}</p>` : ''}${r.verdict.ok ? '<p class="muted small">The map and the queue now include it.</p>' : ''}`;
  if (!r.verdict.ok) return;
  sample = r.state;
  ui.highlight = `${from}>${to}`;
  ui.selected = `${from}>${to}`;
  ui.filter = 'all';
  data = pg.sampleView(sample);
  render();
  announce(t.title);
  setTimeout(() => { ui.highlight = null; }, 2600);
}

function resetSample() {
  epoch++;
  sample = pg.createSample();
  Object.assign(ui, { focus: null, highlight: null, healed: new Set(), selected: null, composing: null, filter: 'all' });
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
  keepFocus(() => { drawMap(); renderFocusChip(); renderTriage(); renderTeams(); });
  if (focus) announce(`Showing only ${focusName()}.`);
}

function setFilter(f) {
  ui.filter = FILTERS[f] ? f : 'all';
  if (ui.tab !== 'triage') setTab('triage');
  keepFocus(renderTriage);
}

const sameFocus = (a, b) => (a?.team ?? a?.pair) === (b?.team ?? b?.pair) && !!a?.team === !!b?.team;

const faultCells = (d) => new Set(d.teamMatrix.filter((c) => c.gap === 'fault').map(cellKey));

async function sampleBridge(key) {
  const [from, to] = key.split('>');
  const started = pg.startBridge(sample, from, to);
  if (started.error) return;
  const mine = epoch;
  sample = started.state;
  ui.selected = key;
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

async function realBridge(key, agenda = '') {
  const f = data.faultLines.find((x) => keyOf(x) === key);
  if (!f) return;
  ui.busy.add(key);
  keepFocus(() => renderCaseFile());
  const res = await invoke('openBridge', { from: f.from, to: f.to, ...(agenda ? { agenda } : {}) }).catch((e) => ({ error: String(e) }));
  ui.busy.delete(key);
  if (res?.error || res?.ok === false) {
    showFlag({ id: `e-${key}`, title: "Couldn't open the bridge", description: res.error ?? res.message, type: 'error', isAutoDismiss: true });
    keepFocus(() => renderCaseFile());
    return;
  }
  ui.composing = null;
  showFlag({ id: `b-${key}`, title: res.already ? 'Bridge already open' : 'Bridge opened', description: `Commented on ${f.from} and ${f.to}. Faultline checks back in two days.`, type: 'success', isAutoDismiss: true });
  data.bridges = [...(data.bridges ?? []).filter((b) => !(b.from === f.from && b.to === f.to)),
    { from: f.from, to: f.to, status: res.bridge?.status ?? 'open', openedAt: res.bridge?.openedAt ?? new Date().toISOString(), ...(res.bridge?.agenda ?? agenda ? { agenda: res.bridge?.agenda ?? agenda } : {}) }];
  keepFocus(renderTriage);
  renderLoopPanel();
  announce(`Bridge opened on ${f.from} and ${f.to}.`);
  document.dispatchEvent(new CustomEvent('faultline:bridge', { detail: { from: f.from, to: f.to } }));
}

/** "Open a bridge": in the sample it runs at once; on real data it opens the composer first. */
function bridge(key) {
  if (!data) return;
  if (data.sample) { sampleBridge(key); return; }
  if (bridgeOf({ from: key.split('>')[0], to: key.split('>')[1] })) return;
  if (ui.selected !== key) select(key);
  ui.composing = key;
  renderCaseFile();
  document.querySelector(`[data-composer="${CSS.escape(key)}"] input`)?.focus();
}

function post(key) {
  const form = document.querySelector(`[data-composer="${CSS.escape(key)}"]`);
  const agenda = String(form?.querySelector('input[name=agenda]')?.value ?? '').trim().slice(0, 200);
  realBridge(key, agenda);
}

function askRovo(prompt) {
  rovo.open({ ...AGENT, prompt }).catch(() => showFlag({ id: 'rovo', title: 'Rovo is not available on this site', type: 'warning', isAutoDismiss: true }));
}

function ask(key) {
  const f = data.faultLines.find((x) => keyOf(x) === key);
  if (!f) return;
  askRovo(data.sample
    ? `Using the sample dataset (dataset "sample"), explain the fault line ${f.from} blocks ${f.to} in the Northwind Pay sample org, and what I should do about it.`
    : `Why is ${f.from} blocking ${f.to} a fault line, and what should I do about it?`);
}

function setMode(m) {
  if (EMBED === 'demo' && m !== 'sample') return;
  epoch++;
  ui.mode = m;
  ui.focus = null;
  ui.selected = null;
  ui.composing = null;
  ui.filter = 'all';
  shownCong = null;
  data = null;
  for (const b of document.querySelectorAll('[data-mode]')) b.setAttribute('aria-pressed', String(b.dataset.mode === m));
  $('summary-text').hidden = true;
  $('refresh').hidden = m === 'sample';
  if (ui.tab === 'ship') $('runway').innerHTML = '';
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

const ALWAYS = ['try-sample', 'retry', 'mcp-copy', 'skill-copy', 'pg-copy'];
document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-team],[data-pair],[data-clear],[data-tab],[data-cap],button,a');
  if (!t) return;
  const d = t.dataset;
  // Navigation and the agent surface work before any data arrives.
  if (d.tab) { setTab(d.tab); return; }
  if (d.cap !== undefined) { ui.cap = d.cap; keepFocus(renderCaps); return; }
  if (d.skillTry !== undefined) { trySkill(d.skillTry); return; }
  if (d.askBroker !== undefined) { askRovo(ui.mode === 'sample' ? 'Using the sample dataset, show me the sample org\'s riskiest fault line.' : 'Which of my dependencies need a conversation?'); return; }
  if (d.agentOwned !== undefined) { askRovo('Using the sample dataset, who do I need to talk to before I start PLAT-12 in the sample org?'); return; }
  if (d.try !== undefined) { document.dispatchEvent(new CustomEvent('faultline:try', { detail: { action: d.try } })); return; }
  if (d.mode) { setMode(d.mode); return; }
  if (t.id === 'mcp-copy') { copyText(MCP_COMMAND, $('mcp-cmd'), 'Command copied'); return; }
  if (t.id === 'skill-copy') { copyText(SKILL, $('skill-text'), 'SKILL.md copied'); return; }
  if (t.id === 'pg-copy') { copyTerm(); return; }
  if (!data && !ALWAYS.includes(t.id)) return;
  if (d.team !== undefined) { const f = { team: d.team }; setFocus(sameFocus(ui.focus, f) ? null : f); return; }
  if (d.pair !== undefined) { const f = { pair: d.pair }; setFocus(sameFocus(ui.focus, f) ? null : f); if (ui.focus && ui.tab === 'teams') setTab('triage'); return; }
  if (d.clear !== undefined || t.id === 'clear-filters') { ui.filter = 'all'; setFocus(null); return; }
  if (d.open) { e.preventDefault(); if (!data?.sample) router.navigate(`/browse/${d.open}`); return; }
  if (d.select) { if (d.tabTo) setTab(d.tabTo); select(d.select, { scroll: true }); return; }
  if (d.filter) { setFilter(d.filter); return; }
  if (d.tile) { setFilter(d.tile); return; }
  if (d.bridge) { bridge(d.bridge); return; }
  if (d.post) { e.preventDefault(); post(d.post); return; }
  if (d.cancel) { ui.composing = null; renderCaseFile(); document.querySelector(`[data-bridge="${CSS.escape(d.cancel)}"]`)?.focus(); return; }
  if (d.brief) { copyBrief(d.brief); return; }
  if (d.ask) { ask(d.ask); return; }
  if (d.sprint) { ui.sprint = d.sprint; renderShip(); return; }
  if (d.shipRetry !== undefined) { ship.delete(`${ui.mode}:${ui.sprint}`); renderShip(); return; }
  if (d.layer) {
    ui.layer = d.layer;
    for (const b of document.querySelectorAll('[data-layer]')) b.setAttribute('aria-pressed', String(b === t));
    if (data) drawMap();
    return;
  }
  if (t.id === 'try-sample') { setMode('sample'); return; }
  if (t.id === 'retry') { if (ui.mode === 'sample') { epoch++; sample = pg.createSample(); } load(); return; }
  if (t.id === 'refresh') { load(true); return; }
  if (t.id === 'copy-summary') { copySummary(); return; }
  if (t.id === 'pg-reset') resetSample();
});

document.addEventListener('submit', (e) => {
  const form = e.target.closest?.('[data-composer]');
  if (!form) return;
  e.preventDefault();
  post(form.dataset.composer);
});

const typing = (t) => /^(INPUT|SELECT|TEXTAREA)$/.test(t?.tagName ?? '') || t?.isContentEditable;
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    hideTip();
    if (ui.composing) { ui.composing = null; renderCaseFile(); return; }
    if (ui.focus) setFocus(null);
    return;
  }
  const t = e.target;
  if ((e.key === 'Enter' || e.key === ' ') && t?.closest?.('svg') && (t.dataset?.team !== undefined || t.dataset?.pair !== undefined)) {
    e.preventDefault();
    t.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    return;
  }
  if (t?.getAttribute?.('role') === 'tab' && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
    e.preventDefault();
    const i = TABS.indexOf(ui.tab);
    setTab(TABS[(i + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length], { focus: true });
    return;
  }
  if (typing(t) || e.metaKey || e.ctrlKey || e.altKey || !data || ui.tab !== 'triage') return;
  if (e.key === 'j' || e.key === 'ArrowDown' && t?.closest?.('#faults')) { e.preventDefault(); step(1); return; }
  if (e.key === 'k' || e.key === 'ArrowUp' && t?.closest?.('#faults')) { e.preventDefault(); step(-1); return; }
  const sel = ui.selected && data.faultLines.find((f) => keyOf(f) === ui.selected);
  if (e.key === 'b' && sel && !bridgeOf(sel)) { e.preventDefault(); bridge(ui.selected); return; }
  if (e.key === 'a' && sel && rovoOn) { e.preventDefault(); ask(ui.selected); }
});

$('show-covered').addEventListener('change', (e) => { ui.showCovered = e.target.checked; keepFocus(renderTriage); });
$('add-link').addEventListener('submit', addLink);
$('pg-agent').addEventListener('change', renderAgent);

new ResizeObserver(() => data && drawMap()).observe($('mapfig'));
new ResizeObserver(() => { if (ui.tab === 'agents') drawWires(); }).observe($('caps'));
addEventListener('error', (e) => report(e.error ?? e.message, 'window'));
addEventListener('unhandledrejection', (e) => report(e.reason, 'promise'));
$('build').textContent = `Build ${BUILD}`;
$('mcp-cmd').textContent = MCP_COMMAND;
$('skill-path').textContent = SKILL_PATH;
$('skill-text').value = SKILL;
$('manifest-excerpt').textContent = MANIFEST?.excerpt ?? '';
renderPlayground();
renderAgents();
if (EMBED === 'demo') {
  for (const b of document.querySelectorAll('[data-mode]')) b.closest('.seg').hidden = true;
  $('refresh').hidden = true;
}
// Outside Jira (the public site) "you" would be the site's shared account: no "My work" there.
if (EMBED) document.querySelector('[data-mode="mine"]')?.setAttribute('hidden', '');
// The public site can deep-link a view: #/agents, #/ship, … (on load and when the hash changes)
const routeOf = () => /^#\/(\w+)/.exec(location.hash)?.[1];
if (EMBED && TABS.includes(routeOf())) setTab(routeOf());
if (EMBED) addEventListener('hashchange', () => { const r = routeOf(); if (TABS.includes(r) && r !== ui.tab) setTab(r); });
view.theme?.enable?.().catch(() => {});
Promise.resolve().then(() => view.getContext?.()).then((c) => { spaceKey = c?.extension?.project?.key ?? null; }).catch(() => {});
rovo.isEnabled().then((on) => { rovoOn = !!on; if (data) keepFocus(() => renderCaseFile()); }).catch(() => {});
load();
