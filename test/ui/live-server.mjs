// The public site, served locally for the UI checks exactly as on Vercel (demo/dist + the /api
// handlers), against the mock Jira seeded by the real cast script and a scripted stand-in for
// Gemini that calls Faultline's real tools. Nothing leaves the machine.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { startMockJira } from '../mock-jira.mjs';
import { createApi } from '../../web/core.js';
import { startServer, PROMPT_FILE } from '../../web/dev-server.mjs';

const run = promisify(execFile);
export const PASSCODE = 'ui-test-passcode';

/** Gemini stand-in: picks a tool from the question, then answers from the tool's result. */
function fakeGemini() {
  return async (url, init) => {
    if (!String(url).startsWith('https://generativelanguage.googleapis.com/')) return fetch(url, init);
    const body = JSON.parse(init.body);
    const last = body.contents.at(-1).parts[0];
    let reply;
    if (last.functionResponse) {
      const r = last.functionResponse.response.result;
      reply = r.error ? `Sorry: ${r.error}`
        : r.faultLines ? `Congruence is ${r.congruence}. Riskiest: **${r.faultLines[0]?.dependency ?? 'none'}** (risk ${r.faultLines[0]?.risk ?? 0}).\n- Bridge: **${r.faultLines[0]?.bridge ?? 'nobody yet'}**`
          : r.verdict ? r.verdict
            : r.summary ?? 'Done.';
      return Response.json({ candidates: [{ content: { role: 'model', parts: [{ text: reply }] } }] });
    }
    const q = last.text ?? '';
    const key = q.match(/\b[A-Z][A-Z0-9]+-\d+\b/)?.[0];
    const call = /talk to/i.test(q) && key ? { name: 'who_to_talk_to', args: { issueKey: key } }
      : /blocking|bridge it/i.test(q) && key ? { name: 'check_coordination', args: { issueKey: key } }
        : { name: 'find_fault_lines', args: {} };
    return Response.json({ candidates: [{ content: { role: 'model', parts: [{ functionCall: call }] } }] });
  };
}

export async function startLiveSite({ passcode = PASSCODE } = {}) {
  const jira = await startMockJira();
  const cfgPath = path.join(os.tmpdir(), `faultline-ui-cast-${process.pid}.json`);
  const who = { you: 'arjun@demo.test', mei: 'mei@demo.test', priya: 'priya@demo.test' };
  fs.writeFileSync(cfgPath, JSON.stringify({ site: jira.url, ...Object.fromEntries(Object.entries(who).map(([r, email]) => [r, { email, token: 't' }])) }));
  const cast = (...a) => run('node', ['seed/cast.mjs', ...a], { env: { ...process.env, FAULTLINE_CAST_CONFIG: cfgPath } });
  await cast();
  const api = createApi({
    env: { JIRA_SITE: jira.url, JIRA_EMAIL: who.you, JIRA_API_TOKEN: 'ui-token', FAULTLINE_SPACES: 'NWPAY,NWIDN,NWPLT', FAULTLINE_WRITE_PASSCODE: passcode, GEMINI_API_KEY: 'ui-key' },
    fetchImpl: fakeGemini(),
    prompt: fs.readFileSync(PROMPT_FILE, 'utf8'),
  });
  const { server, url } = await startServer({ api });
  const keyOf = (prefix) => [...jira.state.issues.values()].find((i) => i.summary.startsWith(prefix)).key;
  const comments = () => [...jira.state.comments.values()].reduce((n, l) => n + l.length, 0);
  return {
    url, jira, cast, keyOf, comments,
    close() { server.close(); jira.server.close(); fs.rmSync(cfgPath, { force: true }); },
  };
}
