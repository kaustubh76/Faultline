/**
 * Rovo actions. The same functions back the Faultline Broker agent and the rovo:mcp tools
 * that coding agents (Claude Code, Cursor) call. Read actions are bounded so they return
 * well inside Rovo's action timeout.
 */
import { forgeClient } from '../data/client.js';
import { collect, BUDGETS } from '../data/collect.js';
import { analyse, whoToTalkTo } from '../engine/faultline.js';
import { spaceView, openBridgeView, checkKey, checkProject } from '../service.js';
import { payloadShape } from '../probe-backend.js';

const pct = (x) => `${Math.round(x * 100)}%`;

// Day-1 probe (docs/verified.md): logs the payload shape and how long each action took. Removed in Phase 3.
export async function handler(payload) {
  const started = Date.now();
  console.log(`FAULTLINE_PROBE_ACTION_START ${JSON.stringify(payloadShape(payload))}`);
  const result = await handle(payload);
  console.log(`FAULTLINE_PROBE_ACTION_END ${JSON.stringify({ moduleKey: payload?.context?.moduleKey, ms: Date.now() - started, error: result?.error ? String(result.error).slice(0, 200) : undefined })}`);
  return result;
}

async function handle(payload) {
  const ctx = payload.context ?? {};
  const action = ctx.actionKey ?? payload.actionKey ?? inferAction(payload);
  const cloudId = ctx.cloudId;
  try {
    if (action === 'find-fault-lines') {
      const pk = checkProject(String(payload.projectKey ?? ctx.jira?.projectKey ?? '').toUpperCase());
      const v = await spaceView({ projectKey: pk, cloudId, accountId: ctx.accountId ?? null });
      return {
        space: pk,
        congruence: pct(v.congruence),
        computedAt: v.computedAt,
        faultLines: v.faultLines.slice(0, 8).map((f) => ({
          dependency: `${f.from} blocks ${f.to}`, risk: f.risk, state: f.state, due: f.due,
          explanation: f.explanation, bridge: f.bridge, accountableHuman: f.steward,
        })),
        openBridges: v.bridges,
        notes: v.notes,
      };
    }
    if (action === 'check-coordination' || action === 'who-to-talk-to') {
      const key = checkKey(String(payload.issueKey ?? ctx.jira?.issueKey ?? '').toUpperCase());
      const { snapshot, notes } = await collect({ client: forgeClient('user'), jql: `key = ${key}`, budget: BUDGETS.panel });
      return { workItem: key, consult: whoToTalkTo(snapshot, [key]).sort((a, b) => b.risk - a.risk), notes };
    }
    if (action === 'open-bridge') {
      const res = await openBridgeView({ from: String(payload.fromKey ?? '').toUpperCase(), to: String(payload.toKey ?? '').toUpperCase(), cloudId });
      return res.ok
        ? { opened: !res.already, alreadyOpen: !!res.already, commentedOn: [res.bridge.from, res.bridge.to], followUp: 'Faultline checks back in two days.' }
        : { error: res.message };
    }
    return { error: `Unknown action ${action}` };
  } catch (e) {
    return { error: String(e.message ?? e) };
  }
}

function inferAction(p) {
  if (p.fromKey && p.toKey) return 'open-bridge';
  if (p.issueKey) return 'check-coordination';
  return 'find-fault-lines';
}
