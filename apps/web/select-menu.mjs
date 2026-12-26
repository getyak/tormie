// Enhance the open menu only. Keep the select as the form control, accessible
// trigger and sole source of selection state, including in dynamically built views.
const single = 'select:not([multiple], [size]:not([size="0"],[size="1"]), :disabled, [aria-disabled="true"])';

export function installSelectMenus(doc) {
  const win = doc.defaultView;
  if (!win.HTMLElement.prototype.showPopover) return;
  let active, pressed;
  function trigger(event) {
    const select = event.target.closest?.(single);
    return select && !win.matchMedia('(forced-colors: active)').matches ? select : null;
  }
  function open(select) {
    if (active?.select === select) return;
    active?.close();
    const options = Array.from(select.options).filter(o => !o.hidden && !o.parentElement.hidden);
    if (!options.length) return;
    const enabled = option => option && !option.matches(':disabled');
    const menu = doc.createElement('div');
    menu.popover = 'manual';
    menu.className = 'choice-menu';
    menu.setAttribute('role', 'listbox');
    menu.tabIndex = -1;
    menu.id = 'tormie-select-options';
    const labelled = select.getAttribute('aria-labelledby');
    if (labelled) menu.setAttribute('aria-labelledby', labelled);
    else menu.setAttribute('aria-label', select.getAttribute('aria-label') ||
      select.labels?.[0]?.innerText.trim() || select.title || select.name || select.selectedOptions[0]?.label || '');
    menu.dir = win.getComputedStyle(select).direction;
    let group;
    const rows = options.map((option, i) => {
      const parent = option.parentElement;
      if (parent.tagName === 'OPTGROUP' && group !== parent) {
        group = parent;
        const heading = doc.createElement('div');
        heading.className = 'choice-group';
        heading.textContent = group.label;
        menu.append(heading);
      }
      const row = doc.createElement('div');
      row.id = menu.id + '-' + i;
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', String(option.selected));
      if (!enabled(option)) row.setAttribute('aria-disabled', 'true');
      if (parent.tagName === 'OPTGROUP') row.setAttribute('aria-label', parent.label + ' ' + option.label);
      const text = doc.createElement('bdi');
      if (option.dir) text.dir = option.dir;
      text.textContent = option.label;
      row.append(text);
      menu.append(row);
      return row;
    });
    // Keep dialog focus traps and parent popovers intact.
    const host = select.closest('dialog:modal, :popover-open, [aria-modal="true"]') || doc.body;
    host.append(menu);
    const previous = ['aria-controls','aria-expanded'].map(key => [key,select.getAttribute(key)]);
    select.setAttribute('aria-controls', menu.id);
    select.setAttribute('aria-expanded', 'true');
    const events = new AbortController();
    const listen = (node, type, fn, capture = false) => node.addEventListener(type, fn, {capture, signal:events.signal});
    let current = -1, query = '', typedAt = 0;
    const observer = new MutationObserver(records => {
      if (!select.isConnected || !menu.isConnected || !select.matches(single) ||
          !select.getClientRects().length || records.some(r => select.contains(r.target))) close();
    });
    function close(restore = false) {
      if (active?.select !== select) return;
      active = null;
      observer.disconnect();
      events.abort();
      menu.remove();
      for (const [key, value] of previous) {
        if (value === null) select.removeAttribute(key);
        else select.setAttribute(key, value);
      }
      if (restore && select.isConnected) select.focus({preventScroll:true});
    }
    function commit(i) {
      const option = options[i];
      if (!enabled(option) || !select.contains(option) || !select.matches(single)) return;
      close(true);
      if (option.selected || !select.isConnected) return;
      select.selectedIndex = option.index;
      select.dispatchEvent(new Event('input', {bubbles:true}));
      select.dispatchEvent(new Event('change', {bubbles:true}));
    }
    function highlight(i, scroll = true) {
      if (i < 0 || i === current || !enabled(options[i])) return;
      rows[current]?.removeAttribute('data-current');
      current = i;
      rows[i].setAttribute('data-current','');
      menu.setAttribute('aria-activedescendant', rows[i].id);
      if (scroll) rows[i].scrollIntoView({block:'nearest'});
    }
    function move(start, step, prefix = '') {
      for (let n = 0; n < options.length; n++) {
        const i = (start + n * step + options.length) % options.length;
        if (enabled(options[i]) && options[i].label.toLocaleLowerCase().startsWith(prefix)) {
          highlight(i);
          return;
        }
      }
    }
    function position() {
      const rect = select.getBoundingClientRect();
      const viewport = win.visualViewport;
      const left = viewport?.offsetLeft || 0, top = viewport?.offsetTop || 0;
      const width = viewport?.width || win.innerWidth, height = viewport?.height || win.innerHeight;
      const margin = 8, gap = 5;
      const above = rect.top - top - margin - gap;
      const below = height + top - rect.bottom - margin - gap;
      const style = menu.style;
      style.maxWidth = width - 2 * margin + 'px';
      style.minWidth = Math.min(width - 2 * margin, Math.max(176, rect.width)) + 'px';
      const up = below < Math.min(menu.scrollHeight + 2, 336) && above > below;
      style.maxHeight = Math.max(0, Math.min(336, up ? above : below)) + 'px';
      const end = menu.dir === 'rtl' ? rect.left : rect.right - menu.offsetWidth;
      style.left = Math.max(left + margin, Math.min(end, left + width - margin - menu.offsetWidth)) + 'px';
      style.top = (up ? rect.top - menu.offsetHeight - gap : rect.bottom + gap) + 'px';
    }
    active = {select,close};
    menu.showPopover();
    position();
    menu.focus({preventScroll:true});
    const selected = options.findIndex(o => o.selected && enabled(o));
    if (selected === -1) move(0,1);
    else highlight(selected);
    observer.observe(doc.body,{childList:true,subtree:true});
    observer.observe(select,{childList:true,subtree:true,attributes:true,attributeFilter:['disabled','label','hidden','selected']});
    listen(select,'change',() => close());
    listen(win,'resize',position);
    if (win.visualViewport) listen(win.visualViewport,'resize',position);
    listen(win,'blur',() => close());
    listen(menu,'toggle',() => { if (!menu.matches(':popover-open')) close(); });
    listen(doc,'scroll',e => { if (!menu.contains(e.target)) close(); },true);
    listen(doc,'focusin',e => { if (!menu.contains(e.target) && e.target !== select) close(); },true);
    listen(doc,'pointerdown',e => { if (!menu.contains(e.target) && e.target !== select) close(); },true);
    listen(menu,'mousedown',e => e.preventDefault());
    listen(menu,'pointermove',e => {
      if (e.pointerType === 'mouse') highlight(rows.indexOf(e.target.closest('[role=option]')),false);
    });
    listen(menu,'click',e => {
      e.stopPropagation();
      commit(rows.indexOf(e.target.closest('[role=option]')));
    });
    listen(win,'keydown',e => {
      if (e.isComposing || e.ctrlKey || e.metaKey) return;
      e.stopPropagation();
      if (e.key === 'Tab') return close(true);
      e.preventDefault();
      switch (e.key) {
        case 'Escape': return close(true);
        case 'Enter': case ' ': return commit(current);
        case 'ArrowDown': return move(current+1,1);
        case 'ArrowUp': return move(current-1,-1);
        case 'Home': return move(0,1);
        case 'End': return move(options.length-1,-1);
      }
      if (e.key.length === 1) {
        const now = Date.now(), key = e.key.toLocaleLowerCase();
        query = now - typedAt > 700 || query === key ? key : query + key;
        typedAt = now;
        move(current+1,1,query);
      }
    },true);
  }
  // Cancel the mouse default before the OS opens its picker. For touch, wait
  // for a tap so dragging across a control can still scroll the page.
  doc.addEventListener('mousedown',e => {
    const select = trigger(e);
    if (!select || e.button !== 0 || e.ctrlKey) return;
    e.preventDefault();
    pressed = select;
    if (active?.select === select) active.close(true);
    else open(select);
  },true);
  doc.addEventListener('pointerdown',() => { pressed = null; },true);
  doc.addEventListener('click',e => {
    const select = trigger(e);
    if (!select) return;
    e.preventDefault();
    if (pressed !== select || !e.detail) {
      if (active?.select === select) active.close(true);
      else open(select);
    }
    pressed = null;
  },true);
  doc.addEventListener('keydown',e => {
    const select = trigger(e);
    if (!select || !['Enter',' ','ArrowDown','ArrowUp','F4'].includes(e.key) || e.metaKey || e.ctrlKey) return;
    e.preventDefault();
    e.stopPropagation();
    open(select);
  },true);
}
