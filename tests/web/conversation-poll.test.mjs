import test from 'node:test';
import assert from 'node:assert/strict';
import { conversationPollAge } from '../../apps/web/account-conversation.mjs';
import { idlePollAge } from '../../apps/web/desktop-feed.mjs';

test('an unattended conversation backs its peer reads off, but a pending reply stays prompt', () => {
  // Without a reply in flight the conversation follows the shared idle ladder.
  for (const idle of [0, 1_000, 59_999, 60_000, 120_000, 299_999, 300_000, 600_000]) {
    assert.equal(conversationPollAge(idle, false), idlePollAge(idle));
  }
  assert.equal(conversationPollAge(0, false), 1_200);
  assert.equal(conversationPollAge(60_000, false), 10_000);
  assert.equal(conversationPollAge(300_000, false), 30_000);
  // A reply this window is waiting for must never wait on the idle ladder.
  for (const idle of [0, 60_000, 300_000, 3_600_000]) assert.equal(conversationPollAge(idle, true), 1_200);
  // An illegal clock must never silently slow a reader down.
  for (const idle of [Number.NaN, -1, Number.POSITIVE_INFINITY]) {
    assert.equal(conversationPollAge(idle, false), 1_200);
    assert.equal(conversationPollAge(idle, true), 1_200);
  }
  // The prompt age stays under the 1.5s the monitor used to require, so a
  // present reader is never skipped by timer drift.
  assert.ok(conversationPollAge(0, false) < 1_500);
});
