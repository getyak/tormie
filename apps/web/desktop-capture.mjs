// Layout observes the retained writer; it never reads/writes its Markdown API,
// replaces a document node, or changes the user's selection/composition.
export function createCaptureLayout({ getIdentity, documentPane, animateLines = true }) {
  let current, disposed = false;
  const owned = state => current === state && state.shell.isConnected && state.identity === getIdentity();

  function caretRect(state, input) {
    if (input.tagName !== 'TEXTAREA') {
      const selection = state.window.getSelection();
      if (!selection?.isCollapsed || !input.contains(selection.anchorNode)) return;
      const range = selection.getRangeAt(0);
      const rect = [...range.getClientRects()].at(-1) || range.getBoundingClientRect();
      // Return can leave the range on an empty block with no text rectangle.
      if (!rect.height && selection.anchorNode.matches?.('p:empty, p:has(> br:only-child)')) {
        return selection.anchorNode.getBoundingClientRect();
      }
      return rect;
    }
    if (input.selectionStart !== input.selectionEnd) return;
    // Textarea has no Range API. A transient, inert text measurement preserves
    // tabs, wrapping and Unicode without touching the actual input document.
    const style = state.window.getComputedStyle(input), mirror = state.document.createElement('div');
    for (const property of ['boxSizing', 'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'lineHeight', 'letterSpacing', 'wordSpacing', 'textIndent', 'tabSize', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth']) mirror.style[property] = style[property];
    Object.assign(mirror.style, { position: 'fixed', left: '0', top: '0', width: input.getBoundingClientRect().width + 'px', whiteSpace: 'pre-wrap', overflowWrap: 'break-word', visibility: 'hidden', pointerEvents: 'none' });
    mirror.setAttribute('aria-hidden', 'true');
    const marker = state.document.createElement('span'); marker.textContent = '\u200b';
    mirror.append(state.document.createTextNode(input.value.slice(0, input.selectionStart)), marker, state.document.createTextNode(input.value.slice(input.selectionEnd)));
    state.document.body.append(mirror);
    const measured = marker.getBoundingClientRect(), origin = mirror.getBoundingClientRect(), box = input.getBoundingClientRect();
    const height = measured.height || parseFloat(style.lineHeight) || 27;
    const top = box.top + measured.top - origin.top;
    mirror.remove();
    return { top, bottom: top + height, height };
  }

  function revealCaret(state) {
    const input = state.document.activeElement;
    if (!state.editor.contains(input) || state.pane.scrollHeight <= state.pane.clientHeight) return;
    const rect = caretRect(state, input);
    if (!rect?.height) return;
    const pane = state.pane.getBoundingClientRect(), footer = state.footer?.getBoundingClientRect();
    const top = pane.top + 12, bottom = Math.min(pane.bottom - 12, footer?.top ?? pane.bottom) - 8;
    if (rect.bottom > bottom) state.pane.scrollTop += rect.bottom - bottom;
    else if (rect.top < top) state.pane.scrollTop -= top - rect.top;
  }

  function settleLine(state) {
    const { slot, previousHeight, pane, window } = state;
    state.previousHeight = undefined;
    const height = state.editor.getBoundingClientRect().height;
    // Sample the visible height so a second Return or Backspace can interrupt
    // the previous movement. Never clip the new line to finish an animation.
    const from = Math.max(0, previousHeight - height);
    if (Math.abs(slot.getBoundingClientRect().height - previousHeight) < .5) return;
    state.motion?.cancel();
    // Once the document scrolls the footer is stationary. Don't animate the
    // scroll range or let a multiline deletion hold open a large empty space.
    const space = parseFloat(window.getComputedStyle(slot).paddingBottom);
    if (!space || from > space * 2 + 1 || pane.scrollHeight > pane.clientHeight || !height) return;
    state.motion = slot.animate([{paddingBottom: from + 'px'}, {paddingBottom: space + 'px'}],
      {duration: 155, easing: 'cubic-bezier(.25,.55,.25,1)'});
  }

  function measure(state) {
    if (!owned(state)) return;
    const raw = state.editor.querySelector(':scope > textarea');
    if (raw && !raw.hidden && !state.nativeSizing && raw.getClientRects().length) {
      // Reset the measurement constraint so deletion can shrink as well as grow.
      // All writes are geometry only; the textarea value and range stay intact.
      const previous = raw.style.height, scrollTop = state.pane.scrollTop;
      raw.style.height = '0px';
      const style = state.window.getComputedStyle(raw);
      state.typography=style.font+'|'+style.lineHeight;
      const border = parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth);
      const height = Math.max(parseFloat(style.minHeight)||88, raw.scrollHeight + (style.boxSizing === 'border-box' ? border : -parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)));
      const next = Math.ceil(height) + 'px';
      raw.style.height = previous === next ? previous : next;
      raw.scrollTop = 0;
      // The temporary collapse can clamp the outer viewport to zero. Restore
      // its position after expansion, including when a selected range means
      // caret reveal is intentionally inactive. Actual deletion still clamps
      // naturally to the new content extent.
      state.pane.scrollTop = scrollTop;
    }
    if (state.previousHeight !== undefined) settleLine(state);
    if (state.reveal) { state.reveal = false; revealCaret(state); }
  }

  function schedule(state, reveal = false) {
    if (!owned(state)) return;
    state.reveal ||= reveal;
    if (state.frame) return;
    state.frame = state.window.requestAnimationFrame(() => {
      state.frame = 0;
      measure(state);
    });
  }

  function reset() {
    const state = current; current = undefined;
    if (!state) return;
    state.observer.disconnect(); state.resize?.disconnect();
    state.motion?.cancel();
    state.window.cancelAnimationFrame(state.frame);
    for (const [node, event, listener, capture] of state.listeners) node.removeEventListener(event, listener, capture);
    if (state.shell.dataset.captureLayout === 'fluid') delete state.shell.dataset.captureLayout;
  }

  function attach(shell) {
    if (disposed) return;
    if (current?.shell === shell && current.identity === getIdentity()) {
      if (!documentPane) shell.dataset.captureLayout='fluid';
      measure(current);
      return;
    }
    reset();
    const editor = shell?.querySelector('.capture-editor'), pane = documentPane || shell?.querySelector(shell?.dataset.capturePosition==='pinned'?'.capture-dock':'.records-pane');
    if (!editor || !pane) return;
    const document = shell.ownerDocument, window = document.defaultView;
    const state = current = { shell, pane, editor, footer: shell.querySelector('.capture-footer'), identity: getIdentity(), document, window, frame: 0, reveal: false, listeners: [] };
    // The docked Notes writer already has a flex layout and a separate footer.
    // Only older hosts need manual textarea measurement in that layout.
    state.nativeSizing = documentPane && window.CSS.supports('field-sizing', 'content');
    if (!documentPane) shell.dataset.captureLayout = 'fluid';
    const listen = (node, event, listener, capture = false) => {
      node.addEventListener(event, listener, capture);
      state.listeners.push([node, event, listener, capture]);
    };
    state.slot = documentPane && editor.closest('[data-capture-editor]');
    if (state.slot) listen(state.slot, 'click', event => {
      if (event.target === state.slot && owned(state) && window.getSelection()?.isCollapsed) {
        editor.querySelector('textarea:not([hidden]), .capture-live:not([hidden]) [contenteditable=true]')?.focus({preventScroll:true});
      }
    });
    if (animateLines && state.slot?.animate) {
      const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
      listen(editor, 'keydown', event => {
        if (!owned(state) || reduced.matches || event.isComposing || event.keyCode === 229 ||
            event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented ||
            !['Enter', 'Backspace', 'Delete'].includes(event.key)) return;
        state.previousHeight ??= state.slot.getBoundingClientRect().height;
        schedule(state, true);
      }, true);
      listen(reduced, 'change', () => { state.motion?.cancel(); state.previousHeight = undefined; });
    }
    for (const event of ['input', 'keyup', 'focusin', 'paste', 'compositionupdate', 'compositionend']) listen(editor, event, () => schedule(state, true));
    listen(window, 'resize', () => schedule(state, true));
    // Ignore style changes produced by textarea sizing. Vditor's asynchronous
    // block updates and raw/live visibility changes are the observed inputs.
    state.observer = new window.MutationObserver(records => {if(records.every(record=>record.type==='attributes'&&record.attributeName==='style')){const raw=state.editor.querySelector(':scope > textarea');if(!raw)return;const style=window.getComputedStyle(raw);if(state.typography===style.font+'|'+style.lineHeight)return;}schedule(state,true);});
    state.observer.observe(editor, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['hidden','style'] });
    if (window.ResizeObserver) {
      let width = editor.getBoundingClientRect().width;
      state.resize = new window.ResizeObserver(() => {
        const next = editor.getBoundingClientRect().width;
        if (next !== width) { width = next; schedule(state, true); }
      });
      state.resize.observe(editor);
    }
    measure(state);
  }

  return { attach, refresh: () => { if (current) measure(current); }, reset, dispose: () => { reset(); disposed = true; } };
}
