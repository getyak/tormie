import { escapeHTML as esc } from './api.mjs';
import { icon } from './desktop-icons.mjs';
import { activeTranslator } from './interface-language.mjs';

export function libraryHeader({ section, sections, query, options, film = false, trash = false, t = activeTranslator() }) {
  const spaces = section === 'spaces';
  const action = spaces ? 'data-page' : 'data-collection';
  const create = spaces ? t('library.createSpace') : film ? t('library.addFilm') : t('library.addEntry');
  const search = spaces ? t('library.searchSpaces') : t('library.searchCollections');
  const find = spaces ? t('library.findSpaces') : search;
  return `<header class="library-title library-heading${spaces ? ' spaces-heading' : ''}">
    <h1 tabindex="-1">${trash ? t('nav.trash') : t('nav.library')}</h1>
    <div class="library-tools">
      <button type="button" class="library-icon" ${action}="find" aria-expanded="${!!query}" aria-label="${esc(search)}" title="${esc(search)}">${icon('search',18)}</button>
      ${trash ? `<button type="button" data-page="trash">${esc(t('library.backToLibrary'))}</button>` :
        `<button type="button" class="library-create" ${action}="${spaces ? 'new' : 'new-entry'}" aria-label="${esc(create)}">${icon('plus',16)}<span>${esc(create)}</span></button>`}
      ${options}
    </div>
  </header>
  ${trash ? '' : sections}
  <form class="library-search" data-search ${query ? '' : 'hidden'}>
    ${icon('search',18)}<input type="search" maxlength="160" aria-label="${esc(find)}" placeholder="${esc(search)}" value="${esc(query)}">
    <button type="submit">${esc(t('library.search'))}</button>
  </form>`;
}

export function toggleLibrarySearch(container, query, clear) {
  const form = container.querySelector('form[data-search]');
  const trigger = container.querySelector('.library-tools [aria-expanded]');
  form.hidden = !form.hidden;
  trigger.setAttribute('aria-expanded', String(!form.hidden));
  if (!form.hidden) return form.querySelector('input').focus();
  form.querySelector('input').value = '';
  if (query) return Promise.resolve(clear()).then(() => container.querySelector('.library-tools [aria-expanded]')?.focus());
  trigger.focus();
}
