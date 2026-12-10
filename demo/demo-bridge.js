// Stand-in for @forge/bridge on the demo site: no Jira, no Rovo. The page runs in Sample org
// mode only (<body data-embed="demo">), so nothing here is called for real data.
const none = async () => ({ error: 'The demo site has no Jira connection.' });

export const invoke = none;
export const requestJira = async () => { throw new Error('No Jira on the demo site'); };
export const requestTeamworkGraph = async () => { throw new Error('No Teamwork Graph on the demo site'); };
export const view = { theme: { enable: async () => {} }, getContext: async () => ({ environmentType: 'DEMO' }) };
export const router = { navigate: async () => {} };
export const rovo = { isEnabled: async () => false, open: async () => { throw new Error('No Rovo on the demo site'); } };

/** Jira's flags become a small toast at the bottom of the page. */
export function showFlag({ title, description }) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.setAttribute('role', 'status');
  el.textContent = description ? `${title}: ${description}` : title;
  document.body.append(el);
  setTimeout(() => el.remove(), 3200);
  return { close: async () => el.remove() };
}
