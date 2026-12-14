/**
 * The sample dataset for the Broker and MCP tools (dataset: "sample"): the same Northwind Pay org
 * the space page's Sample org mode shows, computed with the same engine, labelled as sample data.
 * Pure: no Jira calls, so it works on any site, with or without data.
 */
import { analyse, congruenceTrend } from '../engine/faultline.js';
import { demoSnapshot, DEMO_NOW } from '../engine/scenario.js';
import { summarise } from '../summary.js';
import { faultLinesAnswer, coordinationAnswer, consultAnswer, SAMPLE_NOTE } from './answers.js';

const opts = { now: DEMO_NOW };
const label = (answer) => ({ dataset: 'sample', note: SAMPLE_NOTE, ...answer });

export const isSample = (payload) => String(payload?.dataset ?? '').trim().toLowerCase() === 'sample';

export function sampleFaultLines() {
  const snap = demoSnapshot();
  const view = summarise(snap, analyse(snap, opts), [], { computedAt: DEMO_NOW, sample: true, trend: congruenceTrend(snap, opts) });
  return faultLinesAnswer(view, { space: 'Northwind Pay (all teams)', sample: true });
}

function sampleKey(raw) {
  const key = String(raw ?? '').trim().toUpperCase();
  const snap = demoSnapshot();
  if (!snap.workItems.some((w) => w.key === key)) {
    throw new Error(`${key || 'That'} is not in the sample org. Try PAY-142, IDN-77, PLAT-12 or MOB-31.`);
  }
  return { key, snap };
}

export function sampleCoordination(issueKey) {
  const { key, snap } = sampleKey(issueKey);
  return label(coordinationAnswer(snap, key, opts));
}

export function sampleConsult(issueKey) {
  const { key, snap } = sampleKey(issueKey);
  return label(consultAnswer(snap, key, opts));
}
