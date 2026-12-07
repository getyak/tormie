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
  if (place.category === 'City') return 'City-level record';
  if (place.category === 'Recorded area' || !place.category) return 'Recorded area';
  return place.category + ' area';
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
