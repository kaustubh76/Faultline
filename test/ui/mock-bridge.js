// Stand-in for @forge/bridge in a plain browser: serves real engine + summary output.
import { analyse } from '../../src/engine/faultline.js';
import { demoSnapshot, DEMO_NOW } from '../../src/engine/scenario.js';
import { summarise } from '../../src/summary.js';

const calls = (window.__calls = []);
const empty = location.hash === '#empty';
export const invoke = async (name, payload) => {
  calls.push([name, payload]);
  if (name === 'projectFaults') {
    if (empty) return { congruence: 1, requirements: 0, faultLines: [], covered: [], teamMatrix: [], notes: [], computedAt: new Date().toISOString(), bridges: [] };
    const snap = demoSnapshot();
    // Real-data path: names come from Atlassian Teams; computed 20 minutes ago, cached.
    const v = summarise(snap, analyse(snap, { now: DEMO_NOW }), ['Talk map covers the first 25 of 31 owners.']);
    return { ...v, computedAt: new Date(Date.now() - 20 * 60000).toISOString(), cached: true, bridges: [{ from: 'IDN-80', to: 'MOB-35', status: 'nudged', openedAt: '2026-12-04T10:00:00Z' }] };
  }
  if (name === 'openBridge') return { ok: true, bridge: { ...payload, status: 'open' } };
  return { ok: true };
};
export const view = { theme: { enable: async () => {} }, getContext: async () => ({ environmentType: 'PRODUCTION' }) };
export const requestJira = async () => new Response('{}', { status: 200 });
export const requestTeamworkGraph = async () => ({ data: null });
export const router = { navigate: async (u) => calls.push(['router.navigate', u]) };
export const rovo = { isEnabled: async () => true, open: async (p) => calls.push(['rovo.open', p]) };
export const showFlag = (f) => { calls.push(['flag', f.title]); return { close: async () => {} }; };
