// Bundles the Custom UI space page (bridge + engine) into static/space-page/app.js.
import { build } from 'esbuild';
await build({
  entryPoints: ['src/space-page/main.js'], bundle: true, format: 'iife', platform: 'browser',
  target: 'es2020', minify: true, outfile: 'static/space-page/app.js', logLevel: 'warning',
});
console.log('static/space-page/app.js built');
