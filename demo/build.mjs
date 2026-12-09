// Inlines the real engine and scenario into the demo page, so the demo runs the same code as the app.
import fs from 'node:fs';
const strip = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8')
  .replace(/^import .*$/gm, '')
  .replace(/^export (const|function|async function|let)/gm, '$1');
const html = fs.readFileSync(new URL('./template.html', import.meta.url), 'utf8')
  .replace('/*ENGINE*/', () => strip('../src/engine/faultline.js'))
  .replace('/*SCENARIO*/', () => strip('../src/engine/scenario.js'));
fs.mkdirSync(new URL('./dist/', import.meta.url), { recursive: true });
fs.writeFileSync(new URL('./dist/index.html', import.meta.url), html);
console.log('demo/dist/index.html', html.length, 'bytes');
