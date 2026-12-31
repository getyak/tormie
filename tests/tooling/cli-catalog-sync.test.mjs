import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cardToolDefinitions } from '../../packages/knowledge/card-schema.mjs';
import { commands } from '../fixtures/cli-before-rust/catalog.mjs';

const catalog = JSON.parse(readFileSync(new URL('../../packages/cli-rs/src/knowledge/catalog.json', import.meta.url), 'utf8'));

test('CLI knowledge catalog stays in sync with current retrieval tool schemas', () => {
  const expected = new Map(commands.map(command => [command.command, command]));
  for (const command of catalog.commands) {
    const want = expected.get(command.command);
    if (!want) continue;
    assert.deepEqual(command.input_schema, want.input_schema, command.command);
    assert.equal(command.description, want.description, command.command);
  }
  assert.deepEqual(catalog.filter, cardToolDefinitions.find(tool => tool.name === 'tormie_notes_search').inputSchema.properties.filters);
  const search = catalog.commands.find(command => command.command === 'search');
  assert.ok(search.input_schema.properties.expansions);
  assert.ok(search.input_schema.properties.filters.properties.relative);
  const related = catalog.commands.find(command => command.command === 'related');
  assert.ok(related.input_schema.properties.expansions);
  for (const name of ['library search', 'library recall']) {
    assert.ok(catalog.commands.find(command => command.command === name).input_schema.properties.timezone, name);
  }
});
