// Opt-in synthetic performance calibration against a real running service.
// Creates a separate random test account. Never opens the owner's workspace.
import { randomUUID, randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { TormieClient } from '../packages/cli/client.mjs';

const origin = process.env.TORMIE_API_URL || 'http://127.0.0.1:4173';
const count = Number(process.env.TORMIE_MEASURE_RECORDS || 1000);
if (!Number.isInteger(count) || count < 0 || count > 20000) throw new Error('TORMIE_MEASURE_RECORDS must be 0–20000.');
const client = new TormieClient({ baseUrl: origin });
const runID = randomUUID();
const email = 'qa-performance-' + runID + '@example.invalid';
const password = randomBytes(24).toString('base64url');
const session = await client.request('/auth/email/register', { method: 'POST', body: { email, password, client: 'cli' } });
client.token = session.access_token;
const started = performance.now();
for (let offset = 0; offset < count; offset += 100) {
  const records = Array.from({ length: Math.min(100, count - offset) }, (_, index) => ({ text: `[Synthetic performance fixture ${offset + index}] A small observation to retain exactly. 中文与 emoji 🙂 are test content.`, captured_at: new Date(Date.now() - (offset + index) * 60000).toISOString(), tags: ['synthetic', 'performance'], meta: { source: 'flomo', source_id: `${runID}:${offset + index}`, synthetic: true } }));
  await client.request('/records/import', { method: 'POST', body: { records, batch_id: `${runID}:${offset}` }, key: `${runID}:${offset}` });
}
const seedMs = Math.round(performance.now() - started);
function distribution(values) {
  const list = values.toSorted((a, b) => a - b);
  const at = p => Number(list[Math.min(list.length - 1, Math.ceil(list.length * p) - 1)].toFixed(2));
  return { samples: list.length, p50_ms: at(.5), p95_ms: at(.95), p99_ms: at(.99), max_ms: at(1) };
}
const save = [], list = [], search = [];
for (let i = 0; i < 30; i++) {
  let time = performance.now(); await client.createNote({ text: `Synthetic measured save ${i}.`, meta: { synthetic: true } }); save.push(performance.now() - time);
  time = performance.now(); await client.notes({ limit: 60 }); list.push(performance.now() - time);
  time = performance.now(); await client.notes({ limit: 60, q: 'performance' }); search.push(performance.now() - time);
}
const browser = await chromium.launch({ headless: true });
let report;
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addCookies([{ name: 'tormie_session', value: client.token, url: client.origin, httpOnly: true, secure: client.origin.startsWith('https:'), sameSite: 'Lax' }]);
  const page = await context.newPage(); const errors = [];
  page.on('pageerror', error => errors.push(error.name));
  const feed = page.getByRole('region', { name: 'Saved notes', exact: true }).or(page.locator('#recordScroller'));
  const browserStarted = performance.now();
  await page.goto(client.origin);
  await feed.locator('article[data-record]').first().waitFor();
  const firstRecordMs = Math.round(performance.now() - browserStarted);
  await feed.hover();
  const framePromise = page.evaluate(() => new Promise(resolve => {
    const frames = []; const longTasks = [];
    const observer = new PerformanceObserver(list => longTasks.push(...list.getEntries().map(entry => entry.duration)));
    try { observer.observe({ type: 'longtask', buffered: true }); } catch {}
    let previous = null;
    const tick = timestamp => { if (previous !== null) frames.push(timestamp - previous); previous = timestamp; if (frames.length < 180) requestAnimationFrame(tick); else { observer.disconnect(); resolve({ frames, longTasks, renderedRecords: document.querySelectorAll('article[data-record]').length, totalElements: document.querySelectorAll('*').length, viewportWidth: innerWidth, documentWidth: document.documentElement.scrollWidth }); } };
    requestAnimationFrame(tick);
  }));
  for (let i = 0; i < 36; i++) { await page.mouse.wheel(0, i < 18 ? 160 : -160); await page.waitForTimeout(45); }
  const rendering = await framePromise;
  await mkdir('.local/acceptance', { recursive: true });
  await page.screenshot({ path: '.local/acceptance/performance-synthetic.png' });
  report = { measured_at: new Date().toISOString(), origin: client.origin, synthetic_records: count, seed_ms: seedMs, environment: { node: process.version, browser: browser.version(), headless: true, viewport: '1440x900', physical_device: false }, save: distribution(save), list: distribution(list), search: distribution(search), first_record_ms: firstRecordMs, frames: distribution(rendering.frames), long_tasks: { count: rendering.longTasks.length, max_ms: Math.max(0, ...rendering.longTasks) }, rendered_records: rendering.renderedRecords, total_elements: rendering.totalElements, horizontal_overflow: rendering.documentWidth > rendering.viewportWidth, browser_script_errors: errors, limitations: ['Synthetic account and short synthetic notes; real imported-note byte integrity is tested separately.', 'Headless Chromium frame cadence is not physical iPhone, Safari app or Instruments proof.', 'These are observed samples, not a future availability or provider latency guarantee.'] };
} finally { await browser.close(); }
await writeFile('.local/acceptance/performance.json', JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report, null, 2));
