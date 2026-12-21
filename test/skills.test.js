import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';
import { issueKeyOf, checkCoordination, whoToTalkTo } from '../src/actions/index.js';

// The Broker's rovo:skill modules, the agent settings and the MCP tool list, checked the way
// `forge lint` / `forge deploy` check them (@forge/manifest 13.11 skill-file rules), so a broken
// skill fails here before it fails a production deploy.
const root = new URL('..', import.meta.url).pathname;
const manifest = parse(fs.readFileSync(path.join(root, 'manifest.yml'), 'utf8'));
const mods = manifest.modules;
const actionKeys = new Set(mods.action.map((a) => a.key));
const agent = mods['rovo:agent'].find((a) => a.key === 'faultline-broker');
const skills = mods['rovo:skill'] ?? [];

const FRONTMATTER = new Set(['name', 'description', 'compatibility', 'metadata', 'license', 'allowed-tools']);
const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const CLAIMS = /PR reviews?|pull requests?|\bmeetings?\b|calendar|co-?edit|assign(ed)? the Broker|Broker can be assigned/i;

function readSkill(dir) {
  const text = fs.readFileSync(path.join(root, dir, 'SKILL.md'), 'utf8');
  const m = text.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  assert.ok(m, `${dir}/SKILL.md has --- frontmatter --- and a body`);
  return { front: parse(m[1]), body: m[2] };
}

test('the Broker uses exactly the three Faultline skills', () => {
  assert.deepEqual(skills.map((s) => s.key), ['check-dependencies-before-work', 'review-sprint-coordination', 'open-a-bridge']);
  assert.deepEqual(agent.skills, skills.map((s) => s.key));
});

for (const s of skills) {
  test(`skill ${s.key} passes the Forge skill-file rules`, () => {
    const dir = s.source.dir;
    assert.equal(path.basename(dir), s.key, 'the directory is named after the skill');
    const { front, body } = readSkill(dir);
    for (const k of Object.keys(front)) assert.ok(FRONTMATTER.has(k), `unknown frontmatter field ${k}`);
    assert.equal(front.name, path.basename(dir), 'name matches the directory');
    assert.match(front.name, NAME);
    assert.ok(front.name.length <= 55, 'name leaves room for the app tag (55 characters)');
    assert.ok(front.description.length >= 50 && front.description.length <= 1024, 'description is 50-1024 characters');
    assert.ok(!front.compatibility || front.compatibility.length <= 500);
    for (const v of Object.values(front.metadata ?? {})) assert.equal(typeof v, 'string', 'metadata values are strings');

    const tools = s.dependencies.tools;
    for (const t of tools) assert.ok(actionKeys.has(t), `${t} is an action in this app`);
    assert.deepEqual(front['allowed-tools'].split(' ').sort(), [...tools].sort(), 'allowed-tools equals dependencies.tools');
    for (const t of tools) assert.match(body, new RegExp(`\\b${t}\\b`), `the body says how it uses ${t}`);

    assert.ok(body.trim().split('\n').length <= 500, 'body is at most 500 lines');
    for (const ref of body.match(/references\/[A-Za-z0-9_./-]+/g) ?? []) {
      assert.ok(fs.statSync(path.join(root, dir, ref)).isFile(), `${ref} exists`);
    }
  });

  test(`skill ${s.key} makes no PR, meeting or co-editing claims`, () => {
    for (const f of fs.readdirSync(path.join(root, s.source.dir), { recursive: true })) {
      const file = path.join(root, s.source.dir, f);
      if (!fs.statSync(file).isFile()) continue;
      const hits = fs.readFileSync(file, 'utf8').split('\n').filter((l) => CLAIMS.test(l));
      assert.deepEqual(hits, [], `${f}: ${hits.join(' | ')}`);
    }
  });
}

test('only the bridge skill can write, and the read skills never name open-bridge as a tool', () => {
  const writers = skills.filter((s) => s.dependencies.tools.includes('open-bridge')).map((s) => s.key);
  assert.deepEqual(writers, ['open-a-bridge']);
  const bridge = readSkill(skills.find((s) => s.key === 'open-a-bridge').source.dir).body;
  assert.match(bridge, /after the person says yes/, 'the bridge skill asks first');
  assert.match(bridge, /Never open a bridge on the sample org/);
});

test('the Broker has an icon, a sample-org starter and keeps one follow-up prompt', () => {
  const [res, file] = agent.icon.replace(/^resource:/, '').split(';');
  const dir = manifest.resources.find((r) => r.key === res).path;
  const png = fs.readFileSync(path.join(root, dir, file));
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
  assert.ok(agent.conversationStarters.some((c) => /sample org/i.test(c)), 'a judge on an empty site can try the sample');
  for (const c of agent.conversationStarters) assert.ok(c.length <= 85, `starter fits Rovo's 85 characters: ${c}`);
  assert.equal(typeof agent.followUpPrompt, 'string');
});

test('MCP exposes the three reads and open-bridge; every tool is an action', () => {
  const mcp = mods['rovo:mcp'][0];
  assert.deepEqual(mcp.tools, ['find-fault-lines', 'check-coordination', 'who-to-talk-to', 'open-bridge']);
  for (const t of mcp.tools) assert.ok(actionKeys.has(t));
  const bridge = mods.action.find((a) => a.key === 'open-bridge');
  assert.equal(bridge.actionVerb, 'CREATE', 'the write stays a CREATE, so Rovo asks before it runs');
});

test('the one-item actions take the work item open in Jira when no key is given', () => {
  for (const key of ['check-coordination', 'who-to-talk-to']) {
    assert.equal(mods.action.find((a) => a.key === key).inputs.issueKey.required, false, key);
  }
  const ctx = { jira: { issueKey: 'mobl-8' } };
  assert.equal(issueKeyOf({}, ctx), 'MOBL-8');
  assert.equal(issueKeyOf({ issueKey: '' }, ctx), 'MOBL-8', 'Rovo may send an empty optional input');
  assert.equal(issueKeyOf({ issueKey: '  ' }, ctx), 'MOBL-8');
  assert.equal(issueKeyOf({ issueKey: 'pay-142' }, ctx), 'PAY-142', 'a key given wins over the context');
  assert.equal(issueKeyOf({}, {}), '');
});

test('with no key and no work item open, both actions refuse in one sentence', async () => {
  for (const fn of [checkCoordination, whoToTalkTo]) {
    const res = await fn({ context: {} });
    assert.equal(res.error, 'Give a work item key, for example PAY-142.');
  }
});
