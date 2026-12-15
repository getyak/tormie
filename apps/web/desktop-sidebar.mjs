const STORAGE_KEY = 'tormie.macos.sidebar.v1';
const DEFAULT_WIDTH = 252, MIN_WIDTH = 180, MAX_WIDTH = 360, COLLAPSE_AT = 168, RAIL_WIDTH = 60;
const clamp = value => Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, value));

// Geometry is device-local. Identity is used only to reject retired interactions;
// neither identity nor authoring content is ever persisted or inspected here.
export function createSidebarLayout({ getIdentity = () => null, defaultWidth = DEFAULT_WIDTH, webHeader, sidebarPreferences } = {}) {
  let width = defaultWidth, collapsed = false;
  try {
    const value = sidebarPreferences?.geometry ?? JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (value && !Array.isArray(value) && Object.keys(value).length === 2 &&
      Number.isFinite(value.width) && value.width >= MIN_WIDTH && value.width <= MAX_WIDTH && typeof value.collapsed === 'boolean') {
      width = value.width; collapsed = value.collapsed;
      if (sidebarPreferences?.canImport && !sidebarPreferences.geometry) sidebarPreferences.save({geometry:{width,collapsed}});
    }
  } catch { /* Geometry remains usable when storage is unavailable. */ }
  let shell, sidebar, separator, scrim, win, observer, listeners = [];
  let mode, attachedOwner, peek = false, open = false, drag, enterTimer, leaveTimer, leaveDeadline, trigger, triggerOwner;
  const covered = new Map();
  const identity = () => JSON.stringify(getIdentity());
  const persist = () => {
    const geometry = { width, collapsed };
    if (sidebarPreferences) return sidebarPreferences.save({geometry});
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(geometry)); } catch { /* Device preference is optional. */ }
  };
  const clearTimers = () => { clearTimeout(enterTimer); clearTimeout(leaveTimer); enterTimer = leaveTimer = leaveDeadline = undefined; };
  // Temporarily growing the window for a discussion must not also open navigation.
  let drawerHeld = false;
  function holdDrawer(value) {
    drawerHeld = value && mode === 'drawer';
    syncMode();
  }
  const getMode = () => shell.classList.contains('quick-note') ? 'hidden' : drawerHeld || win.innerWidth < 700 ? 'drawer' : 'desktop';
  const geometry = () => drag ? drag.geometry : { width, collapsed };
  const toggleControl = () => shell.querySelector('#sidebar-toggle') || shell.parentElement?.querySelector('#sidebar-toggle');
  function restoreCovered(nextShell) {
    // A host can clone its current shell before reattaching. Restore this
    // controller's derived attributes on that clone as well as the old nodes.
    const cloned = nextShell && nextShell !== shell && nextShell.dataset.sidebarMode === shell?.dataset.sidebarMode && nextShell.dataset.sidebarState === shell?.dataset.sidebarState;
    for (const [node, previous] of covered) {
      if (cloned) {
        const path = []; let current = node;
        while (current?.parentElement && current !== shell) { path.unshift([...current.parentElement.children].indexOf(current)); current = current.parentElement; }
        const copy = current === shell ? path.reduce((parent, index) => parent?.children[index], nextShell) : null;
        if (copy?.inert) copy.inert = previous;
      }
      node.inert = previous;
    }
    covered.clear();
  }
  function coverWriting(active) {
    if (!active) { restoreCovered(); return; }
    const toggle = shell.querySelector('#sidebar-toggle');
    const cover = node => {
      if (node === sidebar || node === scrim || node === separator || node === toggle) return;
      // Web keeps its toggle inside the main frame; leave that entrance usable.
      if (toggle && node.contains(toggle)) { for (const child of node.children) cover(child); return; }
      if (!covered.has(node)) covered.set(node, node.inert);
      node.inert = true;
    };
    for (const child of shell.children) cover(child);
  }
  function restoreTrigger(focused) {
    if (!focused || !(sidebar.contains(focused) || focused === scrim)) return;
    if (triggerOwner === identity() && trigger?.isConnected && !trigger.closest('[inert]')) trigger.focus({ preventScroll: true });
    else focused.blur?.();
  }
  function paint(restoreFocus = true) {
    if (!shell) return;
    const focused = shell.ownerDocument.activeElement;
    const value = geometry(), state = mode === 'hidden' ? 'closed' : mode === 'drawer' ? (open ? 'open' : 'closed') : value.collapsed ? (peek ? 'peek' : 'rail') : 'expanded';
    shell.dataset.sidebarMode = mode;
    shell.dataset.sidebarState = state;
    if (drag) shell.dataset.sidebarDragging = 'true'; else delete shell.dataset.sidebarDragging;
    shell.style.setProperty('--sidebar-width', `${value.collapsed ? RAIL_WIDTH : value.width}px`);
    shell.style.setProperty('--sidebar-expanded-width', `${value.width}px`);
    shell.classList.toggle('sidebar-open', mode === 'drawer' && open);
    const visible = mode === 'desktop' || (mode === 'drawer' && open);
    coverWriting(mode === 'drawer' && open);
    sidebar.inert = !visible;
    sidebar.setAttribute('aria-hidden', String(!visible));
    // Keep one keyboard target. A closed drawer cannot contain its own opener.
    if (webHeader && webHeader.parentElement !== (mode === 'desktop' ? sidebar : shell.parentElement)) {
      if (mode === 'desktop') sidebar.prepend(webHeader);
      else shell.before(webHeader);
      if (webHeader.contains(focused)) focused.focus({preventScroll:true});
    }
    separator.hidden = mode !== 'desktop';
    separator.setAttribute('aria-valuemin', String(RAIL_WIDTH));
    separator.setAttribute('aria-valuemax', String(MAX_WIDTH));
    separator.setAttribute('aria-valuenow', String(value.collapsed ? RAIL_WIDTH : value.width));
    separator.setAttribute('aria-valuetext', value.collapsed ? 'Navigation collapsed' : `Navigation width ${Math.round(value.width)} pixels`);
    scrim.hidden = mode !== 'drawer' || !open;
    scrim.tabIndex = scrim.hidden ? -1 : 0;
    const toggle=toggleControl();
    toggle?.setAttribute('aria-expanded',String(mode==='drawer'?open:!value.collapsed));
    if (!visible && restoreFocus) restoreTrigger(focused);
  }
  function settle(commit = false) {
    if (!drag) return;
    const pending = drag; drag = undefined;
    if (commit && pending.owner === identity() && mode === 'desktop' && !shell.classList.contains('quick-note')) {
      width = pending.geometry.width; collapsed = pending.geometry.collapsed; persist();
    }
    const body = shell.ownerDocument.body;
    body.style.userSelect = pending.userSelect; body.style.webkitUserSelect = pending.webkitUserSelect; body.style.cursor = pending.cursor;
    try { if (separator.hasPointerCapture(pending.pointerId)) separator.releasePointerCapture(pending.pointerId); } catch { /* The host may already have released it. */ }
    paint();
    win.dispatchEvent(new CustomEvent('tormie-sidebar-resize-end'));
  }
  function syncMode() {
    if (!shell) return;
    const next = getMode();
    if (next !== mode) { clearTimers(); peek = open = false; settle(); mode = next; }
    paint();
  }
  function dismiss() { clearTimers(); peek = open = false; settle(); paint(); }
  function revealRail() {
    if (mode !== 'desktop' || !collapsed || drag || peek) return;
    clearTimers(); peek = true; paint();
  }
  function reset() { clearTimers(); peek = open = false; trigger = triggerOwner = undefined; settle(); paint(false); }
  function toggle() {
    if (!shell) return;
    syncMode(); if (mode === 'hidden') return;
    clearTimers(); settle(); peek = false;
    if (mode === 'drawer') {
      if (!open) {
        const control = toggleControl();
        trigger = control?.getClientRects().length ? control : shell.ownerDocument.activeElement;
        triggerOwner = identity();
      }
      open = !open; paint();
      if (open) sidebar.querySelector('button:not([disabled]),a[href]')?.focus({ preventScroll: true });
    }
    else { collapsed = !collapsed; persist(); paint(); }
  }
  const compactControl = target => target?.closest?.('.sidebar-more,.sidebar-bottom,.desktop-app-titlebar');
  function enter(event) {
    clearTimeout(leaveTimer); leaveTimer = leaveDeadline = undefined;
    const target=event&&Number.isFinite(event.clientX)?shell.ownerDocument.elementFromPoint(event.clientX,event.clientY):event?.target;
    if(compactControl(target)||sidebar.querySelector('.sidebar-more[open]')){clearTimeout(enterTimer);enterTimer=undefined;return;}
    if (mode !== 'desktop' || !collapsed || drag || peek || enterTimer) return;
    const owner = identity();
    enterTimer = setTimeout(() => { enterTimer = undefined; if (owner === identity() && mode === 'desktop' && collapsed && !drag) { peek = true; paint(); } }, 140);
  }
  function leave() { scheduleLeave(220); }
  function scheduleLeave(delay) {
    clearTimeout(enterTimer); enterTimer = undefined; clearTimeout(leaveTimer);
    const owner = identity();
    leaveDeadline = win.performance.now() + delay;
    leaveTimer = setTimeout(() => {
      leaveTimer = leaveDeadline = undefined;
      if (owner === identity() && !sidebar.matches(':hover') && !sidebar.contains(shell.ownerDocument.activeElement)) { peek = false; paint(); }
    }, delay);
  }
  function focusIn(event) { if(compactControl(event?.target)){clearTimers();return;} if (mode === 'desktop' && collapsed && !drag && event?.target?.matches(':focus-visible')) { clearTimers(); peek = true; paint(); } }
  function pointerDown(event) {
    if (event.button !== 0 || event.isPrimary === false || mode !== 'desktop' || drag) return;
    // Prevent the separator from stealing the editor's focus or native selection.
    event.preventDefault(); clearTimers(); peek = false;
    const body = shell.ownerDocument.body;
    drag = { owner: identity(), pointerId: event.pointerId, startX: event.clientX, startWidth: collapsed ? RAIL_WIDTH : width,
      geometry: { width, collapsed }, userSelect: body.style.userSelect, webkitUserSelect: body.style.webkitUserSelect, cursor: body.style.cursor };
    try { separator.setPointerCapture(event.pointerId); } catch { drag = undefined; return; }
    body.style.userSelect = 'none'; body.style.webkitUserSelect = 'none'; body.style.cursor = 'col-resize'; paint();
  }
  function pointerMove(event) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    if (drag.owner !== identity()) { dismiss(); return; }
    const candidate = drag.startWidth + event.clientX - drag.startX;
    drag.geometry = candidate < COLLAPSE_AT ? { width, collapsed: true } : { width: clamp(candidate), collapsed: false };
    paint();
  }
  function pointerUp(event) { if (drag && event.pointerId === drag.pointerId) { pointerMove(event); settle(true); } }
  function pointerCancel(event) { if (drag && event.pointerId === drag.pointerId) settle(); }
  function resizeKey(event) {
    if (mode !== 'desktop' || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault(); clearTimers(); settle(); peek = false;
    if (event.key === 'Home') collapsed = true;
    else if (event.key === 'End') { width = MAX_WIDTH; collapsed = false; }
    else if (collapsed) { if (event.key === 'ArrowRight') collapsed = false; }
    else width = clamp(width + (event.key === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? 1 : 10));
    persist(); paint();
  }
  function escape(event) {
    if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
    if (drag) { event.preventDefault(); settle(); return; }
    // Dialogs and mention suggestions own their first Escape, even when their
    // listener runs after this controller. Do not close chrome behind them.
    const doc = shell.ownerDocument;
    if (doc.querySelector('dialog[open], [aria-modal="true"], .mention-popover:not([hidden]), .mention-menu:not([hidden]), .mention-picker:not([hidden]), [data-mention-popover]:not([hidden])')) return;
    if (!peek && !(mode === 'drawer' && open)) return;
    event.preventDefault(); dismiss();
  }
  function drawerTab(event) {
    if (event.key !== 'Tab' || event.defaultPrevented || event.isComposing || mode !== 'drawer' || !open) return;
    const doc = shell.ownerDocument;
    if ([...doc.querySelectorAll('dialog[open],[aria-modal="true"]')].some(node => !node.closest('[inert]') && node.getClientRects().length)) return;
    const controls = [...sidebar.querySelectorAll('button:not(:disabled),a[href],input:not(:disabled),textarea:not(:disabled),select:not(:disabled),summary,[tabindex]')]
      .filter(node => node.tabIndex >= 0 && !node.closest('[inert]') && node.getClientRects().length);
    controls.push(scrim);
    const current = controls.indexOf(doc.activeElement);
    if ((event.shiftKey && current <= 0) || (!event.shiftKey && (current < 0 || current === controls.length - 1))) {
      event.preventDefault(); controls[event.shiftKey ? controls.length - 1 : 0]?.focus({ preventScroll: true });
    }
  }
  function on(target, name, listener) { target.addEventListener(name, listener); listeners.push(() => target.removeEventListener(name, listener)); }
  function detach() {
    clearTimers(); settle(); observer?.disconnect(); observer = undefined;
    for (const remove of listeners) remove(); listeners = [];
  }
  function attach(nextShell) {
    if (!nextShell) return;
    const owner = identity(), sameOwner = owner === attachedOwner, previousMode = mode, pendingLeaveDeadline = leaveDeadline;
    if (shell === nextShell) {
      if (!sameOwner) { reset(); attachedOwner = owner; }
      syncMode(); return;
    }
    restoreCovered(sameOwner ? nextShell : undefined);
    detach(); shell = nextShell; sidebar = shell.querySelector('.sidebar'); separator = shell.querySelector('[data-sidebar-resize]'); scrim = shell.querySelector('.sidebar-scrim');
    if (!sidebar || !separator || !scrim) { shell = undefined; return; }
    win = shell.ownerDocument.defaultView; mode = getMode();
    // Ordinary same-owner renders replace chrome, then restore its scroll/focus.
    // Keep the panel visible for that restoration; route/reset and mode changes
    // still close it before the replacement is attached.
    if (!sameOwner || mode !== previousMode) { peek = open = false; trigger = triggerOwner = undefined; }
    else if (trigger && !trigger.isConnected) {
      // The owning app replaces chrome during sync. Resolve its stable opener
      // only within the same workspace generation; retired owners lose it above.
      trigger = trigger.id ? shell.ownerDocument.getElementById(trigger.id) : undefined;
    }
    attachedOwner = owner;
    on(separator, 'pointerdown', pointerDown); on(separator, 'pointermove', pointerMove); on(separator, 'pointerup', pointerUp);
    on(separator, 'pointercancel', pointerCancel); on(separator, 'lostpointercapture', pointerCancel); on(separator, 'keydown', resizeKey);
    on(sidebar, 'pointerenter', enter); on(sidebar, 'pointerleave', leave); on(sidebar, 'focusin', focusIn); on(sidebar, 'focusout', leave);
    // Pointer focus must not move the pressed rail control before its click.
    on(sidebar, 'pointerdown', clearTimers);
    on(sidebar, 'pointermove', event=>{if(compactControl(event.target)){clearTimeout(enterTimer);enterTimer=undefined;}});
    on(scrim, 'click', dismiss); on(win, 'resize', syncMode); on(win, 'blur', dismiss); on(shell.ownerDocument, 'keydown', escape); on(shell.ownerDocument, 'keydown', drawerTab);
    observer = new MutationObserver(syncMode); observer.observe(shell, { attributes: true, attributeFilter: ['class'] });
    paint();
    // Detachment retires listeners/timers, but an already pending leave still
    // owns its original deadline. Revalidate hover/focus on the replacement at
    // expiry, after root has had a chance to restore keyboard focus.
    if (peek) {
      if (pendingLeaveDeadline !== undefined) scheduleLeave(Math.max(0, pendingLeaveDeadline - win.performance.now()));
      else if (!sidebar.matches(':hover') && !sidebar.contains(shell.ownerDocument.activeElement)) leave();
    }
  }
  function dispose() { detach(); restoreCovered(); peek = open = false; attachedOwner = mode = trigger = triggerOwner = undefined; shell = sidebar = separator = scrim = win = undefined; }
  return { attach, toggle, dismiss, revealRail, reset, dispose, holdDrawer };
}
