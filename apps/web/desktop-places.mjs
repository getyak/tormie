import { icon } from './desktop-icons.mjs';
import { openPlaceEditor } from './place-editor.mjs';
import { createPlaceSearch, notesAtPlace, placeButton, placeContext, placeNode } from './place-search.mjs';
import { createPlacesMap, mappedPlace } from './places-map.mjs';
import { identityKey, workspaceIdentity } from './workspace-drafts.mjs';
import {activeTranslator} from './interface-language.mjs';
const say=(key,args)=>activeTranslator()(key,args);

const unlocated = Symbol('unlocated');
const dateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const noteKind = { audio: 'notes.typeAudio', photo: 'capture.photo', image: 'capture.photo', video: 'notes.typeVideo', file: 'places.file', mixed: 'ios.placesNoteTitle', text: 'notes.typeText' };
const noteRole = { captured: 'ios.placesRoleCaptured', mentioned: 'ios.placesRoleMentioned' };
const noteCount = value => say(value === 1 ? 'places.noteOne' : 'places.noteMany', { count: value });
// The desktop snapshot returns at most the latest 60 unlocated notes.
const unlocatedCount = size => size === 60 ? say('places.latestSixty') : noteCount(size);
const placeCount = value => say(value === 1 ? 'places.placeOne' : 'places.placeMany', { count: value });
const savedSearch = q => new URLSearchParams({ q, saved: '1' });
const emptySnapshot = { places: [], unlocated: [] };

// Coordinate-free captures have per-record IDs. Group them only for browsing,
// using the same key for search hits and refreshed details after an edit.
function browseID(place) {
  if (place.id.startsWith('capture:') && place.category === 'Recorded area'
      && place.latitude == null && place.longitude == null && place.label.trim()) {
    return 'area:' + JSON.stringify([place.label.trim().normalize().toLowerCase(), place.detail || '']);
  }
  return place.id;
}

function browsePlaces(places) {
  const groups = new Map();
  for (const place of places) {
    const id = browseID(place);
    if (!groups.has(id)) groups.set(id, { ...place, id, notes: [] });
    const group = groups.get(id);
    for (const note of place.notes) group.notes.push(note);
  }
  return [...groups.values()];
}

export function createDesktopPlaces({ root, dialogRoot, request, getIdentity, onOriginal, onSaved, onNotes, openExternal }) {
  const owner = identityKey(workspaceIdentity(getIdentity()));
  let active = false, disposed = false, map, editor, load, selected = null, remembered = null, pendingScroll = 0;
  const darkQuery = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null;
  let snapshot = emptySnapshot, matches = null, style = darkQuery?.matches ? 'night' : 'paper', styleChosen = false, noteLimit = 60, filterPending = false;
  const owned = () => !disposed && owner === identityKey(workspaceIdentity(getIdentity()));
  const current = () => active && owned();

  root.innerHTML = `
    <header class="places-header">
      <h1 tabindex="-1">${say('nav.places')}</h1>
      <label class="places-query">${icon('search', 17)}<span class="sr-only">${say('ios.placesQuery')}</span><input type="search" maxlength="120" placeholder="${say('ios.placesQuery')}" autocomplete="off" spellcheck="false"></label>
      <div class="places-style" hidden role="group" aria-label="${say('ios.placesMapStyle')}">
        <button type="button" data-map-style="paper" aria-pressed="true">${say('share.stylePaper')}</button>
        <button type="button" data-map-style="night" aria-pressed="false">${say('share.styleNight')}</button>
      </div>
    </header>
    <div class="places-layout" data-map-visible="false">
      <section class="places-map" aria-label="${say('places.mapAria')}" hidden>
        <div class="places-canvas"></div>
        <div class="places-map-tools" hidden><button type="button" class="places-control" data-map-overview>${say('ios.placesShowAll')}</button>
          <div class="places-map-zoom" role="group" aria-label="${say('places.mapZoom')}">
            <button type="button" class="places-control" data-map-zoom="in" aria-label="${say('places.zoomIn')}">+</button>
            <button type="button" class="places-control" data-map-zoom="out" aria-label="${say('places.zoomOut')}">−</button>
          </div>
        </div>
        <div class="places-map-notice" hidden><p role="status"></p><button type="button" class="places-control" data-map-retry hidden>${say('places.retryMap')}</button></div>
        <div class="places-attribution" aria-label="${say('places.mapAttribution')}" hidden></div>
      </section>
      <section class="places-panel" aria-label="${say('places.panelAria')}">
        <p class="places-load" role="status"></p>
        <button type="button" class="places-control" data-places-retry hidden>${say('prefs.tryAgain')}</button>
        <div class="places-panel-content"></div>
      </section>
    </div>`;
  root.setAttribute('aria-label', say('nav.places'));
  const find = selector => root.querySelector(selector);
  const heading = find('h1');
  const input = find('input');
  const mapRegion = find('.places-map');
  const mapLayout = find('.places-layout');
  const panel = find('.places-panel-content');
  const panelScroller = find('.places-panel');
  const status = find('.places-load');
  const retry = find('[data-places-retry]');
  const styleButtons = [...root.querySelectorAll('[data-map-style]')];
  styleButtons.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.mapStyle === style)));
  function followSystemStyle(event) {
    if (styleChosen) return;
    style = event.matches ? 'night' : 'paper';
    styleButtons.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.mapStyle === style)));
    map?.setStyle(style);
  }
  darkQuery?.addEventListener?.('change', followSystemStyle);
  function relabelShell() {
    root.setAttribute('aria-label', say('nav.places'));
    heading.textContent = say('nav.places');
    find('.places-query .sr-only').textContent = say('ios.placesQuery');
    input.placeholder = say('ios.placesQuery');
    find('.places-style').setAttribute('aria-label', say('ios.placesMapStyle'));
    styleButtons.forEach(button => { button.textContent = say(button.dataset.mapStyle === 'paper' ? 'share.stylePaper' : 'share.styleNight'); });
    mapRegion.setAttribute('aria-label', say('places.mapAria'));
    find('[data-map-overview]').textContent = say('ios.placesShowAll');
    find('.places-map-zoom').setAttribute('aria-label', say('places.mapZoom'));
    find('[data-map-zoom="in"]').setAttribute('aria-label', say('places.zoomIn'));
    find('[data-map-zoom="out"]').setAttribute('aria-label', say('places.zoomOut'));
    find('[data-map-retry]').textContent = say('places.retryMap');
    find('.places-attribution').setAttribute('aria-label', say('places.mapAttribution'));
    find('.places-panel').setAttribute('aria-label', say('places.panelAria'));
    retry.textContent = say('prefs.tryAgain');
  }
  const relabel = () => { relabelShell(); if (current() && (snapshot.places.length || snapshot.unlocated.length || panel.firstChild)) { draw(); updateMap(); } };
  window.addEventListener('tormie-interface-change', relabel);
  const resize = new ResizeObserver(() => { if (current() && !root.hidden) map?.resize(); });
  resize.observe(mapRegion);
  function displayedPlaces() {
    return matches === null ? snapshot.places : matches.map(id => snapshot.places.find(place => place.id === id)).filter(Boolean);
  }

  function mapController() {
    map ??= createPlacesMap({
      canvas: find('.places-canvas'),
      notice: find('.places-map-notice'),
      status: find('.places-map-notice p'),
      retry: find('[data-map-retry]'),
      tools: find('.places-map-tools'),
      attribution: find('.places-attribution'),
      onSelect: id => openPlace(id),
      openExternal,
    });
    map.setStyle(style);
    return map;
  }

  function updateMap({ reframe = false } = {}) {
    const display = displayedPlaces();
    const hasMap = display.some(mappedPlace);
    find('.places-style').hidden = !hasMap;
    mapRegion.hidden = !hasMap;
    mapLayout.dataset.mapVisible = String(hasMap);
    styleButtons.forEach(button => { button.disabled = !hasMap; });
    if (hasMap) mapController().update(display, selected, { reframe });
    else map?.update([], selected);
  }

  function setStatus(message = '', canRetry = false) {
    status.textContent = message;
    retry.hidden = !canRetry;
  }
  function settleScroll() {
    if (!pendingScroll) return;
    const y = pendingScroll;
    pendingScroll = 0;
    panelScroller.scrollTop = y;
  }

  function locationRow(place) {
    const row = placeNode('li');
    const button = placeButton(undefined, 'places-row');
    const notes = notesAtPlace(place);
    const latest = new Date(notes[0]?.captured_at);
    const context = place.id.startsWith('area:') && Number.isFinite(latest.valueOf())
      ? say('places.areaLastNote', { date: dateFormat.format(latest) }) : placeContext(place);
    button.append(placeNode('strong', place.label), placeNode('small', context), placeNode('span', noteCount(notes.length), 'places-count'));
    button.insertAdjacentHTML('beforeend', icon('right', 14));
    button.addEventListener('click', () => openPlace(place.id));
    row.append(button);
    return row;
  }

  function noteRow(note) {
    const row = placeNode('li', undefined, 'places-note-row');
    const open = placeButton(undefined, 'places-row');
    const date = new Date(note.captured_at);
    const metadata = [Number.isFinite(date.valueOf()) && dateFormat.format(date), say(noteKind[note.kind] || 'ios.placesNoteTitle'), ...(note.roles ? [...note.roles].map(role => noteRole[role] ? say(noteRole[role]) : '') : [])];
    open.append(placeNode('strong', note.title || say('places.untitledNote')), placeNode('small', metadata.filter(Boolean).join(' · ')));
    open.addEventListener('click', () => onOriginal(note, open));
    const edit = placeButton(say('card.editPlaces'), 'places-note-edit');
    edit.setAttribute('aria-label', say('places.editPlacesFor', { name: note.title || say('places.untitledNoteLower') }));
    edit.addEventListener('click', () => editNote(note, edit));
    row.append(open, edit);
    return row;
  }

  function drawPlaces() {
    const shown = displayedPlaces();
    const filtering = Boolean(input.value.trim());
    const header = placeNode('header', undefined, 'places-panel-heading');
    const title = placeNode('h2', filtering ? say('places.matching') : say('ios.placesSaved'));
    header.append(title, placeNode('span', placeCount(shown.length), 'places-muted'));
    const list = placeNode('ul', undefined, 'places-rows');
    list.setAttribute('aria-label', say('ios.placesSaved'));
    const nodes = [header, list];
    list.replaceChildren(...shown.map(locationRow));
    if (!shown.length && !filterPending) {
      const message = filtering ? say('places.noSavedMatch') : say('places.addFromNote');
      nodes.push(placeNode('p', message, 'places-muted'));
      if (!filtering) {
        const notes = placeButton(say('places.openNotes'), 'places-control');
        notes.addEventListener('click', onNotes);
        nodes.push(notes);
      }
    }
    if (!filtering && snapshot.unlocated.length) {
      const browse = placeButton(undefined, 'places-row places-unlocated');
      browse.append(placeNode('strong', say('places.withoutPlace')), placeNode('span', unlocatedCount(snapshot.unlocated.length), 'places-count'));
      browse.insertAdjacentHTML('beforeend', icon('right', 14));
      browse.addEventListener('click', () => openPlace(unlocated));
      nodes.push(browse);
    }
    panel.replaceChildren(...nodes);
  }

  function drawDetail(place, focus) {
    const notes = place ? notesAtPlace(place) : snapshot.unlocated;
    const back = placeButton(say('ios.placesSaved'), 'places-back');
    back.insertAdjacentHTML('afterbegin', icon('left', 16));
    back.addEventListener('click', () => {
      selected = null;
      map?.select(null);
      drawPlaces();
      input.focus();
    });
    const title = placeNode('h2', place?.label || say('places.withoutPlace'));
    const context = [place && placeContext(place), place ? noteCount(notes.length) : unlocatedCount(notes.length)].filter(Boolean).join(' · ');
    const list = placeNode('ul', undefined, 'places-rows');
    list.setAttribute('aria-label', place ? say('places.atPlace') : say('places.withoutPlace'));
    list.replaceChildren(...notes.slice(0, noteLimit).map(noteRow));
    const nodes = [back, title, placeNode('p', context, 'places-muted places-detail-context'), list];
    if (notes.length > noteLimit) {
      const more = placeButton(say('places.showMoreNotes'), 'places-control places-more-notes');
      const from = noteLimit;
      more.addEventListener('click', () => {
        noteLimit += 60;
        drawDetail(place, false);
        panel.querySelectorAll('.places-note-row')[from]?.querySelector('button').focus();
      });
      nodes.push(more);
    }
    panel.replaceChildren(...nodes);
    if (focus) back.focus();
  }

  function draw() {
    const place = snapshot.places.find(entry => entry.id === selected);
    if (place || (selected === unlocated && snapshot.unlocated.length)) drawDetail(place, false);
    else {
      selected = null;
      drawPlaces();
    }
  }

  function openPlace(id) {
    const place = snapshot.places.find(entry => entry.id === id);
    if (!place && id !== unlocated) return;
    selected = id;
    noteLimit = 60;
    map?.select(place);
    drawDetail(place, true);
  }

  const search = createPlaceSearch({
    request, isCurrent: current,
    onResult(result) {
      matches = [...new Set(result.places.map(browseID))];
      filterPending = false;
      setStatus();
      draw();
      updateMap({ reframe: !selected });
      settleScroll();
    },
    onFailure() {
      setStatus(say('places.searchFailed'), true);
      settleScroll();
    },
  });

  function queueSearch() {
    search.cancel();
    const query = input.value.trim();
    selected = null;
    filterPending = Boolean(query);
    matches = query ? [] : null;
    draw();
    if (!query) updateMap({ reframe: true });
    setStatus(query ? say('ios.placesSearching') : '');
    if (query) search.run(savedSearch(query));
  }

  function accept(result) {
    load?.abort();
    snapshot = { ...result, places: browsePlaces(result.places) };
    if (!current()) return;
    input.disabled = false;
    // A new link can add a previously unsaved place to the active search.
    if (input.value.trim()) {
      const list = new Set(matches);
      matches = snapshot.places.filter(place => list.has(place.id)).map(place => place.id);
      search.run(savedSearch(input.value.trim()), { immediate: true });
    }
    draw();
    updateMap();
    if (!input.value.trim()) settleScroll();
  }

  function editNote(note, opener) {
    if (!owned()) return;
    editor?.close({ restoreFocus: false });
    const inline=opener?.closest?.('[data-note-info] .note-place');
    editor = openPlaceEditor({ root: inline||dialogRoot, inline:!!inline, note, opener, request,
      isCurrent: ()=>owned()&&(!inline||inline.isConnected),
      onClose: () => { editor = undefined; },
      onSaved: (result, message) => { accept(result); onSaved(message); },
    });
  }

  async function refresh() {
    load?.abort();
    const attempt = new AbortController();
    load = attempt;
    if (!current()) return;
    input.disabled = true;
    setStatus(say('places.loading'));
    try {
      const result = await request('/places', { signal: attempt.signal });
      if (!current() || attempt.signal.aborted) return;
      accept(result);
      input.disabled = false;
      setStatus();
    } catch {
      if (!current() || attempt.signal.aborted) return;
      setStatus(say('places.loadFailed'), true);
    }
  }

  input.addEventListener('input', event => { if (!event.isComposing) queueSearch(); });
  input.addEventListener('compositionstart', () => search.cancel());
  input.addEventListener('compositionend', queueSearch);
  retry.addEventListener('click', () => input.disabled ? void refresh() : queueSearch());
  find('[data-map-overview]').addEventListener('click', () => {
    if (input.value) { input.value = ''; queueSearch(); }
    else map?.fit();
  });
  for (const button of root.querySelectorAll('[data-map-zoom]')) {
    button.addEventListener('click', () => map?.zoom(button.dataset.mapZoom === 'in' ? 1 : -1));
  }
  for (const button of styleButtons) button.addEventListener('click', () => {
    styleChosen = true;
    style = button.dataset.mapStyle;
    styleButtons.forEach(item => item.setAttribute('aria-pressed', String(item === button)));
    map?.setStyle(style);
  });

  function open() {
    if (active || !owned()) return;
    active = true;
    const restore = remembered;
    remembered = null;
    if (restore) {
      input.value = restore.query || '';
      matches = restore.query ? [] : null;
      filterPending = Boolean(restore.query);
      selected = restore.unlocated ? unlocated : restore.selected || null;
      pendingScroll = restore.scroll || 0;
    }
    heading.focus({ preventScroll: true });
    if (snapshot.places.length || snapshot.unlocated.length) {
      draw();
      updateMap();
    }
    void refresh();
  }

  function close() {
    if (active) {
      remembered = {
        query: input.value,
        selected: selected === unlocated ? null : selected,
        unlocated: selected === unlocated,
        scroll: panelScroller.scrollTop
      };
    }
    pendingScroll = 0;
    active = false;
    load?.abort();
    search.cancel();
    map?.dispose();
    map = undefined;
    selected = null;
    snapshot = emptySnapshot;
    matches = null;
    filterPending = false;
    input.value = '';
    panel.replaceChildren();
    find('.places-style').hidden = true;
    mapRegion.hidden = true;
    mapLayout.dataset.mapVisible = 'false';
    styleButtons.forEach(button => { button.disabled = true; });
  }

  close();
  return { open, close, editNote, dispose() {
    disposed = true;
    close();
    editor?.close({ restoreFocus: false });
    resize.disconnect();
    darkQuery?.removeEventListener?.('change', followSystemStyle);
    window.removeEventListener('tormie-interface-change', relabel);
  } };
}
