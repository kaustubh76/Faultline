/**
 * The Rovo side of Faultline, read from the source of truth: manifest.yml (the agent, its skills,
 * actions and MCP server) and the frontmatter of each rovo-skills/<name>/SKILL.md. Pages show it
 * with `import manifest from 'virtual:agent-manifest'`, which agentManifestPlugin() resolves at
 * build time to `export default <JSON>`, so what the page says is what Forge deploys.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const VIRTUAL_ID = 'virtual:agent-manifest';

const list = (v) => (Array.isArray(v) ? v.map(String) : []);
const text = (v) => (typeof v === 'string' ? v.trim() : null);

/** The YAML block between the leading `---` lines of a SKILL.md (empty when there is none). */
export function frontmatter(md) {
  const m = String(md).match(/^---\r?\n([\s\S]*?)\r?\n---\s*(?:\r?\n|$)/);
  return m ? (YAML.parse(m[1]) ?? {}) : {};
}

function read(root) {
  const file = path.join(root, 'manifest.yml');
  const manifest = YAML.parse(fs.readFileSync(file, 'utf8'));
  const modules = manifest?.modules ?? {};
  const skillFiles = (modules['rovo:skill'] ?? []).map((s) => path.join(root, s.source?.dir ?? `rovo-skills/${s.key}`, 'SKILL.md'));
  return { modules, files: [file, ...skillFiles], skillFiles };
}

/** A plain, JSON-safe description of the agent, its skills, actions and MCP server. */
export function agentManifest({ root = ROOT } = {}) {
  const { modules, skillFiles } = read(root);
  const agents = modules['rovo:agent'] ?? [];
  const skillDefs = modules['rovo:skill'] ?? [];
  const actionDefs = modules.action ?? [];
  const mcps = modules['rovo:mcp'] ?? [];
  const a = agents[0] ?? {};
  const m = mcps[0] ?? {};

  const skills = skillDefs.map((s, i) => {
    const fm = fs.existsSync(skillFiles[i]) ? frontmatter(fs.readFileSync(skillFiles[i], 'utf8')) : {};
    return {
      key: s.key,
      name: text(fm.name) ?? s.key,
      description: text(fm.description),
      allowedTools: String(fm['allowed-tools'] ?? '').split(/[\s,]+/).filter(Boolean),
      tools: list(s.dependencies?.tools),
      writes: text(fm.metadata?.writes) ?? null,
    };
  });

  const actions = actionDefs.map((x) => ({
    key: x.key,
    name: x.name,
    verb: x.actionVerb,
    description: text(x.description),
    inputs: Object.entries(x.inputs ?? {}).map(([name, i]) => ({
      name,
      title: i?.title ?? name,
      type: i?.type ?? 'string',
      required: !!i?.required,
      description: text(i?.description),
    })),
  }));

  // The manifest as a reader would skim it: the agent, skills and MCP server, and each action's
  // key, name and verb (their long input descriptions are in `actions`).
  const excerpt = YAML.stringify({
    modules: {
      'rovo:agent': agents,
      'rovo:skill': skillDefs,
      action: actionDefs.map(({ key, name, actionVerb }) => ({ key, name, actionVerb })),
      'rovo:mcp': mcps,
    },
  }, { lineWidth: 0 });

  return {
    agent: {
      key: a.key,
      name: a.name,
      description: text(a.description),
      conversationStarters: list(a.conversationStarters),
      actions: list(a.actions),
      skills: list(a.skills),
    },
    skills,
    actions,
    mcp: { key: m.key, name: m.name, tools: list(m.tools) },
    counts: { agent: agents.length, skill: skillDefs.length, action: actionDefs.length, mcp: mcps.length },
    excerpt,
  };
}

/** The virtual module's source: `export default <JSON>`. */
export const agentManifestModule = (opts) => `export default ${JSON.stringify(agentManifest(opts))}`;

/** esbuild: `import manifest from 'virtual:agent-manifest'` becomes the JSON above, rebuilt when its files change. */
export function agentManifestPlugin(opts = {}) {
  const namespace = 'agent-manifest';
  return {
    name: 'agent-manifest',
    setup(build) {
      build.onResolve({ filter: /^virtual:agent-manifest$/ }, () => ({ path: VIRTUAL_ID, namespace }));
      build.onLoad({ filter: /.*/, namespace }, () => ({
        contents: agentManifestModule(opts),
        loader: 'js',
        watchFiles: read(opts.root ?? ROOT).files,
      }));
    },
  };
}
