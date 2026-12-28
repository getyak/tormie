import {setTimeout as sleep} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';

// A successful publication may still be propagating. Only retry reads, never the publish command.
export async function waitForBeta({version, integrity, read = readRegistry, pause = sleep,
  now = Date.now, timeout = 18 * 60_000, log = console.log}) {
  if (!version || !integrity) throw new Error('Expected a CLI version and integrity digest.');
  const deadline = now() + timeout;
  let delay = 5000;
  while (now() < deadline) {
    const metadata = await read(Math.min(15000, deadline - now()));
    const published = metadata?.versions?.[version];
    if (published && published.dist?.integrity !== integrity) {
      throw new Error('The public CLI archive differs from the verified candidate.');
    }
    if (published && metadata['dist-tags']?.beta === version) return;
    log(`Waiting for @getyak/tormie@${version} and its beta tag to reach npm.`);
    await pause(Math.max(0, Math.min(delay, deadline - now())));
    delay = Math.min(60_000, delay * 2);
  }
  throw new Error('CLI registry verification timed out. Retry only the verify-registry job.');
}

async function readRegistry(timeout) {
  let response;
  try {
    response = await fetch('https://registry.npmjs.org/@getyak%2Ftormie', {
      headers: {'Cache-Control': 'no-cache'}, signal: AbortSignal.timeout(timeout),
    });
    if (response.ok) return await response.json();
  } catch {
    return null;
  }
  if (![404, 408, 429].includes(response.status) && response.status < 500) {
    throw new Error(`The npm registry rejected the package lookup (HTTP ${response.status}).`);
  }
  return null;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  await waitForBeta({version: process.env.EXPECTED_VERSION, integrity: process.env.EXPECTED_INTEGRITY});
}
