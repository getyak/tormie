import { existsSync } from 'node:fs';
import { join } from 'node:path';

export const editorAssetFiles = new Set([
  'dist/index.min.js', 'dist/index.css', 'dist/js/lute/lute.min.js',
  'dist/js/i18n/en_US.js', 'LICENSE'
]);
export function editorAssetRoot(here) {
  const bundled = join(here, 'vendor/vditor');
  return existsSync(join(bundled, 'dist/index.min.js')) ? bundled : join(here, '../../node_modules/vditor');
}
export const markdownAssetFiles = new Set(['dist/browser/markdown-it.esm.min.mjs', 'LICENSE']);
export function markdownAssetRoot(here) {
  const bundled = join(here, 'vendor/markdown-it');
  return existsSync(join(bundled, 'dist/browser/markdown-it.esm.min.mjs')) ? bundled : join(here, '../../node_modules/markdown-it');
}
