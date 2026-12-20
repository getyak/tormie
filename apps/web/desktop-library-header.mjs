import { escapeHTML as esc } from './api.mjs';
import { icon } from './desktop-icons.mjs';

export function libraryHeader({ section, sections, query, options, film = false, trash = false }) {
  const spaces = section === 'spaces';
  const action = spaces ? 'data-page' : 'data-collection';
  const create = spaces ? 'Create a space' : film ? 'Add film' : 'Add entry';
  const search = 'Search ' + section;
  return `<header class="library-title library-heading${spaces ? ' spaces-heading' : ''}">
    <h1 tabindex="-1">${trash ? 'Trash' : 'Library'}</h1>
    <div class="library-tools">
      <button type="button" class="library-icon" ${action}="find" aria-expanded="${!!query}" aria-label="${search}" title="${search}">${icon('search',18)}</button>
      ${trash ? '<button type="button" data-page="trash">Back to Library</button>' :
        `<button type="button" class="library-create" ${action}="${spaces ? 'new' : 'new-entry'}" aria-label="${create}">${icon('plus',16)}<span>${create}</span></button>`}
      ${options}
    </div>
  </header>
  ${trash ? '' : sections}
  <form class="library-search" data-search ${query ? '' : 'hidden'}>
    ${icon('search',18)}<input type="search" maxlength="160" aria-label="${spaces ? 'Find spaces' : search}" placeholder="${search}" value="${esc(query)}">
    <button type="submit">Search</button>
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
