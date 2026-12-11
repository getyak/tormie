import test from 'node:test';
import assert from 'node:assert/strict';
import { libraryChangeInput, libraryReadInput, libraryToolDefinitions } from '../../packages/knowledge/library-tools.mjs';

test('Library change inputs document the exact id each operation targets', () => {
  for (const [name, field] of Object.entries(libraryChangeInput.shape)) {
    assert.equal(typeof field.description, 'string', name);
    assert.ok(field.description.length > 0, name);
  }
  const target = libraryChangeInput.shape.target_id.description;
  assert.match(target, /entry id/i);
  assert.match(target, /record id/i);
  assert.match(target, /entity id is rejected/i);
  assert.match(libraryChangeInput.shape.entity_id.description, /relink/);
  assert.match(libraryChangeInput.shape.summary.description, /correct/);
});

test('Library read inputs document which id each target expects', () => {
  for (const name of ['target', 'id']) {
    assert.equal(typeof libraryReadInput.shape[name].description, 'string', name);
    assert.ok(libraryReadInput.shape[name].description.length > 0, name);
  }
});

test('the change tool tells the caller to read the exact target first', () => {
  const definition = libraryToolDefinitions.find(tool => tool.name === 'tormie_library_propose_change');
  assert.match(definition.description, /Read the exact target first/);
});
