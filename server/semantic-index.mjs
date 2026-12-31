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

// Keep the primary text and separate transcript independently citable.
function embeddingLayers(record) {
  const tags = Array.isArray(record.tags) ? record.tags.filter(tag => typeof tag === 'string').join(' ') : '';
  const body = [record.text, tags].filter(value => typeof value === 'string' && value.trim()).join('\n').slice(0, MAX_TEXT);
  const transcript = record.meta?.transcript;
  const secondary = !derivedRecordBody(record) && transcript?.derived === true && typeof transcript.text === 'string'
    ? transcript.text.trim().slice(0, MAX_TEXT) : '';
  return { body, secondary };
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
      vector BLOB NOT NULL, transcript_vector BLOB, updated_at TEXT NOT NULL,
      PRIMARY KEY(user_id, record_id)
    );
    CREATE INDEX IF NOT EXISTS note_semantic_owner_model ON note_semantic(user_id, model);
    CREATE TRIGGER IF NOT EXISTS note_semantic_clear_update AFTER UPDATE OF deleted_at,version ON records
      WHEN new.deleted_at IS NOT NULL OR new.version != old.version
      BEGIN DELETE FROM note_semantic WHERE user_id=old.user_id AND record_id=old.id; END;
    CREATE TRIGGER IF NOT EXISTS note_semantic_clear_delete AFTER DELETE ON records
      BEGIN DELETE FROM note_semantic WHERE user_id=old.user_id AND record_id=old.id; END;`);
    // NULL marks pre-layer vectors, which may have combined both sources.
    // A zero-length BLOB denotes a layer that does not exist on this revision.
    if (!store.db.prepare('PRAGMA table_info(note_semantic)').all().some(column => column.name === 'transcript_vector')) {
      store.db.exec('ALTER TABLE note_semantic ADD COLUMN transcript_vector BLOB');
    }
    if (store.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='library_exclusions'").get()) {
      store.db.exec(`DELETE FROM note_semantic WHERE (user_id,record_id) IN
        (SELECT user_id,record_id FROM library_exclusions);
        CREATE TRIGGER IF NOT EXISTS note_semantic_clear_exclusion AFTER INSERT ON library_exclusions
        BEGIN DELETE FROM note_semantic WHERE user_id=new.user_id AND record_id=new.record_id; END;`);
    }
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

  async embed(texts, beforeBatch) {
    if (!Array.isArray(texts) || !texts.length) return [];
    const batchSize = Math.max(1, Math.min(MAX_BATCH, this.config?.batch_size ?? 32));
    const output = [];
    for (let offset = 0; offset < texts.length; offset += batchSize) {
      beforeBatch?.();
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
        AND r.deleted_at IS NULL AND r.version=note_semantic.version AND ${this.store.agentSourcePredicate('r')})`).run(user);
  }

  async sync(user, { limit = this.config?.sync_limit ?? 128, validate } = {}) {
    if (!this.enabled) return { processed: 0, pending: 0 };
    this.cleanup(user);
    const db = this.store.db;
    const eligible = `FROM records r JOIN revisions v ON v.record_id=r.id AND v.user_id=r.user_id AND v.version=r.version
      WHERE r.user_id=? AND r.deleted_at IS NULL AND ${this.store.agentSourcePredicate('r')}`;
    const missing = `AND NOT EXISTS (SELECT 1 FROM note_semantic s WHERE s.user_id=r.user_id AND s.record_id=r.id
      AND s.version=r.version AND s.source_hash=v.hash AND s.model=? AND s.transcript_vector IS NOT NULL)`;
    const rows = db.prepare(`SELECT r.id,r.version,v.hash AS source_hash ${eligible} ${missing}
      ORDER BY r.updated_at DESC, r.id LIMIT ?`).all(user, this.model, Math.max(1, limit));
    const current = db.prepare(`SELECT v.snapshot ${eligible} AND r.id=? AND r.version=? AND v.hash=?`);
    const insert = db.prepare(`INSERT INTO note_semantic(user_id,record_id,version,source_hash,model,dimensions,vector,transcript_vector,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(user_id,record_id) DO UPDATE SET version=excluded.version,source_hash=excluded.source_hash,
      model=excluded.model,dimensions=excluded.dimensions,vector=excluded.vector,transcript_vector=excluded.transcript_vector,updated_at=excluded.updated_at`);
    const batchSize = Math.max(1, Math.floor(Math.min(MAX_BATCH, this.config.batch_size ?? 32) / 2));
    let processed = 0;
    for (let offset = 0; offset < rows.length; offset += batchSize) {
      const texts = [], pending = [];
      for (const row of rows.slice(offset, offset + batchSize)) {
        const saved = current.get(user, row.id, row.version, row.source_hash);
        if (!saved) continue;
        const { body, secondary } = embeddingLayers(JSON.parse(saved.snapshot));
        pending.push({ row, primary: body ? texts.push(body) - 1 : -1, transcript: secondary ? texts.push(secondary) - 1 : -1 });
      }
      const vectors = await this.embed(texts, () => {
        validate?.();
        // A single-input provider can split the two layers between requests.
        if (texts.length > 1 && this.config.batch_size === 1 && pending.some(({row}) =>
          !current.get(user, row.id, row.version, row.source_hash))) throw new Error('semantic_source_changed');
      });
      validate?.();
      for (const { row, primary, transcript } of pending) {
        // A model call yields. Never restore a deleted vector or overwrite a newer revision.
        if (!current.get(user, row.id, row.version, row.source_hash)) continue;
        const body = vectors[primary], secondary = vectors[transcript];
        if (body && secondary && body.length !== secondary.length) throw new Error('invalid_embedding');
        const encode = vector => vector ? encodeVector(vector) : Buffer.alloc(0);
        insert.run(user, row.id, row.version, row.source_hash, this.model, body?.length ?? secondary?.length ?? 0,
          encode(body), encode(secondary), new Date().toISOString());
        processed++;
      }
    }
    const remaining = db.prepare(`SELECT count(*) AS count ${eligible} ${missing}`).get(user, this.model).count;
    return { processed, pending: remaining };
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
    const key = user + '\u0000' + this.model + '\u0000' + text;
    const cached = this.cache.get(key);
    if (cached && cached.until > Date.now()) return cached.vector;
    const [vector] = await this.embed([text]);
    if (cached) this.cache.delete(key);
    if (this.cache.size >= 64) this.cache.delete(this.cache.keys().next().value);
    this.cache.set(key, { vector, until: Date.now() + 60000 });
    return vector;
  }

  async prepare(user, query, { limit, continuation = false, validate } = {}) {
    if (!this.enabled || !String(query ?? '').trim()) return null;
    const vector = await this.queryVector(user, query);
    if (!vector) return null;
    validate?.();
    if (!continuation) await this.sync(user, { limit, validate });
    return { model: this.model, vector, threshold: this.threshold, contextThreshold: this.contextThreshold };
  }
}
