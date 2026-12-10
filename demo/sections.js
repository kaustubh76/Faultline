/**
 * The demo site's extra sections around the real space page: a simulated Jira work item with
 * the Faultline issue panel, and a simulated Broker chat. Both read the page's sample state from
 * the "faultline:sample" event, and the panel's bridge button is handled by the page itself.
 * Imported before the page, so the listener is in place for its first render.
 */
import * as pg from '../src/ui/playground.js';
import { renderThread } from '../src/ui/detail.js';
import { esc, riskClass, STATE, BRIDGE, VERB, keyOf, pct, HIGH_RISK, OPEN_RISK } from '../src/ui/format.js';

const ISSUE = 'PAY-142';
const $ = (id) => document.getElementById(id);
let latest = null;

document.addEventListener('faultline:sample', (e) => {
  latest = e.detail;
  renderIssue();
});

// ---------- the simulated work item ----------

function fields(sample) {
  const people = new Map(sample.snap.people.map((p) => [p.id, p.name]));
  const teams = new Map(sample.snap.teams.map((t) => [t.id, t.name]));
  const item = new Map(sample.snap.workItems.map((w) => [w.key, w]));
  const me = item.get(ISSUE);
  const blockers = sample.snap.links.filter((l) => l.to === ISSUE).map((l) => item.get(l.from)).filter(Boolean);
  return `<dl class="kv"><dt>Assignee</dt><dd>${esc(people.get(me.assignee))}</dd><dt>Status</dt><dd>${esc(me.status)}</dd><dt>Due</dt><dd>${esc(me.dueDate)}</dd>${
    blockers.map((w) => `<dt>Is blocked by</dt><dd><b>${esc(w.key)}</b> ${esc(w.summary)} <span class="mute">(${esc(teams.get(w.team))}, ${esc(people.get(w.assignee))})</span></dd>`).join('')}</dl>`;
}

function card(f, bridge, covered) {
  const head = covered
    ? `<span class="lz g">Covered</span>${bridge?.status === 'connected' ? `<span class="lz n">${esc(BRIDGE.connected)}</span>` : ''}`
    : `<span class="lz ${riskClass(f.risk)}">Risk ${f.risk}</span><span class="lz n">${esc(STATE[f.state] ?? f.state)}</span>`;
  const label = f.steward ? `Loop in ${f.steward}` : f.bridge ? `Open a bridge via ${f.bridge}` : 'Open a bridge';
  const body = covered
    ? (bridge?.status === 'connected' ? `The bridge worked: ${esc(f.owners[0])} and ${esc(f.owners[1])} are talking now.` : `${esc(f.owners[0])} and ${esc(f.owners[1])} are in recent contact. Nothing to do.`)
    : esc(f.explanation);
  const action = covered ? '' : bridge
    ? `<p class="small"><span class="lz n">${esc(BRIDGE[bridge.status] ?? bridge.status)}</span> Faultline checks back in two days.</p>`
    : `<button class="btn" data-bridge="${esc(keyOf(f))}">${esc(label)}</button>`;
  return `<div class="pcard"><div class="lzs">${head}</div><p><b>${esc(f.from)}</b> ${esc(VERB[f.linkType] ?? 'blocks')} <b>${esc(f.to)}</b></p><p class="small mute">${esc(f.fromTeam)} → ${esc(f.toTeam)}</p><p>${body}</p>${action}</div>`;
}

function renderIssue() {
  if (!latest || !$('issue-panel')) return;
  const { sample, view } = latest;
  const touches = (f) => f.from === ISSUE || f.to === ISSUE;
  const bridgeOf = (f) => (view.bridges ?? []).find((b) => b.from === f.from && b.to === f.to) ?? null;
  const faults = view.faultLines.filter(touches);
  const covered = (view.covered ?? []).filter(touches);
  $('issue-fields').innerHTML = fields(sample);
  $('issue-panel').innerHTML = `<p class="phead">${faults.length ? `${faults.length} fault line${faults.length > 1 ? 's' : ''}` : 'Every dependency is covered'}</p>`
    + [...faults.map((f) => card(f, bridgeOf(f), false)), ...covered.map((c) => card(c, bridgeOf(c), true))].join('');
  const thread = Object.entries(sample.threads).filter(([k]) => k.split('>')[1] === ISSUE).flatMap(([, t]) => t);
  $('activity').innerHTML = thread.length ? renderThread(thread) : '<p class="small mute">No comments yet.</p>';
}

// ---------- the simulated Broker chat ----------

const STARTERS = ['Where are our fault lines?', `Who do I need to talk to before I start ${ISSUE}?`, 'Who owns the agent work on MOB-31?'];

function answer(i) {
  const { sample, view } = latest;
  if (i === 0) {
    const top = view.faultLines.filter((f) => f.risk >= OPEN_RISK).slice(0, 3);
    if (!top.length) return `Congruence is ${pct(view.congruence)}. No fault lines need attention right now.`;
    return `Congruence is ${pct(view.congruence)}. ${top.length} fault line${top.length > 1 ? 's need' : ' needs'} attention:<br>`
      + top.map((f) => `• <b>${esc(f.from)} → ${esc(f.to)}</b> (risk ${f.risk}): ${esc(f.explanation)}`).join('<br>')
      + (top[0].risk >= HIGH_RISK ? '<br>Want me to open a bridge on the first one?' : '');
  }
  if (i === 1) {
    const v = pg.agentView(sample, ISSUE);
    const who = (o) => (o.ownerIsAgent && o.accountable ? o.accountable : o.owner);
    const urgent = v.consult.filter((o) => o.risk >= HIGH_RISK);
    const next = urgent.length
      ? `Before you start, talk to ${urgent.map((o) => `<b>${esc(who(o))}</b>`).join(' and ')}: you have little or no recent contact.`
      : `Everything ${ISSUE} depends on is covered by recent conversation, so you can go ahead.`;
    return v.consult.map((o) => `• <b>${esc(who(o))}</b> for ${esc(o.workItem)}: ${esc(STATE[o.coordination] ?? o.coordination)}, risk ${o.risk}${o.bridge ? `, bridge: ${esc(o.bridge)}` : ''}`).join('<br>') + `<br>${next}`;
  }
  const f = [...view.faultLines, ...(view.covered ?? [])].find((x) => x.to === 'MOB-31');
  const agent = sample.snap.people.find((p) => p.id === sample.snap.workItems.find((w) => w.key === 'MOB-31').assignee);
  return `MOB-31 is assigned to the ${esc(agent.name)}, and it depends on ${esc(f.from)} (${esc(f.owners[0])}, ${esc(f.fromTeam)}). Agents don't have hallway conversations, so a human must own this one. The accountable human is <b>${esc(f.steward ?? 'not known yet')}</b>, who has the most contact with ${esc(f.owners[0])}.`;
}

function ask(i) {
  if (!latest) return;
  const chat = $('chat');
  chat.insertAdjacentHTML('beforeend', `<div class="bubble u">${esc(STARTERS[i])}</div><div class="bubble b">${answer(i)}</div>`);
  chat.scrollTop = chat.scrollHeight;
}

$('starters').innerHTML = STARTERS.map((s, i) => `<button class="btn ghost" data-starter="${i}">${esc(s)}</button>`).join('');
$('starters').addEventListener('click', (e) => {
  const b = e.target.closest('[data-starter]');
  if (b) ask(Number(b.dataset.starter));
});
