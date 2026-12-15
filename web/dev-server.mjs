#!/usr/bin/env node
/**
 * The public site on your machine: demo/dist plus the same /api handlers the Vercel functions run.
 *
 *   npm run web:dev                  http://localhost:8787 (reads .env: JIRA_*, GEMINI_*, FAULTLINE_*)
 *
 * Tests start it in-process with startServer({ api }) against the mock Jira and a stand-in Gemini.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApi } from './core.js';
import { nodeHandler, ROUTES } from './http.js';

const here = path.dirname(fileURLToPath(import.meta.url));
export const DIST = path.resolve(here, '../demo/dist');
export const PROMPT_FILE = path.resolve(here, '../assets/agent-prompt.md');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };

export function startServer({ api, root = DIST, port = 0 }) {
  const routes = Object.fromEntries(Object.keys(ROUTES).map((n) => [n, nodeHandler(() => api, n)]));
  const server = http.createServer((req, res) => {
    const { pathname } = new URL(req.url ?? '/', 'http://local');
    const m = pathname.match(/^\/api\/(\w+)$/);
    if (m) return routes[m[1]] ? routes[m[1]](req, res) : (res.writeHead(404).end());
    if (pathname.startsWith('/api/')) return res.writeHead(404).end();
    const file = path.join(root, pathname === '/' ? 'index.html' : pathname);
    if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory() || /[\\/](api|\.vercel)[\\/]/.test(file.slice(root.length))) {
      return res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
    }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${server.address().port}` })));
}

/** KEY=value lines from .env, without overriding the real environment. Values are never printed. */
export function loadEnvFile(file) {
  if (!fs.existsSync(file)) return {};
  const out = {};
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    // A stray space after a pasted token would otherwise become part of it and fail the login.
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    out[m[1]] = v;
  }
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const env = { ...loadEnvFile(path.resolve(here, '../.env')), ...process.env };
  const api = createApi({ env, prompt: fs.readFileSync(PROMPT_FILE, 'utf8') });
  if (!fs.existsSync(path.join(DIST, 'index.html'))) { console.error('Run "npm run demo" first.'); process.exit(1); }
  const port = Number(process.env.PORT ?? 8787);
  const { url } = await startServer({ api, port });
  const c = api.config;
  console.log(`Faultline public site: ${url}`);
  console.log(`  Jira: ${c.email && c.token ? `connected (${c.site}, spaces ${c.spaces.join(', ')})` : 'not configured (set JIRA_EMAIL and JIRA_API_TOKEN)'}`);
  console.log(`  Broker: ${c.gemini.key ? `Gemini ${c.gemini.model}` : 'not configured (set GEMINI_API_KEY)'}`);
  console.log(`  Bridges: ${c.passcode ? 'passcode set' : 'off (set FAULTLINE_WRITE_PASSCODE)'}`);
}
