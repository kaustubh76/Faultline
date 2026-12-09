/**
 * Faultline space page (Custom UI): the two-layer map inside Jira.
 * Two modes: "This space" (real data via resolvers) and "Sample org" (the Northwind Pay org,
 * computed right here in the browser with the same engine, clearly labelled).
 */
import { invoke, view, router, rovo, showFlag } from '@forge/bridge';
import { analyse } from '../engine/faultline.js';
import { demoSnapshot, DEMO_NOW } from '../engine/scenario.js';
import { maybeProbe } from './probe.js';

const AGENT = { type: 'forge', agentKey: 'faultline-broker', agentName: 'Faultline Broker' };
const STATE = { gap: 'Not talking', 'agent-owned': 'Agent-owned', unowned: 'Unowned', 'via-broker': 'Only via a bridge' };
const BRIDGE = { open: 'Bridge open', nudged: 'Nudged bridge person', connected: 'Connected', stale: 'Bridge went quiet' };

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const riskClass = (r) => (r >= 70 ? 'hi' : r >= 35 ? 'mid' : 'lo');

let mode = 'real';
let layer = 'both';
let data = null;
let sample = { snap: demoSnapshot(), bridged: new Set() };
let rovoOn = false;

function sampleView() {
  const snap = sample.snap;
  const r = analyse(snap, { now: DEMO_NOW });
  const name = new Map(snap.people.map((p) => [p.id, p.name]));
  const team = new Map(snap.teams.map((t) => [t.id, t.name]));
  return {
    congruence: r.congruence,
    requirements: r.requirements.length,
    faultLines: r.faultLines.map((f) => ({
      from: f.from, to: f.to, state: f.state, risk: f.risk, due: f.due, crossTeam: f.crossTeam,
      fromTeam: team.get(f.fromTeam), toTeam: team.get(f.toTeam),
      owners: [name.get(f.a), name.get(f.b)], bridge: f.broker ? name.get(f.broker.id) : null,
      steward: f.steward ? name.get(f.steward.id) : null, explanation: f.explanation,
    })),
    teamMatrix: r.teamMatrix.map((c) => ({ ...c, names: c.teams.map((t) => team.get(t)) })),
    bridges: [...sample.bridged].map((k) => { const [from, to] = k.split('>'); return { from, to, status: 'connected' }; }),
    notes: [],
    computedAt: DEMO_NOW,
    sample: true,
  };
}

async function load(force = false) {
  $('status').textContent = mode === 'sample' ? '' : 'Reading the work map and the talk map…';
  $('main').setAttribute('aria-busy', 'true');
  try {
    data = mode === 'sample' ? sampleView() : await invoke('projectFaults', { force });
    if (data.error) throw new Error(data.error);
    render();
  } catch (e) {
    $('status').textContent = '';
    $('faults').innerHTML = `<div class="empty"><b>Couldn't load Faultline.</b><p>${esc(e.message)}</p><button class="btn" id="try-sample">See it on the sample org</button></div>`;
    $('try-sample')?.addEventListener('click', () => setMode('sample'));
  } finally {
    $('main').setAttribute('aria-busy', 'false');
  }
}

function ago(iso) {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
}

function render() {
  const d = data;
  $('sample-banner').hidden = !d.sample;
  $('cong').textContent = d.requirements ? `${Math.round(d.congruence * 100)}%` : '–';
  const open = d.faultLines.filter((f) => f.risk >= 30);
  $('nfault').textContent = open.length;
  $('ndeps').textContent = d.requirements;
  $('status').textContent = d.sample ? 'Sample data: Northwind Pay, 5 teams, 13 people, 2 agents. Not your Jira.'
    : `Computed ${ago(d.computedAt)}${d.cached ? ' · refreshing in the background' : ''}.`;
  const top = d.faultLines.find((f) => f.state === 'gap' && f.crossTeam);
  $('headline').textContent = !d.requirements ? 'No open dependencies in this space yet.'
    : top ? `${top.toTeam} is blocked by ${top.fromTeam}, and the two owners haven't been in touch in 90 days.`
    : 'Every dependency here is covered by real conversation.';
  $('notes').innerHTML = (d.notes ?? []).map((n) => `<li>${esc(n)}</li>`).join('');
  $('notes-wrap').hidden = !(d.notes ?? []).length;
  drawMap();
  renderFaults();
  renderPairs();
}

function bridgeOf(f) {
  return (data.bridges ?? []).find((b) => b.from === f.from && b.to === f.to);
}

function renderFaults() {
  const d = data;
  if (!d.requirements) {
    $('faults').innerHTML = `<div class="empty"><b>Nothing to coordinate yet.</b><p>Faultline looks at work items in this space that block, or are blocked by, other work. Link work items with "blocks" and they appear here within the hour, or right away with Refresh.</p><button class="btn" id="try-sample">See it on the sample org</button></div>`;
    $('try-sample').addEventListener('click', () => setMode('sample'));
    return;
  }
  if (!d.faultLines.length) {
    $('faults').innerHTML = '<div class="empty"><b>No fault lines.</b><p>Every dependency in this space has owners who have talked recently.</p></div>';
    return;
  }
  $('faults').innerHTML = d.faultLines.map((f, i) => {
    const b = bridgeOf(f);
    const label = f.bridge ? `Open a bridge via ${esc(f.bridge)}` : f.steward ? `Loop in ${esc(f.steward)}` : 'Open a bridge';
    return `<article class="fl">
      <div class="risk ${riskClass(f.risk)}" aria-label="Risk ${f.risk} of 100">${f.risk}</div>
      <div class="body">
        <h3><a href="#" data-open="${esc(f.from)}">${esc(f.from)}</a> blocks <a href="#" data-open="${esc(f.to)}">${esc(f.to)}</a></h3>
        <p class="meta">${esc(f.fromTeam)} → ${esc(f.toTeam)} · ${esc(STATE[f.state] ?? f.state)}${f.due ? ` · first due ${esc(f.due)}` : ''}</p>
        <p>${esc(f.explanation)}</p>
        <div class="actions">
          ${b ? `<span class="chip ${b.status}">${esc(BRIDGE[b.status] ?? b.status)}</span>` : `<button class="btn" data-bridge="${i}">${label}</button>`}
          ${rovoOn || d.sample ? `<button class="btn subtle" data-ask="${i}">Ask the Broker</button>` : ''}
        </div>
      </div>
    </article>`;
  }).join('');
}

function renderPairs() {
  const rows = data.teamMatrix.filter((c) => c.required > 0).sort((a, b) => (a.coverage ?? 0) - (b.coverage ?? 0));
  $('pairs').innerHTML = rows.length ? `<table><thead><tr><th>Teams</th><th class="num">Dependencies</th><th class="num">Covered</th><th>State</th></tr></thead><tbody>${rows.map((c) =>
    `<tr><td>${esc(c.names.join(' ↔ '))}</td><td class="num">${c.links}</td><td class="num">${Math.round((c.coverage ?? 0) * 100)}%</td><td><span class="chip ${c.gap === 'fault' ? 'stale' : 'connected'}">${c.gap === 'fault' ? 'Fault line' : 'Covered'}</span></td></tr>`).join('')}</tbody></table>` : '';
}

function drawMap() {
  const s = $('map');
  const W = s.clientWidth || 600, H = s.clientHeight || 380;
  const cells = data.teamMatrix;
  const weight = new Map();
  for (const c of cells) for (const t of c.teams) weight.set(t, (weight.get(t) ?? 0) + c.required + c.actual / 10);
  const teams = [...weight.keys()].sort((a, b) => weight.get(b) - weight.get(a)).slice(0, 10);
  const label = new Map();
  for (const c of cells) c.teams.forEach((t, i) => label.set(t, c.names[i]));
  if (!teams.length) { s.innerHTML = `<text x="${W / 2}" y="${H / 2}" text-anchor="middle" class="muted">No cross-team dependencies to map.</text>`; return; }
  const nr = W < 460 ? 34 : 42, cx = W / 2, cy = H / 2, R = Math.max(40, Math.min(W, H) / 2 - nr - 14);
  const pos = {};
  teams.forEach((t, i) => { const a = -Math.PI / 2 + (i * 2 * Math.PI) / teams.length; pos[t] = [cx + R * Math.cos(a), cy + R * Math.sin(a)]; });
  const bend = (x1, y1, x2, y2, k) => { const mx = (x1 + x2) / 2, my = (y1 + y2) / 2, dx = x2 - x1, dy = y2 - y1; return `M${x1} ${y1} Q${mx - dy * k} ${my + dx * k} ${x2} ${y2}`; };
  let g = '';
  const shown = cells.filter((c) => pos[c.teams[0]] && pos[c.teams[1]]);
  if (layer !== 'deps') for (const c of shown) {
    if (c.actual < 0.5) continue;
    const [x1, y1] = pos[c.teams[0]], [x2, y2] = pos[c.teams[1]];
    g += `<path d="${bend(x1, y1, x2, y2, -0.12)}" class="talk" stroke-width="${Math.min(14, 2 + Math.log2(1 + c.actual) * 2.2)}"/>`;
  }
  if (layer !== 'talk') for (const c of shown) {
    if (!c.required) continue;
    const [x1, y1] = pos[c.teams[0]], [x2, y2] = pos[c.teams[1]];
    g += `<path d="${bend(x1, y1, x2, y2, 0.12)}" class="${c.gap === 'fault' ? 'dep fault' : 'dep ok'}" stroke-width="${Math.min(10, 2 + c.required * 1.2)}"><title>${esc(c.names.join(' ↔ '))}: ${c.links} dependencies, ${Math.round((c.coverage ?? 0) * 100)}% covered</title></path>`;
  }
  for (const t of teams) {
    const [x, y] = pos[t];
    const name = String(label.get(t) ?? t);
    g += `<circle cx="${x}" cy="${y}" r="${nr}" class="node"/><text x="${x}" y="${y + 4}" text-anchor="middle" class="nodelabel">${esc(name.length > 13 ? name.slice(0, 12) + '…' : name)}</text>`;
  }
  s.innerHTML = g;
}

async function openBridge(i) {
  const f = data.faultLines[i];
  if (data.sample) {
    const snap = sample.snap;
    const keyA = snap.workItems.find((w) => w.key === f.from)?.assignee;
    const keyB = snap.workItems.find((w) => w.key === f.to)?.assignee;
    sample.snap = { ...snap, interactions: [...snap.interactions, { a: keyA, b: keyB, channel: 'meeting', at: DEMO_NOW }, { a: keyA, b: keyB, channel: 'comment', at: DEMO_NOW }] };
    sample.bridged.add(`${f.from}>${f.to}`);
    showFlag({ id: `b-${i}`, title: 'Sample bridge opened', description: `On a real space this comments on ${f.from} and ${f.to}, makes each owner watch the other side, and follows up in two days.`, type: 'success', isAutoDismiss: true });
    data = sampleView();
    render();
    return;
  }
  const btn = document.querySelector(`[data-bridge="${i}"]`);
  if (btn) { btn.disabled = true; btn.textContent = 'Opening…'; }
  const res = await invoke('openBridge', { from: f.from, to: f.to }).catch((e) => ({ error: String(e) }));
  if (res.error || res.ok === false) {
    showFlag({ id: `e-${i}`, title: "Couldn't open the bridge", description: res.error ?? res.message, type: 'error', isAutoDismiss: true });
    if (btn) { btn.disabled = false; btn.textContent = 'Try again'; }
    return;
  }
  showFlag({ id: `b-${i}`, title: res.already ? 'Bridge already open' : 'Bridge opened', description: `Commented on ${f.from} and ${f.to}. Faultline checks back in two days.`, type: 'success', isAutoDismiss: true });
  data.bridges = [...(data.bridges ?? []).filter((b) => !(b.from === f.from && b.to === f.to)), { from: f.from, to: f.to, status: res.bridge?.status ?? 'open' }];
  renderFaults();
}

function ask(i) {
  const f = data.faultLines[i];
  const prompt = data.sample
    ? `Explain the fault line ${f.from} blocks ${f.to} in the Northwind Pay sample, and what I should do about it.`
    : `Why is ${f.from} blocking ${f.to} a fault line, and what should I do about it?`;
  rovo.open({ ...AGENT, prompt }).catch(() => showFlag({ id: 'rovo', title: 'Rovo is not available on this site', type: 'warning', isAutoDismiss: true }));
}

function setMode(m) {
  mode = m;
  for (const b of document.querySelectorAll('[data-mode]')) b.setAttribute('aria-pressed', String(b.dataset.mode === m));
  $('refresh').hidden = m === 'sample';
  load();
}

document.addEventListener('click', (e) => {
  const t = e.target.closest('button, a');
  if (!t) return;
  if (t.dataset.open) { e.preventDefault(); if (!data?.sample) router.navigate(`/browse/${t.dataset.open}`); return; }
  if (t.dataset.bridge !== undefined) openBridge(Number(t.dataset.bridge));
  if (t.dataset.ask !== undefined) ask(Number(t.dataset.ask));
  if (t.dataset.layer) {
    layer = t.dataset.layer;
    for (const b of document.querySelectorAll('[data-layer]')) b.setAttribute('aria-pressed', String(b === t));
    if (data) drawMap();
  }
  if (t.dataset.mode) setMode(t.dataset.mode);
  if (t.id === 'refresh') { invoke('refresh').catch(() => {}); load(true); }
});

new ResizeObserver(() => data && drawMap()).observe($('mapfig'));
view.theme.enable().catch(() => {});
rovo.isEnabled().then((on) => { rovoOn = !!on; if (data) renderFaults(); }).catch(() => {});
load().then(maybeProbe); // the probe runs in development builds only
