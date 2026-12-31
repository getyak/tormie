import test from 'node:test';
import assert from 'node:assert/strict';
import { createMacNoteReader } from '../../apps/macos-prototype/web/host-adapters.mjs';

test('Mac note reader sends the device timezone only with keyword queries', async () => {
  const calls = [];
  const reader = createMacNoteReader({
    getIdentity: () => ({ origin: 'https://example.invalid', userId: 'synthetic', generation: 1, workspaceKey: 'synthetic-key' }),
    request: async path => { calls.push(path); return { records: [], sort_scope: new URL(path, 'https://example.invalid').searchParams.get('sort') || 'newest' }; },
  });
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  await reader({ query: '最近7天 海边', sort: 'newest' });
  const filtered = new URL(calls[0], 'https://example.invalid');
  assert.equal(filtered.pathname, '/records');
  assert.equal(filtered.searchParams.get('q'), '最近7天 海边');
  assert.equal(filtered.searchParams.get('match'), 'keywords');
  assert.equal(filtered.searchParams.get('timezone'), zone);
  assert.equal(filtered.searchParams.get('search_order'), 'exact_first');
  await reader({ query: '', sort: 'oldest' });
  const unfiltered = new URL(calls[1], 'https://example.invalid');
  assert.equal(unfiltered.searchParams.get('match'), null);
  assert.equal(unfiltered.searchParams.get('timezone'), null);
  assert.equal(unfiltered.searchParams.get('sort'), 'oldest');
});
