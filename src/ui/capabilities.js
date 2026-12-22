/**
 * "Built for agents": Faultline's agent surface, drawn from its own manifest (the build turns
 * manifest.yml and rovo-skills/*\/SKILL.md into the `virtual:agent-manifest` module, so nothing here can
 * drift from what is deployed). Who calls it → the Faultline modules → the actions they use.
 * Selecting a node lights up everything connected to it. HTML strings; [data-cap=id] selects a node,
 * [data-try=action] (public site only) loads an action into the live console.
 */
import { esc } from './format.js';

const CALLERS = [
  { id: 'caller:you', name: 'You, in Rovo Chat or beside a work item', to: ['agent'] },
  { id: 'caller:rovo', name: 'Any Rovo agent that adds a Faultline skill', to: ['skills'] },
  { id: 'caller:mcp', name: 'Claude Code, Cursor and other MCP clients', to: ['mcp'] },
];

/** Every node with the ids of the nodes it uses. */
export function capabilityGraph(m) {
  const nodes = new Map();
  const add = (id, kind, name, uses = []) => nodes.set(id, { id, kind, name, uses });
  add('agent', 'rovo:agent', m?.agent?.name ?? 'Faultline Broker', [...(m?.agent?.skills ?? []).map((s) => `skill:${s}`), ...(m?.agent?.actions ?? []).map((a) => `action:${a}`)]);
  for (const s of m?.skills ?? []) add(`skill:${s.key}`, 'rovo:skill', s.key, (s.tools ?? s.allowedTools ?? []).map((t) => `action:${t}`));
  if (m?.mcp) add('mcp', 'rovo:mcp', m.mcp.name ?? 'Faultline', (m.mcp.tools ?? []).map((t) => `action:${t}`));
  for (const a of m?.actions ?? []) add(`action:${a.key}`, 'action', a.key);
  for (const c of CALLERS) {
    const uses = c.to.flatMap((t) => (t === 'skills' ? (m?.skills ?? []).map((s) => `skill:${s.key}`) : [t]));
    add(c.id, 'caller', c.name, uses);
  }
  return nodes;
}

/** The selected node, everything it reaches, and everything that reaches it. */
export function related(nodes, id) {
  const out = new Set([id]);
  const down = (n) => { for (const u of nodes.get(n)?.uses ?? []) if (!out.has(u)) { out.add(u); down(u); } };
  const up = (n) => { for (const [k, v] of nodes) if (v.uses.includes(n) && !out.has(k)) { out.add(k); up(k); } };
  down(id);
  up(id);
  return out;
}

/** Every "uses" link as { from, to }: what the wiring diagram draws between columns. */
export function capabilityEdges(nodes) {
  return [...nodes.values()].flatMap((n) => n.uses.filter((u) => nodes.has(u)).map((u) => ({ from: n.id, to: u })));
}

const node = (n, lit, sel, extra = '', nested = false) => `<button type="button" class="cap-node ${n.kind.replace(':', '-')}${sel ? ' sel' : ''}${lit ? ' lit' : ' dim'}${nested ? ' nested' : ''}" data-cap="${esc(n.id)}" aria-pressed="${sel}">${n.kind === 'caller' ? '' : `<code>${esc(n.kind)}</code>`}<span>${esc(n.name)}</span>${extra}</button>`;

function detail(m, id, { site }) {
  const tryBtn = (key) => (site ? `<button type="button" class="btn" data-try="${esc(key)}">Run it live</button>` : '');
  if (id === 'agent') {
    const a = m.agent ?? {};
    return `<h3>${esc(a.name)} <code>rovo:agent</code></h3><p>${esc(a.description)}</p>
      <p class="small"><b>Uses:</b> ${(a.actions ?? []).map((x) => `<code>${esc(x)}</code>`).join(' ')} and the skills ${(a.skills ?? []).map((x) => `<code>${esc(x)}</code>`).join(' ')}.</p>
      ${(a.conversationStarters ?? []).length ? `<p class="small"><b>Starters in Rovo:</b></p><ul class="starters-list">${a.conversationStarters.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>` : ''}
      <p class="guard">Reads run as the person asking, so the Broker only sees what they can see. It drafts a bridge's "To settle" from the work item titles and the deadline, and posts only after the person says yes.</p>`;
  }
  if (id === 'mcp') {
    return `<h3>${esc(m.mcp?.name)} MCP server <code>rovo:mcp</code></h3><p>The same actions as tools for coding agents, through Atlassian's MCP server. A coding agent calls <code>who-to-talk-to</code> before it changes code for a work item.</p>
      <p class="small"><b>Tools:</b> ${(m.mcp?.tools ?? []).map((x) => `<code>${esc(x)}</code>`).join(' ')}</p>
      <p class="guard"><code>open-bridge</code> writes, so Faultline's skill has the agent ask the developer first.</p>`;
  }
  if (id.startsWith('skill:')) {
    const s = (m.skills ?? []).find((x) => `skill:${x.key}` === id) ?? {};
    return `<h3>${esc(s.key)} <code>rovo:skill</code></h3><p>${esc(s.description)}</p>
      <p class="small"><b>Tools it may call:</b> ${(s.tools ?? s.allowedTools ?? []).map((x) => `<code>${esc(x)}</code>`).join(' ')}</p>
      <p class="guard">${s.writes ? `Writes: ${esc(s.writes)}. Only after the person confirms.` : 'Read-only. Any Rovo agent on the site can add this skill and reuse Faultline’s judgement.'}</p>`;
  }
  if (id.startsWith('action:')) {
    const a = (m.actions ?? []).find((x) => `action:${x.key}` === id) ?? {};
    const writes = String(a.verb).toUpperCase() !== 'GET';
    return `<h3>${esc(a.key)} <span class="verb ${writes ? 'w' : 'r'}">${esc(a.verb)}</span></h3><p>${esc(a.description)}</p>
      ${(a.inputs ?? []).length ? `<table class="inputs"><thead><tr><th>Input</th><th>What it is</th></tr></thead><tbody>${a.inputs.map((i) => `<tr><td><code>${esc(i.name)}</code>${i.required ? ' <span class="req">required</span>' : ''}</td><td>${esc(i.description)}</td></tr>`).join('')}</tbody></table>` : ''}
      <p class="guard">${writes ? 'Writes to Jira, so it runs only after the person confirms. On this page, use "Open a bridge" in Triage.' : 'Read-only. Runs as the person asking, so it only sees what they can see.'}</p>
      ${writes ? '' : `<div class="actions">${tryBtn(a.key)}</div>`}`;
  }
  const c = CALLERS.find((x) => x.id === id);
  return c ? `<h3>${esc(c.name)}</h3><p>${id === 'caller:you' ? 'Ask the Faultline Broker in Rovo Chat, or open Rovo beside a work item and ask with no key at all.' : id === 'caller:rovo' ? 'Faultline’s three skills are reusable: another Rovo agent adds one and gets the judgement, the tools and the guardrails with it.' : 'Through MCP, coding agents ask Faultline before they touch a work item, and stop to ask you when a dependency has no conversation yet.'}</p>` : '';
}

/**
 * @param m    the agent manifest (virtual:agent-manifest)
 * @param opts.selected  the selected node id (default: the agent)
 * @param opts.site      true on the public site, which can run the read actions live
 */
export function renderCapabilities(m, { selected = 'agent', site = false } = {}) {
  if (!m?.agent) return '<p class="muted">The agent manifest is missing from this build.</p>';
  const nodes = capabilityGraph(m);
  const sel = nodes.has(selected) ? selected : 'agent';
  const lit = related(nodes, sel);
  const col = (ids) => ids.map((id) => {
    const n = nodes.get(id);
    const a = id.startsWith('action:') ? (m.actions ?? []).find((x) => `action:${x.key}` === id) : null;
    const extra = a ? `<span class="verb ${String(a.verb).toUpperCase() === 'GET' ? 'r' : 'w'}">${esc(a.verb)}</span>` : '';
    return node(n, lit.has(id), id === sel, extra, id.startsWith('skill:'));
  }).join('');
  const skills = (m.skills ?? []).map((s) => `skill:${s.key}`);
  return `<div class="cap-graph" role="group" aria-label="Who calls what. Select a node to see what it connects to.">
      <div class="cap-col"><h4>Who calls it</h4>${col(CALLERS.map((x) => x.id))}</div>
      <div class="cap-col"><h4>Faultline modules</h4>${col(['agent'])}${skills.length ? `<div class="cap-uses"><span class="cap-uses-l">the Broker uses</span>${col(skills)}</div>` : ''}${col(m.mcp ? ['mcp'] : [])}</div>
      <div class="cap-col"><h4>Actions, callable as tools</h4>${col((m.actions ?? []).map((a) => `action:${a.key}`))}</div>
      <svg class="cap-wires" aria-hidden="true"></svg>
    </div>
    <div class="cap-detail" aria-live="polite">${detail(m, sel, { site })}</div>`;
}
