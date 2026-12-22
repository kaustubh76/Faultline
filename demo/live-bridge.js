// Stand-in for @forge/bridge on the public site: the real space page talks to the site's own
// server (/api, see web/core.js), which reads the demo Jira site live through one account.
//  - invoke('projectFaults')  -> GET /api/space        (the space comes from ?space=, else the server picks)
//  - invoke('openBridge')     -> POST /api/bridge      (asks for the demo passcode once per tab)
//  - router.navigate('/browse/KEY') opens the work item in Jira in a new tab
//  - rovo.open({ prompt })    hands the question to the Broker chat on this page (Gemini)
// The page's own sections (demo/sections.js) use liveApi for work items and the chat.

const PASS_KEY = 'faultline.passcode';
const urlSpace = () => (new URLSearchParams(location.search).get('space') ?? '').trim().toUpperCase() || null;
let live = null; // { space, spaces, jiraSite, writes } from the last answer

const store = {
  get: () => { try { return sessionStorage.getItem(PASS_KEY); } catch { return null; } },
  set: (v) => { try { sessionStorage.setItem(PASS_KEY, v); } catch { /* private mode: ask each time */ } },
  clear: () => { try { sessionStorage.removeItem(PASS_KEY); } catch { /* ignore */ } },
};

async function call(path, init) {
  let res;
  try {
    res = await fetch(`/api/${path}`, init);
  } catch {
    return { ok: false, status: 0, body: { error: "Couldn't reach the Faultline server. Check your connection, then try again." } };
  }
  let body;
  try { body = await res.json(); } catch { body = { error: `The Faultline server answered ${res.status}.` }; }
  return { ok: res.ok, status: res.status, body: body ?? {} };
}
const post = (path, data) => call(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });

/** The page expects { error } on failure, with Jira's status and timeouts kept for its wording. */
const failure = (r) => ({
  error: r.body.error ?? `The Faultline server answered ${r.status}.`,
  ...(r.body.status ? { status: r.body.status } : {}),
  ...(r.body.timeout ? { timeout: true } : {}),
  ...(r.body.notConnected ? { notConnected: true } : {}),
  ...(r.body.notFound ? { notFound: true } : {}),
});

function remember(next) {
  if (!next) return;
  live = next;
  document.dispatchEvent(new CustomEvent('faultline:live', { detail: live }));
}

export const currentSpace = () => live?.space ?? urlSpace();
export const jiraSite = () => live?.jiraSite ?? null;

/** The demo passcode, from this tab or asked for in the site's dialog. Null if the person cancels. */
function askPasscode(retry) {
  const dlg = document.getElementById('pass-dlg');
  if (!dlg?.showModal) return Promise.resolve(globalThis.prompt?.('Demo passcode') ?? null);
  const input = dlg.querySelector('input');
  dlg.querySelector('[data-pass-msg]').textContent = retry
    ? 'That passcode is not right. Try again.'
    : 'Opening a bridge posts real comments on the demo Jira site. Enter the demo passcode.';
  input.value = '';
  return new Promise((resolve) => {
    dlg.addEventListener('close', () => resolve(dlg.returnValue === 'ok' && input.value ? input.value : null), { once: true });
    dlg.showModal();
    input.focus();
  });
}

async function openBridge({ from, to, agenda = '' }) {
  // Don't ask for a passcode the site can't use.
  if (live?.writes === false) return { error: 'Bridge not opened: opening bridges is switched off on this site right now.' };
  for (let attempt = 0; attempt < 3; attempt++) {
    const passcode = store.get() ?? await askPasscode(attempt > 0);
    if (!passcode) return { error: 'Bridge not opened: it needs the demo passcode.' };
    const r = await post('bridge', { from, to, passcode, ...(agenda ? { agenda } : {}) });
    if (r.status === 401 && r.body.passcode) { store.clear(); continue; }
    if (!r.ok) return failure(r);
    store.set(passcode);
    return r.body;
  }
  return { error: 'Bridge not opened: the passcode was not right.' };
}

export async function invoke(name, payload = {}) {
  if (name === 'projectFaults') {
    const q = new URLSearchParams();
    const space = currentSpace();
    if (space) q.set('key', space);
    if (payload.force) q.set('force', '1');
    if (payload.sprint) q.set('sprint', payload.sprint); // the Ship window: current, next or backlog
    const r = await call(`space?${q}`);
    if (!r.ok) {
      if (r.body.notConnected) document.dispatchEvent(new CustomEvent('faultline:live', { detail: { notConnected: true } }));
      return failure(r);
    }
    remember(r.body.live);
    return r.body;
  }
  if (name === 'openBridge') return openBridge(payload);
  if (name === 'clientError') { console.warn('Faultline page error', payload?.where, payload?.message); return { ok: true }; }
  return { error: `This site has no "${name}".` };
}

/** For the site's own sections: one work item, a bridge, and the Broker chat. */
export const liveApi = {
  async item(key, { fresh = false } = {}) {
    const r = await call(`item?key=${encodeURIComponent(key)}${fresh ? '&fresh=1' : ''}`);
    return r.ok ? r.body : failure(r);
  },
  bridge: (from, to) => openBridge({ from, to }),
  async chat(messages, space) {
    const r = await post('chat', { messages, space });
    return r.ok ? r.body : failure(r);
  },
  /** Runs one of Faultline's read actions exactly as an agent would: { tool, input, result, ms }. */
  async tool(name, input = {}) {
    const q = new URLSearchParams({ name });
    for (const [k, v] of Object.entries(input)) if (v != null && String(v).trim()) q.set(k, String(v).trim());
    const space = currentSpace();
    if (space) q.set('space', space);
    const t0 = performance.now();
    const r = await call(`tool?${q}`);
    const wall = Math.round(performance.now() - t0);
    return r.ok ? { ...r.body, wall } : { ...failure(r), wall };
  },
};

export const requestJira = async () => { throw new Error('The public site reads Jira through its server.'); };
export const requestTeamworkGraph = async () => { throw new Error('No Teamwork Graph on the public site.'); };
export const view = { theme: { enable: async () => {} }, getContext: async () => ({ environmentType: 'PUBLIC' }) };
export const router = {
  navigate: async (path) => {
    const site = jiraSite();
    if (site && /^\/browse\/[A-Z][A-Z0-9_]+-\d+$/.test(path)) window.open(`${site}${path}`, '_blank', 'noopener');
  },
};
export const rovo = {
  isEnabled: async () => true,
  open: async ({ prompt } = {}) => {
    document.dispatchEvent(new CustomEvent('faultline:ask', { detail: { prompt } }));
  },
};

/** Jira's flags become a small toast at the bottom of the page. */
export function showFlag({ title, description }) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.setAttribute('role', 'status');
  el.textContent = description ? `${title}: ${description}` : title;
  document.body.append(el);
  setTimeout(() => el.remove(), 3600);
  return { close: async () => el.remove() };
}
