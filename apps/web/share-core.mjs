export const SHARE_STYLES = [
  { id: 'paper', title: 'Paper', paper: '#f6f2e8', ink: '#292d29', accent: '#52624b', serif: true },
  { id: 'editorial', title: 'Editorial', paper: '#ffffff', ink: '#202822', accent: '#3d5948', serif: true },
  { id: 'botanical', title: 'Botanical', paper: '#e4ebe0', ink: '#263c30', accent: '#46634d' },
  { id: 'midnight', title: 'Midnight', paper: '#202d38', ink: '#f3f0e8', accent: '#b5d1c3' },
  { id: 'terracotta', title: 'Terracotta', paper: '#f4e6da', ink: '#4f312b', accent: '#955a45', serif: true },
  { id: 'postcard', title: 'Postcard', paper: '#edf2f7', ink: '#2c3c52', accent: '#4b6588' },
];
export const SHARE_FORMATS = [
  { id: 'portrait', title: 'Portrait · 4:5', height: 1350 },
  { id: 'square', title: 'Square · 1:1', height: 1080 },
  { id: 'story', title: 'Story · 9:16', height: 1920 },
];
export function conversationDocument(messages, selected) {
  const chosen = messages.filter(message => selected.has(message.id) && ['user', 'assistant'].includes(message.role));
  return { kind: 'conversation', title: 'Conversation', date: chosen[0]?.created_at || chosen[0]?.createdAt,
    blocks: chosen.map(message => ({ author: message.role === 'assistant' ? message.agent_name || (message.agent_id && message.agent_id !== 'tormie' ? 'Agent' : 'Tormie') : 'You', text: String(message.text ?? message.content ?? '') })) };
}
export function noteDocument(body, { derived = false, date } = {}) {
  return { kind: 'note', title: derived ? 'Derived transcript' : 'Note', date, blocks: [{ text: body }] };
}
export function documentText(document) {
  return document.blocks.map(block => (block.author ? block.author + '\n' : '') + block.text).join('\n\n');
}
export function cardSettings(options = {}) {
  const style = SHARE_STYLES.find(style => style.id === options.style) || SHARE_STYLES[0];
  const format = SHARE_FORMATS.find(format => format.id === options.format) || SHARE_FORMATS[0];
  const fontSize = Math.max(32, Math.min(60, Number(options.textSize) || 44));
  const family = style.serif ? 'Georgia, "Times New Roman", serif' : '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  return { style, format, fontSize, font: `${fontSize}px ${family}`, lineHeight: Math.ceil(fontSize * 1.48), width: 1080, height: format.height, left: 96, top: 230, bottom: format.height - 140, contentWidth: 888 };
}
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
function wrapText(text, width, measure) {
  const units = Array.from(graphemes.segment(text), item => item.segment);
  const lines = [];
  let offset = 0;
  while (offset < units.length) {
    let end = offset, candidate = '', wordBreak = -1;
    while (end < units.length) {
      const next = units[end];
      if (/^[\r\n]+$/.test(next)) { end++; break; }
      if (candidate && measure(candidate + next) > width) {
        if (wordBreak > offset) end = wordBreak;
        break;
      }
      candidate += next; end++;
      if (/\s/u.test(next)) wordBreak = end;
    }
    if (end === offset) end++;
    const raw = units.slice(offset, end).join('');
    lines.push({ raw, text: raw.replace(/[\r\n]+$/, '') }); offset = end;
  }
  // A final newline deliberately leaves a blank line, but consumes no extra text.
  if (!lines.length || /[\r\n]$/.test(text)) lines.push({ raw: '', text: '' });
  return lines;
}
export function layoutCards(document, options, measure) {
  const geometry = cardSettings(options);
  const pages = [];
  let current = { lines: [], labels: [] }, y = geometry.top;
  const nextPage = () => { if (current.lines.length) pages.push(current); current = { lines: [], labels: [] }; y = geometry.top; };
  document.blocks.forEach((block, blockIndex) => {
    const lines = wrapText(block.text, geometry.contentWidth, measure);
    const labelHeight = block.author ? 48 : 0;
    if (y + labelHeight + geometry.lineHeight > geometry.bottom) nextPage();
    if (block.author) { current.labels.push({ text: block.author, y }); y += labelHeight; }
    for (const line of lines) {
      if (y + geometry.lineHeight > geometry.bottom) {
        nextPage();
        if (block.author) { current.labels.push({ text: block.author + ', continued', y }); y += labelHeight; }
      }
      current.lines.push({ ...line, block: blockIndex, y, height: geometry.lineHeight }); y += geometry.lineHeight;
    }
    y += geometry.lineHeight * 0.7;
  });
  if (current.lines.length) pages.push(current);
  if (document.kind === 'note' && pages.length === 1) {
    const lines = pages[0].lines;
    const usedHeight = lines.at(-1).y + geometry.lineHeight - geometry.top;
    const shift = Math.max(0, Math.floor((geometry.bottom - geometry.top - usedHeight) / 2));
    for (const line of lines) line.y += shift;
  }
  return pages;
}
