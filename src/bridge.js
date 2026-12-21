/** Opening a bridge: one comment on each side, cross-watching, and a record for the follow-up loop. */
import { addComment, addWatcher } from './data/jira.js';
import { deadlineText } from './engine/faultline.js';

const text = (t) => ({ type: 'text', text: t });
const mention = (p) => ({ type: 'mention', attrs: { id: p.id, text: `@${p.name}` } });

// What the comment says about the two owners, by state. Jira signals only, and no counts:
// everyone who can see the work item reads this.
const SITUATION = {
  'agent-owned': 'An agent owns one side, so a human needs to own the conversation. ',
  unowned: 'One side has no assignee yet, so no one owns the conversation. ',
  'via-broker': 'The two owners have only been in touch through colleagues lately. ',
  gap: "The two owners haven't been in touch in Jira comments or mentions in the last 90 days. ",
};

/** One sentence on the owners' situation, by state: no names, no counts. */
export const situation = (state) => SITUATION[state] ?? SITUATION.gap;

export const AGENDA_MAX = 200;
/**
 * The bridge brief: what the two owners need to settle, and by when, as the agent drafted it and the
 * person confirmed it. One line of plain text (it is posted as a text node, so it cannot mention or
 * link anyone), at most AGENDA_MAX characters, cut at a word. Null when there is nothing to say.
 */
export function cleanAgenda(text) {
  let s = String(text ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  s = s.replace(/^(to settle|agenda)\s*:\s*/i, '').trim();
  if (!s) return null;
  if (s.length > AGENDA_MAX) {
    const cut = s.slice(0, AGENDA_MAX - 1);
    s = `${cut.slice(0, cut.lastIndexOf(' ') > 120 ? cut.lastIndexOf(' ') : cut.length).replace(/[\s,;:.-]+$/, '')}…`;
  }
  return s;
}

export function bridgeComment({ fault, peopleById, otherKey, due, agenda = null }) {
  const a = peopleById.get(fault.a);
  const b = peopleById.get(fault.b);
  const bridge = fault.broker ? peopleById.get(fault.broker.id) : null;
  const steward = fault.steward ? peopleById.get(fault.steward.id) : null;
  const who = [];
  for (const p of [a, b, bridge, steward]) {
    if (p && p.kind !== 'agent' && !who.some((x) => x.id === p.id)) who.push(p);
  }
  // Each side reads the dependency its own way: the blocked item depends on the blocker, and the
  // blocker has the other item depending on it.
  const isBlocker = fault.to != null && otherKey === fault.to;
  const line = isBlocker
    ? [text('Faultline: '), text(otherKey), text(' depends on this work. ')]
    : [text('Faultline: this work depends on '), text(otherKey), text('. ')];
  line.push(text(situation(fault.state)));
  // Where the date comes from, when it isn't a plain due date: "Deadline: Sprint 12 ends 2026-12-18 (APP-1)."
  if (due && (fault.dueKind === 'sprint' || fault.dueKind === 'release')) line.push(text(`Deadline: ${deadlineText({ ...fault, due })}. `));
  else if (due) line.push(text(`First due date: ${due}. `));
  const ask = [text('Proposing a 15-minute sync between ')];
  who.forEach((p, i) => { ask.push(mention(p)); ask.push(text(i < who.length - 2 ? ', ' : i === who.length - 2 ? ' and ' : '. ')); });
  if (bridge) ask.push(text(`${bridge.name} has worked with both sides and can broker it. `));
  ask.push(text('Faultline will check back in two days.'));
  const content = [{ type: 'paragraph', content: line }, { type: 'paragraph', content: ask }];
  const brief = cleanAgenda(agenda);
  if (brief) content.push({ type: 'paragraph', content: [{ type: 'text', text: 'To settle: ', marks: [{ type: 'strong' }] }, text(brief)] });
  return { type: 'doc', version: 1, content };
}

/** Humans on the two sides: the owners, or the accountable human for agent-owned work. */
export function bridgeParties(fault, peopleById) {
  const human = (id) => (id && peopleById.get(id)?.kind === 'human' ? id : null);
  const a = human(fault.a) ?? (fault.steward ? fault.steward.id : null);
  const b = human(fault.b) ?? (fault.steward ? fault.steward.id : null);
  return { a, b };
}

export async function openBridge(client, snapshot, fault, nowIso = new Date().toISOString(), { agenda = null } = {}) {
  const peopleById = new Map(snapshot.people.map((p) => [p.id, p]));
  const brief = cleanAgenda(agenda);
  // Posted as the person who clicked, and they @mention the other owner, so the follow-up
  // loop must ignore these exact comments or it would count them as contact.
  const c1 = await addComment(client, fault.from, bridgeComment({ fault, peopleById, otherKey: fault.to, due: fault.due, agenda: brief }));
  const c2 = await addComment(client, fault.to, bridgeComment({ fault, peopleById, otherKey: fault.from, due: fault.due, agenda: brief }));
  const { a, b } = bridgeParties(fault, peopleById);
  // Each owner watches the other side, so a slip there reaches them. Needs "Manage watchers";
  // without it the bridge still works, the record just says watchers were not added.
  let watchersAdded = 0;
  for (const [key, who] of [[fault.from, b], [fault.to, a]]) {
    if (!who) continue;
    try { await addWatcher(client, key, who); watchersAdded++; } catch { /* soft */ }
  }
  const names = Object.fromEntries(snapshot.people.map((p) => [p.id, p.name]));
  return {
    from: fault.from, to: fault.to, a, b,
    broker: fault.broker?.id ?? null,
    names: { [a]: names[a], [b]: names[b], ...(fault.broker ? { [fault.broker.id]: names[fault.broker.id] } : {}) },
    openedAt: nowIso,
    status: 'open',
    ...(brief ? { agenda: brief } : {}),
    ownCommentIds: [c1?.id, c2?.id].filter(Boolean).map(String),
    watchersAdded,
  };
}
