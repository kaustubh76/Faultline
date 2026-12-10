// A tiny Chrome DevTools Protocol driver: headless Chrome, Node's built-in WebSocket and fetch,
// no npm dependencies. Enough to load a page, click, wait, read state and take screenshots.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CANDIDATES = [
  process.env.CHROME,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean);

export async function launch({ ignore = [] } = {}) {
  const chrome = CANDIDATES.find((p) => fs.existsSync(p));
  if (!chrome) throw new Error('Chrome not found. Set CHROME=/path/to/chrome.');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'faultline-chrome-'));
  const proc = spawn(chrome, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${dir}`, '--no-first-run',
    '--no-default-browser-check', '--disable-gpu', '--hide-scrollbars', '--disable-extensions', 'about:blank'], { stdio: 'ignore' });
  const portFile = path.join(dir, 'DevToolsActivePort');
  for (let i = 0; i < 150 && !fs.existsSync(portFile); i++) await sleep(100);
  if (!fs.existsSync(portFile)) { proc.kill(); throw new Error('Chrome did not start.'); }
  const port = fs.readFileSync(portFile, 'utf8').split('\n')[0];
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('DevTools connection failed')); });

  let seq = 0;
  const pending = new Map();
  const errors = [];
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && pending.has(msg.id)) {
      const { res, rej } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) rej(new Error(msg.error.message)); else res(msg.result);
      return;
    }
    const p = msg.params ?? {};
    let text = null;
    if (msg.method === 'Runtime.exceptionThrown') text = p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text;
    if (msg.method === 'Runtime.consoleAPICalled' && p.type === 'error') text = p.args.map((a) => a.value ?? a.description).join(' ');
    if (msg.method === 'Log.entryAdded' && p.entry.level === 'error') text = `${p.entry.text} ${p.entry.url ?? ''}`;
    if (text && !ignore.some((re) => re.test(text))) errors.push(text);
  };
  const send = (method, params = {}) => new Promise((res, rej) => {
    const id = ++seq;
    pending.set(id, { res, rej });
    ws.send(JSON.stringify({ id, method, params }));
  });
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Page.enable');

  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  const waitFor = async (expression, ms = 6000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (await evaluate(`!!(${expression})`).catch(() => false)) return;
      await sleep(40);
    }
    throw new Error(`Timed out waiting for: ${expression}`);
  };
  const q = JSON.stringify;

  return {
    errors,
    evaluate,
    waitFor,
    async open(url, { width = 1280, height = 900, motion = 'reduce' } = {}) {
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: motion }, { name: 'prefers-color-scheme', value: 'light' }] });
      await send('Page.navigate', { url });
      await waitFor('document.readyState === "complete"');
    },
    async resize(width, height = 900) {
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
      await sleep(150);
    },
    /** Dispatches a click on the first match (works for SVG elements too). */
    click: (sel) => evaluate(`(() => { const el = document.querySelector(${q(sel)}); if (!el) throw new Error('No element: ' + ${q(sel)}); el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); return true; })()`),
    key: (key, sel = null) => evaluate(`(() => { const el = ${sel ? `document.querySelector(${q(sel)})` : 'document.activeElement || document.body'}; el.focus?.(); el.dispatchEvent(new KeyboardEvent('keydown', { key: ${q(key)}, bubbles: true })); return true; })()`),
    /** Moves the real mouse to the middle of an SVG path, so hover handlers run as for a user. */
    async hoverPath(sel) {
      // The first point along the line (from its middle outwards) where it is the topmost element:
      // where two lines cross, the one drawn later gets the mouse, as it would for a person.
      const pt = await evaluate(`(() => { const p = document.querySelector(${q(sel)}); const svg = p.ownerSVGElement.getBoundingClientRect(); const L = p.getTotalLength();
        for (const f of [0.5, 0.45, 0.55, 0.4, 0.6, 0.35, 0.65, 0.3, 0.7, 0.25, 0.75]) { const m = p.getPointAtLength(L * f); const x = svg.left + m.x; const y = svg.top + m.y; if (document.elementFromPoint(x, y) === p) return { x, y }; }
        const m = p.getPointAtLength(L / 2); return { x: svg.left + m.x, y: svg.top + m.y }; })()`);
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pt.x, y: pt.y });
      await sleep(60);
    },
    async screenshot(file) {
      const { cssContentSize: s } = await send('Page.getLayoutMetrics');
      const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: s.width, height: Math.min(s.height, 6000), scale: 1 } });
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
      return file;
    },
    async close() {
      try { ws.close(); } catch { /* closing anyway */ }
      proc.kill();
      await sleep(200);
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}
