// Releases every fault a phase may have left armed on the fixture.
//
// A phase that stops on a failed assertion never reaches its own release step, so the next
// phase would inherit a held model call, a held request or a cut connection. The orchestrator
// runs this between phases. It only touches the fixture-only control channel.
import { readFileSync } from 'node:fs';

const [origin, token] = process.argv.slice(2);
if (!origin || !token) {
  console.error('Usage: node reset-controls.mjs <control-origin> <control-token>');
  process.exit(2);
}

const call = async (path, body = {}) => {
  try {
    const response = await fetch(origin + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Fixture-Token': token },
      body: JSON.stringify(body),
    });
    const text = await response.text();
    return { path, status: response.status, body: text ? JSON.parse(text) : null };
  } catch (error) {
    return { path, status: 0, error: String(error && error.message ? error.message : error) };
  }
};

const results = [];
for (const path of ['/control/model/release', '/control/release', '/control/restore']) {
  results.push(await call(path));
}

const failed = results.filter(result => result.status !== 200 && result.status !== 201);
console.log(JSON.stringify({ released: results, failed: failed.length }));
process.exit(failed.length ? 1 : 0);
