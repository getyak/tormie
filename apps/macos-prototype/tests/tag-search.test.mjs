import test from 'node:test';
import assert from 'node:assert/strict';
import { readTagPage } from '../tag-reader.mjs';

test('tag-scoped archive search supports keywords, concepts, traditional Chinese and time clues', async () => {
  const now = Date.now();
  const record = (id, text, captured_at, tags) => ({
    id, version: 1, kind: 'text', text, tags, captured_at, createdAt: captured_at,
    assets: [], meta: { source: 'web' }, synthetic: true,
  });
  const records = [
    record('recent-trad', '整理記憶卡與年度預算表。', new Date(now - 3600_000).toISOString(), ['#work']),
    record('old-trad', '早期記憶卡與年度預算表。', new Date(now - 15 * 86400000).toISOString(), ['#work']),
    record('unrelated', '周末爬山。', new Date(now).toISOString(), ['#work']),
    record('other-tag', '整理記憶卡備份。', new Date(now).toISOString(), ['#Personal']),
  ];
  const store = { data: { records, cloudSync: {} }, recordsRevision: 1 };
  const account = { status: 'local_archive', session: null, store: null, current: () => true };
  const page = (query, extra = {}) => readTagPage({ account, store, epoch: 1, tag: '#work', query, match: 'keywords', timeZone: 'UTC', ...extra });
  const ids = async (query, extra) => (await page(query, extra)).records.map(item => item.id).sort();

  assert.deepEqual(await ids('最近7天 记忆卡'), ['recent-trad']);
  assert.deepEqual(await ids('budgeting'), ['old-trad', 'recent-trad']);
  assert.deepEqual(await ids('记忆卡'), ['old-trad', 'recent-trad']);
  assert.deepEqual(await ids('记忆卡', { match: '' }), []);
  assert.deepEqual(await ids('预算表', { match: '' }), []);
});

test('tag reader forwards keyword mode and timezone to the remote service only when requested', async () => {
  let requested = null;
  const store = { data: { owner: { id: 'synthetic-user' }, records: [], cloudSync: {} }, recordsRevision: 1 };
  const session = { expiresAt: new Date(Date.now() + 3600_000).toISOString(), user: { id: 'synthetic-user' } };
  const account = {
    status: 'signed_in', session, store, origin: 'https://example.invalid', current: () => true, persist: () => {},
    signedInRequest: async path => {
      requested = path;
      return { tag_scope: '#work', records: [], total: 0, next_cursor: null };
    },
  };
  await readTagPage({ account, store, epoch: 1, tag: '#work', query: '最近7天 预算', match: 'keywords', timeZone: 'UTC' });
  let params = new URL(requested, 'https://example.invalid').searchParams;
  assert.equal(params.get('q'), '最近7天 预算');
  assert.equal(params.get('match'), 'keywords');
  assert.equal(params.get('timezone'), 'UTC');
  await readTagPage({ account, store, epoch: 1, tag: '#work', query: '预算' });
  params = new URL(requested, 'https://example.invalid').searchParams;
  assert.equal(params.get('match'), null);
  assert.equal(params.get('timezone'), null);
});
