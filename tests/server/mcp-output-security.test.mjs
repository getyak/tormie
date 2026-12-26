import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { savedNote, noteChunk } from '../../packages/mcp/output.mjs';

test('MCP saved-note links require read access and pin only an exact saved identity', () => {
  const record = { id: randomUUID(), version: 7, text: 'Synthetic caption', meta: {
    source: 'ios', transcript: { derived: true, text: 'Separate synthetic speech' }
  }, kind: 'audio' };
  const denied = savedNote({ record }, { readAllowed: false });
  assert.equal(Object.hasOwn(denied, 'open_url'), false);
  assert.deepEqual(denied.verification, { state: 'unavailable', required_scope: 'records:read' });
  assert.equal(savedNote({ record }).open_url, 'tormie://record/' + record.id + '?version=7');
  for (const invalid of [{ id: record.id + '?version=8' }, { version: 0 }, { version: '7' }])
    assert.throws(() => savedNote({ record: { ...record, ...invalid } }), /saved note version/);
  for (const [coordinate, text, other] of [
    ['original_text', record.text, record.meta.transcript.text],
    ['derived_transcript', record.meta.transcript.text, record.text]
  ]) {
    const chunk = noteChunk({ record }, { version: 7, coordinate });
    assert.equal(chunk.ref.coordinate, coordinate);
    assert.equal(chunk.record.text, text);
    assert.equal(JSON.stringify(chunk).includes(other), false);
  }
});
