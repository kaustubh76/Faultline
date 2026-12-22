import ResolverModule from '@forge/resolver';
// @forge/resolver is CommonJS; in this ES-module app its default import can be the exports object.
const Resolver = ResolverModule.default ?? ResolverModule;
import { issueView, spaceView, myView, openBridgeView } from '../service.js';
import { viewFilter } from '../window.js';
import { safe, clientError } from './safe.js';

/**
 * The space page's inputs, checked. A sprint (current, next, backlog) narrows the view; no sprint
 * gives an empty filter, so the view and its cache key are the same as without one. Anything else
 * is refused in plain words ("Give a …") with status 400, never sent on to JQL.
 */
export function spaceInput({ payload, context }) {
  let filter;
  try {
    filter = viewFilter({ sprint: payload?.sprint });
  } catch (e) {
    throw Object.assign(e, { status: 400 });
  }
  return { projectKey: context.extension.project.key, cloudId: context.cloudId, accountId: context.accountId, force: !!payload?.force, filter };
}

/** A bridge from the space page; `agenda` is what the two owners need to settle (cleaned in bridge.js). */
export const bridgeInput = ({ payload, context }) => ({
  from: String(payload.from),
  to: String(payload.to),
  cloudId: context.cloudId,
  agenda: typeof payload?.agenda === 'string' ? payload.agenda.slice(0, 400) : null,
});

const resolver = new Resolver();

resolver.define('issueFaults', safe('issueFaults', ({ context }) =>
  issueView({ key: context.extension.issue.key, cloudId: context.cloudId })));

// Computed as the viewer and kept for them only (see service.js). Refresh passes force.
resolver.define('projectFaults', safe('projectFaults', (req) => spaceView(spaceInput(req))));

// "My work": the viewer's own open work items and their dependencies, across every space they can see.
resolver.define('myFaults', safe('myFaults', ({ payload, context }) =>
  myView({ cloudId: context.cloudId, accountId: context.accountId, force: !!payload?.force })));

resolver.define('openBridge', safe('openBridge', (req) => openBridgeView(bridgeInput(req))));

// The space page reports its own failures here, so they show up in `forge logs`.
resolver.define('clientError', safe('clientError', ({ payload, context }) => clientError(payload, context)));

export const handler = resolver.getDefinitions();
