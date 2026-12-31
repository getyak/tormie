import {capturePlaceContext, capturePlaceSelection, noteLocation} from './note-location.mjs';
import {activeTranslator} from './interface-language.mjs';
import {simplifyChinese} from './retrieval-simplified.mjs';
const say=(key,args)=>activeTranslator()(key,args);

// Cancel the old request as soon as the query or scope changes, including
// during the debounce interval. A late response never owns the results.
export function createPlaceSearch({ request, isCurrent, onResult, onFailure }) {
  let revision = 0, timer, controller;

  function cancel() {
    revision++;
    clearTimeout(timer);
    controller?.abort();
    controller = undefined;
  }

  function run(params, { immediate = false } = {}) {
    cancel();
    const token = revision;
    async function perform() {
      if (!isCurrent() || token !== revision) return;
      const search = new AbortController();
      controller = search;
      const current = () => isCurrent() && token === revision && !search.signal.aborted;
      try {
        const result = await request('/places/search?' + params, { signal: search.signal });
        if (current()) onResult(result);
      } catch (error) {
        if (current()) onFailure(error);
      }
    }
    if (immediate) void perform();
    else timer = setTimeout(perform, 240);
  }

  return { run, cancel };
}

export function placeCategory(place) {
  if (place.precision !== 'area') return place.category;
  if (place.category === 'City') return say('places.cityLevelRecord');
  if (place.category === 'Recorded area' || !place.category) return say('places.recordedArea');
  return say('places.areaSuffix',{category:place.category});
}

export function placeContext(place) {
  return [place.detail, placeCategory(place)].filter(Boolean).join(' · ');
}

export function placeNode(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

export function placeButton(text, className) {
  const button = placeNode('button', text, className);
  button.type = 'button';
  return button;
}

export function notesAtPlace(place) {
  const notes = new Map();
  for (const note of place.notes) {
    const existing = notes.get(note.id);
    if (existing) existing.roles.add(note.role);
    else notes.set(note.id, { ...note, roles: new Set([note.role]) });
  }
  return [...notes.values()];
}

// Search only records already visible to this workspace. Never carry a previous
// one-shot GPS fix, timestamp, record ID or session token into a new note.
export function recentPlaces(records, query) {
  const fold = text => simplifyChinese(text.normalize('NFKC').toLowerCase().normalize('NFD')
    .replace(/(\p{Script=Latin})\p{M}+/gu, '$1').trim());
  const key = fold(query);
  const matches = new Map();
  for (const record of records.slice(0, 500)) {
    const context = Object.hasOwn(record.pendingEdit || {}, 'capturePlace')
      ? record.pendingEdit.capturePlace : record.meta?.capture_context;
    const selected = capturePlaceSelection(context?.selected_place);
    const value = selected ? { selected_place: selected } : capturePlaceContext({
      place_text: context?.place_text, place: context?.place,
    });
    const location = noteLocation(value);
    if (!location) continue;
    const id = selected?.id || 'label:' + fold(location.label);
    if (matches.has(id)) continue;
    const names = [location.label, ...(selected?.aliases || []), selected?.detail || ''].map(fold);
    const rank = !key || names.includes(key) ? 0 : names.some(n => n.startsWith(key)) ? 1
      : names.some(n => n.includes(key)) ? 2 : -1;
    if (rank >= 0) matches.set(id, { ...location, id, value, rank });
  }
  return [...matches.values()].sort((a,b) => a.rank - b.rank).slice(0, 5);
}
