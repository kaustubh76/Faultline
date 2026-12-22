import test from 'node:test';
import assert from 'node:assert/strict';
import { commentText } from '../web/adf.js';

const text = (t) => ({ type: 'text', text: t });
const card = (url) => ({ type: 'inlineCard', attrs: { url } });
const doc = (...content) => ({ type: 'doc', version: 1, content: [{ type: 'paragraph', content }] });

test('smart links to work items read as their keys, as Rovo writes them in Automation comments', () => {
  const body = doc(
    text('Kaushtubh Agrawal should talk to Mitch Davis about '), card('https://one-atlas-dzhu.atlassian.net/browse/MOBL-43'),
    text(' (Mobile User Login), as '), card('https://one-atlas-dzhu.atlassian.net/browse/MOBL-43?atlOrigin=abc'),
    text(' blocks '), card('https://one-atlas-dzhu.atlassian.net/jira/software/projects/MOBL/boards/1?selectedIssue=MOBL-47'), text('.'),
  );
  assert.equal(commentText(body), 'Kaushtubh Agrawal should talk to Mitch Davis about MOBL-43 (Mobile User Login), as MOBL-43 blocks MOBL-47.');
});

test('other smart links keep their URL, block cards end their line, status lozenges keep their text', () => {
  const body = {
    type: 'doc', version: 1, content: [
      { type: 'paragraph', content: [text('See '), card('https://example.com/spec'), text(' — '), { type: 'status', attrs: { text: 'IN PROGRESS' } }] },
      { type: 'blockCard', attrs: { url: 'https://one-atlas-dzhu.atlassian.net/browse/MC-42' } },
      { type: 'paragraph', content: [text('Next')] },
      { type: 'inlineCard', attrs: {} },
    ],
  };
  assert.equal(commentText(body), 'See https://example.com/spec — IN PROGRESS\nMC-42\nNext');
});
