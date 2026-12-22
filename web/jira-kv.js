/**
 * The bridge store for the public site, read back from Jira itself.
 *
 * Inside Jira, Faultline keeps one KVS record per bridge. The public site has no KVS, and a
 * second database would drift from Jira. But a bridge IS two comments: Faultline's bridge comment
 * on each work item: "Faultline: this work depends on <blocker>." on the blocked item and
 * "Faultline: <blocked> depends on this work." on the blocker (before 15 Dec, both sides used the
 * first form). So:
 *  - get('bridge:A__B') finds those comments, rebuilds the record (opened when, by which comments,
 *    the two owners) and works out its state with the same rule the hourly job uses
 *    (evaluateBridge): open, connected once the owners talk, stale after 7 days, and the
 *    "To settle" brief when the comments carry one;
 *  - set() does nothing: posting the comments was the write.
 * A bridge opened inside Jira shows here, one opened here shows in Jira's comments, and a cold
 * server can never post the same bridge twice.
 */
import { getComments, isFaultlineComment } from '../src/data/jira.js';
import { evaluateBridge } from '../src/engine/bridges.js';
import { cleanAgenda } from '../src/bridge.js';

const BRIDGE = /^bridge:([A-Z][A-Z0-9_]+-\d+)__([A-Z][A-Z0-9_]+-\d+)$/;
const PAIR_MS = 10 * 60 * 1000; // the two comments of one bridge are posted seconds apart
const ms = (at) => { const t = Date.parse(at); return Number.isNaN(t) ? 0 : t; };

const firstParagraph = (c) => (c?.body?.content?.[0]?.content ?? [])
  .filter((n) => n.type === 'text').map((n) => n.text).join('');

/** Faultline's bridge comment on one side, naming the other side either way round. */
export const isBridgeComment = (c, otherKey) => {
  const first = firstParagraph(c);
  return first.startsWith(`Faultline: this work depends on ${otherKey}.`) || first.startsWith(`Faultline: ${otherKey} depends on this work.`);
};
/** The bridge's brief, from the comment's "To settle: …" paragraph (src/bridge.js writes it), or null. */
export function agendaOf(c) {
  for (const p of c?.body?.content ?? []) {
    const t = (p.content ?? []).filter((n) => n.type === 'text').map((n) => n.text).join('');
    if (t.startsWith('To settle: ')) return cleanAgenda(t);
  }
  return null;
}
const isNudge = (c) => isFaultlineComment(c) && /suggested you connect|a reminder that/.test(JSON.stringify(c?.body ?? ''));

async function humanAssignee(client, key) {
  const issue = await client.get(`/rest/api/3/issue/${encodeURIComponent(key)}?fields=assignee`).catch(() => null);
  const a = issue?.fields?.assignee;
  return a?.accountId && a.accountType !== 'app' ? a.accountId : null;
}

/** When the owners first made contact after the bridge opened (for "Connected <date>"). */
function firstContact(bridge, comments) {
  const own = new Set(bridge.ownCommentIds);
  const since = ms(bridge.openedAt);
  const hits = comments
    .filter((c) => ms(c.created) > since && !own.has(String(c.id)) && !isFaultlineComment(c)
      && [bridge.a, bridge.b].includes(c.author?.accountId))
    .map((c) => ms(c.created));
  return hits.length ? new Date(Math.min(...hits)).toISOString() : null;
}

export async function readBridge(client, from, to, nowMs = Date.now()) {
  const [onFrom, onTo] = await Promise.all([
    getComments(client, from).catch(() => []),
    getComments(client, to).catch(() => []),
  ]);
  const own = [...onFrom.filter((c) => isBridgeComment(c, to)), ...onTo.filter((c) => isBridgeComment(c, from))];
  if (!own.length) return null;
  // If a bridge was opened again later (after going stale), the latest pair is the bridge.
  const latest = Math.max(...own.map((c) => ms(c.created)));
  const pair = own.filter((c) => latest - ms(c.created) < PAIR_MS);
  const [a, b] = await Promise.all([humanAssignee(client, from), humanAssignee(client, to)]);
  const bridge = {
    from, to, a, b,
    openedAt: new Date(Math.min(...pair.map((c) => ms(c.created)))).toISOString(),
    status: 'open',
    ownCommentIds: pair.map((c) => String(c.id)),
  };
  const comments = [...onFrom, ...onTo];
  let { status } = evaluateBridge(bridge, comments, nowMs);
  // "nudged" means the hourly job in Jira posted its one reminder; until then it is still open.
  if (status === 'nudged' && !comments.some(isNudge)) status = 'open';
  const connectedAt = status === 'connected' ? firstContact(bridge, comments) : null;
  const agenda = pair.map(agendaOf).find(Boolean) ?? null;
  return { ...bridge, status, ...(connectedAt ? { connectedAt } : {}), ...(agenda ? { agenda } : {}) };
}

export function jiraKv(client, { now = () => Date.now() } = {}) {
  return {
    async get(key) {
      const m = BRIDGE.exec(String(key));
      return m ? readBridge(client, m[1], m[2], now()) : null;
    },
    async set() {},
    async delete() {},
    async list() { return []; },
  };
}
