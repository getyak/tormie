import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { LocalStore } from '../../local-store.mjs';

// Exercise recovery with a real historical disk shape. These fixtures never ship.
export function localArchive(directory) {
  if (!existsSync(join(directory, 'workspace.json'))) {
    const store = new LocalStore(directory);
    store.data.records = Array.from({length: 3}, (_, index) => ({
      id: randomUUID(), version: 1, versions: [], synthetic: true,
      text: 'Synthetic archived note ' + index, createdAt: new Date(Date.now() - index * 60000).toISOString(),
    }));
    store.save();
  }
  writeFileSync(join(directory, 'account-state.json'), JSON.stringify({mode:'demo',requiresSignIn:true}));
  return directory;
}
