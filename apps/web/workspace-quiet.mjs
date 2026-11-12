// Search and native view disclosure. This controller never saves or sends content.
export function mountQuietWorkspace({ root = document, clearSearch = () => {} } = {}) {
  const doc = root.ownerDocument || root;
  const searchButton = root.querySelector('#searchRecordsButton');
  const search = root.querySelector('#recordSearch');
  const query = root.querySelector('#queryInput');
  const options = root.querySelector('#workspaceOptions');
  const summary = options?.querySelector('summary');
  const records = root.querySelector('#recordsPane');
  const persistentSearch = search?.dataset.persistent === 'true' || root.classList?.contains('card-workspace');
  const controller = new AbortController();
  const { signal } = controller;
  let composing = false;

  function update() {
    if (persistentSearch && search) search.hidden = false;
    searchButton?.setAttribute('aria-expanded', String(!search?.hidden && !records?.hidden && (root.dataset?.sharedNavigation!=='true'||root.dataset.notesSearchOpen==='true')));
  }
  function closeOptions({ restoreFocus = false } = {}) {
    if (!options?.open) return;
    const focusInside = options.contains(doc.activeElement) && doc.activeElement !== summary;
    options.open = false;
    if (restoreFocus || focusInside) summary?.focus({ preventScroll: true });
  }
  function revealSearch({ switchSurface = true } = {}) {
    if(root.dataset?.sharedNavigation==='true')root.dataset.notesSearchOpen='true';
    closeOptions();
    if (switchSurface && records?.hidden) doc.dispatchEvent(new Event('tormie:browse-records'));
    search.hidden = false;
    update();
    query.focus({ preventScroll: true });
  }
  function closeSearch() {
    // Clearing also cancels a pending query, so a dismissed filter cannot reappear.
    if(root.dataset?.sharedNavigation==='true')delete root.dataset.notesSearchOpen;
    clearSearch();
    query.value = '';
    search.hidden = !persistentSearch;
    update();
    (persistentSearch && root.dataset?.sharedNavigation!=='true' ? query : searchButton)?.focus({ preventScroll: true });
  }
  function modalOpen() {
    return !!doc.querySelector('dialog[open], [role="dialog"][aria-modal="true"]');
  }
  function editing(target) {
    return !!target?.closest?.('input, textarea, select, [role="textbox"], [contenteditable]:not([contenteditable="false"])');
  }
  searchButton?.setAttribute('aria-controls', search?.id || 'recordSearch');
  searchButton?.setAttribute('aria-keyshortcuts', '/ Control+k Meta+k');
  query?.setAttribute('aria-keyshortcuts', '/ Control+k Meta+k');
  searchButton?.addEventListener('click', () => {
    if (persistentSearch || search.hidden || records?.hidden) revealSearch();
    else closeSearch();
  }, { signal });
  options?.addEventListener('click', event => {
    const action = event.target.closest('[data-workspace-view], #refreshButton');
    // WebKit mouse clicks need not focus buttons; Refresh still returns to its entrance.
    if (action && !action.disabled) closeOptions({ restoreFocus: action.id === 'refreshButton' });
  }, { signal });
  root.addEventListener('click', event => {
    if (event.target.closest('[data-workspace-view]')) update();
  }, { signal });
  doc.addEventListener('pointerdown', event => {
    if (options?.open && !options.contains(event.target)) closeOptions();
  }, { signal });
  doc.addEventListener('compositionstart', () => { composing = true; }, { signal });
  doc.addEventListener('compositionend', () => { composing = false; }, { signal });
  doc.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.isComposing || composing || event.keyCode === 229 || modalOpen()) return;
    if (event.key === 'Escape') {
      if (options?.open) {
        event.preventDefault();
        closeOptions({ restoreFocus: true });
      } else if (!search.hidden && !records?.hidden && (search.contains(event.target) || !editing(event.target))) {
        event.preventDefault();
        closeSearch();
      }
      return;
    }
    if (editing(event.target) || event.altKey) return;
    const shortcut = event.key === '/' && !event.ctrlKey && !event.metaKey
      || event.key.toLowerCase() === 'k' && (event.ctrlKey || event.metaKey);
    if (!shortcut) return;
    event.preventDefault();
    revealSearch();
  }, { signal });
  // Layout mounts first and reveals the records surface before search receives focus.
  doc.addEventListener('tormie:browse-records', () => revealSearch({ switchSurface: false }), { signal });
  const visibility = new MutationObserver(update);
  if (records) visibility.observe(records, { attributes: true, attributeFilter: ['hidden'] });
  update();
  return { update, dispose() { controller.abort(); visibility.disconnect(); } };
}
