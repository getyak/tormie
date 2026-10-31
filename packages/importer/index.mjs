import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import { createReadStream } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { stableKey } from '../cli/client.mjs';

const exec = promisify(execFile);
const readerPath = fileURLToPath(new URL('./flomo.py', import.meta.url));
async function retry(operation) {
  for (let attempt = 0; ; attempt += 1) {
    try { return await operation(); } catch (error) {
      if (attempt >= 2 || ![0, 408, 425, 429, 500, 502, 503, 504].includes(error.status)) throw error;
      await new Promise(done => setTimeout(done, 250 * (attempt + 1)));
    }
  }
}
export async function inspectFlomo(input, { timezone = 'Asia/Shanghai', stageMedia } = {}) {
  const args = [readerPath, '--input', input, '--timezone', timezone];
  if (stageMedia) args.push('--stage-media', stageMedia);
  try {
    const { stdout } = await exec(process.env.PYTHON ?? 'python3', args, { maxBuffer: 1024 * 1024 });
    return JSON.parse(stdout);
  } catch {
    throw new Error('Flomo validation failed. Check ZIP safety, UTF-8, timestamps, media and the selected timezone.');
  }
}
export async function* flomoRecords(input, { timezone = 'Asia/Shanghai' } = {}) {
  const child = spawn(process.env.PYTHON ?? 'python3', [readerPath, '--input', input, '--timezone', timezone, '--records'], { stdio: ['ignore', 'pipe', 'pipe'] });
  let completed = false;
  // Error output is deliberately discarded here: no private subprocess data is
  // ever copied into a CLI exception or a harness report.
  child.stderr.resume();
  const exited = new Promise((resolveExit) => {
    child.once('error', () => resolveExit(1));
    child.once('exit', code => resolveExit(code));
  });
  try {
    let pending = '';
    for await (const chunk of child.stdout.setEncoding('utf8')) {
      pending += chunk;
      if (pending.length > 16 * 1024 * 1024) throw new Error('Import record exceeds the pipeline limit.');
      let end;
      while ((end = pending.indexOf('\n')) >= 0) {
        const line = pending.slice(0, end); pending = pending.slice(end + 1);
        if (line) {
          let record;
          try { record = JSON.parse(line); } catch { throw new Error('Flomo record pipeline returned invalid data.'); }
          yield record;
        }
      }
    }
    if (pending.trim() || await exited !== 0) throw new Error('Flomo record pipeline failed.');
    completed = true;
  } finally {
    if (!completed) child.kill();
  }
}
export async function importFlomo(client, input, { timezone = 'Asia/Shanghai', dryRun = true, batchSize = 100, privateRoot = resolve('.private/imports'), onProgress = () => {} } = {}) {
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 100) throw new Error('Batch size must be between 1 and 100.');
  const inventory = await inspectFlomo(input, { timezone });
  if (dryRun) return { dryRun: true, inventory };
  const session = await client.session();
  if (!session.user?.id) throw new Error('Sign in to the intended workspace before importing.');
  const stage = join(privateRoot, inventory.archiveSha256, 'assets');
  const staged = await inspectFlomo(input, { timezone, stageMedia: stage });
  if (staged.archiveSha256 !== inventory.archiveSha256) throw new Error('The export changed during validation.');
  const uploaded = new Map();
  // A retry within this invocation reuses its receipt key. A fresh invocation
  // gets fresh receipt keys so source-level deduplication reports actual counts.
  const invocation = randomUUID();
  let imported = 0; let duplicates = 0; let batches = 0; let processed = 0;
  let batch = [];
  async function flush() {
    if (!batch.length) return;
    const batchId = stableKey('flomo', batch.map(r => [r.meta.source_id, r.meta.source_hash]));
    const result = await retry(() => client.request('/records/import', { method: 'POST', body: { records: batch, batch_id: batchId }, key: `${invocation}:${batchId}` }));
    imported += result.imported; duplicates += result.duplicates; batches += 1;
    onProgress({ processed, imported, duplicates, batches, total: inventory.records });
    batch = [];
  }
  for await (const record of flomoRecords(input, { timezone })) {
    const assets = [];
    for (const media of record.attachments) {
      const identity = stableKey('media', [media.sha256, media.originalFilename]);
      if (!uploaded.has(identity)) {
        const result = await retry(() => client.request('/assets', { method: 'POST', binary: createReadStream(join(stage, media.sha256)), headers: { 'Content-Type': media.mimeType, 'X-Filename': encodeURIComponent(media.originalFilename), 'X-Content-SHA256': media.sha256 }, key: identity }));
        if (result.asset?.sha256 !== media.sha256 || result.asset?.size_bytes !== media.size) throw new Error('Uploaded media verification failed.');
        uploaded.set(identity, result.asset);
      }
      assets.push(uploaded.get(identity));
    }
    const kinds = new Set(record.attachments.map(m => m.kind));
    const kind = record.original.text || !kinds.size || kinds.size > 1 ? 'text' : ({ photo: 'image', video: 'video', audio: 'audio', file: 'file' }[record.attachments[0].kind]);
    batch.push({ text: record.original.text, kind, captured_at: record.createdAt, tags: record.tags, assets,
      meta: { schema_version: 1, source: 'flomo', source_id: record.source.sourceId, source_hash: record.source.sourceHash, timezone: record.source.timezone, timezone_inferred: record.source.timezoneInferred, original_timestamp: record.source.originalTimestamp, original_id: record.source.originalId, original_html: record.original.html, original_media: record.attachments, source_index: record.source.sourceIndex, duplicate_ordinal: record.source.duplicateOrdinal, import_archive_sha256: inventory.archiveSha256 },
    });
    processed += 1;
    if (batch.length >= batchSize) await flush();
  }
  await flush();
  if (processed !== inventory.records) throw new Error('Imported record count does not match the validated export.');
  return { dryRun: false, inventory, imported, duplicates, batches, uploadedMedia: uploaded.size, workspaceUserId: session.user.id };
}
