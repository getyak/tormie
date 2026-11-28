import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../../server/store.mjs';
import { CardTools } from '../../server/card-tools.mjs';
import { CardToolRoutes } from '../../server/card-tool-routes.mjs';
import { readCitationSource } from '../../apps/web/card-citation-read.mjs';

test('browser previews use the actual service scope contract while pinning layer/hash in read arguments', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-citation-contract-'));
  const store = new Store(directory); t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });
  const user = store.createUser('citation-contract@synthetic.invalid', 'synthetic-password').id;
  const note = store.createRecord(user, { text: 'Synthetic original caption.', meta: { transcript: { derived: true, text: 'Synthetic derived words.' } } }, 'citation-record');
  const tools = new CardTools(store), scope = { kind: 'selected', refs: [{ record_id: note.id, version: note.version }] };
  const requests = [];
  const request = async (path, { body }) => {
    assert.equal(path, '/card-tools/call'); requests.push(body);
    const checked = CardToolRoutes.prototype.scope.call({ store }, user, body.scope);
    return { result: await tools.execute(user, body.name, body.arguments, { scope: checked }) };
  };
  for (const coordinate of ['original_text', 'derived_transcript']) {
    const source = tools.execute(user, 'tormie_notes_read', { record_id: note.id, version: 1, coordinate }, { scope }).ref;
    const result = await readCitationSource(request, source);
    assert.equal(result.ref.coordinate, coordinate);
    assert.equal(result.ref.source_hash, source.source_hash);
    assert.equal(result.text, coordinate === 'original_text' ? 'Synthetic original caption.' : 'Synthetic derived words.');
    assert.deepEqual(requests.at(-1).scope, scope);
    assert.equal(requests.at(-1).arguments.coordinate, coordinate);
    assert.equal(requests.at(-1).arguments.source_hash, source.source_hash);
    await assert.rejects(readCitationSource(request, { ...source, source_hash: 'incorrect' }), error => error.code === 'source_hash_mismatch');
  }
  const quote = '重复段落🧪', lead = quote + '\n' + '旧的日期间隔🧪\n'.repeat(300);
  const repeated = store.createRecord(user, { text: lead + quote + '\n尾部', captured_at:'2026-09-02T00:00:00Z' }, 'repeated-source');
  const [start, end] = [[...lead].length, [...lead + quote].length];
  const exact = tools.execute(user, 'tormie_notes_read', { record_id: repeated.id, version: 1, offset: start, length: end-start }, { scope: { kind:'library' } });
  const source = { ...exact.ref, quote, range_codepoints: [start, end] };
  const result = await readCitationSource(request, source);
  assert.equal(requests.at(-1).arguments.offset, start);
  assert.deepEqual(requests.at(-1).scope, { kind:'selected', refs:[{record_id:repeated.id,version:1}] });
  assert.equal(result.text, quote + '\n尾部');
  assert.equal(result.captured_at, repeated.captured_at);
  await assert.rejects(readCitationSource(request, { ...source, range_codepoints: [start-1, end-1] }), /passage could not be verified/);
});
