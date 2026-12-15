/**
 * Demo org "Northwind Pay": 5 teams, 13 people, 2 agents, 14 work items, 8 dependencies.
 * Deterministic, so tests, the hosted demo and the Jira seed script all agree.
 */

export const DEMO_NOW = '2026-12-07T09:00:00Z';

export const teams = [
  { id: 'pay', name: 'Payments' },
  { id: 'idn', name: 'Identity' },
  { id: 'plat', name: 'Platform' },
  { id: 'mob', name: 'Mobile' },
  { id: 'data', name: 'Data & Risk' },
];

export const people = [
  { id: 'arjun', name: 'Arjun Mehta', kind: 'human', teams: ['pay'] },
  { id: 'sara', name: 'Sara Okafor', kind: 'human', teams: ['pay'] },
  { id: 'leo', name: 'Leo Brandt', kind: 'human', teams: ['pay'] },
  { id: 'mei', name: 'Mei Chen', kind: 'human', teams: ['idn'] },
  { id: 'tom', name: 'Tom Alvarez', kind: 'human', teams: ['idn'] },
  { id: 'ana', name: 'Ana Silva', kind: 'human', teams: ['idn'] },
  { id: 'priya', name: 'Priya Nair', kind: 'human', teams: ['plat'] },
  { id: 'raj', name: 'Raj Iyer', kind: 'human', teams: ['plat'] },
  { id: 'kim', name: 'Kim Park', kind: 'human', teams: ['plat'] },
  { id: 'zoe', name: 'Zoe Laurent', kind: 'human', teams: ['mob'] },
  { id: 'ben', name: 'Ben Adeyemi', kind: 'human', teams: ['mob'] },
  { id: 'omar', name: 'Omar Haddad', kind: 'human', teams: ['data'] },
  { id: 'lina', name: 'Lina Petrova', kind: 'human', teams: ['data'] },
  { id: 'copilot', name: 'GitHub Copilot agent', kind: 'agent', teams: ['mob'] },
  { id: 'rovodev', name: 'Rovo Dev agent', kind: 'agent', teams: ['plat'] },
];

export const workItems = [
  { key: 'PAY-142', summary: 'Move ledger writes to idempotency keys', assignee: 'arjun', team: 'pay', dueDate: '2026-12-18', dueKind: 'sprint', dueLabel: 'Payments sprint 24', priority: 'High', status: 'In Progress' },
  { key: 'PAY-150', summary: 'Emit payment events to the stream', assignee: 'sara', team: 'pay', dueDate: '2026-12-15', priority: 'Medium', status: 'In Progress' },
  { key: 'PAY-151', summary: 'Ledger read replicas', assignee: 'leo', team: 'pay', dueDate: '2027-01-20', priority: 'Medium', status: 'To Do' },
  { key: 'PAY-155', summary: '3DS2 challenge flow', assignee: 'leo', team: 'pay', dueDate: '2026-12-22', priority: 'High', status: 'In Progress' },
  { key: 'IDN-77', summary: 'Rotating refresh tokens (token refresh v2)', assignee: 'mei', team: 'idn', dueDate: '2026-12-16', dueKind: 'release', dueLabel: 'Identity 3.2', priority: 'High', status: 'In Progress' },
  { key: 'IDN-80', summary: 'SSO for the merchant dashboard', assignee: 'tom', team: 'idn', dueDate: '2026-12-19', priority: 'Medium', status: 'In Progress' },
  { key: 'PLAT-12', summary: 'Rate limiter for the public API', assignee: 'raj', team: 'plat', dueDate: '2026-12-17', dueKind: 'sprint', dueLabel: 'Platform sprint 31', priority: 'High', status: 'In Progress' },
  { key: 'PLAT-20', summary: 'Upgrade Postgres to 16', assignee: 'kim', team: 'plat', dueDate: '2027-01-10', priority: 'Medium', status: 'To Do' },
  { key: 'MOB-31', summary: 'Offline card wallet', assignee: 'copilot', team: 'mob', dueDate: '2026-12-20', dueKind: 'release', dueLabel: 'Wallet 1.0', priority: 'High', status: 'In Progress' },
  { key: 'MOB-35', summary: 'Merchant login screen', assignee: 'zoe', team: 'mob', dueDate: '2026-12-21', priority: 'Medium', status: 'To Do' },
  { key: 'DATA-9', summary: 'Fraud score v3 features', assignee: 'omar', team: 'data', dueDate: '2026-12-23', priority: 'High', status: 'In Progress' },
  { key: 'DATA-12', summary: 'Risk rules API', assignee: 'lina', team: 'data', dueDate: '2026-12-20', priority: 'Medium', status: 'In Progress' },
  { key: 'MOB-40', summary: 'Push notification preferences', assignee: 'ben', team: 'mob', dueDate: '2027-01-15', priority: 'Low', status: 'To Do' },
  { key: 'PLAT-25', summary: 'Notification service quotas', assignee: 'rovodev', team: 'plat', dueDate: '2027-01-12', priority: 'Low', status: 'To Do' },
];

// from BLOCKS / is depended on by to
export const links = [
  { from: 'IDN-77', to: 'PAY-142', type: 'blocks' },  // the headline fault line
  { from: 'PAY-150', to: 'PAY-142', type: 'blocks' }, // same team, healthy
  { from: 'PLAT-12', to: 'MOB-31', type: 'blocks' },  // agent-owned
  { from: 'PAY-150', to: 'DATA-9', type: 'blocks' },  // healthy cross-team
  { from: 'PLAT-20', to: 'PAY-151', type: 'blocks' }, // healthy cross-team
  { from: 'IDN-80', to: 'MOB-35', type: 'blocks' },   // weak, bridged
  { from: 'DATA-12', to: 'PAY-155', type: 'blocks' }, // healthy cross-team
  { from: 'PLAT-25', to: 'MOB-40', type: 'relates' }, // low stakes, agent-owned
];

/** Small deterministic PRNG so the scenario never changes. */
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function daysAgo(d) {
  return new Date(Date.parse(DEMO_NOW) - d * 86400000).toISOString();
}

export function buildInteractions() {
  const r = rng(42);
  const out = [];
  const add = (a, b, channel, n, maxAge) => {
    for (let i = 0; i < n; i++) out.push({ a, b, channel, at: daysAgo(Math.floor(r() * maxAge) + 1) });
  };
  const at = (a, b, channel, age) => out.push({ a, b, channel, at: daysAgo(age) });
  // Jira signals only: shared comment threads and @mentions.
  // Healthy intra-team chatter.
  const byTeam = {};
  for (const p of people) if (p.kind === 'human') for (const t of p.teams) (byTeam[t] ??= []).push(p.id);
  for (const ids of Object.values(byTeam)) {
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
      add(ids[i], ids[j], 'comment', 6, 40);
      add(ids[i], ids[j], 'mention', 4, 30);
    }
  }
  // Healthy cross-team pairs.
  add('sara', 'omar', 'comment', 5, 30); add('sara', 'omar', 'mention', 2, 20);
  add('kim', 'leo', 'comment', 4, 30); add('kim', 'leo', 'mention', 2, 30);
  add('leo', 'lina', 'comment', 4, 25); add('leo', 'lina', 'mention', 3, 25);
  // Priya bridges Payments and Identity: strong with Arjun, weaker and older with Mei.
  add('priya', 'arjun', 'comment', 6, 30); add('priya', 'arjun', 'mention', 3, 30);
  at('priya', 'mei', 'comment', 58); at('priya', 'mei', 'mention', 74);
  // Ben bridges Identity and Mobile.
  add('ben', 'tom', 'comment', 3, 20); add('ben', 'tom', 'mention', 3, 20);
  // Tom and Zoe: one mention 45 days ago, too little on its own, so Ben is how they connect.
  r(); at('tom', 'zoe', 'mention', 45); // r() keeps the random sequence of later pairs unchanged
  // Lots of chatter between Platform and Mobile that no dependency needs.
  add('raj', 'zoe', 'mention', 4, 30); add('kim', 'ben', 'mention', 3, 30);
  return out;
}

export function demoSnapshot() {
  return {
    teams,
    people,
    workItems,
    links,
    interactions: buildInteractions(),
  };
}
