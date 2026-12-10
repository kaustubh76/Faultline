/**
 * When someone links two work items, score the new dependency at once (as the app, Jira
 * signals only) and comment only when the risk is high: precision over noise. Also refreshes
 * the stored space results in the background.
 */
import { forgeClient } from '../data/client.js';
import { collect, BUDGETS } from '../data/collect.js';
import { analyse } from '../engine/faultline.js';
import { addComment } from '../data/jira.js';
import { store } from '../data/cache.js';
import { enqueue } from '../service.js';
import { payloadShape } from '../probe-backend.js';
import { RISK_TO_COMMENT } from './score-link.js';

export { RISK_TO_COMMENT };

export async function run(event) {
  console.log(`FAULTLINE_PROBE_TRIGGER ${JSON.stringify(payloadShape(event))}`); // Day-1 probe, removed in Phase 2
  const link = event.issueLink ?? event;
  const src = String(link.sourceIssueId ?? '');
  const dst = String(link.destinationIssueId ?? '');
  if (!/^\d+$/.test(src) || !/^\d+$/.test(dst)) return;
  const seen = `link:${link.id ?? `${src}-${dst}`}`;
  if (await store.get(seen)) return;
  await store.set(seen, true).catch(() => {});

  const client = forgeClient('app');
  const { snapshot } = await collect({ client, jql: `id in (${src},${dst})`, budget: BUDGETS.panel });
  for (const pk of new Set(snapshot.workItems.map((w) => w.project))) await enqueue(pk);
  const fault = analyse(snapshot).faultLines.find((f) => f.crossTeam && f.risk >= RISK_TO_COMMENT);
  if (!fault) return;
  await addComment(client, fault.to, {
    type: 'doc', version: 1,
    content: [{ type: 'paragraph', content: [
      { type: 'text', text: `Faultline: new cross-team dependency (${fault.from} blocks ${fault.to}), risk ${fault.risk}/100. ` },
      { type: 'text', text: fault.explanation },
      { type: 'text', text: ' Open the Faultline panel to bridge it.' },
    ] }],
  });
}
