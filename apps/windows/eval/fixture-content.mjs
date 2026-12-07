import { createHash } from 'node:crypto';

// Deterministic synthetic content for the Windows evaluation fixture.
// Every byte here is derived from the fixture seed or from fixed constants,
// so the same seed always produces the same hashes on any machine.

export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
export const sha256Text = text => sha256(Buffer.from(text, 'utf8'));

// A seed-derived UUID keeps the fixture manifest reproducible. Version 4 and
// the RFC 4122 variant bits are set so the service accepts the identifier.
export function seededId(seed, label) {
  const bytes = Buffer.from(createHash('sha256').update(`${seed}:${label}`).digest().subarray(0, 16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

// The matrix fixture note: leading spaces, a blank line, tab indentation,
// Chinese, one emoji, a precomposed e-acute, a decomposed e + U+0301 and
// trailing whitespace. The bytes are the source of the recorded SHA-256.
export const FIXTURE_NOTE_TEXT =
  '   \n' +
  '\n' +
  '\t中文笔记 é e\u0301 😀\n' +
  '第二行 trailing spaces   ';

// The second known edit of the same original.
export const FIXTURE_NOTE_EDIT_TEXT = FIXTURE_NOTE_TEXT + '\n第三版修订 known fixture edit';

export const FIXTURE_MULTILINE_TEXT = [
  '多行原始记录 first line of a multiline original.',
  'second line keeps its own punctuation, with a comma.',
  'third line closes the original.',
].join('\n');

export const FIXTURE_NESTED_TAGS = ['#Eval/Windows/Fixture', '#Eval/Windows', '#Eval'];
export const FIXTURE_EQUAL_TIMESTAMP = '2026-11-01T09:30:00.000Z';
export const FIXTURE_BASE_TIMESTAMP = '2026-11-01T00:00:00.000Z';

export function bulkNoteText(index) {
  return `Bulk fixture note ${String(index + 1).padStart(5, '0')} — synthetic filler for the Windows page-boundary check.`;
}

export function bulkCapturedAt(index) {
  return new Date(Date.parse(FIXTURE_BASE_TIMESTAMP) + index * 60000).toISOString();
}

const crcTable = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buffer) {
  let crc = -1;
  for (const byte of buffer) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ -1) >>> 0;
}

function adler32(buffer) {
  let a = 1;
  let b = 0;
  for (const byte of buffer) {
    a = (a + byte) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

// A zlib stream built from stored deflate blocks. It avoids any dependency on
// the platform zlib version, so the PNG bytes and their hash never drift.
function storedZlib(data) {
  const blocks = [];
  const max = 65535;
  for (let offset = 0; offset < data.length || offset === 0; offset += max) {
    const slice = data.subarray(offset, Math.min(offset + max, data.length));
    const final = offset + max >= data.length ? 1 : 0;
    const header = Buffer.alloc(5);
    header[0] = final;
    header.writeUInt16LE(slice.length, 1);
    header.writeUInt16LE(~slice.length & 0xffff, 3);
    blocks.push(header, slice);
    if (final) break;
  }
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(adler32(data), 0);
  return Buffer.concat([Buffer.from([0x78, 0x01]), ...blocks, checksum]);
}

function pngChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([length, body, crc]);
}

// A truecolour PNG with no filter, written without an external encoder.
export function encodePng(width, height, pixel) {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  let offset = 0;
  for (let y = 0; y < height; y++) {
    raw[offset++] = 0;
    for (let x = 0; x < width; x++) {
      const [r, g, b] = pixel(x, y);
      raw[offset++] = r;
      raw[offset++] = g;
      raw[offset++] = b;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', storedZlib(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

export function landscapePng() {
  return encodePng(96, 48, (x, y) => {
    const band = Math.floor((y / 48) * 4);
    return [40 + band * 30, 90 + x, 200 - band * 20];
  });
}

export function portraitPng() {
  return encodePng(48, 96, (x, y) => {
    const band = Math.floor((x / 48) * 3);
    return [220 - band * 40, 60 + band * 20, 120 + y];
  });
}

// A 16-bit mono PCM WAV: a sentinel tone, a synthetic speech shape with
// syllable bursts, and the sentinel tone again.
export function fixtureWav({ sampleRate = 16000 } = {}) {
  const tone = [];
  for (let index = 0; index < sampleRate / 4; index++) {
    const t = index / sampleRate;
    tone.push(Math.sin(2 * Math.PI * 1000 * t) * 0.55);
  }
  const speech = [];
  const syllables = 5;
  for (let syllable = 0; syllable < syllables; syllable++) {
    const voiced = Math.round(sampleRate * 0.16);
    const gap = Math.round(sampleRate * 0.06);
    const f0 = 105 + syllable * 7;
    for (let index = 0; index < voiced; index++) {
      const t = index / sampleRate;
      const envelope = Math.sin(Math.PI * (index / voiced)) ** 0.6;
      const value =
        Math.sin(2 * Math.PI * f0 * t) * 0.42 +
        Math.sin(2 * Math.PI * f0 * 2 * t) * 0.2 +
        Math.sin(2 * Math.PI * f0 * 3.4 * t) * 0.09;
      speech.push(value * envelope);
    }
    for (let index = 0; index < gap; index++) speech.push(0);
  }
  const samples = [...tone, ...speech, ...tone];
  const data = Buffer.alloc(samples.length * 2);
  for (let index = 0; index < samples.length; index++) {
    data.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(samples[index] * 32767))), index * 2);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(data.length, 40);
  return { bytes: Buffer.concat([header, data]), sampleRate, durationMs: Math.round((samples.length / sampleRate) * 1000) };
}

export const ASR_TRANSCRIPT = 'Synthetic fixture sentence one. Synthetic fixture sentence two.';
export const ASR_UTTERANCES = [
  { text: 'Synthetic fixture sentence one.', start_time: 0, end_time: 1200 },
  { text: 'Synthetic fixture sentence two.', start_time: 1400, end_time: 2600 },
];
export const MESSAGE_ONLY_REPLY = 'Synthetic message-only reply from the Windows evaluation fixture.';
