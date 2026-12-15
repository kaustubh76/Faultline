/**
 * The public site's sections around the real space page, all live:
 *  - a real work item from the demo Jira site (fields, its real comments) with the Faultline panel;
 *  - the Faultline Broker: Gemini, answering only through Faultline's read tools (web/gemini.js);
 *  - the space picker.
 * The page tells us what it shows through events: faultline:live (which space, which site),
 * faultline:view (the live view), faultline:bridge (it opened one) and faultline:ask ("Ask the Broker").
 * Imported before the page, so the listeners are in place for its first render.
 */
import { liveApi, currentSpace } from './live-bridge.js';
import { esc, riskClass, STATE, BRIDGE, VERB, keyOf, ago } from '../src/ui/format.js';

const $ = (id) => document.getElementById(id);
let view = null;      // the page's latest live view
let selected = null;  // the work item shown in the panel
let itemSeq = 0;
let wroteAt = 0;      // after a bridge, read past the CDN for a while: it may still hold the old answer
const FRESH_MS = 120000;
const recentWrite = () => Date.now() - wroteAt < FRESH_MS;

// ---------- space picker ----------

document.addEventListener('faultline:live', (e) => {
  const live = e.detail ?? {};
  const pick = $('space-pick');
  if (live.notConnected) {
    $('live-note').hidden = false;
    return;
  }
  if (!pick || !live.spaces) return;
  pick.innerHTML = live.spaces.map((s) => `<option value="${esc(s)}"${s === live.space ? ' selected' : ''}>${esc(s)}</option>`).join('');
  pick.disabled = live.spaces.length < 2;
});
$('space-pick')?.addEventListener('change', (e) => {
  const q = new URLSearchParams(location.search);
  q.set('space', e.target.value);
  location.search = q.toString();
});

// ---------- the live work item ----------

document.addEventListener('faultline:view', (e) => {
  view = e.detail.view;
  const keys = [...new Set([...view.faultLines.flatMap((f) => [f.to, f.from]), ...(view.covered ?? []).flatMap((c) => [c.to, c.from])])]
    .filter((k) => k.startsWith(`${currentSpace()}-`));
  const fallback = [...new Set([...view.faultLines.flatMap((f) => [f.to, f.from]), ...(view.covered ?? []).flatMap((c) => [c.to, c.from])])];
  const options = keys.length ? keys : fallback;
  $('item-pick').innerHTML = options.map((k) => `<option value="${esc(k)}">${esc(k)}</option>`).join('');
  $('item-pick').disabled = options.length < 2;
  if (!options.length) {
    selected = null;
    $('issue-title').textContent = 'No linked work items in this space yet';
    $('issue-fields').innerHTML = '';
    $('activity').innerHTML = '';
    $('issue-panel').innerHTML = '<p class="small mute">Link two work items with "blocks" in Jira, and this panel shows how their owners coordinate.</p>';
    return;
  }
  if (!selected || !options.includes(selected)) selected = options[0];
  $('item-pick').value = selected;
  loadItem(selected, { fresh: recentWrite(), quiet: true });
  starters();
});

$('item-pick')?.addEventListener('change', (e) => { selected = e.target.value; loadItem(selected, { fresh: recentWrite() }); });

document.addEventListener('faultline:bridge', (e) => {
  wroteAt = Date.now();
  if (selected && (e.detail.from === selected || e.detail.to === selected)) loadItem(selected, { fresh: true, quiet: true });
});

/** quiet: keep what is on screen while reading (a re-read of the same item, not a new one). */
async function loadItem(key, { fresh = false, quiet = false } = {}) {
  const mine = ++itemSeq;
  $('issue-panel').setAttribute('aria-busy', 'true');
  if (!quiet || $('issue-title').dataset.key !== key) {
    $('issue-title').textContent = 'Reading the work item from Jira…';
    $('issue-fields').innerHTML = '<div class="skel"></div>';
    $('activity').innerHTML = '';
    $('issue-panel').innerHTML = '<div class="skel"></div><div class="skel"></div>';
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

function renderItem(item) {
  $('issue-crumb').innerHTML = `${esc(item.space)} / ${esc(item.key)} <span class="tag live">Live from Jira</span> <a href="${esc(item.url)}" target="_blank" rel="noopener">Open in Jira</a>`;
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
    : '<p class="small mute">No comments yet.</p>';
  const bridgeOf = (f) => (item.bridges ?? []).find((b) => b.from === f.from && b.to === f.to) ?? null;
  const faults = item.faultLines;
  const covered = item.covered ?? [];
  $('issue-panel').innerHTML = `<p class="phead">${faults.length ? `${faults.length} fault line${faults.length > 1 ? 's' : ''}` : covered.length ? 'Every dependency is covered' : 'No dependencies'}</p>`
    + [...faults.map((f) => card(f, bridgeOf(f), false)), ...covered.map((c) => card(c, bridgeOf(c), true))].join('')
    + ((item.notes ?? []).length ? `<p class="small mute">${item.notes.map(esc).join(' ')}</p>` : '');
}

const initials = (name) => String(name ?? '?').split(/\s+/).map((w) => w[0] ?? '').join('').slice(0, 2).toUpperCase();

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
    : `<button class="btn" data-panel-bridge="${esc(keyOf(f))}">${esc(label)}</button>`;
  return `<div class="pcard"><div class="lzs">${head}</div><p><b>${esc(f.from)}</b> ${esc(VERB[f.linkType] ?? 'blocks')} <b>${esc(f.to)}</b></p><p class="small mute">${esc(f.fromTeam)} → ${esc(f.toTeam)}</p><p>${body}</p>${action}</div>`;
}

$('issue')?.addEventListener('click', async (e) => {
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
  // The page above shows the bridge after a fresh read.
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

// ---------- the Broker: Gemini + Faultline's tools ----------

const history = [];
let asking = false;

function starters() {
  const space = currentSpace() ?? 'this space';
  const top = view?.faultLines?.[0];
  // The Broker reads only the demo spaces: ask about a work item in this one.
  const mine = (k) => k?.startsWith(`${currentSpace()}-`);
  const own = view?.faultLines?.find((f) => mine(f.to)) ?? null;
  const startKey = own?.to ?? (mine(top?.from) ? top.from : null);
  const list = [
    `Where are the fault lines in ${space}?`,
    startKey ? `Who should I talk to before I start ${startKey}?` : 'Who should I talk to before I start work here?',
    top ? `Why is ${top.from} blocking ${top.to} risky, and who can bridge it?` : 'Which dependency is most at risk?',
  ];
  $('starters').innerHTML = list.map((s) => `<button class="btn ghost" data-starter>${esc(s)}</button>`).join('');
}

/** Plain text from Gemini, shown safely: escaped, then **bold** and "- " lines only. */
export function formatReply(text) {
  return esc(text)
    .replace(/\*\*([^*\n]{1,120})\*\*/g, '<b>$1</b>')
    .split('\n')
    .map((l) => l.replace(/^\s*[-*•]\s+/, '• '))
    .join('<br>');
}

const TOOL = { find_fault_lines: 'find-fault-lines', check_coordination: 'check-coordination', who_to_talk_to: 'who-to-talk-to' };

async function send(text) {
  const q = String(text ?? '').trim();
  if (!q || asking) return;
  asking = true;
  $('ask-btn').disabled = true;
  const chat = $('chat');
  history.push({ role: 'user', text: q.slice(0, 500) });
  chat.insertAdjacentHTML('beforeend', `<div class="bubble u">${esc(q)}</div><div class="bubble b pending" id="pending">Reading Faultline's tools…</div>`);
  chat.scrollTop = chat.scrollHeight;
  const res = await liveApi.chat(history, currentSpace());
  $('pending')?.remove();
  if (res.error) {
    history.pop(); // not answered: the question can be asked again
    chat.insertAdjacentHTML('beforeend', `<div class="bubble b err" role="alert">${esc(res.error)}</div>`);
  } else {
    history.push({ role: 'model', text: res.reply });
    const used = (res.used ?? []).map((u) => `${TOOL[u.name] ?? u.name}${u.target ? ` (${u.target})` : ''}`);
    chat.insertAdjacentHTML('beforeend', `<div class="bubble b">${formatReply(res.reply)}${used.length ? `<div class="used">Answered with Faultline: ${esc(used.join(', '))}</div>` : ''}</div>`);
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
document.addEventListener('faultline:ask', (e) => {
  $('broker')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  send(e.detail?.prompt);
});
