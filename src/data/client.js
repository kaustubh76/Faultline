/** Jira REST client for Forge functions: asUser in UI and Rovo, asApp in triggers and queues. */
import api, { assumeTrustedRoute } from '@forge/api';
import { withTimeout } from './timeout.js';

const REQUEST_MS = 10000; // one slow Jira call must not eat the whole 25 s resolver limit

export function forgeClient(as = 'user') {
  const requester = as === 'user' ? api.asUser() : api.asApp();
  const send = async (path, init) => {
    // Paths are built only from validated keys and encodeURIComponent, never raw user text.
    const res = await requester.requestJira(assumeTrustedRoute(path), {
      ...init,
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    });
    if (res.status === 204) return {};
    if (!res.ok) {
      const err = new Error(`Jira ${res.status} on ${path.split('?')[0]}`);
      err.status = res.status;
      throw err;
    }
    return res.json();
  };
  const call = (path, init) => withTimeout(send(path, init), REQUEST_MS, `Jira ${path.split('?')[0]}`);
  return {
    as,
    get: (path) => call(path),
    post: (path, body) => call(path, { method: 'POST', body: JSON.stringify(body) }),
  };
}
