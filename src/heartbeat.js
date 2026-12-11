/**
 * Day-1 heartbeat (Phase 1d, docs/verified.md): the hourly job logs one FAULTLINE_HOURLY line,
 * which proves this install's functions run and that their output reaches `forge logs` with no
 * one in Jira. It also lists the site's space keys and types (no names), for direct page links.
 * Deleted in Phase 2 with the other probes.
 */
import api, { route } from '@forge/api';

export async function heartbeat(extra = {}) {
  const line = { at: new Date().toISOString(), node: process.version, ...extra };
  try {
    const res = await api.asApp().requestJira(route`/rest/api/3/project/search?maxResults=50`);
    const body = await res.json().catch(() => ({}));
    if (res.ok) line.spaces = (body.values ?? []).map((p) => ({ key: p.key, type: p.projectTypeKey, style: p.style }));
    else line.error = `Jira ${res.status}`;
  } catch (e) {
    line.error = String(e?.message ?? e).slice(0, 200);
  }
  console.log(`FAULTLINE_HOURLY ${JSON.stringify(line)}`);
}
