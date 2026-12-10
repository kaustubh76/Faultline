// Builds the space page against the stand-in bridge (test/ui/mock-bridge.js) into test/ui/out/site.
import { build } from 'esbuild';
import fs from 'node:fs';

const out = new URL('./out/site/', import.meta.url);
fs.mkdirSync(out, { recursive: true });
await build({
  entryPoints: ['src/space-page/main.js'], bundle: true, format: 'iife', outfile: new URL('app.js', out).pathname,
  alias: { '@forge/bridge': './test/ui/mock-bridge.js' }, logLevel: 'warning',
});
for (const f of ['index.html', 'style.css']) fs.copyFileSync(`static/space-page/${f}`, new URL(f, out));
console.log('test/ui/out/site built');
