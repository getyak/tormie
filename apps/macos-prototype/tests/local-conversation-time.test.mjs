import test from 'node:test';
import assert from 'node:assert/strict';
import { readLocalConversationTool } from '../local-conversation-reader.mjs';

test('local conversation search resolves relative time clues in the supplied timezone', () => {
  const now = Date.now();
  const store = {
    directory: '/synthetic-local-time',
    data: {
      runs: [],
      threads: [{
        id: 'synthetic-thread', agentId: 'pi', title: '規劃討論',
        createdAt: new Date(now).toISOString(), updatedAt: new Date(now).toISOString(),
        messages: [
          { id: 'recent', role: 'user', status: 'complete', text: 'Synthetic recent 規劃 message.', at: new Date(now - 3600_000).toISOString() },
          { id: 'old', role: 'user', status: 'complete', text: 'Synthetic old 規劃 message.', at: new Date(now - 15 * 86400000).toISOString() },
        ],
      }],
    },
  };
  const search = args => readLocalConversationTool(store, 'tormie_conversations_search', args).matches.map(row => row.message_id);
  assert.deepEqual(search({ query: '最近7天 规划', timezone: 'UTC' }), ['recent']);
  assert.deepEqual(search({ query: '最近7天', timezone: 'UTC' }), ['recent']);
  assert.throws(() => search({ query: '规划', timezone: 'Mars/Olympus' }), error => error.code === 'invalid_history_arguments');
  assert.deepEqual(search({ query: '最近7天 规划', since: new Date(now - 7200_000).toISOString() }), []);
});
