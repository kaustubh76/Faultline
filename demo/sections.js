/**
 * The public site's own pieces around the real Faultline page, all live:
 *  - the instrument bar: the space picker, the theme, ⌘K;
 *  - "In Jira, live": the selected fault line's work item from the demo Jira site, with its real
 *    comments and the Faultline issue panel (bridges open for real, behind the demo passcode);
 *  - the Faultline Broker drawer: Gemini, answering only through Faultline's read tools, with a trace
 *    of every call it made;
 *  - the Agents tab's tool console: runs find-fault-lines, check-coordination and who-to-talk-to
 *    exactly as an agent does, and shows the JSON it gets back.
 * The page says what it shows through events: faultline:live (which space, which site), faultline:view
 * and faultline:sample (the data on screen), faultline:select (the case file), faultline:bridge,
 * faultline:try (run an action) and faultline:ask ("Ask the Broker").
 * Imported before the page, so the listeners are in place for its first render.
 */
import { liveApi, currentSpace } from './live-bridge.js';
import { esc, riskClass, STATE, BRIDGE, VERB, keyOf, ago } from '../src/ui/format.js';
import MANIFEST from 'virtual:agent-manifest';
import { daysUntil } from '../src/ui/when.js';

const $ = (id) => document.getElementById(id);
let view = null;      // the page's latest view (live or sample)
let live = null;      // { space, spaces, jiraSite, writes }
let selected = null;  // the work item in the "In Jira" card
let wanted = null;    // the work item the case file points at
let caseFault = null; // the fault line in the case file
let itemSeq = 0;
let wroteAt = 0;      // after a bridge, read past the CDN for a while: it may still hold the old answer
const FRESH_MS = 120000;
const recentWrite = () => Date.now() - wroteAt < FRESH_MS;
const inSpaces = (k) => !live?.spaces || live.spaces.some((s) => String(k).startsWith(`${s}-`));

// ---------- the instrument bar ----------

document.addEventListener('faultline:live', (e) => {
  const next = e.detail ?? {};
  const pick = $('space-pick');
  if (next.notConnected) {
    $('live-note').hidden = false;
    $('live-pill')?.classList.add('off');
    return;
  }
  live = next;
  if (!pick || !live.spaces) return;
  pick.innerHTML = live.spaces.map((s) => `<option value="${esc(s)}"${s === live.space ? ' selected' : ''}>${esc(s)}</option>`).join('');
  pick.disabled = live.spaces.length < 2;
});
$('space-pick')?.addEventListener('change', (e) => goSpace(e.target.value));
function goSpace(space) {
  const q = new URLSearchParams(location.search);
  q.set('space', space);
  location.search = q.toString();
}

function setTheme(t) {
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem('faultline.theme', t); } catch { /* private mode */ }
}
$('theme')?.addEventListener('click', () => setTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light'));

// ---------- "In Jira, live": the work item and its Faultline panel ----------

const ISSUE = `<section class="issue" id="issue" aria-label="The work item, live from Jira">
  <div class="issue-h"><h4>In Jira, live</h4><label class="ipick">Work item <select id="item-pick" disabled></select></label></div>
  <div class="issue-b">
    <div class="imain"><div class="crumb" id="issue-crumb"></div><h3 id="issue-title">Reading the work item from Jira…</h3><div id="issue-fields"></div><h4 class="phead act">Activity</h4><div id="activity"></div></div>
    <aside aria-label="Faultline panel"><p class="phead">Faultline issue panel</p><div id="issue-panel"></div></aside>
  </div>
</section>`;
$('case-live')?.insertAdjacentHTML('beforeend', ISSUE);

document.addEventListener('faultline:sample', (e) => {
  view = e.detail.view;
  if ($('issue')) $('issue').hidden = true;
  starters();
});

document.addEventListener('faultline:select', (e) => {
  caseFault = e.detail.fault;
  if (e.detail.sample) return;
  const f = e.detail.fault;
  const sp = currentSpace();
  wanted = [f.to, f.from].find((k) => sp && k.startsWith(`${sp}-`)) ?? [f.to, f.from].find(inSpaces) ?? f.to;
  if (view && !view.sample && wanted !== selected && [...($('item-pick')?.options ?? [])].some((o) => o.value === wanted)) {
    selected = wanted;
    $('item-pick').value = selected;
    loadItem(selected, { fresh: recentWrite() });
  }
});

document.addEventListener('faultline:view', (e) => {
  view = e.detail.view;
  if ($('issue')) $('issue').hidden = false;
  const all = [...new Set([...view.faultLines.flatMap((f) => [f.to, f.from]), ...(view.covered ?? []).flatMap((c) => [c.to, c.from])])];
  const here = all.filter((k) => k.startsWith(`${currentSpace()}-`));
  const options = (here.length ? here : all).filter(inSpaces);
  $('item-pick').innerHTML = options.map((k) => `<option value="${esc(k)}">${esc(k)}</option>`).join('');
  $('item-pick').disabled = options.length < 2;
  if (!options.length) {
    selected = null;
    $('issue-title').textContent = 'No linked work items in this space yet';
    $('issue-fields').innerHTML = '';
    $('activity').innerHTML = '';
    $('issue-panel').innerHTML = '<p class="small muted">Link two work items with "blocks" in Jira, and this panel shows how their owners coordinate.</p>';
    starters();
    return;
  }
  const next = wanted && options.includes(wanted) ? wanted : selected && options.includes(selected) ? selected : options[0];
  const quiet = next === selected;
  selected = next;
  $('item-pick').value = selected;
  loadItem(selected, { fresh: recentWrite(), quiet });
  starters();
});

$('item-pick')?.addEventListener('change', (e) => { selected = e.target.value; loadItem(selected, { fresh: recentWrite() }); });

document.addEventListener('faultline:bridge', (e) => {
  wroteAt = Date.now();
  if (selected && (e.detail.from === selected || e.detail.to === selected)) loadItem(selected, { fresh: true, quiet: true });
  // The page re-reads, so the map, the queue and this card all show the bridge.
  setTimeout(() => { if (!$('refresh')?.hidden) $('refresh').click(); }, 50);
});

/** quiet: keep what is on screen while reading (a re-read of the same item, not a new one). */
async function loadItem(key, { fresh = false, quiet = false } = {}) {
  const mine = ++itemSeq;
  $('issue-panel').setAttribute('aria-busy', 'true');
  if (!quiet || $('issue-title').dataset.key !== key) {
    $('issue-title').textContent = 'Reading the work item from Jira…';
    $('issue-fields').innerHTML = '<div class="skel"></div>';
    $('activity').innerHTML = '';
    $('issue-panel').innerHTML = '<div class="skel"></div>';
  }
  const item = await liveApi.item(key, { fresh });
  if (mine !== itemSeq) return;
  $('issue-panel').setAttribute('aria-busy', 'false');
  if (item.error) {
    $('issue-title').textContent = key;
    $('issue-fields').innerHTML = '';
    $('issue-panel').innerHTML = `<div class="empty err" role="alert"><b>Couldn't read ${esc(key)}.</b><p>${esc(item.error)}</p><button class="btn" data-item-retry>Try again</button></div>`;
    return;
  }
  renderItem(item);
}

const side = (list) => list.map((w) => `<b>${esc(w.key)}</b>${w.summary ? ` ${esc(w.summary)}` : ''}`).join('<br>');
const initials = (name) => String(name ?? '?').split(/\s+/).map((w) => w[0] ?? '').join('').slice(0, 2).toUpperCase();

function renderItem(item) {
  $('issue-crumb').innerHTML = `${esc(item.space)} / ${esc(item.key)} <span class="tag live">Live from Jira</span> <a href="${esc(item.url)}" target="_blank" rel="noopener">Open in Jira ↗</a>`;
  $('issue-title').textContent = item.summary;
  $('issue-title').dataset.key = item.key;
  const rows = [
    ['Assignee', esc(item.assignee)],
    ['Status', esc(item.status ?? '–')],
    ['Due', esc(item.due ?? '–')],
    ['Priority', esc(item.priority ?? '–')],
    ...(item.blockedBy.length ? [['Is blocked by', side(item.blockedBy)]] : []),
    ...(item.blocks.length ? [['Blocks', side(item.blocks)]] : []),
  ];
  $('issue-fields').innerHTML = `<dl class="kv">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>`;
  $('activity').innerHTML = item.comments.length
    ? `<div class="thread" aria-label="Comments">${item.comments.map((c) => `
      <div class="cmt${c.faultline ? ' app' : ''}">
        <span class="av" aria-hidden="true">${esc(c.faultline ? 'FL' : initials(c.author))}</span>
        <div><div class="small"><b>${esc(c.author)}</b>${c.faultline ? ' <span class="muted">through Faultline</span>' : ''} <span class="muted">${esc(ago(c.at))}</span></div><p class="ctext">${esc(c.text)}</p></div>
      </div>`).join('')}</div>`
    : '<p class="small muted">No comments yet.</p>';
  const bridgeOf = (f) => (item.bridges ?? []).find((b) => b.from === f.from && b.to === f.to) ?? null;
  const faults = item.faultLines;
  const covered = item.covered ?? [];
  $('issue-panel').innerHTML = `<p class="small"><b>${faults.length ? `${faults.length} fault line${faults.length > 1 ? 's' : ''}` : covered.length ? 'Every dependency is covered' : 'No dependencies'}</b></p>`
    + [...faults.map((f) => card(f, bridgeOf(f), false)), ...covered.map((c) => card(c, bridgeOf(c), true))].join('')
    + ((item.notes ?? []).length ? `<p class="small muted">${item.notes.map(esc).join(' ')}</p>` : '');
}

function card(f, bridge, covered) {
  const head = covered
    ? `<span class="lz g">Covered</span>${bridge?.status === 'connected' ? `<span class="lz n">${esc(BRIDGE.connected)}</span>` : ''}`
    : `<span class="lz ${riskClass(f.risk)}">Risk ${f.risk}</span><span class="lz n">${esc(STATE[f.state] ?? f.state)}</span>`;
  const label = f.steward ? `Loop in ${f.steward}` : f.bridge ? `Open a bridge via ${f.bridge}` : 'Open a bridge';
  const [a, b] = f.owners ?? [];
  const body = covered
    ? (a && a === b ? `${esc(a)} owns both sides. Nothing to do.`
      : bridge?.status === 'connected' ? `The bridge worked: ${esc(a)} and ${esc(b)} are talking now.`
        : `${esc(a)} and ${esc(b)} are in recent contact. Nothing to do.`)
    : esc(f.explanation);
  const action = covered ? '' : bridge
    ? `<p class="small"><span class="lz n">${esc(BRIDGE[bridge.status] ?? bridge.status)}</span> Opened ${esc(ago(bridge.openedAt))}. Faultline checks back in two days.</p>`
    : `<button class="btn sm" data-panel-bridge="${esc(keyOf(f))}">${esc(label)}</button>`;
  return `<div class="pcard"><div class="lzs">${head}</div><p><b>${esc(f.from)}</b> ${esc(VERB[f.linkType] ?? 'blocks')} <b>${esc(f.to)}</b></p><p class="small muted">${esc(f.fromTeam)} → ${esc(f.toTeam)}</p><p class="small">${body}</p>${action}</div>`;
}

$('case-live')?.addEventListener('click', async (e) => {
  if (e.target.closest('[data-item-retry]')) { if (selected) loadItem(selected); return; }
  const b = e.target.closest('[data-panel-bridge]');
  if (!b || b.disabled) return;
  const [from, to] = b.dataset.panelBridge.split('>');
  b.disabled = true;
  b.textContent = 'Opening the bridge…';
  const res = await liveApi.bridge(from, to);
  if (res.error || res.ok === false) {
    b.disabled = false;
    b.textContent = 'Open a bridge';
    const why = res.error ?? res.message;
    toast(/^Bridge not opened/.test(why) ? why : `Couldn't open the bridge: ${why}`);
    return;
  }
  wroteAt = Date.now();
  toast(res.already ? 'Bridge already open' : `Bridge opened: commented on ${from} and ${to}`);
  await loadItem(selected, { fresh: true, quiet: true });
  // The page re-reads, so the queue and the map show the bridge too.
  if (!$('refresh')?.hidden) $('refresh').click();
});

function toast(text) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.setAttribute('role', 'status');
  el.textContent = text;
  document.body.append(el);
  setTimeout(() => el.remove(), 3600);
}

// ---------- the first screen: what this is, live proof, and where to start ----------

const toTabs = () => document.querySelector('.tabs')?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });

function proof(v) {
  const el = $('proof');
  if (!el || !v) return;
  const now = v.sample ? Date.parse(v.computedAt) : Date.now();
  const where = v.sample ? 'the sample org' : currentSpace() ?? 'this space';
  const open = v.faultLines.filter((f) => f.risk >= 30);
  const within = (n) => open.filter((f) => { const d = daysUntil(f.due, now); return d != null && d <= n; }).length;
  const day = within(1);
  const soon = within(14);
  const closed = (v.bridges ?? []).filter((b) => b.status === 'connected' || b.status === 'looped-in').length;
  const waiting = (v.bridges ?? []).filter((b) => b.status === 'open' || b.status === 'nudged').length;
  const chips = [
    ['p-bad', open.length, `${open.length === 1 ? 'fault line' : 'fault lines'} in ${esc(where)}`, 'all'],
    day ? ['p-warn', day, 'due within a day, still open', 'soon'] : soon ? ['p-warn', soon, 'due within 14 days', 'soon'] : null,
    closed ? ['p-ok', closed, `${closed === 1 ? 'loop' : 'loops'} closed by a bridge`, 'agents'] : waiting ? ['p-ok', waiting, `${waiting === 1 ? 'bridge' : 'bridges'} open, checked hourly`, 'agents'] : null,
  ].filter(Boolean);
  el.innerHTML = chips.map(([cls, n, label, go]) => `<button type="button" class="${cls}" data-proof="${go}"><b>${n}</b>${label}</button>`).join('');
}
document.addEventListener('faultline:view', (e) => proof(e.detail.view));
document.addEventListener('faultline:sample', (e) => proof(e.detail.view));

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-band],[data-proof]');
  if (!b) return;
  const go = b.dataset.band ?? b.dataset.proof;
  if (go === 'agent' || go === 'agents') {
    e.preventDefault();
    if (location.hash !== '#/agents') location.hash = '#/agents';
    else document.querySelector('[data-tab="agents"]')?.click();
    toTabs();
    return;
  }
  if (go === 'sample') { document.querySelector('[data-mode="sample"]')?.click(); toTabs(); return; }
  document.querySelector('[data-tab="triage"]')?.click();
  document.querySelector(`[data-filter="${go === 'soon' ? 'soon' : 'all'}"]`)?.click();
  if (go === 'riskiest') document.querySelector('#faults .fl.fault [data-select]')?.click();
  toTabs();
});

// ---------- the Broker drawer: Gemini + Faultline's tools, with a trace ----------

const history = [];
let asking = false;
const TOOL = { find_fault_lines: 'find-fault-lines', check_coordination: 'check-coordination', who_to_talk_to: 'who-to-talk-to' };

function openBroker() {
  const d = $('broker');
  if (!d.hidden) return;
  d.hidden = false;
  $('open-broker')?.setAttribute('aria-expanded', 'true');
  setTimeout(() => $('q')?.focus(), 30);
}
function closeBroker() {
  $('broker').hidden = true;
  $('open-broker')?.setAttribute('aria-expanded', 'false');
  $('open-broker')?.focus();
}
$('open-broker')?.addEventListener('click', () => ($('broker').hidden ? openBroker() : closeBroker()));
$('close-broker')?.addEventListener('click', closeBroker);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('broker').hidden && !$('palette')?.open) closeBroker(); });
document.addEventListener('click', (e) => { if (e.target.closest('[data-open-broker]')) openBroker(); });

function starterList() {
  if (view?.sample) {
    return ['Using the sample dataset, where are the fault lines?', 'Using the sample dataset, who do I need to talk to before I start PLAT-12?', 'Using the sample dataset, check coordination on PAY-142.'];
  }
  const space = currentSpace() ?? 'this space';
  const mine = (k) => k?.startsWith(`${currentSpace()}-`);
  const own = view?.faultLines?.find((f) => mine(f.to)) ?? null;
  const top = view?.faultLines?.[0];
  const startKey = own?.to ?? (mine(top?.from) ? top.from : null);
  return [
    `Where are the fault lines in ${space}?`,
    startKey ? `Who should I talk to before I start ${startKey}?` : 'Who should I talk to before I start work here?',
    `Which dependencies could derail the current sprint in ${space}?`,
  ];
}
function starters() {
  $('starters').innerHTML = starterList().map((s) => `<button class="btn ghost" data-starter>${esc(s)}</button>`).join('');
}

/** Plain text from Gemini, shown safely: escaped, then **bold** and "- " lines only. */
export function formatReply(text) {
  return esc(text)
    .replace(/\*\*([^*\n]{1,120})\*\*/g, '<b>$1</b>')
    .split('\n')
    .map((l) => l.replace(/^\s*[-*•]\s+/, '• '))
    .join('<br>');
}

const argText = (args = {}) => Object.entries(args).filter(([, v]) => v !== '' && v != null).map(([k, v]) => `${k}: ${v}`).join(', ');
function trace(used = []) {
  if (!used.length) return '';
  return `<ol class="trace" aria-label="Tool calls">${used.map((u) => `<li><span class="${u.ok === false ? 'no' : 'ok'}">${u.ok === false ? '✕' : '✓'}</span><span class="tn">${esc(TOOL[u.name] ?? u.name)}</span><span class="ta">{${esc(argText(u.args ?? (u.target ? { target: u.target } : {})))}}</span>${u.ms != null ? `<span class="tm">${u.ms} ms</span>` : ''}</li>`).join('')}</ol>`;
}

async function send(text) {
  const q = String(text ?? '').trim();
  if (!q || asking) return;
  openBroker();
  asking = true;
  $('ask-btn').disabled = true;
  const chat = $('chat');
  history.push({ role: 'user', text: q.slice(0, 500) });
  chat.insertAdjacentHTML('beforeend', `<div class="bubble u">${esc(q)}</div><div class="bubble b pending" id="pending"><ol class="trace pending"><li><span class="tn">thinking</span><span class="ta">choosing Faultline's tools…</span></li></ol></div>`);
  chat.scrollTop = chat.scrollHeight;
  const t0 = performance.now();
  const res = await liveApi.chat(history, currentSpace());
  $('pending')?.remove();
  if (res.error) {
    history.pop(); // not answered: the question can be asked again
    chat.insertAdjacentHTML('beforeend', `<div class="bubble b err" role="alert">${esc(res.error)}</div>`);
  } else {
    history.push({ role: 'model', text: res.reply });
    const used = (res.used ?? []).map((u) => `${TOOL[u.name] ?? u.name}${u.target ? ` (${u.target})` : ''}`);
    const secs = ((performance.now() - t0) / 1000).toFixed(1);
    chat.insertAdjacentHTML('beforeend', `<div class="bubble b">${trace(res.used)}${formatReply(res.reply)}${used.length ? `<div class="used">Answered with Faultline: ${esc(used.join(', '))} · ${secs} s</div>` : ''}</div>`);
  }
  chat.scrollTop = chat.scrollHeight;
  asking = false;
  $('ask-btn').disabled = false;
}

starters();
$('starters')?.addEventListener('click', (e) => {
  const b = e.target.closest('[data-starter]');
  if (b) send(b.textContent);
});
$('ask')?.addEventListener('submit', (e) => {
  e.preventDefault();
  const input = $('q');
  const text = input.value;
  input.value = '';
  send(text);
});
document.addEventListener('faultline:ask', (e) => send(e.detail?.prompt));

// ---------- the Agents tab: the live tool console ----------

const READS = (MANIFEST?.actions ?? []).filter((a) => String(a.verb).toUpperCase() === 'GET');
const SKIP = new Set(['scope']); // no "my work" here: every visitor reads as the same demo account
const CHOICES = { dataset: [['', 'this demo site'], ['sample', 'sample org']], sprint: [['', 'any'], ['current', 'current'], ['next', 'next'], ['backlog', 'backlog']] };

$('agents-live')?.insertAdjacentHTML('beforeend', `<div class="live-grid">
  <section class="console" id="console" aria-labelledby="console-h">
    <div class="console-h"><h3 id="console-h">Run it like an agent does</h3><span class="meta-line">GET /api/tool · read-only</span></div>
    <div class="console-b">
      <p class="muted small">The same code as the Rovo action and the MCP tool, on the live demo site. Below is the exact JSON an agent receives.</p>
      <form id="console-form"><label>Action<select id="c-action">${READS.map((a) => `<option value="${esc(a.key)}">${esc(a.key)}</option>`).join('')}</select></label><span id="c-inputs" class="contents"></span>
        <div class="run"><button class="btn" id="c-run">Run</button><span class="meta-line" id="c-meta" role="status"></span></div></form>
      <pre class="json" id="c-out" tabindex="0" aria-label="The action's answer"></pre>
    </div>
  </section>
  <section class="callout">
    <h3>Ask the Broker, and watch it work</h3>
    <p class="muted small">The Broker here is Gemini with Faultline's three read actions as its only tools; in Jira it is the Faultline Broker in Rovo, with the same actions and three skills. Every answer lists the calls it made: the action, its inputs and how long it took.</p>
    <div class="row"><button type="button" class="btn" data-open-broker>Open the Broker</button></div>
    <p class="muted small">It can't post anything here. To open a real bridge, use "Open a bridge" in Triage: it asks for the demo passcode.</p>
  </section>
</div>`);

function suggested(name) {
  const sample = $('c-in-dataset')?.value === 'sample';
  const f = caseFault;
  const sp = currentSpace();
  const key = sample ? (name === 'who-to-talk-to' ? 'PLAT-12' : 'PAY-142')
    : f ? [f.to, f.from].find((k) => sp && k.startsWith(`${sp}-`)) ?? f.to : view?.faultLines?.[0]?.to ?? '';
  return { projectKey: sample ? '' : sp ?? '', issueKey: key, sprint: name === 'find-fault-lines' && !sample ? 'current' : '' };
}

function renderInputs(keepDataset = null) {
  const a = READS.find((x) => x.key === $('c-action').value) ?? READS[0];
  if (!a) return;
  const dataset = keepDataset ?? (view?.sample ? 'sample' : '');
  $('c-inputs').innerHTML = (a.inputs ?? []).filter((i) => !SKIP.has(i.name)).map((i) => {
    const id = `c-in-${i.name}`;
    const label = `${esc(i.name)}${i.required ? ' *' : ''}`;
    if (CHOICES[i.name]) return `<label>${label}<select id="${id}" data-input="${esc(i.name)}">${CHOICES[i.name].map(([v, t]) => `<option value="${v}"${(i.name === 'dataset' ? dataset : '') === v ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
    return `<label>${label}<input id="${id}" data-input="${esc(i.name)}" autocomplete="off" spellcheck="false" placeholder="${esc(i.name === 'epic' ? 'e.g. MOBL-2' : '')}"></label>`;
  }).join('');
  const s = suggested(a.key);
  for (const [k, v] of Object.entries(s)) { const el = $(`c-in-${k}`); if (el) el.value = v; }
}

/** JSON, escaped first, then coloured: keys, strings, numbers, booleans. */
function highlight(json) {
  return esc(json).replace(/(&quot;(?:\\.|[^&\\]|&(?!quot;))*?&quot;)(\s*:)?|\b(true|false|null)\b|-?\b\d+(?:\.\d+)?\b/g,
    (m, str, colon, lit) => (str ? (colon ? `<span class="jk">${str}</span>${colon}` : `<span class="js">${str}</span>`) : lit ? `<span class="jb">${m}</span>` : `<span class="jn">${m}</span>`));
}

async function runTool() {
  const name = $('c-action').value;
  const input = Object.fromEntries([...document.querySelectorAll('#c-inputs [data-input]')].map((el) => [el.dataset.input, el.value.trim()]).filter(([, v]) => v));
  $('c-run').disabled = true;
  $('c-meta').textContent = `Running ${name}…`;
  const res = await liveApi.tool(name, input);
  $('c-run').disabled = false;
  if (res.error) {
    $('c-meta').textContent = `${res.notFound ? 'Not found' : 'Refused'} · ${res.wall} ms`;
    $('c-out').innerHTML = highlight(JSON.stringify({ error: res.error }, null, 2));
    return;
  }
  const body = JSON.stringify(res.result, null, 2);
  $('c-meta').textContent = `200 · ${res.ms} ms on the server · ${(new Blob([body]).size / 1024).toFixed(1)} KB`;
  $('c-out').innerHTML = highlight(body);
}

$('c-action')?.addEventListener('change', () => renderInputs($('c-in-dataset')?.value ?? null));
$('console-form')?.addEventListener('change', (e) => { if (e.target.id === 'c-in-dataset') { const ds = e.target.value; renderInputs(ds); } });
$('console-form')?.addEventListener('submit', (e) => { e.preventDefault(); runTool(); });
document.addEventListener('faultline:try', (e) => {
  if (!READS.some((a) => a.key === e.detail?.action)) return;
  $('c-action').value = e.detail.action;
  renderInputs();
  $('console')?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  runTool();
});
document.addEventListener('faultline:tab', (e) => { if (e.detail?.tab === 'agents' && !$('c-out').textContent) renderInputs(); });
renderInputs();

// ---------- ⌘K ----------

let items = [];
let cursor = 0;
const clickSel = (sel) => document.querySelector(sel)?.click();

function commands() {
  const out = [];
  const tab = (t, label) => out.push({ g: 'View', label, run: () => clickSel(`[data-tab="${t}"]`) });
  tab('triage', 'Triage: fault lines, riskiest first');
  tab('ship', 'Ship window: what could derail the sprint');
  tab('teams', 'Teams: where teams depend most and talk least');
  tab('agents', 'Agents: the Rovo agent, skills, actions and MCP');
  for (const f of (view?.faultLines ?? []).slice(0, 12)) {
    out.push({ g: `Risk ${f.risk}`, label: `${f.from} ${VERB[f.linkType] ?? 'blocks'} ${f.to} · ${f.owners?.join(' ↔ ') ?? ''}`, run: () => { clickSel('[data-tab="triage"]'); clickSel(`[data-select="${CSS.escape(keyOf(f))}"]`); } });
  }
  out.push({ g: 'Data', label: 'Show the live demo Jira site', run: () => clickSel('[data-mode="real"]') });
  out.push({ g: 'Data', label: 'Show the Sample org (Northwind Pay)', run: () => clickSel('[data-mode="sample"]') });
  for (const s of live?.spaces ?? []) if (s !== live.space) out.push({ g: 'Space', label: `Open space ${s}`, run: () => goSpace(s) });
  for (const s of starterList()) out.push({ g: 'Broker', label: s, run: () => send(s) });
  out.push({ g: 'Theme', label: 'Switch light or dark', run: () => $('theme').click() });
  return out;
}

function paintPalette() {
  const q = $('palette-q').value.trim().toLowerCase();
  const all = commands();
  items = q ? all.filter((c) => `${c.g} ${c.label}`.toLowerCase().includes(q)) : all;
  if (q) items.push({ g: 'Broker', label: `Ask: ${$('palette-q').value.trim()}`, run: () => send($('palette-q').value.trim()) });
  cursor = Math.min(cursor, Math.max(0, items.length - 1));
  $('palette-list').innerHTML = items.map((c, i) => `<li role="option" data-i="${i}" aria-selected="${i === cursor}"><span class="g">${esc(c.g)}</span><span>${esc(c.label)}</span></li>`).join('');
  $('palette-list').querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
}
function openPalette() {
  const d = $('palette');
  if (d.open) return;
  $('palette-q').value = '';
  cursor = 0;
  paintPalette();
  d.showModal();
  $('palette-q').focus();
}
function runItem(i) {
  const c = items[i];
  $('palette').close();
  c?.run();
}
$('open-palette')?.addEventListener('click', openPalette);
$('palette-q')?.addEventListener('input', () => { cursor = 0; paintPalette(); });
$('palette-q')?.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown') { e.preventDefault(); cursor = Math.min(items.length - 1, cursor + 1); paintPalette(); }
  if (e.key === 'ArrowUp') { e.preventDefault(); cursor = Math.max(0, cursor - 1); paintPalette(); }
  if (e.key === 'Enter') { e.preventDefault(); runItem(cursor); }
});
$('palette-list')?.addEventListener('click', (e) => { const li = e.target.closest('[data-i]'); if (li) runItem(Number(li.dataset.i)); });
$('palette')?.addEventListener('click', (e) => { if (e.target === $('palette')) $('palette').close(); });
document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); if ($('palette').open) $('palette').close(); else openPalette(); }
});
