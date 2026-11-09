// One editor per account epoch. Application renders move this node, not its document.
export function createCaptureEditor({ owner, change, save, modeChanged }) {
  let session;
  const owned = current => session === current && current.key === owner()?.key && current.generation === owner()?.generation;
  const editable = current => current?.live?.vditor?.ir?.element;
  function read() {
    if (!session) return null;
    if (session.ready && !session.source) return session.live.getValue();
    return session.raw.value;
  }
  function notify(current) {
    if (!owned(current) || !current.host.isConnected || current.updating) return;
    const value = read(); current.value = value; change(value);
  }
  function activateLive(current) {
    if (!owned(current) || current.composing || !current.initialized) return;
    current.updating = true;
    current.live.setValue(current.raw.value, true);
    current.ready = true; current.source = false;
    const hadFocus = document.activeElement === current.raw;
    current.raw.hidden = true; current.surface.hidden = false;
    const input = editable(current); input.setAttribute('aria-label', 'New record'); input.setAttribute('role', 'textbox'); input.setAttribute('aria-multiline', 'true');
    current.updating = false; current.value = current.live.getValue(); change(current.value); modeChanged(false, true);
    if (hadFocus) input.focus({ preventScroll: true });
  }
  function dispose() {
    const previous = session; session = undefined;
    if (!previous) return;
    try { previous.live?.destroy(); } catch { /* Redaction must survive a third-party teardown failure. */ }
    previous.host.replaceChildren(); previous.host.remove();
  }
  function mount(slot, identity, value) {
    if (!slot) return;
    if (session && (session.key !== identity.key || session.generation !== identity.generation)) dispose();
    if (!session) {
      const host = document.createElement('div'); host.className = 'capture-editor';
      const raw = document.createElement('textarea'); raw.id = 'capture'; raw.setAttribute('aria-label', 'New record Markdown source');
      raw.placeholder = 'What’s on your mind?'; raw.spellcheck = true; raw.value = value;
      const surface = document.createElement('div'); surface.className = 'capture-live';
      host.append(raw, surface);
      const current = session = { ...identity, host, raw, surface, value, source: true, ready: false, updating: false };
      raw.addEventListener('input', () => notify(current));
      raw.addEventListener('compositionstart', () => { current.composing = true; });
      raw.addEventListener('compositionend', () => { current.composing = false; if (!current.ready) activateLive(current); });
      host.addEventListener('keydown', event => {
        if (!owned(current) || !host.isConnected || event.isComposing || event.keyCode === 229) return;
        if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
          event.preventDefault(); event.stopPropagation(); notify(current); save();
        }
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'b') {
          event.preventDefault(); event.stopPropagation(); insert('bold');
        }
      }, true);
      slot.replaceWith(host);
      if (typeof window.Vditor === 'function' && window.Lute && window.VditorI18n) {
        try {
          current.live = new window.Vditor(surface, {
            mode: 'ir', value, lang: 'en_US', i18n: window.VditorI18n, cdn: '/vendor/vditor',
            icon: '', toolbar: ['bold'], cache: { enable: false }, counter: { enable: false },
            placeholder: 'What’s on your mind?', height: 'auto', minHeight: 96,
            hint: { parse: false, emoji: {}, extend: [] }, link: { isOpen: false }, image: { isPreview: false },
            preview: { delay: 120, actions: [], hljs: { enable: false }, theme: { current: '', path: '' },
              markdown: { autoSpace: false, fixTermTypo: false, sanitize: true, codeBlockPreview: false, mathBlockPreview: false },
              render: { media: { enable: false } } },
            input: () => notify(current),
            after: () => {
              if (!owned(current)) return;
              // Keep the source authoritative until its IME candidate is committed.
              current.initialized = true; activateLive(current);
            }
          });
        } catch { surface.hidden = true; modeChanged(true, false); }
      } else { surface.hidden = true; modeChanged(true, false); }
    } else {
      const current = session;
      slot.replaceWith(current.host);
      if (value !== current.value) {
        current.updating = true; current.raw.value = value;
        if (current.ready) current.live.setValue(value, value === '');
        current.value = current.ready && !current.source ? current.live.getValue() : value; current.updating = false;
      }
      const selection = current.selection;
      if (selection?.anchor?.isConnected && selection.focus?.isConnected) {
        if (current.hadFocus) editable(current)?.focus({ preventScroll: true });
        const offset = (node, value) => Math.min(value, node.nodeType === 3 ? node.length : node.childNodes.length);
        // WebKit may retarget a range while the editor clears or reparses a block.
        try { window.getSelection()?.setBaseAndExtent(selection.anchor, offset(selection.anchor, selection.anchorOffset), selection.focus, offset(selection.focus, selection.focusOffset)); } catch { /* Keep focus if a pending library render retired this range. */ }
      } else if (current.hadFocus) focus();
      if (current.scroll !== undefined && editable(current)) editable(current).parentElement.scrollTop = current.scroll;
    }
    modeChanged(session.source, session.ready);
  }
  function beforeRender() {
    if (!session || !owned(session)) return;
    session.value = read(); change(session.value);
    const input = editable(session); const selection = window.getSelection();
    session.hadFocus = session.host.contains(document.activeElement);
    session.selection = selection?.anchorNode && session.host.contains(selection.anchorNode) ? {
      anchor: selection.anchorNode, anchorOffset: selection.anchorOffset, focus: selection.focusNode, focusOffset: selection.focusOffset
    } : null;
    session.scroll = input?.parentElement.scrollTop;
  }
  function focus() { if (session) (session.source ? session.raw : editable(session))?.focus({ preventScroll: true }); }
  function toggleSource() {
    const current = session; if (!current?.ready || !owned(current)) return;
    const value = read(); current.updating = true;
    if (current.source) current.live.setValue(value);
    else current.raw.value = value;
    current.source = !current.source; current.raw.hidden = !current.source; current.surface.hidden = current.source;
    current.updating = false; current.value = read(); change(current.value); modeChanged(current.source, true); focus();
  }
  function clear() {
    if (!session) return;
    session.updating = true; session.raw.value = '';
    if (session.ready) session.live.setValue('', true);
    session.value = ''; session.updating = false;
  }
  function insert(kind) {
    const current = session; if (!current || !owned(current)) return;
    focus();
    const selection = current.source ? current.raw.value.slice(current.raw.selectionStart, current.raw.selectionEnd) : current.live.getSelection();
    if (kind === 'bold' && !current.source) {
      // Delegate cursor placement and toggling to the editor's own formatting action.
      current.surface.querySelector('[data-type="bold"]').click(); notify(current); return;
    }
    const text = kind === 'tag' ? '#' : kind === 'bold' ? '**' + selection + '**' : kind === 'heading' ? '# ' + (selection || 'Heading') : kind === 'list' ? '- ' + selection : kind === 'task' ? '- [ ] ' + selection : kind === 'code' ? '```\n' + selection + '\n```' : kind === 'table' ? '| Column | Column |\n| --- | --- |\n|  |  |' : '> ' + selection;
    if (current.source) {
      const from = current.raw.selectionStart;
      current.raw.setRangeText(text, from, current.raw.selectionEnd, 'end');
      if (kind === 'bold' && !selection) current.raw.setSelectionRange(from + 2, from + 2);
    }
    else current.live.insertMD(text);
    notify(current);
  }
  return { mount, beforeRender, read, focus, toggleSource, insert, clear, dispose, contains: node => !!session?.host.contains(node) };
}
