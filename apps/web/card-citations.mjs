// A citation is a pointer into host-verified evidence, never a read permission.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const LAYERS = new Set(['original_text', 'derived_transcript']);
const PREFIX = '#tormie-source/';

export function normalizeCitation(value) {
  if (!value || !UUID.test(value.record_id || '') || !Number.isSafeInteger(value.version) || value.version < 1) return null;
  const coordinate = value.coordinate ?? 'original_text';
  if (!LAYERS.has(coordinate) || (value.source_hash !== undefined && (typeof value.source_hash !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(value.source_hash)))) return null;
  return { record_id: value.record_id.toLowerCase(), version: value.version, coordinate,
    ...(value.source_hash ? { source_hash: value.source_hash } : {}),
    ...(typeof value.captured_at === 'string' && Number.isFinite(Date.parse(value.captured_at)) ? { captured_at: value.captured_at } : {}) };
}
export function citationKey(value) {
  const ref = normalizeCitation(value);
  return ref ? `${ref.record_id}:${ref.version}:${ref.coordinate}` : '';
}
export function citationHref(value) {
  const ref = normalizeCitation(value);
  return ref ? `${PREFIX}${ref.record_id}/${ref.version}/${ref.coordinate}` : '';
}
export function citationPassage(source) {
  const { quote, range_codepoints: range } = source || {};
  if (!source?.source_hash || typeof quote !== 'string' || !quote || !Array.isArray(range) || range.length !== 2 || !range.every(Number.isSafeInteger)) return null;
  if (range[0] < 0 || range[1] - range[0] !== [...quote].length) return null;
  return { quote, range_codepoints: [...range] };
}
export function citationPassageOffset(text, source) {
  const passage = citationPassage(source);
  if (!passage || passage.range_codepoints[1] > text.length) return -1;
  const [start] = passage.range_codepoints;
  let count = 0, offset = 0;
  for (const char of text) {
    if (count === start) break;
    count++;
    offset += char.length;
  }
  return count === start && text.startsWith(passage.quote, offset) ? offset : -1;
}
export function citationFromHref(href, sources = []) {
  if (typeof href !== 'string' || !href.startsWith(PREFIX)) return null;
  const match = /^#tormie-source\/([^/]+)\/([1-9]\d*)\/(original_text|derived_transcript)$/.exec(href);
  if (!match) return null;
  const ref = normalizeCitation({ record_id: match[1], version: Number(match[2]), coordinate: match[3] });
  if (!ref) return null;
  const found = sources.map(source => ({ source, ref: normalizeCitation(source) }))
    .filter(item => citationKey(item.ref) === citationKey(ref));
  // Conflicting revision hashes must not select an arbitrary original.
  if (!found.length || new Set(found.map(item => item.ref.source_hash).filter(Boolean)).size > 1) return null;
  const selected = found.find(item => item.ref.source_hash) || found[0];
  return { ...selected.ref, ...citationPassage(selected.source) };
}
export function citationAttributes(href, sources) {
  const ref = citationFromHref(href, sources);
  return ref ? { href: citationHref(ref), className: 'card-citation', 'data-card-citation': JSON.stringify(normalizeCitation(ref)), 'aria-haspopup': 'dialog' } : null;
}

// One transient, demand-loaded preview per surface. No record text is persisted
// or prefetched, and every open resolves its source against the current host.
export function createCardCitations({ root = document, getOwner, resolveSource, loadSource, onOpenSource }) {
  const doc = root.ownerDocument || root;
  const win = doc.defaultView;
  let current = null, showTimer, closeTimer, disposed = false, sequence = 0, restoringFocus = false;
  const listeners = [];
  const listen = (target, type, handler, options) => { target.addEventListener(type, handler, options); listeners.push(() => target.removeEventListener(type, handler, options)); };
  const find = target => target?.closest?.('a.card-citation[data-card-citation]');
  const inside = element => element && (root === doc || root.contains(element));
  function trusted(anchor) {
    if (!anchor?.isConnected || !inside(anchor)) return null;
    const source = resolveSource(anchor);
    const normalized = normalizeCitation(source);
    return normalized && citationHref(normalized) === anchor.getAttribute('href') ? source : null;
  }
  function valid(value = current) {
    if (!value || current !== value || value.owner !== getOwner()) return false;
    const source = trusted(value.anchor);
    return source && citationKey(source) === citationKey(value.source) && source.source_hash === value.source.source_hash
      && source.quote === value.source.quote && source.range_codepoints?.[0] === value.source.range_codepoints?.[0];
  }
  function restoreFocus(target) {
    if (!target?.isConnected) return;
    restoringFocus = true;
    try { target.focus({ preventScroll: true }); } finally { restoringFocus = false; }
  }
  function close({ focus = false } = {}) {
    clearTimeout(showTimer); clearTimeout(closeTimer); sequence++;
    const previous = current; current = null;
    if (!previous) return;
    previous.controller.abort(); previous.panel.remove();
    previous.anchor.removeAttribute('aria-controls'); previous.anchor.removeAttribute('aria-expanded');
    if (focus) restoreFocus(previous.anchor);
  }
  function position(value) {
    if (!valid(value)) { close(); return; }
    const anchor = value.anchor.getBoundingClientRect(), panel = value.panel;
    const viewport = win.visualViewport;
    const left = viewport?.offsetLeft || 0, top = viewport?.offsetTop || 0;
    const width = viewport?.width || win.innerWidth, height = viewport?.height || win.innerHeight;
    if (anchor.bottom < top || anchor.top > top + height || anchor.right < left || anchor.left > left + width) { close(); return; }
    panel.style.maxWidth = `${Math.max(0, Math.min(360, width - 24))}px`;
    panel.style.maxHeight = `${Math.max(0, height - 24)}px`;
    const rect = panel.getBoundingClientRect();
    const below = anchor.bottom + 8;
    const above = anchor.top - rect.height - 8;
    panel.style.left = `${Math.min(Math.max(left + 12, anchor.left), Math.max(left + 12, left + width - rect.width - 12))}px`;
    panel.style.top = `${Math.max(top + 12, Math.min(below + rect.height <= top + height - 12 ? below : above, top + height - rect.height - 12))}px`;
  }
  function part(tag, className, text) {
    const node = doc.createElement(tag); node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  async function show(anchor) {
    const source = trusted(anchor), owner = getOwner();
    if (!source || !owner || disposed) return;
    if (current?.anchor === anchor && valid()) { clearTimeout(closeTimer); return; }
    close(); const token = ++sequence;
    const panel = part('section', 'card-citation-preview');
    do { panel.id = `card-citation-preview-${++createCardCitations.counter}`; } while (doc.getElementById(panel.id));
    panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', 'Cited card');
    const header = part('header', 'card-citation-preview-heading');
    const ref = normalizeCitation(source);
    header.append(part('span', 'card-citation-layer', `${ref.coordinate === 'derived_transcript' ? 'Derived transcript' : 'Original note'} · v${ref.version}`));
    if (ref.captured_at) {
      const time = part('time', 'card-citation-date', new Date(ref.captured_at).toLocaleString([], { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }));
      time.dateTime = ref.captured_at; header.append(time);
    }
    const body = part('div', 'card-citation-preview-body');
    const status = part('p', 'card-citation-preview-status', 'Loading this card…'); status.setAttribute('role', 'status');
    body.append(status); panel.append(header, body);
    const footer = part('footer', 'card-citation-preview-footer');
    const open = part('button', 'card-citation-open', 'Open cited version'); open.type = 'button'; footer.append(open); panel.append(footer);
    const value = current = { anchor, source, owner, panel, controller: new AbortController() };
    open.addEventListener('click', () => { if (valid(value)) { close(); void onOpenSource(source,anchor); } });
    panel.addEventListener('pointerenter', () => clearTimeout(closeTimer));
    panel.addEventListener('pointerleave', event => { if (!anchor.contains(event.relatedTarget) && !panel.contains(doc.activeElement)) scheduleClose(); });
    (anchor.closest('dialog[open]') || doc.body).append(panel);
    // A reader may scroll or clip its dialog contents. Joining the browser's
    // top layer keeps this small preview visible and clickable beyond its edge.
    if (typeof panel.showPopover === 'function') {
      panel.popover = 'manual';
      try { panel.showPopover(); } catch { panel.removeAttribute('popover'); }
    }
    anchor.setAttribute('aria-controls', panel.id); anchor.setAttribute('aria-expanded', 'true');
    position(value);
    if (!valid(value)) return;
    try {
      const result = await loadSource(source, { signal: value.controller.signal });
      if (sequence !== token || !valid(value)) return;
      const returned = normalizeCitation(result?.ref);
      if (!returned || citationKey(returned) !== citationKey(source) || (source.source_hash && returned.source_hash !== source.source_hash) || typeof result.text !== 'string') throw new Error('This cited version could not be verified.');
      const points = Array.from(result.text), shortened = points.length > 4000;
      body.replaceChildren(part('p', 'card-citation-preview-text', points.slice(0, 4000).join('') || 'This source has no text.'));
      if (result.text_truncated || shortened) footer.prepend(part('span', 'card-citation-preview-limit', 'Excerpt'));
      position(value);
    } catch (error) {
      if (sequence !== token || !valid(value) || value.controller.signal.aborted) return;
      // Source responses may contain private diagnostic details; keep UI errors bounded.
      status.textContent = 'This cited card is unavailable. Open the source to check its saved version.';
      panel.dataset.unavailable = 'true'; position(value);
    }
  }
  function scheduleClose() { clearTimeout(showTimer); clearTimeout(closeTimer); closeTimer = setTimeout(() => close(), 180); }
  listen(root, 'pointerover', event => {
    if (event.pointerType === 'touch') return;
    const anchor = find(event.target); if (!anchor || anchor.contains(event.relatedTarget)) return;
    clearTimeout(showTimer); clearTimeout(closeTimer);
    showTimer = setTimeout(() => void show(anchor), 180);
  });
  listen(root, 'pointerout', event => {
    const anchor = find(event.target);
    if (anchor && !anchor.contains(event.relatedTarget) && !current?.panel.contains(event.relatedTarget) && doc.activeElement !== anchor) scheduleClose();
  });
  listen(root, 'focusin', event => {
    if (restoringFocus) return;
    const anchor = find(event.target);
    if (anchor) {
      clearTimeout(showTimer); clearTimeout(closeTimer);
      if (current?.anchor === anchor && valid()) return;
      // Let keyboard focus finish scrolling the link into view before opening;
      // WebKit emits that scroll after focusin and would dismiss a new preview.
      const ticket = ++sequence;
      win.requestAnimationFrame(() => { if (ticket === sequence && doc.activeElement === anchor) void show(anchor); });
    }
    else if (current?.panel.contains(event.target)) clearTimeout(closeTimer);
  });
  listen(doc, 'focusout', () => { if (current) queueMicrotask(() => { if (current && doc.activeElement !== current.anchor && !current.panel.contains(doc.activeElement) && !current.panel.matches(':hover')) scheduleClose(); }); });
  listen(root, 'click', event => {
    const anchor = find(event.target); if (!anchor) return;
    event.preventDefault(); const source = trusted(anchor);
    if (source && getOwner()) { close(); void onOpenSource(source,anchor); }
  });
  listen(doc, 'pointerdown', event => { if (current && !current.anchor.contains(event.target) && !current.panel.contains(event.target)) close(); }, true);
  listen(doc, 'keydown', event => {
    if (event.key === 'Escape' && current) { event.preventDefault(); event.stopPropagation(); close({ focus: current.panel.contains(doc.activeElement) }); }
    else if (event.key === 'ArrowDown' && current?.anchor === event.target && valid()) { event.preventDefault(); current.panel.querySelector('button')?.focus(); }
  }, true);
  listen(doc, 'scroll', event => {
    if (current && !current.panel.contains(event.target)) {
      if (doc.activeElement === current.anchor) position(current);
      else close();
    }
  }, true);
  listen(doc, 'wheel', event => { if (current && !current.panel.contains(event.target)) close(); }, { capture: true, passive: true });
  listen(win, 'resize', () => close());
  const observer = new win.MutationObserver(() => { if (current && !valid()) close(); });
  observer.observe(root === doc ? doc.documentElement : root, { childList: true, subtree: true });
  return {
    reset: () => close(),
    restoreFocus,
    reconcile: () => { if (current && !valid()) close(); },
    dispose: () => { disposed = true; close(); observer.disconnect(); for (const remove of listeners) remove(); }
  };
}
createCardCitations.counter = 0;
