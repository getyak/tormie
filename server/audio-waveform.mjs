import { open } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { spawn } from 'node:child_process';
import { fail } from './store.mjs';

const SAMPLE_RATE = 8000, FRAME_SAMPLES = 160, FRAME_SECONDS = FRAME_SAMPLES / SAMPLE_RATE;
const ALGORITHM = 'pcm8k-mono-20ms-db60-v1', MAX_BINS = 256;
const HARD_LIMITS = Object.freeze({ maxDurationSeconds: 7200, maxOutputBytes: 115200000, maxInputBytes: 250000000, timeoutMs: 120000 });
const errors = {
  waveform_unavailable: 'Waveform analysis is unavailable for this recording.',
  waveform_limit: 'This recording exceeds waveform analysis limits.',
  waveform_timeout: 'Waveform analysis timed out.'
};
function problem(code) { return { code, message: errors[code] || errors.waveform_unavailable }; }
function validateLimits(input = {}) {
  const limits = {};
  for (const [key, cap] of Object.entries(HARD_LIMITS)) {
    const value = input[key] ?? cap;
    if (!Number.isFinite(value) || value <= 0 || value > cap || (key !== 'maxDurationSeconds' && !Number.isSafeInteger(value))) throw new TypeError('Waveform limits must be positive values within the hard caps.');
    limits[key] = value;
  }
  return Object.freeze(limits);
}
function selectedRange({ start = 0, end } = {}) {
  if (typeof start !== 'number' || !Number.isFinite(start) || start < 0 || start > HARD_LIMITS.maxDurationSeconds || (end !== undefined && (typeof end !== 'number' || !Number.isFinite(end) || end <= start || end > HARD_LIMITS.maxDurationSeconds))) fail(400, 'invalid_waveform_range', 'Choose a valid waveform time range.');
  return { start, end };
}
function normalized(amplitude) { return amplitude > 0 ? Math.max(0, Math.min(1, (20 * Math.log10(amplitude) + 60) / 60)) : 0; }

function view(row, range) {
  const duration = row.duration_seconds ?? null;
  const waveform = { schema_version: 1, status: row.status, duration_seconds: duration, start_seconds: range.start, end_seconds: range.end === undefined ? duration : Math.min(range.end, duration ?? range.end), peaks: [], rms: [] };
  if (row.error) waveform.error = problem(row.error);
  if (row.status !== 'complete') return { waveform };
  if (range.start >= duration && duration > 0) fail(400, 'invalid_waveform_range', 'Choose a time inside this recording.');
  if (duration <= 0) return { waveform };
  const end = waveform.end_seconds, bins = Math.min(MAX_BINS, Math.max(1, Math.ceil((end - range.start) / FRAME_SECONDS)));
  const envelope = row.envelope, count = envelope.length / 4;
  for (let bin = 0; bin < bins; bin++) {
    const left = range.start + (end - range.start) * bin / bins, right = range.start + (end - range.start) * (bin + 1) / bins;
    let peak = 0, energy = 0, weight = 0;
    for (let frame = Math.floor(left / FRAME_SECONDS); frame < Math.min(count, Math.ceil(right / FRAME_SECONDS)); frame++) {
      const overlap = Math.max(0, Math.min(right, (frame + 1) * FRAME_SECONDS, duration) - Math.max(left, frame * FRAME_SECONDS));
      if (overlap <= 0) continue;
      peak = Math.max(peak, envelope.readUInt16LE(frame * 4) / 65535);
      const rms = envelope.readUInt16LE(frame * 4 + 2) / 65535;
      energy += rms * rms * overlap; weight += overlap;
    }
    waveform.peaks.push(normalized(peak)); waveform.rms.push(normalized(weight ? Math.sqrt(energy / weight) : 0));
  }
  return { waveform };
}

export class AudioWaveformService {
  constructor({ store, ffmpegPath, limits, autoStart = true } = {}) {
    this.store = store; this.ffmpegPath = typeof ffmpegPath === 'string' && isAbsolute(ffmpegPath) ? ffmpegPath : null;
    this.limits = validateLimits(limits); this.closed = false; this.scheduled = null; this.running = null; this.child = null;
    store.db.exec(`CREATE TABLE IF NOT EXISTS audio_waveforms(
      user_id TEXT NOT NULL,asset_sha256 TEXT NOT NULL,algorithm TEXT NOT NULL,asset_id TEXT NOT NULL,
      status TEXT NOT NULL,duration_seconds REAL,envelope BLOB,error TEXT,updated_at TEXT NOT NULL,
      PRIMARY KEY(user_id,asset_sha256,algorithm));
      CREATE INDEX IF NOT EXISTS pending_audio_waveforms ON audio_waveforms(status,updated_at);`);
    store.db.prepare("UPDATE audio_waveforms SET status='queued' WHERE algorithm=? AND status='processing'").run(ALGORITHM);
    if(autoStart)this.wake();
  }
  read(user, assetID, input = {}) {
    const asset = this.store.asset(user, assetID), range = selectedRange(input);
    if (!/^(audio|video)\/[a-z0-9.+-]+$/i.test(asset.mime_type)) fail(422, 'waveform_audio_required', 'Choose an original audio or video recording.');
    if (this.closed) fail(503, 'waveform_unavailable', 'Waveform analysis is unavailable.', true);
    let row = this.store.db.prepare('SELECT * FROM audio_waveforms WHERE user_id=? AND asset_sha256=? AND algorithm=?').get(user, asset.sha256, ALGORITHM);
    if (!row) {
      if (this.store.db.prepare("SELECT count(*) AS n FROM audio_waveforms WHERE algorithm=? AND status IN ('queued','processing')").get(ALGORITHM).n >= 64) fail(429, 'waveform_busy', 'Waveform analysis is busy. Try again shortly.', true);
      const status = this.ffmpegPath ? 'queued' : 'failed', error = this.ffmpegPath ? null : 'waveform_unavailable';
      this.store.db.prepare('INSERT INTO audio_waveforms VALUES(?,?,?,?,?,NULL,NULL,?,?)').run(user, asset.sha256, ALGORITHM, assetID, status, error, new Date().toISOString());
      row = { status, error };
    }
    if (row.status === 'queued') this.wake();
    // node:sqlite returns Uint8Array for blobs; Buffer exposes the endian readers.
    if (row.envelope) row.envelope = Buffer.from(row.envelope.buffer, row.envelope.byteOffset, row.envelope.byteLength);
    return view(row, range);
  }
  wake() {
    if (this.closed || this.scheduled || this.running) return;
    this.scheduled = setImmediate(() => {
      this.scheduled = null;
      if (!this.closed) this.running = this.work().finally(() => { this.running = null; });
    });
  }
  async work() {
    while (!this.closed) {
      const row = this.store.db.prepare("SELECT * FROM audio_waveforms WHERE algorithm=? AND status='queued' ORDER BY updated_at LIMIT 1").get(ALGORITHM);
      if (!row) return;
      const identity = [row.user_id, row.asset_sha256, ALGORITHM];
      this.store.db.prepare("UPDATE audio_waveforms SET status='processing',updated_at=? WHERE user_id=? AND asset_sha256=? AND algorithm=?").run(new Date().toISOString(), ...identity);
      let result, error;
      try {
        const asset = this.store.asset(row.user_id, row.asset_id);
        if (asset.sha256 !== row.asset_sha256) throw problem('waveform_unavailable');
        result = await this.analyze(asset);
      } catch (failure) { error = errors[failure?.code] ? failure.code : 'waveform_unavailable'; }
      if (this.closed) {
        this.store.db.prepare("UPDATE audio_waveforms SET status='queued',updated_at=? WHERE user_id=? AND asset_sha256=? AND algorithm=?").run(new Date().toISOString(), ...identity);
        return;
      }
      // An in-flight result cannot publish after its owned source was removed or replaced.
      let current; try { current = this.store.asset(row.user_id, row.asset_id); } catch {}
      if (!current || current.sha256 !== row.asset_sha256) {
        this.store.db.prepare('DELETE FROM audio_waveforms WHERE user_id=? AND asset_sha256=? AND algorithm=?').run(...identity); continue;
      }
      this.store.db.prepare('UPDATE audio_waveforms SET status=?,duration_seconds=?,envelope=?,error=?,updated_at=? WHERE user_id=? AND asset_sha256=? AND algorithm=?').run(error ? 'failed' : 'complete', result?.duration ?? null, result?.envelope ?? null, error ?? null, new Date().toISOString(), ...identity);
    }
  }
  async analyze(asset) {
    if (!this.ffmpegPath || this.closed) throw problem('waveform_unavailable');
    const file = await open(asset.path, 'r');
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.size > this.limits.maxInputBytes) throw problem('waveform_limit');
      if (this.closed) throw problem('waveform_unavailable');
      const maximumSamples = Math.floor(this.limits.maxDurationSeconds * SAMPLE_RATE), maximumFrames = Math.ceil(maximumSamples / FRAME_SAMPLES);
      const envelope = Buffer.alloc(maximumFrames * 4);
      let frames = 0, samples = 0, outputBytes = 0, frameSamples = 0, peak = 0, energy = 0, pendingByte = null;
      const frame = () => {
        envelope.writeUInt16LE(Math.round(Math.min(1, peak) * 65535), frames * 4);
        envelope.writeUInt16LE(Math.round(Math.min(1, Math.sqrt(energy / frameSamples)) * 65535), frames * 4 + 2);
        frames++; frameSamples = 0; peak = 0; energy = 0;
      };
      const sample = value => {
        if (++samples > maximumSamples) throw problem('waveform_limit');
        const magnitude = Math.abs(value / 32768); peak = Math.max(peak, magnitude); energy += magnitude * magnitude;
        if (++frameSamples === FRAME_SAMPLES) frame();
      };
      await new Promise((resolve, reject) => {
        let failure, finished = false;
        // Only inherited descriptors are readable. Unlike a file: input, a
        // playlist cannot fetch another local original or an external resource.
        // fd: also preserves seeking for ordinary non-fragmented M4A originals.
        const child = spawn(this.ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-threads', '1', '-filter_threads', '1', '-protocol_whitelist', 'fd,pipe', '-fd', '3', '-i', 'fd:', '-map', '0:a:0', '-vn', '-sn', '-dn', '-ac', '1', '-ar', String(SAMPLE_RATE), '-c:a', 'pcm_s16le', '-f', 's16le', 'pipe:1'], { shell: false, stdio: ['ignore', 'pipe', 'ignore', file.fd], windowsHide: true });
        this.child = child;
        const stop = code => { failure ||= problem(code); child.kill('SIGKILL'); };
        const timer = setTimeout(() => stop('waveform_timeout'), this.limits.timeoutMs);
        const finish = code => {
          if (finished) return; finished = true; clearTimeout(timer); this.child = null;
          if (failure || code !== 0 || !samples || pendingByte !== null || this.closed) reject(failure || problem('waveform_unavailable'));
          else resolve();
        };
        child.once('error', () => { failure ||= problem('waveform_unavailable'); });
        child.once('close', finish);
        child.stdout.on('data', chunk => {
          if (failure || this.closed) return;
          outputBytes += chunk.length;
          if (outputBytes > this.limits.maxOutputBytes) { stop('waveform_limit'); return; }
          try {
            let offset = 0;
            if (pendingByte !== null && chunk.length) { const bits = pendingByte | (chunk[0] << 8); sample(bits >= 32768 ? bits - 65536 : bits); pendingByte = null; offset = 1; }
            for (; offset + 1 < chunk.length; offset += 2) sample(chunk.readInt16LE(offset));
            if (offset < chunk.length) pendingByte = chunk[offset];
          } catch { stop('waveform_limit'); }
        });
      });
      if (frameSamples) frame();
      return { duration: samples / SAMPLE_RATE, envelope: envelope.subarray(0, frames * 4) };
    } finally { await file.close().catch(() => {}); }
  }
  async close() {
    this.closed = true;
    if (this.scheduled) { clearImmediate(this.scheduled); this.scheduled = null; }
    this.child?.kill('SIGKILL');
    await this.running;
  }
}
