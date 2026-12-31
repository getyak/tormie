import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { Store } from '../../server/store.mjs';
import { RunService } from '../../server/runs.mjs';

test('conversation search resolves relative time clues and keeps explicit bounds literal', t => {
  const dir = mkdtempSync(join(tmpdir(), 'conversation-time-clues-'));
  const store = new Store(dir);
  t.after(() => { store.close(); rmSync(dir, { recursive: true, force: true }); });
  const owner = store.createUser('history-time@example.invalid', 'synthetic-password').id;
  const service = new RunService({ store, config: { ai: {} } });
  const topic = service.agents.contexts.topic(owner, 'tormie', { title: 'Synthetic planning' });
  const send = text => store.createMessage(owner, { conversation_id: topic.id, text, sources: [] }, randomUUID());
  const search = args => service.conversationTools.execute(owner, 'tormie_conversations_search', args).matches;
  const now = Date.now();
  const recent = send('Synthetic planning near now.');
  const old = send('Synthetic planning long ago.');
  store.db.prepare('UPDATE messages SET created_at=? WHERE id=?').run(new Date(now - 3600_000).toISOString(), recent.id);
  store.db.prepare('UPDATE messages SET created_at=? WHERE id=?').run(new Date(now - 15 * 86400000).toISOString(), old.id);

  const found = search({ query: '最近7天 planning', timezone: 'UTC' });
  assert.ok(found.some(row => row.message_id === recent.id));
  assert.equal(found.some(row => row.message_id === old.id), false);
  const pure = search({ query: '最近7天', timezone: 'UTC' });
  assert.ok(pure.some(row => row.message_id === recent.id));
  assert.equal(pure.some(row => row.message_id === old.id), false);
  assert.ok(pure.every(row => !row.title_hash));
  const traditional = send('Synthetic 規劃討論');
  assert.ok(search({ query: '规划' }).some(row => row.message_id === traditional.id));

  assert.throws(() => search({ query: 'planning', timezone: 'Mars/Olympus' }), { code: 'invalid_history_arguments' });
  assert.throws(() => search({ query: 'planning', timezone: '' }), { code: 'invalid_history_arguments' });
  const explicit = search({ query: '最近7天 planning', since: new Date(now - 7200_000).toISOString() });
  assert.deepEqual(explicit, []);
});
