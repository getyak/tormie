import { Map as MapLibreMap, Marker, NavigationControl, AttributionControl, setWorkerUrl } from './vendor/maplibre-gl.mjs';

const tileOrigin = 'https://tiles.openfreemap.org';
const bridge = window.chrome?.webview;
const markers = new Map();
let map;
let theme;
let styleGeneration = 0;
let initialRenderTimer;
let pointSignature;
let lastSelection;

setWorkerUrl(new URL('./vendor/maplibre-gl-worker.mjs', import.meta.url).href);
bridge?.addEventListener('message', ({ data }) => updateMap(data));
bridge?.postMessage('ready');

async function updateMap({ points, selected, dark }) {
  if (!Array.isArray(points) || !points.length) return;
  if (!map) {
    try {
      map = new MapLibreMap({
        container: 'map',
        attributionControl: false,
        center: [0, 25],
        zoom: 1,
        pitchWithRotate: false,
        dragRotate: false,
        transformRequest(url) {
          return { url, credentials: 'omit' };
        }
      });
      map.addControl(new NavigationControl({ showCompass: false }), 'top-right');
      map.addControl(new AttributionControl({ compact: true }), 'bottom-right');
      initialRenderTimer = setTimeout(() => bridge?.postMessage('unavailable'), 15000);
    } catch {
      bridge?.postMessage('unavailable');
      return;
    }
  }

  const nextTheme = dark ? 'dark' : 'positron';
  if (theme !== nextTheme) {
    document.body.dataset.theme = dark ? 'dark' : 'light';
    theme = nextTheme;
    void loadStyle(nextTheme);
  }

  const signature = JSON.stringify(points);
  if (signature !== pointSignature) {
    pointSignature = signature;
    for (const marker of markers.values()) marker.remove();
    markers.clear();
    for (const point of points) {
      const element = document.createElement('button');
      element.className = point.approximate ? 'place-marker area' : 'place-marker';
      element.type = 'button';
      element.title = point.label;
      element.setAttribute('aria-label', point.label + (point.approximate ? ' (approximate area)' : ''));
      element.addEventListener('click', () => bridge?.postMessage(`select:${point.id}`));
      const marker = new Marker({ element }).setLngLat([point.longitude, point.latitude]).addTo(map);
      markers.set(point.id, marker);
    }
    fitPoints(points);
  }

  for (const [id, marker] of markers) marker.getElement().setAttribute('aria-pressed', String(id === selected));
  if (selected !== lastSelection && markers.has(selected)) {
    const position = markers.get(selected).getLngLat();
    if (!map.getBounds().contains(position)) map.jumpTo({ center: position });
  }
  lastSelection = selected;
}

async function loadStyle(name) {
  const generation = ++styleGeneration;
  try {
    const response = await fetch(`${tileOrigin}/styles/${name}`, { credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!response.ok) throw new Error('Map style unavailable');
    const style = await response.json();
    if (generation !== styleGeneration) return;
    map.once('idle', () => {
      if (generation !== styleGeneration) return;
      const tiles = map.queryRenderedFeatures();
      if (!map.isStyleLoaded() || tiles.length === 0) return;
      clearTimeout(initialRenderTimer);
      bridge?.postMessage('rendered');
    });
    map.setStyle(style, { diff: false });
  } catch {
    if (generation === styleGeneration) {
      clearTimeout(initialRenderTimer);
      bridge?.postMessage('unavailable');
    }
  }
}

function fitPoints(points) {
  if (points.length === 1) {
    const [point] = points;
    map.jumpTo({ center: [point.longitude, point.latitude], zoom: point.approximate ? 9 : 13 });
    return;
  }

  const longitudes = points.map(point => point.longitude).sort((a, b) => a - b);
  let gap = longitudes[0] + 360 - longitudes.at(-1);
  let west = longitudes[0];
  let east = longitudes.at(-1);
  for (let index = 1; index < longitudes.length; index += 1) {
    const width = longitudes[index] - longitudes[index - 1];
    if (width <= gap) continue;
    gap = width;
    west = longitudes[index];
    east = longitudes[index - 1] + 360;
  }
  const latitudes = points.map(point => point.latitude);
  map.fitBounds([[west, Math.min(...latitudes)], [east, Math.max(...latitudes)]], {
    padding: 28,
    maxZoom: points.some(point => point.approximate) ? 9 : 14,
    animate: false
  });
}
