import { createHash } from 'node:crypto';
import { derivedRecordBody } from '../apps/web/record-text-layer.mjs';

// Rebuildable, owner-scoped semantic vectors for notes. The index stores only
// derived vectors; originals, revisions and source hashes remain untouched.
// Providers are local loopback embedding endpoints. A failure simply removes
// this extra recall branch and leaves deterministic search intact.
const MAX_DIMENSIONS = 4096;
const MAX_TEXT = 4000;
const MAX_BATCH = 128;

export function normalizeVector(vector) {
  if (!Array.isArray(vector) || !vector.length || vector.length > MAX_DIMENSIONS) throw new Error('invalid_embedding');
  let norm = 0;
  const values = new Float32Array(vector.length);
  for (let index = 0; index < vector.length; index++) {
    const value = vector[index];
    if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('invalid_embedding');
    values[index] = value;
    norm += value * value;
  }
  if (!(norm > 0)) throw new Error('invalid_embedding');
  const inverse = 1 / Math.sqrt(norm);
  for (let index = 0; index < values.length; index++) values[index] *= inverse;
  return values;
}

export function encodeVector(vector) {
  const normalized = normalizeVector(Array.from(vector));
  return Buffer.from(normalized.buffer, normalized.byteOffset, normalized.byteLength);
}

export function decodeVector(blob, dimensions) {
  if (!Number.isInteger(dimensions) || dimensions < 1 || dimensions > MAX_DIMENSIONS) return null;
  const bytes = blob instanceof Uint8Array ? blob : new Uint8Array(blob);
  if (bytes.byteLength !== dimensions * 4) return null;
  const aligned = new Uint8Array(bytes.byteLength);
  aligned.set(bytes);
  return new Float32Array(aligned.buffer);
}

export function cosineSimilarity(left, right) {
  if (!left || !right || left.length !== right.length || !left.length) return 0;
  let sum = 0;
  for (let index = 0; index < left.length; index++) sum += left[index] * right[index];
  return sum;
}

function embeddingText(record) {
  const parts = [];
  if (typeof record?.text === 'string' && record.text.trim()) parts.push(record.text);
  if (!derivedRecordBody(record) && record?.meta?.transcript?.derived === true && typeof record.meta.transcript.text === 'string' && record.meta.transcript.text.trim()) {
    parts.push(record.meta.transcript.text);
  }
  if (Array.isArray(record?.tags)) {
    const tags = record.tags.filter(tag => typeof tag === 'string' && tag.trim());
    if (tags.length) parts.push(tags.join(' '));
  }
  return parts.join('\n').slice(0, MAX_TEXT);
}

export class SemanticIndex {
  constructor(store, { config, fetchImpl = fetch, embed } = {}) {
    this.store = store;
    this.config = config?.embeddings?.url && config?.embeddings?.model ? config.embeddings : null;
    this.fetch = fetchImpl;
    this.customEmbed = embed;
    this.cache = new Map();
    store.db.exec(`CREATE TABLE IF NOT EXISTS note_semantic(
      user_id TEXT NOT NULL, record_id TEXT NOT NULL, version INTEGER NOT NULL,
      source_hash TEXT NOT NULL, model TEXT NOT NULL, dimensions INTEGER NOT NULL,
      vector BLOB NOT NULL, updated_at TEXT NOT NULL,
      PRIMARY KEY(user_id, record_id)
    );
    CREATE INDEX IF NOT EXISTS note_semantic_owner_model ON note_semantic(user_id, model);
    CREATE TRIGGER IF NOT EXISTS note_semantic_clear_update AFTER UPDATE OF deleted_at,version ON records
      WHEN new.deleted_at IS NOT NULL OR new.version != old.version
      BEGIN DELETE FROM note_semantic WHERE user_id=old.user_id AND record_id=old.id; END;
    CREATE TRIGGER IF NOT EXISTS note_semantic_clear_delete AFTER DELETE ON records
      BEGIN DELETE FROM note_semantic WHERE user_id=old.user_id AND record_id=old.id; END;`);
  }
  get enabled() { return !!this.config; }
  get model() { return this.config?.model ?? null; }
  get threshold() { return this.config?.min_similarity ?? 0.55; }
  get contextThreshold() { return this.config?.context_min_similarity ?? this.threshold; }

  async requestEmbeddings(texts) {
    if (this.customEmbed) return texts.map(text => this.customEmbed(text, texts));
    if (!this.enabled) throw new Error('semantic_unavailable');
    const timeout = AbortSignal.timeout(this.config.timeout_ms ?? 30000);
    const response = await this.fetch(this.config.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: this.config.model, input: texts }),
      redirect: 'error',
      signal: timeout,
    });
    if (!response.ok) throw new Error('semantic_unavailable');
    let value;
    try { value = await response.json(); } catch { throw new Error('semantic_unavailable'); }
    const rows = Array.isArray(value?.embeddings) ? value.embeddings
      : Array.isArray(value?.data) ? value.data.map(item => item?.embedding) : null;
    if (!rows || rows.length !== texts.length) throw new Error('semantic_unavailable');
    return rows;
  }

  async embed(texts) {
    if (!Array.isArray(texts) || !texts.length) return [];
    const batchSize = Math.max(1, Math.min(MAX_BATCH, this.config?.batch_size ?? 32));
    const output = [];
    for (let offset = 0; offset < texts.length; offset += batchSize) {
      const batch = texts.slice(offset, offset + batchSize);
      const vectors = await this.requestEmbeddings(batch);
      if (!Array.isArray(vectors) || vectors.length !== batch.length) throw new Error('semantic_unavailable');
      output.push(...vectors.map(normalizeVector));
    }
    return output;
  }

  cleanup(user) {
    const db = this.store.db;
    db.prepare(`DELETE FROM note_semantic WHERE user_id=? AND model!=?`).run(user, this.model);
    db.prepare(`DELETE FROM note_semantic WHERE user_id=? AND NOT EXISTS (
      SELECT 1 FROM records r WHERE r.id=note_semantic.record_id AND r.user_id=note_semantic.user_id
        AND r.deleted_at IS NULL AND r.version=note_semantic.version)`).run(user);
  }

  async sync(user, { limit = this.config?.sync_limit ?? 128 } = {}) {
    if (!this.enabled) return { processed: 0, pending: 0 };
    this.cleanup(user);
    const rows = this.store.db.prepare(`SELECT r.id,r.version,v.hash AS source_hash,v.snapshot
      FROM records r JOIN revisions v ON v.record_id=r.id AND v.user_id=r.user_id AND v.version=r.version
      LEFT JOIN note_semantic s ON s.record_id=r.id AND s.user_id=r.user_id
      WHERE r.user_id=? AND r.deleted_at IS NULL
        AND (s.record_id IS NULL OR s.version!=r.version OR s.source_hash!=v.hash OR s.model!=?)
      ORDER BY r.updated_at DESC, r.id LIMIT ?`).all(user, this.model, Math.max(1, limit));
    const pending = rows.map(row => {
      const record = JSON.parse(row.snapshot);
      return { id: row.id, version: row.version, source_hash: row.source_hash, text: embeddingText(record) };
    }).filter(row => row.text);
    if (!pending.length) return { processed: 0, pending: 0 };
    const vectors = await this.embed(pending.map(row => row.text));
    const insert = this.store.db.prepare(`INSERT INTO note_semantic(user_id,record_id,version,source_hash,model,dimensions,vector,updated_at)
      VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(user_id,record_id) DO UPDATE SET version=excluded.version,source_hash=excluded.source_hash,
      model=excluded.model,dimensions=excluded.dimensions,vector=excluded.vector,updated_at=excluded.updated_at`);
    const stamp = new Date().toISOString();
    for (let index = 0; index < pending.length; index++) {
      const row = pending[index], vector = vectors[index];
      insert.run(user, row.id, row.version, row.source_hash, this.model, vector.length, encodeVector(Array.from(vector)), stamp);
    }
    const remaining = this.store.db.prepare(`SELECT count(*) AS count FROM records r JOIN revisions v ON v.record_id=r.id AND v.user_id=r.user_id AND v.version=r.version
      LEFT JOIN note_semantic s ON s.record_id=r.id AND s.user_id=r.user_id
      WHERE r.user_id=? AND r.deleted_at IS NULL AND (s.record_id IS NULL OR s.version!=r.version OR s.source_hash!=v.hash OR s.model!=?)`).get(user, this.model).count;
    return { processed: pending.length, pending: remaining };
  }

  async syncAll(user) {
    if (!this.enabled) return { processed: 0, pending: 0 };
    let processed = 0, pending = 0;
    for (let round = 0; round < 64; round++) {
      const result = await this.sync(user, { limit: this.config.sync_limit ?? 128 });
      processed += result.processed;
      pending = result.pending;
      if (!result.processed || !result.pending) break;
    }
    return { processed, pending };
  }

  async queryVector(user, query) {
    const text = String(query ?? '').trim().slice(0, 2000);
    if (!text) return null;
    const key = this.model + '\u0000' + text;
    const cached = this.cache.get(key);
    if (cached && cached.until > Date.now()) return cached.vector;
    const [vector] = await this.embed([text]);
    if (cached) this.cache.delete(key);
    if (this.cache.size >= 64) this.cache.delete(this.cache.keys().next().value);
    this.cache.set(key, { vector, until: Date.now() + 60000 });
    return vector;
  }

  async prepare(user, query, { limit } = {}) {
    if (!this.enabled || !String(query ?? '').trim()) return null;
    const vector = await this.queryVector(user, query);
    if (!vector) return null;
    await this.sync(user, limit === undefined ? undefined : { limit });
    return { model: this.model, vector, threshold: this.threshold, contextThreshold: this.contextThreshold };
  }
}
