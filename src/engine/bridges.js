/**
 * The bridge loop. Opening a bridge is not the end: Faultline checks whether the two owners
 * actually connected, nudges the bridge person once if they haven't, and closes the loop.
 *
 *   open --(both owners speak, or one mentions the other, after it opened)--> connected
 *   open --(48h, no contact)--> nudged (one follow-up comment to the bridge person)
 *   nudged --(contact)--> connected
 *   nudged --(7 days, no contact)--> stale (shown on the space page, no more comments)
 */
import { mentionsIn } from '../data/jira.js';

export const NUDGE_AFTER_MS = 48 * 3600 * 1000;
export const STALE_AFTER_MS = 7 * 24 * 3600 * 1000;

/** Did the two owners make contact on either work item after the bridge opened? */
export function contactSince(bridge, comments) {
  const since = Date.parse(bridge.openedAt);
  const own = new Set(bridge.ownCommentIds ?? []);
  const recent = comments.filter((c) => Date.parse(c.created) > since && c.author?.accountId
    && !own.has(String(c.id)) && !isFaultlineComment(c));
  const spoke = new Set(recent.map((c) => c.author.accountId));
  if (spoke.has(bridge.a) && spoke.has(bridge.b)) return true;
  return recent.some((c) => {
    const m = mentionsIn(c.body);
    return (c.author.accountId === bridge.a && m.has(bridge.b)) || (c.author.accountId === bridge.b && m.has(bridge.a));
  });
}

/** Faultline's own comments (bridges, nudges, link alerts) all start with "Faultline" or a nudge. */
export function isFaultlineComment(c) {
  const first = c.body?.content?.[0]?.content ?? [];
  const firstText = first.find((n) => n.type === 'text')?.text ?? '';
  return /^Faultline[: ]/.test(firstText) || /Faultline suggested you connect|a reminder that \S+ blocks/.test(JSON.stringify(c.body ?? ''));
}

/**
 * Decide the next state of one bridge.
 * @returns {{status, action: null|'nudge', changed: boolean}}
 */
export function evaluateBridge(bridge, comments, nowMs) {
  if (bridge.status === 'connected' || bridge.status === 'stale') return { status: bridge.status, action: null, changed: false };
  if (contactSince(bridge, comments)) return { status: 'connected', action: null, changed: true };
  const age = nowMs - Date.parse(bridge.openedAt);
  if (age >= STALE_AFTER_MS) return { status: 'stale', action: null, changed: true };
  if (bridge.status === 'open' && age >= NUDGE_AFTER_MS) return { status: 'nudged', action: 'nudge', changed: true };
  return { status: bridge.status, action: null, changed: false };
}

/** The one follow-up comment, addressed to the bridge person (or the owners if there is none). */
export function nudgeComment(bridge, names) {
  const t = (text) => ({ type: 'text', text });
  const m = (id) => ({ type: 'mention', attrs: { id, text: `@${names[id] ?? 'someone'}` } });
  const lead = bridge.broker
    ? [m(bridge.broker), t(`, two days ago Faultline suggested you connect `), m(bridge.a), t(' and '), m(bridge.b), t(` about ${bridge.from} blocking ${bridge.to}. They haven't been in touch on either work item yet. Could you make the introduction?`)]
    : [m(bridge.a), t(' and '), m(bridge.b), t(`: a reminder that ${bridge.from} blocks ${bridge.to} and you haven't been in touch yet. A 15-minute sync now is cheaper than a surprise later.`)];
  return { type: 'doc', version: 1, content: [{ type: 'paragraph', content: lead }] };
}
