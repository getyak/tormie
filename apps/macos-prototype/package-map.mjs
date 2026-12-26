import { copyFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mapAssetFiles, mapAssetSource } from './map-assets.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const destination = process.argv[2];
if (!destination) throw new Error('Provide the app’s MapLibre asset directory.');
mkdirSync(destination, { recursive: true });
for (const name of mapAssetFiles.keys()) copyFileSync(mapAssetSource(root, name), join(destination, name));
