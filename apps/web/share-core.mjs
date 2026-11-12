export const SHARE_DOWNLOAD_URL = 'https://tormie.com/download/';
export const SHARE_STYLES = [
  { id: 'paper', title: 'Paper', paper: '#fffdf8', ink: '#282d29', accent: '#56644f' },
  { id: 'editorial', title: 'Editorial', paper: '#ffffff', ink: '#282d29', accent: '#56644f', serif: true },
  { id: 'botanical', title: 'Marker', paper: '#fbfcf7', ink: '#282d29', accent: '#56644f', marker: '#e5edc9' },
  { id: 'midnight', title: 'Midnight', paper: '#25312d', ink: '#f5f3eb', accent: '#c3cfbe' },
  { id: 'terracotta', title: 'Clay', paper: '#f4e8df', ink: '#493b35', accent: '#806254', serif: true },
  { id: 'postcard', title: 'Postcard', paper: '#edf1f2', ink: '#293a40', accent: '#526a72' },
];
export const SHARE_FORMATS = [
  { id: 'auto', title: 'Fit content', height: 1440 },
  { id: 'portrait', title: 'Portrait · 4:5', height: 1350 },
  { id: 'square', title: 'Square · 1:1', height: 1080 },
  { id: 'story', title: 'Story · 9:16', height: 1920 },
];
export function shareImages(assets = []) {
  // Only attachments of the selected record; never follow source quotes or URLs.
  return assets.filter(asset => asset && /^[\w-]+$/.test(asset.id || '') && /^image\//i.test(asset.mime_type || asset.mimeType || ''))
    .map(asset => ({ id: asset.id, mime: asset.mime_type || asset.mimeType, size: asset.size_bytes || asset.sizeBytes }));
}
export function conversationDocument(messages, selected) {
  const chosen = messages.filter(message => selected.has(message.id) && ['user', 'assistant'].includes(message.role));
  return { kind: 'conversation', title: 'Conversation', date: chosen[0]?.created_at || chosen[0]?.createdAt,
    blocks: chosen.map(message => ({ author: message.role === 'assistant' ? 'Tormie' : 'You', text: String(message.text ?? message.content ?? '') })) };
}
export function noteDocument(body, { derived = false, date, assets = [] } = {}) {
  return { kind: 'note', title: derived ? 'Derived transcript' : 'Note', derived, date, blocks: [{ text: body, images: shareImages(assets) }] };
}
export function documentText(document) {
  return document.blocks.map(block => (block.author ? block.author + '\n' : '') + block.text).join('\n\n');
}
export function cardSettings(options = {}, document) {
  const style = SHARE_STYLES.find(style => style.id === options.style) || SHARE_STYLES[0];
  const format = SHARE_FORMATS.find(format => format.id === options.format) || SHARE_FORMATS[0];
  const length = document ? Array.from(documentText(document)).length : 200;
  const automaticSize = length <= 56 ? 64 : length <= 180 ? 56 : 48;
  const fontSize = options.autoSize === false || Number(options.textSize) > 0 ? Math.max(32, Math.min(72, Number(options.textSize) || 48)) : automaticSize;
  const family = style.serif ? '"Songti SC", "Noto Serif CJK SC", Georgia, serif' : '-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif';
  return { style, format, fontSize, font: `${fontSize}px ${family}`, lineHeight: Math.ceil(fontSize * 1.65), width: 1080, height: format.height, left: 90, top: 96, bottom: format.height - 256, contentWidth: 900 };
}
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const closing = /^[，。！？；：、）】》」』〉〕］｝,.!?;:%…]/u;
const opening = /[（【《「『〈〔［｛]$/u;
export function wrapText(text, width, measure) {
  const units = Array.from(graphemes.segment(text), item => item.segment), lines = [];
  let offset = 0;
  while (offset < units.length) {
    let end = offset, candidate = '', wordBreak = -1;
    while (end < units.length) {
      const next = units[end];
      if (/^[\r\n]+$/.test(next)) { end++; break; }
      if (candidate && measure(candidate + next) > width) {
        if (wordBreak > offset) end = wordBreak;
        // Move the preceding character with closing punctuation to the next line.
        while (end > offset + 1 && (closing.test(units[end] || '') || opening.test(units[end - 1] || ''))) end--;
        break;
      }
      candidate += next; end++;
      if (/\s/u.test(next)) wordBreak = end;
    }
    if (end === offset) end++;
    const raw = units.slice(offset, end).join('');
    lines.push({ raw, text: raw.replace(/[\r\n]+$/, '') }); offset = end;
  }
  if (!lines.length || /[\r\n]$/.test(text)) lines.push({ raw: '', text: '' });
  // Avoid a one- or two-character tail in Chinese paragraphs without rewriting text.
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i], previous = lines[i - 1];
    const tail = Array.from(graphemes.segment(line.text), item => item.segment);
    if (!/[\p{Script=Han}]/u.test(line.text) || tail.length > 3 || !line.text.trim() || /[\r\n]$/.test(previous.raw)) continue;
    const prior = Array.from(graphemes.segment(previous.raw), item => item.segment);
    let count = Math.min(5 - tail.length, Math.floor(prior.length / 2));
    while (count < prior.length - 1 && closing.test(prior[prior.length - count] || '')) count++;
    if (count <= 0) continue;
    const moved = prior.splice(-count).join('');
    previous.raw = previous.text = prior.join('');
    line.raw = moved + line.raw; line.text = moved + line.text;
  }
  return lines;
}
export function layoutCards(document, options = {}, measure) {
  const geometry = cardSettings(options, document), pages = [];
  let current, y;
  const fresh = () => { current = { lines: [], labels: [], images: [], geometry }; y = geometry.top; };
  const occupied = () => current.lines.length || current.images.length;
  const nextPage = () => { if (occupied()) pages.push(current); fresh(); };
  fresh();
  document.blocks.forEach((block, blockIndex) => {
    if (options.includesImages !== false) for (const image of block.images || []) {
      if (!image.bitmap) continue;
      const scale = Math.min(geometry.contentWidth / image.width, 580 / image.height);
      const width = Math.round(image.width * scale), height = Math.round(image.height * scale);
      if (y + height > geometry.bottom) nextPage();
      current.images.push({ ...image, x: geometry.left + Math.round((geometry.contentWidth - width) / 2), y, width, height });
      y += height + 48;
    }
    if (!block.text && !block.author) return;
    const lines = wrapText(block.text, geometry.contentWidth, measure);
    const label = block.author || (document.derived ? 'Derived transcript' : '');
    const labelHeight = label ? 52 : 0;
    if (y + labelHeight + geometry.lineHeight > geometry.bottom) nextPage();
    if (label) { current.labels.push({ text: label, y }); y += labelHeight; }
    for (const line of lines) {
      if (y + geometry.lineHeight > geometry.bottom) {
        nextPage();
        if (block.author) { current.labels.push({ text: block.author + ', continued', y }); y += 52; }
      }
      current.lines.push({ ...line, block: blockIndex, y, height: geometry.lineHeight }); y += geometry.lineHeight;
    }
    y += geometry.lineHeight * 0.55;
  });
  if (occupied()) pages.push(current);
  for (const page of pages) {
    const bottom = Math.max(geometry.top, ...page.lines.map(l => l.y + l.height), ...page.images.map(i => i.y + i.height));
    const height = geometry.format.id === 'auto' ? Math.min(geometry.height, Math.max(720, Math.ceil((bottom + 256) / 2) * 2)) : geometry.height;
    page.geometry = { ...geometry, height, bottom: height - 256 };
  }
  return pages;
}
