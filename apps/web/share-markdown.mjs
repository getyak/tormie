import { markdownTokens } from './workspace-markdown.mjs';

// Only visible content enters the drawing instructions. In particular, a
// Markdown destination is neither a selected attachment nor a request to fetch.
const marks = { strong: 'bold', em: 'italic', s: 'strike', a: 'link' };
function inlineRuns(children, row, newLine) {
  const stack = [{}];
  for (const token of children) {
    const active = stack.at(-1);
    const mark = marks[token.tag];
    if (mark && token.nesting) {
      if (token.nesting > 0) stack.push({ ...active, [mark]: true });
      else stack.pop();
    } else if (token.type === 'hardbreak' || token.type === 'softbreak') {
      row = newLine();
    } else if (token.type === 'html_inline' && token.meta?.checked != null) {
      row.marker = token.meta.checked ? '☑ ' : '☐ ';
    } else if (token.type === 'image') {
      const alt = token.children?.map(child => child.content).join('') || token.content || 'attachment';
      row.runs.push({ ...active, text: 'Image: ' + alt });
    } else if (token.content) {
      row.runs.push({ ...active, text: token.content, code: token.type === 'code_inline' });
    }
  }
}

// Keep the literal path for plain text and the note writer's loose CJK
// numbering (including a number on a line of its own).
function hasFormatting(tokens) {
  return tokens.some(token => ['heading_open', 'blockquote_open', 'bullet_list_open', 'fence', 'code_block', 'hr', 'table_open'].includes(token.type)
    || token.type === 'inline' && token.children.some(child => !['text', 'softbreak', 'hardbreak'].includes(child.type) || child.markup));
}

// Some imported notes put the number on a separate line or omit the space
// before Chinese. Keep that convention when another line uses Markdown.
function joinNoteNumbers(rows) {
  const marker = /^([0-9]{1,4}[.)．、])(?:[ \t]+|(?=\p{Script=Han})|$)/u;
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i], first = row.runs[0];
    if (row.code || row.table || row.heading || row.quote || first?.code) continue;
    if (!row.marker && first) {
      const match = marker.exec(first.text);
      if (!match) continue;
      row.marker = match[1] + ' ';
      first.text = first.text.slice(match[0].length);
      if (!first.text) row.runs.shift();
    }
    if (!/^\d/.test(row.marker) || row.runs.length) continue;
    const next = rows[i + 1];
    if (next?.line === row.line + 1 && !next.marker && !next.heading && !next.code && !next.quote && !next.table) {
      row.runs = next.runs;
      rows.splice(i + 1, 1);
    } else row.marker = row.marker.trimEnd();
  }
}

// A short introduction followed by a list is common in pasted notes. Keep
// this treatment local to the drawing projection. Never decorate chat replies,
// prose ending in a colon, or numbers inside code, dates or links.
function structureLists(rows) {
  const plain = row => !row.marker && !row.quote && !row.table && !row.code && !row.heading &&
    row.runs.length === 1 && !row.runs[0].code && !row.runs[0].link;
  let sections = 0;
  for (const [index, row] of rows.entries()) {
    if (plain(row) && rows[index + 1]?.marker && /^.{1,36}[:：]$/u.test(row.runs[0].text)) {
      row.heading = 2;
      row.section = true;
      sections++;
    }
    if (row.marker !== '• ' || row.quote || row.code) continue;
    const [first] = row.runs;
    if (!first || first.code || first.link || first.bold) continue;
    if (/^\d+\s*[年月日]/u.test(first.text)) continue;
    const value = /^\d+(?:,\d{3})*(?:\.\d+)?[%％]?(?=\s|[\p{Script=Han}])/u.exec(first.text)?.[0];
    if (!value) continue;
    row.runs.splice(0, 1, { ...first, text: value, metric: true }, { ...first, text: first.text.slice(value.length) });
  }
  const first = rows[0];
  if (sections && plain(first) && rows[1].line > first.line + 1 && first.runs[0].text.length <= 52) first.heading = 1;
}

function shareRows(text, isNote) {
  const tokens = markdownTokens(text, { isNote });
  const pastedList = isNote && (text.match(/^[•·]/gmu)?.length || 0) >= 2;
  if (!pastedList && !hasFormatting(tokens)) return null;
  const rows = [], items = [];
  let heading = 0, quote = 0, tableRow, header = false;
  function add(line, options = {}) {
    const item = items.at(-1);
    const row = { line, runs: [], heading, quote, depth: items.length, marker: item?.marker || '', ...options };
    if (item) item.marker = '';
    rows.push(row);
    return row;
  }
  for (const token of tokens) {
    const start = token.map?.[0];
    switch (token.type) {
      case 'heading_open': heading = Number(token.tag.slice(1)); break;
      case 'heading_close': heading = 0; break;
      case 'blockquote_open': quote++; break;
      case 'blockquote_close': quote--; break;
      case 'list_item_open':
        items.push({ line: start, marker: token.info ? token.info + token.markup + ' ' : '• ' });
        break;
      case 'list_item_close':
        if (items.at(-1).marker) add(items.at(-1).line);
        items.pop();
        break;
      case 'hr': add(start, { rule: true }); break;
      case 'fence':
      case 'code_block': {
        const first = start + Number(token.type === 'fence');
        token.content.replace(/\n$/, '').split('\n').forEach((value, i) => {
          add(first + i, { code: true }).runs.push({ text: value, code: true });
        });
        break;
      }
      case 'thead_open': header = true; break;
      case 'thead_close': header = false; break;
      case 'tr_open': tableRow = add(start, { table: true }); break;
      case 'tr_close': tableRow = null; break;
      case 'inline': {
        // Table rows flow at card width instead of clipping wide columns.
        if (tableRow?.runs.length) tableRow.runs.push({ text: '   ·   ' });
        const from = tableRow?.runs.length || 0;
        let line = start;
        inlineRuns(token.children, tableRow || add(line), () => add(++line));
        if (header) for (const run of tableRow.runs.slice(from)) run.bold = true;
        break;
      }
    }
  }
  if (!rows.length) return null;
  if (isNote) {
    if (pastedList) {
      for (const row of rows) {
        const first = row.runs[0];
        if (row.code || row.quote || row.marker || row.table || row.heading || !first || first.code || first.link) continue;
        const content = first.text.replace(/^[•·][ \t]*/u, '');
        if (content === first.text) continue;
        row.marker = '• ';
        first.text = content;
      }
    }
    joinNoteNumbers(rows);
    structureLists(rows);
  }
  // A standalone bold opening is a common note title. Bold words inside a
  // sentence keep their normal size, as does a single-line quotation.
  const first = rows[0];
  if (isNote && rows.length > 1 && !first.marker && !first.depth && !first.quote && !first.table && !first.heading &&
      first.runs.length && first.runs.every(run => run.bold)) first.heading = 1;

  // Source maps retain the exact input, including CRLF, syntax and blank lines,
  // independently of the glyphs that occupy a given card.
  const source = text.split(/(?<=\n)|(?<=\r)(?!\n)/u);
  let cursor = 0;
  for (const [index, row] of rows.entries()) {
    const end = Math.max(cursor, rows[index + 1]?.line ?? source.length);
    row.raw = source.slice(cursor, end).join('');
    cursor = end;
    const previous = rows[index - 1];
    row.space = previous && (row.line > previous.line + 1 || row.heading || previous.heading ||
      (!row.marker && !row.depth && previous.marker) ||
      !!row.quote !== !!previous.quote || !!row.code !== !!previous.code);
  }
  return rows;
}

// The note draft owns its projection. Theme, size and alignment changes can
// reuse it, and no per-account copy of the original is persisted.
const projections = new WeakMap();
export function shareProjection(block, isNote) {
  const cached = projections.get(block);
  if (cached && cached.source === block.text && cached.isNote === isNote) return cached;
  const rows = shareRows(block.text, isNote);
  const words = row => row.marker + row.runs.map(run => run.text).join('');
  const title = rows?.[0].heading ? words(rows[0]) : '';
  const text = rows ? rows.map(words).join('\n') : block.text;
  const result = { source: block.text, isNote, rows, title, text };
  projections.set(block, result);
  return result;
}

// The same run fonts and advances are used for line breaks and painting.
// Offsets are UTF-16 indices (String.slice), while wrapText chooses boundaries
// only between complete graphemes, including during Chinese tail balancing.
export function wrapShareRows(rows, geometry, measure, wrapText) {
  const { fontSize, contentWidth, alignment } = geometry;
  const lines = [];
  for (const row of rows) {
    const scale = row.heading ? [1, 1.42, 1.2, 1.1][row.heading] || 1
      : row.code || row.table ? .88 : row.quote ? .95 : 1;
    const size = Math.round(fontSize * scale);
    const font = geometry.font.replace(/^\d+px/, size + 'px');
    const indent = Math.min(contentWidth * .3, Math.round(size * (.6 * Math.min(2, row.quote) + .75 * Math.max(0, row.depth - 1))));
    const markerWidth = measure(row.marker, font);
    const width = contentWidth - indent - markerWidth;
    let text = '';
    const spans = row.runs.map(run => {
      const start = text.length;
      text += run.text;
      const face = run.code ? Math.round(size * (row.code ? 1 : .9)) + 'px Menlo, "PingFang SC", monospace' : font;
      return { ...run, start, end: text.length, font: (run.italic ? 'italic ' : '') + (row.heading || run.bold || run.metric ? '700 ' : '') + face };
    });
    let first = 0;
    function advance(value, start, output) {
      const end = start + value.length;
      let total = 0;
      while (first > 0 && spans[first - 1].end > start) first--;
      while (first < spans.length && spans[first].end <= start) first++;
      for (let i = first; i < spans.length && spans[i].start < end; i++) {
        const span = spans[i];
        const part = text.slice(Math.max(span.start, start), Math.min(span.end, end));
        const width = measure(part, span.font);
        if (output) output.push({ ...span, text: part, width });
        total += width;
      }
      return total;
    }
    const wrapped = wrapText(text, width, advance, !!row.heading);
    let offset = 0;
    for (const [i, line] of wrapped.entries()) {
      const marker = i ? '' : row.marker;
      const runs = marker ? [{ text: marker, width: markerWidth, font, marker: true }] : [];
      const lineWidth = advance(line.text, offset, runs) + (marker ? markerWidth : 0);
      const hanging = i && alignment === 'left' ? markerWidth : 0;
      const height = Math.ceil(size * (row.rule ? .65 : row.heading ? 1.35 : row.code ? 1.45 : geometry.style.leading));
      lines.push({
        text: marker + line.text, raw: i ? '' : row.raw, runs, size, height,
        width: lineWidth, indent: indent + hanging, quote: row.quote, rule: row.rule,
        heading: row.heading, section: !i && row.section, code: row.code,
        gap: !i && row.space ? Math.round(fontSize * (row.section ? 1.12 : row.heading ? .8 : .56)) : 0,
      });
      offset += line.raw.length;
    }
  }
  return lines;
}
