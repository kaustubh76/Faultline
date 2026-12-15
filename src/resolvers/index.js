import ResolverModule from '@forge/resolver';
// @forge/resolver is CommonJS; in this ES-module app its default import can be the exports object.
const Resolver = ResolverModule.default ?? ResolverModule;
import { issueView, spaceView, myView, openBridgeView } from '../service.js';
import { probeResolver } from '../probe-backend.js';
import { safe, clientError } from './safe.js';

const resolver = new Resolver();

resolver.define('issueFaults', safe('issueFaults', ({ context }) =>
  issueView({ key: context.extension.issue.key, cloudId: context.cloudId })));

// Computed as the viewer and kept for them only (see service.js). Refresh passes force.
resolver.define('projectFaults', safe('projectFaults', ({ payload, context }) =>
  spaceView({ projectKey: context.extension.project.key, cloudId: context.cloudId, accountId: context.accountId, force: !!payload?.force })));

// "My work": the viewer's own open work items and their dependencies, across every space they can see.
resolver.define('myFaults', safe('myFaults', ({ payload, context }) =>
  myView({ cloudId: context.cloudId, accountId: context.accountId, force: !!payload?.force })));

resolver.define('openBridge', safe('openBridge', ({ payload, context }) =>
  openBridgeView({ from: String(payload.from), to: String(payload.to), cloudId: context.cloudId })));

// The space page reports its own failures here, so they show up in `forge logs`.
resolver.define('clientError', safe('clientError', ({ payload, context }) => clientError(payload, context)));

// Day-1 probe (docs/verified.md): development only, deleted in Phase 2.
resolver.define('probe', safe('probe', (req) =>
  req.context.environmentType && req.context.environmentType !== 'DEVELOPMENT' ? { ok: false } : probeResolver(req)));

export const handler = resolver.getDefinitions();
