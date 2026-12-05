import {tagSpans} from './record-tags.mjs';

const capturePlaceholder = 'What’s on your mind?';
export const noteFormattingTools = [
  ['Add a tag', 'hash', 'tag'],
  ['Bold', 'type', 'bold'],
  ['Add a list', 'records', 'list'],
  ['Markdown source', 'code', 'source']
];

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
  owner, change, save, modeChanged, authored = () => {}, inputID = 'capture',
  accessibilityName = 'New record', sourceAccessibilityName = accessibilityName + ' Markdown source',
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
    if (!source && losslessSource && projection?.addedTerminator && visible.endsWith('\n')) {
      return visible.slice(0, -1);
    }
    return visible;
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

    // An empty PRE has no line box for WebKit to align the insertion point to.
    // A blank Vditor paragraph establishes the same first line as authored text.
    const first = input.firstChild;
    if (!first || (input.childNodes.length === 1 && first.nodeName === 'BR')) {
      const line = document.createElement('p');
      line.dataset.block = '0';
      line.append(document.createElement('br'));
      input.replaceChildren(line);
      if (document.activeElement === input) window.getSelection()?.collapse(line, 0);
    }
    const line = input.firstChild;
    input.toggleAttribute('data-writing-empty', input.childNodes.length === 1
      && line.nodeName === 'P' && line.childNodes.length === 1 && line.firstChild.nodeName === 'BR');
  }
  function paintTags(current) {
    if (!highlightTags || !globalThis.CSS?.highlights || !globalThis.Highlight) return;
    const name = 'tormie-capture-tags', input = editable(current);
    if (!input || current.source) {
      CSS.highlights.delete(name);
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
    CSS.highlights.set(name, ranges);
  }
  function setTagCatalog(tags) {
    tagCatalog = tags;
    if (session && owned(session)) paintTags(session);
  }
  function notify(current) {
    if (!owned(current) || !current.host.isConnected || current.updating) return;
    syncEmptyLine(current);
    paintTags(current);
    const value = read(); current.value = value; change(value);
    if (current.source) reportMode(current);
  }
  function selectionInfo() {
    const current=session;if(!current||!owned(current))return null;
    if(current.source)return {text:read(),caret:current.raw.selectionStart,collapsed:current.raw.selectionStart===current.raw.selectionEnd};
    const selection=window.getSelection?.(),input=editable(current);
    if(!selection?.isCollapsed||!selection.anchorNode||!input?.contains(selection.anchorNode))return null;
    // Convert a detached clone containing a caret marker with the same parser
    // that produces the authored Markdown. Never guess offsets from innerText.
    try {
      const path=[];let node=selection.anchorNode;
      while(node!==input){path.unshift([...node.parentNode.childNodes].indexOf(node));node=node.parentNode;}
      const clone=input.cloneNode(true);node=clone;for(const index of path)node=node.childNodes[index];
      const marker='TORMIECARET'+crypto.randomUUID().replace(/-/g,'');
      const range=document.createRange();range.setStart(node,selection.anchorOffset);range.collapse(true);range.insertNode(document.createTextNode(marker));
      const marked=current.live.vditor.lute.VditorIRDOM2Md(clone.innerHTML).replace(/\u00a0/g,' ');
      const caret=marked.indexOf(marker),text=read();
      if(caret<0||marked.slice(0,caret)+marked.slice(caret+marker.length)!==text)return null;
      return {text,caret,collapsed:true};
    } catch {return null;}
  }
  function authoredInput(current,event) {
    if(!owned(current)||!current.host.isConnected)return;
    const selection=selectionInfo();
    authored({...selection,inputType:current.pasted?'insertFromPaste':event?.inputType||current.inputType||'',isComposing:!!(current.composing||event?.isComposing),collapsed:selection?.collapsed??false});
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
    window.appliedHistory ||= [];
    const entry = { action, before, html: liveInput.innerHTML, history: current.historyValue, redo: editor.undo.ir.redoStack.length };
    editor.undo[action](editor);
    window.appliedHistory.push({...entry, final:liveInput.innerHTML, after:read(), nextRedo:editor.undo.ir.redoStack.length});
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
      showSource(current, false, value, true);
      change(value);
      if (hadFocus) focus();
    } else reportMode(current);
  }
  function dispose() {
    const previous = session; session = undefined;
    if (!previous) return;
    previous.lineObserver?.disconnect();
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
        icon: '', toolbar: ['bold'], cache: { enable: false }, counter: { enable: false },
        placeholder: '', height: 'auto', minHeight: 96,
        hint: { parse: false, emoji: {}, extend: [] }, link: { isOpen: false }, image: { isPreview: false },
        preview: { delay: 120, actions: [], hljs: { enable: false }, theme: { current: '', path: '' },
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
      const raw = document.createElement('textarea'); raw.id = inputID; raw.setAttribute('aria-label', sourceAccessibilityName);
      raw.placeholder = placeholder; raw.spellcheck = true;
      const surface = document.createElement('div'); surface.className = 'capture-live'; surface.hidden = true;
      host.append(raw, surface);
      const current = session = { ...identity, host, raw, surface, value, source: true, ready: false, updating: false };
      projectRaw(current, value);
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
      host.addEventListener('beforeinput',event=>{current.inputType=event.inputType;},true);
      host.addEventListener('paste',()=>{current.pasted=true;authored({inputType:'insertFromPaste'});},true);
      host.addEventListener('compositionstart', () => {
        current.composing = true;
        syncEmptyLine(current);
        authored({ isComposing: true });
      }, true);
      host.addEventListener('compositionend', () => {
        current.composing = false;
        queueMicrotask(() => { if (owned(current)) syncEmptyLine(current); });
      }, true);
      host.addEventListener('input',event=>{
        if(event.target===raw||current.updating)return;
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
        if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey &&
            current.ready && !current.source && !current.composing &&
            returnAtListEnd(editable(current), current.live.vditor, event)) {
          notify(current);
          authoredInput(current, {inputType:'insertParagraph'});
          return;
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
  function toggleSource() {
    const current = session;
    if (!current?.ready || !owned(current) || current.composing) return;
    const value = read();
    if (current.source && !canRenderLive(value)) return;
    showSource(current, !current.source, value);
    focus();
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
  function insert(kind) {
    const current = session; if (!current || !owned(current) || current.composing) return;
    focus();
    const selection = current.source ? current.raw.value.slice(current.raw.selectionStart, current.raw.selectionEnd) : current.live.getSelection();
    if (kind === 'bold' && !current.source) {
      // Delegate cursor placement and toggling to the editor's own formatting action.
      current.surface.querySelector('[data-type="bold"]').click(); notify(current); authoredInput(current,{inputType:'formatBold'}); return;
    }
    const text = kind === 'tag' ? '#' : kind === 'bold' ? '**' + selection + '**' : kind === 'heading' ? '# ' + (selection || 'Heading') : kind === 'list' ? '- ' + selection : kind === 'task' ? '- [ ] ' + selection : kind === 'code' ? '```\n' + selection + '\n```' : kind === 'table' ? '| Column | Column |\n| --- | --- |\n|  |  |' : '> ' + selection;
    if (current.source) {
      const from = current.raw.selectionStart;
      if (!replaceRaw(current, text, from, current.raw.selectionEnd)) return;
      if (kind === 'bold' && !selection) current.raw.setSelectionRange(from + 2, from + 2);
    }
    else current.live.insertMD(text);
    notify(current); authoredInput(current,{inputType:'format'+kind});
  }
  return { mount, beforeRender, restoreFocus, setValue, read, input, focus, toggleSource, insert, insertText, clear, dispose, selectionInfo, setTagCatalog, replaceMention, replaceTag: (query, token) => replaceMention(query, token, '#'), contains: node => !!session?.host.contains(node) };
}
