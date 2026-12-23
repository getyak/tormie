import test from 'node:test';
import assert from 'node:assert/strict';
import { createLiveCaptionBridge } from '../../apps/web/capture-media.mjs';

test('a buffered caption socket drains queued frames in order before the finish marker', async t => {
  const frames = Array.from({ length: 12 }, (_, index) => new Uint8Array([index]).buffer);
  const calls = [];
  let buffered = 64000, released = false, discarded = false, ready;
  const readyEvent = new Promise(resolve => { ready = resolve; });
  const bridge = createLiveCaptionBridge({
    async connect({ onEvent }) {
      const channel = {
        drainsFinal: true,
        bufferedAmount: () => buffered,
        sendPCM(bytes) { calls.push(new Uint8Array(bytes)[0]); },
        finish() { calls.push('finish'); onEvent({ type: 'caption', text: '全部', final: true, provider: 'doubao' }); },
        cancel() {},
      };
      queueMicrotask(() => { onEvent({ type: 'ready' }); ready(); });
      return channel;
    },
  });
  const feed = {
    complete: true,
    attach() {},
    detach() { return frames; },
    release() { released = true; },
    discard() { discarded = true; },
  };
  const connection = await bridge.start({ feed, identity: { userId: 'owner' }, onReady() {} });
  await readyEvent;
  const finalized = connection.finish();
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.deepEqual(calls, [], 'A full socket buffer must delay queued frames and the finish marker');
  buffered = 0;
  assert.equal(await finalized, '全部');
  assert.deepEqual(calls, [...frames.map((_, index) => index), 'finish']);
  assert.equal(released, false);
  assert.equal(discarded, false);
  t.diagnostic('queued frames stay ahead of finish');
});
