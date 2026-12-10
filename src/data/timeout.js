/**
 * Stop waiting for a slow call. The call itself may still finish in the background; its result
 * is ignored. The error carries `timeout: true` so callers can say "took too long" in plain words.
 * Browser-safe (the space page uses it too).
 */
export function withTimeout(promise, ms, what = 'The request') {
  let timer;
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error(`${what} took longer than ${Math.round(ms / 1000)} s`), { timeout: true })), ms);
  });
  return Promise.race([Promise.resolve(promise), late]).finally(() => clearTimeout(timer));
}
