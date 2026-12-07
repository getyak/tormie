import { resolve } from 'node:path';

// Browser and WKWebView serve the same pinned renderer with a same-origin
// worker. Keep the package license with the redistributed files.
export const mapAssetFiles = new Map([
  ['maplibre-gl.mjs', 'dist/maplibre-gl.mjs'],
  ['maplibre-gl-shared.mjs', 'dist/maplibre-gl-shared.mjs'],
  ['maplibre-gl-worker.mjs', 'dist/maplibre-gl-worker.mjs'],
  ['maplibre-gl.css', 'dist/maplibre-gl.css'],
  ['LICENSE.txt', 'LICENSE.txt'],
]);

export function mapAssetSource(root, name) {
  return resolve(root, 'node_modules/maplibre-gl', mapAssetFiles.get(name));
}
