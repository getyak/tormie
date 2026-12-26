import { loadWorkspaceStyles } from './desktop-workspace.mjs';
import { notesAtPlace, placeCategory } from './place-search.mjs';
import { activeTranslator } from './interface-language.mjs';
const say = (key, args) => activeTranslator()(key, args);

const vendorRoot = '/vendor/maplibre/';
const mapOrigin = 'https://tiles.openfreemap.org';
const basemapStyle = mapOrigin + '/styles/positron';
const credits = [
  ['OpenFreeMap', 'https://openfreemap.org/'],
  ['© OpenMapTiles', 'https://openmaptiles.org/'],
  ['© OpenStreetMap contributors', 'https://www.openstreetmap.org/copyright'],
];
const duration = () => matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 420;
export const mappedPlace = place => Number.isFinite(place?.latitude) && Number.isFinite(place?.longitude)
  && Math.abs(place.latitude) <= 90 && Math.abs(place.longitude) <= 180;
const coordinates = place => [place.longitude, Math.max(-85, Math.min(85, place.latitude))];
const placeZoom = place => place.precision === 'area' ? 10 : 14;
const noteCount = count => count === 1 ? say('places.noteOne', { count }) : say('places.noteMany', { count });

function accessibleBounds(places) {
  const longitudes = places.map(place => place.longitude).sort((a, b) => a - b);
  // Start after the largest empty arc to keep places on opposite sides of the
  // antimeridian in the same viewport.
  let largestGap = -1, first = 0;
  longitudes.forEach((lng, index) => {
    const gap = (longitudes[index + 1] ?? longitudes[0] + 360) - lng;
    if (gap > largestGap) {
      largestGap = gap;
      first = (index + 1) % longitudes.length;
    }
  });
  const latitudes = places.map(place => coordinates(place)[1]);
  const min = longitudes[first];
  return [[min, Math.min(...latitudes)], [min + 360 - largestGap, Math.max(...latitudes)]];
}

export function createPlacesMap({ canvas, notice, status, retry, tools, attribution, onSelect, openExternal }) {
  let map, Marker, controller, deadline, revision = 0;
  let places = [], selected = null;
  canvas.dataset.mapStyleActive = 'paper';
  const markers = new globalThis.Map();

  function fit() {
    if (!map || !places.length) return;
    if (places.length === 1) return focus(places[0]);
    map.fitBounds(accessibleBounds(places), { padding: 52, maxZoom: 12, duration: duration() });
  }

  function focus(place) {
    if (!map || !mappedPlace(place)) return;
    map.easeTo({ center: coordinates(place), zoom: placeZoom(place), duration: duration() });
  }

  function markerSelection() {
    for (const [id, { button }] of markers) button.setAttribute('aria-pressed', String(id === selected));
  }

  function refreshMarkers() {
    if (!map) return;
    const ids = new Set(places.map(place => place.id));
    for (const [id, { marker }] of markers) {
      if (ids.has(id)) continue;
      marker.remove();
      markers.delete(id);
    }
    for (const place of places) {
      let entry = markers.get(place.id);
      if (!entry) {
        const button = document.createElement('button');
        button.type = 'button';
        button.addEventListener('click', event => {
          event.stopPropagation();
          onSelect(place.id);
        });
        const marker = new Marker({ element: button }).setLngLat(coordinates(place)).addTo(map);
        entry = { button, marker };
        markers.set(place.id, entry);
      }
      const { button, marker } = entry;
      marker.setLngLat(coordinates(place));
      button.classList.add('places-pin');
      button.classList.toggle('places-pin-area', place.precision === 'area');
      const count = notesAtPlace(place).length;
      button.textContent = String(count);
      button.setAttribute('aria-label', [place.label, place.detail, place.precision === 'area' && placeCategory(place), noteCount(count)].filter(Boolean).join(', '));
    }
    markerSelection();
  }

  let statusKey = '';
  function setStatus(state, messageKey = '', canRetry = state === 'unavailable') {
    canvas.dataset.mapState = state;
    statusKey = messageKey;
    const message = messageKey ? say(messageKey) : '';
    notice.hidden = !message;
    if (status.textContent !== message) status.textContent = message;
    retry.hidden = !canRetry;
    tools.hidden = state !== 'ready';
    attribution.hidden = !map && state !== 'ready';
  }
  function relabel() {
    const message = statusKey ? say(statusKey) : '';
    notice.hidden = !message;
    status.textContent = message;
    refreshMarkers();
  }
  globalThis.addEventListener?.('tormie-interface-change', relabel);

  function clearMap() {
    markers.clear();
    map?.remove();
    map = undefined;
  }

  async function start({ replace = false } = {}) {
    controller?.abort();
    clearTimeout(deadline);
    const token = ++revision;
    const request = new AbortController();
    controller = request;
    const valid = () => token === revision && !request.signal.aborted;
    if (replace) clearMap();
    setStatus('loading', 'map.loading');
    function unavailable() {
      if (!valid()) return;
      clearTimeout(deadline);
      if (canvas.dataset.mapState === 'ready') setStatus('ready', 'map.tilesPartial', true);
      else setStatus('unavailable', 'map.basemapFailed');
    }
    deadline = setTimeout(unavailable, 12000);
    try {
      const [lib, response] = await Promise.all([
        import(vendorRoot + 'maplibre-gl.mjs'),
        fetch(basemapStyle, { credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal: request.signal }),
        loadWorkspaceStyles(['vendor/maplibre/maplibre-gl.css'], 'desktopAsset'),
      ]);
      if (!response.ok || new URL(response.url).origin !== mapOrigin) throw Error(say('map.styleUnavailable'));
      const definition = await response.json();
      if (!valid()) return;
      Marker = lib.Marker;
      lib.setWorkerUrl(new URL(vendorRoot + 'maplibre-gl-worker.mjs', location.href).href);
      const activePlace = places.find(place => place.id === selected) || (places.length === 1 ? places[0] : null);
      const camera = activePlace ? { center: coordinates(activePlace), zoom: placeZoom(activePlace) }
        : places.length ? { bounds: accessibleBounds(places), fitBoundsOptions: { padding: 52, maxZoom: 12 } }
          : { center: [0, 15], zoom: 1 };
      map = new lib.Map({
        container: canvas, style: definition, attributionControl: false,
        ...camera, minZoom: 0, maxZoom: 18,
        cooperativeGestures: matchMedia('(any-pointer: coarse)').matches,
        dragRotate: false, pitchWithRotate: false,
        transformRequest: url => {
          const target = new URL(url, mapOrigin);
          if (target.origin !== mapOrigin || target.username || target.password) throw Error(say('map.unexpectedResource'));
          return { url: target.href, referrerPolicy: 'no-referrer' };
        },
      });
      attribution.hidden = false;
      map.touchZoomRotate.disableRotation();
      refreshMarkers();
      // The style and sprites can finish well before the first visible vector
      // tile. Check rendered features without waiting for every tile to load.
      const surface = map;
      let nextCheck = 0;
      function loaded(event) {
        if (!valid()) return;
        const now = performance.now();
        if (event.type === 'render' && now < nextCheck) return;
        nextCheck = now + 160;
        const layers = surface.getStyle()?.layers.filter(layer => layer.source === 'openmaptiles').map(layer => layer.id);
        if (!layers?.length || !surface.queryRenderedFeatures({ layers }).length) return;
        if (surface.areTilesLoaded()) {
          unsubscribe();
          clearTimeout(deadline);
          setStatus('ready');
        } else if (canvas.dataset.mapState !== 'ready') {
          const delayed = canvas.dataset.mapState === 'unavailable';
          setStatus('ready', delayed ? 'map.tilesPartial' : 'map.loadingTiles', delayed);
        }
      }
      function unsubscribe() {
        surface.off('render', loaded);
        surface.off('idle', loaded);
        request.signal.removeEventListener('abort', unsubscribe);
      }
      request.signal.addEventListener('abort', unsubscribe, { once: true });
      surface.on('render', loaded);
      surface.on('idle', loaded);
    } catch {
      unavailable();
    }
  }

  attribution.replaceChildren();
  for (const [label, href] of credits) {
    const link = document.createElement('a');
    link.textContent = label;
    link.href = href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    if (openExternal) link.addEventListener('click', event => {
      event.preventDefault();
      void Promise.resolve(openExternal(href)).catch(() => {});
    });
    attribution.append(link);
  }

  const retryMap = () => void start({ replace: true });
  retry.addEventListener('click', retryMap);
  return {
    update(result, id, { reframe = false } = {}) {
      places = result.filter(mappedPlace);
      selected = id;
      refreshMarkers();
      if (!map && !controller && places.length) void start();
      else if (reframe) fit();
    },
    select(place) {
      selected = place?.id || null;
      markerSelection();
      if (place) focus(place);
    },
    setStyle(next) {
      if (next !== 'paper' && next !== 'night') return;
      // Recolor the existing canvas. The visible tiles and labels stay loaded
      // while changing the visual treatment, including on slow connections.
      canvas.dataset.mapStyleActive = next;
    },
    resize: () => map?.resize(),
    fit,
    zoom: delta => { if (map) map.zoomTo(map.getZoom() + delta, { duration: duration() }); },
    dispose() {
      revision++;
      controller?.abort();
      clearTimeout(deadline);
      clearMap();
      retry.removeEventListener('click', retryMap);
      globalThis.removeEventListener?.('tormie-interface-change', relabel);
      attribution.replaceChildren();
    },
  };
}
