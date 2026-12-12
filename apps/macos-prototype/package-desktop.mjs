import { copyFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { macDesktopFiles } from './desktop-assets.mjs';

const source = fileURLToPath(new URL('../web/', import.meta.url));
const destination = process.argv[2];
for (const name of macDesktopFiles(source)) {
  // A host file with the same name would shadow the shared source in development.
  if (existsSync(new URL('./web/' + name, import.meta.url))) throw new Error('Duplicate Mac asset: ' + name);
  copyFileSync(join(source, name), join(destination, name));
}
