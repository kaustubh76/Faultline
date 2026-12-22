/**
 * Adapts the framework-free handlers in core.js to Node's (req, res): used by the Vercel
 * functions (web/api/*.js) and by the local dev server (web/dev-server.mjs).
 */
import { logLine, scrub } from '../src/log.js';

export const ROUTES = { space: 'GET', item: 'GET', bridge: 'POST', chat: 'POST', tool: 'GET' };
// Only Vercel's CDN keeps answers (Vercel-CDN-Cache-Control), so visitors can't hammer Jira.
// Browsers always ask again (no-cache): a browser honours stale-while-revalidate too, and would
// show a work item as it was before the bridge you just opened.
const CDN = {
  short: 'max-age=60, stale-while-revalidate=600',
  item: 'max-age=15, stale-while-revalidate=120',
};
const MAX_BODY = 32 * 1024;

const clientIp = (req) => String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim()
  || String(req.headers['x-real-ip'] ?? '') || req.socket?.remoteAddress || 'unknown';

async function readJson(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body; // Vercel parsed it
  let raw = typeof req.body === 'string' ? req.body : Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
  if (!raw && req.readable !== false) {
    for await (const chunk of req) {
      raw += chunk;
      if (raw.length > MAX_BODY) throw Object.assign(new Error('Request too large'), { status: 413 });
    }
  }
  if (raw.length > MAX_BODY) throw Object.assign(new Error('Request too large'), { status: 413 });
  try { return raw ? JSON.parse(raw) : {}; } catch { throw Object.assign(new Error('Send JSON.'), { status: 400 }); }
}

function send(res, out) {
  res.statusCode = out.status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  const cdn = out.status === 200 ? CDN[out.cache] : null;
  res.setHeader('Cache-Control', cdn ? 'no-cache' : 'no-store');
  if (cdn) res.setHeader('Vercel-CDN-Cache-Control', cdn);
  res.setHeader('X-Robots-Tag', 'noindex');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(JSON.stringify(out.body));
}

/** @param getApi () => the createApi() instance (lazy, so env is read on the first request) */
export function nodeHandler(getApi, name) {
  return async (req, res) => {
    const method = ROUTES[name];
    try {
      if (req.method !== method) {
        res.setHeader('Allow', method);
        return send(res, { status: 405, body: { error: `Use ${method}.` } });
      }
      const input = method === 'GET'
        ? Object.fromEntries(new URL(req.url ?? '/', 'http://local').searchParams)
        : await readJson(req);
      return send(res, await getApi()[name](input, clientIp(req)));
    } catch (e) {
      if (e?.status === 400 || e?.status === 413) return send(res, { status: e.status, body: { error: e.message } });
      logLine('FAULTLINE_WEB_ERROR', { where: name, message: scrub(e?.message ?? e) }, 'error');
      return send(res, { status: 500, body: { error: 'Something went wrong on the Faultline server.' } });
    }
  };
}
