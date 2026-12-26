import { createPlaceSearch, placeButton, placeContext, placeNode } from './place-search.mjs';
import {activeTranslator} from './interface-language.mjs';
const say=(key,args)=>activeTranslator()(key,args);
const recordedAt = (places, id, role) => places.find(place => place.notes.some(note => note.id === id && note.role === role));

export function openPlaceEditor({ root, inline=false, note, opener, request, isCurrent, onSaved, onClose }) {
  const dialog = document.createElement(inline?'section':'dialog');
  dialog.className = 'places-editor';
  dialog.setAttribute('aria-labelledby', 'place-editor-heading');
  dialog.innerHTML = `
    <header class="places-editor-heading">
      <h2 id="place-editor-heading">${say('card.editPlaces')}</h2>
      <button type="button" class="places-control" data-place-close>${say('notes.close')}</button>
    </header>
    <fieldset class="places-editor-role">
      <legend>${say('places.relationship')}</legend>
      <label><input type="radio" name="place-role" value="captured">${say('places.capturedAt')}</label>
      <label><input type="radio" name="place-role" value="mentioned">${say('places.mentionedInNote')}</label>
    </fieldset>
    <div class="places-editor-current">
      <div><strong data-place-current></strong><small data-place-current-detail></small></div>
      <button type="button" class="places-control" data-place-remove hidden>${say('capture.remove')}</button>
    </div>
    <div class="places-scope" aria-label="${say('places.searchScope')}" role="group">
      <button type="button" class="places-control" data-scope="saved" aria-pressed="true">${say('places.knownPlaces')}</button>
      <button type="button" class="places-control" data-scope="discover" aria-pressed="false" hidden>${say('places.findNew')}</button>
    </div>
    <label class="places-query"><span class="sr-only">${say('places.searchForPlace')}</span><input type="search" maxlength="120" placeholder="${say('places.searchKnown')}" autocomplete="off" spellcheck="false" data-editor-query></label>
    <p class="places-muted" data-place-privacy hidden>${say('places.privacyNote')}</p>
    <p class="places-muted" data-editor-status role="status"></p>
    <ul class="places-rows places-candidates" aria-label="${say('places.candidates')}"></ul>
    <footer class="places-editor-footer">
      <button type="button" class="places-control" data-place-retry hidden>${say('prefs.tryAgain')}</button>
      <button type="button" class="places-control places-primary" data-place-save disabled>${say('places.savePlace')}</button>
    </footer>`;
  const find = selector => dialog.querySelector(selector);
  if(inline){
    find('[data-place-close]').textContent=say('auth.cancel');
  }else if(document.documentElement.hasAttribute('data-native-workspace-toolbar')&&note.text){
    const excerpt=document.createElement('blockquote');
    excerpt.textContent=note.text.slice(0,180);
    find('.places-editor-heading').after(excerpt);
  }
  const buttons = [...dialog.querySelectorAll('[data-scope]')];
  const discoverButton = find('[data-scope=discover]');
  const input = find('[data-editor-query]');
  const feedback = find('[data-editor-status]');
  const candidates = find('.places-candidates');
  const save = find('[data-place-save]');
  const remove = find('[data-place-remove]');
  const retry = find('[data-place-retry]');
  const params = new URLSearchParams({ record_id: note.id });
  const end = new AbortController();
  let closed = false, ready = false, saving = false, discovery = false;
  let role = 'captured', scope = 'saved', places = [], suggestion = null, chosen = null;
  const current = () => !closed && isCurrent();

  function status(message = '') {
    feedback.textContent = message;
  }

  function actions() {
    const place = recordedAt(places, note.id, role);
    find('[data-place-current]').textContent = place?.label || (ready ? say('places.noSavedPlace') : say('places.loadingSaved'));
    find('[data-place-current-detail]').textContent = place ? placeContext(place) : '';
    remove.hidden = !place;
    remove.setAttribute('aria-label', role==='captured' ? say('places.removeCaptured') : say('places.removeMentioned'));
    remove.disabled = saving;
    save.disabled = saving || !ready || !chosen || chosen.id === place?.id;
    input.disabled = saving;
    find('[data-place-close]').disabled = saving;
    buttons.forEach(button => button.disabled = saving);
    find('fieldset').disabled = saving;
    for (const button of candidates.querySelectorAll('button')) {
      button.disabled = saving;
      button.setAttribute('aria-pressed', String(button.dataset.placeId === chosen?.id));
    }
  }

  function drawCandidates(entries) {
    chosen = null;
    candidates.replaceChildren(...entries.filter(place => place.selection_token).map(place => {
      const entry = placeNode('li');
      const button = placeButton(undefined, 'places-row');
      button.dataset.placeId = place.id;
      button.append(placeNode('strong', place.label), placeNode('small', placeContext(place)));
      button.addEventListener('click', () => { chosen = place; actions(); });
      entry.append(button);
      return entry;
    }));
    actions();
  }

  const search = createPlaceSearch({
    request, isCurrent: current,
    onResult(result) {
      discovery = result.discovery_available === true;
      discoverButton.hidden = !discovery && scope === 'saved';
      if (scope === 'saved' && !input.value.trim()) suggestion = result.places;
      drawCandidates(result.places);
      if (result.discovery_unavailable) status(say('places.publicUnavailable'));
      else if (!candidates.children.length && input.value.trim())
        status(scope === 'saved' ? say('places.noKnownMatch') : say('places.noPublicMatch'));
      else status(!input.value.trim() && candidates.children.length ? say('desktop.suggestedPlaces') : '');
    },
    onFailure() {
      drawCandidates([]);
      status(say('places.searchFailedRetry'));
      retry.dataset.action = 'search';
      retry.hidden = false;
    },
  });

  function queueSearch() {
    const value = input.value.trim();
    search.cancel();
    drawCandidates([]);
    if (ready) retry.hidden = true;
    if (!value) {
      status('');
      if (scope === 'discover') return;
      if (suggestion) {
        drawCandidates(suggestion);
        if (candidates.children.length) status(say('desktop.suggestedPlaces'));
        return;
      }
      search.run(params, { immediate: true });
      return;
    }
    status(say('desktop.searchingPlaces'));
    const query = new URLSearchParams({ q: value });
    if (scope === 'discover') query.set('discover', '1');
    search.run(query);
  }

  async function load() {
    retry.hidden = true;
    try {
      const snapshot = await request('/places?' + params, { signal: end.signal });
      if (!current()) return;
      places = snapshot.places;
      ready = true;
      if (!dialog.querySelector('input[name="place-role"]:checked')) {
        role = !recordedAt(places, note.id, 'captured') && recordedAt(places, note.id, 'mentioned') ? 'mentioned' : 'captured';
        find('input[value="' + role + '"]').checked = true;
      }
      actions();
      queueSearch();
    } catch {
      if (!current()) return;
      find('[data-place-current]').textContent = say('places.savedLoadFailed');
      status(say('places.openToChange'));
      retry.dataset.action = 'load';
      retry.hidden = false;
    }
  }

  async function write(selectionToken) {
    if (saving || !ready || !current()) return;
    saving = true;
    search.cancel();
    retry.hidden = true;
    status(say('ios.placesSaving'));
    actions();
    try {
      const result = await request('/records/' + encodeURIComponent(note.id) + '/places', {
        method: 'PUT', body: { role, selection_token: selectionToken }, signal: end.signal,
      });
      if (!current()) return;
      close();
      onSaved(result, selectionToken === null ? say('places.removed') : say('places.saved'));
    } catch (error) {
      if (!current()) return;
      if (error.code === 'invalid_place_selection' || error.status === 410) {
        suggestion = null;
        drawCandidates([]);
        status(say('places.selectionExpired'));
        retry.dataset.action = 'search';
        retry.hidden = false;
      } else {
        status(say('places.saveFailed'));
      }
    } finally {
      saving = false;
      if (current()) actions();
    }
  }

  function close({ restoreFocus = true } = {}) {
    if (closed) return;
    closed = true;
    end.abort();
    search.cancel();
    if(!inline)dialog.close();
    dialog.remove();
    if (restoreFocus && isCurrent()) opener?.focus({ preventScroll: true });
    onClose();
  }

  buttons.forEach(button => button.addEventListener('click', () => {
    const next = button.dataset.scope;
    if (next === scope || (next === 'discover' && !discovery)) return;
    scope = next;
    buttons.forEach(item => item.setAttribute('aria-pressed', String(item === button)));
    const publicSearch = scope === 'discover';
    find('[data-place-privacy]').hidden = !publicSearch;
    input.placeholder = publicSearch ? say('places.searchNew') : say('places.searchKnown');
    input.value = '';
    queueSearch();
    input.focus();
  }));
  find('fieldset').addEventListener('change', event => { role = event.target.value; actions(); });
  input.addEventListener('input', event => { if (!event.isComposing) queueSearch(); });
  input.addEventListener('compositionstart', () => { search.cancel(); drawCandidates([]); });
  input.addEventListener('compositionend', queueSearch);
  find('[data-place-close]').addEventListener('click', () => { if (!saving) close(); });
  dialog.addEventListener('cancel', event => { event.preventDefault(); if (!saving) close(); });
  retry.addEventListener('click', () => retry.dataset.action === 'load' ? void load() : queueSearch());
  save.addEventListener('click', () => { if (chosen) void write(chosen.selection_token); });
  remove.addEventListener('click', () => void write(null));
  root.append(dialog);
  if(!inline)dialog.showModal();
  input.focus();
  void load();
  return { close };
}
