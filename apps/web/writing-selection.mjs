import {icon} from './desktop-icons.mjs';
import {activeTranslator} from './interface-language.mjs';

// The floating bar only offers Markdown-native formatting. Raw HTML such as
// <u> would force a saved note back into source mode, so it stays out.
export const selectionTools = [
  ['Bold', 'bold', 'bold'],
  ['Italic', 'italic', 'italic'],
  ['Strikethrough', 'strikethrough', 'strike'],
  ['Bulleted list', 'bulletList', 'list'],
  ['Numbered list', 'numberedList', 'ordered'],
  ['Quote', 'quote', 'quote'],
  ['Add a tag', 'hash', 'tag']
];

export const inlineMarkers = {bold: '**', italic: '*', strike: '~~'};

const HIGHLIGHT = 'tormie-writing-selection';
// Typography and box metrics that decide where a source line wraps.
const MIRROR_PROPERTIES = ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'lineHeight', 'letterSpacing', 'wordSpacing', 'tabSize', 'textAlign', 'textIndent', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'boxSizing'];
// What the live editor renders each action as, for the pressed state.
const LIVE_MARKERS = {bold: 'strong, b', italic: 'em, i', strike: 's, del, strike', list: 'ul', ordered: 'ol', quote: 'blockquote'};

/** Selected source offsets per line, never including the newline itself. */
export function lineRanges(value, start, end) {
  const ranges = [];
  let from = 0;
  for (const line of String(value).split('\n')) {
    const to = from + line.length;
    const first = Math.max(from, start), last = Math.min(to, end);
    if (last > first) ranges.push([first, last]);
    from = to + 1;
  }
  return ranges;
}

export function unionRect(rects) {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const rect of rects) {
    if (!rect || (!rect.width && !rect.height)) continue;
    left = Math.min(left, rect.left); top = Math.min(top, rect.top);
    right = Math.max(right, rect.right); bottom = Math.max(bottom, rect.bottom);
  }
  if (left === Infinity) return null;
  return {left, top, right, bottom, width: right - left, height: bottom - top};
}

/**
 * The bar belongs to the first selected line: it centers on that line's text
 * and clears the whole selection vertically. A block box never anchors it.
 */
export function anchorRect(rects) {
  const usable = rects.filter(rect => rect && (rect.width || rect.height)).sort((one, other) => one.top - other.top);
  const union = unionRect(usable);
  if (!union) return null;
  // Every run that still overlaps the first line's band belongs to that line,
  // including inline runs that sit a pixel higher or lower.
  let bottom = usable[0].bottom;
  const first = [];
  for (const rect of usable) {
    if (rect.top >= bottom) break;
    first.push(rect);
    bottom = Math.max(bottom, rect.bottom);
  }
  const line = unionRect(first);
  return {left: line.left, right: line.right, width: line.width, top: union.top, bottom: union.bottom, height: union.height};
}

/**
 * Keep the bar inside the viewport, above the selection when there is room.
 * `bounds` is the editing column: a short first line must not push the bar out
 * of the note it belongs to.
 */
export function placeToolbar(anchor, size, viewport, gap = 10, margin = 8, bounds = null) {
  const width = Math.min(size.width, Math.max(0, viewport.width - margin * 2));
  const low = bounds ? Math.max(margin, bounds.left) : margin;
  const high = bounds ? Math.min(viewport.width - width - margin, bounds.right - width) : viewport.width - width - margin;
  const left = Math.round(Math.min(Math.max(anchor.left + anchor.width / 2 - width / 2, low), Math.max(low, high)));
  const above = anchor.top - gap - size.height;
  const placement = above >= Math.max(margin, viewport.top ?? 0) ? 'above' : 'below';
  const top = placement === 'above' ? above : Math.min(anchor.bottom + gap, Math.max(margin, viewport.height - size.height - margin));
  return {left, top, width, placement};
}

/** Split a range into the text runs it covers, so no block box is measured. */
export function textRanges(range) {
  const doc = range.startContainer.ownerDocument;
  if (range.startContainer === range.endContainer && range.startContainer.nodeType === 3) return [range];
  const root = range.commonAncestorContainer.nodeType === 3 ? range.commonAncestorContainer.parentNode : range.commonAncestorContainer;
  const walker = doc.createTreeWalker(root, 4 /* SHOW_TEXT */);
  const parts = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!range.intersectsNode(node)) continue;
    const from = node === range.startContainer ? range.startOffset : 0;
    const to = node === range.endContainer ? range.endOffset : node.data.length;
    if (to <= from) continue;
    const part = doc.createRange();
    part.setStart(node, from);
    part.setEnd(node, to);
    parts.push(part);
  }
  return parts;
}

/** True when the exact selection already sits inside the marker pair. */
export function inlineWrapped(value, start, end, marker) {
  const size = marker.length;
  return value.slice(start - size, start) === marker && value.slice(end, end + size) === marker
    // A longer run of the same character belongs to a different marker.
    && value[start - size - 1] !== marker[0] && value[end + size] !== marker[0];
}

const BLOCK_MARKERS = {
  list: line => /^(?<indent>[ \t]*)[-*+][ \t]+/.exec(line),
  ordered: line => /^(?<indent>[ \t]*)\d{1,9}[.)][ \t]+/.exec(line),
  quote: line => /^(?<indent>[ \t]*)>[ \t]?/.exec(line)
};
// Any existing block marker, so switching a list to a quote replaces it
// instead of stacking one marker on top of another.
const ANY_BLOCK = /^(?<indent>[ \t]*)(?:[-*+][ \t]+|\d{1,9}[.)][ \t]+|>[ \t]?)/;
const blockPrefix = (kind, index, rest) => kind === 'list' ? '- ' : kind === 'ordered' ? (index + 1) + '. ' : rest ? '> ' : '>';

/** The whole block of lines a selection touches, without its line breaks. */
function blockLines(value, start, end) {
  const from = value.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
  const last = end > start && value[end - 1] === '\n' ? end - 1 : end;
  const newline = value.indexOf('\n', last);
  const to = newline === -1 ? value.length : newline;
  return {from, to, lines: value.slice(from, to).split('\n')};
}

/** True when every touched line already carries the block marker. */
export function blockMarked(value, start, end, kind) {
  const match = BLOCK_MARKERS[kind];
  return !!match && blockLines(value, start, end).lines.every(line => match(line));
}

// Markdown inline styles cannot span separate paragraphs or list items.
function inlineRuns(value, start, end) {
  return lineRanges(value, start, end).flatMap(([from, to]) => {
    const lineStart = value.lastIndexOf('\n', from - 1) + 1;
    const prefix = /^[ \t]*(?:(?:> ?)+)?(?:(?:[-*+]|\d{1,9}[.)]|#{1,6})[ \t]+)?/.exec(value.slice(lineStart))[0];
    const content = Math.max(from, lineStart + prefix.length);
    const text = value.slice(content, to);
    if (!text.trim()) return [];
    return [[content + text.length - text.trimStart().length, content + text.trimEnd().length]];
  });
}

function inlineContent(value, runs, marker) {
  const size = marker.length;
  return runs.map(([first, last]) => {
    // A continuous multiline selection includes markers on its interior lines.
    const candidates = [[first, last], [first + size, last], [first, last - size], [first + size, last - size]];
    return candidates.find(([from, to]) => to > from && inlineWrapped(value, from, to, marker)) ?? [first, last];
  });
}

/** Apply or remove a marker on the selected text of each Markdown line. */
export function toggleInline(value, start, end, marker) {
  const runs = inlineContent(value, inlineRuns(value, start, end), marker);
  if (!runs.length) return null;
  const size = marker.length;
  const applied = !runs.every(([from, to]) => inlineWrapped(value, from, to, marker));
  let text = '', from, to, selectionStart, selectionEnd;
  for (const [first, last] of runs) {
    const wrapped = inlineWrapped(value, first, last, marker);
    const remove = !applied;
    const add = applied && !wrapped;
    const replaceFrom = remove ? first - size : first;
    from ??= replaceFrom;
    text += value.slice(to ?? from, replaceFrom);
    selectionStart ??= from + text.length + (add ? size : 0);
    const selected = value.slice(first, last);
    if (add) text += marker;
    text += selected;
    selectionEnd = from + text.length;
    if (add) text += marker;
    to = remove ? last + size : last;
  }
  return {from, to, text, start: selectionStart, end: selectionEnd, applied};
}

/** Toggle a block marker on every line the selection touches. */
export function toggleBlock(value, start, end, kind) {
  const match = BLOCK_MARKERS[kind];
  if (!match) return null;
  const {from, to, lines} = blockLines(value, start, end);
  const applied = !lines.every(line => match(line));
  const next = lines.map((line, index) => {
    const found = applied ? ANY_BLOCK.exec(line) : match(line);
    const indent = found ? found.groups.indent : /^\s*/.exec(line)[0];
    const rest = line.slice(found ? found[0].length : indent.length);
    return indent + (applied ? blockPrefix(kind, index, rest) : '') + rest;
  });
  const block = next.join('\n');
  return {from, to, text: block, start: from, end: from + block.length, applied};
}

/** Source actions already in effect for the current selection. */
export function sourceFormats(value, start, end) {
  const active = [];
  const runs = inlineRuns(value, start, end);
  for (const [kind, marker] of Object.entries(inlineMarkers)) {
    if (runs.length && inlineContent(value, runs, marker).every(([from, to]) => inlineWrapped(value, from, to, marker))) active.push(kind);
  }
  for (const kind of Object.keys(BLOCK_MARKERS)) if (blockMarked(value, start, end, kind)) active.push(kind);
  return active;
}

// IR includes Markdown delimiters as text nodes. They aren't editable prose
// and mustn't count against a selection's pressed state.
function prose(parts) {
  return parts.filter(part => part.toString().trim() &&
    !part.startContainer.parentElement.closest('.vditor-ir__marker, .vditor-ir__preview, [contenteditable=false]'));
}

// Keep a fully selected link or emphasis together with its surrounding prose.
// Never lift a partial selection or a block into the new inline wrapper.
function inlineUnits(selected, selector) {
  const included = new Set(selected), units = new Set();
  for (const text of selected) {
    if (text.parentElement.closest(selector)) continue;
    let unit = text;
    for (let node = text.parentElement.closest('span.vditor-ir__node'); node; node = node.parentElement.closest('span.vditor-ir__node')) {
      if (node.querySelector(selector)) break;
      const range = document.createRange();
      range.selectNodeContents(node);
      if (!prose(textRanges(range)).every(part => included.has(part.startContainer))) break;
      unit = node;
    }
    units.add(unit);
  }
  return units;
}

// Vditor inserts range.toString() for its inline commands, losing every block
// boundary in the range. Move the selected text in place instead, leaving list
// items, paragraphs and other inline content in their original containers.
export function toggleLiveInline(editor, kind) {
  const field = editor.ir.element, selection = field.ownerDocument.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed || !field.contains(selection.getRangeAt(0).commonAncestorContainer)) return false;
  const range = selection.getRangeAt(0);
  if (range.startContainer === range.endContainer && range.startContainer.nodeType === 3 && !range.toString().includes('\n')) return false;
  const marker = inlineMarkers[kind], selector = LIVE_MARKERS[kind];
  const template = document.createElement('template');
  template.innerHTML = editor.lute.Md2VditorIRDOM(marker + 'x' + marker);
  const wrapper = template.content.querySelector('.vditor-ir__node');
  if (!wrapper?.querySelector(selector)) return true;

  const parts = prose(textRanges(range)).filter(part => !part.startContainer.parentElement.closest('code'));
  const remove = parts.every(part => part.startContainer.parentElement.closest(selector));
  const marks = new Set();
  const selected = [];
  for (const part of parts) {
    const text = part.startContainer, mark = text.parentElement.closest(selector);
    if (mark) marks.add(mark);
    const start = part.startOffset, end = part.endOffset;
    if (end < text.length) text.splitText(end);
    selected.push(start ? text.splitText(start) : text);
  }
  if (!selected.length) return true;
  const first = selected[0], last = selected.at(-1);
  if (remove) {
    for (const mark of marks) {
      const node = mark.parentElement.matches('span.vditor-ir__node') ? mark.parentElement : mark;
      // Split partially selected marks at the two edges of the selection.
      for (const edge of ['before', 'after']) {
        const boundary = edge === 'before' ? first : last;
        if (!mark.contains(boundary)) continue;
        const rest = document.createRange();
        rest.selectNodeContents(mark);
        if (edge === 'before') rest.setEndBefore(boundary);
        else rest.setStartAfter(boundary);
        if (!rest.toString()) continue;
        const copy = node.cloneNode(true);
        (copy.querySelector(selector) || copy).replaceChildren(rest.extractContents());
        node[edge](copy);
      }
      node.replaceWith(...mark.childNodes);
    }
  } else {
    const adjacent = node => node?.matches?.('.vditor-ir__node') && node.querySelector(':scope > :is(' + selector + ')');
    for (const unit of inlineUnits(selected, selector)) {
      // Extend existing emphasis rather than emitting adjacent **...****...**.
      const previous = adjacent(unit.previousSibling), next = adjacent(unit.nextSibling);
      if (previous) {
        previous.append(unit);
        if (next) {
          previous.append(...next.childNodes);
          next.parentElement.remove();
        }
      } else if (next) next.prepend(unit);
      else {
        const copy = wrapper.cloneNode(true);
        unit.before(copy);
        copy.querySelector(selector).replaceChildren(unit);
      }
    }
  }
  selection.setBaseAndExtent(first, 0, last, last.length);
  editor.undo.addToUndoStack(editor);
  return true;
}

/** Keep a format pressed only when it applies to all selected text. */
function liveFormats(parts, field) {
  const nodes = prose(parts).map(part => part.startContainer.parentElement);
  if (!nodes.length) return [];
  return Object.keys(LIVE_MARKERS).filter(kind => nodes.every(node => {
    const mark = node?.closest(LIVE_MARKERS[kind]);
    return mark && field.contains(mark);
  }));
}

/**
 * One quiet selection treatment for both editing surfaces: a tight highlight
 * that follows the text instead of the browser's block band, and a floating
 * bar that offers formatting for exactly what is selected.
 */
export function createWritingSelection({host, input: getInput, source: isSource, tools = selectionTools, onFormat, iconFactory = icon}) {
  const doc = host?.ownerDocument, view = doc?.defaultView;
  // A host without a document of its own (a test double, a detached fragment)
  // gets no selection treatment rather than a broken one.
  if (!doc || !view || typeof doc.createElement !== 'function') return {supported: false, bar: null, refresh() {}, repaint() {}, dispose() {}};
  const supported = !!(globalThis.CSS?.highlights && globalThis.Highlight);
  let mirror, mirrorValue, frame = 0, ranges = [], disposed = false, positioned = false, own = null;

  const tr = activeTranslator();
  const labelKeys = {Bold:'capture.bold', Italic:'desktop.italic', Strikethrough:'desktop.strikethrough', 'Bulleted list':'desktop.bulletedList', 'Numbered list':'desktop.numberedList', Quote:'capture.quote', 'Add a tag':'desktop.addTag'};
  const bar = doc.createElement('div');
  bar.className = 'writing-format-bar';
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', tr('desktop.formatSelection'));
  bar.hidden = true;
  const buttons = tools.map(([raw, symbol, kind]) => {
    const label = labelKeys[raw] ? tr(labelKeys[raw]) : raw;
    const button = doc.createElement('button');
    button.type = 'button';
    button.dataset.writingFormat = kind;
    button.setAttribute('aria-label', label);
    if (kind !== 'tag') button.setAttribute('aria-pressed', 'false');
    button.title = label;
    button.innerHTML = iconFactory(symbol, 18);
    bar.append(button);
    return button;
  });

  function clear() {
    ranges = [];
    if(mirror){mirror.remove();mirror=null;mirrorValue=undefined;}
    // Several editors share one highlight name; only the one that registered
    // the current highlight may remove it.
    if (supported && own && globalThis.CSS.highlights.get(HIGHLIGHT) === own) globalThis.CSS.highlights.delete(HIGHLIGHT);
    own = null;
    delete host.dataset.writingSelection;
    bar.hidden = true;
  }

  function ensureMirror(textarea) {
    if (!mirror) {
      // Desktop surfaces keep this host static; the mirror needs an origin.
      if (view.getComputedStyle(host).position === 'static') {
        host.style.position = 'relative';
        positioned = true;
      }
      mirror = doc.createElement('div');
      mirror.className = 'writing-source-mirror';
      mirror.setAttribute('aria-hidden', 'true');
      host.append(mirror);
    }
    if (mirrorValue !== textarea.value) {
      mirrorValue = textarea.value;
      mirror.replaceChildren(...String(mirrorValue).split('\n').map(line => {
        const row = doc.createElement('div');
        if (line) row.textContent = line;
        else row.append(doc.createElement('br'));
        return row;
      }));
    }
    const style = view.getComputedStyle(textarea);
    for (const property of MIRROR_PROPERTIES) mirror.style[property] = style[property];
    const box = textarea.getBoundingClientRect(), origin = host.getBoundingClientRect();
    // Absolute positioning starts inside the editor's border, including in annotations.
    mirror.style.left = (box.left - origin.left - host.clientLeft + host.scrollLeft) + 'px';
    mirror.style.top = (box.top - origin.top - host.clientTop + host.scrollTop) + 'px';
    mirror.style.width = box.width + 'px';
    mirror.style.height = box.height + 'px';
    mirror.scrollTop = textarea.scrollTop;
  }

  function sourceRanges(textarea) {
    ensureMirror(textarea);
    const rows = [...mirror.children], value = textarea.value;
    const starts = [];
    for (let at = 0, lines = value.split('\n'), index = 0; index < lines.length; index++) {
      starts.push(at);
      at += lines[index].length + 1;
    }
    const built = [];
    let index = 0;
    for (const [from, to] of lineRanges(value, textarea.selectionStart, textarea.selectionEnd)) {
      while (index + 1 < starts.length && starts[index + 1] <= from) index++;
      const row = rows[index], text = row?.firstChild, base = starts[index];
      if (!row || text?.nodeType !== 3) continue;
      const range = doc.createRange();
      range.setStart(text, Math.max(0, from - base));
      range.setEnd(text, Math.min(text.data.length, to - base));
      built.push(range);
    }
    return built;
  }

  function pressed(active) {
    for (const button of buttons) {
      if (button.hasAttribute('aria-pressed')) button.setAttribute('aria-pressed', String(active.includes(button.dataset.writingFormat)));
    }
  }

  // Empty paragraphs created by Return have no text range for the caret.
  // Keep its coordinates on the host, outside the Markdown and undo snapshots.
  function blankLine(field) {
    const selection = doc.getSelection();
    const line = selection?.anchorNode;
    if (!selection?.isCollapsed || line?.parentNode !== field ||
        !line?.matches?.('p:empty, p:has(> br:only-child)') || field.hasAttribute('data-writing-empty')) return;
    const box = line.getBoundingClientRect(), origin = field.getBoundingClientRect();
    return {top: box.top - origin.top, left: box.left - origin.left};
  }

  function paint() {
    frame = 0;
    if (disposed) return;
    const field = getInput();
    const active = doc.activeElement;
    const inside = !!field && (active === field || field.contains?.(active) || bar.contains(active));
    const line = field && active === field && !isSource() && !composing && blankLine(field);
    if (line) {
      host.style.setProperty('--writing-line-top', line.top + 'px');
      host.style.setProperty('--writing-line-left', line.left + 'px');
      host.dataset.writingLine = '';
    } else if (host.hasAttribute('data-writing-line')) {
      delete host.dataset.writingLine;
      host.style.removeProperty('--writing-line-top');
      host.style.removeProperty('--writing-line-left');
    }
    if (!supported || !field || !host.isConnected || !inside) return clear();
    let built, formats;
    if (isSource()) {
      if (field.selectionStart === field.selectionEnd) return clear();
      built = sourceRanges(field);
      formats = sourceFormats(field.value, field.selectionStart, field.selectionEnd);
    } else {
      const selection = doc.getSelection();
      if (!selection || selection.isCollapsed || !field.contains(selection.anchorNode) || !field.contains(selection.focusNode)) return clear();
      built = textRanges(selection.getRangeAt(0));
      formats = liveFormats(built, field);
    }
    if (!built.length) return clear();
    const highlight = new globalThis.Highlight();
    for (const range of built) highlight.add(range);
    globalThis.CSS.highlights.set(HIGHLIGHT, highlight);
    own = highlight;
    host.dataset.writingSelection = 'painted';
    ranges = built;
    pressed(formats);
    position();
  }

  function position() {
    if (!ranges.length) { bar.hidden = true; return; }
    const column = getInput()?.getBoundingClientRect();
    const top = Math.max(0, column?.top ?? 0);
    const bottom = Math.min(view.innerHeight, column?.bottom ?? view.innerHeight);
    const rects = ranges.flatMap(range => [...range.getClientRects()]);
    const anchor = anchorRect(rects.filter(rect => rect.width && rect.bottom > top && rect.top < bottom));
    if (!anchor) { bar.hidden = true; return; }
    bar.style.maxWidth = Math.min(view.innerWidth - 16, column?.width ?? Infinity) + 'px';
    bar.hidden = false;
    const size = bar.getBoundingClientRect();
    const captureTools = host.closest('.capture-workspace')?.querySelector('.capture-workspace-tools');
    const viewport = {width: view.innerWidth, height: view.innerHeight, top: captureTools?.getBoundingClientRect().bottom};
    const placement = placeToolbar(anchor, size, viewport, 8, 8, column);
    bar.dataset.placement = placement.placement;
    bar.style.left = placement.left + 'px';
    bar.style.top = Math.round(placement.top) + 'px';
  }

  function schedule() {
    if (disposed || frame) return;
    frame = view.requestAnimationFrame(paint);
  }

  // Keep the editor focused and its exact selection while the bar is used.
  bar.addEventListener('pointerdown', event => event.preventDefault());
  bar.addEventListener('click', event => {
    const button = event.target.closest('button[data-writing-format]');
    if (!button) return;
    // A keyboard activation leaves focus on the button; the editor keeps writing.
    const keyboard = event.detail === 0;
    onFormat?.(button.dataset.writingFormat);
    if (keyboard) getInput()?.focus({preventScroll: true});
    schedule();
  });
  bar.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    getInput()?.focus({preventScroll: true});
    schedule();
  });

  const listeners = [];
  const listen = (target, type, handler, options) => {
    target.addEventListener(type, handler, options);
    listeners.push([target, type, handler, options]);
  };
  let composing = false;
  listen(host, 'compositionstart', () => { composing = true; schedule(); }, true);
  listen(host, 'compositionend', () => { composing = false; schedule(); }, true);
  listen(doc, 'selectionchange', schedule);
  listen(view, 'resize', schedule);
  listen(view, 'scroll', schedule, true);
  listen(host, 'input', schedule, true);
  listen(host, 'select', schedule, true);
  listen(host, 'keyup', schedule, true);
  listen(host, 'keydown', event => {
    if (event.key !== 'F10' || !event.altKey || bar.hidden) return;
    event.preventDefault();
    buttons[0]?.focus({preventScroll: true});
  });
  listen(host, 'pointerup', schedule, true);
  listen(host, 'focusin', schedule, true);
  listen(host, 'focusout', schedule, true);
  doc.body.append(bar);

  return {
    supported,
    bar,
    refresh: schedule,
    repaint: paint,
    dispose() {
      if (disposed) return;
      disposed = true;
      if (frame) view.cancelAnimationFrame(frame);
      for (const [target, type, handler, options] of listeners) target.removeEventListener(type, handler, options);
      clear();
      bar.remove();
      mirror?.remove();
      mirror = undefined;
      if (positioned) host.style.removeProperty('position');
    }
  };
}
