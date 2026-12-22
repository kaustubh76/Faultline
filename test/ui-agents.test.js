// The ship window's lanes, the agent's loop and the agent hero: pure renderers shared by the Jira tab
// and the public site.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { laneOf, renderRunway } from '../src/ui/runway.js';
import { renderLoop, bridgeSteps, closedIn } from '../src/ui/loop.js';
import { renderAgentHero, renderSkills } from '../src/ui/agentHero.js';
import { agentManifest } from '../scripts/agent-manifest.mjs';

const NOW = Date.parse('2026-12-22T09:00:00Z');
const fault = (over = {}) => ({ from: 'MOBL-12', to: 'MC-42', risk: 80, linkType: 'blocks', owners: ['Alana Grant', 'Cassi Owens'], due: '2026-12-22', ...over });

test('a blocker still open on the sprint\'s last day is tight, not fine', () => {
  const f = fault({ blockerDue: { due: '2026-12-22' }, beforeSprintEnds: true });
  const lane = laneOf(f, NOW, { ends: ['2026-12-22'] });
  assert.equal(lane.tone, 'tight');
  assert.match(lane.text, /due today: the sprint's last day/);
  assert.equal(laneOf(fault({ blockerDue: { due: '2026-12-21' }, beforeSprintEnds: true }), NOW, { ends: ['2026-12-22'] }).tone, 'tight', 'the day before the end');
  assert.equal(laneOf(fault({ blockerDue: { due: '2026-12-18' }, beforeSprintEnds: true }), NOW, { ends: ['2026-12-22'] }).tone, 'ok', 'four days to spare');
});

test('late and overdue blockers, and a bridge that worked', () => {
  assert.equal(laneOf(fault({ blockerDue: { due: '2027-01-08' }, beforeSprintEnds: false }), NOW).tone, 'late');
  assert.equal(laneOf(fault({ blockerDue: { due: '2026-12-01' }, blockerOverdue: true, beforeSprintEnds: false }), NOW).tone, 'late');
  assert.equal(laneOf(fault({ healed: true }), NOW).tone, 'healed');
});

test('the runway puts late first, then tight, and counts both in its sentence', () => {
  const view = {
    computedAt: new Date(NOW).toISOString(),
    window: { sprint: 'current', sprints: [{ name: 'Baltimore Sprint 24', ends: '2026-12-22', daysLeft: 0, workItems: 4 }] },
    faultLines: [
      fault({ to: 'A-1', blockerDue: { due: '2026-12-22' }, beforeSprintEnds: true }),
      fault({ to: 'A-2', risk: 60, blockerDue: { due: '2027-01-08' }, beforeSprintEnds: false }),
      fault({ to: 'A-3', risk: 10 }),
    ],
  };
  const html = renderRunway(view, { now: NOW, healed: [fault({ from: 'MOBL-4', to: 'MOBL-8', risk: 0 })] });
  const order = [...html.matchAll(/<li class="lane (\w+)" data-key="([^"]+)"/g)].map((m) => `${m[1]}:${m[2].replace(/&gt;/g, '>')}`);
  assert.deepEqual(order, ['late:MOBL-12>A-2', 'tight:MOBL-12>A-1', 'healed:MOBL-4>MOBL-8']);
  assert.match(html, /<b>2 of 2<\/b> open fault lines could derail Baltimore Sprint 24 \(ends today\)/);
  assert.match(html, /Baltimore Sprint 24<\/b> · ends today · 4 work items/);
});

test('the loop shows each bridge with what happened, connected first', () => {
  const bridges = [
    { from: 'MOBL-12', to: 'MC-42', status: 'stale', openedAt: '2026-12-15T10:00:00Z' },
    { from: 'MOBL-4', to: 'MOBL-8', status: 'connected', openedAt: '2026-12-22T05:00:00Z', connectedAt: '2026-12-22T09:30:00Z', agenda: 'Agree the password rules' },
  ];
  const html = renderLoop(bridges, { scope: 'MOBL', now: NOW });
  assert.ok(html.indexOf('MOBL-4') < html.indexOf('MOBL-12'), 'the connected one first');
  assert.match(html, /2 bridges<\/b> opened in MOBL, <b class="okt">1 closed<\/b>/);
  assert.match(html, /closed in 5 h/);
  assert.match(html, /To settle: Agree the password rules/);
  assert.match(html, /Went quiet after 7 days/);
  assert.deepEqual(bridgeSteps({ status: 'open', openedAt: 'x' }).map((s) => s[1]), ['done', 'now', 'todo']);
  assert.equal(closedIn({ openedAt: '2026-12-22T05:00:00Z' }), '');
  assert.match(renderLoop([], { scope: 'MOBL' }), /No bridges yet in MOBL/);
  const evil = renderLoop([{ from: '<b>', to: 'X', status: 'open', openedAt: '' }]);
  assert.match(evil, /&lt;b&gt;/);
  assert.doesNotMatch(evil, /<b><b>/, 'keys are escaped');
});

test('the agent hero ticks every module from the real manifest, and lists the three skills', () => {
  const m = agentManifest();
  const hero = renderAgentHero(m);
  assert.equal((hero.match(/<li class="ok">/g) ?? []).length, 4);
  assert.match(hero, /Reusable <code>rovo:skill<\/code> ×3/);
  assert.match(hero, /3 read, 1 write after a yes/);
  const skills = renderSkills(m);
  assert.equal((skills.match(/data-skill-try=/g) ?? []).length, 3);
  assert.match(skills, /data-skill-try="open-a-bridge">Draft one in Triage/);
});
