// Builds the public site into demo/dist:
//  - index.html: the real space page (markup, CSS and code) framed by the site's live sections,
//    talking to the site's own server through demo/live-bridge.js;
//  - api/*.js: the server functions (web/api/*), the same Faultline code that runs in Jira,
//    bundled for Vercel's Node runtime with the Forge-only modules stubbed out;
//  - vercel.json and package.json for the deploy (npm run demo:deploy).
import { build } from 'esbuild';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { define, stamp } from '../scripts/stamp.mjs';

const at = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const read = (p) => fs.readFileSync(at(p), 'utf8');
const dist = at('demo/dist');

// ---------- the page ----------
const { outputFiles, metafile } = await build({
  entryPoints: [at('demo/demo.js')], bundle: true, format: 'iife', platform: 'browser', target: 'es2020',
  minify: true, write: false, logLevel: 'warning', define, loader: { '.md': 'text' },
  alias: { '@forge/bridge': at('demo/live-bridge.js') },
  metafile: true,
  // The Day-1 probe is for development builds in Jira only; the site never needs it.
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
fs.mkdirSync(dist, { recursive: true });
fs.writeFileSync(`${dist}/index.html`, html);

// ---------- the server functions ----------
// service.js and friends import @forge/* for the Jira runtime; the site passes its own Jira
// client and store, so those imports are never used here. A stub that throws keeps it honest.
const FORGE_STUB = `const no = () => { throw new Error('Forge is not available on the public site'); };
const api = { asUser: no, asApp: no, requestGraph: no };
export default api;
export const assumeTrustedRoute = no, route = no, getAppContext = no;
export const kvs = { get: no, set: no, delete: no, query: no };
export const WhereConditions = { beginsWith: no };`;
const ROUTES = ['space', 'item', 'bridge', 'chat'];
fs.rmSync(`${dist}/api`, { recursive: true, force: true });
const server = await build({
  entryPoints: ROUTES.map((r) => at(`web/api/${r}.js`)),
  outdir: `${dist}/api`, bundle: true, platform: 'node', format: 'esm', target: 'node20',
  loader: { '.md': 'text' }, logLevel: 'warning', metafile: true,
  plugins: [{ name: 'forge-stub', setup(b) {
    b.onResolve({ filter: /^@forge\// }, (a) => ({ path: a.path, namespace: 'forge-stub' }));
    b.onLoad({ filter: /.*/, namespace: 'forge-stub' }, () => ({ contents: FORGE_STUB, loader: 'js' }));
  } }],
});
fs.writeFileSync(`${dist}/package.json`, `${JSON.stringify({ name: 'faultline-site', private: true, type: 'module' }, null, 2)}\n`);
fs.writeFileSync(`${dist}/vercel.json`, `${JSON.stringify({
  functions: { 'api/*.js': { maxDuration: 30 } },
  headers: [{ source: '/(.*)', headers: [{ key: 'X-Robots-Tag', value: 'noindex' }, { key: 'X-Content-Type-Options', value: 'nosniff' }] }],
}, null, 2)}\n`);

const kb = (n) => Math.round(n / 1024);
const apiKb = Object.entries(server.metafile.outputs).filter(([f]) => f.endsWith('.js')).map(([f, o]) => `${f.split('/').pop()} ${kb(o.bytes)} KB`);
console.log('demo/dist/index.html', kb(html.length), 'KB', `(build ${built.id})`);
console.log('demo/dist/api:', apiKb.join(', '));
if (process.argv.includes('--inputs')) console.log(Object.keys(metafile.inputs).join('\n'));
