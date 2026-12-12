import { mkdir, writeFile, lstat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, join, dirname } from 'node:path';

function canonicalAsset(asset) {
  if (!asset || typeof asset !== 'object' || Array.isArray(asset) || !/^[a-zA-Z0-9-]{1,100}$/.test(asset.id || '') || !/^[a-f0-9]{64}$/i.test(asset.sha256 || '') || !Number.isSafeInteger(asset.size_bytes) || asset.size_bytes < 0 || typeof asset.filename !== 'string' || typeof asset.mime_type !== 'string') {
    throw new Error('Export requires canonical asset metadata with an identifier, SHA-256 and byte size. Resolve legacy or incomplete asset references before exporting.');
  }
  return asset;
}

async function privateDestination(path) {
  const destination = resolve(path);
  if (!destination.split('/').includes('.private')) throw new Error('Exports must be saved under an ignored .private directory.');
  for (let ancestor = destination; ; ancestor = dirname(ancestor)) {
    const info = await lstat(ancestor).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
    if (info?.isSymbolicLink()) throw new Error('Export paths cannot contain symbolic links.');
    if (dirname(ancestor) === ancestor) break;
  }
  await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
  await mkdir(destination, { mode: 0o700 });
  return destination;
}
export async function exportWorkspace(client, output) {
  const session = await client.session();
  if (!session.user?.id) throw new Error('Sign in before exporting.');
  const destination = await privateDestination(output);
  const assets = new Map();
  let records = 0; let messages = 0; let versions = 0;
  let cursor;
  // Append in bounded pages; no plaintext note is emitted to the console.
  const { open } = await import('node:fs/promises');
  const recordsFile = await open(join(destination, 'records.jsonl'), 'wx', 0o600);
  try {
    do {
      const page = await client.notes({ limit: 100, cursor });
      for (const record of page.records) {
        const detail = await client.note(record.id);
        await recordsFile.write(JSON.stringify(detail) + '\n');
        records += 1; versions += detail.versions?.length ?? 0;
        for (const value of [detail.record, ...(detail.versions ?? [])]) {
          for (const candidate of value.assets ?? []) { const asset = canonicalAsset(candidate); assets.set(asset.id, asset); }
        }
      }
      cursor = page.next_cursor;
    } while (cursor);
  } finally { await recordsFile.close(); }
  const conversations = (await client.conversations()).conversations;
  await writeFile(join(destination, 'conversations.json'), JSON.stringify(conversations), { mode: 0o600, flag: 'wx' });
  const messageFile = await open(join(destination, 'messages.jsonl'), 'wx', 0o600);
  try {
    for (const conversation of conversations) {
      cursor = undefined;
      do {
        const page = await client.messages({ conversation_id: conversation.id, limit: 100, cursor });
        for (const message of page.messages) { await messageFile.write(JSON.stringify(message) + '\n'); messages += 1; }
        cursor = page.next_cursor;
      } while (cursor);
    }
  } finally { await messageFile.close(); }
  // Upload-first recovery can leave a real original asset without a record when
  // optional transcription fails. It still belongs in a complete private export.
  const unattached = [];
  cursor = null;
  do {
    const page = await client.request(`/assets?${new URLSearchParams({ unattached: 'true', limit: '100', ...(cursor ? { cursor } : {}) })}`);
    if (!Array.isArray(page.assets)) throw new Error('Unattached original asset inventory is unavailable.');
    for (const candidate of page.assets) { const asset = canonicalAsset(candidate); unattached.push(asset); assets.set(asset.id, asset); }
    cursor = page.next_cursor;
  } while (cursor);
  await writeFile(join(destination, 'unattached-assets.json'), JSON.stringify(unattached), { mode: 0o600, flag: 'wx' });
  await mkdir(join(destination, 'assets'), { mode: 0o700 });
  for (const asset of assets.values()) {
    if (!/^[a-zA-Z0-9-]{1,100}$/.test(asset.id)) throw new Error('Invalid exported asset identifier.');
    const response = await client.fetch(`${client.origin}/api/v1/assets/${encodeURIComponent(asset.id)}`, { headers: { Authorization: `Bearer ${client.token}` }, redirect: 'error', signal: AbortSignal.timeout(client.timeoutMs) });
    if (!response.ok || !response.body) throw new Error('An asset could not be exported.');
    const file = await open(join(destination, 'assets', asset.id), 'wx', 0o600);
    const hash = createHash('sha256'); let bytes = 0;
    try { for await (const chunk of response.body) { await file.write(chunk); hash.update(chunk); bytes += chunk.length; } } finally { await file.close(); }
    if (hash.digest('hex') !== asset.sha256 || bytes !== asset.size_bytes) throw new Error('Exported media verification failed.');
  }
  const manifest = { format: 'tormie-workspace-export-v1', created_at: new Date().toISOString(), realm: client.origin, user_id: session.user.id, records, versions, conversations: conversations.length, messages, assets: assets.size, unattached_assets: unattached.length };
  await writeFile(join(destination, 'manifest.json'), JSON.stringify(manifest, null, 2), { mode: 0o600, flag: 'wx' });
  return { exported: true, ...manifest, output: destination };
}
