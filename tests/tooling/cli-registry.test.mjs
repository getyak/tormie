import assert from 'node:assert/strict';
import test from 'node:test';
import {waitForBeta} from '../../scripts/wait-public-cli-registry.mjs';

const version = '0.4.0-beta.1', integrity = 'synthetic';
const live = {'dist-tags': {beta: version}, versions: {[version]: {dist: {integrity}}}};
function registry(lookup) {
  let clock = 0;
  const calls = [];
  return {version, integrity, calls, log() {}, now: () => clock, pause: async delay => {clock += delay;},
    read: async () => {calls.push(clock); return lookup(clock);}};
}

test('verify-registry waits for the exact artifact and beta tag, even after prolonged propagation', async () => {
  const r = registry(time => time < 15_000 ? null : time < 660_000 ? {...live, 'dist-tags': {beta: 'older'}} : live);
  await waitForBeta(r);
  assert.ok(r.now() >= 660_000 && r.now() < 721_000);
  assert.ok(r.calls.length < 20);
});
test('an integrity mismatch fails immediately, and absence has a bounded deadline', async () => {
  const wrong = registry(() => live);
  await assert.rejects(waitForBeta({...wrong, integrity: 'other'}), /differs/);
  assert.equal(wrong.calls.length, 1);
  const missing = registry(() => null);
  await assert.rejects(waitForBeta({...missing, timeout: 7_000}), /verify-registry/);
  assert.equal(missing.now(), 7_000);
});
