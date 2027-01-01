import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('scenario-derived retrieval benchmark covers realistic personal workflows with clean negatives', () => {
  const output = execFileSync(process.execPath, [fileURLToPath(new URL('../../scripts/agent-eval/retrieval-scenarios.mjs', import.meta.url))],
    { env: { ...process.env, TORMIE_EMBEDDING_URL: '', TORMIE_EMBEDDING_MODEL: '' }, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 });
  const result = JSON.parse(output);
  assert.equal(result.synthetic, true);
  assert.equal(result.scenarioDerived, true);
  assert.equal(result.provenance.kind, 'scenario-derived-synthetic');
  assert.ok(result.provenance.records >= 80);
  assert.ok(result.provenance.scenarios.includes('work'));
  assert.ok(result.provenance.scenarios.includes('travel'));
  assert.ok(result.provenance.scenarios.includes('conversations'));
  const notes = result.scorecard.notes;
  assert.equal(notes.auto.extra, 0);
  assert.equal(notes.auto.negative_clean_rate, 1);
  assert.ok(notes.auto.recall >= 0.8);
  assert.equal(notes.hybrid.extra, 0);
  assert.equal(notes.hybrid.negative_clean_rate, 1);
  assert.ok(notes.hybrid.recall >= 0.8);
  assert.equal(notes.literal.extra, 0);
  assert.equal(notes.semantic_auto, undefined);
  assert.equal(result.scorecard.list.keywords.recall, 1);
  assert.equal(result.scorecard.list.keywords.extra, 0);
  assert.equal(result.scorecard.people.recall, 1);
  assert.equal(result.scorecard.people.extra, 0);
  assert.equal(result.scorecard.memory.recall, 1);
  assert.equal(result.scorecard.memory.extra, 0);
  assert.equal(result.scorecard.localConversations.recall, 1);
  assert.equal(result.scorecard.localConversations.extra, 0);
  assert.equal(result.scorecard.pages.recall, 1);
  assert.equal(result.scorecard.pages.extra, 0);
  assert.equal(result.scorecard.collections.recall, 1);
  assert.equal(result.scorecard.collections.extra, 0);
});