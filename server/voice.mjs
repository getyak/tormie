import { randomUUID, createHash } from 'node:crypto';
import { open } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { isAbsolute } from 'node:path';
import { Fault, fail } from './store.mjs';

// Official flash protocol, including inline base64, legacy app/access headers,
// resource ID and result/status fields:
// https://docs.volcengine.com/docs/doubao-voice/large-model-recording-file-lite-recognition-api?lang=zh
// Whisper compatibility (explicitly selected only):
// https://developers.openai.com/api/reference/resources/audio/subresources/transcriptions/methods/create
const DOUBAO_URL = 'https://openspeech.bytedance.com/api/v3/auc/bigmodel/recognize/flash';
const DOUBAO_RESOURCE = 'volc.bigasr.auc_turbo';
const MAX_CONVERTED = 64 * 1024 * 1024;
const MAX_RESPONSE = 4 * 1024 * 1024;
const MAX_SENTENCE_CUES = 2000;
const sentenceBoundaries = new Intl.Segmenter('en', { granularity: 'sentence' });
const safeCredential = value => typeof value === 'string' && !!value.trim() && value.length <= 4096 && !/[\r\n\0]/.test(value);
const voiceFault = (status, code, message, retryable = false) => new Fault(status, code, message, retryable);
const unsupported = () => voiceFault(415, 'voice_unsupported_format', 'This audio format is not supported by the selected transcription service. The original is retained.');

function formatOf(bytes) {
  if (bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WAVE') return 'wav';
  if (bytes.length >= 3 && bytes.toString('ascii', 0, 3) === 'ID3') return 'mp3';
  if (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0 && ((bytes[1] >> 1) & 3) === 1 && ((bytes[1] >> 3) & 3) !== 1) return 'mp3';
  if (bytes.length >= 5 && bytes.toString('ascii', 0, 4) === 'OggS') return bytes.subarray(0, 4096).includes(Buffer.from('OpusHead')) ? 'ogg-opus' : 'ogg';
  if (bytes.length >= 4 && bytes.toString('ascii', 0, 4) === 'fLaC') return 'flac';
  if (bytes.length >= 12 && bytes.toString('ascii', 4, 8) === 'ftyp') return 'mp4';
  if (bytes.length >= 4 && bytes.readUInt32BE(0) === 0x1a45dfa3) return 'webm';
  return null;
}

// FFmpeg may return exit code zero with a 78-byte header and no samples.
// Walk the actual chunks instead of treating the optional LIST tag as PCM.
function hasSamples(bytes) {
  if (formatOf(bytes) !== 'wav') return false;
  for (let i = 12; i + 8 <= bytes.length;) {
    const size = bytes.readUInt32LE(i + 4);
    if (bytes.toString('ascii', i, i + 4) === 'data') {
      return size >= 2 && bytes.length >= i + 10;
    }
    i += 8 + size + (size % 2);
  }
  return false;
}

// No shell, paths in media, network protocols, temporary files, duration
// truncation or stderr content are used. The HTTP layer retains the original.
export function convertToWav(bytes, ffmpegPath, { timeoutMs = 20000, maxBytes = MAX_CONVERTED, spawnImpl = spawn, keepTimeline = false, originalFile } = {}) {
  if (typeof ffmpegPath !== 'string' || !isAbsolute(ffmpegPath) || /[\r\n\0]/.test(ffmpegPath)) return Promise.reject(unsupported());
  timeoutMs = Math.min(20000, Math.max(1, Number(timeoutMs) || 20000));
  maxBytes = Math.min(MAX_CONVERTED, Math.max(44, Number(maxBytes) || MAX_CONVERTED));
  return new Promise((resolve, reject) => {
    let child, timer, finished = false, size = 0;
    const chunks = [];
    const settle = (error, result) => {
      if (finished) return;
      finished = true; clearTimeout(timer);
      if (error) { child?.kill('SIGKILL'); reject(error); } else resolve(result);
    };
    try {
      const timeline = keepTimeline ? ['-copyts', '-start_at_zero'] : [];
      // Speech offsets use the original container clock even when its first
      // audio sample starts after the video or has encoder priming samples.
      const align = keepTimeline ? ['-af', 'aresample=async=1:first_pts=0'] : [];
      // WAV can represent one stream. Mapping all audio streams for timing
      // rejects files where playback could choose a different track.
      const audioMap = keepTimeline ? '0:a' : '0:a:0';
      // A conventional iPhone M4A can put moov after mdat. Only the
      // already-opened original is seekable. Never enable file: or network URLs.
      const source = originalFile
        ? ['-protocol_whitelist', 'fd,pipe', '-fd', '3', ...timeline, '-i', 'fd:']
        : ['-protocol_whitelist', 'pipe', ...timeline, '-i', 'pipe:0'];
      const stdio = originalFile ? ['ignore', 'pipe', 'pipe', originalFile.fd] : ['pipe', 'pipe', 'pipe'];
      child = spawnImpl(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-threads', '1', '-filter_threads', '1', ...source, '-map', audioMap, ...align, '-ac', '1', '-ar', '16000', '-threads', '1', '-c:a', 'pcm_s16le', '-f', 'wav', 'pipe:1'], { shell: false, windowsHide: true, stdio });
      timer = setTimeout(() => settle(voiceFault(504, 'voice_conversion_timeout', 'Audio conversion timed out. The original is retained.', true)), timeoutMs);
      child.once('error', () => settle(voiceFault(503, 'voice_conversion_unavailable', 'Local audio conversion is unavailable. The original is retained.')));
      child.stderr.resume();
      child.stdin?.on('error', () => {}); // An early decoder exit must not expose an EPIPE or stderr.
      child.stdout.on('data', chunk => {
        if (finished) return;
        size += chunk.length;
        if (size > maxBytes) return settle(voiceFault(413, 'voice_conversion_too_large', 'Converted audio exceeds the local limit. The original is retained.'));
        chunks.push(chunk);
      });
      child.stdout.on('error', () => settle(voiceFault(422, 'voice_conversion_failed', 'This recording could not be converted. The original is retained.')));
      child.once('close', code => {
        if (finished) return;
        if (code !== 0) return settle(voiceFault(422, 'voice_conversion_failed', 'This recording could not be converted. The original is retained.'));
        const output = Buffer.concat(chunks, size);
        if (!hasSamples(output)) return settle(voiceFault(422, 'voice_conversion_failed', 'This recording could not be converted. The original is retained.'));
        settle(null, output);
      });
      child.stdin?.end(bytes);
    } catch { settle(voiceFault(503, 'voice_conversion_unavailable', 'Local audio conversion is unavailable. The original is retained.')); }
  });
}

async function withTimeout(work, timeoutMs) {
  const controller = new AbortController(); let timer;
  const limit = new Promise((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(voiceFault(504, 'voice_timeout', 'Transcription timed out. The original is retained.', true)); }, timeoutMs); });
  try { return await Promise.race([work(controller.signal), limit]); }
  catch (error) { if (error instanceof Fault) throw error; throw voiceFault(502, 'voice_provider_unavailable', 'The selected transcription service did not complete the request. The original is retained.', true); }
  finally { clearTimeout(timer); controller.abort(); }
}
async function responseJSON(response) {
  if (!(response.headers.get('content-type') || '').toLowerCase().includes('application/json')) throw voiceFault(502, 'voice_provider_protocol', 'The transcription response could not be verified.');
  if (Number(response.headers.get('content-length')) > MAX_RESPONSE) throw voiceFault(502, 'voice_provider_protocol', 'The transcription response could not be verified.');
  const reader = response.body?.getReader();
  if (!reader) throw voiceFault(502, 'voice_provider_protocol', 'The transcription response could not be verified.');
  const chunks = []; let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read(); if (done) break;
      size += value.length;
      if (size > MAX_RESPONSE) { await reader.cancel(); throw voiceFault(502, 'voice_provider_protocol', 'The transcription response could not be verified.'); }
      chunks.push(Buffer.from(value));
    }
    return JSON.parse(Buffer.concat(chunks, size).toString('utf8'));
  } catch (error) { if (error instanceof Fault) throw error; throw voiceFault(502, 'voice_provider_protocol', 'The transcription response could not be verified.'); }
  finally { reader.releaseLock(); }
}
function checkHTTP(response) {
  if (response.status === 429) throw voiceFault(429, 'voice_provider_busy', 'The selected transcription service is busy. Try again later.', true);
  if ([401, 403].includes(response.status)) throw voiceFault(503, 'voice_provider_credentials', 'The selected transcription service credentials or access permissions need attention.');
  if (!response.ok) throw voiceFault(502, 'voice_provider_rejected', 'The selected transcription service did not accept the request.', response.status >= 500);
}
function transcript(text, provider) {
  if (typeof text !== 'string' || text.length > 100000) throw voiceFault(502, 'voice_provider_protocol', 'The transcription response could not be verified.');
  if (!text.trim()) throw voiceFault(422, 'voice_no_speech', 'No clear speech was detected in this recording.');
  return { text, provider, derived: true };
}

function formatTranscript(recognized, cues = []) {
  const { text } = recognized;
  const original = cues.length ? { ...recognized, cues } : recognized;
  // Keep existing line layout. Only split long, uninterrupted provider text
  // at complete sentences, with enough material left for a final paragraph.
  if (text.length < 420 || /[\r\n]/u.test(text)) return original;
  const breaks = [];
  let paragraphStart = 0;
  for (const { segment, index } of sentenceBoundaries.segment(text)) {
    const end = index + segment.length;
    if (end - paragraphStart < 220 || text.length - end < 110) continue;
    const punctuationEnd = index + segment.trimEnd().length;
    breaks.push({ from: punctuationEnd, to: end });
    paragraphStart = end;
  }
  if (!breaks.length) return original;

  const paragraphs = [];
  let start = 0;
  for (const { from, to } of breaks) {
    paragraphs.push(text.slice(start, from));
    start = to;
  }
  paragraphs.push(text.slice(start));
  const formatted = paragraphs.join('\n\n');
  if (formatted.length > 100000) return original;
  if (!cues.length) return { ...recognized, text: formatted };

  // Cue offsets refer to UTF-16 positions in the saved text. Inserted breaks
  // belong between spans, including when two CJK sentences touch at one offset.
  let boundary = 0, shift = 0;
  function offset(position, isStart) {
    while (boundary < breaks.length) {
      const { from, to } = breaks[boundary];
      if (position < from || (!isStart && position === from)) break;
      if (position < to) return from + shift + (isStart ? 2 : 0);
      shift += 2 - (to - from);
      boundary++;
    }
    return position + shift;
  }
  const mapped = cues.map(([from, to, start, end]) => [offset(from, true), offset(to, false), start, end]);
  return { ...recognized, text: formatted, cues: mapped };
}

export function supportsSentenceTiming(voice) {
  const credentials = voice?.doubao;
  return voice?.provider === 'doubao' && safeCredential(credentials?.app_id) && safeCredential(credentials?.access_token)
    && (credentials.resource_id || DOUBAO_RESOURCE) === DOUBAO_RESOURCE;
}

function sentenceCues(text, utterances, duration) {
  if (!Array.isArray(utterances)) return [];
  const cues = [];
  const limit = Number.isSafeInteger(duration) && duration > 0 ? duration : Number.MAX_SAFE_INTEGER;
  let offset = 0, previousEnd = 0;
  for (const utterance of utterances.slice(0, MAX_SENTENCE_CUES)) {
    const words = typeof utterance?.text === 'string' ? utterance.text.trim() : '';
    if (!words) continue;
    while (offset < text.length && /\s/u.test(text[offset])) offset++;
    // When the provider splits or punctuates the two text representations
    // differently, stop at the last exact span instead of seeking to a guess.
    if (!text.startsWith(words, offset)) break;
    const start = offset;
    offset += words.length;
    const { start_time: from, end_time: to } = utterance;
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < previousEnd || to <= from || to > limit) continue;
    cues.push([start, offset, from, to]);
    previousEnd = to;
  }
  return cues;
}

// Resolve the path from the owner's asset store, never a request parameter.
// Use positional reads so the shared descriptor still starts at byte zero.
export async function transcribeStoredAudio(path, input, config, fetchImpl) {
  const file = await open(path, 'r');
  try {
    const stat = await file.stat();
    if (!stat.isFile()) throw unsupported();
    if (stat.size > maxInputBytes(config.voice || config)) throw tooLarge();
    const bytes = Buffer.alloc(stat.size);
    for (let offset = 0; offset < bytes.length;) {
      const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) throw unsupported();
      offset += bytesRead;
    }
    return await transcribeAudio({ ...input, bytes }, config, fetchImpl, file);
  } finally { await file.close(); }
}
const maxInputBytes = voice => voice.provider === 'doubao' ? 100000000 : 25000000;
const tooLarge = () => voiceFault(413, 'voice_too_large', 'This recording exceeds the selected transcription service limit. The original is retained.');

export async function transcribeAudio({ bytes, filename, mime, userId, includeTimestamps = false } = {}, config = {}, fetchImpl = fetch, originalFile) {
  const voice = config.voice || config;
  if (!['doubao', 'whisper'].includes(voice.provider)) fail(503, 'voice_unconfigured', 'Choose and configure a transcription provider.');
  if (includeTimestamps && !supportsSentenceTiming(voice)) fail(503, 'voice_sentence_timing_unavailable', 'Sentence timing is unavailable for the configured transcription service.');
  if (!Buffer.isBuffer(bytes) && !(bytes instanceof Uint8Array)) fail(400, 'voice_invalid_audio', 'Provide the original audio bytes.');
  bytes = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  if (!bytes.length) fail(422, 'voice_empty_audio', 'The recording is empty.');
  if (bytes.length > maxInputBytes(voice)) throw tooLarge();
  const timeoutMs = voice.timeout_ms ?? 60000;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120000) fail(503, 'voice_configuration', 'The transcription timeout configuration is invalid.');
  let format = formatOf(bytes);
  if (voice.provider === 'doubao') {
    const credentials = voice.doubao || {};
    if (!safeCredential(credentials.app_id) || !safeCredential(credentials.access_token)) fail(503, 'voice_unconfigured', 'Doubao transcription requires its configured app and access credentials.');
    const resource = credentials.resource_id || DOUBAO_RESOURCE;
    if (resource !== DOUBAO_RESOURCE) fail(503, 'voice_resource_unavailable', 'The selected resource is not supported by the configured Doubao flash endpoint.');
    if (['webm', 'mp4', 'flac', 'ogg'].includes(format) && voice.ffmpeg_path) {
      bytes = await convertToWav(bytes, voice.ffmpeg_path, { keepTimeline: includeTimestamps, originalFile: format === 'mp4' ? originalFile : undefined });
      format = 'wav';
    }
    if (!['wav', 'mp3', 'ogg-opus'].includes(format)) throw unsupported();
    const uid = 'tormie-' + createHash('sha256').update(typeof userId === 'string' ? userId : 'tormie').digest('hex').slice(0, 32);
    return withTimeout(async signal => {
      const response = await fetchImpl(DOUBAO_URL, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-Api-App-Key': credentials.app_id, 'X-Api-Access-Key': credentials.access_token, 'X-Api-Resource-Id': resource, 'X-Api-Request-Id': randomUUID(), 'X-Api-Sequence': '-1' }, body: JSON.stringify({ user: { uid }, audio: { data: bytes.toString('base64') }, request: { model_name: 'bigmodel', enable_ddc: true, show_utterances: true } }), signal, redirect: 'error' });
      checkHTTP(response);
      const status = response.headers.get('X-Api-Status-Code');
      if (status === '20000003') throw voiceFault(422, 'voice_no_speech', 'No speech was detected in this recording.');
      if (status === '45000151') throw unsupported();
      if (status === '45000002') throw voiceFault(422, 'voice_empty_audio', 'The transcription service could not find audio in this recording.');
      if (status === '55000031') throw voiceFault(503, 'voice_provider_busy', 'The selected transcription service is busy. Try again later.', true);
      if (status !== '20000000') throw voiceFault(502, 'voice_provider_protocol', 'The Doubao transcription response did not confirm completion.');
      const result = await responseJSON(response);
      const recognized = transcript(result?.result?.text, 'doubao');
      const cues = includeTimestamps ? sentenceCues(recognized.text, result.result.utterances, result.audio_info?.duration) : [];
      return formatTranscript(recognized, cues);
    }, timeoutMs);
  }
  if (!safeCredential(voice.key)) fail(503, 'voice_unconfigured', 'Whisper transcription requires its configured API credential.');
  if (!['wav', 'mp3', 'ogg-opus', 'ogg', 'flac', 'mp4', 'webm'].includes(format)) throw unsupported();
  let endpoint;
  try {
    const base = new URL(voice.base_url || 'https://api.openai.com/v1');
    if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash) throw new Error('configuration');
    endpoint = base.href.replace(/\/$/, '') + '/audio/transcriptions';
  } catch { fail(503, 'voice_configuration', 'The selected transcription service requires a configured HTTPS endpoint.'); }
  const model = voice.model || 'whisper-1';
  if (!safeCredential(model) || model.length > 200) fail(503, 'voice_configuration', 'The transcription model configuration is invalid.');
  const extension = { 'ogg-opus': 'ogg', mp4: 'm4a' }[format] || format;
  const type = { wav: 'audio/wav', mp3: 'audio/mpeg', 'ogg-opus': 'audio/ogg', ogg: 'audio/ogg', flac: 'audio/flac', mp4: 'audio/mp4', webm: 'audio/webm' }[format];
  return withTimeout(async signal => {
    const form = new FormData(); form.set('model', model); form.set('response_format', 'json');
    // The provider needs a format-bearing filename, not a user's private name.
    form.set('file', new Blob([bytes], { type }), 'recording.' + extension);
    const response = await fetchImpl(endpoint, { method: 'POST', headers: { Authorization: 'Bearer ' + voice.key, Accept: 'application/json' }, body: form, signal, redirect: 'error' });
    checkHTTP(response);
    return formatTranscript(transcript((await responseJSON(response))?.text, 'whisper'));
  }, timeoutMs);
}
