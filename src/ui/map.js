/**
 * The two-layer team map as an SVG string: dependencies (what blocks what) over conversations
 * (who talks to whom). Pure and browser-safe, shared by the space page and the demo site.
 * Interactive parts carry data attributes; the page wires the events:
 *   [data-team]  a team node (click to focus that team)
 *   [data-pair]  a team pair's line (hover for details, click to focus the pair)
 */
import { esc, pct, plural } from './format.js';

export const MAX_TEAMS = 10;
const r1 = (x) => Math.round(x * 10) / 10;

export const cellKey = (c) => c.teams.join('|');

/**
 * Teams that are on at least one dependency. A team that only talks (common when Atlassian Teams
 * overlap, as everyone in a small org is in most of them) adds lines but no fault line to read.
 */
const dependencyTeams = (cells) => new Set(cells.filter((c) => c.required > 0).flatMap((c) => c.teams));

/** How many teams talk here but share no dependency, so the map leaves them off. */
export const quietTeams = (cells = []) => {
  const deps = dependencyTeams(cells);
  return new Set(cells.flatMap((c) => c.teams).filter((t) => !deps.has(t))).size;
};

/**
 * The teams on the map: those on a dependency, busiest first, at most MAX_TEAMS, as
 * [{ id, name, graph }] (graph: the team came from the Teamwork Graph).
 */
export function rankTeams(cells) {
  const deps = dependencyTeams(cells);
  const weight = new Map();
  const label = new Map();
  const graph = new Set();
  for (const c of cells) {
    c.teams.forEach((t, i) => {
      if (!deps.has(t)) return;
      weight.set(t, (weight.get(t) ?? 0) + c.required + c.actual / 10);
      label.set(t, c.names?.[i] ?? t);
      if (c.graph?.[i]) graph.add(t);
    });
  }
  return [...weight.keys()]
    .sort((a, b) => weight.get(b) - weight.get(a) || String(a).localeCompare(String(b)))
    .slice(0, MAX_TEAMS)
    .map((id) => ({ id, name: String(label.get(id)), graph: graph.has(id) }));
}

/** One sentence about a team pair, for the tooltip and the screen reader. */
export function edgeLabel(c) {
  const names = c.names.join(' and ');
  if (!c.required) return `${names} talk, but no dependency needs it.`;
  return `${names}: ${plural(c.links, 'dependency', 'dependencies')}, ${pct(c.coverage)} covered by conversation${c.gap === 'fault' ? '. A fault line.' : '.'}`;
}

/** Does a team-pair cell belong to the focus? */
export function cellInFocus(c, focus) {
  if (!focus) return true;
  if (focus.team) return c.teams.includes(focus.team);
  if (focus.pair) return cellKey(c) === focus.pair;
  return true;
}

/**
 * WP8: the five-week congruence sparkline beside the score. Returns { svg, label }; svg is '' when
 * there is nothing to draw. Attributes only (no style=), for the Custom UI content policy.
 */
export function renderSpark(trend, w = 72, h = 22) {
  const pts = (trend ?? []).filter((p) => p && p.congruence != null);
  if (pts.length < 2) return { svg: '', label: '' };
  const x = (i) => 2 + (i * (w - 4)) / (pts.length - 1);
  const y = (v) => h - 2 - v * (h - 4);
  const line = pts.map((p, i) => `${r1(x(i))},${r1(y(p.congruence))}`).join(' ');
  const last = pts.at(-1);
  const pc = (v) => `${Math.round(v * 100 + 1e-9)}%`; // 0.575 * 100 is 57.4999… in floating point
  const label = `Congruence over the last ${pts.length} weeks, for today's dependencies: ${pts.map((p) => pc(p.congruence)).join(', ')}.`;
  return {
    svg: `<polyline points="${line}" class="spark-line"/><circle cx="${r1(x(pts.length - 1))}" cy="${r1(y(last.congruence))}" r="2.5" class="spark-dot"/>`,
    label,
  };
}

/** Places n nodes on an ellipse that fills the figure (two sit side by side, one in the middle). */
function layout(teams, W, H, nr) {
  const cx = W / 2;
  const cy = H / 2;
  const pos = new Map();
  if (teams.length === 1) { pos.set(teams[0].id, [cx, cy]); return pos; }
  // Labels can be wider than their circle, so narrow maps keep the ring further from the edge.
  const pad = W < 460 ? 30 : 16;
  const Ry = Math.max(40, H / 2 - nr - pad);
  const Rx = Math.max(Ry, Math.min(W / 2 - nr - pad, Ry * 1.6));
  const start = teams.length === 2 ? Math.PI : -Math.PI / 2;
  teams.forEach((t, i) => {
    const a = start + (i * 2 * Math.PI) / teams.length;
    pos.set(t.id, [cx + Rx * Math.cos(a), cy + Ry * Math.sin(a)]);
  });
  return pos;
}

/** The closest two node centres, so circles can shrink until neighbours stop overlapping. */
function closest(pos) {
  const p = [...pos.values()];
  let d = Infinity;
  for (let i = 0; i < p.length; i++) for (let j = i + 1; j < p.length; j++) d = Math.min(d, Math.hypot(p[i][0] - p[j][0], p[i][1] - p[j][1]));
  return d;
}

/** A curved path between two node centres, trimmed to the node edges so arrows stay visible. */
function curve([x1, y1], [x2, y2], k, trim) {
  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2;
  const qx = mx - (y2 - y1) * k;
  const qy = my + (x2 - x1) * k;
  const step = (x, y, d) => {
    const L = Math.hypot(qx - x, qy - y) || 1;
    return [x + ((qx - x) / L) * d, y + ((qy - y) / L) * d];
  };
  const [sx, sy] = step(x1, y1, trim);
  const [ex, ey] = step(x2, y2, trim);
  return `M${r1(sx)} ${r1(sy)} Q${r1(qx)} ${r1(qy)} ${r1(ex)} ${r1(ey)}`;
}

const DEFS = `<defs>${['fault', 'ok'].map((k) =>
  `<marker id="fl-ah-${k}" viewBox="0 0 10 10" refX="9" refY="5" markerUnits="userSpaceOnUse" markerWidth="11" markerHeight="11" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" class="ah ${k}"/></marker>`).join('')}</defs>`;

/**
 * @param view summarise() output (needs teamMatrix)
 * @param opts.layer 'both' | 'deps' | 'talk'
 * @param opts.focus null | { team: id } | { pair: 'a|b' }
 * @param opts.healed Set of cell keys that just turned from fault to covered (animated once)
 */
export function renderMap(view, { layer = 'both', focus = null, width = 600, height = 380, healed = new Set() } = {}) {
  const W = Math.max(200, width);
  const H = Math.max(200, height);
  const cells = view?.teamMatrix ?? [];
  const teams = rankTeams(cells);
  if (!teams.length) {
    return `<text x="${r1(W / 2)}" y="${r1(H / 2)}" text-anchor="middle" class="maptext">No cross-team dependencies to map yet.</text>`;
  }
  let nr = W < 460 ? 32 : 40;
  let pos = layout(teams, W, H, nr);
  while (nr > 22 && closest(pos) < 2 * nr + 8) pos = layout(teams, W, H, (nr -= 2));
  const size = nr >= 40 ? '' : nr >= 30 ? ' sm' : ' xs';
  const maxName = nr >= 40 ? 13 : nr >= 30 ? 11 : 9;
  const shown = cells.filter((c) => pos.has(c.teams[0]) && pos.has(c.teams[1]));
  const near = new Set(focus?.pair ? focus.pair.split('|') : focus?.team ? [focus.team] : []);
  if (focus?.team) for (const c of shown) if (c.teams.includes(focus.team) && (c.required || c.actual >= 0.5)) c.teams.forEach((t) => near.add(t));
  const dim = (c) => (cellInFocus(c, focus) ? '' : ' dim');

  let talk = '';
  let deps = '';
  let hits = '';
  for (const c of shown) {
    const [p1, p2] = c.teams.map((t) => pos.get(t));
    const hasTalk = layer !== 'deps' && c.actual >= 0.5;
    const hasDep = layer !== 'talk' && c.required > 0;
    if (hasTalk) {
      talk += `<path d="${curve(p1, p2, -0.12, nr)}" class="talk${dim(c)}" stroke-width="${r1(Math.min(14, 2 + Math.log2(1 + c.actual) * 2.2))}"/>`;
    }
    if (hasDep) {
      const kind = c.gap === 'fault' ? 'fault' : 'ok';
      const end = c.forward > 0 ? ` marker-end="url(#fl-ah-${kind})"` : '';
      const start = c.forward < c.links ? ` marker-start="url(#fl-ah-${kind})"` : '';
      const sel = focus?.pair === cellKey(c) ? ' sel' : '';
      deps += `<path d="${curve(p1, p2, 0.12, nr + 3)}" class="dep ${kind}${healed.has(cellKey(c)) ? ' healed' : ''}${sel}${dim(c)}" stroke-width="${r1(Math.min(9, 2 + c.required * 1.1))}"${end}${start}/>`;
    }
    if (hasTalk || hasDep) {
      hits += `<path d="${curve(p1, p2, hasDep ? 0.12 : -0.12, nr)}" class="hit" data-pair="${esc(cellKey(c))}" tabindex="0" role="button" aria-label="${esc(edgeLabel(c))} Show only this pair."/>`;
    }
  }

  let nodes = '';
  for (const t of teams) {
    const [x, y] = pos.get(t.id);
    const faults = shown.filter((c) => c.teams.includes(t.id) && c.gap === 'fault').length;
    const sel = focus?.team === t.id;
    const faded = near.size && !near.has(t.id) ? ' dim' : '';
    const name = t.name.length > maxName ? `${t.name.slice(0, maxName - 1)}…` : t.name;
    const source = t.graph ? ' Team from the Teamwork Graph.' : '';
    // A small diamond on the rim marks a team that came from the Teamwork Graph.
    const d = r1(nr * 0.71);
    const mark = t.graph ? `<path d="M${r1(x + d)} ${r1(y - d - 7)}l7 7l-7 7l-7 -7z" class="srcmark"><title>Team from the Teamwork Graph</title></path>` : '';
    nodes += `<g class="team${sel ? ' sel' : ''}${faded}" data-team="${esc(t.id)}" tabindex="0" role="button" aria-pressed="${sel}" aria-label="${esc(t.name)}: ${plural(faults, 'fault line')}.${source} ${sel ? 'Show all teams.' : 'Show only this team.'}">`
      + `<circle cx="${r1(x)}" cy="${r1(y)}" r="${nr}" class="node"/>` + mark
      + `<text x="${r1(x)}" y="${r1(y - 1)}" text-anchor="middle" class="nodelabel${size}">${esc(name)}</text>`
      + `<text x="${r1(x)}" y="${r1(y + (nr < 30 ? 11 : 13))}" text-anchor="middle" class="nodesub${size}${faults ? ' bad' : ''}">${faults ? plural(faults, 'fault') : 'no faults'}</text></g>`;
  }
  const quiet = quietTeams(cells);
  const note = quiet ? `<text x="${r1(W - 10)}" y="${r1(H - 10)}" text-anchor="end" class="maptext mapnote">${plural(quiet, 'more team')} talk here but share no dependency, so they are left off</text>` : '';
  return DEFS + talk + deps + hits + nodes + note;
}
