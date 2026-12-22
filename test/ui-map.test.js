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

test('teams that only talk, with no dependency between them, are left off the map and counted (22 Dec)', () => {
  // A live site where everyone is in most Atlassian Teams: six graph teams that only talk to each
  // other, next to two teams that share a fault line.
  const talkOnly = Array.from({ length: 6 }, (_, i) => ({ teams: [`g${i}`, `g${(i + 1) % 6}`], names: [`G${i}`, `G${(i + 1) % 6}`], required: 0, actual: 4, links: 0, forward: 0, coverage: null, gap: 'none' }));
  const fault = { teams: ['orbit', 'mkt'], names: ['Team Orbit', 'Marketing'], required: 2, actual: 0, links: 2, forward: 2, coverage: 0, gap: 'fault' };
  const talk = { teams: ['orbit', 'g0'], names: ['Team Orbit', 'G0'], required: 0, actual: 9, links: 0, forward: 0, coverage: null, gap: 'none' };
  const teamMatrix = [...talkOnly, fault, talk];
  assert.deepEqual(rankTeams(teamMatrix).map((t) => t.name), ['Team Orbit', 'Marketing']);
  const svg = renderMap({ teamMatrix }, { width: 640, height: 380 });
  assert.equal(count(svg, /<g class="team/g), 2);
  assert.equal(count(svg, /class="talk/g), 0, 'no talk lines to teams that are not on the map');
  assert.match(svg, /6 more teams talk here but share no dependency, so they are left off/);
  assert.doesNotMatch(renderMap(view, { width: 640, height: 380 }), /left off/, 'the sample has none');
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

test('a team from the Teamwork Graph gets a marked node; other teams and the sample do not (21 Dec)', () => {
  const cell = { teams: ['ari:cloud:identity::team/m', 'team:vault'], names: ['Marketing', 'Team Vault'], graph: [true, false], required: 1, actual: 0, links: 1, forward: 1, coverage: 0, gap: 'fault' };
  assert.deepEqual(rankTeams([cell]).map((t) => [t.name, t.graph]), [['Marketing', true], ['Team Vault', false]]);
  const svg = renderMap({ teamMatrix: [cell] }, { width: 600, height: 380 });
  assert.equal(count(svg, /class="srcmark"/g), 1, 'one marker, on Marketing only');
  assert.match(svg, /aria-label="Marketing: 1 fault line\. Team from the Teamwork Graph\./);
  assert.doesNotMatch(svg, /aria-label="Team Vault[^"]*Teamwork Graph/);
  assert.equal(count(renderMap(view, { width: 640, height: 380 }), /srcmark/g), 0, 'the sample has no graph teams');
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

test('ten teams fit without their circles overlapping, at full and phone width', () => {
  const names = ['Payments', 'Identity', 'Platform', 'Mobile', 'Data & Risk', 'Space 1 & "Co"', 'Space 2', 'Space 3', 'Space 4', 'Space 5'];
  const teamMatrix = names.map((n, i) => ({ teams: [`t${i}`, `t${(i + 1) % 10}`], names: [n, names[(i + 1) % 10]], required: 1, actual: 0, links: 1, forward: 1, coverage: 0, gap: 'fault' }));
  for (const [width, height] of [[600, 360], [380, 300]]) {
    const svg = renderMap({ teamMatrix }, { width, height });
    const circles = [...svg.matchAll(/<circle cx="([\d.]+)" cy="([\d.]+)" r="([\d.]+)"/g)].map((m) => m.slice(1).map(Number));
    assert.equal(circles.length, 10);
    for (let i = 0; i < 10; i++) for (let j = i + 1; j < 10; j++) {
      const [x1, y1, r] = circles[i];
      const [x2, y2] = circles[j];
      assert.ok(Math.hypot(x1 - x2, y1 - y2) >= 2 * r, `${width}px: circles ${i} and ${j} overlap`);
    }
    for (const [x, y, r] of circles) assert.ok(x - r >= 0 && x + r <= width && y - r >= 0 && y + r <= height, `${width}px: a circle leaves the figure`);
  }
});

test('the coding-agent card points at this app', async () => {
  const fs = await import('node:fs');
  const { APP_UUID, MCP_COMMAND } = await import('../src/ui/agents.js');
  const manifest = fs.readFileSync(new URL('../manifest.yml', import.meta.url), 'utf8');
  assert.ok(manifest.includes(`ari:cloud:ecosystem::app/${APP_UUID}`), 'APP_UUID matches manifest.yml');
  assert.match(MCP_COMMAND, new RegExp(`^claude mcp add --transport http faultline https://mcp\\.atlassian\\.com/forge/${APP_UUID}$`));
});

test('no placeholder ids anywhere a person or agent copies from: the real MCP URL instead', async () => {
  const fs = await import('node:fs');
  const { MCP_URL } = await import('../src/ui/agents.js');
  const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
  for (const f of ['skills/faultline/SKILL.md', 'README.md']) assert.ok(read(f).includes(MCP_URL), `${f} gives the real MCP URL`);
  for (const f of ['skills/faultline/SKILL.md', 'README.md', 'scripts/setup.sh', 'assets/agent-prompt.md', 'static/space-page/index.html', 'manifest.yml']) {
    assert.doesNotMatch(read(f), /<[\w-]*(uuid|app-id)[\w-]*>|forge\/<|your-app-id/i, `${f} has no placeholder app id`);
  }
});

test('WP8 sparkline: a line and a dot, a readable label, no inline styles', async () => {
  const { renderSpark } = await import('../src/ui/map.js');
  const s = renderSpark([{ at: 'a', congruence: 0.26 }, { at: 'b', congruence: null }, { at: 'c', congruence: 0.575 }]);
  assert.match(s.svg, /<polyline points="[\d., ]+" class="spark-line"\/><circle/);
  assert.match(s.label, /26%, 58%/);
  assert.doesNotMatch(s.svg, /style=/);
  assert.deepEqual(renderSpark([{ at: 'a', congruence: 0.5 }]), { svg: '', label: '' });
  assert.deepEqual(renderSpark(null), { svg: '', label: '' });
});
