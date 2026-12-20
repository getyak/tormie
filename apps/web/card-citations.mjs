import { icon } from './desktop-icons.mjs';
import { translator } from './interface-language.mjs';

// A citation is a pointer into host-verified evidence, never a read permission.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const LAYERS = new Set(['original_text', 'derived_transcript']);
const PREFIX = '#tormie-source/';

// A streaming fragment may stop anywhere inside an internal link. Keep
// its label readable until the normal Markdown + evidence checks can bind it.
// Never modify the saved message or construct a link from incomplete data.
export function pendingCitationText(text) {
  const start=text.lastIndexOf('](');
  if(start<0)return text;
  const target=text.slice(start+2);
  if(!PREFIX.startsWith(target)&&!target.startsWith(PREFIX))return text;
  if(/[)\s]/u.test(target))return text;
  const label=text.lastIndexOf('[',start);
  if(label<0||/[\]\n]/u.test(text.slice(label+1,start)))return text;
  return text.slice(0,label)+text.slice(label+1,start);
}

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
export function createCardCitations({ root = document, getOwner, resolveSource = () => null, loadSource, onOpenSource }) {
  const doc = root.ownerDocument || root;
  const win = doc.defaultView;
  const interfaceText = key => {
    try { return translator(doc.documentElement?.lang || 'en')(key); }
    catch { return translator('en')(key); }
  };
  let current = null, showTimer, closeTimer, disposed = false, sequence = 0, restoringFocus = false, heldFocus = null;
  const listeners = [];
  const groups = new WeakMap();
  const listen = (target, type, handler, options) => { target.addEventListener(type, handler, options); listeners.push(() => target.removeEventListener(type, handler, options)); };
  const find = target => target?.closest?.('a.card-citation[data-card-citation],button[data-source-preview]');
  const groupFor = anchor => anchor?.isConnected && inside(anchor) && !anchor.closest('[inert],[hidden]') ? groups.get(anchor) : null;
  function sourceTrigger(sources, { heading = 'Sources', label, renderAttachment, directRead = false } = {}) {
    const entries = (sources || []).filter(source => source?.record_id && Number.isSafeInteger(source.version) && source.version > 0
      || source?.sources?.some(ref => ref?.record_id && Number.isSafeInteger(ref.version) && ref.version > 0));
    if (!entries.length) return null;
    const trigger = part('button', 'source-preview-trigger');
    trigger.type = 'button';
    trigger.dataset.sourcePreview = '';
    trigger.setAttribute('aria-haspopup', 'dialog');
    trigger.setAttribute('aria-expanded', 'false');
    trigger.innerHTML = icon(heading === 'Sources' ? 'link' : 'book', 14);
    trigger.append(label || (entries.length === 1 ? interfaceText('chat.oneSource') : translator(doc.documentElement?.lang || 'en')('chat.sourceCount',{n:entries.length})));
    groups.set(trigger, { entries, heading, renderAttachment, directRead });
    return trigger;
  }
  const inside = element => element && (root === doc || root.contains(element));
  function trusted(anchor) {
    if (!anchor?.isConnected || !inside(anchor)) return null;
    const source = resolveSource(anchor);
    const normalized = normalizeCitation(source);
    return normalized && citationHref(normalized) === anchor.getAttribute('href') ? source : null;
  }
  function valid(value = current) {
    if (!value || current !== value || value.owner !== getOwner()) return false;
    if (value.group) return groupFor(value.anchor) === value.group;
    const source = trusted(value.anchor);
    return source && citationKey(source) === citationKey(value.source) && source.source_hash === value.source.source_hash
      && source.quote === value.source.quote && source.range_codepoints?.[0] === value.source.range_codepoints?.[0];
  }
  function restoreFocus(target) {
    if (!target?.isConnected) return;
    restoringFocus = true;
    try { target.focus({ preventScroll: true }); } finally { restoringFocus = false; }
  }
  function holdFocus(target) {
    if (!target) return;
    heldFocus = target;
    win.requestAnimationFrame(() => { if (heldFocus === target) heldFocus = null; });
  }
  function close({ focus = false } = {}) {
    clearTimeout(showTimer); clearTimeout(closeTimer); sequence++;
    const previous = current; current = null;
    if (!previous) return;
    previous.visibility?.disconnect();
    previous.controller.abort(); previous.panel.remove();
    previous.anchor.removeAttribute('aria-controls');
    if (previous.group) previous.anchor.setAttribute('aria-expanded', 'false');
    else previous.anchor.removeAttribute('aria-expanded');
    if (focus) restoreFocus(previous.anchor);
  }
  function position(value) {
    if (!valid(value)) { close(); return; }
    const anchor = value.anchor.getBoundingClientRect(), panel = value.panel;
    const viewport = win.visualViewport;
    const left = viewport?.offsetLeft || 0, top = viewport?.offsetTop || 0;
    const width = viewport?.width || win.innerWidth, height = viewport?.height || win.innerHeight;
    if (anchor.bottom < top || anchor.top > top + height || anchor.right < left || anchor.left > left + width) { close(); return; }
    const margin = 12, gap = 6;
    const narrow = value.group && width < 520;
    const maxWidth = Math.max(0, Math.min(value.group ? 408 : 360, width - margin * 2));
    const below = top + height - anchor.bottom - margin - gap;
    const above = anchor.top - top - margin - gap;
    const docked = narrow && Math.max(above, below) < 220;
    panel.style.width = `${maxWidth}px`;
    const available = docked ? height - margin * 2 : Math.max(above, below);
    panel.style.maxHeight = `${Math.max(0, value.group ? Math.min(420, available) : available)}px`;
    const rect = panel.getBoundingClientRect();
    const x = doc.defaultView.getComputedStyle(value.anchor).direction === 'rtl' ? anchor.right - rect.width : anchor.left;
    panel.style.left = `${narrow ? left + (width - rect.width) / 2 : Math.min(Math.max(left + margin, x), left + width - rect.width - margin)}px`;
    panel.style.top = `${docked ? top + height - rect.height - margin :
      Math.max(top + margin, rect.height <= below || below >= above ? anchor.bottom + gap : anchor.top - rect.height - gap)}px`;
  }
  function part(tag, className, text) {
    const node = doc.createElement(tag); node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function mount(value) {
    const { anchor, panel, group } = value;
    panel.addEventListener('pointerenter', () => clearTimeout(closeTimer));
    panel.addEventListener('pointerleave', event => {
      if (!value.pinned && !anchor.contains(event.relatedTarget) && !panel.contains(doc.activeElement)) scheduleClose();
    });
    (anchor.closest('dialog[open]') || doc.body).append(panel);
    if (typeof panel.showPopover === 'function') {
      panel.popover = 'manual';
      try { panel.showPopover(); } catch { panel.removeAttribute('popover'); }
    }
    anchor.setAttribute('aria-controls', panel.id);
    anchor.setAttribute('aria-expanded', 'true');
    if (group && value.pinned) focusPanel(value);
    position(value);
    if (group && valid(value)) {
      value.visibility = new win.IntersectionObserver(([entry]) => {
        if (current === value && (!entry.isIntersecting || !groupFor(anchor))) close();
      });
      value.visibility.observe(anchor);
    }
  }
  function focusPanel(value) {
    (value.panel.querySelector('.source-preview-open, .card-citation-open') || value.panel.querySelector('button'))?.focus({ preventScroll: true });
  }
  function showGroup(value) {
    const { group, panel, anchor } = value;
    const header = part('header', 'source-preview-header');
    header.append(part('h2', 'source-preview-title', group.heading));
    const dismiss = part('button', 'source-preview-dismiss');
    dismiss.type = 'button';
    dismiss.innerHTML = icon('close', 15);
    dismiss.setAttribute('aria-label', 'Close sources');
    dismiss.onclick = () => close({ focus: true });
    header.append(dismiss);
    const list = part('div', 'source-preview-list');
    function appendSources(parent, sources) {
      for (const source of sources) {
        if (!source?.record_id || !Number.isSafeInteger(source.version) || source.version < 1) {
          if (!source?.sources?.length) continue;
          const memory = part('section', 'source-preview-memory');
          memory.append(part('h3', 'source-preview-memory-title', source.title || 'Curated Memory'));
          if (source.text) excerpt(memory, source.text);
          appendSources(memory, source.sources);
          parent.append(memory);
          continue;
        }
        const entry = part('section', 'source-preview-entry');
        const name = source.coordinate === 'derived_transcript' ? 'Derived transcript'
          : source.purpose === 'attachment' ? 'Attachment record' : 'Original';
        const summary = part('div', 'source-preview-meta');
        summary.innerHTML = icon(source.coordinate === 'derived_transcript' ? 'annotation' : 'file', 15);
        summary.append(part('span', 'source-preview-kind', name + ' · v' + source.version));
        const date = source.captured_at && new Date(source.captured_at);
        if (date && Number.isFinite(+date)) {
          const time = part('time', 'source-preview-date', date.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' }));
          time.dateTime = source.captured_at;
          summary.append(time);
        }
        entry.append(summary);
        if (source.quote?.trim()) excerpt(entry, source.quote);
        for (const asset of source.assets || []) {
          if (group.renderAttachment) {
            entry.append(group.renderAttachment(asset, value.controller.signal, () => {
              if (valid(value)) position(value);
            }));
          } else {
            const file = part('p', 'source-preview-attachment-name');
            file.innerHTML = icon('paperclip', 14);
            file.append(part('span', '', asset.filename || 'Original attachment'));
            entry.append(file);
          }
        }
        const open = part('button', 'source-preview-open', source.coordinate === 'derived_transcript' ? 'Open transcript' : 'Open original');
        open.type = 'button';
        open.setAttribute('aria-label', name + ' · version ' + source.version);
        open.dataset.sourceRecord = source.record_id;
        open.dataset.sourceVersion = String(source.version);
        open.insertAdjacentHTML('beforeend', icon('right', 12));
        // WebKit otherwise focuses the outer workspace on mouse-down, dismissing the list before click.
        open.onmousedown = event => event.preventDefault();
        open.onclick = () => {
          if (valid(value)) { close({ focus: true }); void onOpenSource(source, anchor, group.entries); }
        };
        entry.append(open);
        parent.append(entry);
      }
    }
    function excerpt(parent, text) {
      const words = text.trim();
      const chars = Array.from(words.slice(0, 960));
      const lines = chars.slice(0, 420).join('').split('\n');
      const preview = lines.slice(0, 5).join('\n').trimEnd();
      parent.append(part('p', 'source-preview-excerpt', preview + (preview.length < words.length ? '…' : '')));
    }
    appendSources(list, group.entries);
    panel.append(header, list);
    mount(value);
  }
  async function show(anchor, { pinned = false, focus = false } = {}) {
    const group = groupFor(anchor);
    const source = group ? null : trusted(anchor), owner = getOwner();
    if ((!group && !source) || !owner || disposed) return;
    if (current?.anchor === anchor && valid()) {
      clearTimeout(closeTimer);
      if (pinned) current.pinned = true;
      if (focus) focusPanel(current);
      return;
    }
    close();
    const token = ++sequence;
    const panel = part('section', group ? 'source-preview-panel' : 'card-citation-preview');
    do { panel.id = `card-citation-preview-${++createCardCitations.counter}`; } while (doc.getElementById(panel.id));
    panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', group?.heading || 'Cited card');
    const value = current = { anchor, source, group, pinned, owner, panel, controller: new AbortController() };
    if (group) { showGroup(value); return; }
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
    open.addEventListener('click', () => { if (valid(value)) { close({ focus: true }); void onOpenSource(source,anchor); } });
    mount(value);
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
  function scheduleClose() {
    clearTimeout(showTimer); clearTimeout(closeTimer);
    if (!current?.pinned) closeTimer = setTimeout(() => close(), 200);
  }
  listen(root, 'pointerover', event => {
    if (event.pointerType === 'touch' || current?.pinned) return;
    const anchor = find(event.target); if (!anchor || anchor.contains(event.relatedTarget)) return;
    clearTimeout(showTimer); clearTimeout(closeTimer);
    showTimer = setTimeout(() => void show(anchor), 180);
  });
  listen(root, 'pointerout', event => {
    const anchor = find(event.target);
    if (anchor && !anchor.contains(event.relatedTarget) && !current?.panel.contains(event.relatedTarget) && doc.activeElement !== anchor) scheduleClose();
  });
  listen(root, 'focusin', event => {
    if (restoringFocus || heldFocus === event.target) return;
    const anchor = find(event.target);
    if (anchor && !groups.has(anchor) && !current?.pinned) {
      clearTimeout(showTimer); clearTimeout(closeTimer);
      if (current?.anchor === anchor && valid()) return;
      // Let keyboard focus finish scrolling the link into view before opening;
      // WebKit emits that scroll after focusin and would dismiss a new preview.
      const ticket = ++sequence;
      win.requestAnimationFrame(() => { if (ticket === sequence && doc.activeElement === anchor) void show(anchor); });
    }
    else if (current?.panel.contains(event.target)) clearTimeout(closeTimer);
  });
  listen(doc, 'focusout', event => {
    const value = current;
    if (!value || event.relatedTarget === value.anchor || value.panel.contains(event.relatedTarget)) return;
    if (value.group && value.pinned && !event.relatedTarget && !value.tabbed) return;
    queueMicrotask(() => {
      if (current !== value || doc.activeElement === value.anchor || value.panel.contains(doc.activeElement)) return;
      if (value.group && value.pinned) close();
      else if (!value.panel.matches(':hover')) scheduleClose();
    });
  });
  listen(root, 'click', event => {
    const anchor = find(event.target); if (!anchor) return;
    event.preventDefault();
    if (groups.has(anchor)) {
      const group = groupFor(anchor);
      if (group?.directRead && getOwner() && group.entries.every(item => item.record_id && !item.assets?.length)) {
        close();
        void onOpenSource(group.entries[0], anchor, group.entries);
        return;
      }
      if (current?.anchor === anchor && current.pinned) close({ focus: true });
      else void show(anchor, { pinned: true, focus: true });
      return;
    }
    const source = trusted(anchor);
    if (source && getOwner()) { close(); void onOpenSource(source,anchor); }
  });
  listen(doc, 'pointerdown', event => {
    if (!current) { if (!find(event.target)) clearTimeout(showTimer); return; }
    current.tabbed = false;
    if (current.group && current.panel.contains(event.target)) current.pinned = true;
    else if (!current.anchor.contains(event.target) && !current.panel.contains(event.target)) close();
  }, true);
  listen(doc, 'keydown', event => {
    if (current) current.tabbed = event.key === 'Tab';
    if (event.key === 'Escape' && current) { event.preventDefault(); event.stopPropagation(); close({ focus: current.panel.contains(doc.activeElement) }); }
    else if (event.key === 'ArrowDown' && groupFor(event.target)) { event.preventDefault(); void show(event.target, { pinned: true, focus: true }); }
    else if (event.key === 'ArrowDown' && current?.anchor === event.target && valid()) { event.preventDefault(); focusPanel(current); }
  }, true);
  listen(doc, 'scroll', event => {
    if (current && !current.panel.contains(event.target)) {
      if (current.pinned || doc.activeElement === current.anchor) position(current);
      else close();
    }
  }, true);
  listen(doc, 'wheel', event => { if (current && !current.pinned && !current.panel.contains(event.target)) close(); }, { capture: true, passive: true });
  listen(win, 'resize', () => { if (current?.pinned) position(current); else close(); });
  if (win.visualViewport) {
    listen(win.visualViewport, 'resize', () => { if (current) position(current); });
    listen(win.visualViewport, 'scroll', () => { if (current) position(current); });
  }
  const observer = new win.MutationObserver(() => { if (current && !valid()) close(); });
  observer.observe(root === doc ? doc.documentElement : root, { childList: true, subtree: true });
  return {
    sourceTrigger,
    reset: () => close(),
    restoreFocus,
    holdFocus,
    reconcile: () => { if (current && !valid()) close(); },
    dispose: () => { disposed = true; close(); observer.disconnect(); for (const remove of listeners) remove(); }
  };
}
createCardCitations.counter = 0;
