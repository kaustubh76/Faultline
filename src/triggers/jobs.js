/** The hourly scheduled job: follow up open bridges. */
import { checkBridges } from '../service.js';
import { logLine } from '../log.js';

/** Counts only, for `forge logs`: how many open bridges were checked and what happened to them. */
export function bridgeLogFields(report = []) {
  const count = (pred) => report.filter(pred).length;
  return {
    checked: report.length,
    nudged: count((r) => r.action === 'nudge'),
    connected: count((r) => r.status === 'connected'),
    stale: count((r) => r.status === 'stale'),
  };
}

/** Hourly: has each open bridge connected? Nudge once after 48 h; go quiet after 7 days. */
export async function hourly() {
  const report = await checkBridges();
  logLine('FAULTLINE_BRIDGES', bridgeLogFields(report));
  return { bridges: report.length };
}
