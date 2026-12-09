import Resolver from '@forge/resolver';
import { issueView, spaceView, openBridgeView, enqueue, checkProject } from '../service.js';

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

export const handler = resolver.getDefinitions();
