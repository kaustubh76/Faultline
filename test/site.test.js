// Phase 5b, F1-F3 and F5: Faultline reads a real site's link types, sprints, releases and teams.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startMockJira } from './mock-jira.mjs';
import { fetchClient } from '../src/data/fetch-client.js';
import { classifyLink, linksOf, deadlineOf, toWorkItem } from '../src/data/jira.js';
import { siteFrom, readSite, linkClause, jqlString, ANY_LINK, PLAIN_SITE } from '../src/data/site.js';
import { collect, BUDGETS, TEAM_FIELD_NOTE, TEAM_FIELD_AND_LINKED_NOTE } from '../src/data/collect.js';
import { analyse } from '../src/engine/faultline.js';
import { spaceView, myView, VIEW_TTL_MS } from '../src/service.js';
import { handleLink } from '../src/triggers/issuelink.js';

const t = (name, inward, outward) => ({ name, inward, outward });
const BLOCKS = t('Blocks', 'is blocked by', 'blocks');
const DEPENDENCY = t('Dependency', 'is depended on by', 'depends on');
const DAY = 86400000;
const inDays = (n) => new Date(Date.now() + n * DAY).toISOString();

function memoryKv() {
  const m = new Map();
  return { m, get: async (k) => m.get(k) ?? null, set: async (k, v) => { m.set(k, v); }, list: async (p) => [...m].filter(([k]) => k.startsWith(p)).map(([, v]) => v) };
}

const quietly = async (fn) => {
  const warned = [];
  const saved = console.warn;
  console.warn = (...a) => warned.push(a.join(' '));
  try { return { result: await fn(), warned }; } finally { console.warn = saved; }
};

test('link types: what counts as a dependency, which way round, and what Jira links for other reasons', () => {
  const dep = (x) => classifyLink(x);
  assert.deepEqual(dep(BLOCKS), { kind: 'dependency', subjectBlocks: true });
  assert.deepEqual(dep(DEPENDENCY), { kind: 'dependency', subjectBlocks: false }, '"A depends on B": B goes first');
  assert.deepEqual(dep(t('Requirement', 'is required by', 'requires')), { kind: 'dependency', subjectBlocks: false });
  assert.deepEqual(dep(t('Prerequisite', 'has prerequisite', 'is a prerequisite for')), { kind: 'dependency', subjectBlocks: true });
  assert.deepEqual(dep(t('Gate', 'is blocked by', 'gates')), { kind: 'dependency', subjectBlocks: true }, 'the inward wording settles it');
  assert.deepEqual(dep(t('Relates', 'relates to', 'relates to')).kind, 'relates');
  for (const other of [t('Cloners', 'is cloned by', 'clones'), t('Duplicate', 'is duplicated by', 'duplicates'),
    t('Problem/Incident', 'is caused by', 'causes'), t('Issue split', 'split from', 'split to'),
    t('Polaris work item link', 'is implemented by', 'implements'), t('Test', 'is tested by', 'tests')]) {
    assert.equal(dep(other).kind, 'ignore', other.name);
  }
  // No wording to go on (old fakes, odd sites): the name decides, as before.
  assert.deepEqual(dep({ name: 'Blocks' }), { kind: 'dependency', subjectBlocks: true });
  assert.equal(dep({ name: 'Relates' }).kind, 'relates');
  assert.equal(dep(undefined).kind, 'relates');
});

test('linksOf: a "depends on" link points the right way from both sides; clones are not dependencies', () => {
  const issue = (key, issuelinks) => ({ key, fields: { issuelinks } });
  const app = issue('APP-1', [{ type: DEPENDENCY, outwardIssue: { key: 'API-1' } }]); // APP-1 depends on API-1
  const api = issue('API-1', [{ type: DEPENDENCY, inwardIssue: { key: 'APP-1' } }]); // API-1 is depended on by APP-1
  assert.deepEqual(linksOf(app), [{ from: 'API-1', to: 'APP-1', type: 'blocks' }]);
  assert.deepEqual(linksOf(api), [{ from: 'API-1', to: 'APP-1', type: 'blocks' }]);
  assert.deepEqual(linksOf(issue('APP-2', [{ type: BLOCKS, inwardIssue: { key: 'API-2' } }])), [{ from: 'API-2', to: 'APP-2', type: 'blocks' }]);
  assert.deepEqual(linksOf(issue('APP-3', [{ type: t('Cloners', 'is cloned by', 'clones'), outwardIssue: { key: 'APP-1' } }])), []);
  assert.deepEqual(linksOf(issue('APP-4', [{ type: t('Relates', 'relates to', 'relates to'), outwardIssue: { key: 'APP-1' } }])), [{ from: 'APP-4', to: 'APP-1', type: 'relates' }]);
});

test('the site: link wordings become a JQL clause (escaped); Sprint and Team fields are found; junk means plain', () => {
  const site = siteFrom({ issueLinkTypes: [BLOCKS, t('Cloners', 'is cloned by', 'clones'), t('Relates', 'relates to', 'relates to'), t('Odd', 'waits on "x"', 'is needed by a\\b')] },
    [{ id: 'customfield_10020', custom: true, schema: { custom: 'com.pyxis.greenhopper.jira:gh-sprint' } },
      { id: 'customfield_10001', custom: true, schema: { type: 'team', custom: 'com.atlassian.jira.plugin.system.customfieldtypes:atlassian-team' } }]);
  assert.equal(jqlString('a "b" \\c'), '"a \\"b\\" \\\\c"');
  assert.equal(site.linkClause, `issueLinkType in ("is blocked by", "blocks", "relates to", ${jqlString('waits on "x"')}, ${jqlString('is needed by a\\b')})`);
  assert.doesNotMatch(site.linkClause, /clone/, 'clones are not asked for');
  assert.deepEqual(site.fields, { sprint: 'customfield_10020', team: 'customfield_10001', targetEnd: null });
  for (const [types, fields] of [[null, null], [{ comments: [] }, { comments: [] }], [{ issueLinkTypes: 'x' }, 'x']]) {
    const plain = siteFrom(types, fields);
    assert.equal(plain.linkClause, ANY_LINK);
    assert.equal(plain.linkTypes, null);
    assert.deepEqual(plain.fields, { sprint: null, team: null, targetEnd: null });
  }
  assert.equal(linkClause([t('Cloners', 'is cloned by', 'clones')].map((x) => ({ ...x, ...classifyLink(x) }))), ANY_LINK, 'nothing worth asking for: any link');
});

test('readSite fails soft: an error or a junk answer gives the plain site, never an exception', async () => {
  const throwing = { get: async () => { throw Object.assign(new Error('Jira 403'), { status: 403 }); } };
  const junk = { get: async () => ({ comments: [] }) };
  for (const client of [throwing, junk]) {
    const site = await readSite(client);
    assert.equal(site.linkClause, PLAIN_SITE.linkClause);
    assert.deepEqual(site.fields, { sprint: null, team: null, targetEnd: null });
  }
});

test('deadlines: the earliest of due date, open sprint end and unreleased version; closed and released ones skipped', () => {
  const site = { fields: { sprint: 'cf_s' } };
  const f = {
    duedate: '2027-01-30',
    cf_s: [
      { name: 'Sprint 11', state: 'closed', endDate: '2026-12-01T10:00:00.000Z' },
      { name: 'Sprint 12', state: 'active', endDate: '2026-12-18T10:00:00.000Z' },
      { name: 'Sprint 13', state: 'future', endDate: '2027-01-01T10:00:00.000Z' },
    ],
    fixVersions: [
      { name: '2.3', released: true, releaseDate: '2026-12-02' },
      { name: 'old', released: false, archived: true, releaseDate: '2026-12-03' },
      { name: '2.4', released: false, releaseDate: '2026-12-20' },
    ],
  };
  assert.deepEqual(deadlineOf(f, site), { at: '2026-12-18', kind: 'sprint', label: 'Sprint 12' });
  assert.deepEqual(deadlineOf({ ...f, duedate: '2026-12-10' }, site), { at: '2026-12-10', kind: 'due', label: null });
  assert.deepEqual(deadlineOf({ ...f, cf_s: null }, site), { at: '2026-12-20', kind: 'release', label: '2.4' });
  assert.equal(deadlineOf(f).kind, 'release', 'without the Sprint field id: due dates and releases only');
  assert.equal(deadlineOf({ duedate: 'soon' }), null, 'a date that does not parse is no deadline');
  assert.equal(deadlineOf({ duedate: '2026-12-18', cf_s: [{ state: 'active', name: 'S', endDate: '2026-12-18T23:00:00Z' }] }, site).kind, 'due', 'a tie goes to the due date');
  const w = toWorkItem({ key: 'APP-1', fields: { ...f, status: { name: 'In Review', statusCategory: { key: 'indeterminate' } }, project: { key: 'APP' } } }, undefined, site);
  assert.equal(w.dueDate, '2026-12-18');
  assert.equal(w.dueKind, 'sprint');
  assert.equal(w.started, true, 'any In Progress-category status means work has begun');
});

test('cross-team: different spaces, or two different Team field values; a half-tagged space invents nothing', () => {
  const item = (key, project, team, extra = {}) => ({ key, project, team: team ?? project, teamSet: !!team, assignee: `u-${key}`, status: 'To Do', priority: 'Medium', dueDate: null, ...extra });
  const people = ['APP-1', 'APP-2', 'APP-3', 'API-1', 'OPS-1'].map((k) => ({ id: `u-${k}`, name: k, kind: 'human', teams: [] }));
  const snap = {
    teams: [], people, interactions: [],
    workItems: [item('APP-1', 'APP', 'team:web'), item('APP-2', 'APP', 'team:pay'), item('APP-3', 'APP'), item('API-1', 'API'), item('OPS-1', 'OPS', 'team:web')],
    links: [
      { from: 'APP-2', to: 'APP-1', type: 'blocks' }, // two teams in one space
      { from: 'APP-3', to: 'APP-1', type: 'blocks' }, // only one side tagged: same space, same team
      { from: 'API-1', to: 'APP-1', type: 'blocks' }, // different spaces
      { from: 'OPS-1', to: 'APP-1', type: 'blocks' }, // different spaces, same team: one team
    ],
  };
  const cross = Object.fromEntries(analyse(snap).requirements.map((r) => [r.from, r.crossTeam]));
  assert.deepEqual(cross, { 'APP-2': true, 'APP-3': false, 'API-1': true, 'OPS-1': false });
});

/** A small site: spaces APP (Ana, Bo) and API (Cy), a custom "Dependency" link type, sprints and teams. */
async function smallSite() {
  const jira = await startMockJira();
  const s = jira.state;
  for (const [id, name] of [['ana', 'Ana'], ['bo', 'Bo'], ['cy', 'Cy']]) s.users.set(`${id}@t.test`, { accountId: `acc-${id}`, displayName: name });
  s.projects.set('APP', { key: 'APP', name: 'App', id: '10000' });
  s.projects.set('API', { key: 'API', name: 'Api', id: '10001' });
  s.linkTypes.set('Dependency', DEPENDENCY);
  let n = 100;
  const item = (key, who, extra = {}) => s.issues.set(key, { id: String(++n), key, project: key.split('-')[0], summary: key, assignee: `acc-${who}`, reporter: `acc-${who}`, priority: 'High', updated: new Date().toISOString(), labels: [], ...extra });
  item('APP-1', 'ana', { team: { id: 't-web', name: 'Web' }, sprints: [{ id: 1, name: 'Sprint 12', state: 'active', endDate: inDays(5) }] });
  item('APP-2', 'bo', { team: { id: 't-pay', name: 'Payments' }, fixVersions: [{ name: '2.4', released: false, releaseDate: inDays(9).slice(0, 10) }] });
  item('APP-3', 'bo');
  item('APP-4', 'bo');
  item('API-1', 'cy');
  const link = (type, inward, outward) => s.links.push({ id: String(500 + s.links.length), type, inward, outward });
  link('Dependency', 'APP-1', 'API-1'); // APP-1 depends on API-1
  link('Blocks', 'APP-2', 'APP-1');     // APP-2 blocks APP-1 (Payments -> Web, one space)
  link('Blocks', 'APP-4', 'APP-1');     // APP-4 (no Team) blocks APP-1
  link('Cloners', 'APP-3', 'APP-1');    // APP-3 clones APP-1: not a dependency
  const as = (id) => fetchClient({ site: jira.url, email: `${id}@t.test`, token: 't' });
  return { ...jira, as };
}

test('end to end: the space page asks only for dependency links and reads sprints, releases and teams', async () => {
  const jira = await smallSite();
  try {
    const view = await spaceView({ projectKey: 'APP', accountId: 'acc-ana' }, { client: jira.as('ana'), kv: memoryKv(), twg: null });
    assert.equal(view.stats.seed, 3, 'APP-1, APP-2, APP-4: the clone-only APP-3 is never read');
    const all = [...view.faultLines, ...view.covered];
    const pair = (from, to) => all.find((f) => f.from === from && f.to === to);
    assert.equal(all.length, 3);
    assert.equal(all.some((f) => f.from === 'APP-3' || f.to === 'APP-3'), false);

    const api = pair('API-1', 'APP-1');
    assert.ok(api, '"APP-1 depends on API-1" means API-1 blocks APP-1');
    assert.equal(api.dueKind, 'sprint');
    assert.equal(api.dueLabel, 'Sprint 12');
    assert.equal(api.dueKey, 'APP-1');
    assert.equal(api.started, true);
    assert.match(api.explanation, /Work on APP-1 has started while API-1 is still open/);

    const pay = pair('APP-2', 'APP-1');
    assert.equal(pay.crossTeam, true, 'two teams in one space, from the Team field');
    assert.deepEqual([pay.fromTeam, pay.toTeam], ['Payments', 'Web']);
    assert.equal(pay.dueKind, 'sprint', 'the earlier of the sprint (5 days) and the release (9 days)');
    assert.equal(pair('APP-4', 'APP-1').crossTeam, false, 'half-tagged: no invented cross-team link');
    assert.ok(view.notes.includes(TEAM_FIELD_NOTE));
    assert.equal(view.notes.some((n) => /each space stands in for a team/.test(n)), false);
  } finally {
    jira.server.close();
  }
});

test('teams from the Team field and from an Atlassian Team linked to a space: the answer names both sources (21 Dec)', async () => {
  const jira = await smallSite();
  try {
    // The graph links "Platform" to the API space; APP's items carry the Team field (or nothing).
    const graph = {
      notes: [],
      teamForSpace: async (p) => (p.key === 'API' ? { id: 'ari:cloud:identity::team/plat', name: 'Platform' } : null),
      forPerson: async () => ({ teams: [], interactions: [] }),
    };
    const view = await spaceView({ projectKey: 'APP', accountId: 'acc-ana' }, { client: jira.as('ana'), kv: memoryKv(), twg: graph });
    const api = [...view.faultLines, ...view.covered].find((f) => f.from === 'API-1' && f.to === 'APP-1');
    assert.equal(api.fromTeam, 'Platform', 'the team linked to the API space, from the graph');
    assert.equal(api.toTeam, 'Web', 'the Team field');
    assert.equal(api.crossTeam, true);
    assert.ok(view.notes.includes(TEAM_FIELD_AND_LINKED_NOTE), view.notes.join(' | '));
    assert.equal(view.notes.includes(TEAM_FIELD_NOTE), false, 'not "from the space elsewhere": API came from its linked team');
    assert.ok(view.notes.includes('From the Teamwork Graph: API is linked to the Atlassian Team Platform.'), 'the graph is credited by name');
    const fl = [...view.faultLines].find((f) => f.from === 'API-1' && f.to === 'APP-1');
    assert.ok(fl, "API-1 blocks APP-1 is a fault line (no contact)");
    assert.match(fl.explanation, /Crosses Platform and Web \(Platform from the Teamwork Graph\)\./);
    const cell = view.teamMatrix.find((c) => c.teams.includes('ari:cloud:identity::team/plat'));
    assert.deepEqual(cell.graph, cell.teams.map((t) => t === 'ari:cloud:identity::team/plat'), 'the map knows which team came from the graph');
    assert.equal(view.teamMatrix.filter((c) => !c.teams.includes('ari:cloud:identity::team/plat')).some((c) => 'graph' in c), false, 'other cells carry nothing extra');

    // A later refusal (one person's teams) must not bring back "each space stands in for a team".
    const { merge } = await import('../src/service.js');
    const { TEAMS_SKIPPED } = await import('../src/data/collect.js');
    assert.deepEqual(merge([TEAM_FIELD_AND_LINKED_NOTE], { notes: [TEAMS_SKIPPED] }), [TEAM_FIELD_AND_LINKED_NOTE]);

    // No linked team anywhere: the Team field note, as before.
    const none = await spaceView({ projectKey: 'APP', accountId: 'acc-ana', force: true }, { client: jira.as('ana'), kv: memoryKv(), twg: { ...graph, teamForSpace: async () => null } });
    assert.ok(none.notes.includes(TEAM_FIELD_NOTE));
    assert.equal(none.notes.includes(TEAM_FIELD_AND_LINKED_NOTE), false);
    assert.equal(none.notes.some((n) => /Teamwork Graph/.test(n)), false, 'no graph team, no credit');
    assert.equal([...none.faultLines, ...none.covered].some((f) => /Teamwork Graph/.test(f.explanation ?? '')), false);
  } finally {
    jira.server.close();
  }
});

test('a link clause Jira refuses falls back once to any link, and still ignores clones', async () => {
  const jira = await smallSite();
  try {
    const base = jira.as('ana');
    const refusing = {
      get: base.get,
      post: async (path, body) => {
        if (/issueLinkType in/.test(body?.jql ?? '')) throw Object.assign(new Error('Jira 400 on /rest/api/3/search/jql'), { status: 400 });
        return base.post(path, body);
      },
    };
    const { result: view, warned } = await quietly(() => spaceView({ projectKey: 'APP' }, { client: refusing, kv: memoryKv(), twg: null }));
    assert.equal(view.stats.seed, 4, 'any linked item, the clone-only one included');
    assert.equal([...view.faultLines, ...view.covered].length, 3, 'but the clone link is still not a dependency');
    assert.ok(warned.some((w) => /FAULTLINE_SITE/.test(w)));
  } finally {
    jira.server.close();
  }
});

test('collect without the site reads (old fakes, refused endpoints) behaves as before', async () => {
  const jira = await smallSite();
  try {
    const base = jira.as('ana');
    const noSite = { get: async (p) => { if (/issueLinkType$|\/field$/.test(p)) throw Object.assign(new Error('nope'), { status: 404 }); return base.get(p); }, post: base.post };
    const { snapshot, notes } = await collect({ client: noSite, jql: 'project = APP AND issueLinkType is not EMPTY', budget: BUDGETS.panel });
    const app1 = snapshot.workItems.find((w) => w.key === 'APP-1');
    assert.equal(app1.team, 'APP', 'no Team field id: the space is the team');
    assert.equal(app1.dueKind, null, 'no Sprint field id: no sprint deadline');
    assert.equal(notes.includes(TEAM_FIELD_NOTE), false);
    assert.ok(snapshot.links.some((l) => l.from === 'API-1' && l.to === 'APP-1'), 'link wording still comes with each link');
  } finally {
    jira.server.close();
  }
});

test('My work: your own open work items and their dependencies, kept for you only', async () => {
  const jira = await smallSite();
  try {
    const kv = memoryKv();
    const at = Date.now();
    const ana = await myView({ accountId: 'acc-ana' }, { client: jira.as('ana'), kv, twg: null, nowMs: at });
    assert.equal(ana.scope, 'mine');
    assert.equal(ana.stats.seed, 1, 'only APP-1 is assigned to Ana');
    assert.deepEqual([...ana.faultLines, ...ana.covered].map((f) => f.from).sort(), ['API-1', 'APP-2', 'APP-4']);
    const cy = await myView({ accountId: 'acc-cy' }, { client: jira.as('cy'), kv, twg: null, nowMs: at });
    assert.deepEqual([...cy.faultLines, ...cy.covered].map((f) => `${f.from}>${f.to}`), ['API-1>APP-1']);
    assert.deepEqual([...kv.m.keys()].sort(), ['mine:acc-ana', 'mine:acc-cy'], 'one record per viewer, nothing shared');
    const again = await myView({ accountId: 'acc-ana' }, { client: jira.as('ana'), kv, twg: null, nowMs: at + 60000 });
    assert.equal(again.cached, true);
    const later = await myView({ accountId: 'acc-ana' }, { client: jira.as('ana'), kv, twg: null, nowMs: at + VIEW_TTL_MS + 1000 });
    assert.equal(later.cached, false);
  } finally {
    jira.server.close();
  }
});

test('the link trigger stays quiet about clones without reading anything', async () => {
  let reads = 0;
  const client = { get: async () => { reads++; return {}; }, post: async () => { reads++; return {}; } };
  const r = await handleLink({ id: '9', sourceIssueId: '101', destinationIssueId: '102', issueLinkType: { name: 'Cloners', inward: 'is cloned by', outward: 'clones' } }, { client, kv: memoryKv() });
  assert.deepEqual(r, { skipped: 'not a dependency' });
  assert.equal(reads, 0);
});
