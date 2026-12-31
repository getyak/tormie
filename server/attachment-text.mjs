// Bounded, derived text for text-like attachments. Originals stay untouched;
// callers may remove or rebuild these rows.
const MAX_BYTES = 2_000_000;
const MAX_CHARS = 120_000;
const textTypes = new Set([
  'text/plain', 'text/markdown', 'text/x-markdown', 'text/csv', 'text/tab-separated-values',
  'application/json', 'application/xml', 'text/xml', 'text/html', 'application/xhtml+xml',
  'text/yaml', 'application/yaml'
]);
const textExtension = /\.(?:txt|text|md|markdown|csv|tsv|json|log|ya?ml|html?|xhtml|xml)$/iu;
const htmlEntities = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' };

export function extractAttachmentText({ filename, mimeType, bytes } = {}) {
  if (!Buffer.isBuffer(bytes) || !bytes.length) return null;
  const mime = String(mimeType ?? '').split(';')[0].trim().toLowerCase();
  const name = String(filename ?? '');
  if (!textTypes.has(mime) && !textExtension.test(name)) return null;
  let text;
  try { text = new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, MAX_BYTES)); }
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
