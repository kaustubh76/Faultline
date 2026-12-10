/**
 * Resolver wrappers. `safe` turns a thrown error into `{ error }` for the UI and logs one
 * FAULTLINE_ERROR line, so a failure the user sees is also in `forge logs`.
 * `clientError` logs what the space page reports about its own failures (FAULTLINE_CLIENT_ERROR):
 * Custom UI errors otherwise stay in the viewer's browser console.
 */
import { scrub, logLine } from '../log.js';

export const safe = (name, fn) => async (req) => {
  try {
    return await fn(req);
  } catch (e) {
    logLine('FAULTLINE_ERROR', {
      resolver: name,
      env: req?.context?.environmentType ?? null,
      status: e?.status ?? null,
      timeout: !!e?.timeout,
      message: scrub(e?.message ?? e),
    }, 'error');
    return {
      error: String(e?.message ?? e),
      ...(e?.status ? { status: e.status } : {}),
      ...(e?.timeout ? { timeout: true } : {}),
    };
  }
};

export function clientError(payload = {}, context = {}) {
  logLine('FAULTLINE_CLIENT_ERROR', {
    where: scrub(payload?.where, 40),
    mode: payload?.mode === 'sample' ? 'sample' : 'real',
    build: scrub(payload?.build, 60),
    env: context?.environmentType ?? null,
    message: scrub(payload?.message),
  }, 'error');
  return { ok: true };
}
