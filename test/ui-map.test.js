import test from 'node:test';
import assert from 'node:assert/strict';
import { renderMap, rankTeams, edgeLabel, MAX_TEAMS } from '../src/ui/map.js';
import { createSample, sampleView } from '../src/ui/playground.js';

const view = sampleView(createSample());
const count = (s, re) => (s.match(re) ?? []).length;

test('one node per team, busiest first, never more than ten', () => {
  const svg = renderMap(view, { width: 640, height: 380 });
  assert.equal(count(svg, /<g class="team/g), 5);
  const many = { teamMatrix: Array.from({ length: 14 }, (_, i) => ({ teams: [`t${i}`, `t${i + 1}`], names: [`T${i}`, `T${i + 1}`], required: 1, actual: 1, links: 1, forward: 1, coverage: 0, gap: 'fault' })) };
  assert.equal(rankTeams(many.teamMatrix).length, MAX_TEAMS);
  assert.equal(count(renderMap(many, { width: 640, height: 380 }), /<g class="team/g), MAX_TEAMS);
});

test('arrows follow the direction of the links', () => {
  const one = (forward, links) => renderMap({ teamMatrix: [{ teams: ['a', 'b'], names: ['A', 'B'], required: 1, actual: 0, links, forward, coverage: 0, gap: 'fault' }] }, { width: 600, height: 380 });
  assert.match(one(1, 1), /class="dep fault"[^>]*marker-end/);
  assert.doesNotMatch(one(1, 1), /marker-start/);
  assert.match(one(0, 1), /marker-start/);
  assert.doesNotMatch(one(0, 1), /marker-end/);
  const both = one(1, 2);
  assert.match(both, /marker-end/);
  assert.match(both, /marker-start/);
});

test('focusing a team fades the lines and teams it does not touch', () => {
  const svg = renderMap(view, { width: 640, height: 380, focus: { team: 'idn' } });
  assert.match(svg, /data-team="idn" tabindex="0" role="button" aria-pressed="true"/);
  for (const path of svg.match(/<path d="[^"]*" class="dep [^"]*"/g)) {
    const dimmed = /dim/.test(path);
    assert.ok(dimmed || path.includes('fault') || path.includes('ok'));
  }
  assert.ok(count(svg, /class="dep [^"]*dim/g) >= 1, 'some lines fade');
  assert.ok(count(svg, /class="team dim/g) >= 1, 'teams with no link to Identity fade');
});

test('names are escaped and an empty org says so', () => {
  const svg = renderMap({ teamMatrix: [{ teams: ['x', 'y'], names: ['<b>X</b>', 'Y & co'], required: 1, actual: 1, links: 1, forward: 1, coverage: 1, gap: 'healthy' }] }, { width: 600, height: 380 });
  assert.doesNotMatch(svg, /<b>X/);
  assert.match(svg, /&lt;b&gt;X/);
  assert.match(renderMap({ teamMatrix: [] }), /No cross-team dependencies/);
  assert.match(edgeLabel({ names: ['A', 'B'], required: 2, links: 2, coverage: 0.25, gap: 'fault' }), /2 dependencies, 25% covered by conversation. A fault line./);
});
