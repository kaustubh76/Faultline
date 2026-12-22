/**
 * The dependency anatomy: the signature view of one fault line. Two work items and their owners, the
 * dependency between them, the owners' talk line drawn as a crack when they are not in touch (solid when
 * they are), and the person who can bridge them as an arc underneath. HTML plus small SVGs with
 * attributes only (no style=), for the Custom UI content policy; it stays readable at any width.
 */
import { esc, VERB, initials } from './format.js';

// Two jagged halves with a break in the middle: the owners' line of contact, broken.
const CRACK_A = 'M0 12 L18 12 L26 5 L34 18 L43 7 L52 16 L60 9 L70 13 L82 11 L90 12';
const CRACK_B = 'M110 12 L120 10 L130 15 L140 6 L149 18 L158 8 L167 15 L176 11 L184 12 L200 12';
const LINE = 'M0 12 L200 12';

const keyHtml = (key, sample) => (sample ? `<b>${esc(key)}</b>` : `<a href="#" data-open="${esc(key)}">${esc(key)}</a>`);

function tone(f, kind) {
  if (kind === 'healed' || kind === 'covered' || f.state === 'direct' || f.state === 'same-person') return 'ok';
  if (f.state === 'via-broker') return 'warn';
  return 'fault';
}

/** The words under the talk line: what the talk map shows between the two owners. */
function talkText(f, kind) {
  if (kind === 'healed') return 'talking now: the bridge worked';
  if (kind === 'covered' || f.state === 'direct') return 'in recent contact';
  if (f.state === 'same-person') return 'same person owns both';
  if (f.state === 'agent-owned') return 'an agent owns one side: no hallway talk';
  if (f.state === 'unowned') return 'one side has no assignee';
  if (f.state === 'via-broker') return 'only through a colleague';
  const c = f.counts ?? {};
  const t = c.comment ?? 0;
  const m = c.mention ?? 0;
  if (!t && !m) return 'no contact in 90 days';
  return `${t} shared ${t === 1 ? 'thread' : 'threads'} · ${m} ${m === 1 ? 'mention' : 'mentions'} in 90 days`;
}

function card(role, key, title, owner, team, sample) {
  return `<div class="anat-card">
    <span class="anat-role">${role}</span>
    <span class="anat-key">${keyHtml(key, sample)}</span>
    ${title ? `<span class="anat-title">${esc(title)}</span>` : ''}
    <span class="anat-owner"><span class="av sm" aria-hidden="true">${esc(initials(owner))}</span>${esc(owner ?? 'Unassigned')}</span>
    <span class="anat-team">${esc(team)}</span>
  </div>`;
}

function bridgeRow(f, kind) {
  if (kind === 'covered' || kind === 'healed') return '';
  const who = f.steward ?? f.bridge ?? null;
  const role = f.steward ? 'accountable human for the agent’s work' : f.bridge ? 'bridge: in recent contact with both owners' : null;
  return `<div class="anat-bridge${who ? '' : ' none'}">
    <svg class="anat-arc" viewBox="0 0 400 40" preserveAspectRatio="none" aria-hidden="true"><path d="M70 0 C70 34 330 34 330 0" vector-effect="non-scaling-stroke"/></svg>
    <div class="anat-person">${who
    ? `<span class="av" aria-hidden="true">${esc(initials(who))}</span><span><b>${esc(who)}</b><span class="anat-sub">${role}</span></span>`
    : '<span class="anat-sub">No one in the talk map knows both sides yet. A bridge still mentions both owners.</span>'}</div>
  </div>`;
}

/**
 * @param f     a fault line (or covered dependency) from summarise()
 * @param kind  'fault' | 'healed' | 'covered'
 */
export function renderAnatomy(f, { kind = 'fault', sample = false } = {}) {
  const t = tone(f, kind);
  const [a, b] = f.owners ?? [];
  const broken = t === 'fault';
  const talk = talkText(f, kind);
  const verb = VERB[f.linkType] ?? 'blocks';
  return `<figure class="anat ${t}${kind === 'healed' ? ' healed' : ''}" aria-label="${esc(`${f.from} ${verb} ${f.to}. ${a ?? 'Unassigned'} and ${b ?? 'Unassigned'}: ${talk}.`)}">
    <div class="anat-row">
      ${card(f.linkType === 'relates' ? 'Related' : 'Blocker', f.from, f.fromTitle, a, f.fromTeam, sample)}
      <div class="anat-link">
        <span class="anat-verb">${esc(verb)} <span aria-hidden="true">→</span></span>
        <svg class="anat-crack" viewBox="0 0 200 24" preserveAspectRatio="none" aria-hidden="true">${broken
    ? `<path class="crack" d="${CRACK_A}" vector-effect="non-scaling-stroke"/><path class="crack" d="${CRACK_B}" vector-effect="non-scaling-stroke"/>`
    : `<path class="talkline${t === 'warn' ? ' dashed' : ''}" d="${LINE}" vector-effect="non-scaling-stroke"/>`}</svg>
        <span class="anat-ev">${esc(talk)}</span>
      </div>
      ${card(f.linkType === 'relates' ? 'Related' : 'Waiting', f.to, f.toTitle, b, f.toTeam, sample)}
    </div>
    ${bridgeRow(f, kind)}
  </figure>`;
}
