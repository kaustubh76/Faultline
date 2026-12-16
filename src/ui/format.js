/** Pure formatting helpers shared by the space page and the demo site. Browser-safe. */
import { OPEN_RISK, HIGH_RISK, deadlineText } from '../engine/faultline.js';

export { OPEN_RISK, HIGH_RISK, deadlineText };

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const riskClass = (r) => (r >= HIGH_RISK ? 'hi' : r >= OPEN_RISK ? 'mid' : 'lo');

export const STATE = {
  gap: 'Not talking',
  'agent-owned': 'Agent-owned',
  unowned: 'Unowned',
  'via-broker': 'Only through a colleague',
  direct: 'Talking',
  'same-person': 'Same person',
};

export const BRIDGE = {
  open: 'Bridge open',
  nudged: 'Nudged the bridge person',
  connected: 'Connected',
  stale: 'Bridge went quiet',
  'looped-in': 'Accountable human looped in',
};

/** "IDN-77 blocks PAY-142": the verb for each link type (from blocks / is needed by to). */
export const VERB = { blocks: 'blocks', depends: 'is needed by', relates: 'relates to' };

export const pct = (x) => `${Math.round((x ?? 0) * 100 + 1e-9)}%`; // same rounding as the Broker (answers.js)
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const keyOf = (f) => `${f.from}>${f.to}`;
export const pairOf = (f) => [f.fromTeamId, f.toTeamId].sort().join('|');

export function ago(iso, now = Date.now()) {
  const m = Math.round((now - Date.parse(iso)) / 60000);
  if (!(m >= 0)) return 'just now';
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
}

export const initials = (name) => String(name ?? '?').split(/\s+/).map((w) => w[0] ?? '').join('').slice(0, 2).toUpperCase();

/** Renders the paragraphs, text and mentions of a Jira ADF comment as HTML. Everything is escaped. */
export function adfToHtml(doc) {
  const inline = (n) => {
    if (n.type === 'text') return esc(n.text);
    if (n.type === 'mention') return `<span class="mention">${esc(n.attrs?.text ?? '@someone')}</span>`;
    if (n.type === 'hardBreak') return '<br>';
    return (n.content ?? []).map(inline).join('');
  };
  return (doc?.content ?? []).map((p) => `<p>${(p.content ?? []).map(inline).join('')}</p>`).join('');
}

/**
 * F6: the fault lines on screen as plain text, for a standup, a retro or a chat thread. It names
 * only what the page already shows (owners, bridge person), never comment counts.
 * @param view    a summarise() view
 * @param faults  the fault lines to list (what the page shows, filters applied)
 */
export function summaryText(view, faults, { title = 'Faultline', date = new Date() } = {}) {
  const open = faults.filter((f) => f.risk >= OPEN_RISK).length;
  const head = [
    `${title}, ${date.toISOString().slice(0, 10)}`,
    view.requirements
      ? `Congruence ${pct(view.congruence)}. ${plural(open, 'open fault line')} in ${plural(view.requirements, 'dependency', 'dependencies')}.`
      : 'No dependencies in view, so no congruence to measure.',
  ];
  if (!faults.length) return [...head, '', 'No fault lines to talk about.'].join('\n');
  const bridgeOf = (f) => (view.bridges ?? []).find((b) => b.from === f.from && b.to === f.to);
  const SHORT = { open: 'bridge open', nudged: 'bridge open, nudged once', connected: 'connected', stale: 'bridge went quiet', 'looped-in': 'looped in' };
  const lines = faults.map((f, i) => {
    const facts = [`${f.owners?.[0] ?? 'Unassigned'} and ${f.owners?.[1] ?? 'Unassigned'}`, deadlineText(f), f.started ? 'Work started' : null].filter(Boolean);
    const b = bridgeOf(f);
    const next = f.steward ? `Accountable human: ${f.steward}` : f.bridge ? `Bridge: ${f.bridge}` : 'No bridge person known yet';
    return [
      `${i + 1}. ${f.from} ${VERB[f.linkType] ?? 'blocks'} ${f.to}: risk ${f.risk}, ${(STATE[f.state] ?? f.state).toLowerCase()}`,
      `   ${facts.join('. ')}.`,
      `   ${next}${b ? ` (${SHORT[b.status] ?? b.status})` : ''}.`,
    ].join('\n');
  });
  return [...head, '', ...lines].join('\n');
}

/** Does a fault line (or covered dependency) belong to the current map focus? */
export function inFocus(f, focus) {
  if (!focus) return true;
  if (focus.team) return f.fromTeamId === focus.team || f.toTeamId === focus.team;
  if (focus.pair) return f.crossTeam !== false && pairOf(f) === focus.pair;
  return true;
}
