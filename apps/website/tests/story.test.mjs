import test from 'node:test';
import assert from 'node:assert/strict';
import { buildStoryPlan, storyOriginal, storyPrior } from '../src/playground/story-data.mjs';

test('the finished example and its smaller revision retain all exact originals', () => {
  const sources = [storyOriginal, ...storyPrior];
  const before = structuredClone(sources);
  const plan = buildStoryPlan(sources);
  assert.equal(plan.shots.length, 3);
  assert.match(plan.markdown, /No new gear/);
  assert.deepEqual(plan.sources.map(source => [source.id, source.version, source.text]), sources.map(source => [source.id, source.version, source.text]));
  const smaller = buildStoryPlan(sources, true);
  assert.equal(smaller.shots.length, 2);
  assert.match(smaller.markdown, /Two frames. Ten minutes/);
  assert.deepEqual(sources, before);
});

test('the example refuses to produce an outcome with missing or changed source versions', () => {
  assert.throws(() => buildStoryPlan([storyOriginal]), /three exact originals/);
  assert.throws(() => buildStoryPlan([{ ...storyOriginal, version: 2 }, ...storyPrior]), /three exact originals/);
});
