/**
 * The Sample-org playground: the whole Faultline loop on the Northwind Pay sample, computed in
 * the browser with the real engine. Pure state transitions; nothing touches Jira.
 * Shared by the space page (Sample org mode) and the demo site.
 */
import { analyse, whoToTalkTo } from '../engine/faultline.js';
import { demoSnapshot, DEMO_NOW } from '../engine/scenario.js';
import { summarise } from '../summary.js';
import { bridgeComment, bridgeParties } from '../bridge.js';
import { newLinkFault, RISK_TO_COMMENT } from '../triggers/score-link.js';

export { DEMO_NOW };
const key = (from, to) => `${from}>${to}`;
const text = (t) => ({ type: 'text', text: t });
const mention = (p) => ({ type: 'mention', attrs: { id: p.id, text: `@${p.name}` } });

export function createSample() {
  return { snap: demoSnapshot(), bridges: [], threads: {}, added: [] };
}

export const analyseSample = (state) => analyse(state.snap, { now: DEMO_NOW });

/** The same display-ready view the real space page gets, labelled as sample data. */
export function sampleView(state) {
  return summarise(state.snap, analyseSample(state), [], { computedAt: DEMO_NOW, sample: true, bridges: state.bridges });
}

/** Work items for the pickers, as [{ key, summary, team }]. */
export function sampleItems(state) {
  const team = new Map(state.snap.teams.map((t) => [t.id, t.name]));
  return state.snap.workItems.map((w) => ({ key: w.key, summary: w.summary, team: team.get(w.team) }));
}

/**
 * Step 1 of a bridge: Faultline comments on both work items. The comment alone changes no
 * score: a bridge comment never counts as the owners talking.
 */
export function startBridge(state, from, to) {
  const fault = analyseSample(state).faultLines.find((f) => f.from === from && f.to === to);
  if (!fault) return { state, error: 'not-a-fault-line' };
  const peopleById = new Map(state.snap.people.map((p) => [p.id, p]));
  const k = key(from, to);
  const bridge = { from, to, status: 'open', openedAt: DEMO_NOW };
  const thread = [{
    author: 'You, through Faultline', kind: 'bridge',
    adf: bridgeComment({ fault, peopleById, otherKey: from, due: fault.due }),
    note: `Posted on ${to}. The same comment goes on ${from}, and each owner starts watching the other side.`,
  }];
  return {
    fault,
    state: {
      ...state,
      bridges: [...state.bridges.filter((b) => key(b.from, b.to) !== k), bridge],
      threads: { ...state.threads, [k]: thread },
    },
  };
}

/**
 * Step 2: someone replies in the thread. For a human-owned gap the other owner replies, and that
 * reply is real contact, so the fault line heals. For agent-owned work the accountable human
 * replies; the work stays on the list, because an agent still owns it.
 */
export function finishBridge(state, from, to) {
  const fault = analyseSample(state).faultLines.find((f) => f.from === from && f.to === to);
  if (!fault) return { state };
  const peopleById = new Map(state.snap.people.map((p) => [p.id, p]));
  const agentOwned = fault.state === 'agent-owned';
  let replier;
  let other;
  if (agentOwned) {
    const { a, b } = bridgeParties(fault, peopleById);
    replier = peopleById.get(fault.steward?.id);
    other = [a, b].map((id) => peopleById.get(id)).find((p) => p && p.id !== replier?.id);
  } else {
    replier = peopleById.get(fault.a);
    other = peopleById.get(fault.b);
  }
  if (!replier || !other || replier.kind === 'agent' || other.kind === 'agent') return { state };
  const reply = agentOwned
    ? ` I'll own this conversation for the agent's work. Thursday 10:30 works for a quick sync.`
    : ` happy to sync. Thursday 10:30 works for me, and I'll share the rollout plan before then.`;
  const k = key(from, to);
  const status = agentOwned ? 'looped-in' : 'connected';
  return {
    replier: replier.name,
    healed: !agentOwned,
    state: {
      ...state,
      snap: {
        ...state.snap,
        interactions: [...state.snap.interactions,
          { a: replier.id, b: other.id, channel: 'comment', at: DEMO_NOW },
          { a: replier.id, b: other.id, channel: 'mention', at: DEMO_NOW }],
      },
      bridges: state.bridges.map((b) => (key(b.from, b.to) === k ? { ...b, status, connectedAt: DEMO_NOW } : b)),
      threads: {
        ...state.threads,
        [k]: [...(state.threads[k] ?? []), { author: replier.name, kind: 'reply', adf: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [mention(other), text(reply)] }] } }],
      },
    },
  };
}

/** Link two sample work items, as the issue-link trigger would see it. */
export function addLink(state, from, to, type = 'blocks') {
  if (!from || !to) return { state, verdict: { ok: false, message: 'Pick two work items.' } };
  if (from === to) return { state, verdict: { ok: false, message: 'A work item cannot block itself.' } };
  if (state.snap.links.some((l) => l.from === from && l.to === to)) return { state, verdict: { ok: false, message: 'That dependency already exists.' } };
  const link = { from, to, type };
  const snap = { ...state.snap, links: [...state.snap.links, link] };
  const v = newLinkFault(analyse(snap, { now: DEMO_NOW }), link);
  return { state: { ...state, snap, added: [...state.added, key(from, to)] }, verdict: { ok: true, from, to, ...v } };
}

/** What the trigger would do about a new link, in words: { tone, title, body }. */
export function verdictText(v) {
  if (!v.ok) return { tone: 'warn', title: v.message, body: '' };
  const f = v.fault;
  const why = f?.explanation ?? '';
  switch (v.reason) {
    case 'risky': return { tone: 'bad', title: `Faultline would comment on ${v.to}: new cross-team dependency, risk ${f.risk}/100.`, body: why };
    case 'low-risk': return { tone: 'warn', title: `No comment: risk ${f.risk} is below the comment threshold of ${RISK_TO_COMMENT}.`, body: `It shows on this page instead. ${why}` };
    case 'same-team': return { tone: 'warn', title: 'No comment: both work items are on the same team.', body: `It shows on this page instead. ${why}` };
    case 'weak-link': return { tone: 'ok', title: 'No comment: a "relates" link is too weak to flag.', body: '' };
    case 'covered': return { tone: 'ok', title: 'No comment: the two owners already talk regularly.', body: 'The dependency is covered.' };
    default: return { tone: 'ok', title: 'Nothing to coordinate: both work items are done.', body: '' };
  }
}

/** What a coding agent gets from the who-to-talk-to tool before changing a work item. */
export function agentView(state, issueKey) {
  const consult = whoToTalkTo(state.snap, [issueKey], { now: DEMO_NOW }).sort((x, y) => y.risk - x.risk);
  const who = (o) => (o.ownerIsAgent && o.accountable ? `${o.accountable}, accountable for the agent's ${o.workItem}` : `${o.owner} (${o.workItem})`);
  const urgent = consult.filter((o) => o.risk >= RISK_TO_COMMENT);
  const verdict = urgent.length
    ? `Before I change code for ${issueKey}, I should check with ${urgent.map(who).join(' and ')}: there's little or no recent contact on that dependency.`
    : consult.length
      ? `The dependencies of ${issueKey} are covered by recent conversation, so I can go ahead.`
      : `${issueKey} has no dependencies, so I can go ahead.`;
  return { request: { tool: 'who-to-talk-to', issueKey }, consult, verdict };
}
