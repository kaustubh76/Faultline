/**
 * The top of "Built for agents": the Faultline Broker, and what makes it an agent other agents can use,
 * ticked from the app's own manifest (virtual:agent-manifest). Plus the three reusable skills as cards.
 */
import { esc } from './format.js';

/** The question each skill answers best, for its "Try it" button ({space} and {key} filled in). */
export const SKILL_PROMPTS = {
  'check-dependencies-before-work': 'Who should I talk to before I start {key}?',
  'review-sprint-coordination': 'Which dependencies could derail the current sprint in {space}?',
  'open-a-bridge': 'Open a bridge on {from} and {to}',
};

const firstSentence = (s) => (String(s ?? '').match(/^.*?[.!?](\s|$)/)?.[0] ?? String(s ?? '')).trim();

export function renderAgentHero(m) {
  if (!m?.agent) return '';
  const c = m.counts ?? {};
  const actions = m.actions ?? [];
  const reads = actions.filter((a) => String(a.verb).toUpperCase() === 'GET').length;
  const writes = actions.length - reads;
  const items = [
    [c.agent >= 1, 'A <code>rovo:agent</code> on Forge', esc(m.agent.name)],
    [c.skill >= 1, `Reusable <code>rovo:skill</code> ×${c.skill}`, 'any Rovo agent can add them'],
    [c.action >= 1, `Actions callable as tools ×${c.action}`, `${reads} read, ${writes} write after a yes`],
    [c.mcp >= 1, 'A <code>rovo:mcp</code> server', 'the same actions for coding agents'],
  ];
  return `<div class="ahero">
    <div class="ahero-id">
      <span class="ahero-av" aria-hidden="true">B</span>
      <div><p class="kicker">Rovo agent · built on Forge</p><h3>${esc(m.agent.name)}</h3><p class="ahero-d">${esc(m.agent.description)}</p></div>
      <button type="button" class="btn" data-ask-broker>Ask the Broker</button>
    </div>
    <ul class="elig" aria-label="What makes it an agent other agents can use">${items.map(([ok, what, sub]) => `<li class="${ok ? 'ok' : 'no'}"><span class="tick" aria-hidden="true">${ok ? '✓' : '–'}</span><span><b>${what}</b><span class="elig-s">${sub}</span></span></li>`).join('')}</ul>
  </div>`;
}

export function renderSkills(m) {
  const skills = m?.skills ?? [];
  if (!skills.length) return '';
  return skills.map((s) => {
    const writes = !!s.writes;
    return `<article class="skill">
      <header><code>rovo:skill</code><span class="verb ${writes ? 'w' : 'r'}">${writes ? 'writes after a yes' : 'read-only'}</span></header>
      <h4>${esc(s.key)}</h4>
      <p>${esc(firstSentence(s.description))}</p>
      <p class="skill-t">${(s.tools ?? s.allowedTools ?? []).map((t) => `<code>${esc(t)}</code>`).join(' ')}</p>
      <button type="button" class="btn subtle sm" data-skill-try="${esc(s.key)}">${writes ? 'Draft one in Triage' : 'Try it in the Broker'}</button>
    </article>`;
  }).join('');
}
