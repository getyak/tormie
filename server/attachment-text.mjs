// Bounded, derived text for text-like attachments and text-based PDFs.
// Originals stay untouched; callers may remove or rebuild these rows.
import { inflateSync, inflateRawSync } from 'node:zlib';

const MAX_TEXT_BYTES = 2_000_000;
const MAX_PDF_BYTES = 12_000_000;
const MAX_CHARS = 120_000;
const textTypes = new Set([
  'text/plain', 'text/markdown', 'text/x-markdown', 'text/csv', 'text/tab-separated-values',
  'application/json', 'application/xml', 'text/xml', 'text/html', 'application/xhtml+xml',
  'text/yaml', 'application/yaml'
]);
const textExtension = /\.(?:txt|text|md|markdown|csv|tsv|json|log|ya?ml|html?|xhtml|xml)$/iu;
const htmlEntities = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' };

function decodeUtf16Hex(hex) {
  const clean = String(hex ?? '').replace(/[^0-9a-f]/gi, '');
  if (!clean) return '';
  const even = clean.length % 2 ? clean + '0' : clean;
  const bytes = Buffer.from(even, 'hex');
  try { return new TextDecoder('utf-16be').decode(bytes); }
  catch {
    if (bytes.length % 2 === 0) { const swapped = Buffer.from(bytes); swapped.swap16(); return swapped.toString('utf16le'); }
    return bytes.toString('latin1');
  }
}

function addPdfMap(maps, keyHex, valueHex) {
  const clean = String(keyHex ?? '').replace(/[^0-9a-f]/gi, '').toLowerCase();
  if (clean.length < 2 || clean.length % 2 || clean.length / 2 > 3) return;
  const value = decodeUtf16Hex(valueHex);
  if (!value) return;
  const width = clean.length / 2, code = parseInt(clean, 16);
  if (!Number.isFinite(code)) return;
  if (!maps.has(width)) maps.set(width, new Map());
  maps.get(width).set(code, value);
}

function parseToUnicode(text, maps) {
  for (const block of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/gu)) {
    for (const line of block[1].split(/[\r\n]+/u)) {
      const match = line.match(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/u);
      if (match) addPdfMap(maps, match[1], match[2]);
    }
  }
  for (const block of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/gu)) {
    for (const line of block[1].split(/[\r\n]+/u)) {
      const match = line.match(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(?:<([0-9a-fA-F]+)>|\[([^\]]*)\])/u);
      if (!match) continue;
      const widthHex = match[1].length, start = parseInt(match[1], 16), end = parseInt(match[2], 16);
      if (!Number.isFinite(start) || !Number.isFinite(end) || end < start || end - start > 1024) continue;
      if (match[3]) {
        const base = Buffer.from(match[3].length % 2 ? match[3] + '0' : match[3], 'hex');
        if (!base.length || base.length > 6) continue;
        const baseValue = base.readUIntBE(0, base.length);
        for (let offset = 0; offset <= end - start; offset++) {
          const value = Buffer.alloc(base.length); value.writeUIntBE(baseValue + offset, 0, base.length);
          addPdfMap(maps, (start + offset).toString(16).padStart(widthHex, '0'), value.toString('hex'));
        }
      } else if (match[4]) {
        const values = [...match[4].matchAll(/<([0-9a-fA-F]+)>/gu)].map(item => item[1]);
        values.forEach((value, offset) => addPdfMap(maps, (start + offset).toString(16).padStart(widthHex, '0'), value));
      }
    }
  }
}

function decodePdfBytes(bytes, maps) {
  if (!bytes.length) return '';
  const widths = [...maps.keys()].sort((a, b) => b - a);
  for (const width of widths) {
    if (bytes.length % width !== 0 || width > 6) continue;
    let out = '', mapped = 0, failed = false;
    for (let index = 0; index < bytes.length; index += width) {
      const code = bytes.readUIntBE(index, width), value = maps.get(width).get(code);
      if (value !== undefined) { out += value; mapped++; }
      else if (width === 1 && code >= 32 && code !== 127) out += String.fromCharCode(code);
      else { failed = true; break; }
    }
    if (!failed && mapped) return out;
  }
  return bytes.toString('latin1');
}

function readPdfLiteral(text, start) {
  let index = start + 1, depth = 1;
  const bytes = [];
  while (index < text.length && depth) {
    const char = text[index++];
    if (char === '\\') {
      const next = text[index++];
      if (next === undefined) break;
      if (next === 'n') bytes.push(10); else if (next === 'r') bytes.push(13); else if (next === 't') bytes.push(9);
      else if (next === 'b') bytes.push(8); else if (next === 'f') bytes.push(12);
      else if (next === '(' || next === ')' || next === '\\') bytes.push(next.charCodeAt(0));
      else if (next === '\r') { if (text[index] === '\n') index++; }
      else if (next === '\n') { /* line continuation */ }
      else if (/[0-7]/u.test(next)) {
        let octal = next;
        for (let count = 0; count < 2 && /[0-7]/u.test(text[index] ?? ''); count++) octal += text[index++];
        bytes.push(parseInt(octal, 8) & 255);
      } else bytes.push(next.charCodeAt(0));
    } else if (char === '(') { depth++; bytes.push(40); }
    else if (char === ')') { depth--; if (depth) bytes.push(41); }
    else bytes.push(char.charCodeAt(0));
  }
  return { bytes: Buffer.from(bytes), end: index };
}

function extractPdfContent(text, maps) {
  let out = '';
  for (const block of text.matchAll(/\bBT\b([\s\S]*?)\bET\b/gu)) {
    const body = block[1];
    for (let index = 0; index < body.length;) {
      const char = body[index];
      if (char === '(') {
        const literal = readPdfLiteral(body, index);
        out += decodePdfBytes(literal.bytes, maps); index = literal.end;
      } else if (char === '<' && body[index + 1] !== '<') {
        const end = body.indexOf('>', index + 1);
        if (end < 0) break;
        const hex = body.slice(index + 1, end).replace(/\s+/gu, '');
        if (/^[0-9a-fA-F]*$/u.test(hex)) out += decodePdfBytes(Buffer.from(hex.length % 2 ? hex + '0' : hex, 'hex'), maps);
        index = end + 1;
      } else index++;
    }
    out += '\n';
  }
  return out;
}

function extractPdfText(bytes) {
  if (bytes.length > MAX_PDF_BYTES) return '';
  const raw = bytes.toString('latin1'), maps = new Map(), streams = [];
  const objects = raw.matchAll(/(\d+)\s+\d+\s+obj\b([\s\S]*?)endobj/gu);
  for (const match of objects) {
    const body = match[2], streamIndex = body.indexOf('stream');
    if (streamIndex < 0) continue;
    const dict = body.slice(0, streamIndex);
    const filter = dict.match(/\/Filter\s*(\[[^\]]*\]|\/[A-Za-z0-9]+)/u)?.[1] ?? '';
    if (filter && !/\bFlateDecode\b/u.test(filter)) continue;
    let position = streamIndex + 6;
    if (body[position] === '\r' && body[position + 1] === '\n') position += 2;
    else if (body[position] === '\r' || body[position] === '\n') position++;
    const end = body.indexOf('endstream', position);
    if (end < 0) continue;
    let data = Buffer.from(body.slice(position, end), 'latin1');
    if (/\/FlateDecode\b/u.test(filter)) {
      try { data = inflateSync(data); }
      catch { try { data = inflateRawSync(data); } catch { continue; } }
    }
    streams.push(data.toString('latin1'));
  }
  for (const stream of streams) if (stream.includes('beginbfchar') || stream.includes('beginbfrange')) parseToUnicode(stream, maps);
  let out = '';
  for (const stream of streams) {
    if (stream.includes('beginbfchar') || stream.includes('beginbfrange')) continue;
    if (!/\bBT\b/u.test(stream) || !/\b(?:Tj|TJ)\b/u.test(stream)) continue;
    out += extractPdfContent(stream, maps);
  }
  return out.replace(/\s+/gu, ' ').trim();
}

export function extractAttachmentText({ filename, mimeType, bytes } = {}) {
  if (!Buffer.isBuffer(bytes) || !bytes.length) return null;
  const mime = String(mimeType ?? '').split(';')[0].trim().toLowerCase();
  const name = String(filename ?? '');
  if (mime === 'application/pdf' || /\.pdf$/iu.test(name)) {
    const text = extractPdfText(bytes);
    return text ? { provider: 'pdf-text', text: [...text].slice(0, MAX_CHARS).join('') } : null;
  }
  if (!textTypes.has(mime) && !textExtension.test(name)) return null;
  let text;
  try { text = new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, MAX_TEXT_BYTES)); }
  catch { return null; }
  text = text.replace(/^\ufeff/u, '').replace(/\0/gu, ' ');
  if (mime.includes('html') || /\.(?:html?|xhtml)$/iu.test(name)) {
    text = text.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/giu, ' ')
      .replace(/<[^>]+>/gu, ' ')
      .replace(/&(?:amp|lt|gt|quot|#39|nbsp);/giu, value => htmlEntities[value.toLowerCase()] ?? ' ');
  }
  text = text.replace(/\s+/gu, ' ').trim();
  if (!text) return null;
  return { provider: 'plain-text', text: [...text].slice(0, MAX_CHARS).join('') };
}
