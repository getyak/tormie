import { icon } from './desktop-icons.mjs';
import { openPlaceEditor } from './place-editor.mjs';
import { createPlaceSearch, notesAtPlace, placeButton, placeContext, placeNode } from './place-search.mjs';
import { createPlacesMap, mappedPlace } from './places-map.mjs';
import { identityKey, workspaceIdentity } from './workspace-drafts.mjs';

const unlocated = Symbol('unlocated');
const dateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const noteKind = { audio: 'Voice', photo: 'Photo', image: 'Photo', video: 'Video', file: 'File', mixed: 'Note', text: 'Text' };
const noteRole = { captured: 'Captured here', mentioned: 'Mentioned' };
const countLabel = (value, singular, plural) => value + ' ' + (value === 1 ? singular : plural);
const noteCount = value => countLabel(value, 'note', 'notes');
// The desktop snapshot returns at most the latest 60 unlocated notes.
const unlocatedCount = size => size === 60 ? 'Latest 60 notes' : noteCount(size);
const placeCount = value => countLabel(value, 'place', 'places');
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
  let active = false, disposed = false, map, editor, load, selected = null;
  let snapshot = emptySnapshot, matches = null, style = 'paper', noteLimit = 60, filterPending = false;
  const owned = () => !disposed && owner === identityKey(workspaceIdentity(getIdentity()));
  const current = () => active && owned();

  root.innerHTML = `
    <header class="places-header">
      <h1 tabindex="-1">Places</h1>
      <label class="places-query">${icon('search', 17)}<span class="sr-only">Search saved places</span><input type="search" maxlength="120" placeholder="Search saved places" autocomplete="off" spellcheck="false"></label>
      <div class="places-style" hidden role="group" aria-label="Map style">
        <button type="button" data-map-style="paper" aria-pressed="true">Paper</button>
        <button type="button" data-map-style="night" aria-pressed="false">Night</button>
      </div>
    </header>
    <div class="places-layout" data-map-visible="false">
      <section class="places-map" aria-label="Map of saved places" hidden>
        <div class="places-canvas"></div>
        <div class="places-map-tools" hidden><button type="button" class="places-control" data-map-overview>Show all places</button>
          <div class="places-map-zoom" role="group" aria-label="Map zoom">
            <button type="button" class="places-control" data-map-zoom="in" aria-label="Zoom in">+</button>
            <button type="button" class="places-control" data-map-zoom="out" aria-label="Zoom out">−</button>
          </div>
        </div>
        <div class="places-map-notice" hidden><p role="status"></p><button type="button" class="places-control" data-map-retry hidden>Retry map</button></div>
        <div class="places-attribution" aria-label="Map attribution" hidden></div>
      </section>
      <section class="places-panel" aria-label="Saved places and notes">
        <p class="places-load" role="status"></p>
        <button type="button" class="places-control" data-places-retry hidden>Try again</button>
        <div class="places-panel-content"></div>
      </section>
    </div>`;
  const find = selector => root.querySelector(selector);
  const heading = find('h1');
  const input = find('input');
  const mapRegion = find('.places-map');
  const mapLayout = find('.places-layout');
  const panel = find('.places-panel-content');
  const status = find('.places-load');
  const retry = find('[data-places-retry]');
  const styleButtons = [...root.querySelectorAll('[data-map-style]')];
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

  function locationRow(place) {
    const row = placeNode('li');
    const button = placeButton(undefined, 'places-row');
    const notes = notesAtPlace(place);
    const latest = new Date(notes[0]?.captured_at);
    const context = place.id.startsWith('area:') && Number.isFinite(latest.valueOf())
      ? 'Area · Last note ' + dateFormat.format(latest) : placeContext(place);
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
    const metadata = [Number.isFinite(date.valueOf()) && dateFormat.format(date), noteKind[note.kind] || 'Note', ...(note.roles ? [...note.roles].map(role => noteRole[role]) : [])];
    open.append(placeNode('strong', note.title || 'Untitled note'), placeNode('small', metadata.filter(Boolean).join(' · ')));
    open.addEventListener('click', () => onOriginal(note, open));
    const edit = placeButton('Edit places', 'places-note-edit');
    edit.setAttribute('aria-label', 'Edit places for ' + (note.title || 'untitled note'));
    edit.addEventListener('click', () => editNote(note, edit));
    row.append(open, edit);
    return row;
  }

  function drawPlaces() {
    const shown = displayedPlaces();
    const filtering = Boolean(input.value.trim());
    const header = placeNode('header', undefined, 'places-panel-heading');
    const title = placeNode('h2', filtering ? 'Matching places' : 'Saved places');
    header.append(title, placeNode('span', placeCount(shown.length), 'places-muted'));
    const list = placeNode('ul', undefined, 'places-rows');
    list.setAttribute('aria-label', 'Saved places');
    const nodes = [header, list];
    list.replaceChildren(...shown.map(locationRow));
    if (!shown.length && !filterPending) {
      const message = filtering ? 'No saved places match this name.' : 'Add a place from a note’s actions.';
      nodes.push(placeNode('p', message, 'places-muted'));
      if (!filtering) {
        const notes = placeButton('Open Notes', 'places-control');
        notes.addEventListener('click', onNotes);
        nodes.push(notes);
      }
    }
    if (!filtering && snapshot.unlocated.length) {
      const browse = placeButton(undefined, 'places-row places-unlocated');
      browse.append(placeNode('strong', 'Notes without a place'), placeNode('span', unlocatedCount(snapshot.unlocated.length), 'places-count'));
      browse.insertAdjacentHTML('beforeend', icon('right', 14));
      browse.addEventListener('click', () => openPlace(unlocated));
      nodes.push(browse);
    }
    panel.replaceChildren(...nodes);
  }

  function drawDetail(place, focus) {
    const notes = place ? notesAtPlace(place) : snapshot.unlocated;
    const back = placeButton('Saved places', 'places-back');
    back.insertAdjacentHTML('afterbegin', icon('left', 16));
    back.addEventListener('click', () => {
      selected = null;
      map?.select(null);
      drawPlaces();
      input.focus();
    });
    const title = placeNode('h2', place?.label || 'Notes without a place');
    const context = [place && placeContext(place), place ? noteCount(notes.length) : unlocatedCount(notes.length)].filter(Boolean).join(' · ');
    const list = placeNode('ul', undefined, 'places-rows');
    list.setAttribute('aria-label', place ? 'Notes at this place' : 'Notes without a place');
    list.replaceChildren(...notes.slice(0, noteLimit).map(noteRow));
    const nodes = [back, title, placeNode('p', context, 'places-muted places-detail-context'), list];
    if (notes.length > noteLimit) {
      const more = placeButton('Show more notes', 'places-control places-more-notes');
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
    },
    onFailure() {
      setStatus('Place search could not finish.', true);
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
    setStatus(query ? 'Searching saved places…' : '');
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
    setStatus('Loading saved places…');
    try {
      const result = await request('/places', { signal: attempt.signal });
      if (!current() || attempt.signal.aborted) return;
      accept(result);
      input.disabled = false;
      setStatus();
    } catch {
      if (!current() || attempt.signal.aborted) return;
      setStatus('Saved places could not load.', true);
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
    style = button.dataset.mapStyle;
    styleButtons.forEach(item => item.setAttribute('aria-pressed', String(item === button)));
    map?.setStyle(style);
  });

  function open() {
    if (active || !owned()) return;
    active = true;
    heading.focus({ preventScroll: true });
    if (snapshot.places.length || snapshot.unlocated.length) {
      draw();
      updateMap();
    }
    void refresh();
  }

  function close() {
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
  } };
}
