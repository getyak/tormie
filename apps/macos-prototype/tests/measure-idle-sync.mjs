// Local synthetic CPU/I/O measurement. No real service, account or models.
// Optional argument: another macos-prototype directory for a before/after run.
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';

const source = process.argv[2] ? pathToFileURL(resolve(process.argv[2]) + '/') : new URL('../', import.meta.url);
const { AccountSync } = await import(new URL('account-sync.mjs', source));
const { LocalStore } = await import(new URL('local-store.mjs', source));
const directory = mkdtempSync(join(tmpdir(), 'tormie-idle-sync-'));
let account;
try {
  const store = new LocalStore(directory, { seed: false });
  store.data.records = Array.from({ length: 5_000 }, (_, i) => ({
    id: randomUUID(), text: `Synthetic note ${i}. ` + 'Long note with 中文 and emoji 🙂. '.repeat(20),
    version: 1, createdAt: new Date(1794355200000 - i * 60000).toISOString(),
    synthetic: true, cloud: true, syncState: 'synced',
  }));
  store.data.cloudSync = { ready: true, cursor: '5000', total: 5000 };
  store.data.outbox = [];
  store.save();
  const cacheBytes = statSync(store.path).size;
  let publications = 0, writes = 0;
  const save = store.save.bind(store);
  store.save = () => { writes++; save(); };
  account = new AccountSync({ directory, origin: 'http://127.0.0.1:34567',
    activate: async () => {}, changed: () => { publications++; },
    request: async (_origin, path) => {
      if (!path.startsWith('sync?')) throw new Error('Unexpected synthetic request');
      return { cursor: '5000', changes: [], has_more: false };
    },
  });
  account.store = store;
  account.session = { user: { id: randomUUID(), email: 'synthetic@example.test' }, token: 'synthetic' };
  account.status = 'signed_in'; account.syncStatus = 'synced';
  const samples = [];
  for (let i = 0; i < 30; i++) {
    const start = performance.now();
    await account.synchronize();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  const rounded = value => Math.round(value * 1000) / 1000;
  console.log(JSON.stringify({ records: 5000, cacheBytes, polls: samples.length, cacheWrites: writes,
    publications, p50Ms: rounded(samples[14]), p95Ms: rounded(samples[28]),
    maxMs: rounded(samples[29]), scope: 'Synthetic AccountSync CPU/I/O only; excludes network and rendering' }));
} finally {
  account?.close();
  rmSync(directory, { recursive: true, force: true });
}
