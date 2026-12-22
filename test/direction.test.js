import test from 'node:test';
import assert from 'node:assert/strict';
import { whoToTalkTo } from '../src/engine/faultline.js';
import { demoSnapshot, DEMO_NOW } from '../src/engine/scenario.js';
import { consultAnswer } from '../src/actions/answers.js';

const opts = { now: DEMO_NOW };

// Live on 22 Dec, a Jira Automation run of the Broker said "MOBL-40, which MOBL-43 blocks": the
// rows said only relation "blocks", never which side blocks which.
test('who-to-talk-to says which side blocks which, from either side', () => {
  const fromBlocked = whoToTalkTo(demoSnapshot(), ['PAY-142'], opts).find((o) => o.workItem === 'IDN-77');
  const fromBlocker = whoToTalkTo(demoSnapshot(), ['IDN-77'], opts).find((o) => o.workItem === 'PAY-142');
  assert.equal(fromBlocked.dependency, 'IDN-77 blocks PAY-142');
  assert.equal(fromBlocker.dependency, 'IDN-77 blocks PAY-142');
});

test('the who-to-talk-to answer carries the direction for every row', () => {
  const answer = consultAnswer(demoSnapshot(), 'PAY-142', opts);
  assert.ok(answer.consult.length > 0);
  for (const row of answer.consult) {
    assert.match(row.dependency, /^[A-Z]+-\d+ (blocks|relates to) [A-Z]+-\d+$/);
    assert.ok(row.dependency.includes('PAY-142') && row.dependency.includes(row.workItem), row.dependency);
  }
});
