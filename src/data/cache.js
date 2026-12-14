/**
 * Small KVS helpers: JSON records with an optional expiry, and listing by key prefix.
 * Values must stay under the 240 KB KVS limit. There is deliberately no shared cache of
 * user-context data: what one person may see must never be served to another (WP3).
 */
import { kvs, WhereConditions } from '@forge/kvs';

export const MINUTES = (value) => ({ value, unit: 'MINUTES' });
export const DAYS = (value) => ({ value, unit: 'DAYS' });

export const store = {
  get: (key) => kvs.get(key).catch(() => null),
  /** @param ttl optional { value, unit } from MINUTES() or DAYS(): KVS deletes the record then. */
  set: (key, value, ttl) => (ttl ? kvs.set(key, value, { ttl }) : kvs.set(key, value)),
  delete: (key) => kvs.delete(key).catch(() => {}),
  /** Every value whose key starts with `prefix` (paged, at most `max`). */
  async list(prefix, max = 500) {
    const out = [];
    let cursor;
    do {
      let q = kvs.query().where('key', WhereConditions.beginsWith(prefix)).limit(Math.min(100, max - out.length));
      if (cursor) q = q.cursor(cursor);
      const page = await q.getMany();
      for (const r of page.results ?? []) out.push(r.value);
      cursor = page.nextCursor;
    } while (cursor && out.length < max);
    return out;
  },
};
