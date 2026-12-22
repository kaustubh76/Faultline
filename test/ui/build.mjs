// Builds the space page against the stand-in bridge (test/ui/mock-bridge.js) into test/ui/out/site.
import { build } from 'esbuild';
import fs from 'node:fs';
import { define, stamp } from '../../scripts/stamp.mjs';
import { agentManifestPlugin } from '../../scripts/agent-manifest.mjs';

const out = new URL('./out/site/', import.meta.url);
fs.mkdirSync(out, { recursive: true });
const { outputFiles } = await build({
  entryPoints: ['src/space-page/main.js'], bundle: true, format: 'iife', write: false, define, loader: { '.md': 'text' },
  alias: { '@forge/bridge': './test/ui/mock-bridge.js' }, logLevel: 'warning', plugins: [agentManifestPlugin()],
});
fs.writeFileSync(new URL('app.js', out), stamp(outputFiles[0].text).code);
for (const f of ['index.html', 'style.css']) fs.copyFileSync(`static/space-page/${f}`, new URL(f, out));
console.log('test/ui/out/site built');
