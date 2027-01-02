import {tagSpans} from './record-tags.mjs';
import {hasSingleLineListItem} from './workspace-markdown.mjs';
import {createWritingSelection, inlineMarkers, selectionTools, toggleBlock, toggleInline, toggleLiveInline} from './writing-selection.mjs';
import {activeTranslator} from './interface-language.mjs';

// Saved Notes never load Markdown images or raw HTML as remote resources.
export const canRenderNoteLive = text => !/!\[|<[!/]|<[a-z][\w-]*[\s/>]/i.test(text);

const capturePlaceholder = 'What’s on your mind?';
const vditorToolKeys = {bold:'capture.bold', italic:'desktop.italic', strike:'desktop.strikethrough', list:'capture.list', 'ordered-list':'desktop.numberedList', quote:'capture.quote', code:'desktop.codeBlock'};
// Vditor renders its toolbar with English labels; keep the shortcut hint while following the account language.
export function localizeVditorToolbar(host, t = activeTranslator()) {
  const toolbar = host?.querySelector?.('.vditor-toolbar');
  if (!toolbar) return;
  for (const button of toolbar.querySelectorAll('[data-type]')) {
    const key = vditorToolKeys[button.getAttribute('data-type')];
    if (!key) continue;
    const shortcut = / <[^>]+>$/.exec(button.getAttribute('aria-label') || '')?.[0] || '';
    button.setAttribute('aria-label', t(key) + shortcut);
  }
}
export const noteFormattingTools = [
  ['Add a tag', 'hash', 'tag'],
  ['Bold', 'bold', 'bold'],
  ['Italic', 'italic', 'italic'],
  ['Strikethrough', 'strikethrough', 'strike'],
  ['Bulleted list', 'bulletList', 'list'],
  ['Numbered list', 'numberedList', 'ordered-list'],
  ['Quote', 'quote', 'quote'],
  ['Code block', 'code', 'code']
];

// A small piece of visible text survives the card-to-editor swap, even when
// the editor uses different DOM nodes or initially opens in Markdown source.
export function writingAnchor(root, range) {
  if (!root || !range || !root.contains(range.commonAncestorContainer)) return;
  function point(node, offset) {
    if (node.nodeType !== Node.TEXT_NODE || !node.length) return;
    const start = Math.max(0, offset - 24);
    const text = node.data.slice(start, offset + 24);
    const prefix = document.createRange();
    prefix.selectNodeContents(root);
    prefix.setEnd(node, start);
    return {text, offset: offset - start, occurrence: prefix.toString().split(text).length - 1};
  }
  const start = point(range.startContainer, range.startOffset);
  const end = range.collapsed ? start : point(range.endContainer, range.endOffset);
  if (start && end) return {start, end};
}

function anchorOffset(value, {text, offset, occurrence}) {
  let index = value.indexOf(text);
  while (index >= 0 && occurrence-- > 0) index = value.indexOf(text, index + text.length);
  return index < 0 ? null : index + offset;
}

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
function noteCharacterCount(text) {
  const trimmed = text.trim();
  // Single-code-unit Latin, Han and punctuation need no grapheme iterator.
  // Keep Intl.Segmenter for combining marks, joined emoji and other scripts.
  if (/^[\x20-\x7e\t\r\n\u3000-\u3029\u4e00-\u9fff\uff01-\uff5e]*$/u.test(trimmed)) {
    return trimmed.replace(/[\r\n]/g, '').length;
  }
  let count = 0;
  for (const {segment} of graphemes.segment(trimmed)) {
    if (segment !== '\n' && segment !== '\r' && segment !== '\r\n') count++;
  }
  return count;
}

const listLine = /^([ \t]*)(?:(\d{1,9})([.)])|([-+*]))[ \t]+(.*)$/u;

export function continueSourceList(input) {
  const {value, selectionStart: caret, selectionEnd} = input;
  if (input.readOnly || caret !== selectionEnd || (caret < value.length && value[caret] !== '\n')) return false;

  const lineStart = caret === 0 ? 0 : value.lastIndexOf('\n', caret - 1) + 1;
  const match = listLine.exec(value.slice(lineStart, caret));
  if (!match) return false;
  const [, indent, number, delimiter, bullet, content] = match;
  const empty = !content?.trim();
  const next = number && String(Number(number) + 1).padStart(number.length, '0');
  const lines = value.slice(0, lineStart).split('\n');
  if ((!empty && next?.length > 9) || !hasSingleLineListItem(value, lines.length - 1, delimiter || bullet)) return false;

  const from = empty ? lineStart : caret;
  const marker = bullet || next + delimiter;
  const replacement = empty ? (lines.at(-2)?.trim() ? '\n' : '') : '\n' + indent + marker + ' ';
  input.setSelectionRange(from, caret);
  if (!document.execCommand(replacement ? 'insertText' : 'delete', false, replacement)) {
    input.setRangeText(replacement, from, caret, 'end');
    input.dispatchEvent(new Event('input', {bubbles: true}));
  }
  return true;
}

function hasListContent(node) {
  return node.textContent.replace(/[\u200b\ufeff]/g, '').trim() ||
    node.querySelector('ul, ol, img, audio, video, iframe, svg, math, hr, pre, table, input:not([type=checkbox])');
}

// WebKit can insert a paragraph inside a loose list item on Return. Handle
// the tail explicitly while leaving splits within the text to Vditor.
function returnAtListEnd(root, vditor, event) {
  const selection = root.ownerDocument.getSelection();
  if (!selection?.isCollapsed || !root.contains(selection.anchorNode)) return false;
  const anchor = selection.anchorNode;
  const element = anchor.nodeType === Node.ELEMENT_NODE ? anchor : anchor.parentElement;
  const item = element.closest('li');
  if (!item || item.nextElementSibling || element.closest('.vditor-ir__marker')) return false;
  const list = item.parentElement;
  const tail = selection.getRangeAt(0).cloneRange();
  tail.setEnd(item, item.childNodes.length);
  const suffix = tail.cloneContents();
  suffix.querySelectorAll('.vditor-ir__marker').forEach(marker => marker.remove());
  if (hasListContent(suffix)) return false;

  const paragraph = element.closest('p');
  const trailingParagraph = paragraph?.parentElement === item && !paragraph.nextElementSibling;
  const emptyItem = !hasListContent(item);
  const emptyParagraph = trailingParagraph && !hasListContent(paragraph);
  let outerList = list;
  while (outerList.parentElement?.matches('li') && !outerList.nextElementSibling && !outerList.parentElement.nextElementSibling) {
    outerList = outerList.parentElement.parentElement;
  }
  const exit = (emptyItem || emptyParagraph) && outerList.parentElement === root;
  if (!exit && (!trailingParagraph || emptyParagraph || item.classList.contains('vditor-task'))) return false;

  const blank = root.ownerDocument.createElement('p');
  blank.append(root.ownerDocument.createElement('br'));
  event.preventDefault();
  event.stopPropagation();
  vditor.undo.addToUndoStack(vditor);
  if (exit) {
    blank.dataset.block = '0';
    outerList.after(blank);
    if (emptyItem) {
      item.remove();
      if (!list.querySelector('li')) list.remove();
    } else paragraph.remove();
  } else {
    const next = root.ownerDocument.createElement('li');
    if (item.hasAttribute('data-marker')) next.dataset.marker = item.dataset.marker;
    next.append(blank);
    item.after(next);
  }
  selection.collapse(blank, 0);
  vditor.undo.addToUndoStack(vditor);
  return true;
}

// One editor per account epoch. Application renders move this node, not its document.
export function createCaptureEditor({
  owner, change, save, modeChanged, authored, completionOnly = false, inputID = 'capture',
  accessibilityName = 'New record', sourceAccessibilityName,
  placeholder = capturePlaceholder, highlightTags = false, startInSource = false, canRenderLive = () => true, losslessSource = false, loadRuntime
}) {
  let session, tagCatalog = [];
  const owned = current => session === current && current.key === owner()?.key && current.generation === owner()?.generation;
  const editable = current => current?.live?.vditor?.ir?.element;
  const input = () => session?.source ? session.raw : editable(session);

  // Both DOM editors can normalize a loaded document before the user types.
  // Keep the exact source for an untouched projection, including after undo.
  function read() {
    if (!session) return null;
    const source = session.source;
    const visible = source ? session.raw.value : session.live.getValue();
    const projection = source ? session.rawProjection : session.liveProjection;
    if (visible === projection?.visible) return projection.original;
    if (!source && /^(?:[-+*]|\d{1,9}[.)])$/u.test(visible.trim())) {
      const emptyItem = editable(session)?.querySelector(':scope > :is(ul,ol):only-child > li:only-child');
      if (emptyItem && !hasListContent(emptyItem)) return '';
    }
    if (!source && losslessSource && projection?.addedTerminator && visible.endsWith('\n')) {
      return visible.slice(0, -1);
    }
    return visible;
  }
  function characterCount() {
    if (!session || session.source) return noteCharacterCount(read() || '');
    const root = editable(session);
    const text = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: node => node.parentElement.closest('.vditor-ir__marker, [contenteditable=false]')
        ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
    });
    let visible = '';
    for (let node = text.nextNode(); node; node = text.nextNode()) visible += node.data;
    return noteCharacterCount(visible);
  }
  function projectRaw(current, value) {
    // An unchanged projection must leave the textarea's native history intact.
    if (current.raw.value !== value) current.raw.value = value;
    current.rawProjection = {visible:current.raw.value, original:value};
  }
  function projectLive(current, value, clearUndo) {
    current.live.setValue(value, clearUndo);
    syncEmptyLine(current);
    const visible = current.live.getValue();
    if (clearUndo) current.live.vditor.undo?.addToUndoStack(current.live.vditor);
    const addedTerminator = !value.endsWith('\n') && visible === value + '\n';
    current.liveProjection = {visible, original:value, addedTerminator};
    return !losslessSource || visible === value || addedTerminator;
  }
  function reportMode(current) {
    const value = read();
    const canSwitch = current.ready && (!current.source || (canRenderLive(value) && current.inexactSource !== value));
    modeChanged(current.source, current.ready, canSwitch);
  }
  function syncEmptyLine(current) {
    const input = editable(current);
    if (!input || current.source) return;
    if (current.composing) {
      input.removeAttribute('data-writing-empty');
      return;
    }

    // Vditor appends pasted blocks after the current paragraph. Only discard
    // the untouched caret placeholder that was present when this paste began.
    const placeholder = current.pastePlaceholder;
    if (placeholder && input.firstChild === placeholder && placeholder.nextSibling &&
        placeholder.childNodes.length === 1 && placeholder.firstChild.nodeName === 'BR') {
      placeholder.remove();
    }
    // An empty PRE has no line box for WebKit to align the insertion point to.
    // A blank Vditor paragraph establishes the same first line as authored text.
    const first = input.firstChild;
    // Deleting a multiline selection in WebKit can leave an empty trailing
    // paragraph after the caret line. Keep intentional line breaks intact.
    const deletedAll = current.inputType?.startsWith('delete') && input.childNodes.length === 2
      && first.nodeName === 'P' && !first.textContent
      && (!first.childElementCount || (first.childElementCount === 1 && first.firstElementChild.nodeName === 'BR'))
      && input.lastChild.nodeName === 'P' && !input.lastChild.childElementCount && !input.lastChild.textContent;
    if (!first || (input.childNodes.length === 1 && first.nodeName === 'BR') || deletedAll) {
      const line = document.createElement('p');
      line.dataset.block = '0';
      line.append(document.createElement('br'));
      input.replaceChildren(line);
      if (document.activeElement === input) window.getSelection()?.collapse(line, 0);
    }
    const line = input.firstChild;
    const empty = input.childNodes.length === 1
      && line.nodeName === 'P' && line.childNodes.length === 1 && line.firstChild.nodeName === 'BR';
    input.toggleAttribute('data-writing-empty', empty);
    if (!empty) current.pastePlaceholder = null;
  }
  function paintTags(current) {
    if (!highlightTags || !globalThis.CSS?.highlights || !globalThis.Highlight) return;
    const name = 'tormie-capture-tags', input = editable(current);
    if (!input || current.source || !input.textContent.includes('#')) {
      if (CSS.highlights.has(name)) CSS.highlights.delete(name);
      return;
    }
    // CSS highlights paint text ranges without inserting markup into the
    // editable document or changing Vditor's Markdown, caret or undo history.
    const ranges = new Highlight();
    const walker = document.createTreeWalker(input, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      if (node.previousSibling?.nodeType === Node.TEXT_NODE ||
          node.parentElement.closest('code, a, .vditor-ir__marker, .vditor-ir__preview')) continue;
      const nodes = [node];
      while (nodes.at(-1).nextSibling?.nodeType === Node.TEXT_NODE) nodes.push(nodes.at(-1).nextSibling);
      const text = nodes.map(part => part.data).join('').replace(/\u00a0/g, ' ');
      if (!text.includes('#')) continue;
      const point = offset => {
        for (const part of nodes) {
          if (offset <= part.length) return [part, offset];
          offset -= part.length;
        }
      };
      for (const {start, end} of tagSpans(text, tagCatalog)) {
        const range = document.createRange();
        range.setStart(...point(start));
        range.setEnd(...point(end));
        ranges.add(range);
      }
    }
    if (ranges.size) CSS.highlights.set(name, ranges);
    else if (CSS.highlights.has(name)) CSS.highlights.delete(name);
  }
  function setTagCatalog(tags) {
    tagCatalog = tags;
    if (session && owned(session)) paintTags(session);
  }
  function notify(current) {
    if (!owned(current) || !current.host.isConnected || current.updating) return;
    syncEmptyLine(current);
    if (current.composing && !current.source && completionOnly) return;
    paintTags(current);
    const value = read(); current.value = value; change(value);
    current.selectionUI?.refresh();
    if (current.source) reportMode(current);
  }
  function selectionInfo(text = read()) {
    const current=session;if(!current||!owned(current))return null;
    if(current.source)return {text,caret:current.raw.selectionStart,collapsed:current.raw.selectionStart===current.raw.selectionEnd};
    if(!window.getSelection()?.isCollapsed)return null;
    const range=liveSourceRange(current,text);
    if(range && range.start===range.end)return {text,caret:range.start,collapsed:true};
    return null;
  }
  // Map both ends through the same Markdown serializer as read(). Never use
  // rendered text offsets, which skip list prefixes and inline delimiters.
  function liveSourceRange(current,text) {
    const selection=window.getSelection(),input=editable(current);
    if(!selection?.rangeCount || !input?.contains(selection.getRangeAt(0).commonAncestorContainer))return null;
    const range=selection.getRangeAt(0);
    if(!text)return {start:0,end:0};
    function offset(node,index) {
      const path=[];
      while(node!==input){path.unshift([...node.parentNode.childNodes].indexOf(node));node=node.parentNode;}
      const clone=input.cloneNode(true);
      node=clone;for(const part of path)node=node.childNodes[part];
      const marker='TORMIECARET'+crypto.randomUUID().replace(/-/g,'');
      const point=document.createRange();point.setStart(node,index);point.collapse(true);point.insertNode(document.createTextNode(marker));
      const marked=current.live.vditor.lute.VditorIRDOM2Md(clone.innerHTML).replace(/\u00a0/g,' ');
      const caret=marked.indexOf(marker);
      const plain=marked.replace(marker,'');
      return caret>=0 && (plain===text || plain===text+'\n') ? Math.min(caret,text.length) : null;
    }
    try {
      const start=offset(range.startContainer,range.startOffset);
      const end=range.collapsed?start:offset(range.endContainer,range.endOffset);
      return start===null||end===null?null:{start,end};
    } catch {return null;}
  }
  function completionInfo(text) {
    const current = session;
    if (!current || current.composing || !/[@#]/.test(text)) return null;
    if (!current.source) {
      const selection = window.getSelection();
      if (!selection?.isCollapsed || !selection.rangeCount) return null;
      const range = selection.getRangeAt(0).cloneRange();
      const node = range.startContainer;
      const block = (node.nodeType === Node.TEXT_NODE ? node.parentElement : node)?.closest?.('[data-block]');
      // Filter on the current block, including tokens split across inline
      // elements. Only a potential match needs exact Markdown coordinates.
      if (block && editable(current)?.contains(block)) {
        range.setStart(block, 0);
        if (!/[@#]\S*$/u.test(range.toString())) return null;
      }
    }
    return selectionInfo(text);
  }
  function authoredInput(current,event) {
    if(!authored||!owned(current)||!current.host.isConnected)return;
    // Completion is the only consumer of these offsets in Notes. A normal
    // word or a Markdown heading cannot open a tag or mention picker.
    const selection=completionOnly ? completionInfo(current.value) : selectionInfo(current.value);
    authored({text:current.value,...selection,inputType:current.pasted?'insertFromPaste':event?.inputType||current.inputType||'',isComposing:!!(current.composing||event?.isComposing),collapsed:selection?.collapsed??false});
    current.pasted=false;
  }
  function applyLiveHistory(current, target, action) {
    const editor = current.live?.vditor;
    const liveInput = editable(current);
    if (!owned(current) || !current.host.isConnected || current.source || !current.ready ||
        !liveInput?.isContentEditable || !liveInput.contains(target)) return false;
    if (current.composing) return true;
    const before = read();
    // Vditor debounces snapshots. Commit a pending keystroke before Undo,
    // and let it invalidate the redo branch if the user has since typed.
    if (current.live.getValue() !== current.historyValue) editor.undo.addToUndoStack(editor);
    editor.undo[action](editor);
    syncEmptyLine(current);
    current.historyValue = current.live.getValue();
    const selection = liveInput.ownerDocument?.getSelection();
    if (selection && !liveInput.contains(selection.anchorNode)) {
      // Some baseline snapshots have no caret marker. Continue in the restored text.
      const end = liveInput.lastElementChild || liveInput;
      liveInput.focus({preventScroll: true});
      selection.collapse(end, liveInput.hasAttribute('data-writing-empty') ? 0 : end.childNodes.length);
    }
    if (read() === before) return true;
    notify(current);
    authoredInput(current, {inputType: action === 'undo' ? 'historyUndo' : 'historyRedo'});
    return true;
  }
  function showSource(current, source, value, clearUndo = false) {
    current.updating = true;
    current.source = source;
    // Rich editing of an inexact projection could rewrite untouched parts of
    // an old note. Keep its Markdown editable in source mode in that case.
    if (!source && !projectLive(current, value, clearUndo)) {
      current.inexactSource = value;
      current.source = true;
    }
    if (current.source) projectRaw(current, value);
    current.raw.hidden = !current.source;
    current.surface.hidden = current.source;
    current.updating = false;
    current.value = value;
    paintTags(current);
    current.selectionUI?.refresh();
    reportMode(current);
  }
  function activateLive(current) {
    if (!owned(current) || current.ready || current.composing || !current.initialized) return;
    current.ready = true;
    const hadFocus = document.activeElement === current.raw;
    const input = editable(current);
    input.setAttribute('aria-label', accessibilityName);
    input.setAttribute('role', 'textbox');
    input.setAttribute('aria-multiline', 'true');
    if (placeholder) input.setAttribute('aria-placeholder', placeholder);
    // Vditor can clear the editor root after its input callback on last-character
    // deletion. Observe direct children to catch that transition.
    current.lineObserver = new MutationObserver(() => {
      if (owned(current) && input.isConnected) syncEmptyLine(current);
    });
    current.lineObserver.observe(input, { childList: true });
    const value = read();
    if (!startInSource && !current.keepRawInput && canRenderLive(value)) {
      const anchor = current.initialAnchor;
      const restoreAnchor = anchor?.start === current.raw.selectionStart && anchor?.end === current.raw.selectionEnd;
      current.initialAnchor = null;
      showSource(current, false, value, true);
      change(value);
      if (hadFocus) focusAt(restoreAnchor ? anchor.value : null);
    } else reportMode(current);
  }
  function dispose() {
    const previous = session; session = undefined;
    if (!previous) return;
    previous.lineObserver?.disconnect();
    previous.selectionUI?.dispose();
    if (highlightTags) globalThis.CSS?.highlights?.delete('tormie-capture-tags');
    const liveInput = editable(previous);
    previous.raw.value = '';
    previous.value = '';
    previous.rawProjection = previous.liveProjection = undefined;
    try { previous.live?.destroy(); } catch { /* Redaction must survive a third-party teardown failure. */ }
    liveInput?.replaceChildren();
    previous.host.replaceChildren(); previous.host.remove();
  }
  function initializeLive(current) {
    if (!owned(current) || current.live || typeof window.Vditor !== 'function' || !window.Lute || !window.VditorI18n) return;
    try {
      current.live = new window.Vditor(current.surface, {
        mode: 'ir', value: '', lang: 'en_US', i18n: window.VditorI18n, cdn: '/vendor/vditor',
        icon: '', toolbar: ['bold', 'italic', 'strike', 'list', 'ordered-list', 'quote', 'code'], cache: { enable: false }, counter: { enable: false },
        placeholder: '', height: 'auto', minHeight: 96,
        hint: { parse: false, emoji: {}, extend: [] }, link: { isOpen: false }, image: { isPreview: false },
        preview: { delay: 120, actions: [], hljs: { enable: false, langs: [] }, theme: { current: '', path: '' },
          markdown: { autoSpace: false, fixTermTypo: false, sanitize: true, codeBlockPreview: false, mathBlockPreview: false },
          render: { media: { enable: false } } },
        input: () => notify(current),
        after: () => {
          if (!owned(current)) return;
          // A delayed undo snapshot keeps its caret marker, but must not
          // focus a blurred editor after the user moved to another field.
          const undo = current.live.vditor?.undo, addCaret = undo?.addCaret;
          if (typeof addCaret === 'function') undo.addCaret = function(editor, restoreSelection = false) {
            return addCaret.call(this, editor, restoreSelection && editable(current)?.contains(current.host.ownerDocument.activeElement));
          };
          if (undo) {
            const snapshot = undo.addToUndoStack;
            undo.addToUndoStack = function(editor) {
              snapshot.call(this, editor);
              current.historyValue = current.live.getValue();
            };
          }
          localizeVditorToolbar(current.host);
          // Keep the source authoritative until its IME candidate is committed.
          current.initialized = true; activateLive(current);
        }
      });
    } catch { reportMode(current); }
  }
  function mount(slot, identity, value) {
    if (!slot) return;
    if (session && (session.key !== identity.key || session.generation !== identity.generation)) dispose();
    if (!session) {
      const host = document.createElement('div'); host.className = 'capture-editor';
      const raw = document.createElement('textarea'); raw.id = inputID; raw.rows = 3; raw.setAttribute('aria-label', sourceAccessibilityName ?? accessibilityName + ' ' + activeTranslator()('notes.markdown'));
      raw.placeholder = placeholder; raw.spellcheck = true;
      const surface = document.createElement('div'); surface.className = 'capture-live'; surface.hidden = true;
      host.append(raw, surface);
      const current = session = { ...identity, host, raw, surface, value, source: true, ready: false, updating: false };
      projectRaw(current, value);
      current.selectionUI = createWritingSelection({
        host, input: () => input(), source: () => !!current.source, tools: selectionTools,
        onFormat: kind => insert(kind, true)
      });
      raw.addEventListener('input', event => {
        if (current.updating) return;
        notify(current);
        authoredInput(current,event);
      });
      if (loadRuntime) {
        const keepRawInput = () => { if (!current.ready) current.keepRawInput = true; };
        raw.addEventListener('beforeinput', keepRawInput);
      }
      raw.addEventListener('compositionstart', () => {
        current.composing = true;
        if (loadRuntime && !current.ready) current.keepRawInput = true;
      });
      raw.addEventListener('compositionend', () => { current.composing = false; if (!current.ready) activateLive(current); });
      host.addEventListener('beforeinput', event => {
        current.inputType = event.inputType;
        if (event.inputType !== 'insertFromPaste') current.pastePlaceholder = null;
      }, true);
      host.addEventListener('paste', event => {
        const field = editable(current);
        if (!current.source && field?.hasAttribute('data-writing-empty') && field.contains(event.target)
            && (event.clipboardData?.getData('text/plain') || event.clipboardData?.getData('text/html'))) {
          current.pastePlaceholder = field.firstChild;
        }
        current.pasted = true;
        authored?.({inputType:'insertFromPaste'});
      }, true);
      host.addEventListener('compositionstart', () => {
        current.composing = true;
        syncEmptyLine(current);
        authored?.({ isComposing: true });
      }, true);
      host.addEventListener('compositionend', event => {
        current.composing = false;
        current.compositionEndedAt = event.timeStamp;
        queueMicrotask(() => {
          if (!owned(current)) return;
          if (completionOnly && !current.source) notify(current);
          else syncEmptyLine(current);
        });
      }, true);
      host.addEventListener('input',event=>{
        if(event.target===raw||current.updating||(completionOnly&&current.composing))return;
        Promise.resolve().then(()=>{if(owned(current)){notify(current);authoredInput(current,event);}});
      });
      host.addEventListener('tormie-edit-history', event => {
        if (event.detail !== 'undo' && event.detail !== 'redo') return;
        if (current.composing || applyLiveHistory(current, event.target, event.detail)) event.preventDefault();
      });
      host.addEventListener('keydown', event => {
        if (!owned(current) || !host.isConnected || event.isComposing || event.keyCode === 229) return;
        if (!event.altKey && (event.metaKey || event.ctrlKey) && !(event.metaKey && event.ctrlKey)) {
          const key = event.key.toLowerCase();
          const action = key === 'z' ? (event.shiftKey ? 'redo' : 'undo') : key === 'y' && !event.shiftKey ? 'redo' : null;
          if (action && applyLiveHistory(current, event.target, action)) {
            event.preventDefault();
            event.stopPropagation();
            return;
          }
        }
        if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && !current.composing) {
          const sinceComposition = event.timeStamp - current.compositionEndedAt;
          if (!(sinceComposition >= 0 && sinceComposition < 50)) {
            const continued = current.source
              ? continueSourceList(current.raw)
              : returnAtListEnd(editable(current), current.live.vditor, event);
            if (continued) {
              event.preventDefault();
              event.stopPropagation();
              notify(current);
              authoredInput(current, {inputType:'insertParagraph'});
              return;
            }
          }
        }
        if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
          event.preventDefault(); event.stopPropagation(); notify(current); save();
        }
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'b') {
          event.preventDefault(); event.stopPropagation(); insert('bold');
        }
      }, true);
      slot.replaceWith(host);
      initializeLive(current);
      if (!current.live && loadRuntime) {
        void loadRuntime().then(() => initializeLive(current));
      }

    } else {
      slot.replaceWith(session.host);
      setValue(value);
      restoreFocus();
    }
    reportMode(session);
  }
  function setValue(value, clearUndo = value === '') {
    const current = session;
    if (!current || value === read()) return;
    showSource(current, current.source || !canRenderLive(value), value, clearUndo);
  }
  function restoreFocus() {
    const current = session;
    if (!current) return;
    const selection = current.selection;
    if (current.hadFocus) {
      focus();
      if (current.source && current.rawSelection) {
        const {start, end, direction} = current.rawSelection;
        current.raw.setSelectionRange(start, end, direction);
      } else if (!current.source && selection?.anchor?.isConnected && selection.focus?.isConnected) {
        const offset = (node, value) => Math.min(value, node.nodeType === 3 ? node.length : node.childNodes.length);
        // WebKit may retarget a range while the editor clears or reparses a block.
        try { window.getSelection()?.setBaseAndExtent(selection.anchor, offset(selection.anchor, selection.anchorOffset), selection.focus, offset(selection.focus, selection.focusOffset)); } catch { /* Keep the editor focused. */ }
      }
    }
    if (current.scroll !== undefined && editable(current)) editable(current).parentElement.scrollTop = current.scroll;
    current.selectionUI?.refresh();
  }
  function beforeRender() {
    if (!session || !owned(session)) return;
    session.value = read(); change(session.value);
    const live = editable(session); const selection = window.getSelection();
    session.hadFocus = session.host.contains(document.activeElement);
    session.rawSelection = document.activeElement === session.raw ? {
      start:session.raw.selectionStart, end:session.raw.selectionEnd, direction:session.raw.selectionDirection
    } : null;
    session.selection = selection?.anchorNode && session.host.contains(selection.anchorNode) ? {
      anchor: selection.anchorNode, anchorOffset: selection.anchorOffset, focus: selection.focusNode, focusOffset: selection.focusOffset
    } : null;
    session.scroll = live?.parentElement.scrollTop;
  }
  function focus() { input()?.focus({ preventScroll: true }); }
  function focusAt(anchor) {
    focus();
    if (!anchor || !session) return;
    const field = input();
    if (!field) return;
    if (session.source) {
      const start = anchorOffset(field.value, anchor.start), end = anchorOffset(field.value, anchor.end);
      if (start !== null && end !== null && start <= end) {
        field.setSelectionRange(start, end);
        if (!session.ready) session.initialAnchor = {value: anchor, start, end};
      }
      return;
    }
    const walker = document.createTreeWalker(field, NodeFilter.SHOW_TEXT, {acceptNode(node) {
      return node.parentElement.closest('.vditor-ir__marker,[contenteditable=false]')
        ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
    }});
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    const value = nodes.map(node => node.data).join('');
    function locate(anchor) {
      let offset = anchorOffset(value, anchor);
      if (offset === null) return;
      for (const node of nodes) {
        if (offset <= node.length) return [node, offset];
        offset -= node.length;
      }
    }
    const start = locate(anchor.start), end = locate(anchor.end);
    if (start && end) document.getSelection()?.setBaseAndExtent(...start, ...end);
  }
  function toggleSource() {
    const current = session;
    if (!current?.ready || !owned(current) || current.composing) return;
    const value = read();
    if (current.source && !canRenderLive(value)) return;
    const range=!current.source && liveSourceRange(current,value);
    const emptyList=!current.source && !value && editable(current).querySelector(':scope > :is(ul,ol):only-child');
    showSource(current, !current.source, value);
    focus();
    if(emptyList){
      current.raw.value=emptyList.matches('ol')?'1. ':'- ';
      current.rawProjection={visible:current.raw.value,original:''};
    } else if(range)current.raw.setSelectionRange(range.start,range.end);
  }
  function clear() { setValue('', true); }
  function replaceRaw(current, value, start, end) {
    if (current.raw.readOnly) return false;
    current.raw.setSelectionRange(start, end);
    current.updating = true;
    try {
      if (!document.execCommand?.('insertText', false, value)) current.raw.setRangeText(value, start, end, 'end');
    } finally {
      current.updating = false;
    }
    return true;
  }
  function replaceMention(query, token, trigger = '@') {
    const current=session,info=selectionInfo();
    if(!current||!owned(current)||current.composing)return null;
    const text=read(),switching=query.mode==='recipient';
    if(text.slice(query.start,query.end)!==trigger+query.query)return null;
    if(switching?text!==query.text:!info?.collapsed||info.caret!==query.end)return null;
    if(current.source) {
      focus();
      if (!replaceRaw(current, token, query.start, query.replace_end ?? query.end)) return null;
      notify(current);
      return read();
    }
    if(switching) {
      // A pill may be clicked with the caret elsewhere. Locate the exact authored
      // occurrence using a detached parser round-trip, not visible text offsets.
      // Refuse ambiguous rich structures instead of rewriting the document.
      const input=editable(current),expected=text.slice(query.start,query.replace_end??query.end),walker=document.createTreeWalker(input,4);
      let node;
      while((node=walker.nextNode())) {
        const content=node.textContent.replace(/\u00a0/g,' ');let from=-1;
        while((from=content.indexOf(expected,from+1))!==-1) {
          const path=[];let parent=node;
          while(parent!==input){path.unshift([...parent.parentNode.childNodes].indexOf(parent));parent=parent.parentNode;}
          const clone=input.cloneNode(true);let target=clone;for(const index of path)target=target.childNodes[index];
          const startMarker='TORMIESTART'+crypto.randomUUID().replace(/-/g,''),endMarker='TORMIEEND'+crypto.randomUUID().replace(/-/g,'');
          target.textContent=target.textContent.slice(0,from)+startMarker+target.textContent.slice(from,from+expected.length)+endMarker+target.textContent.slice(from+expected.length);
          const marked=current.live.vditor.lute.VditorIRDOM2Md(clone.innerHTML).replace(/\u00a0/g,' ');
          if(marked!==text.slice(0,query.start)+startMarker+expected+endMarker+text.slice(query.replace_end??query.end))continue;
          const range=document.createRange();range.setStart(node,from);range.setEnd(node,from+expected.length);
          input.focus({preventScroll:true});const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);
          if(!document.execCommand('insertText',false,token))return null;
          notify(current);return read();
        }
      }
      return null;
    }
    const selection=window.getSelection(),node=selection.anchorNode,offset=selection.anchorOffset,length=query.end-query.start;
    if(node.nodeType!==3||offset<length||node.textContent.slice(offset-length,offset)!==trigger+query.query)return null;
    const end=offset+(query.replace_end??query.end)-query.end;if(end>node.length)return null;
    const range=document.createRange();range.setStart(node,offset-length);range.setEnd(node,end);selection.removeAllRanges();selection.addRange(range);
    // Markdown insertion trims a terminal space and would join the next word to
    // the mention. Native text insertion retains both whitespace and undo.
    // The controller owns the state change for a confirmed tag. The native
    // input event must not open another suggestion for the same inline token.
    current.updating = trigger === '#';
    try {
      if (!document.execCommand('insertText', false, token)) return null;
    } finally {
      current.updating = false;
    }
    notify(current);return read();
  }
  function insertText(value) {
    const current = session; if (!current || !owned(current) || current.composing) return;
    focus();
    if (current.source) {
      if (!replaceRaw(current, String(value), current.raw.selectionStart, current.raw.selectionEnd)) return;
    }
    else current.live.insertMD(String(value));
    notify(current); authoredInput(current,{inputType:'insertText'}); return read();
  }
  const liveFormats = {bold: 'bold', italic: 'italic', strike: 'strike', list: 'list', ordered: 'ordered-list', quote: 'quote'};
  const sourceMarkers = inlineMarkers;
  /**
   * A block action can collapse the selection, and the caret may land after the
   * block it just created. Keep that block selected so the bar stays and shows
   * the action as applied.
   */
  function keepBlockSelected(input, kind) {
    const selection = window.getSelection();
    if (!selection || !selection.isCollapsed) return;
    const selector = kind === 'quote' ? 'blockquote' : kind === 'list' ? 'ul' : kind === 'ordered' ? 'ol' : null;
    if (!selector) return;
    const node = selection.anchorNode, element = node?.nodeType === 1 ? node : node?.parentElement;
    const inside = element?.closest(selector);
    const caret = document.createRange();
    caret.setStart(selection.anchorNode, selection.anchorOffset);
    caret.collapse(true);
    const blocks = [...input.querySelectorAll(selector)];
    const block = inside && input.contains(inside) ? inside
      : blocks.filter(candidate => {
        const range = document.createRange();
        range.selectNodeContents(candidate);
        return range.compareBoundaryPoints(Range.START_TO_START, caret) <= 0;
      }).at(-1) || blocks[0];
    if (!block) return;
    const range = document.createRange();
    range.selectNodeContents(block);
    selection.removeAllRanges();
    selection.addRange(range);
  }
  // A freshly opened WebKit editor may have a root caret or no range yet.
  // Give an empty first item its own line box before accepting any typing.
  function startList(current, ordered) {
    const root = editable(current);
    const previous = root.querySelector(':scope > :is(ul,ol):only-child > li:only-child');
    if (!root.hasAttribute('data-writing-empty') && !(previous && !hasListContent(previous))) return false;
    if (read() !== '') return false;
    const engine = current.live.vditor;
    const tag = ordered ? 'ol' : 'ul';
    const remove = previous?.parentElement.matches(tag);
    const block = document.createElement(remove ? 'p' : tag);
    block.dataset.block = '0';
    const line = remove ? block : block.appendChild(document.createElement('li'));
    if (!remove) {
      block.dataset.tight = 'true';
      block.dataset.marker = line.dataset.marker = ordered ? '1.' : '-';
    }
    line.append(document.createElement('br'));
    engine.undo.addToUndoStack(engine);
    root.replaceChildren(block);
    root.ownerDocument.getSelection().collapse(line, 0);
    engine.undo.addToUndoStack(engine);
    return true;
  }
  function insert(kind, toggle = false) {
    const current = session; if (!current || !owned(current) || current.composing) return;
    focus();
    const selection = current.source ? current.raw.value.slice(current.raw.selectionStart, current.raw.selectionEnd) : current.live.getSelection();
    if(kind==='code'){
      let fence='```';
      for(const [ticks] of selection.matchAll(/`{3,}/g))if(ticks.length>=fence.length)fence=ticks+'`';
      const block=fence+'\n'+selection+(selection.endsWith('\n')?'':'\n')+fence;
      if(current.source){
        const raw=current.raw,from=raw.selectionStart,to=raw.selectionEnd;
        const prefix=from && raw.value[from-1]!=='\n'?'\n':'';
        const suffix=to<raw.value.length && raw.value[to]!=='\n'?'\n':'';
        if(!replaceRaw(current,prefix+block+suffix,from,to))return;
        const start=from+prefix.length+fence.length+1;
        raw.setSelectionRange(start,start+selection.length);
      }else{
        const root=editable(current), caret=window.getSelection();
        const command=current.surface.querySelector('.vditor-toolbar [data-type="code"]');
        if(!command || !caret.rangeCount || !root.contains(caret.anchorNode))return;
        if(command.disabled || command.classList.contains('vditor-menu--disabled') ||
           caret.anchorNode.parentElement?.closest('[data-type="code-block"]'))return;
        // Vditor interprets selected text as HTML. Insert an empty block, then
        // fill its code node as literal text, leaving the language field alone.
        const engine=current.live.vditor;
        if(current.live.getValue()!==current.historyValue)engine.undo.addToUndoStack(engine);
        const previous=read();
        try {
          if(!caret.isCollapsed)caret.deleteFromDocument();
          command.click();
        } catch(error) {
          projectLive(current,previous,false);
          throw error;
        }
        const node=caret.anchorNode;
        const container=(node?.nodeType===1?node:node?.parentElement)?.closest('[data-type="code-block"]');
        const code=container?.querySelector('pre code');
        if(!code || !root.contains(code)){
          projectLive(current,previous,false);
          return;
        }
        container.classList.add('vditor-ir__node--expand');
        code.textContent=selection+(selection.endsWith('\n')?'':'\n');
        for(const marker of container.querySelectorAll('[data-type$="-marker"]'))marker.textContent=fence;
        caret.collapse(code.firstChild,selection.length);
      }
      notify(current);authoredInput(current,{inputType:'formatCode'});return;
    }
    // The selection bar speaks 'ordered'; the note tools speak 'ordered-list'.
    const action = kind === 'ordered-list' ? 'ordered' : kind;
    if (!current.source && (action === 'list' || action === 'ordered') && startList(current, action === 'ordered')) {
      notify(current);
      authoredInput(current,{inputType:'format'+kind});
      return;
    }
    if (!current.source && liveFormats[action]) {
      const control = current.surface.querySelector('[data-type="' + liveFormats[action] + '"]');
      if (control) {
        const input = editable(current), before = window.getSelection();
        const hadRange = !!input && !!before && !before.isCollapsed && input.contains(before.anchorNode);
        const inline = hadRange && inlineMarkers[action], editor = current.live.vditor;
        // Flush a recent paste, but don't record a selection-only undo step.
        if (inline && current.live.getValue() !== current.historyValue) editor.undo.addToUndoStack(editor);
        if (!inline || !toggleLiveInline(editor, action)) control.click();
        if (toggle && hadRange) keepBlockSelected(input, action);
        notify(current); authoredInput(current,{inputType:kind === 'bold' ? 'formatBold' : 'format' + kind}); return;
      }
    }
    // Only the selection bar toggles; the note tools keep their established action.
    if (toggle && current.source && (sourceMarkers[action] || action === 'list' || action === 'ordered' || action === 'quote')) {
      // Toggle the exact selected source so a second use removes the formatting.
      const next = sourceMarkers[action]
        ? toggleInline(current.raw.value, current.raw.selectionStart, current.raw.selectionEnd, sourceMarkers[action])
        : toggleBlock(current.raw.value, current.raw.selectionStart, current.raw.selectionEnd, action);
      if (!next || !replaceRaw(current, next.text, next.from, next.to)) return;
      current.raw.setSelectionRange(next.start, next.end);
      notify(current); authoredInput(current,{inputType:'format'+kind}); return;
    }
    if (kind === 'list' || kind === 'ordered-list') {
      const {value, selectionStart, selectionEnd} = current.raw;
      const from = selectionStart === 0 ? 0 : value.lastIndexOf('\n', selectionStart - 1) + 1;
      const last = selectionEnd > selectionStart && value[selectionEnd - 1] === '\n' ? selectionEnd - 1 : selectionEnd;
      const lineEnd = value.indexOf('\n', last);
      const to = lineEnd === -1 ? value.length : lineEnd;
      const lines = value.slice(from, to).split('\n');
      let number = 1;
      const replacement = lines.map(line => {
        if (!line.trim() && lines.length > 1) return line;
        const indent = /^[ \t]*/u.exec(line)[0];
        const content = line.slice(indent.length).replace(/^(?:\d{1,9}[.)]|[-+*])(?:[ \t]+|$)/u, '');
        return indent + (kind === 'list' ? '- ' : number++ + '. ') + content;
      }).join('\n');
      if (!replaceRaw(current, replacement, from, to)) return;
      if (selectionStart !== selectionEnd) current.raw.setSelectionRange(from, from + replacement.length);
      notify(current); authoredInput(current,{inputType:'format' + kind});
      return;
    }
    const text = kind === 'tag' ? '#' : kind === 'bold' ? '**' + selection + '**' : kind === 'heading' ? '# ' + (selection || 'Heading') : kind === 'task' ? '- [ ] ' + selection : kind === 'table' ? '| Column | Column |\n| --- | --- |\n|  |  |' : '> ' + selection;
    if (current.source) {
      const from = current.raw.selectionStart;
      if (!replaceRaw(current, text, from, current.raw.selectionEnd)) return;
      if (kind === 'bold' && !selection) current.raw.setSelectionRange(from + 2, from + 2);
    }
    else current.live.insertMD(text);
    notify(current); authoredInput(current,{inputType:'format'+kind});
  }
  function setInterfaceCopy(label,hint){
    accessibilityName=label;
    placeholder=hint;
    if(!session)return;
    session.raw.placeholder=hint;
    session.raw.setAttribute('aria-label',label + ' ' + activeTranslator()('notes.markdown'));
    localizeVditorToolbar(session.host);
    if(session.ready){
      const node=editable(session);
      node.setAttribute('aria-label',label);
      node.setAttribute('aria-placeholder',hint);
    }
  }
  return { setInterfaceCopy, mount, beforeRender, restoreFocus, setValue, read, characterCount, input, focus, focusAt, toggleSource, insert, insertText, clear, dispose, selectionInfo, completionInfo, setTagCatalog, replaceMention, replaceTag: (query, token) => replaceMention(query, token, '#'), contains: node => !!session?.host.contains(node) };
}
