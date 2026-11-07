// Card hierarchy and navigation only. Existing originals, composers and handlers
// remain mounted; routes and exact-version actions belong to the workspace owner.
export function mountCardWorkspace({ root = document, getState = () => ({}), onRecords = () => {}, onConversation = () => {}, onAccount = () => {}, onOriginal = () => {}, onReference = () => {}, onEdit = () => {}, onShare = () => {}, onClearTag = () => {} } = {}) {
  const doc = root.ownerDocument || root;
  const win = doc.defaultView || window;
  const app = root.nodeType === 9 ? root.querySelector('#application') : root;
  const workspace = root.querySelector('#workspace');
  const toolbar = root.querySelector('.toolbar');
  const records = root.querySelector('#recordsPane');
  const scroller = root.querySelector('#recordScroller');
  const search = root.querySelector('#recordSearch');
  const account = root.querySelector('#accountButton');
  const capture = records?.querySelector('.capture');
  const controller = new AbortController();
  const { signal } = controller;
  const cleanups = [];
  const desktop = win.matchMedia('(min-width: 1200px)');
  let disposed = false, drawerOpen = false, trigger = null, selectedID = null, menuScrollTop = 0, menuScrollLeft = 0;
  let viewportSignature = '';
  let consumedDesktopMatch = desktop.matches;
  let drawerOpenedAt = 0;

  function create(tag, className, label) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (label) node.setAttribute('aria-label', label);
    return node;
  }
  function move(node, target, before = null) {
    if (!node || !target) return;
    const parent = node.parentNode, next = node.nextSibling;
    target.insertBefore(node, before);
    cleanups.push(() => {
      if (next?.parentNode === parent) parent.insertBefore(node, next);
      else parent?.append(node);
    });
  }
  function icon(path) {
    const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const line = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
    line.setAttribute('d', path); svg.append(line); return svg;
  }

  app.classList.add('card-workspace');
  const frame = create('div', 'card-main-frame');
  const sidebar = create('aside', 'card-sidebar', 'Workspace navigation');
  sidebar.id = 'cardNavigation';
  const brand = create('div', 'card-sidebar-brand');
  const nav = create('nav', 'card-navigation', 'Workspace');
  const paths = { records: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z', conversation: 'M4 4h16v12H9l-5 4V4Z', account: 'M8 8a4 4 0 1 0 8 0a4 4 0 1 0-8 0M4 21v-2a8 8 0 0 1 16 0v2' };
  const labels = { records: 'Records', conversation: 'Conversation', account: 'Account' };
  const buttons = {};
  for (const route of ['records', 'conversation', 'account']) {
    const button = create('button', 'card-nav-button');
    button.type = 'button'; button.dataset.cardNav = route;
    if (route !== 'account') button.setAttribute('aria-controls', route === 'records' ? 'recordsPane' : 'conversationPane');
    const label = create('span'); label.textContent = labels[route];
    button.append(icon(paths[route]), label); nav.append(button); buttons[route] = button;
  }
  const sidebarFoot = create('p', 'card-sidebar-foot'); sidebarFoot.textContent = 'A place to return.';
  sidebar.append(brand, nav, sidebarFoot);
  const toggle = create('button', 'card-navigation-toggle', 'Open navigation');
  toggle.id = 'cardNavigationToggle'; toggle.type = 'button';
  toggle.setAttribute('aria-controls', sidebar.id); toggle.setAttribute('aria-expanded', 'false');
  toggle.append(icon('M4 6h16M4 12h16M4 18h16'));
  const scrim = create('div', 'card-navigation-scrim'); scrim.hidden = true;
  app.prepend(sidebar, scrim, frame);
  const accountHome = doc.createComment('account entrance'); account?.before(accountHome);
  move(toolbar, frame);
  move(root.querySelector('.workspace-alerts'), frame);
  move(workspace, frame);
  toolbar?.prepend(toggle);

  const feedToolbar = create('div', 'card-feed-toolbar');
  const heading = create('div', 'card-feed-heading');
  const title = create('h1'); title.textContent = 'All records';
  const existingHeading = records?.querySelector('h1');
  const oldHeadingHidden = existingHeading?.hidden;
  if (existingHeading) existingHeading.hidden = true;
  heading.append(title);
  feedToolbar.append(heading);
  records?.prepend(feedToolbar);
  const tagScope = create('div', 'card-tag-scope', 'Tag filter');
  tagScope.id = 'tagScope'; tagScope.hidden = true;
  const tagPath = create('span', 'card-tag-path');
  const clearTag = create('button', 'quiet-button', 'Clear tag filter');
  clearTag.id = 'clearTagFilter'; clearTag.type = 'button'; clearTag.textContent = 'Clear';
  clearTag.addEventListener('click', onClearTag, { signal });
  tagScope.append(tagPath, clearTag); feedToolbar.after(tagScope);
  move(search, feedToolbar);
  const searchIcon = icon('M10.5 4a6.5 6.5 0 1 0 0 13a6.5 6.5 0 0 0 0-13M16 16l4 4');
  searchIcon.classList.add('card-search-icon'); search?.prepend(searchIcon);
  const searchInput = search?.querySelector('#queryInput');
  const originalPlaceholder = searchInput?.getAttribute('placeholder');
  if (searchInput) { searchInput.placeholder = 'Search records'; cleanups.push(() => originalPlaceholder === null ? searchInput.removeAttribute('placeholder') : searchInput.setAttribute('placeholder', originalPlaceholder)); }
  const originalSearchHidden = search?.hidden;
  if (search) { search.hidden = false; search.dataset.persistent = 'true'; }
  if (capture && scroller) move(capture, records, scroller);

  // One top-layer menu serves every card. No original text or record object is
  // retained here; the owning callbacks resolve exact versions from their state.
  const menu = create('div', 'card-record-menu', 'Record actions');
  menu.id = 'cardRecordMenu'; menu.setAttribute('role', 'menu');
  menu.setAttribute('popover', 'manual'); menu.hidden = true;
  const nativePopover = typeof menu.showPopover === 'function';
  if (!nativePopover) menu.removeAttribute('popover');
  const actions = [ ['share', 'Share card', onShare], ['original', 'Open original', onOriginal], ['reference', 'Reference', onReference], ['edit', 'Edit as new version', onEdit] ];
  const actionButtons = actions.map(([action, label, callback]) => {
    const button = create('button', 'card-record-menu-item');
    button.type = 'button'; button.textContent = label;
    button.setAttribute('role', 'menuitem'); button.tabIndex = -1;
    button.dataset.cardAction = action;
    button.addEventListener('click', () => {
      const id = selectedID;
      closeMenu({ restoreFocus: true });
      if (id !== null) callback(id);
    }, { signal });
    menu.append(button); return button;
  });
  doc.body.append(menu);

  function visible(node) { return !!node?.isConnected && !!node.getClientRects().length && !node.disabled; }
  function compact() { return !desktop.matches || app.dataset.sidebarCollapsed === 'true'; }
  function viewportKey() {
    const viewport = win.visualViewport;
    return [win.innerWidth, win.innerHeight, viewport?.width, viewport?.height, viewport?.scale, compact()].join(':');
  }
  function placeAccount() {
    if (!account) return;
    if (compact()) { if (accountHome.parentNode) accountHome.parentNode.insertBefore(account, accountHome.nextSibling); }
    else brand.append(account);
  }
  function closeDrawer({ restoreFocus = false } = {}) {
    const focusInside = sidebar.contains(doc.activeElement);
    drawerOpen = false;
    app.dataset.navigationOpen = 'false';
    toggle.setAttribute('aria-expanded', 'false'); toggle.setAttribute('aria-label', 'Open navigation');
    scrim.hidden = true;
    if (compact()) { sidebar.hidden = true; sidebar.inert = true; }
    else { sidebar.hidden = false; sidebar.inert = false; }
    if ((focusInside || restoreFocus) && compact() && visible(toggle)) toggle.focus({ preventScroll: true });
  }
  function openDrawer() {
    if (!compact()) return;
    drawerOpenedAt = win.performance.now();
    placeAccount();
    viewportSignature = viewportKey();
    consumedDesktopMatch = desktop.matches;
    closeMenu();
    root.querySelector('#workspaceOptions')?.removeAttribute('open');
    drawerOpen = true; app.dataset.navigationOpen = 'true';
    toggle.setAttribute('aria-expanded', 'true'); toggle.setAttribute('aria-label', 'Close navigation');
    sidebar.hidden = false; sidebar.inert = false; scrim.hidden = false;
    (nav.querySelector('[aria-current="page"]') || buttons.records).focus({ preventScroll: true });
  }
  toggle.addEventListener('click', () => drawerOpen ? closeDrawer({ restoreFocus: true }) : openDrawer(), { signal });
  scrim.addEventListener('pointerdown', () => closeDrawer({ restoreFocus: true }), { signal });
  for (const [route, callback] of [['records', onRecords], ['conversation', onConversation], ['account', onAccount]]) {
    buttons[route].addEventListener('click', () => {
      closeMenu(); closeDrawer(); callback(); update();
    }, { signal });
  }
  function positionMenu() {
    if (!trigger) return;
    const anchor = trigger.getBoundingClientRect();
    const viewport = win.visualViewport;
    const left = viewport?.offsetLeft || 0, top = viewport?.offsetTop || 0;
    const width = viewport?.width || win.innerWidth, height = viewport?.height || win.innerHeight;
    const gutter = 8;
    menu.style.maxWidth = `${Math.max(1, width - gutter * 2)}px`;
    menu.style.maxHeight = `${Math.max(1, height - gutter * 2)}px`;
    const bounds = menu.getBoundingClientRect();
    const x = Math.max(left + gutter, Math.min(anchor.right - bounds.width, left + width - bounds.width - gutter));
    const below = anchor.bottom + 6;
    const y = below + bounds.height <= top + height - gutter ? below : Math.max(top + gutter, Math.min(anchor.top - bounds.height - 6, top + height - bounds.height - gutter));
    menu.style.left = `${x}px`; menu.style.top = `${y}px`;
  }
  function closeMenu({ restoreFocus = false } = {}) {
    if (!trigger && menu.hidden) return;
    const previous = trigger;
    if (nativePopover && menu.matches(':popover-open')) menu.hidePopover();
    menu.hidden = true; trigger = null; selectedID = null;
    previous?.setAttribute('aria-expanded', 'false');
    if ((restoreFocus || menu.contains(doc.activeElement)) && visible(previous)) previous.focus({ preventScroll: true });
    app.dataset.cardMenuOpen = 'false';
  }
  function openMenu(button, { toggle = true } = {}) {
    if (toggle && trigger === button && !menu.hidden) { closeMenu({ restoreFocus: true }); return; }
    closeMenu();
    root.querySelector('#workspaceOptions')?.removeAttribute('open');
    trigger = button; selectedID = button.dataset.cardMenu;
    menuScrollTop = scroller?.scrollTop || 0; menuScrollLeft = scroller?.scrollLeft || 0;
    button.setAttribute('aria-haspopup', 'menu'); button.setAttribute('aria-controls', menu.id); button.setAttribute('aria-expanded', 'true');
    menu.hidden = false;
    if (nativePopover) menu.showPopover();
    positionMenu(); app.dataset.cardMenuOpen = 'true';
    actionButtons[0].focus({ preventScroll: true });
  }
  root.addEventListener('click', event => {
    const button = event.target.closest?.('[data-card-menu]');
    if (button && root.contains(button)) { event.preventDefault(); openMenu(button); }
  }, { signal });
  root.addEventListener('keydown', event => {
    const button = event.target.closest?.('[data-card-menu]');
    if (button && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
      event.preventDefault(); openMenu(button, { toggle: false });
      if (event.key === 'ArrowUp') actionButtons.at(-1).focus({ preventScroll: true });
    }
  }, { signal });
  menu.addEventListener('keydown', event => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End', 'Escape', 'Tab'].includes(event.key)) return;
    if (event.key === 'Tab') { closeMenu({ restoreFocus: true }); return; }
    event.preventDefault(); event.stopPropagation();
    if (event.key === 'Escape') { closeMenu({ restoreFocus: true }); return; }
    const current = actionButtons.indexOf(doc.activeElement);
    const index = event.key === 'Home' ? 0 : event.key === 'End' ? actionButtons.length - 1 : (current + (event.key === 'ArrowUp' ? -1 : 1) + actionButtons.length) % actionButtons.length;
    actionButtons[index].focus({ preventScroll: true });
  }, { signal });
  doc.addEventListener('pointerdown', event => {
    if (trigger && !menu.contains(event.target) && !trigger.contains(event.target)) closeMenu();
    if (drawerOpen && !sidebar.contains(event.target) && !toggle.contains(event.target)) closeDrawer();
  }, { signal });
  doc.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
    if (trigger) { event.preventDefault(); closeMenu({ restoreFocus: true }); }
    else if (drawerOpen) { event.preventDefault(); closeDrawer({ restoreFocus: true }); }
  }, { signal });
  doc.addEventListener('focusin', event => {
    if (trigger && !menu.contains(event.target) && event.target !== trigger) closeMenu();
    if (drawerOpen && !sidebar.contains(event.target) && event.target !== toggle) closeDrawer();
  }, { signal });
  scroller?.addEventListener('scroll', () => {
    // Native scroll-into-view may queue its event until just after the click.
    // Close only for a new movement after opening, not that already-settled event.
    if (trigger && (Math.abs(scroller.scrollTop - menuScrollTop) > .5 || Math.abs(scroller.scrollLeft - menuScrollLeft) > .5)) closeMenu();
  }, { signal });
  function responsive(event) {
    const current = viewportKey();
    const trustedWhileOpen = drawerOpen && event?.isTrusted;
    // A queued notification created before this explicit open cannot revoke it.
    // Consume live state rather than a possibly obsolete media-event payload.
    if (trustedWhileOpen && event.timeStamp <= drawerOpenedAt) {
      viewportSignature = current;
      consumedDesktopMatch = desktop.matches;
      return;
    }
    const desktopMatch = event?.type === 'change' ? event.matches : desktop.matches;
    // Window, media-query and visual-viewport events can describe the same
    // already-applied resize after the user has intentionally opened a drawer.
    // A newer trusted event still closes a drawer after a coalesced round trip,
    // even when live dimensions and media state have returned before dispatch.
    const changedAfterOpen = trustedWhileOpen && event.timeStamp > drawerOpenedAt;
    if (current === viewportSignature && desktopMatch === consumedDesktopMatch && !changedAfterOpen) return;
    viewportSignature = current;
    consumedDesktopMatch = desktopMatch;
    closeMenu({ restoreFocus: true });
    placeAccount(); closeDrawer();
  }
  desktop.addEventListener('change', responsive, { signal });
  win.addEventListener('resize', responsive, { signal });
  win.visualViewport?.addEventListener('resize', responsive, { signal });
  const observer = new MutationObserver(() => update());
  if (workspace) observer.observe(workspace, { attributes: true, attributeFilter: ['data-view'] });
  const menuObserver = new MutationObserver(() => { if (trigger && !trigger.isConnected) closeMenu(); });
  if (scroller) menuObserver.observe(scroller, { childList: true, subtree: true });

  function update() {
    if (disposed) return;
    const state = getState() || {};
    title.textContent = state.tag ? 'Tagged records' : String(state.query || '').trim() ? 'Search results' : 'All records';
    tagScope.hidden = !state.tag;
    tagPath.textContent = state.tag || '';
    app.dataset.tagFiltered = String(!!state.tag);
    const view = workspace?.dataset.view || 'records';
    buttons.records.toggleAttribute('aria-current', view === 'records' || view === 'split');
    buttons.conversation.toggleAttribute('aria-current', view === 'chat');
    for (const button of [buttons.records, buttons.conversation]) if (button.hasAttribute('aria-current')) button.setAttribute('aria-current', 'page');
    if (trigger && (!visible(trigger) || ('user' in state && !state.user))) closeMenu();
    const collapsed = desktop.matches && view === 'split' && win.innerWidth - 220 - 48 < 824;
    if (String(collapsed) !== app.dataset.sidebarCollapsed) {
      app.dataset.sidebarCollapsed = String(collapsed); placeAccount(); closeDrawer();
    }
    if (search) search.hidden = false;
  }
  responsive(); update();
  return {
    update, closeMenu,
    get menuOpen() { return !!trigger && !menu.hidden; },
    dispose() {
      if (disposed) return;
      closeMenu(); closeDrawer(); disposed = true;
      controller.abort(); observer.disconnect(); menuObserver.disconnect();
      cleanups.reverse().forEach(cleanup => cleanup());
      if (account && accountHome.parentNode) accountHome.parentNode.insertBefore(account, accountHome);
      accountHome.remove();
      if (existingHeading) existingHeading.hidden = oldHeadingHidden;
      if (search) { search.hidden = originalSearchHidden; delete search.dataset.persistent; }
      searchIcon.remove(); tagScope.remove(); feedToolbar.remove(); toggle.remove(); sidebar.remove(); scrim.remove(); frame.remove(); menu.remove();
      app.classList.remove('card-workspace');
      delete app.dataset.navigationOpen; delete app.dataset.sidebarCollapsed; delete app.dataset.cardMenuOpen;
      delete app.dataset.tagFiltered;
    },
  };
}
