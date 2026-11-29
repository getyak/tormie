import { createHash } from 'node:crypto';
import { constants, createReadStream, lstatSync } from 'node:fs';
import { fail, sha, validateID } from './store.mjs';

function originalStamp(asset) {
  const file = lstatSync(asset.path, { bigint: true, throwIfNoEntry: false });
  if (!file?.isFile() || file.size !== BigInt(asset.size_bytes)) return null;
  return [file.dev, file.ino, file.size, file.mtimeNs, file.ctimeNs].join(':');
}

export function createOriginalVerifier() {
  const checks = new Map();
  const key = asset => asset.path + '\0' + asset.sha256;
  function remember(asset, stamp, matches) {
    if (!stamp) return;
    checks.delete(key(asset));
    checks.set(key(asset), { stamp, matches });
    if (checks.size > 1024) checks.delete(checks.keys().next().value);
  }
  return {
    async verify(asset) {
      const stamp = originalStamp(asset);
      if (!stamp) return null;
      const prior = checks.get(key(asset));
      if (prior?.stamp === stamp) return prior.matches ? stamp : null;
      const checksum = createHash('sha256');
      try {
        for await (const buffer of createReadStream(asset.path, { flags: constants.O_RDONLY | constants.O_NOFOLLOW })) checksum.update(buffer);
      } catch (error) {
        if (error?.code === 'ENOENT' || error?.code === 'ELOOP') return null;
        throw error;
      }
      if (originalStamp(asset) !== stamp) return null;
      const matches = checksum.digest('hex') === asset.sha256;
      remember(asset, stamp, matches);
      return matches ? stamp : null;
    },
    rememberWrite(asset) { remember(asset, originalStamp(asset), true); },
  };
}

function parseSource(source) {
  let url;
  try { url = new URL(source?.realm); } catch {}
  if (!url || url.origin !== source.realm || !['https:', 'http:'].includes(url.protocol)) {
    fail(400, 'invalid_bundle_source', 'Use the original workspace service origin.');
  }
  return { realm: source.realm, user_id: validateID(source.user_id) };
}

function originalDescriptor(asset) {
  if (typeof asset?.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(asset.sha256)
    || !Number.isSafeInteger(asset.size_bytes) || asset.size_bytes < 1 || asset.size_bytes > 100 * 1024 * 1024
    || typeof asset.filename !== 'string' || asset.filename.length < 1 || asset.filename.length > 512
    || typeof asset.mime_type !== 'string' || asset.mime_type.length < 1 || asset.mime_type.length > 120
    || /[\0\r\n]/.test(asset.filename) || /[\0\r\n]/.test(asset.mime_type)) {
    fail(400, 'invalid_bundle_original', 'An original must include its ID, checksum, size, filename and media type.');
  }
  const { sha256, filename, mime_type, size_bytes } = asset;
  return { id: validateID(asset.id), sha256, filename, mime_type, size_bytes };
}

function sourceContent(input) {
  if (typeof input?.text !== 'string' || !['text', 'audio', 'image', 'video', 'file'].includes(input.kind)
    || typeof input.captured_at !== 'string' || !Number.isFinite(Date.parse(input.captured_at))
    || !Array.isArray(input.tags) || !input.meta || typeof input.meta !== 'object' || Array.isArray(input.meta)
    || !Array.isArray(input.assets) || input.assets.length > 100) {
    fail(400, 'invalid_bundle_record', 'Use a saved original note with bounded metadata.');
  }
  const { viewing_copy, ...meta } = input.meta;
  return { text: input.text, kind: input.kind, captured_at: new Date(input.captured_at).toISOString(),
    tags: input.tags, meta, assets: input.assets.map(originalDescriptor) };
}

function sourceDigest(store, content) {
  // Duration may be measured after saving the same original and version.
  const meta = { ...content.meta };
  delete meta.audio_duration_seconds;
  return store.receiptHash({ ...content, meta });
}

function destinationID(source, user, originalID) {
  if (user === source.user_id) return originalID;
  const id = sha(['tormie-import-v1', source.realm, source.user_id, user, originalID].join('\0')).slice(0, 32);
  return `${id.slice(0, 8)}-${id.slice(8, 12)}-8${id.slice(13, 16)}-${(8 | (parseInt(id[16], 16) & 3)).toString(16)}${id.slice(17, 20)}-${id.slice(20)}`;
}

function remember(store, user, source, sourceID, version, hash, record, mediaComplete, seedSequence) {
  const seq = seedSequence ?? store.recordChangeSequence(user, record.id);
  const action = seedSequence ? 'DO NOTHING' : `DO UPDATE SET source_version=excluded.source_version,source_hash=excluded.source_hash,
    target_version=excluded.target_version,target_seq=excluded.target_seq,media_complete=excluded.media_complete`;
  store.db.prepare(`INSERT INTO record_bundle_imports VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(record_id) ${action}`)
    .run(record.id, user, source.realm, source.user_id, sourceID, version, hash, record.version, seq, Number(mediaComplete));
}

// The managed workspace has just inserted this precise source note and its revision.
export function rememberSeededBundleRecord(store, user, source, record, sequence) {
  remember(store, user, source, record.id, record.version, sourceDigest(store, sourceContent(record)), record, true, sequence);
}

// Older managed workspaces also wrote one original revision and one initial
// change per seed record, before publishing the private ready marker.
export function recoverSeededBundleBaseline(store, user, source, noteCount) {
  if (!Number.isSafeInteger(noteCount) || noteCount < 1 || noteCount > 100_000 || source.user_id !== user) return false;
  return store.transaction(() => {
    const rows = store.db.prepare(`SELECT c.seq,c.user_id,c.entity,c.operation,c.id,c.data,r.user_id AS owner,r.deleted_at,
      v.snapshot,v.hash FROM changes c LEFT JOIN records r ON r.id=c.id
      LEFT JOIN revisions v ON v.record_id=c.id AND v.user_id=c.user_id AND v.version=json_extract(c.data,'$.version')
      WHERE c.seq BETWEEN 1 AND ? ORDER BY c.seq`).iterate(noteCount);
    const seeds = [], seen = new Set();
    let position = 0;
    for (const row of rows) {
      if (row.seq !== ++position || row.user_id !== user || row.owner !== user || row.entity !== 'record' || seen.has(row.id)) return false;
      seen.add(row.id);
      const record = JSON.parse(row.data);
      if (record.id !== row.id) return false;
      if (row.operation === 'delete' && record.purged_at && row.deleted_at && record.deleted_at === row.deleted_at) continue;
      if (row.operation !== 'upsert' || record.user_id !== user || record.deleted_at
        || !Number.isSafeInteger(record.version) || record.version < 1 || row.snapshot !== row.data || row.hash !== sha(row.data)) return false;
      const hash = sourceDigest(store, sourceContent(record));
      seeds.push({ id: record.id, version: record.version, seq: row.seq, hash });
    }
    if (position !== noteCount) return false;
    for (const seed of seeds) remember(store, user, source, seed.id, seed.version, seed.hash, seed, true, seed.seq);
    return true;
  });
}

function legacyReceipt(store, user, id, sourceID) {
  const receipt = store.db.prepare("SELECT result FROM receipts WHERE user_id=? AND route='records:create' AND key=?")
    .get(user, `notes-import:${id}`);
  const original = receipt && JSON.parse(receipt.result);
  const marker = original?.meta?.tormie_import;
  if (original?.id === id && original.user_id === user && original.version === 1 && marker?.record_id === sourceID
    && Number.isSafeInteger(marker.version) && marker.version > 0) return original;
}

function mediaKey(asset) {
  return JSON.stringify([asset.sha256, asset.filename, asset.size_bytes, asset.mime_type]);
}

function remapTranscript(transcript, ids) {
  if (!transcript || typeof transcript !== 'object' || Array.isArray(transcript)) return transcript;
  const { original_asset_id, original_asset_ids, ...fields } = transcript;
  const id = ids.get(original_asset_id);
  if (id) fields.original_asset_id = id;
  const mapped = Array.isArray(original_asset_ids) ? original_asset_ids.map(id => ids.get(id)).filter(Boolean) : [];
  if (mapped.length) fields.original_asset_ids = mapped;
  return fields;
}

function importContent(input, assetIDs, marker, prior, keepOriginals, legacy = false) {
  const { source_id, tormie_import, transcript, transcripts, ...meta } = input.meta;
  meta.tormie_import = marker;
  if (!legacy && tormie_import) meta.tormie_import.previous = tormie_import;
  if (prior?.meta.source_id) {
    meta.source = prior.meta.source;
    meta.source_id = prior.meta.source_id;
  }
  const assets = keepOriginals ? prior?.assets.map(asset => asset.id) ?? [] : input.assets.map(asset => assetIDs.get(asset.id));
  if (assets.length || !keepOriginals) {
    if (transcript !== undefined) meta.transcript = remapTranscript(transcript, assetIDs);
    if (transcripts && typeof transcripts === 'object' && !Array.isArray(transcripts)) {
      meta.transcripts = Object.fromEntries(Object.entries(transcripts).filter(([id]) => assetIDs.has(id))
        .map(([id, value]) => [assetIDs.get(id), remapTranscript(value, assetIDs)]));
    }
  }
  return { ...input, meta, assets };
}

function availableAttached(input, record) {
  const byContent = new Map(record?.assets.map(asset => [mediaKey(asset), asset.id]));
  return new Map(input.assets.filter(asset => byContent.has(mediaKey(asset)))
    .map(asset => [asset.id, byContent.get(mediaKey(asset))]));
}

function matchesLegacy(store, input, original) {
  const ids = availableAttached(input, original);
  if (original.assets.length && (original.assets.length !== input.assets.length || ids.size !== new Set(input.assets.map(asset => asset.id)).size)) return false;
  const marker = { record_id: original.meta.tormie_import.record_id, version: original.meta.tormie_import.version,
    source_id: input.meta.source_id ?? null };
  const expected = store.prepareRecord(importContent(input, ids, marker, original, !original.assets.length, true));
  const comparable = ({ text, kind, captured_at, tags, assets, meta }) => ({ text, kind, captured_at, tags, assets: assets.map(asset => asset.id ?? asset), meta });
  return sourceDigest(store, comparable(expected)) === sourceDigest(store, comparable(original));
}

function reconcileRecord(store, user, source, input, sourceID, sourceVersion, { origin, textOnly, agent, assetFor }) {
  const id = destinationID(source, user, sourceID);
  const result = { record_id: id, source_record_id: sourceID, source_version: sourceVersion };
  const conflict = (reason, fields = {}) => ({ ...result, ...fields, status: 'conflict', reason });
  const row = store.db.prepare('SELECT * FROM records WHERE id=?').get(id);
  if (row && (row.user_id !== user || (agent && store.library?.isExcluded(user, id)))) return conflict('destination_unavailable');
  if (row?.deleted_at) return conflict('destination_in_trash');
  const current = store.record(row);
  const hash = sourceDigest(store, input);
  const tracked = store.db.prepare('SELECT * FROM record_bundle_imports WHERE record_id=? AND user_id=?').get(id, user);
  const trackedMatches = tracked && tracked.source_realm === source.realm && tracked.source_user_id === source.user_id && tracked.source_record_id === sourceID;
  const ownWorkspace = source.realm === origin && source.user_id === user;
  const rawMatch = current && (ownWorkspace || !tracked) && sourceVersion === current.version
    && sourceDigest(store, sourceContent(current)) === hash;
  const legacy = !tracked && current && !(ownWorkspace && rawMatch) && legacyReceipt(store, user, id, sourceID);
  const sameWorkspace = ownWorkspace && !trackedMatches && !legacy;
  const currentSourceVersion = sameWorkspace ? current?.version : tracked?.source_version ?? legacy?.meta.tormie_import.version;
  if (current) result.destination_version = current.version;
  if (tracked && !sameWorkspace && !trackedMatches) {
    return conflict('source_mismatch');
  }
  if (currentSourceVersion) result.previous_source_version = currentSourceVersion;
  if (sourceVersion < currentSourceVersion) return { ...result, status: 'older' };
  const sameVersion = sourceVersion === currentSourceVersion;
  const newer = sourceVersion > currentSourceVersion;
  const identicalCurrent = rawMatch && (sameWorkspace || !tracked && !legacy);
  if (sameWorkspace && current && !identicalCurrent) return conflict('destination_unproven');
  if (!sameWorkspace && current && !tracked && !legacy && !identicalCurrent) return conflict('destination_unproven');
  if (!sameWorkspace && sameVersion
    && (tracked ? tracked.source_hash !== hash && tracked.source_hash !== store.receiptHash(input)
      : legacy && !matchesLegacy(store, input, legacy))) return conflict('source_version_mismatch');
  if (legacy && newer && source.user_id === user) return conflict('source_realm_unproven');

  const hadMedia = sameWorkspace || (tracked ? Boolean(tracked.media_complete) : legacy ? !!legacy.assets.length || !input.assets.length : Boolean(identicalCurrent));
  const changingRecord = Boolean(current && !sameWorkspace && (newer || !textOnly && sameVersion && !hadMedia));
  const unchangedDestination = () => tracked
    ? tracked.target_version === current.version && tracked.target_seq === store.recordChangeSequence(user, id)
    : legacy && legacy.version === current.version && legacy.updated_at === current.updated_at
      && !store.db.prepare('SELECT 1 FROM record_trash WHERE record_id=? AND user_id=?').get(id, user);
  if (changingRecord && !unchangedDestination()) return conflict('destination_changed');

  const ids = textOnly ? availableAttached(input, current) : new Map();
  if (!textOnly) {
    const required = new Set();
    for (const asset of input.assets) {
      const stored = assetFor(asset);
      if (stored?.excluded) return conflict('original_excluded');
      if (stored?.metadataMismatch) return conflict('original_metadata_mismatch');
      if (stored?.id) ids.set(asset.id, stored.id);
      else required.add(asset.id);
    }
    // Repeat may repair missing local bytes, but only for an untouched destination.
    if (required.size && current && !sameWorkspace && !identicalCurrent && !unchangedDestination()) return conflict('destination_changed');
    if (required.size) return { ...result, status: 'originals_required', original_ids: [...required] };
  }

  if (current && !changingRecord) {
    if (!sameWorkspace && !tracked && (identicalCurrent || unchangedDestination())) {
      remember(store, user, source, sourceID, sourceVersion, hash, current, hadMedia || !input.assets.length);
    }
    return { ...result, status: 'already_present' };
  }
  const marker = { record_id: sourceID, version: sourceVersion, source_id: input.meta.source_id ?? null,
    realm: source.realm, user_id: source.user_id };
  const content = importContent(input, ids, marker, current, textOnly);
  let saved;
  if (!current) saved = store.insertRecord(user, { id, ...content });
  else {
    content.meta.parent_version = current.version;
    const value = store.prepareRecord(content);
    value.assets = store.resolveRecordAssets(user, value.assets);
    const version = current.version + 1;
    store.db.prepare('UPDATE records SET text=?,kind=?,captured_at=?,tags=?,meta=?,assets=?,version=?,updated_at=? WHERE id=? AND user_id=?')
      .run(value.text, value.kind, value.captured_at, JSON.stringify(value.tags), JSON.stringify(value.meta), JSON.stringify(value.assets),
        version, new Date().toISOString(), id, user);
    saved = store.saveRecordRevision(user, id, version);
  }
  const mediaComplete = !textOnly || (input.assets.length === content.assets.length
    && input.assets.every((asset, index) => ids.get(asset.id) === content.assets[index]));
  remember(store, user, source, sourceID, sourceVersion, hash, saved, mediaComplete);
  return { ...result, destination_version: saved.version, status: current ? (newer ? 'updated' : 'originals_restored') : 'imported' };
}

export async function importBundleRecords(store, user, input, { origin, agent, originalVerifier, assertActive }) {
  const source = parseSource(input.source);
  if (!Array.isArray(input.records) || !input.records.length || input.records.length > 100 || typeof input.text_only !== 'boolean') {
    fail(400, 'invalid_bundle_batch', 'Import one to 100 bundled records at a time.');
  }
  const find = store.db.prepare('SELECT * FROM assets WHERE user_id=? AND sha256=? AND filename=?');
  const seen = new Set(), originals = new Map(), checked = new Map();
  const metadataMatch = (asset, stored) => asset.size_bytes === stored.size_bytes && asset.mime_type === stored.mime_type;
  const records = input.records.map(record => {
    const id = validateID(record?.source_record_id);
    const version = record.source_version;
    if (seen.has(id) || !Number.isSafeInteger(version) || version < 1) fail(400, 'invalid_bundle_record', 'Use one valid source version for each bundled record.');
    seen.add(id);
    const content = sourceContent(record);
    if (!input.text_only) for (const asset of content.assets) originals.set(mediaKey(asset), asset);
    return { id, version, content };
  });
  const before = agent && originals.size ? store.excludedAgentAssets(user) : null;
  for (const [key, asset] of originals) {
    const stored = find.get(user, asset.sha256, asset.filename);
    if (!stored || before?.has(stored.id) || !metadataMatch(asset, stored)) continue;
    const stamp = await originalVerifier.verify(stored);
    if (stamp) checked.set(key, { id: stored.id, stamp });
  }
  assertActive?.();
  return store.transaction(() => {
    const excluded = agent && originals.size ? store.excludedAgentAssets(user) : null;
    const available = new Map();
    const assetFor = asset => {
      const key = mediaKey(asset);
      if (!available.has(key)) {
        const stored = find.get(user, asset.sha256, asset.filename);
        const verified = checked.get(key);
        const value = !stored ? null : excluded?.has(stored.id) ? { excluded: true }
          : !metadataMatch(asset, stored) ? { metadataMismatch: true }
          : verified?.id === stored.id && verified.stamp === originalStamp(stored) ? stored : null;
        available.set(key, value);
      }
      return available.get(key);
    };
    const options = { origin, textOnly: input.text_only, agent, assetFor };
    return { results: records.map(({ id, version, content }) => reconcileRecord(store, user, source, content, id, version, options)) };
  });
}
