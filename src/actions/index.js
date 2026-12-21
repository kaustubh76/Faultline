/**
 * Rovo actions, one manifest function each. The same functions back the Faultline Broker agent
 * and the rovo:mcp tools that coding agents (Claude Code, Cursor) call. Reads run as the person
 * asking, within BUDGETS.action (12 s), and say when data is partial (notes).
 * `dataset: "sample"` answers from the Northwind Pay sample org instead, labelled as such.
 * find-fault-lines also takes `sprint` (current, next, backlog) and `epic` (a key): see window.js.
 */
import { BUDGETS } from '../data/collect.js';
import { spaceView, myView, epicView, itemSnapshot, openBridgeView, checkKey, checkProject } from '../service.js';
import { viewFilter, hasFilter } from '../window.js';
import { faultLinesAnswer, coordinationAnswer, consultAnswer } from './answers.js';
import { isSample, sampleFaultLines, sampleCoordination, sampleConsult } from './sample.js';
import { scrub, logLine } from '../log.js';

const upper = (x) => String(x ?? '').trim().toUpperCase();

/**
 * A refusal answers a person's or agent's mistake in one sentence ("Give a …", "… doesn't exist,
 * or you can't see it."). It is an answer, not a failure, so it isn't logged as an error.
 */
export const isRefusal = (e) => e?.notFound === true || /^Give a /.test(String(e?.message ?? ''));

/**
 * Wraps one action: anything thrown becomes { error }. One FAULTLINE_ACTION line per call (the
 * action, how long it took, ok / refused / error, and whether Jira context came with it: no
 * inputs, ids or names); real failures also log FAULTLINE_ERROR, scrubbed.
 */
export const action = (name, fn, { log = logLine } = {}) => async (payload = {}) => {
  const started = Date.now();
  const ctx = payload.context ?? {};
  let result;
  let outcome = 'ok';
  try {
    result = await fn(payload, ctx);
    if (result?.error) outcome = 'refused'; // e.g. open-bridge on the sample
  } catch (e) {
    outcome = isRefusal(e) ? 'refused' : 'error';
    if (outcome === 'error') log('FAULTLINE_ERROR', { action: name, message: scrub(e?.message ?? e) }, 'error');
    result = { error: String(e?.message ?? e) };
  }
  log('FAULTLINE_ACTION', { action: name, ms: Date.now() - started, outcome, jiraContext: !!ctx.jira });
  return result;
};

/** scope "mine" (or no space at all): the asker's own open work items, across every space they can see. */
export const isMine = (p) => /^(mine|my|me|my work|own)$/i.test(String(p?.scope ?? '').trim());

export const SAMPLE_UNFILTERED = 'The sample org has no sprints or epics to filter by: this is all of it.';

export const findFaultLines = action('find-fault-lines', async (p, ctx) => {
  const filter = viewFilter(p); // sprint: current, next or backlog; epic: a work item key. Else "Give a …"
  if (isSample(p)) {
    const answer = sampleFaultLines();
    return hasFilter(filter) ? { ...answer, notes: [...answer.notes, SAMPLE_UNFILTERED] } : answer;
  }
  const mine = isMine(p);
  // An epic names its own scope: the space the person happens to be in doesn't narrow it.
  const space = upper(p.projectKey) || (mine || filter.epic ? '' : upper(ctx.jira?.projectKey));
  const who = { cloudId: ctx.cloudId, accountId: ctx.accountId ?? null, filter };
  const deps = { budget: BUDGETS.action };
  if (mine) return faultLinesAnswer(await myView(who, deps), { mine: true });
  if (space) return faultLinesAnswer(await spaceView({ ...who, projectKey: checkProject(space) }, deps), { space });
  if (filter.epic) return faultLinesAnswer(await epicView(who, deps));
  if (filter.sprint) throw new Error('Give a Jira space key for the sprint, for example MOBL: each space plans its own sprints. Or use scope "mine" for your own work.');
  return faultLinesAnswer(await myView(who, deps), { mine: true }); // no space at all: the asker's own work
});

/**
 * The work item an action is about: the key given, or else the work item the person has open in
 * Jira (Rovo passes it as context). Rovo can send an optional input as "" rather than leaving it
 * out, so an empty key falls back too.
 */
export const issueKeyOf = (p, ctx = {}) => upper(String(p?.issueKey ?? '').trim() || ctx.jira?.issueKey);

export const checkCoordination = action('check-coordination', async (p, ctx) => {
  if (isSample(p)) return sampleCoordination(p.issueKey);
  const key = checkKey(issueKeyOf(p, ctx));
  const { snapshot, notes } = await itemSnapshot({ key, cloudId: ctx.cloudId });
  return { ...coordinationAnswer(snapshot, key), notes };
});

export const whoToTalkTo = action('who-to-talk-to', async (p, ctx) => {
  if (isSample(p)) return sampleConsult(p.issueKey);
  const key = checkKey(issueKeyOf(p, ctx));
  const { snapshot, notes } = await itemSnapshot({ key, cloudId: ctx.cloudId });
  return { ...consultAnswer(snapshot, key), notes };
});

export const openBridge = action('open-bridge', async (p, ctx) => {
  if (isSample(p)) return { error: 'The sample org is fictional, so there is nothing to comment on. Open a bridge on a real work item.' };
  const res = await openBridgeView({ from: checkKey(upper(p.fromKey)), to: checkKey(upper(p.toKey)), cloudId: ctx.cloudId, agenda: p.agenda ?? null });
  return res.ok
    ? {
      opened: !res.already, alreadyOpen: !!res.already, commentedOn: [res.bridge.from, res.bridge.to],
      // What the comments say needs settling (as posted, or as posted the first time).
      ...(res.bridge.agenda ? { agenda: res.bridge.agenda } : {}),
      followUp: 'Faultline checks back in two days.',
    }
    : { error: res.message };
});
