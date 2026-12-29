import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { filmSize, partPath, partSize, sha256 } from './worker/film.mjs';

// Build input only. Visitors play this from tormie.com, never from the R2 development host.
const source = 'https://pub-1744428ff1e8482d8b6b392210d16eec.r2.dev/tormie/2026-12-29/tormie-1080p-a2ab903221ba.mp4';
async function download() {
  const response = await fetch(source);
  if (!response.ok) throw new Error('Set TORMIE_FILM to the 1080p master. HTTP ' + response.status);
  return Buffer.from(await response.arrayBuffer());
}
const film = process.env.TORMIE_FILM ? await readFile(process.env.TORMIE_FILM) : await download();
if (film.length !== filmSize || createHash('sha256').update(film).digest('hex') !== sha256) {
  throw new Error('The 1080p product tour does not match the published master.');
}
for (let pos = 0; pos < filmSize; pos += partSize) {
  await writeFile('dist' + partPath(pos / partSize), film.subarray(pos, pos + partSize));
}
