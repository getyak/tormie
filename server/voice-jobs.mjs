import { randomUUID } from 'node:crypto';
import { fail, sha } from './store.mjs';

const now = previous => {
  const last = Date.parse(previous);
  return new Date(Math.max(Date.now(), Number.isFinite(last) ? last + 1 : 0)).toISOString();
};
const active = new Set(['queued', 'processing']);
const publicFailure = (code = 'transcription_failed', retryable = true) => ({
  code, message: code === 'transcription_interrupted'
    ? 'Audio is saved. Transcription was interrupted. Retry when ready.'
    : code === 'version_conflict' ? 'Newer words are kept. Review the recording before trying again.'
      : code === 'original_unavailable' ? 'The original is no longer available.'
        : 'Audio is saved. Text could not be created. Try again when ready.', retryable,
});
const contentOnly = value => { const { voice_processing, ...record } = value; return record; };

/** Durable admissions and account sync; external dispatch is serialized and explicit. */
export class VoiceJobService {
  constructor({ store, recognize }) {
    this.store = store; this.recognize = recognize; this.closed = false; this.started = false;
    this.scheduled = null; this.running = false; this.retryTimer = null; this.shutdown = new AbortController();
    store.db.exec(`CREATE TABLE IF NOT EXISTS record_voice_jobs(
      id TEXT PRIMARY KEY,user_id TEXT NOT NULL,record_id TEXT NOT NULL,asset_id TEXT NOT NULL,
      expected_version INTEGER NOT NULL,status TEXT NOT NULL,attempt INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,updated_at TEXT NOT NULL,error TEXT,result_text TEXT);
      CREATE INDEX IF NOT EXISTS voice_job_record ON record_voice_jobs(user_id,record_id,created_at DESC);
      CREATE INDEX IF NOT EXISTS voice_job_pending ON record_voice_jobs(status,created_at);`);
    store.voiceJobs = this;
    // A provider request may have completed immediately before a crash. Do not
    // silently spend a second recognition request under an exactly-once claim.
    const interrupted = store.db.prepare("SELECT * FROM record_voice_jobs WHERE status='processing'").all();
    for (const job of interrupted) this.change(job, 'failed', publicFailure('transcription_interrupted'));
  }
  view(row) {
    if (!row) return null;
    return { id: row.id, record_id: row.record_id, asset_id: row.asset_id,
      expected_version: row.expected_version, status: row.status, attempt: row.attempt,
      updated_at: row.updated_at, ...(row.error ? { error: JSON.parse(row.error) } : {}),
      ...(row.status === 'needs_review' && row.result_text ? { result_text: row.result_text } : {}) };
  }
  latest(user, id) {
    return this.view(this.store.db.prepare('SELECT * FROM record_voice_jobs WHERE user_id=? AND record_id=? ORDER BY created_at DESC,rowid DESC LIMIT 1').get(user, id));
  }
  get(user, id) { const { record } = this.store.getRecord(user, id); return { job: this.latest(user, id), record }; }
  original(user, id, expectedVersion) {
    const { record } = this.store.getRecord(user, id);
    if (record.version !== expectedVersion) fail(409, 'version_conflict', 'This original has newer words. Review it before transcribing.');
    const asset = record.assets?.find(item => item.mime_type?.startsWith('audio/'))
      || record.assets?.find(item => item.mime_type?.startsWith('video/'));
    if (!asset) fail(422, 'voice_required', 'Choose an original audio or video recording.');
    this.store.asset(user, asset.id);
    return { record, asset };
  }
  submit(user, id, input, key) {
    if (this.closed) fail(503, 'voice_unavailable', 'Transcription is unavailable. The original is retained.', true);
    if (!Number.isSafeInteger(input?.expected_version) || input.expected_version < 1) fail(400, 'invalid_version', 'Choose a saved record version.');
    const payload = { expected_version: input.expected_version }, route = 'records:transcription:' + id;
    const prior = this.store.lookupReceipt(user, route, key, payload);
    if (prior) {
      const { record } = this.store.getRecord(user, id);
      const job = this.view(this.store.db.prepare('SELECT * FROM record_voice_jobs WHERE id=? AND user_id=? AND record_id=?').get(prior.job_id, user, id));
      if (!job) fail(409, 'transcription_receipt_missing', 'Review the recording before trying again.');
      return { job, record };
    }
    const { asset } = this.original(user, id, input.expected_version);
    const receipt = this.store.receipt(user, route, key, payload, () => {
      const previous = this.store.db.prepare('SELECT * FROM record_voice_jobs WHERE user_id=? AND record_id=? ORDER BY created_at DESC,rowid DESC LIMIT 1').get(user, id);
      if (previous && active.has(previous.status)) {
        if (previous.expected_version !== input.expected_version || previous.asset_id !== asset.id) fail(409, 'transcription_busy', 'Finish the current transcription before starting another version.', true);
        return { job_id: previous.id };
      }
      const count = this.store.db.prepare("SELECT count(*) n FROM record_voice_jobs WHERE status IN ('queued','processing') AND user_id=?").get(user).n;
      const total = this.store.db.prepare("SELECT count(*) n FROM record_voice_jobs WHERE status IN ('queued','processing')").get().n;
      if (count >= 50 || total >= 500) fail(429, 'voice_queue_full', 'Finish queued transcriptions before adding another.', true);
      const jobID = randomUUID(), stamp = now(previous?.updated_at);
      const attempt = previous?.expected_version === input.expected_version ? previous.attempt + 1 : 1;
      this.store.db.prepare("INSERT INTO record_voice_jobs(id,user_id,record_id,asset_id,expected_version,status,attempt,created_at,updated_at) VALUES(?,?,?,?,?,'queued',?,?,?)")
        .run(jobID, user, id, asset.id, input.expected_version, attempt, stamp, stamp);
      this.emitRecord(user, id);
      return { job_id: jobID };
    });
    this.wake();
    return { job: this.view(this.store.db.prepare('SELECT * FROM record_voice_jobs WHERE id=? AND user_id=?').get(receipt.job_id, user)), record: this.store.getRecord(user, id).record };
  }
  emitRecord(user, id) {
    const row = this.store.db.prepare('SELECT * FROM records WHERE user_id=? AND id=? AND deleted_at IS NULL').get(user, id);
    if (row) this.store.event(user, 'record', id, this.store.record(row));
  }
  change(job, status, error = null, result = null) {
    this.store.transaction(() => {
      const previous = this.store.db.prepare('SELECT updated_at FROM record_voice_jobs WHERE id=? AND user_id=?').get(job.id, job.user_id);
      this.store.db.prepare('UPDATE record_voice_jobs SET status=?,error=?,result_text=?,updated_at=? WHERE id=? AND user_id=?')
        .run(status, error ? JSON.stringify(error) : null, result, now(previous?.updated_at), job.id, job.user_id);
      this.emitRecord(job.user_id, job.record_id);
    });
  }
  start() { if (this.closed) return; this.started = true; this.wake(); }
  wake() {
    if (this.closed || !this.started || this.running || this.scheduled || this.retryTimer) return;
    this.scheduled = setImmediate(() => {
      this.scheduled = null;
      this.run().catch(() => { /* Each admitted job has its own safe terminal error. */ });
    });
  }
  async run() {
    if (this.closed || this.running) return;
    this.running = true;
    try {
      while (!this.closed) {
        const job = this.store.db.prepare("SELECT * FROM record_voice_jobs WHERE status='queued' ORDER BY created_at,rowid LIMIT 1").get();
        if (!job) break;
        let asset;
        try { asset = this.original(job.user_id, job.record_id, job.expected_version).asset; }
        catch (error) { this.change(job, 'failed', publicFailure(error.code === 'version_conflict' ? 'version_conflict' : 'original_unavailable', false)); continue; }
        this.change(job, 'processing');
        try {
          const result = await this.recognize(job.user_id, asset, { signal: this.shutdown.signal });
          if (this.closed) break;
          if (result?.derived !== true || typeof result.text !== 'string' || !result.text.trim()
            || Buffer.byteLength(result.text) > 1024 * 1024 || !['doubao', 'whisper'].includes(result.provider)) {
            this.change(job, 'failed', publicFailure('transcription_failed')); continue;
          }
          this.finish(job, result);
        } catch (error) {
          if (this.closed) break;
          if (error?.code === 'voice_busy') {
            // The shared legacy/live limiter rejected before provider dispatch.
            this.change(job, 'queued');
            this.retryTimer = setTimeout(() => { this.retryTimer = null; this.wake(); }, 150);
            this.retryTimer.unref?.();
            break;
          }
          this.change(job, 'failed', publicFailure());
        }
      }
    } finally { this.running = false; }
  }
  finish(job, transcript) {
    this.store.transaction(() => {
      const row = this.store.db.prepare('SELECT * FROM records WHERE user_id=? AND id=? AND deleted_at IS NULL').get(job.user_id, job.record_id);
      const record = row && contentOnly(this.store.record(row));
      const previous = this.store.db.prepare('SELECT updated_at FROM record_voice_jobs WHERE id=? AND user_id=?').get(job.id, job.user_id);
      const stamp = now(previous?.updated_at);
      if (!record) {
        this.store.db.prepare("UPDATE record_voice_jobs SET status='failed',error=?,updated_at=? WHERE id=?").run(JSON.stringify(publicFailure('original_unavailable', false)), stamp, job.id);
        return;
      }
      if (record.version !== job.expected_version || !record.assets.some(asset => asset.id === job.asset_id)) {
        this.store.db.prepare("UPDATE record_voice_jobs SET status='needs_review',result_text=?,error=?,updated_at=? WHERE id=?")
          .run(transcript.text, JSON.stringify(publicFailure('version_conflict', false)), stamp, job.id);
        this.emitRecord(job.user_id, job.record_id); return;
      }
      const bodyDerived = !record.text || record.meta.text_layer === 'derived_transcript'
        || (!record.meta.text_layer && record.meta.source === 'ios' && record.meta.transcript?.derived === true);
      const text = bodyDerived ? transcript.text : record.text;
      const meta = { ...record.meta, text_layer: bodyDerived ? 'derived_transcript' : 'original_text', transcription_failed: false,
        transcript: { text: transcript.text, provider: transcript.provider, derived: true, original_asset_id: job.asset_id },
        text_sha256: sha(text), parent_version: record.version };
      if (Buffer.byteLength(JSON.stringify(meta)) > 1024 * 1024) fail(413, 'transcript_too_large', 'The transcript exceeds this record’s metadata limit. The original is retained.');
      const result = { ...record, text, meta, version: record.version + 1, updated_at: stamp };
      this.store.db.prepare('UPDATE records SET text=?,meta=?,version=?,updated_at=? WHERE id=? AND user_id=?').run(text, JSON.stringify(meta), result.version, stamp, record.id, job.user_id);
      this.store.indexTags(result);
      this.store.db.prepare('INSERT INTO revisions VALUES(?,?,?,?,?)').run(record.id, job.user_id, result.version, JSON.stringify(result), sha(JSON.stringify(result)));
      this.store.db.prepare("UPDATE record_voice_jobs SET status='complete',error=NULL,result_text=NULL,updated_at=? WHERE id=?").run(stamp, job.id);
      this.emitRecord(job.user_id, record.id);
    });
  }
  async close() {
    this.closed = true; this.shutdown.abort();
    if (this.scheduled) clearImmediate(this.scheduled);
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.scheduled = null; this.retryTimer = null;
    // Already-dispatched provider promises cannot write after this flag. Their
    // persisted processing state is recovered explicitly by the next process.
  }
}
