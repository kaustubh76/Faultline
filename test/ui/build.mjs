import { build } from 'esbuild';
import fs from 'node:fs';
fs.mkdirSync('/tmp/ui-test', { recursive: true });
await build({ entryPoints: ['src/space-page/main.js'], bundle: true, format: 'iife', outfile: '/tmp/ui-test/app.js', alias: { '@forge/bridge': './test/ui/mock-bridge.js' }, logLevel: 'warning' });
for (const f of ['index.html', 'style.css']) fs.copyFileSync(`static/space-page/${f}`, `/tmp/ui-test/${f}`);
