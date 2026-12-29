import {translator} from './interface-language.mjs';
import {shareCandidates} from './share-editions.mjs';
import {derivedRecordBody, noteCopyLength} from './record-text-layer.mjs';
import {noteLocation} from './note-location.mjs';
import { normalizeTag } from './record-tags.mjs';
import { shareProjection, wrapShareRows } from './share-markdown.mjs';

const cursiveFonts = [
  { name: 'Tormie Cursive', asset: '/design/fonts/TormieCursive-Regular.woff2' },
  { name: 'Tormie Letter', asset: '/design/fonts/TormieLetter-Regular.woff2' },
];
const cursiveFamily = '"Tormie Cursive", "Tormie Letter", cursive';
export const SHARE_STYLES = [
  { id: 'paper', title: 'Paper', paper: '#fffdf8', ink: '#282d29', accent: '#64715f', leading: 1.62, left: 108, right: 108, top: 112, sizes: [72, 56, 46] },
  { id: 'editorial', title: 'Book', paper: '#fbf7ed', ink: '#302d29', accent: '#776a56', serif: true, leading: 1.7, left: 140, right: 140, top: 152, sizes: [68, 58, 50], fonts: [{ name: 'Tormie Book', asset: '/design/fonts/TormieBook-Regular.woff2' }], family: '"Tormie Book", "Songti SC", Georgia, serif' },
  { id: 'botanical', title: 'Marker', paper: '#f9fbf3', ink: '#2e3529', accent: '#66744f', marker: '#e5edc9', leading: 1.7 },
  { id: 'midnight', title: 'Night', paper: '#28303b', ink: '#f1efe9', accent: '#abb6c5', serif: true, leading: 1.7, left: 140, right: 140, top: 152, fonts: [{ name: 'Tormie Book', asset: '/design/fonts/TormieBook-Regular.woff2' }], family: '"Tormie Book", "Songti SC", Georgia, serif' },
  { id: 'terracotta', title: 'Letter', paper: '#fff5ed', ink: '#583f35', accent: '#8c6753', cursive: true, leading: 1.7, left: 132, right: 132, top: 140, sizes: [72, 64, 54], fonts: cursiveFonts, family: cursiveFamily },
  { id: 'postcard', title: 'Field notes', paper: '#edf2ef', ink: '#2b3e37', accent: '#657b6b', cursive: true, leading: 1.5, left: 72, right: 72, top: 72, sizes: [52, 48, 42], photoGap: 32, fonts: cursiveFonts, family: cursiveFamily },
  { id: 'journal', title: 'Margin', paper: '#f8f8f2', ink: '#28352d', accent: '#657762', leading: 1.55, left: 112, right: 112, top: 120, minimumHeight: 720, topEdge: 8, family: '"Avenir Next", "PingFang SC", sans-serif' },
  { id: 'typewriter', title: 'Typewriter', paper: '#f1f2ed', ink: '#303735', accent: '#68745f', leading: 1.7, left: 104, right: 104, sizes: [62, 54, 48], family: 'Menlo, "SFMono-Regular", "PingFang SC", monospace' },
];
export const SHARE_FORMATS = [
  { id: 'auto', title: 'Fit content', height: 12000 },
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
    blocks: chosen.map(message => ({ ...(message.derived ? {derived:true} : {}), author: message.role === 'assistant' ? message.agent_name || (message.agent_id && message.agent_id !== 'tormie' ? 'Agent' : 'Tormie') : 'You', text: String(message.text ?? message.content ?? '') })) };
}
export function noteDocument(body, { derived = false, date, assets = [], tags = [], captureContext, record, nearby } = {}) {
  const noteTags = Array.isArray(tags) ? [...new Set(tags.map(normalizeTag).filter(Boolean))] : [];
  const location = noteLocation(captureContext)?.label;
  const audio = assets.filter(asset => /^[\w-]+$/.test(asset?.id || '') && /^audio\//i.test(asset.mime_type || asset.mimeType || ''))
    .map(({id})=>({id}));
  const transcript = !derived && record?.meta?.transcript?.text;
  const candidates = record && typeof nearby === 'function' ? () => shareCandidates(nearby(), record).map(({text,date,record})=>({text,date,derived:derivedRecordBody(record)})) : null;
  return { kind: 'note', ...(transcript ? {transcript} : {}), ...(audio.length ? {audio} : {}), ...(candidates ? {candidates} : {}), title: derived ? 'Derived transcript' : 'Note', derived, date, tags: noteTags, ...(location ? { location } : {}), blocks: [{ text: body, images: shareImages(assets) }] };
}
export function defaultShareStyle(document) {
  if (document.blocks.some(block => block.images?.length)) {
    // A caption can use handwriting. An essay with an illustration is still an essay.
    return noteCopyLength(shareProjection(document.blocks[0], true).text) === 'long' ? 'paper' : 'postcard';
  }
  return document.kind === 'note' && visibleLength(document) <= 180 ? 'editorial' : 'paper';
}
function visibleLength(document) {
  return document.blocks.reduce((total, block) =>
    total + Array.from(shareProjection(block, document.kind === 'note').text).length, 0);
}
export function documentText(document) {
  return document.blocks.map(block => (block.author ? block.author + '\n' : '') + block.text).join('\n\n');
}
function shareCount(kind,value,lang='en'){
  const form=new Intl.PluralRules(lang).select(value)==='one'?'One':'Other';
  return translator(lang)('share.'+kind+form,{count:value.toLocaleString(lang)});
}
export function shareMetadata(document, options = {}) {
  const date = document.date ? new Date(document.date) : null, parts = [];
  if (date && Number.isFinite(date.valueOf())) {
    if (options.showsDate) parts.push(date.toLocaleDateString(options.language||'en', { month: 'short', day: 'numeric', year: 'numeric' }));
    if (options.showsTime) parts.push(date.toLocaleTimeString(options.language||'en-GB', { hour: '2-digit', minute: '2-digit', hourCycle:'h23' }));
  }
  if (options.showsLocation && document.location) parts.push(document.location);
  if (options.showsCount) {
    const count = document.kind === 'conversation' ? document.blocks.length : document.count || 1;
    const noun = document.kind === 'conversation' ? 'message' : 'record';
    parts.push(shareCount(noun,count,options.language));
  }
  return parts.join('   ');
}
export function shareTemplate(styleID, font = 'theme') {
  const style = SHARE_STYLES.find(style => style.id === styleID) || SHARE_STYLES[0];
  const fonts = {
    serif: { fonts: SHARE_STYLES[1].fonts, family: SHARE_STYLES[1].family },
    sans: { fonts: [], family: '-apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif' },
    mono: { fonts: [], family: SHARE_STYLES[7].family },
    cursive: { fonts: cursiveFonts, family: cursiveFamily },
  };
  return { ...style, ...fonts[font] };
}
export function shareFooterHeight(options = {}) {
  return options.showsName || options.showsNotes || options.showsDays ? 300 : options.showsSignature !== false || options.showsDate || options.showsTime || options.showsCount || options.showsLocation ? 180 : 96;
}
export function cardSettings(options = {}, document) {
  const style = shareTemplate(options.style, options.font);
  const format = SHARE_FORMATS.find(format => format.id === options.format) || SHARE_FORMATS[0];
  const length = document ? visibleLength(document) : 200;
  const sizes = style.sizes || [64, 56, 48];
  const automaticSize = sizes[length <= 56 ? 0 : length <= 180 ? 1 : 2];
  const fontSize = options.autoSize === false || Number(options.textSize) > 0 ? Math.max(32, Math.min(72, Number(options.textSize) || 48)) : automaticSize;
  const family = style.family || (style.serif ? '"Songti SC", "Noto Serif CJK SC", Georgia, serif' : '-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif');
  const footerHeight = shareFooterHeight(options);
  return { style, format, footerHeight, fontSize, alignment: ['center', 'right'].includes(options.alignment) ? options.alignment : 'left', font: `${fontSize}px ${family}`, lineHeight: Math.ceil(fontSize * style.leading), width: 1080, height: format.height, left: style.left || 90, top: style.top || 96, bottom: format.height - footerHeight, contentWidth: 1080 - (style.left || 90) - (style.right || 90) };
}
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const chineseWords = new Intl.Segmenter('zh', { granularity: 'word' });
const closing = /^[，。！？；：、）】》」』〉〕］｝,.!?;:%…]/u;
const opening = /[（【《「『〈〔［｛]$/u;
const eastAsian = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}，。！？；：、）】》」』〉〕］｝]/u;
const breakableSpace = /^[ \t\u3000]$/u;

function canBreakBetween(before, after) {
  return !opening.test(before) && !closing.test(after) && !/\s/u.test(after)
    && (breakableSpace.test(before) || eastAsian.test(before) || eastAsian.test(after));
}

export function wrapText(text, width, measure, balance = false) {
  const units = Array.from(graphemes.segment(text), item => item.segment), lines = [];
  let offset = 0, start = 0;
  while (offset < units.length) {
    let end = offset, candidate = '', lastBreak = -1;
    while (end < units.length) {
      const next = units[end];
      if (/^[\r\n]+$/.test(next)) { end++; break; }
      // A trailing space can stay in the source without taking up space on the card.
      if (candidate && !breakableSpace.test(next) && measure(candidate + next, start) > width) {
        if (lastBreak > offset) end = lastBreak;
        // Move the preceding character with closing punctuation to the next line.
        while (end > offset + 1 && (closing.test(units[end] || '') || opening.test(units[end - 1] || ''))) end--;
        break;
      }
      candidate += next; end++;
      if (canBreakBetween(next, units[end] || '')) lastBreak = end;
    }
    if (end === offset) end++;
    const raw = units.slice(offset, end).join('');
    lines.push({ raw, text: raw.replace(/[ \t\u3000\r\n]+$/u, '') }); offset = end;
    start += raw.length;
  }
  if (!lines.length || /[\r\n]$/.test(text)) lines.push({ raw: '', text: '' });
  // Two-line leads and short quotations benefit from a deliberate phrase
  // break. Measure both halves in the actual font and retain every source byte.
  if (balance && lines.length === 2 && units.length <= 100 && /\p{Script=Han}/u.test(text) && !/[\r\n]/.test(text)) {
    const breaks = new Set(Array.from(chineseWords.segment(text), part => part.index));
    let best = Infinity;
    for (let i = 1; i < units.length; i++) {
      if (!canBreakBetween(units[i - 1], units[i])) continue;
      const a = units.slice(0, i).join(''), b = units.slice(i).join('');
      const left = measure(a.trimEnd(), 0), right = measure(b.trimEnd(), a.length);
      if (!left || !right || Math.max(left, right) > width) continue;
      // Prefer whole words over exact symmetry and a comma over a mid-clause
      // split. Keep a fallback for a word wider than the entire line.
      const cost = Math.abs(left - right) + (breaks.has(a.length) ? 0 : width)
        - (/[，、。？！：；]$/.test(a) ? .48 * width : 0);
      if (cost >= best) continue;
      best = cost;
      lines[0] = { raw: a, text: a.trimEnd() };
      lines[1] = { raw: b, text: b.trimEnd() };
    }
    if (best !== Infinity) return lines;
  }
  // Rebalance short Chinese paragraph endings at a valid break that still fits.
  start = 0;
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i], previous = lines[i - 1];
    start += previous.raw.length;
    if (i < lines.length - 1 && !/[\r\n]$/u.test(line.raw)) continue;
    const tail = Array.from(graphemes.segment(line.text), item => item.segment);
    if (!/[\p{Script=Han}]/u.test(line.text) || tail.length > 3 || !line.text.trim() || /[\r\n]$/.test(previous.raw)) continue;
    const prior = Array.from(graphemes.segment(previous.raw), item => item.segment);
    const limit = Math.floor(prior.length / 2);
    for (let count = Math.min(5 - tail.length, limit); count > 0 && count <= limit; count++) {
      const end = prior.length - count;
      if (!canBreakBetween(prior[end - 1], prior[end])) continue;
      const moved = prior.slice(end).join('');
      if (measure(moved + line.text, start - moved.length) > width) break;
      start -= moved.length;
      previous.raw = prior.slice(0, end).join('');
      previous.text = previous.raw.replace(/[ \t\u3000]+$/u, '');
      line.raw = moved + line.raw;
      line.text = moved + line.text;
      break;
    }
  }
  return lines;
}
// A note can store a list marker and its body on separate source lines.
// Keep the authored bytes for copy text and only compose them for the image.
function wrapCardText(text, geometry, measure) {
  const marker = /^([ \t]{0,3}[0-9]{1,4}[.)．、])([ \t]+|(?=\p{Script=Han})|(?=[\r\n]|$))/u;
  const sourceLines = text.split(/(?<=\n)|(?<=\r)(?!\n)/u);
  const lines = [];
  for (let index = 0; index < sourceLines.length; index++) {
    const source = sourceLines[index];
    const match = marker.exec(source);
    let prefix = '', originalPrefix = '', body = source;
    if (match) {
      const rest = source.slice(match[0].length);
      const next = sourceLines[index + 1];
      if (rest.trim()) {
        prefix = match[1] + ' ';
        originalPrefix = match[0];
        body = rest;
      } else if (next?.trim() && !marker.test(next)) {
        prefix = match[1] + ' ';
        const textStart = next.search(/[^ \t]/u);
        originalPrefix = source + next.slice(0, textStart);
        body = next.slice(textStart);
        index++;
      }
    }
    const indent = measure(prefix);
    const wrapped = wrapText(body, geometry.contentWidth - indent, measure, !prefix && sourceLines.length === 1 && text.length <= 56);
    if (index < sourceLines.length - 1 && /[\r\n]$/u.test(body)) wrapped.pop();
    if (prefix) {
      wrapped[0].raw = originalPrefix + wrapped[0].raw;
      wrapped[0].text = prefix + wrapped[0].text;
      if (geometry.alignment === 'left') {
        for (const line of wrapped.slice(1)) if (line.raw) line.indent = indent;
      }
    }
    for (const line of wrapped) lines.push(line);
  }
  return lines;
}
export const shareTagFont = geometry => geometry.font.replace(/^\d+px/, '26px');

export function automaticPhotoLayout(block) {
  return noteCopyLength(shareProjection(block, true).text) === 'long' ? 'stack' : 'grid';
}

function sharePhotoRows(block, options, geometry) {
  if (options.includesImages === false || !block.images?.length) return [];
  const available = block.images.filter(image => !image.excluded && (image.bitmap || image.number));
  const layout = options.photoLayout && options.photoLayout !== 'auto' ? options.photoLayout : automaticPhotoLayout(block);
  const gap = 24;
  const maximumHeight = geometry.bottom - geometry.top;
  const ratio = image => (image.width || 4) / (image.height || 3);
  const rows = [];
  for (let index = 0; index < available.length; index++) {
    const first = available[index], next = available[index + 1];
    const firstRatio = ratio(first), nextRatio = next ? ratio(next) : 0;
    const pairHeight = (geometry.contentWidth - gap) / (firstRatio + nextRatio);
    // An odd album opens with a full-width photograph. Do not strand a little
    // half-row at the end or enlarge a panorama to match a portrait.
    if (layout === 'grid' && next && (available.length - index) % 2 === 0 &&
        Math.max(firstRatio, nextRatio) <= 2 * Math.min(firstRatio, nextRatio) && pairHeight >= 148) {
      rows.push({ photos: [first, next], ratios: [firstRatio, nextRatio], height: Math.min(maximumHeight, pairHeight), gap });
      index++;
    } else {
      rows.push({ photos: [first], ratios: [firstRatio], height: Math.min(maximumHeight, geometry.contentWidth / firstRatio), gap });
    }
  }
  return rows;
}

export function layoutCards(document, options = {}, measure, measureTag) {
  const grouped = ['carousel','book','poster'].includes(options.edition);
  if ((grouped || options.wave) && (!options.format || options.format === 'auto')) options = {...options,format:'portrait'};
  const geometry = cardSettings(options, document);
  if (options.wave) geometry.top += 216;
  if (document.span != null) geometry.top += 162;
  const columns = document.arrangement === 'columns' && document.blocks.length === 2;
  const columnWidth = Math.floor((geometry.contentWidth - 60)/2);
  if (columns) geometry.contentWidth = columnWidth;
  if (columns || grouped) geometry.fontSize = Math.min(geometry.fontSize,columns ? 44 : 56);
  geometry.font = geometry.font.replace(/^\d+px/,geometry.fontSize+'px');
  geometry.lineHeight = Math.ceil(geometry.fontSize * geometry.style.leading);
  const plainMeasure = value => measure(value, geometry.font);
  const measuredBlocks = document.blocks.map(block => {
    const isNote = document.kind === 'note';
    if (block.emphasis) {
      const size = block.emphasis === 'large' ? Math.min(86,geometry.fontSize*1.28) : geometry.fontSize;
      const font = (block.emphasis === 'bold' ? 'bold ' : '') + geometry.font.replace(/^\d+px/, size+'px');
      return wrapText(shareProjection(block,isNote).text,geometry.contentWidth,value=>measure(value,font),true)
        .map(line=>({...line, emphasis:block.emphasis, font, height:Math.ceil(size*1.58)}));
    }
    const { rows } = shareProjection(block, isNote);
    if (rows) return wrapShareRows(rows, geometry, measure, wrapText);
    const lines = isNote ? wrapCardText(block.text, geometry, plainMeasure) : wrapText(block.text, geometry.contentWidth, plainMeasure);
    return lines.map(line => ({ ...line, height: line.text ? geometry.lineHeight : Math.round(geometry.fontSize * .56) }));
  });
  // A long comparison falls back to stacked reading instead of clipping either column.
  if (columns && (document.blocks.some(b=>b.images?.length) || measuredBlocks.some(lines=>
      lines.reduce((n,l)=>n+l.height+(l.gap||0),60) > geometry.bottom-geometry.top))) {
    return layoutCards({...document,arrangement:'stacked'},options,measure,measureTag);
  }
  const pages = [];
  let current, y;
  const fresh = () => { current = { lines: [], labels: [], images: [], tags: [], geometry }; y = geometry.top; };
  const occupied = () => current.lines.length || current.images.length || current.tags.length;
  const nextPage = () => { if (occupied()) pages.push(current); fresh(); };
  fresh();
  document.blocks.forEach((block, blockIndex) => {
    if (columns) y = geometry.top;
    else if (block.startPage) nextPage();
    if(grouped && document.count>1 && block.author && !columns)nextPage();
    const dx = columns ? blockIndex * (columnWidth+60) : 0;
    const rows = sharePhotoRows(block, options, geometry);
    const figurePages = grouped && options.photoLayout==='auto' && rows.length>1 && block.text.length>200;
    const hasCaption = rows.length && document.kind === 'note' ? block.text.trim() : block.text;
    const lines = hasCaption || block.author ? measuredBlocks[blockIndex] : [];
    // Empty lines should never become a separate caption sheet. Attach the
    // trailing raw bytes to the last painted line for source reconstruction.
    if (rows.length && options.photoLayout === 'pages' && document.kind === 'note' && lines.length) {
      const last = lines.findLastIndex(line => line.text.trim() || line.rule);
      if (last >= 0 && last + 1 < lines.length) lines[last].raw += lines.splice(last + 1).map(line => line.raw).join('');
    }
    const label = block.author || (document.derived ? document.title || 'Derived transcript' : '');
    const labelHeight = label && lines.length ? 52 : 0;
    const photoGap = geometry.style.photoGap || 40;
    const placeRow = (row, height = row.height) => {
      if (y + height > geometry.bottom) nextPage();
      const widths = row.ratios.map(ratio => Math.max(1, Math.floor(ratio * height)));
      const spare = Math.max(0, geometry.contentWidth - widths.reduce((sum, width) => sum + width, 0) - row.gap * (widths.length - 1));
      // A constrained image is optically centered independently of text alignment.
      let x = geometry.left + Math.floor(spare / 2);
      row.photos.forEach((image, index) => {
        current.images.push({ ...image, x, y, width: widths[index], height });
        x += widths[index] + row.gap;
      });
      y += height + row.gap;
    };
    // Lead with one photo row only when its caption can stay on the page.
    if (options.photoLayout !== 'pages' && rows.length && lines.length && document.kind === 'note' && noteCopyLength(shareProjection(block, true).text) === 'short') {
      const captionHeight = lines.reduce((sum, line) => sum + line.height + (line.gap || 0), 0);
      const available = geometry.bottom - y - captionHeight - labelHeight - photoGap;
      const height = Math.min(rows[0].height, available);
      if (height >= rows[0].height * 0.67) {
        placeRow(rows.shift(), height);
        y += photoGap - 24;
      }
    }
    const required = i => {
      const line = lines[i], next = lines[i + 1];
      // Keep a heading with at least one following line, when space permits.
      return line.height + (line.heading && next ? (next.gap || 0) + next.height : 0);
    };
    if (lines.length && y + labelHeight + required(0) > geometry.bottom) nextPage();
    if (labelHeight) { current.labels.push({ text: label, y, dx }); y += labelHeight; }
    for (const [i, line] of lines.entries()) {
      const newSection = grouped && line.heading && y > geometry.top + (geometry.bottom-geometry.top)*.56;
      const avoidOrphan = grouped && lines.length > 2 && i === lines.length-2 &&
        y+line.height+lines[i+1].height+(lines[i+1].gap||0)>geometry.bottom;
      if (newSection || avoidOrphan || y + (line.gap || 0) + required(i) > geometry.bottom) {
        nextPage();
        if (block.author) { current.labels.push({ text: block.author + ', continued', y }); y += 52; }
      } else y += line.gap || 0;
      current.lines.push({ ...line, block: blockIndex, y, dx }); y += line.height;
    }
    if (rows.length && lines.length) y += photoGap;
    for (const row of rows) {
      if (options.photoLayout === 'pages'||figurePages) nextPage();
      placeRow(row);
    }
    if (lines.length) y += geometry.lineHeight * 0.55;
  });
  if (document.kind === 'note' && options.tags?.length) {
    const accepted = new Set(document.tags);
    const tagMeasure = measureTag || (text => measure(text) * 26 / geometry.fontSize);
    const gap = 12, pad = 17, leading = 33;
    let row = [], width = 0, height = 0;
    function placeRow() {
      if (!row.length) return;
      if (y + height > geometry.bottom) nextPage();
      const spare = geometry.contentWidth - width;
      let x = geometry.left + (geometry.alignment === 'center' ? spare / 2 : geometry.alignment === 'right' ? spare : 0);
      for (const tag of row) {
        current.tags.push({ ...tag, x, y });
        x += tag.width + gap;
      }
      y += height + gap;
      row = []; width = 0; height = 0;
    }
    for (const title of new Set(options.tags)) {
      if (!accepted.has(title)) continue;
      const lines = wrapText(title, geometry.contentWidth - pad * 2, tagMeasure).map(line => line.text);
      const tagWidth = Math.min(geometry.contentWidth, Math.ceil(Math.max(...lines.map(tagMeasure))) + pad * 2);
      if (width + gap + tagWidth > geometry.contentWidth) placeRow();
      const tagHeight = lines.length * leading + 14;
      width += (row.length ? gap : 0) + tagWidth;
      height = Math.max(height, tagHeight);
      row.push({ lines, width: tagWidth, height: tagHeight, pad, leading });
    }
    placeRow();
  }
  if (occupied()) pages.push(current);
  for (const page of pages) {
    const bottom = Math.max(geometry.top, ...page.lines.map(l => l.y + l.height), ...page.images.map(i => i.y + i.height), ...page.tags.map(tag => tag.y + tag.height));
    const fittedHeight = Math.ceil((bottom + geometry.footerHeight) / 2) * 2;
    const height = geometry.format.id === 'auto'
      ? Math.min(geometry.height, Math.max(page.images.length ? 720 : geometry.style.minimumHeight ?? 1080, fittedHeight))
      : geometry.height;
    page.geometry = { ...geometry, height, bottom: height - geometry.footerHeight };
    if (page.images.length && !page.lines.length && !page.tags.length) {
      const offset = Math.max(0, (page.geometry.bottom - bottom) / 2);
      for (const image of page.images) image.y += offset;
    }
    if (pages.length === 1 && !page.images.length && document.blocks.length === 1 && !page.labels.length) {
      const offset = Math.max(0, (page.geometry.bottom - bottom) / 2);
      for (const line of page.lines) line.y += offset;
      for (const tag of page.tags) tag.y += offset;
    }
  }
  if (columns) for (const page of pages) {
    page.columnWidth = columnWidth;
    page.geometry.contentWidth = columnWidth*2+60;
  }
  if (options.wave && !pages.length) pages.push(current);
  if (['book','poster'].includes(options.edition) && pages.length) {
    const visible = document.blocks.flatMap(block=>shareProjection(block,document.kind==='note').text.split(/\r?\n/))
      .map(s=>s.trim()).filter(Boolean);
    function divider(title,kicker,cover) {
      const size = cover && options.edition==='poster' ? 66 : 78, font = geometry.font.replace(/^\d+px/,size+'px');
      const maxLines = Math.min(options.edition==='poster'?2:5,Math.floor((geometry.bottom-geometry.top-112)/110));
      const wrapped = wrapText(title,geometry.contentWidth,v=>measure(v,font),true);
      const lines = wrapped.slice(0,maxLines).map((line,i)=>({...line, font, height:110, y:geometry.top + 100+i*110}));
      if (lines.length && lines.length < wrapped.length) {
        const last=lines.at(-1);
        last.text=Array.from(last.text).slice(0,-2).join('')+'…';
      }
      const figures = cover ? visible.filter(v=>/^[-•*· ]*\d/.test(v) && v.length<36 && v!==title).slice(0,3) : [];
      return {geometry,lines,images:[],tags:[],labels:[],divider:{cover,kicker,figures}};
    }
    pages.unshift(divider(options.cover || visible[0] || document.title, options.bookTitle, true));
    if (options.edition === 'book') pages.push(divider(visible.at(-1) || document.title, options.bookEnd, false));
  }
  return pages;
}

// Calendar dates, not elapsed 24-hour periods: DST must not change the count.
export function shareJourney(stats, options = {}, timeZone) {
  if (!stats || !Number.isSafeInteger(stats.total) || stats.total < 0) return '';
  const parts = [];
  if (options.showsNotes) parts.push(shareCount('note',stats.total,options.language));
  const first = stats.first_captured_at ? new Date(stats.first_captured_at) : null;
  const end = stats.as_of ? new Date(stats.as_of) : null;
  if (options.showsDays && stats.total > 0 && first && end && Number.isFinite(first.valueOf()) && Number.isFinite(end.valueOf()) && first <= end) {
    const formatter = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric' });
    const day = date => { const values = Object.fromEntries(formatter.formatToParts(date).map(p => [p.type, p.value])); return Date.UTC(+values.year, +values.month - 1, +values.day); };
    const days = Math.round((day(end) - day(first)) / 86400000) + 1;
    parts.push(shareCount('day',days,options.language));
  }
  return parts.join(' · ');
}
export function shareFooterLayout(styleID) {
  return ['editorial', 'midnight', 'terracotta'].includes(styleID) ? 'center'
    : ['botanical', 'journal', 'typewriter'].includes(styleID) ? 'left' : 'split';
}
export function shareDisplayName(value) {
  return Array.from(graphemes.segment(String(value || '').replace(/[\r\n\t]+/g, ' ').trim()), item => item.segment).slice(0, 40).join('');
}
