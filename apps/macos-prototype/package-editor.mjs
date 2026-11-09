import { mkdirSync, copyFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { editorAssetFiles, markdownAssetFiles } from './editor-assets.mjs';

const source = fileURLToPath(new URL('../../node_modules/vditor/', import.meta.url));
const destination = process.argv[2];
if (!destination || !existsSync(join(source, 'dist/index.min.js'))) throw new Error('Install the pinned project dependencies with npm ci before building the Mac editor.');
for (const name of editorAssetFiles) {
  const target = join(destination, name); mkdirSync(dirname(target), { recursive: true }); copyFileSync(join(source, name), target);
}
const markdownSource = fileURLToPath(new URL('../../node_modules/markdown-it/', import.meta.url));
for (const name of markdownAssetFiles) {
  const target = join(destination, '../markdown-it', name); mkdirSync(dirname(target), { recursive: true }); copyFileSync(join(markdownSource, name), target);
}
