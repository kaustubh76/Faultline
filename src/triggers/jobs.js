/** Background work: the queue consumer (big budget) and the hourly scheduled job. */
import ResolverModule from '@forge/resolver';
// @forge/resolver is CommonJS; in this ES-module app its default import can be the exports object.
const Resolver = ResolverModule.default ?? ResolverModule;
import { recomputeSpace, activeSpaces, enqueue, checkBridges } from '../service.js';
import { heartbeat, selfTest } from '../heartbeat.js';

/** Queue consumer (declared with resolver + method): full recompute of one space. */
const consumer = new Resolver();
consumer.define('recompute', async ({ payload }) => {
  if (payload?.projectKey) await recomputeSpace(payload.projectKey);
});
export const recomputeResolver = consumer.getDefinitions();

/** Hourly: follow up open bridges, and keep viewed spaces fresh. */
export async function hourly(event) {
  const report = await checkBridges();
  const active = await activeSpaces();
  for (const pk of active) await enqueue(pk);
  await heartbeat({ bridges: report.length, activeSpaces: active.length }); // Day-1 probes, removed in Phase 2
  await selfTest(event?.context?.cloudId).catch((e) => console.log(`FAULTLINE_SELFTEST ${JSON.stringify({ error: String(e?.message ?? e).slice(0, 200) })}`));
  return { bridges: report.length };
}
