import ResolverModule from '@forge/resolver';
// @forge/resolver is CommonJS; in this ES-module app its default import can be the exports object.
const Resolver = ResolverModule.default ?? ResolverModule;
import { issueView, spaceView, openBridgeView, enqueue, checkProject } from '../service.js';
import { probeResolver } from '../probe-backend.js';

const resolver = new Resolver();

const safe = (fn) => async (req) => {
  try { return await fn(req); } catch (e) { return { error: String(e.message ?? e) }; }
};

resolver.define('issueFaults', safe(({ context }) =>
  issueView({ key: context.extension.issue.key, cloudId: context.cloudId })));

resolver.define('projectFaults', safe(({ payload, context }) =>
  spaceView({ projectKey: context.extension.project.key, cloudId: context.cloudId, force: !!payload?.force })));

resolver.define('refresh', safe(async ({ context }) => {
  await enqueue(checkProject(context.extension.project.key));
  return { ok: true };
}));

resolver.define('openBridge', safe(({ payload, context }) =>
  openBridgeView({ from: String(payload.from), to: String(payload.to), cloudId: context.cloudId })));

// Day-1 probe (docs/verified.md): development only, deleted in Phase 2.
resolver.define('probe', safe((req) =>
  req.context.environmentType && req.context.environmentType !== 'DEVELOPMENT' ? { ok: false } : probeResolver(req)));

export const handler = resolver.getDefinitions();
