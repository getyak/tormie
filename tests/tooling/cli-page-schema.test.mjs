import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {destination, pageCatalog} from '../../scripts/cli-page-catalog.mjs';

test('CLI Space inputs and grants match the service page tools', async () => {
  const snapshot = JSON.parse(await readFile(destination, 'utf8'));
  assert.deepEqual(snapshot, pageCatalog(), 'Refresh the CLI contracts with node scripts/cli-page-catalog.mjs');
});
