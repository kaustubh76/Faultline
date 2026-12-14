/**
 * Jira REST for the public site: plain fetch + Basic auth (an API token), one client per request.
 *
 * A GET is remembered for the life of the request, so the bridge lookups (web/jira-kv.js) reuse
 * the comment threads the collector has just read instead of asking Jira again. Posting a comment
 * forgets that work item's remembered comments.
 */
import { withTimeout } from '../src/data/timeout.js';

export const REQUEST_MS = 10000; // one slow Jira call must not eat the whole function budget

export function requestClient({ base, email, token }, { fetchImpl = fetch, ms = REQUEST_MS } = {}) {
  const auth = `Basic ${Buffer.from(`${email}:${token}`).toString('base64')}`;
  const send = async (path, init = {}) => {
    const res = await fetchImpl(base + path, {
      ...init,
      headers: { Authorization: auth, Accept: 'application/json', 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(ms),
    });
    if (res.status === 204) return {};
    if (!res.ok) throw Object.assign(new Error(`Jira ${res.status} on ${path.split('?')[0]}`), { status: res.status });
    const text = await res.text();
    return text ? JSON.parse(text) : {};
  };
  const call = (path, init) => withTimeout(send(path, init), ms + 500, `Jira ${path.split('?')[0]}`);
  const seen = new Map();
  return {
    as: 'web',
    get(path) {
      if (!seen.has(path)) {
        const p = call(path);
        seen.set(path, p);
        p.catch(() => seen.delete(path));
      }
      return seen.get(path);
    },
    post(path, body) {
      for (const k of [...seen.keys()]) if (k === path || k.startsWith(`${path}?`)) seen.delete(k);
      return call(path, { method: 'POST', body: JSON.stringify(body) });
    },
  };
}
