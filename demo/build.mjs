// Builds the demo site: the real space page (markup, CSS and code) running in Sample org mode,
// framed by demo-only sections, as one self-contained demo/dist/index.html.
import { build } from 'esbuild';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { define, stamp } from '../scripts/stamp.mjs';

const at = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const read = (p) => fs.readFileSync(at(p), 'utf8');

const { outputFiles, metafile } = await build({
  entryPoints: [at('demo/demo.js')], bundle: true, format: 'iife', platform: 'browser', target: 'es2020',
  minify: true, write: false, logLevel: 'warning', define, loader: { '.md': 'text' },
  alias: { '@forge/bridge': at('demo/demo-bridge.js') },
  metafile: true,
  // The Day-1 probe is for development builds in Jira only; the demo never needs it.
  plugins: [{ name: 'no-probe', setup(b) {
    b.onResolve({ filter: /\/probe\.js$/ }, () => ({ path: 'probe', namespace: 'stub' }));
    b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export async function maybeProbe() {}', loader: 'js' }));
  } }],
});
const built = stamp(outputFiles[0].text);
const js = built.code.replace(/<\/script/gi, '<\\/script');
const app = read('static/space-page/index.html').match(/<main id="main"[\s\S]*?<\/main>/)?.[0];
if (!app) throw new Error('No <main id="main"> in static/space-page/index.html');

const html = read('demo/template.html')
  .replace('<!--APP-->', () => app)
  .replace('/*APPCSS*/', () => read('static/space-page/style.css'))
  .replace('/*APPJS*/', () => js);
fs.mkdirSync(at('demo/dist'), { recursive: true });
fs.writeFileSync(at('demo/dist/index.html'), html);
console.log('demo/dist/index.html', Math.round(html.length / 1024), 'KB', `(build ${built.id})`);
if (process.argv.includes('--inputs')) console.log(Object.keys(metafile.inputs).join('\n'));
