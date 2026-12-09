/** Background work: the queue consumer (big budget) and the hourly scheduled job. */
import ResolverModule from '@forge/resolver';
// @forge/resolver is CommonJS; in this ES-module app its default import can be the exports object.
const Resolver = ResolverModule.default ?? ResolverModule;
import { recomputeSpace, activeSpaces, enqueue, checkBridges } from '../service.js';

/** Queue consumer (declared with resolver + method): full recompute of one space. */
const consumer = new Resolver();
consumer.define('recompute', async ({ payload }) => {
  if (payload?.projectKey) await recomputeSpace(payload.projectKey);
});
export const recomputeResolver = consumer.getDefinitions();

/** Hourly: follow up open bridges, and keep viewed spaces fresh. */
export async function hourly() {
  const report = await checkBridges();
  for (const pk of await activeSpaces()) await enqueue(pk);
  return { bridges: report.length };
}
