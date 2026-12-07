import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { link, mkdtemp, realpath, rmdir, stat, unlink } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { CliError } from './catalog.mjs';
import { ApiError } from '../../../packages/cli/client.mjs';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const checksum = /^[a-f0-9]{64}$/;
const hasSize = size => Number.isSafeInteger(size) && size >= 0;
const hasIntegrity = asset => checksum.test(asset.sha256 ?? '') && hasSize(asset.size_bytes);
const integrityError = () => new CliError('attachment_integrity_failed', 'The attachment bytes differ from the saved size or checksum.', 'Retry the exact original after verifying the service.', 502);

async function assetResponse(client, id, method) {
  let response;
  try {
    response = await client.fetch(`${client.origin}/api/v1/assets/${id}`, {
      method,
      headers: { Authorization: `Bearer ${client.token}`, 'X-Tormie-User-ID': client.expectedUserId },
      redirect: 'error',
      signal: AbortSignal.timeout(client.timeoutMs),
    });
  } catch {
    throw new ApiError(0, 'connection_failed');
  }
  if (response.status !== 200) {
    await response.body?.cancel().catch(() => {});
    throw new ApiError(response.status, 'attachment_unavailable');
  }
  return response;
}

async function assetMetadata(client, original) {
  const id = typeof original === 'string' ? original : original?.id;
  if (!uuid.test(id ?? '')) throw new ApiError(502, 'invalid_attachment_reference');
  const asset = {
    id,
    filename: original?.filename ?? null,
    mime_type: original?.mime_type ?? null,
    sha256: typeof original?.sha256 === 'string' ? original.sha256.toLowerCase() : null,
    size_bytes: original?.size_bytes ?? null,
  };
  if (hasIntegrity(asset)) return asset;
  // Old snapshots can contain only asset IDs. The authenticated original
  // stream exposes its stored digest and size without loading the file.
  const { headers } = await assetResponse(client, id, 'HEAD');
  const servedHash = headers.get('etag')?.match(/^"([a-f0-9]{64})"$/)?.[1];
  const length = headers.get('content-length');
  const servedSize = length !== null && /^\d+$/.test(length) ? Number(length) : null;
  if (checksum.test(asset.sha256 ?? '') && servedHash && asset.sha256 !== servedHash
      || hasSize(asset.size_bytes) && hasSize(servedSize) && asset.size_bytes !== servedSize) throw integrityError();
  if (!checksum.test(asset.sha256 ?? '')) asset.sha256 = servedHash ?? null;
  if (!hasSize(asset.size_bytes)) asset.size_bytes = servedSize;
  const encodedName = headers.get('content-disposition')?.match(/; filename\*=UTF-8''([^;]+)$/i)?.[1];
  if (asset.filename === null && encodedName) asset.filename = decodeURIComponent(encodedName);
  asset.mime_type ??= headers.get('content-type');
  if (!hasIntegrity(asset)) throw new ApiError(502, 'attachment_metadata_unavailable');
  return asset;
}

async function download(client, asset, path) {
  const requested = resolve(path);
  const parent = await realpath(dirname(requested));
  const directory = await stat(parent);
  const output = join(parent, basename(requested));
  const staging = await mkdtemp(join(parent, '.tormie-attachment-'));
  const temporary = join(staging, 'original');
  try {
    const response = await assetResponse(client, asset.id, 'GET');
    if (!response.body) throw integrityError();
    const hash = createHash('sha256');
    let bytes = 0;
    const verify = new Transform({
      transform(chunk, _encoding, callback) {
        bytes += chunk.length;
        if (bytes > asset.size_bytes) return callback(integrityError());
        hash.update(chunk);
        callback(null, chunk);
      },
    });
    await pipeline(response.body, verify, createWriteStream(temporary, { flags: 'wx', mode: 0o600 }));
    if (bytes !== asset.size_bytes || hash.digest('hex') !== asset.sha256) throw integrityError();
    const currentParent = await stat(parent);
    if (directory.ino !== currentParent.ino || directory.dev !== currentParent.dev
        || await realpath(dirname(requested)) !== parent) {
      throw new CliError('attachment_output_changed', 'The output directory changed during download.', 'Choose a stable local directory and retry.', 409);
    }
    try {
      await link(temporary, output);
    } catch (error) {
      if (error.code === 'EEXIST') throw new CliError('attachment_output_exists', 'The output file already exists.', 'Choose a new output path.', 409);
      throw error;
    }
    return { ...asset, output };
  } finally {
    await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; });
    await rmdir(staging).catch(error => { if (error.code !== 'ENOENT') throw error; });
  }
}

export async function readAttachments(client, { record_id, version, asset_id, output }) {
  const { record, versions } = await client.note(record_id);
  const revision = record.version === version ? record : versions.find(value => value.version === version);
  if (!revision) throw new ApiError(404, 'record_version_not_found');
  if (!Array.isArray(revision.assets)) throw new ApiError(502, 'attachment_metadata_unavailable');
  if (asset_id !== undefined) {
    const original = revision.assets.find(value => (typeof value === 'string' ? value : value?.id) === asset_id);
    if (!original) throw new ApiError(404, 'attachment_not_in_revision');
    return { record_id, version, ...await download(client, await assetMetadata(client, original), output) };
  }
  const attachments = [];
  for (const asset of revision.assets) attachments.push(await assetMetadata(client, asset));
  return { record_id, version, attachments };
}
