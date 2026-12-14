/** One Vercel function per endpoint: each bundle builds its own api on the first request. */
import { createApi } from './core.js';
import { nodeHandler } from './http.js';

export function vercelRoute(name, { prompt = '' } = {}) {
  let api = null;
  return nodeHandler(() => (api ??= createApi({ prompt })), name);
}
