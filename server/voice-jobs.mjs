import { randomUUID } from 'node:crypto';
import { fail, sha, expectedRecordUpdate } from './store.mjs';
import { derivedRecordBody } from '../apps/web/record-text-layer.mjs';

const now = previous => {
  const last = Date.parse(previous);
  return new Date(Math.max(Date.now(), Number.isFinite(last) ? last + 1 : 0)).toISOString();
};
const active = new Set(['queued', 'processing']);
// Persist categories, never provider messages, payloads, or file paths.
const safeFailureCodes = new Set([
  'voice_conversion_failed', 'voice_conversion_timeout', 'voice_conversion_unavailable',
  'voice_conversion_too_large', 'voice_unsupported_format', 'voice_too_large',
  'voice_empty_audio', 'voice_timeout', 'voice_provider_busy', 'voice_provider_protocol',
  'voice_provider_unavailable', 'voice_provider_rejected', 'voice_provider_credentials',
]);
const publicFailure = (code = 'transcription_failed', retryable = true) => ({
  code, message: code === 'transcription_interrupted'
    ? 'Audio is saved. Transcription was interrupted. Retry when ready.'
    : code === 'voice_no_speech' ? 'No clear speech was detected. The original recording is saved.'
    : code === 'version_conflict' ? 'Newer words are kept. Review the recording before trying again.'
      : code === 'edited_transcript' ? 'Your corrected transcript is kept. Review the new words before replacing it.'
      : code === 'original_unavailable' ? 'The original is no longer available.'
        : 'Audio is saved. Text could not be created. Try again when ready.', retryable,
});
const contentOnly = value => { const { voice_processing, ...record } = value; return record; };
const mediaOriginals = record => [...new Map((record.assets || []).filter(item => /^(audio|video)\//.test(item.mime_type)).map(item => [item.id, item])).values()];
const sourceIDs = row => row.asset_ids ? JSON.parse(row.asset_ids) : [row.asset_id];
const sameSources = (row, ids) => JSON.stringify(sourceIDs(row)) === JSON.stringify(ids);
const validResult = result => result?.derived === true && typeof result.text === 'string' && result.text.trim()
  && Buffer.byteLength(result.text) <= 1024 * 1024 && ['doubao', 'whisper'].includes(result.provider);
const selectedInput = input => {
  const single = Object.hasOwn(input, 'asset_id'), batch = Object.hasOwn(input, 'asset_ids');
  if (!single && !batch) return {};
  const ids = single ? [input.asset_id] : input.asset_ids;
  if ((single && batch) || !Array.isArray(ids) || !ids.length || ids.length > 20
    || ids.some(id => typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) || new Set(ids).size !== ids.length) {
    fail(400, 'invalid_voice_sources', 'Choose up to 20 distinct attached audio or video originals.');
  }
  return single ? { asset_id: ids[0] } : { asset_ids: [...ids].sort() };
};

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
    const columns = new Set(store.db.prepare('PRAGMA table_info(record_voice_jobs)').all().map(column => column.name));
    for (const name of ['asset_ids', 'partial_results', 'review_state', 'chat_request_id', 'chat_reply_id']) if (!columns.has(name)) store.db.exec(`ALTER TABLE record_voice_jobs ADD COLUMN ${name} TEXT`);
    if (!columns.has('include_timestamps')) store.db.exec('ALTER TABLE record_voice_jobs ADD COLUMN include_timestamps INTEGER NOT NULL DEFAULT 0');
    if (!columns.has('result_version')) store.db.exec('ALTER TABLE record_voice_jobs ADD COLUMN result_version INTEGER');
    if (!columns.has('message_revoked')) store.transaction(() => {
      store.db.exec('ALTER TABLE record_voice_jobs ADD COLUMN message_revoked INTEGER NOT NULL DEFAULT 0');
      // A restored comparison may already have become complete through Keep
      // or Apply. Its old message must stay unsent even on upgraded stores.
      store.db.exec(`UPDATE record_voice_jobs AS job SET message_revoked=1
        WHERE EXISTS (SELECT 1 FROM record_trash t
          WHERE t.user_id=job.user_id AND t.record_id=job.record_id
            AND (t.restored_at IS NULL OR julianday(job.created_at)<=julianday(t.restored_at)))`);
    });
    if (!columns.has('detached')) store.transaction(() => {
      store.db.exec('ALTER TABLE record_voice_jobs ADD COLUMN detached INTEGER NOT NULL DEFAULT 0');
      // Older clients could move settled jobs through Trash. A later request
      // created after the last restore is a separate choice and stays live.
      const history = store.db.prepare(`SELECT j.id,j.status,j.review_state FROM record_voice_jobs j
        JOIN record_trash t ON t.user_id=j.user_id AND t.record_id=j.record_id
        WHERE j.status IN ('complete','failed','needs_review')
          AND (t.restored_at IS NULL OR julianday(j.created_at)<=julianday(t.restored_at))`).all();
      for (const job of history) {
        // Older services allowed Trash while a review was waiting for a
        // model. Preserve the saved message and candidate, but never resume
        // its pre-deletion request. Completed conversations keep their link.
        store.db.prepare('UPDATE record_voice_jobs SET chat_request_id=NULL WHERE id=? AND chat_reply_id IS NULL').run(job.id);
        this.detachJob(job);
      }
    });
    store.db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS voice_chat_request ON record_voice_jobs(chat_request_id) WHERE chat_request_id IS NOT NULL;
      CREATE UNIQUE INDEX IF NOT EXISTS voice_chat_reply ON record_voice_jobs(chat_reply_id) WHERE chat_reply_id IS NOT NULL;`);
    store.voiceJobs = this;
    // A provider request may have completed immediately before a crash. Do not
    // silently spend a second recognition request under an exactly-once claim.
    const interrupted = store.db.prepare("SELECT * FROM record_voice_jobs WHERE status='processing'").all();
    for (const job of interrupted) this.change(job, 'failed', publicFailure('transcription_interrupted'));
  }
  view(row) {
    if (!row || row.status === 'cancelled' || row.detached) return null;
    return { id: row.id, record_id: row.record_id, asset_id: row.asset_id, asset_ids: sourceIDs(row),
      expected_version: row.expected_version, status: row.status, attempt: row.attempt,
      ...(row.result_version ? { result_version: row.result_version } : {}),
      ...(row.review_state ? { review_only: true } : {}),
      ...(row.include_timestamps ? { include_timestamps: true } : {}),
      updated_at: row.updated_at, ...(row.error ? { error: JSON.parse(row.error) } : {}),
      ...(row.status === 'needs_review' && row.result_text ? { result_text: row.result_text } : {}) };
  }
  latest(user, id) {
    return this.view(this.store.db.prepare('SELECT * FROM record_voice_jobs WHERE user_id=? AND record_id=? ORDER BY created_at DESC,rowid DESC LIMIT 1').get(user, id));
  }
  get(user, id) { const { record } = this.store.getRecord(user, id); return { job: this.latest(user, id), record }; }
  // Called inside the DELETE receipt transaction. A background request or
  // a different discussion cannot grant authority over an active job.
  retireForTrash(user, id, version, selected) {
    if (this.isComparing?.(user, id) || this.store.db.prepare(`SELECT 1 FROM record_voice_jobs
      WHERE user_id=? AND record_id=? AND status IN ('needs_review','failed')
      AND chat_request_id IS NOT NULL AND chat_reply_id IS NULL LIMIT 1`).get(user, id)) {
      fail(409, 'record_busy', 'Finish the transcript review before deleting this original.');
    }
    const jobs = this.store.db.prepare("SELECT * FROM record_voice_jobs WHERE user_id=? AND record_id=? AND status IN ('queued','processing')").all(user, id);
    if (!jobs.length) {
      if (selected) {
        const latest = this.store.db.prepare('SELECT * FROM record_voice_jobs WHERE user_id=? AND record_id=? ORDER BY created_at DESC,rowid DESC LIMIT 1').get(user, id);
        if (latest?.id !== selected || latest.detached || latest.expected_version !== version ||
            !['failed', 'complete'].includes(latest.status) || latest.review_state || latest.chat_request_id || latest.chat_reply_id) {
          fail(409, 'record_busy', 'The transcription changed. Refresh this note before deleting it.');
        }
      }
      return false;
    }
    const [job] = jobs;
    if (jobs.length !== 1 || !selected || selected !== job.id || job.expected_version !== version ||
        job.review_state || job.chat_request_id || job.chat_reply_id) {
      fail(409, 'record_busy', 'Finish transcription of this original before deleting it.');
    }
    this.store.db.prepare("UPDATE record_voice_jobs SET status='cancelled',updated_at=?,partial_results=NULL,result_text=NULL,error=NULL WHERE id=? AND user_id=?")
      .run(now(job.updated_at), job.id, user);
    this.store.proactive?.cancelVoice(user, id);
    return true;
  }
  detachJob(job) {
    if (job.status === 'needs_review') {
      // Preserve both texts for comparison. A pre-deletion confirmation
      // must not apply the proposal to the restored original.
      this.store.db.prepare('UPDATE record_voice_jobs SET message_revoked=1 WHERE id=?').run(job.id);
      if (job.review_state && JSON.parse(job.review_state).id) {
        this.store.db.prepare("UPDATE record_voice_jobs SET review_state=json_set(review_state,'$.id',?) WHERE id=?")
          .run(randomUUID(), job.id);
      }
      return;
    }
    this.store.db.prepare('UPDATE record_voice_jobs SET detached=1,partial_results=NULL WHERE id=?').run(job.id);
  }
  detachTerminalJobs(user, id) {
    // Keep completed wording and the original history, but never let a
    // pre-deletion result authorize a new message after Undo.
    const jobs = this.store.db.prepare(`SELECT id,status,review_state FROM record_voice_jobs
      WHERE user_id=? AND record_id=? AND status IN ('complete','failed','needs_review') AND detached=0`).all(user, id);
    for (const job of jobs) this.detachJob(job);
  }
  requireMessageJobs(user, header, sources) {
    if (header === undefined && !sources?.length) return;
    const ids = header === undefined ? [] : header.split(',');
    if (!Array.isArray(sources) || ids.length > sources.length || ids.length > 64) {
      fail(400, 'invalid_voice_jobs', 'Choose the recordings attached to this message.');
    }
    const bound = new Set();
    const read = this.store.db.prepare(`SELECT record_id FROM record_voice_jobs WHERE user_id=? AND id=?
      AND detached=0 AND message_revoked=0 AND status IN ('failed','complete')`);
    for (const id of ids) {
      const job = read.get(user, id.trim());
      if (!job || !sources.some(source => source?.record_id === job.record_id)) {
        fail(409, 'voice_source_changed', 'A recording changed. Review the unsent message.');
      }
      bound.add(job.record_id);
    }
    // Live captions and opt-out recordings have no job receipt. A different
    // attachment's job cannot attest to these originals. Explicit citations
    // remain references to a saved version, independent of this send.
    const restored = this.store.db.prepare('SELECT 1 FROM record_trash WHERE user_id=? AND record_id=? AND restored_at IS NOT NULL');
    for (const source of sources) {
      if (source?.purpose !== 'attachment' || typeof source.record_id !== 'string' || bound.has(source.record_id) ||
          !restored.get(user, source.record_id)) continue;
      const record = this.store.getCurrentRecord(user, source.record_id);
      if (record.kind === 'audio' || record.kind === 'video' ||
          record.assets?.some(asset => /^(audio|video)\//.test(asset.mime_type))) {
        this.store.requireObservedSource(user,record.id,expectedRecordUpdate(source),true,'voice_source_changed');
      }
    }
  }
  abortRetired(id) {
    if (this.inflight?.id === id) this.inflight.controller.abort();
  }
  processing(job) {
    return !!this.store.db.prepare("SELECT 1 FROM record_voice_jobs WHERE id=? AND user_id=? AND status='processing'").get(job.id, job.user_id);
  }
  original(user, id, expectedVersion, requested, reviewOnly = false) {
    const { record } = this.store.getRecord(user, id);
    if (!reviewOnly && record.version !== expectedVersion) fail(409, 'version_conflict', 'This original has newer words. Review it before transcribing.');
    const media = mediaOriginals(record);
    if (!media.length) fail(422, 'voice_required', 'Choose an original audio or video recording.');
    const ids = requested || [(media.find(item => item.mime_type.startsWith('audio/')) || media[0]).id];
    const assets = media.filter(item => ids.includes(item.id));
    if (assets.length !== ids.length) fail(400, 'invalid_voice_sources', 'Choose audio or video originals attached to this record.');
    for (const asset of assets) this.store.asset(user, asset.id);
    return { record, assets };
  }
  submit(user, id, input, key, { includeTimestamps = false, reviewOnly = false, bindChat, authorizeTimedAdmission, requireUnrestored = false } = {}) {
    if (this.closed) fail(503, 'voice_unavailable', 'Transcription is unavailable. The original is retained.', true);
    if (!Number.isSafeInteger(input?.expected_version) || input.expected_version < 1) fail(400, 'invalid_version', 'Choose a saved record version.');
    const payload = { expected_version: input.expected_version, ...selectedInput(input) }, route = 'records:transcription:' + id;
    const expectedUpdate = expectedRecordUpdate(input);
    if (expectedUpdate) payload.expected_updated_at = expectedUpdate;
    if (reviewOnly) payload.review_only = true;
    if (bindChat) payload.card_chat = true;
    if (includeTimestamps) {
      if (!payload.asset_id) fail(400, 'invalid_voice_sources', 'Choose one original recording for sentence timing.');
      payload.include_timestamps = true;
    }
    const prior = this.store.lookupReceipt(user, route, key, payload);
    if (prior) {
      const { record } = this.store.getRecord(user, id);
      const job = this.view(this.store.db.prepare('SELECT * FROM record_voice_jobs WHERE id=? AND user_id=? AND record_id=?').get(prior.job_id, user, id));
      if (!job) fail(409, 'transcription_receipt_missing', 'Review the recording before trying again.');
      return { job, record };
    }
    if (includeTimestamps) authorizeTimedAdmission();
    const { assets } = this.original(user, id, input.expected_version, payload.asset_ids || (payload.asset_id ? [payload.asset_id] : undefined));
    const ids = assets.map(asset => asset.id);
    const receipt = this.store.receipt(user, route, key, payload, () => {
      this.store.requireObservedSource(user, id, expectedUpdate, requireUnrestored, 'voice_source_changed');
      const previous = this.store.db.prepare('SELECT * FROM record_voice_jobs WHERE user_id=? AND record_id=? ORDER BY created_at DESC,rowid DESC LIMIT 1').get(user, id);
      const sameRequest = previous?.expected_version === input.expected_version && sameSources(previous, ids) && !!previous.include_timestamps === includeTimestamps && !!previous.review_state === reviewOnly;
      if (bindChat && previous && sameSources(previous,ids) &&
          (previous.status==='needs_review' || (previous.review_state && active.has(previous.status)))) {
        if (!previous.chat_request_id) bindChat(previous.id);
        return {job_id:previous.id};
      }
      if (previous && active.has(previous.status)) {
        if (!sameRequest) fail(409, 'transcription_busy', 'Finish the current transcription before choosing different originals, timing, or another version.', true);
        return { job_id: previous.id };
      }
      const count = this.store.db.prepare("SELECT count(*) n FROM record_voice_jobs WHERE status IN ('queued','processing') AND user_id=?").get(user).n;
      const total = this.store.db.prepare("SELECT count(*) n FROM record_voice_jobs WHERE status IN ('queued','processing')").get().n;
      if (count >= 50 || total >= 500) fail(429, 'voice_queue_full', 'Finish queued transcriptions before adding another.', true);
      const jobID = randomUUID(), stamp = now(previous?.updated_at);
      const attempt = previous?.expected_version === input.expected_version ? previous.attempt + 1 : 1;
      const partial = previous?.status === 'failed' && sameRequest ? previous.partial_results : null;
      this.store.db.prepare("INSERT INTO record_voice_jobs(id,user_id,record_id,asset_id,asset_ids,partial_results,expected_version,status,attempt,created_at,updated_at,include_timestamps,review_state) VALUES(?,?,?,?,?,?,?,'queued',?,?,?,?,?)")
        .run(jobID, user, id, ids[0], JSON.stringify(ids), partial, input.expected_version, attempt, stamp, stamp, Number(includeTimestamps), reviewOnly ? '{}' : null);
      bindChat?.(jobID);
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
    const updated = this.store.transaction(() => {
      const previous = this.store.db.prepare('SELECT updated_at,status FROM record_voice_jobs WHERE id=? AND user_id=?').get(job.id, job.user_id);
      if (!active.has(previous?.status)) return false;
      this.store.db.prepare('UPDATE record_voice_jobs SET status=?,error=?,result_text=?,updated_at=? WHERE id=? AND user_id=?')
        .run(status, error ? JSON.stringify(error) : null, result, now(previous?.updated_at), job.id, job.user_id);
      if(status==='failed'||status==='needs_review')this.store.proactive?.cancelVoice(job.user_id,job.record_id);
      this.emitRecord(job.user_id, job.record_id);
      return true;
    });
    if (updated && (status==='failed'||status==='needs_review')) this.onSettled?.(job.id);
    return updated;
  }
  revokeConsent(user) {
    this.store.proactive?.cancelVoice(user);
    const queued = this.store.db.prepare("SELECT * FROM record_voice_jobs WHERE user_id=? AND status='queued'").all(user);
    const error = { code: 'voice_consent_required', message: 'Transcription permission was turned off. The original is retained.', retryable: false };
    for (const job of queued) this.change(job, 'failed', error);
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
        let assets;
        try { assets = this.original(job.user_id, job.record_id, job.expected_version, sourceIDs(job), !!job.review_state).assets; }
        catch (error) { this.change(job, 'failed', publicFailure(error.code === 'version_conflict' ? 'version_conflict' : 'original_unavailable', false)); continue; }
        if (!this.change(job, 'processing')) continue;
        const controller = new AbortController();
        const signal = AbortSignal.any([controller.signal, this.shutdown.signal]);
        this.inflight = { id: job.id, controller };
        const results = job.partial_results ? JSON.parse(job.partial_results) : {};
        try {
          for (const asset of assets) {
            if (results[asset.id]) continue;
            if (!this.processing(job)) break;
            this.original(job.user_id, job.record_id, job.expected_version, sourceIDs(job), !!job.review_state);
            const result = await this.recognize(job.user_id, asset, { signal, includeTimestamps: !!job.include_timestamps });
            if (this.closed || signal.aborted || !this.processing(job)) break;
            if (result?.derived === true && ['doubao', 'whisper'].includes(result.provider) &&
              typeof result.text === 'string' && !result.text.trim()) {
              fail(422, 'voice_no_speech', 'No clear speech was detected in this recording.');
            }
            if (!validResult(result)) throw new Error('Invalid recognition result.');
            results[asset.id] = { text: result.text, provider: result.provider, derived: true, original_asset_id: asset.id };
            if (job.include_timestamps && result.cues?.length) results[asset.id].cues = result.cues;
            const encoded = JSON.stringify(results);
            if (Buffer.byteLength(encoded) > 1024 * 1024) fail(413, 'transcript_too_large', 'The selected transcripts exceed this record’s limit.');
            this.store.db.prepare("UPDATE record_voice_jobs SET partial_results=? WHERE id=? AND user_id=? AND status='processing'").run(encoded, job.id, job.user_id);
          }
          if (this.closed) break;
          if (signal.aborted || !this.processing(job)) continue;
          this.finish(job, results);
        } catch (error) {
          if (this.closed) break;
          if (signal.aborted || !this.processing(job)) continue;
          if (error?.code === 'voice_busy') {
            // The shared legacy/live limiter rejected before provider dispatch.
            this.change(job, 'queued');
            this.retryTimer = setTimeout(() => { this.retryTimer = null; this.wake(); }, 150);
            this.retryTimer.unref?.();
            break;
          }
          const partial = assets.map(asset => results[asset.id]?.text).filter(Boolean).join('\n\n');
          if (error?.code === 'version_conflict' && partial) this.change(job, 'needs_review', publicFailure('version_conflict', false), partial);
          else if (error?.code === 'voice_no_speech') this.change(job, 'failed', publicFailure('voice_no_speech', false));
          else if (safeFailureCodes.has(error?.code)) this.change(job, 'failed', publicFailure(error.code, error.retryable === true));
          else this.change(job, 'failed', publicFailure());
        } finally {
          this.inflight = null;
        }
      }
    } finally { this.running = false; }
  }
  canAttachFirstTranscript(job, record, ids) {
    // Recognition already ran on an immutable recording. A written caption
    // can change independently, but a correction or a cleared body cannot.
    const hasCaptionOnly = note => !!note.text?.trim() && !derivedRecordBody(note) &&
      !note.meta.transcript && !note.meta.transcripts && !note.meta.transcription_failed;
    if (ids.length !== 1 || record.version <= job.expected_version || !hasCaptionOnly(record)) return false;
    const saved = this.store.db.prepare('SELECT snapshot FROM revisions WHERE user_id=? AND record_id=? AND version=?')
      .get(job.user_id, job.record_id, job.expected_version);
    if (!saved) return false;
    const original = JSON.parse(saved.snapshot);
    if (!hasCaptionOnly(original) || original.kind !== record.kind || original.assets.length !== record.assets.length) return false;
    const media = mediaOriginals(original);
    return media.length === 1 && media[0].id === ids[0] && original.assets.every((asset, index) => {
      const current = record.assets[index];
      return asset.id === current.id && asset.sha256 && asset.sha256 === current.sha256 && asset.mime_type === current.mime_type;
    });
  }
  finish(job, results) {
    let applied = false;
    this.store.transaction(() => {
      if (!this.processing(job)) return;
      applied = true;
      const row = this.store.db.prepare('SELECT * FROM records WHERE user_id=? AND id=? AND deleted_at IS NULL').get(job.user_id, job.record_id);
      const record = row && contentOnly(this.store.record(row));
      const previous = this.store.db.prepare('SELECT updated_at FROM record_voice_jobs WHERE id=? AND user_id=?').get(job.id, job.user_id);
      const stamp = now(previous?.updated_at);
      if (!record) {
        this.store.db.prepare("UPDATE record_voice_jobs SET status='failed',error=?,updated_at=? WHERE id=?").run(JSON.stringify(publicFailure('original_unavailable', false)), stamp, job.id);
        return;
      }
      const ids = sourceIDs(job), selectedText = ids.map(id => results[id].text).join('\n\n');
      if (job.review_state) {
        // The review service checks the latest saved transcript before publication.
        this.store.db.prepare("UPDATE record_voice_jobs SET status='needs_review',result_text=?,updated_at=? WHERE id=?")
          .run(selectedText, stamp, job.id);
        this.emitRecord(job.user_id, job.record_id); return;
      }
      if ((record.version !== job.expected_version && !this.canAttachFirstTranscript(job, record, ids)) ||
          !ids.every(id => record.assets.some(asset => asset.id === id))) {
        this.store.db.prepare("UPDATE record_voice_jobs SET status='needs_review',result_text=?,error=?,updated_at=? WHERE id=?")
          .run(selectedText, JSON.stringify(publicFailure('version_conflict', false)), stamp, job.id);
        this.emitRecord(job.user_id, job.record_id); return;
      }
      const media = mediaOriginals(record);
      if (record.meta.transcript?.edited || String(record.meta.transcript?.provider || '').endsWith('-edited')) {
        this.store.db.prepare("UPDATE record_voice_jobs SET status='needs_review',result_text=?,error=?,updated_at=? WHERE id=?")
          .run(selectedText, JSON.stringify(publicFailure('edited_transcript', false)), stamp, job.id);
        this.emitRecord(job.user_id, job.record_id); return;
      }
      const transcripts = {};
      for (const asset of media) {
        const prior = record.meta.transcripts?.[asset.id];
        if (prior?.derived === true && typeof prior.text === 'string') transcripts[asset.id] = prior;
      }
      const old = record.meta.transcript;
      if (old?.derived && old.original_asset_id && !transcripts[old.original_asset_id]
        && media.some(asset => asset.id === old.original_asset_id)) {
        const oldText = old.text ?? (derivedRecordBody(record) ? record.text : undefined);
        if (typeof oldText === 'string') transcripts[old.original_asset_id] = { text: oldText, provider: old.provider, derived: true, original_asset_id: old.original_asset_id, ...(old.cues && !old.edited ? { cues: old.cues } : {}) };
      }
      Object.assign(transcripts, results);
      const knownIDs = media.map(asset => asset.id).filter(id => transcripts[id]);
      const providers = new Set(knownIDs.map(id => transcripts[id].provider));
      const transcript = { text: knownIDs.map(id => transcripts[id].text).join('\n\n'), provider: providers.size === 1 ? [...providers][0] : 'multiple', derived: true,
        ...(knownIDs.length === 1 ? { original_asset_id: knownIDs[0] } : { original_asset_ids: knownIDs }) };
      // A single-source transcript carries its offsets on the aggregate. With
      // multiple attached originals, offset tables live only on their source.
      if (media.length === 1 && results[knownIDs[0]]?.cues) transcript.cues = results[knownIDs[0]].cues;
      // A recording added in the writer never takes over a cleared caption.
      // Standalone recordings still use speech as their initial readable body.
      const bodyDerived = record.meta.transcript_placement !== 'attachment' && (!record.text || derivedRecordBody(record));
      const text = bodyDerived ? transcript.text : record.text;
      const meta = { ...record.meta, text_layer: bodyDerived ? 'derived_transcript' : 'original_text', transcription_failed: false,
        transcript, ...(media.length > 1 ? { transcripts } : {}),
        text_sha256: sha(text), parent_version: record.version };
      delete meta.transcript_restoration;
      if (job.include_timestamps && Buffer.byteLength(JSON.stringify(meta)) > 1024 * 1024) {
        delete transcript.cues;
        for (const id of ids) delete transcripts[id].cues;
      }
      if (Buffer.byteLength(JSON.stringify(meta)) > 1024 * 1024) fail(413, 'transcript_too_large', 'The transcript exceeds this record’s metadata limit. The original is retained.');
      const result = { ...record, text, meta, version: record.version + 1, updated_at: stamp };
      this.store.db.prepare('UPDATE records SET text=?,meta=?,version=?,updated_at=? WHERE id=? AND user_id=?').run(text, JSON.stringify(meta), result.version, stamp, record.id, job.user_id);
      this.store.indexTags(result);
      this.store.db.prepare('INSERT INTO revisions VALUES(?,?,?,?,?)').run(record.id, job.user_id, result.version, JSON.stringify(result), sha(JSON.stringify(result)));
      this.store.db.prepare("UPDATE record_voice_jobs SET status='complete',error=NULL,result_text=NULL,result_version=?,updated_at=? WHERE id=?")
        .run(result.version, stamp, job.id);
      this.store.recordRevised(job.user_id,result,{voiceCompletion:true});
      this.emitRecord(job.user_id, record.id);
    });
    if (applied) this.onSettled?.(job.id);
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
