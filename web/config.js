/**
 * Settings for the public site's server functions (Vercel), from environment variables only.
 * Secrets (the Jira API token, the Gemini key, the write passcode) never reach the browser.
 *
 *   JIRA_EMAIL, JIRA_API_TOKEN   the one demo account the public site reads and comments as
 *   JIRA_SITE                    https://<site>.atlassian.net (links to work items)
 *   JIRA_BASE_URL                optional: https://api.atlassian.com/ex/jira/<cloudId> for a scoped token
 *   FAULTLINE_SPACES             comma-separated space keys the site may read (an allowlist)
 *   FAULTLINE_DEFAULT_SPACE      optional: the space shown first (else the first one with dependencies)
 *   FAULTLINE_WRITE_PASSCODE     opening a bridge needs this; unset = the site never writes
 *   GEMINI_API_KEY               the Broker chat (Google AI Studio)
 *   GEMINI_MODEL                 optional: model(s) to use, comma-separated, best first
 */
import { PROJECT_KEY } from '../src/data/jira.js';

export const DEFAULT_SITE = 'https://one-atlas-dzhu.atlassian.net';
export const DEFAULT_SPACES = ['NWPAY', 'MOBL', 'NWIDN', 'NWPLT'];
// Checked live on 14 Dec: both answer with tools in 3-5 s; gemini-2.5-flash is retired for new keys and
// the -latest aliases were overloaded. Any of them can fail on a given day, so there is a chain.
export const DEFAULT_MODELS = ['gemini-3-flash-preview', 'gemini-3.5-flash-lite', 'gemini-flash-lite-latest'];

const clean = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const noSlash = (u) => u.replace(/\/+$/, '');

export function readConfig(env = process.env) {
  const site = noSlash(clean(env.JIRA_SITE) ?? DEFAULT_SITE);
  const listed = clean(env.FAULTLINE_SPACES)?.split(',') ?? DEFAULT_SPACES;
  const spaces = [...new Set(listed.map((s) => s.trim().toUpperCase()).filter((s) => PROJECT_KEY.test(s)))];
  const preferred = clean(env.FAULTLINE_DEFAULT_SPACE)?.toUpperCase();
  return {
    site,
    base: noSlash(clean(env.JIRA_BASE_URL) ?? site),
    email: clean(env.JIRA_EMAIL),
    token: clean(env.JIRA_API_TOKEN),
    passcode: typeof env.FAULTLINE_WRITE_PASSCODE === 'string' ? env.FAULTLINE_WRITE_PASSCODE : '',
    spaces,
    defaultSpace: preferred && spaces.includes(preferred) ? preferred : null,
    gemini: {
      key: clean(env.GEMINI_API_KEY),
      models: clean(env.GEMINI_MODEL)?.split(',').map((m) => m.trim()).filter((m) => /^[\w.-]+$/.test(m)) ?? DEFAULT_MODELS,
    },
  };
}

export const jiraReady = (c) => !!(c.base && c.email && c.token && c.spaces.length);
export const projectOf = (key) => String(key).replace(/-\d+$/, '');
