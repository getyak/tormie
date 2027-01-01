import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cardToolDefinitions } from '../../packages/knowledge/card-schema.mjs';
import { commands } from '../fixtures/cli-before-rust/catalog.mjs';

const catalog = JSON.parse(readFileSync(new URL('../../packages/cli-rs/src/knowledge/catalog.json', import.meta.url), 'utf8'));

test('CLI knowledge catalog stays in sync with current retrieval tool schemas', () => {
  // The Rust CLI adds client-side validation and pagination to the service contracts.
  // Copy each schema separately because the service reuses the same refs schema.
  const expected = new Map(commands.map(command => [command.command, structuredClone(command)]));
  expected.get('related').input_schema.properties.seeds.minItems = 1;
  expected.get('terms').input_schema.properties.refs.minItems = 1;
  const context = expected.get('context get');
  context.description = 'Search one bounded page (or up to --pages bounded pages) and build a transient exact-source context pack. Optional curated Memory stays separate; no model call.';
  context.input_schema.properties.pages = {
    type: 'integer', minimum: 1, maximum: 5, default: 1,
    description: 'Follow up to this many bounded search pages before building the pack. Default 1; maximum 5.',
  };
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
