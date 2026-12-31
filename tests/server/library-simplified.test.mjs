import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../../server/store.mjs';
import { Library } from '../../server/library.mjs';
import { librarySearchInput, libraryRecallInput } from '../../packages/knowledge/library-tools.mjs';
import { AccountPrivacy } from '../../server/privacy.mjs';
import { configuration } from '../../server/config.mjs';

function fixture(t, organize) {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-library-simplified-'));
  const config = configuration({
    TORMIE_DATA_DIR: directory, TORMIE_AI_PROVIDER: 'deepseek',
    DEEPSEEK_API_KEY: 'synthetic-key', DEEPSEEK_BASE_URL: 'https://model.example.invalid',
  });
  const store = new Store(directory);
  const privacy = new AccountPrivacy({ store, config });
  const library = new Library(store, { organize, privacy });
  store.library = library;
  const user = store.createUser('library-simplified@example.invalid', 'synthetic-password').id;
  const disclosure_version = library.privacy.disclosure().version;
  library.privacy.update(user, { ai_processing: true, voice_transcription: false, disclosure_version });
  library.setSettings(user, { enabled: true, disclosure_version });
  t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });
  return { library, user };
}

test('Library search and recall fold traditional and simplified Chinese without changing stored keys', async t => {
  const organize = async ({ text }) => {
    const name = text.includes('預算') ? '年度預算表' : '年度预算表';
    return {
      entries: [{
        type: 'book.reading', primary: { type: 'book', name },
        evidence_kind: 'direct_experience', summary: text, quote: text, fields: { title: name },
      }],
      collections: [],
    };
  };
  const { library, user } = fixture(t, organize);
  const traditionalText = '年度預算表與記憶卡備份。';
  const simplifiedText = '年度预算表与记忆卡备份。';
  library.capture(user, { text: traditionalText }, 'trad');
  assert.equal(await library.processNext(), true);
  library.capture(user, { text: simplifiedText }, 'simp');
  assert.equal(await library.processNext(), true);

  const summaries = query => library.search(user, { query }).entries.map(entry => entry.summary).sort();
  assert.deepEqual(summaries('预算'), [traditionalText, simplifiedText].sort());
  assert.deepEqual(summaries('記憶卡'), [traditionalText, simplifiedText].sort());

  const rawTraditional = '整理記憶卡備份。';
  const rawSimplified = '整理记忆卡备份。';
  library.capture(user, { text: rawTraditional }, 'raw-trad');
  library.capture(user, { text: rawSimplified }, 'raw-simp');
  const recalled = library.recall(user, { question: '记忆卡' });
  const originals = recalled.evidence.filter(item => item.evidence_kind === 'original_note');
  assert.deepEqual(originals.map(item => item.source.quote).sort(), [rawTraditional, rawSimplified].sort());
  assert.equal(library.validateEvidence(user, originals), true);

  library.collections.settings(user, { mode: 'read' });
  const blank = { alias: '', tags: [], relationship: '', company: '', email: '', phone: '', notes: '' };
  library.contacts.decide(user, 'save', { profile: { ...blank, name: '陳明', alias: '陳總', notes: '喜歡攝影。' } }, randomUUID());
  assert.deepEqual(library.contacts.search(user, { query: '陈明' }).items.map(item => item.profile.name), ['陳明']);
  assert.deepEqual(library.contacts.search(user, { query: '陈总' }).items.map(item => item.profile.name), ['陳明']);

  library.collections.write(user, 'put', {
    category: 'film', title: '年度預算表', summary: '規劃年度預算表', fields_json: JSON.stringify({ status: 'Want to watch' }),
  }, 'owner');
  const browse = query => library.collections.browse(user, { query, category: 'film' }, library.collections.types(user), 'owner').items.map(item => item.title);
  assert.deepEqual(browse('预算'), ['年度預算表']);
  assert.deepEqual(browse('年度预算表'), ['年度預算表']);
  const byTitle = library.collections.browse(user, { title: '年度预算表', category: 'film' }, library.collections.types(user), 'owner').items;
  assert.equal(byTitle.length, 1);
  assert.equal(byTitle[0].title, '年度預算表');
});

test('Library search resolves relative time clues in the supplied timezone', async t => {
  const organize = async ({ text }) => {
    const name = text.slice(0, 4);
    return {
      entries: [{
        type: 'book.reading', primary: { type: 'book', name },
        evidence_kind: 'direct_experience', summary: text, quote: text, fields: { title: name },
      }],
      collections: [],
    };
  };
  const { library, user } = fixture(t, organize);
  const now = Date.now();
  library.capture(user, { text: '近期規劃項目。', captured_at: new Date(now - 3600_000).toISOString() }, 'recent');
  assert.equal(await library.processNext(), true);
  library.capture(user, { text: '早期規劃項目。', captured_at: new Date(now - 15 * 86400000).toISOString() }, 'old');
  assert.equal(await library.processNext(), true);

  const recent = library.search(user, { query: '最近7天 规划', timezone: 'UTC' });
  assert.equal(recent.entries.length, 1);
  assert.match(recent.entries[0].summary, /近期/);
  const traditional = library.search(user, { query: '最近7天 規劃', timezone: 'UTC' });
  assert.equal(traditional.entries.length, 1);
  assert.match(traditional.entries[0].summary, /近期/);
  const pure = library.search(user, { query: '最近7天', timezone: 'UTC' });
  assert.equal(pure.entries.length, 1);
  const explicit = library.search(user, {
    query: '最近7天 规划', occurred_from: new Date(now - 30 * 86400000).toISOString(), occurred_until: new Date(now).toISOString(),
  });
  assert.deepEqual(explicit.entries, []);
  assert.throws(() => library.search(user, { query: '最近7天', timezone: 'Mars/Olympus' }), { status: 400, code: 'invalid_library_time' });
});

test('Library recall resolves relative time clues from the question', async t => {
  const organize = async () => ({ entries: [], collections: [] });
  const { library, user } = fixture(t, organize);
  const now = Date.now();
  library.capture(user, { text: '整理記憶卡備份。', captured_at: new Date(now - 3600_000).toISOString() }, 'recent');
  library.capture(user, { text: '早期記憶卡備份。', captured_at: new Date(now - 15 * 86400000).toISOString() }, 'old');

  const recent = library.recall(user, { question: '最近7天 记忆卡', timezone: 'UTC' });
  const originals = recent.evidence.filter(item => item.evidence_kind === 'original_note');
  assert.deepEqual(originals.map(item => item.source.quote).sort(), ['整理記憶卡備份。']);
  assert.equal(library.validateEvidence(user, originals), true);
  assert.ok(recent.coverage.occurred_from && recent.coverage.occurred_until);
  const explicit = library.recall(user, {
    question: '最近7天 记忆卡', occurred_from: new Date(now - 30 * 86400000).toISOString(), occurred_until: new Date(now).toISOString(),
  });
  assert.deepEqual(explicit.evidence, []);
  assert.throws(() => library.recall(user, { question: '最近7天', timezone: 'Mars/Olympus' }), { status: 400, code: 'invalid_library_time' });
});

test('Library search and recall tool schemas accept a bounded timezone', () => {
  assert.equal(librarySearchInput.parse({ query: '最近7天 预算', timezone: 'Asia/Shanghai' }).timezone, 'Asia/Shanghai');
  assert.equal(libraryRecallInput.parse({ question: '上周 预算', timezone: 'UTC' }).timezone, 'UTC');
  assert.throws(() => librarySearchInput.parse({ query: '预算', timezone: '' }));
  assert.throws(() => libraryRecallInput.parse({ question: '预算', timezone: 'x'.repeat(101) }));
});
