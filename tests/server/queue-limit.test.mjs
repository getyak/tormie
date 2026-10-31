import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Store } from '../../server/store.mjs';
import { RunService } from '../../server/runs.mjs';

test('backpressure bounds AI work while every original message still commits', async t => {
  const path = mkdtempSync(join(tmpdir(), 'tormie-queue-')); const store = new Store(path);
  const user = store.createUser('synthetic@example.invalid', 'synthetic-queue');
  const service = new RunService({ store, config: { ai: { enabled: true, key: 'synthetic', base_url: 'https://provider.invalid', model: 'synthetic', max_pending_per_user: 2 } }, fetchImpl: () => { throw new Error('No dispatch expected'); } });
  t.after(async () => { await service.close(); store.close(); rmSync(path, { recursive: true, force: true }); });
  const results = [];
  for (let i = 0; i < 5; i++) results.push(store.receipt(user.id, 'test:queue', String(i), { i }, () => {
    const message = store.insertMessage(user.id, { text: 'Synthetic original ' + i });
    return { message, run: service.insert(user.id, { kind: 'conversation', message_id: message.id, conversation_id: message.conversation_id }) };
  }));
  assert.equal(store.listMessages(user.id).messages.length, 5);
  assert.equal(results.filter(result => result.run.status === 'pending').length, 2);
  assert.ok(results.slice(2).every(result => result.run.status === 'failed' && result.run.error.code === 'ai_queue_full'));
});
