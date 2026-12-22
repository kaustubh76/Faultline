// Bundles the Custom UI space page (bridge + engine) into static/space-page/app.js.
import { build } from 'esbuild';
import fs from 'node:fs';
import { define, stamp } from './stamp.mjs';
import { agentManifestPlugin } from './agent-manifest.mjs';

const { outputFiles } = await build({
  entryPoints: ['src/space-page/main.js'], bundle: true, format: 'iife', platform: 'browser',
  target: 'es2020', minify: true, write: false, define, loader: { '.md': 'text' }, logLevel: 'warning', outfile: 'static/space-page/app.js',
  plugins: [agentManifestPlugin()],
});
const { id, code } = stamp(outputFiles[0].text);
fs.writeFileSync('static/space-page/app.js', code);
console.log(`static/space-page/app.js built (build ${id})`);
