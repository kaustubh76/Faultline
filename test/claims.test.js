import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// Jira-only decision (9 Dec): Faultline's evidence is shared comment threads and @mentions.
// Nothing a user, judge or agent reads may claim PR reviews, meetings or co-edited pages, or
// that the Broker can be assigned work.
const FILES = [
  'README.md', 'manifest.yml', 'assets/agent-prompt.md', 'skills/faultline/SKILL.md',
  'src/frontend/issue-panel.jsx', 'static/space-page/index.html', 'demo/template.html',
  'demo/sections.js', 'seed/seed.mjs', 'src/engine/faultline.js', 'src/bridge.js',
];
const CLAIMS = /PR reviews?|pull requests?|\bmeetings?\b|calendar|co-?edit|assign(ed)? the Broker|Broker can be assigned/i;

for (const f of FILES) {
  test(`no PR, meeting or co-editing claims in ${f}`, () => {
    const lines = fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').split('\n');
    const hits = lines.map((l, i) => [i + 1, l]).filter(([, l]) => CLAIMS.test(l));
    assert.deepEqual(hits, [], `${f}: ${hits.map(([n, l]) => `${n}: ${l.trim()}`).join(' | ')}`);
  });
}
