import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// The Mac host also uses inline attachment drafts outside the shared desktop.
export function macDesktopFiles(directory) {
  const files = JSON.parse(readFileSync(join(directory, 'desktop-assets.json'), 'utf8'));
  if (!Array.isArray(files) || !files.includes('desktop-assets.json') ||
      files.some(name => typeof name !== 'string' || !/^[a-z0-9-]+\.(?:mjs|css|json|webp)$/.test(name))) {
    throw new Error('Invalid desktop asset manifest');
  }
  return new Set([...files, 'inline-note-media.mjs']);
}
