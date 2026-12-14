/**
 * Small in-memory limits for the public site (per server instance). They keep one visitor from
 * hammering Jira or the AI service; the CDN cache in front of the reads does most of the work.
 */
export function limiter({ max, windowMs, now = () => Date.now() }) {
  const hits = new Map(); // id -> recent timestamps
  return {
    take(id = 'all') {
      const t = now();
      const recent = (hits.get(id) ?? []).filter((x) => t - x < windowMs);
      if (recent.length >= max) { hits.set(id, recent); return false; }
      recent.push(t);
      hits.set(id, recent);
      if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((x) => t - x < windowMs)) hits.delete(k);
      return true;
    },
  };
}
