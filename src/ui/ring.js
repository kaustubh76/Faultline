/**
 * The risk ring: a 0–100 arc drawn with SVG attributes only (pathLength + stroke-dasharray), so it
 * works under Forge Custom UI's content policy. CSS animates it in from empty.
 */
import { riskClass } from './format.js';

export function riskRing(risk, { size = 40, covered = false, label = null } = {}) {
  const c = size / 2;
  const r = c - 3.5;
  const v = covered ? 100 : Math.max(0, Math.min(100, Math.round(risk ?? 0)));
  const cls = covered ? 'ok' : riskClass(v);
  const text = covered ? '✓' : String(v);
  const aria = label ?? (covered ? 'Covered' : `Risk ${v} of 100`);
  return `<svg class="ring ${cls}" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" role="img" aria-label="${aria}">`
    + `<circle class="ring-track" cx="${c}" cy="${c}" r="${r}" pathLength="100"/>`
    + `<circle class="ring-fill" cx="${c}" cy="${c}" r="${r}" pathLength="100" stroke-dasharray="${v} 100" transform="rotate(-90 ${c} ${c})"/>`
    + `<text class="ring-num" x="${c}" y="${c}" text-anchor="middle" dominant-baseline="central">${text}</text></svg>`;
}
