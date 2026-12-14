/** The hourly scheduled job: follow up open bridges (and, until Phase 2 ends, the Day-1 probes). */
import { checkBridges } from '../service.js';
import { heartbeat, selfTest } from '../heartbeat.js';

/** Hourly: has each open bridge connected? Nudge once after 48 h; go quiet after 7 days. */
export async function hourly(event) {
  const report = await checkBridges();
  await heartbeat({ bridges: report.length }); // Day-1 probes, removed before the freeze (plan: Fri 18)
  await selfTest(event?.context?.cloudId).catch((e) => console.log(`FAULTLINE_SELFTEST ${JSON.stringify({ error: String(e?.message ?? e).slice(0, 200) })}`));
  return { bridges: report.length };
}
