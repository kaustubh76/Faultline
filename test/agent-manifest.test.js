import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import YAML from 'yaml';
import { agentManifest, agentManifestModule, agentManifestPlugin, frontmatter } from '../scripts/agent-manifest.mjs';

const m = agentManifest();

test('agent manifest: one agent, three skills, four actions and one MCP server, as manifest.yml says', () => {
  assert.deepEqual(m.counts, { agent: 1, skill: 3, action: 4, mcp: 1 });
  assert.equal(m.agent.key, 'faultline-broker');
  assert.equal(m.agent.name, 'Faultline Broker');
  assert.ok(m.agent.conversationStarters.length >= 3);
  assert.equal(m.mcp.key, 'faultline-mcp');
  assert.deepEqual(JSON.parse(JSON.stringify(m)), m, 'plain JSON');
});

test('agent manifest: every agent action, skill tool and MCP tool is a real action', () => {
  const actions = new Set(m.actions.map((a) => a.key));
  for (const a of m.agent.actions) assert.ok(actions.has(a), `agent action ${a}`);
  for (const s of m.skills) {
    assert.ok(s.tools.length, `${s.key} uses at least one action`);
    for (const t of s.tools) assert.ok(actions.has(t), `${s.key} tool ${t}`);
    for (const t of s.allowedTools) assert.ok(actions.has(t), `${s.key} allowed tool ${t}`);
    assert.deepEqual([...s.allowedTools].sort(), [...s.tools].sort(), `${s.key}: SKILL.md allows the tools the manifest gives it`);
    assert.ok(s.description.length > 40, `${s.key} has its SKILL.md description`);
  }
  for (const t of m.mcp.tools) assert.ok(actions.has(t), `MCP tool ${t}`);
  assert.deepEqual(m.agent.skills, m.skills.map((s) => s.key));
});

test('agent manifest: open-bridge is the one write, and its skill says so', () => {
  const verbs = Object.fromEntries(m.actions.map((a) => [a.key, a.verb]));
  assert.equal(verbs['open-bridge'], 'CREATE');
  for (const k of ['find-fault-lines', 'check-coordination', 'who-to-talk-to']) assert.equal(verbs[k], 'GET', k);
  const bridge = m.actions.find((a) => a.key === 'open-bridge');
  assert.deepEqual(bridge.inputs.map((i) => [i.name, i.required]), [['fromKey', true], ['toKey', true], ['agenda', false]]);
  assert.equal(m.skills.find((s) => s.key === 'open-a-bridge').writes, 'One comment on each of the two work items, as the person asking');
  assert.equal(m.skills.find((s) => s.key === 'review-sprint-coordination').writes, null);
  for (const a of m.actions) assert.equal(a.description, a.description.trim());
});

test('agent manifest: the excerpt is short YAML with the agent, skills, actions and MCP server', () => {
  assert.match(m.excerpt, /faultline-broker/);
  assert.ok(m.excerpt.trimEnd().split('\n').length < 80, `${m.excerpt.split('\n').length} lines`);
  const back = YAML.parse(m.excerpt).modules;
  assert.deepEqual(Object.keys(back), ['rovo:agent', 'rovo:skill', 'action', 'rovo:mcp']);
  assert.deepEqual(back.action.find((a) => a.key === 'open-bridge'), { key: 'open-bridge', name: 'Open a bridge', actionVerb: 'CREATE' });
  assert.ok(!/inputs:/.test(m.excerpt), 'action inputs stay out of the excerpt');
});

test('frontmatter: the YAML between the leading --- lines', () => {
  assert.deepEqual(frontmatter('---\nname: x\nallowed-tools: a b\n---\n# Body\n'), { name: 'x', 'allowed-tools': 'a b' });
  assert.deepEqual(frontmatter('# No frontmatter'), {});
});

test('virtual:agent-manifest: the plugin serves `export default <JSON>`, and esbuild bundles it', async () => {
  const text = agentManifestModule();
  assert.ok(text.startsWith('export default '));
  assert.deepEqual(JSON.parse(text.slice('export default '.length)), m);

  // The plugin's own hooks, as esbuild calls them.
  const hooks = {};
  agentManifestPlugin().setup({ onResolve: (o, fn) => { hooks.resolve = { o, fn }; }, onLoad: (o, fn) => { hooks.load = { o, fn }; } });
  assert.ok(hooks.resolve.o.filter.test('virtual:agent-manifest'));
  assert.ok(!hooks.resolve.o.filter.test('virtual:agent-manifest-x'));
  const resolved = hooks.resolve.fn({ path: 'virtual:agent-manifest' });
  assert.equal(resolved.namespace, hooks.load.o.namespace);
  const loaded = hooks.load.fn(resolved);
  assert.deepEqual(JSON.parse(loaded.contents.replace(/^export default /, '')), m);
  assert.ok(loaded.watchFiles.some((f) => f.endsWith('manifest.yml')) && loaded.watchFiles.some((f) => f.endsWith('SKILL.md')));

  const out = await build({
    stdin: { contents: "import manifest from 'virtual:agent-manifest'; export const counts = manifest.counts;", resolveDir: process.cwd() },
    bundle: true, format: 'esm', write: false, logLevel: 'silent', plugins: [agentManifestPlugin()],
  });
  const mod = await import(`data:text/javascript,${encodeURIComponent(out.outputFiles[0].text)}`);
  assert.deepEqual(mod.counts, { agent: 1, skill: 3, action: 4, mcp: 1 });
});
