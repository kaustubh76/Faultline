/**
 * "The loop it runs": what the Faultline Broker does after the chat ends, and the bridges it actually
 * opened in this space, with what happened to each. HTML strings, pure, no style= attributes.
 * Bridge records: { from, to, status: open|nudged|connected|stale|looped-in, openedAt, connectedAt?, agenda? }.
 */
import { esc, BRIDGE } from './format.js';
import { shortDate } from './when.js';

export const LOOP_STEPS = [
  ['Ask', 'In Rovo Chat, beside a work item, or through a Faultline skill another agent uses.'],
  ['Brief', 'Reads the dependency as you, and drafts what the two owners need to settle, from the titles and the deadline.'],
  ['Bridge, after a yes', 'One comment on each work item: both owners, the bridge person, a 15-minute sync, the brief.'],
  ['Checks every hour', 'Reads both work items for a real reply. Its own comments never count as contact.'],
  ['Closes the loop', 'Connected when the owners talk. A nudge to the bridge person after 2 days; quiet after 7.'],
];

const ORDER = { connected: 0, 'looped-in': 0, open: 1, nudged: 2, stale: 3 };

/** The steps one bridge has been through: [label, state: done|now|todo|bad, date?]. */
export function bridgeSteps(b) {
  const opened = ['Opened', 'done', b.openedAt];
  if (b.status === 'connected') return [opened, ['Owners talking', 'done', b.connectedAt]];
  if (b.status === 'looped-in') return [opened, ['Accountable human replied', 'done', b.connectedAt]];
  if (b.status === 'stale') return [opened, ['Bridge person nudged', 'done'], ['Went quiet after 7 days', 'bad']];
  if (b.status === 'nudged') return [opened, ['Bridge person nudged', 'done'], ['Waiting for a reply', 'now']];
  return [opened, ['Checking every hour', 'now'], ['Owners talking', 'todo']];
}

/** "closed in 3 h" / "closed in 2 days", when both dates are known. */
export function closedIn(b) {
  const a = Date.parse(b.openedAt);
  const z = Date.parse(b.connectedAt);
  if (!(z >= a)) return '';
  const h = Math.round((z - a) / 3600000);
  return h < 1 ? 'closed within the hour' : h < 48 ? `closed in ${h} h` : `closed in ${Math.round(h / 24)} days`;
}

function row(b, now) {
  const tone = b.status === 'connected' || b.status === 'looped-in' ? 'ok' : b.status === 'stale' ? 'bad' : 'wait';
  const steps = bridgeSteps(b).map(([label, st, at]) => `<li class="${st}">${esc(label)}${at ? ` <span class="muted">${esc(shortDate(at, now))}</span>` : ''}</li>`).join('');
  const took = closedIn(b);
  return `<li class="lrow ${tone}" data-key="${esc(`${b.from}>${b.to}`)}">
    <button type="button" class="lrow-k" data-select="${esc(`${b.from}>${b.to}`)}" data-tab-to="triage"><b>${esc(b.from)}</b> <span class="q-verb">→</span> <b>${esc(b.to)}</b></button>
    <span class="chip ${esc(b.status)}">${esc(BRIDGE[b.status] ?? b.status)}</span>
    <ol class="lsteps">${steps}</ol>
    <span class="lrow-m">${took ? `<b>${esc(took)}</b>` : ''}${b.agenda ? `<span class="lrow-a">To settle: ${esc(b.agenda)}</span>` : ''}</span>
  </li>`;
}

/**
 * @param bridges view.bridges
 * @param opts.sample  the Sample org (its bridges are simulated in this browser)
 * @param opts.scope   the space name, for the empty state
 */
export function renderLoop(bridges = [], { sample = false, scope = 'this space', now = Date.now() } = {}) {
  const list = [...bridges].sort((a, b) => (ORDER[a.status] ?? 9) - (ORDER[b.status] ?? 9) || String(b.openedAt).localeCompare(String(a.openedAt)));
  const closed = list.filter((b) => b.status === 'connected' || b.status === 'looped-in').length;
  const story = `<ol class="loop-steps">${LOOP_STEPS.map(([t, d], i) => `<li><span class="loop-n">${i + 1}</span><b>${esc(t)}</b><span>${esc(d)}</span></li>`).join('')}</ol>`;
  const head = list.length
    ? `<p class="loop-sum"><b>${list.length} ${list.length === 1 ? 'bridge' : 'bridges'}</b> ${sample ? 'opened in the sample org (simulated in your browser)' : `opened in ${esc(scope)}`}${closed ? `, <b class="okt">${closed} closed</b>` : ''}. What happened to each:</p>`
    : `<p class="loop-sum muted">No bridges yet in ${esc(scope)}. Open one from Triage${sample ? '' : ', or switch to the Sample org, where a reply arrives in two seconds'}.</p>`;
  return `${story}${head}${list.length ? `<ol class="lrows">${list.map((b) => row(b, now)).join('')}</ol>` : ''}`;
}
