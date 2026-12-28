import { escapeHTML as esc } from './api.mjs';
import { icon } from './desktop-icons.mjs';
import { activeTranslator } from './interface-language.mjs';

export const pageButton = (action, label, extra = '') =>
  `<button type="button" data-page="${action}" ${extra}>${label}</button>`;

export function spaceMenu(body, title = '') {
  const label = activeTranslator()('library.moreOptions');
  const name = title ? label + ' · ' + title : label;
  return `<details class="space-menu"><summary aria-label="${esc(name)}" title="${esc(label)}">${icon('more',19)}</summary><div>${body}</div></details>`;
}

export function bindSpaceMenus(root, signal) {
  const opened = () => root.querySelector('.space-menu[open]');
  document.addEventListener('click', event => {
    const menu = opened();
    if (menu && !menu.contains(event.target)) menu.open = false;
  }, {signal});
  root.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    const menu = opened();
    if (!menu) return;
    menu.open = false;
    menu.querySelector('summary').focus();
    event.stopPropagation();
    event.preventDefault();
  }, {signal, capture:true});
}

const target = row => `data-id="${esc(row.id)}"` +
  (row.revision == null ? '' : ` data-revision="${row.revision}"`);

export function spacePin(row) {
  const label = activeTranslator()(row.pinned ? 'library.unpinSidebar' : 'library.pinSidebar');
  return pageButton('pin', icon('pin',17),
    `class="space-icon" ${target(row)} aria-pressed="${!!row.pinned}" title="${esc(label)}" aria-label="${esc(label)} · ${esc(row.title)}"`);
}

export function refreshSpacePin(control, row, focused = control === document.activeElement) {
  const parent = control.parentElement;
  control.outerHTML = spacePin(row);
  if (focused) parent.querySelector('[data-page=pin]').focus({preventScroll:true});
}

// The same actions are used on a card and in its reader. The owner of the
// space supplies the available commands, never arbitrary document markup.
export function spaceActions(row, commands, footer = '') {
  const t = activeTranslator();
  const primary = row.deleted ? pageButton('restore',esc(t('library.restore'))) : spacePin(row);
  const items = commands.map(({action, symbol, label, sort}) =>
    pageButton(action, icon(symbol,16) + esc(t(label)),
      target(row) + (sort ? ` data-sort="${sort}"` : ''))).join('');
  return primary + spaceMenu(items + footer, row.title);
}

export function spaceCard(row, {open, art, detail, commands}) {
  const content = `<span class="space-art" aria-hidden="true">${art}</span>
    <strong class="space-caption" title="${esc(row.title)} · ${esc(detail)}">${esc(row.title)}</strong>`;
  return `<div class="space-card">
    ${pageButton(open,content,`class="space-open" ${target(row)} aria-description="${esc(detail)}"`)}
    ${row.deleted ? '' : `<div class="space-actions">${spaceActions(row,commands)}</div>`}
  </div>`;
}
