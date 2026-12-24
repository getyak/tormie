import {desktopCard, desktopMarkdown, desktopNoteLink, standaloneNoteURL} from './desktop-view.mjs';
import { activeTranslator } from './interface-language.mjs';
const say = (key, args) => activeTranslator()(key, args);
import {icon} from './desktop-icons.mjs';
import {createCaptureEditor, canRenderNoteLive, writingAnchor} from './writing-editor.mjs';
import {mountNoteFormatting} from './note-tools.mjs';
import {loadEditor} from './capture-workspace.mjs';

function writing(text) {
  const link = standaloneNoteURL(text);
  if (link) return desktopNoteLink(link);
  const html = desktopMarkdown(text, {interactiveTags: false});
  if (html || !text.trim()) return html;
  // A reference definition on its own renders no Markdown. Keep it reviewable.
  const raw = document.createElement('p');
  raw.textContent = text;
  return raw.outerHTML;
}

// Reuse the Notes frame without giving a draft, transcript or excerpt an
// editable feed identity. Only the caller can attach a real decision.
export function agentNoteCard(text, label, {symbol = 'records', actions = '', details = ''} = {}) {
  const surface = document.createElement('div');
  surface.className = 'agent-note-surface';
  surface.innerHTML = desktopCard({
    label, classes: 'agent-note-card', writing: writing(text), actions, details,
    heading: '<span class="agent-note-label">' + icon(symbol, 15) + '<span></span></span>',
  });
  surface.querySelector('.agent-note-label span').textContent = label;
  return surface;
}

export function validNote(text) {
  return typeof text === 'string' && !!text.trim() && new TextEncoder().encode(text).length <= 16384;
}

// Keep the exact Markdown separate from its rendering. The editor stays mounted
// through preview and polling to preserve undo history.
export function mountNoteReview(host, {value, locked, decisions, isCurrent}) {
  const toggle = '<button type="button" data-note-mode>' + icon('edit', 14) + 'Edit</button>';
  const surface = agentNoteCard(value, 'Note draft', {
    actions: locked ? '' : toggle,
    details: '<div class="inline-editor" hidden><div data-inline-writing><div></div></div>' +
      '<div class="inline-edit-tools" role="group" aria-label="Formatting"></div></div>' +
      '<p class="inline-error" role="status"></p>' + decisions,
  });
  surface.dataset.noteReview = '';
  host.replaceChildren(surface);
  const card = surface.firstElementChild;
  const body = card.querySelector('.record-body');
  const editor = card.querySelector('.inline-editor');
  const tools = editor.querySelector('.inline-edit-tools');
  const mode = card.querySelector('[data-note-mode]');
  const status = card.querySelector('.inline-error');
  const identity = {key: crypto.randomUUID(), generation: 1};
  let writer, composing = false, observer;
  const read = () => writer?.read() ?? value;

  function grow() {
    const field = writer?.input();
    if (editor.hidden || field?.tagName !== 'TEXTAREA' || !field.clientWidth) return;
    // Measuring a long draft at zero height can scroll the thread back to its top.
    const scroller = card.closest('.message-scroller');
    const top = scroller?.scrollTop;
    field.style.height = '0px';
    field.style.height = field.scrollHeight + 'px';
    if (scroller) scroller.scrollTop = top;
  }
  function change(text) {
    const valid = validNote(text);
    status.textContent = valid || composing ? '' : text.trim() ? say('notecard.tooLong') : say('notecard.addText');
    for (const button of card.querySelectorAll('[data-decision="allow"]:not([data-locked])')) {
      button.disabled = !valid || composing;
    }
    grow();
  }
  function preview() {
    if (composing) return;
    writer.beforeRender();
    const text = read();
    body.innerHTML = writing(text);
    body.hidden = false;
    editor.hidden = true;
    mode.innerHTML = icon('edit', 14) + 'Edit';
    mode.focus({preventScroll: true});
    change(text);
  }
  function edit(anchor) {
    if (!isCurrent()) return;
    body.hidden = true;
    editor.hidden = false;
    mode.innerHTML = icon('book', 15) + 'Preview';
    if (!writer) {
      const source = mountNoteFormatting(tools, () => writer, {sourceToggle: true});
      writer = createCaptureEditor({
        owner: () => isCurrent() ? identity : null, inputID: 'review-' + identity.key,
        accessibilityName: say('notecard.noteText'), placeholder: say('capture.write'),
        canRenderLive: canRenderNoteLive, losslessSource: true, loadRuntime: loadEditor,
        change, save: preview,
        modeChanged(raw, ready, switchable) {
          source.setAttribute('aria-pressed', String(raw));
          source.disabled = !switchable;
          source.title = ready && !switchable ? say('notecard.markdownNotice') : say('notes.markdown');
          grow();
        },
      });
      writer.mount(editor.querySelector('[data-inline-writing] > div'), identity, value);
      let width;
      observer = new ResizeObserver(([entry]) => {
        if (width !== entry.contentRect.width) {
          width = entry.contentRect.width;
          grow();
        }
      });
      observer.observe(editor);
    }
    grow();
    if (anchor) writer.focusAt(anchor);
    else {
      writer.focus();
      writer.restoreFocus();
    }
  }
  if (!locked) {
    // Keep the selection in the editor until beforeRender captures it.
    mode.onmousedown = event => {
      if (!editor.hidden && event.button === 0) event.preventDefault();
    };
    mode.onclick = () => editor.hidden ? edit() : preview();
    body.onclick = event => {
      const selection = document.getSelection();
      if (event.target.closest('a,summary,button,input') || !selection?.isCollapsed) return;
      edit(selection.rangeCount ? writingAnchor(body, selection.getRangeAt(0)) : null);
    };
    // Vditor consumes Escape on the editable surface before it bubbles.
    editor.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || event.isComposing || composing || event.keyCode === 229 || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      preview();
    }, true);
    editor.addEventListener('compositionstart', () => {
      composing = true;
      change(read());
    });
    editor.addEventListener('compositionend', () => {
      composing = false;
      queueMicrotask(() => change(read()));
    });
  }
  return {
    read: () => composing ? null : read(),
    dispose() { observer?.disconnect(); writer?.dispose(); },
  };
}
