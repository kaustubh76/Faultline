/**
 * When someone links two work items, score THAT new dependency (as the app, Jira signals only)
 * and comment only when it is a risky cross-team blocks/depends link: precision over noise.
 * The verdict comes from the same pure newLinkFault() the sample playground shows.
 *
 * The comment carries no counts and no names beyond the work items: everyone who can see the
 * work item reads it, and the talk map was read as the app.
 */
import { forgeClient } from '../data/client.js';
import { collect, BUDGETS } from '../data/collect.js';
import { analyse } from '../engine/faultline.js';
import { addComment, classifyLink } from '../data/jira.js';
import { store, DAYS } from '../data/cache.js';
import { situation } from '../bridge.js';
import { logLine } from '../log.js';
import { newLinkFault, RISK_TO_COMMENT } from './score-link.js';

export { RISK_TO_COMMENT };

const text = (t) => ({ type: 'text', text: t });

export function linkComment(fault) {
  return {
    type: 'doc', version: 1,
    content: [{ type: 'paragraph', content: [
      text(`Faultline: new cross-team dependency, ${fault.from} blocks ${fault.to} (risk ${fault.risk}/100). `),
      text(situation(fault.state)),
      text('Open the Faultline panel on this work item to open a bridge.'),
    ] }],
  };
}

/**
 * @param event avi:jira:created:issuelink (flat: id, sourceIssueId, destinationIssueId,
 *   issueLinkType, selfGenerated, … as logged on 13 Dec)
 * @returns what happened, for tests and logs
 */
export async function handleLink(event, { client = forgeClient('app'), kv = store, now } = {}) {
  if (!event || event.selfGenerated) return { skipped: 'self-generated' }; // also filtered in the manifest
  const link = event.issueLink ?? event;
  const src = String(link.sourceIssueId ?? '');
  const dst = String(link.destinationIssueId ?? '');
  if (!/^\d+$/.test(src) || !/^\d+$/.test(dst)) return { skipped: 'no work item ids' };
  // Clones, duplicates, incidents: not a dependency, so nothing to read or say.
  const type = link.issueLinkType;
  if (type && typeof type === 'object' && classifyLink(type).kind === 'ignore') return { skipped: 'not a dependency' };
  const seen = `link:${link.id ?? `${src}-${dst}`}`;
  if (await kv.get(seen)) return { skipped: 'already handled' };
  await kv.set(seen, true, DAYS(7)).catch(() => {});

  const { snapshot } = await collect({ client, jql: `id in (${src},${dst})`, budget: BUDGETS.panel, now: now ? () => now : undefined });
  const keyOf = (id) => snapshot.workItems.find((w) => String(w.id) === id)?.key;
  const [a, b] = [keyOf(src), keyOf(dst)];
  // The new link itself, in whichever direction Jira reports it (linksOf knows which side blocks).
  const fresh = snapshot.links.find((l) => (l.from === a && l.to === b) || (l.from === b && l.to === a));
  if (!fresh) return { skipped: 'not a dependency, or deleted already' };
  const verdict = newLinkFault(analyse(snapshot, now ? { now: new Date(now).toISOString() } : {}), fresh);
  const risk = verdict.fault?.risk ?? verdict.requirement?.risk ?? null;
  if (!verdict.comment) return { verdict: verdict.reason, risk, link: fresh };
  await addComment(client, verdict.fault.to, linkComment(verdict.fault));
  return { verdict: 'risky', risk, commented: verdict.fault.to, link: fresh };
}

/** One FAULTLINE_LINK line per event: whether it commented, why, and the risk. No keys or names. */
export function linkLogFields(res) {
  return { commented: !!res?.commented, reason: res?.skipped ?? res?.verdict ?? 'unknown', risk: res?.risk ?? null };
}

export async function run(event) {
  const res = await handleLink(event);
  logLine('FAULTLINE_LINK', linkLogFields(res));
  return res;
}
