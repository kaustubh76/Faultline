/** Small KVS helpers: TTL cache and JSON records. Values must stay under the 240 KB KVS limit. */
import { kvs } from '@forge/kvs';

export function ttlCache(ttlMs) {
  return async (key, fn) => {
    const hit = await kvs.get(key).catch(() => null);
    if (hit && Date.now() - hit.at < ttlMs) return hit.value;
    const value = await fn();
    await kvs.set(key, { at: Date.now(), value }).catch(() => {});
    return value;
  };
}

export const store = {
  get: (key) => kvs.get(key).catch(() => null),
  set: (key, value) => kvs.set(key, value),
  delete: (key) => kvs.delete(key).catch(() => {}),
};
