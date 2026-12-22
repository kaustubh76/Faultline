// Stand-in for @forge/bridge in a plain browser: serves real engine + summary output.
// The URL hash picks a mode: #empty, #slow, #error, #reject, #messy, #boom (see run.mjs).
import { analyse, congruenceTrend } from '../../src/engine/faultline.js';
import { demoSnapshot, DEMO_NOW } from '../../src/engine/scenario.js';
import { summarise } from '../../src/summary.js';

const calls = (window.__calls = []);
const mode = location.hash.slice(1);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const EVIL = '<img src=x onerror="window.__pwned=1">';

/** Real-shaped data with the awkward parts real sites have: 12 spaces, unassigned work, no due dates, HTML in names. */
function messySnapshot() {
  const snap = demoSnapshot();
  const extra = Array.from({ length: 7 }, (_, i) => ({ id: `x${i}`, name: i === 0 ? `Team ${EVIL}` : `Space ${i} & "Co"` }));
  const teams = [...snap.teams, ...extra];
  const people = [...snap.people, ...extra.map((t, i) => ({ id: `p${i}`, name: i === 0 ? `Dev ${EVIL}` : `Person ${i}`, kind: 'human', teams: [t.id] }))];
  const workItems = [...snap.workItems, ...extra.map((t, i) => ({
    key: `X${i}-1`, summary: `Work ${EVIL}`, assignee: i % 3 === 0 ? null : `p${i}`, team: t.id,
    dueDate: i % 2 ? null : '2026-12-20', priority: i % 2 ? undefined : 'High', status: 'In Progress',
  }))];
  const links = [...snap.links, ...extra.map((t, i) => ({ from: `X${i}-1`, to: i ? `X${i - 1}-1` : 'PAY-142', type: 'blocks' }))];
  return { ...snap, teams, people, workItems, links };
}

function realView(snap) {
  // Real-data path: names come from Atlassian Teams; computed 20 minutes ago, cached.
  const v = summarise(snap, analyse(snap, { now: DEMO_NOW }), ['Talk map covers the first 25 of 31 owners.'], { trend: congruenceTrend(snap, { now: DEMO_NOW }), stats: { seed: 14, linked: 3, egoIssues: 20, threads: 31, people: 13 } });
  return { ...v, computedAt: new Date(Date.now() - 20 * 60000).toISOString(), cached: true, bridges: [
    { from: 'IDN-80', to: 'MOB-35', status: 'nudged', openedAt: '2026-12-04T10:00:00Z' },
    // A bridge that worked on a low-risk dependency: a fresh reply can leave it a hair under full coverage.
    { from: 'PLAT-25', to: 'MOB-40', status: 'connected', openedAt: '2026-12-05T09:00:00Z', connectedAt: '2026-12-05T13:00:00Z', agenda: 'Agree the rate-limit headers MOB-40 reads before Platform sprint 31 ends' },
  ] };
}

/** A sprint view: the window fields src/window.js adds (one sprint ending 2026-12-17; anything due later lands late). */
function sprintView(v, sprint) {
  const ends = '2026-12-17';
  return {
    ...v,
    window: { sprint, workItems: 9, ...(sprint === 'backlog' ? {} : { sprints: [{ name: 'Payments sprint 14', ends, daysLeft: 10, workItems: 9 }] }) },
    faultLines: v.faultLines.map((f) => {
      if (f.linkType === 'relates') return f;
      const blockerDue = f.due ? { due: f.due, dueKind: f.dueKind ?? 'due', dueLabel: f.dueLabel, dueKey: f.from } : null;
      return { ...f, blockerDue, ...(sprint === 'backlog' ? {} : { beforeSprintEnds: !!blockerDue && blockerDue.due <= ends }) };
    }),
  };
}

export const invoke = async (name, payload) => {
  calls.push([name, payload]);
  if (name === 'projectFaults' && payload?.sprint) return sprintView(realView(demoSnapshot()), payload.sprint);
  if (name === 'projectFaults') {
    if (mode === 'empty') return { congruence: 1, requirements: 0, faultLines: [], covered: [], teamMatrix: [], notes: [], computedAt: new Date().toISOString(), bridges: [] };
    if (mode === 'slow') { await wait(3000); return realView(demoSnapshot()); }
    if (mode === 'error') return { error: 'Jira 403 on /rest/api/3/search/jql', status: 403 };
    if (mode === 'reject') throw new Error('Invocation failed: network');
    if (mode === 'messy') return realView(messySnapshot());
    if (mode === 'boom') return { ...realView(demoSnapshot()), teamMatrix: null };
    return realView(demoSnapshot());
  }
  if (name === 'myFaults') {
    // "My work" as Arjun: his PAY-142 and what it depends on, across spaces.
    if (mode === 'mine-empty') return { congruence: 1, requirements: 0, faultLines: [], covered: [], teamMatrix: [], notes: [], computedAt: new Date().toISOString(), bridges: [], scope: 'mine' };
    const snap = demoSnapshot();
    const mine = snap.links.filter((l) => l.from === 'PAY-142' || l.to === 'PAY-142');
    return { ...realView({ ...snap, links: mine }), scope: 'mine', stats: { seed: 1, linked: mine.length, egoIssues: 6, threads: 9, people: 4 } };
  }
  if (name === 'openBridge') return { ok: true, bridge: { ...payload, status: 'open', openedAt: new Date().toISOString() } };
  return { ok: true };
};
export const view = { theme: { enable: async () => {} }, getContext: async () => ({ environmentType: 'PRODUCTION' }) };
export const requestJira = async () => new Response('{}', { status: 200 });
export const requestTeamworkGraph = async () => ({ data: null });
export const router = { navigate: async (u) => calls.push(['router.navigate', u]) };
export const rovo = { isEnabled: async () => true, open: async (p) => calls.push(['rovo.open', p]) };
export const showFlag = (f) => { calls.push(['flag', f.title]); return { close: async () => {} }; };
