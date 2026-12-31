import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('holdout-style retrieval benchmark keeps automatic recall and clean negatives', () => {
  const output = execFileSync(process.execPath, [fileURLToPath(new URL('../../scripts/agent-eval/retrieval-holdout.mjs', import.meta.url))], { encoding: 'utf8' });
  const result = JSON.parse(output);
  const score = result.scorecard;
  assert.equal(score.notes.auto.recall, 1);
  assert.equal(score.notes.auto.precision, 1);
  assert.equal(score.notes.auto.extra, 0);
  assert.equal(score.notes.auto.negative_clean_rate, 1);
  assert.equal(score.notes.hybrid.recall, 1);
  assert.equal(score.list.keywords.recall, 1);
  assert.equal(score.list.keywords.extra, 0);
  assert.equal(score.people.recall, 1);
  assert.equal(score.memory.recall, 1);
  assert.equal(score.localConversations.recall, 1);
  assert.equal(score.libraryRecall.recall, 1);
  assert.equal(score.libraryRecall.extra, 0);
  assert.equal(score.libraryRecall.negative_clean_rate, 1);
  assert.equal(score.macOffline.recall, 1);
  assert.equal(score.macOffline.extra, 0);
  assert.equal(score.macOffline.negative_clean_rate, 1);
  assert.equal(score.timeRange.recall, 1);
  assert.equal(score.ambiguousAliasResolved, null);
});
