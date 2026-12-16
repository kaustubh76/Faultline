/**
 * In-memory Jira Cloud REST mock: enough of /rest/api/3 (including the JQL shapes Faultline
 * sends) for seed.mjs, inspect-site.mjs and collect() to be tested offline end to end.
 */
import http from 'node:http';

export function startMockJira() {
  const users = new Map(); // email -> {accountId, displayName}
  const projects = new Map();
  const issues = new Map();
  const links = [];
  const comments = new Map();
  const watchers = new Map();
  const log = [];
  let seq = 0;
  // Link types as Jira describes them (GET /issueLinkType and every issuelinks entry). Tests add more.
  const linkTypes = new Map([
    ['Blocks', { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' }],
    ['Relates', { name: 'Relates', inward: 'relates to', outward: 'relates to' }],
    ['Cloners', { name: 'Cloners', inward: 'is cloned by', outward: 'clones' }],
    ['Duplicate', { name: 'Duplicate', inward: 'is duplicated by', outward: 'duplicates' }],
  ]);
  // Custom field ids, as GET /field reports them. Work items carry sprints, team and fixVersions
  // when a test sets them (i.sprints, i.team, i.fixVersions).
  const customFields = { sprint: 'customfield_10020', team: 'customfield_10001', targetEnd: 'customfield_10015' };
  const typeJson = (name) => ({ ...(linkTypes.get(name) ?? { name }) });

  const who = (req) => {
    const b64 = (req.headers.authorization ?? '').replace('Basic ', '');
    const email = Buffer.from(b64, 'base64').toString().split(':')[0];
    if (!users.has(email)) users.set(email, { accountId: `acc-${email.split('@')[0].replace(/\W/g, '')}`, displayName: email.split('@')[0] });
    return users.get(email);
  };
  const nameOf = (id) => [...users.values()].find((u) => u.accountId === id)?.displayName;
  const issueJson = (i) => ({
    key: i.key, id: i.id,
    fields: {
      summary: i.summary,
      assignee: i.assignee ? { accountId: i.assignee, displayName: nameOf(i.assignee), accountType: i.assigneeType ?? 'atlassian' } : null,
      reporter: i.reporter ? { accountId: i.reporter, displayName: nameOf(i.reporter) } : null,
      status: { name: i.done ? 'Done' : 'In Progress', statusCategory: { key: i.done ? 'done' : 'indeterminate' } },
      duedate: i.duedate ?? null,
      priority: { name: i.priority ?? 'High' },
      labels: i.labels ?? [],
      project: { key: i.project, id: projects.get(i.project)?.id, name: projects.get(i.project)?.name },
      updated: i.updated,
      fixVersions: i.fixVersions ?? [],
      [customFields.sprint]: i.sprints ?? null,
      [customFields.team]: i.team ?? null,
      [customFields.targetEnd]: i.targetEnd ?? null,
      parent: i.parent ? { key: i.parent } : null,
      issuelinks: links.flatMap((l) =>
        l.inward === i.key ? [{ id: l.id, type: typeJson(l.type), outwardIssue: { key: l.outward } }]
        : l.outward === i.key ? [{ id: l.id, type: typeJson(l.type), inwardIssue: { key: l.inward } }] : []),
    },
  });

  /** `issueLinkType in ("blocks", "is blocked by")`: the quoted wordings, unescaped. */
  const wordings = (list) => [...list.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1].replace(/\\(.)/g, '$1'));
  const linkedBy = (i, words) => links.some((l) => (l.inward === i.key || l.outward === i.key)
    && (!words || [linkTypes.get(l.type)?.inward, linkTypes.get(l.type)?.outward, l.type].some((w) => words.includes(w))));

  /**
   * The clauses of a sprint, backlog or epic view, as Jira reads them: openSprints() is the active
   * sprints, futureSprints() the ones not started, and an item may also sit in closed sprints.
   */
  const sprintsOf = (i) => (Array.isArray(i.sprints) ? i.sprints : []);
  const inState = (i, state) => sprintsOf(i).some((s) => s.state === state);
  const VIEW_CLAUSES = [
    [/^project = (\w+)/, (m) => (i) => i.project === m[1]],
    [/^assignee = currentUser\(\)/, (m, me) => (i) => !!i.assignee && i.assignee === me?.accountId],
    [/^\(key = ([\w-]+) OR parent = \1\)/, (m) => (i) => i.key === m[1] || i.parent === m[1]],
    [/^parent = ([\w-]+)/, (m) => (i) => i.parent === m[1]],
    [/^sprint in openSprints\(\)/, () => (i) => inState(i, 'active')],
    [/^sprint in futureSprints\(\)/, () => (i) => inState(i, 'future')],
    [/^\(sprint is EMPTY OR \(sprint not in openSprints\(\) AND sprint not in futureSprints\(\)\)\)/, () => (i) => !inState(i, 'active') && !inState(i, 'future')],
    [/^sprint is EMPTY/, () => (i) => !sprintsOf(i).length],
  ];
  function viewClauses(text, me) {
    const tests = [];
    let rest = text;
    while (rest) {
      const hit = VIEW_CLAUSES.map(([re, make]) => [rest.match(re), make]).find(([m]) => m);
      if (!hit) throw Object.assign(new Error(`mock JQL not supported: ${text}`), { status: 400 });
      tests.push(hit[1](hit[0], me));
      rest = rest.slice(hit[0][0].length).replace(/^ AND /, '');
    }
    return tests;
  }

  /** The JQL Faultline actually sends, and nothing more. Unknown JQL is an error, as in Jira. */
  function matchJql(jql, me = null) {
    const all = [...issues.values()];
    let m;
    const linkPart = String.raw`issueLinkType (?:is not EMPTY|in \(((?:"(?:[^"\\]|\\.)*"(?:, )?)+)\))`;
    const open = (i) => !(/statusCategory != Done/.test(jql) && i.done);
    // Sprint, backlog and epic views: "<clauses> AND issueLinkType … AND statusCategory != Done".
    const filtered = jql.match(new RegExp(`^(.*?) AND ${linkPart} AND statusCategory != Done`));
    if (filtered && /\bsprint (?:in|is)\b|\bparent = /.test(filtered[1])) {
      const words = filtered[2] ? wordings(filtered[2]) : null;
      const tests = viewClauses(filtered[1], me);
      return all.filter((i) => tests.every((t) => t(i)) && linkedBy(i, words) && open(i));
    }
    if ((m = jql.match(new RegExp(`^project = (\\w+) AND ${linkPart}`)))) {
      const words = m[2] ? wordings(m[2]) : null;
      return all.filter((i) => i.project === m[1] && linkedBy(i, words) && open(i));
    }
    if ((m = jql.match(new RegExp(`^project in \\(([\\w,]+)\\) AND ${linkPart}`)))) {
      const keys = m[1].split(',');
      const words = m[2] ? wordings(m[2]) : null;
      return all.filter((i) => keys.includes(i.project) && linkedBy(i, words) && open(i));
    }
    if ((m = jql.match(new RegExp(`^assignee = currentUser\\(\\) AND ${linkPart}`)))) {
      const words = m[1] ? wordings(m[1]) : null;
      return all.filter((i) => i.assignee && i.assignee === me?.accountId && linkedBy(i, words) && open(i));
    }
    if ((m = jql.match(/^key = ([\w-]+)$/))) return all.filter((i) => i.key === m[1]);
    if ((m = jql.match(/^key in \(([^)]*)\)/))) { const ks = m[1].split(','); return all.filter((i) => ks.includes(i.key)); }
    if ((m = jql.match(/^id in \(([^)]*)\)/))) { const ids = m[1].split(','); return all.filter((i) => ids.includes(i.id)); }
    if ((m = jql.match(/^\(assignee = "([^"]+)" OR reporter = "\1" OR watcher = "\1"\) AND updated >= -(\d+)d/))) {
      const id = m[1];
      return all.filter((i) => i.assignee === id || i.reporter === id || (watchers.get(i.key) ?? []).includes(id))
        .sort((a, b) => (b.updated > a.updated ? 1 : -1));
    }
    if ((m = jql.match(/^labels = ([\w-]+)/))) return all.filter((i) => (i.labels ?? []).includes(m[1]));
    const linked = (i) => links.some((l) => l.inward === i.key || l.outward === i.key);
    if ((m = jql.match(/^project = (\w+) AND issueLinkType is not EMPTY/))) return all.filter((i) => i.project === m[1] && linked(i) && !(/statusCategory != Done/.test(jql) && i.done));
    if (/^issueLinkType is not EMPTY/.test(jql)) return all.filter(linked);
    throw Object.assign(new Error(`mock JQL not supported: ${jql}`), { status: 400 });
  }

  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const data = body ? JSON.parse(body) : null;
    const me = who(req);
    const url = new URL(req.url, 'http://x');
    const send = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(obj === undefined ? '' : JSON.stringify(obj)); };
    const p = url.pathname;
    log.push(`${req.method} ${p}`);
    let m;
    try {
      if (p === '/rest/api/3/myself') return send(200, me);
      if (p === '/rest/api/3/issueLinkType') return send(200, { issueLinkTypes: [...linkTypes.values()].map((t, n) => ({ id: String(10000 + n), ...t })) });
      if (p === '/rest/api/3/field') {
        return send(200, [
          { id: 'summary', name: 'Summary', custom: false, schema: { type: 'string', system: 'summary' } },
          { id: 'duedate', name: 'Due date', custom: false, schema: { type: 'date', system: 'duedate' } },
          { id: 'fixVersions', name: 'Fix versions', custom: false, schema: { type: 'array', items: 'version', system: 'fixVersions' } },
          { id: customFields.sprint, name: 'Sprint', custom: true, schema: { type: 'array', items: 'json', custom: 'com.pyxis.greenhopper.jira:gh-sprint', customId: 10020 } },
          { id: customFields.team, name: 'Team', custom: true, schema: { type: 'team', custom: 'com.atlassian.jira.plugin.system.customfieldtypes:atlassian-team', customId: 10001 } },
          { id: customFields.targetEnd, name: 'Target end', custom: true, schema: { type: 'date', custom: 'com.atlassian.jpo:jpo-custom-field-baseline-end', customId: 10015 } },
        ]);
      }
      if (p === '/rest/api/3/project/search') return send(200, { values: [...projects.values()] });
      if ((m = p.match(/^\/rest\/api\/3\/project\/(\w+)$/)) && req.method === 'GET') {
        // Like Jira: a space that doesn't exist (or that you can't browse) is a 404.
        return projects.has(m[1]) ? send(200, projects.get(m[1])) : send(404, { errorMessages: [`No project could be found with key '${m[1]}'.`] });
      }
      if (p === '/rest/api/3/project' && req.method === 'POST') {
        projects.set(data.key, { key: data.key, name: data.name, id: String(10000 + projects.size) });
        return send(201, { key: data.key });
      }
      if (p === '/rest/api/3/issue' && req.method === 'POST') {
        const pk = data.fields.project.key;
        if (!projects.has(pk)) return send(400, { errors: { project: 'no such project' } });
        const n = [...issues.values()].filter((i) => i.project === pk).length + 1;
        const i = { id: String(++seq), key: `${pk}-${n}`, project: pk, summary: data.fields.summary, duedate: data.fields.duedate,
          assignee: data.fields.assignee?.accountId, reporter: me.accountId, updated: new Date(Date.now() - seq * 1000).toISOString(),
          priority: data.fields.priority?.name, labels: data.fields.labels ?? [] };
        issues.set(i.key, i);
        return send(201, { key: i.key, id: i.id });
      }
      if (p === '/rest/api/3/issueLink' && req.method === 'POST') {
        // Deliberately the REVERSED convention, to exercise seed.mjs's direction check.
        links.push({ id: String(++seq), type: data.type.name, inward: data.outwardIssue.key, outward: data.inwardIssue.key });
        return send(201, {});
      }
      if ((m = p.match(/^\/rest\/api\/3\/issueLink\/(\w+)$/)) && req.method === 'DELETE') {
        const at = links.findIndex((l) => l.id === m[1]);
        if (at >= 0) links.splice(at, 1);
        return send(204);
      }
      if ((m = p.match(/^\/rest\/api\/3\/issue\/([\w-]+)\/watchers$/))) {
        if (req.method === 'POST') { const w = watchers.get(m[1]) ?? []; w.push(data); watchers.set(m[1], w); return send(204); }
        return send(200, { watchers: (watchers.get(m[1]) ?? []).map((accountId) => ({ accountId })) });
      }
      if ((m = p.match(/^\/rest\/api\/3\/issue\/([\w-]+)\/comment$/))) {
        if (req.method === 'POST') {
          const list = comments.get(m[1]) ?? [];
          const cid = String(++seq);
          list.push({ id: cid, author: { ...me, accountType: 'atlassian' }, created: new Date().toISOString(), body: data.body });
          comments.set(m[1], list);
          // Like Jira's default, commenting makes you a watcher.
          const w = watchers.get(m[1]) ?? [];
          if (!w.includes(me.accountId)) { w.push(me.accountId); watchers.set(m[1], w); }
          const iss = issues.get(m[1]);
          if (iss) iss.updated = new Date().toISOString();
          return send(201, { id: cid });
        }
        return send(200, { comments: comments.get(m[1]) ?? [] });
      }
      if ((m = p.match(/^\/rest\/api\/3\/issue\/([\w-]+)\/transitions$/))) {
        if (req.method === 'POST') { const i = issues.get(m[1]); if (i) i.status = 'In Progress'; return send(204); }
        return send(200, { transitions: [{ id: '21', name: 'In Progress', to: { name: 'In Progress' } }] });
      }
      if ((m = p.match(/^\/rest\/api\/3\/issue\/([\w-]+)$/))) {
        const i = issues.get(m[1]);
        if (req.method === 'DELETE') {
          if (!i) return send(404, {});
          issues.delete(m[1]);
          for (let k = links.length - 1; k >= 0; k--) if (links[k].inward === m[1] || links[k].outward === m[1]) links.splice(k, 1);
          comments.delete(m[1]);
          return send(204);
        }
        return i ? send(200, issueJson(i)) : send(404, {});
      }
      if (p === '/rest/api/3/search/jql' && req.method === 'POST') {
        const found = matchJql(data.jql, me);
        const start = data.nextPageToken ? Number(data.nextPageToken) : 0;
        const size = data.maxResults ?? 50;
        const page = found.slice(start, start + size);
        const more = start + size < found.length;
        return send(200, { issues: page.map(issueJson), isLast: !more, ...(more ? { nextPageToken: String(start + size) } : {}) });
      }
      send(404, { error: `mock has no ${req.method} ${p}` });
    } catch (e) {
      send(e.status ?? 500, { errorMessages: [e.message] });
    }
  });
  return new Promise((resolve) => server.listen(0, () => resolve({
    server, url: `http://127.0.0.1:${server.address().port}`,
    state: { users, projects, issues, links, comments, watchers, log, linkTypes, customFields },
  })));
}
