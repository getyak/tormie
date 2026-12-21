// Opt-in synthetic startup calibration against a real running service.
// Creates a separate random test account. Never opens the owner's workspace.
import { randomUUID, randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium, webkit } from 'playwright';
import { TormieClient } from '../packages/cli/client.mjs';

const origin = process.env.TORMIE_API_URL || 'http://127.0.0.1:4173';
const label = process.env.TORMIE_MEASURE_LABEL || 'latest';
const samples = Math.max(1, Number(process.env.TORMIE_MEASURE_SAMPLES || 1));
const median = list => list.toSorted((a, b) => a - b)[Math.floor((list.length - 1) / 2)];
const engines = (process.env.TORMIE_MEASURE_BROWSERS || 'chromium').split(',').map(name => name.trim()).filter(Boolean);
const client = new TormieClient({ baseUrl: origin });
const runID = randomUUID();
const email = 'qa-startup-' + runID + '@example.invalid';
const password = randomBytes(24).toString('base64url');
const session = await client.request('/auth/email/register', { method: 'POST', body: { email, password, client: 'cli' } });
client.token = session.access_token;
const seeded = Array.from({ length: 12 }, (_, index) => ({
  text: 'Synthetic startup calibration note ' + (index + 1) + '. A small observation retained exactly.',
  kind: 'text', captured_at: new Date(Date.now() - index * 60000).toISOString(),
  meta: { source: 'flomo', source_id: runID + ':' + index, synthetic: true },
}));
await client.request('/records/import', { method: 'POST', body: { records: seeded, batch_id: runID + ':seed' }, key: runID + ':seed' });
const seededFirst = (await client.notes({ limit: 1 })).records[0];
await client.request('/onboarding', { method: 'PUT', body: { expected_version: 0, status: 'completed', step: 'finish', first_record_id: seededFirst.id }, key: runID + ':onboarding' });

const isDesktop = page => page.evaluate(() => !!document.querySelector('[data-desktop-application]'));
async function notesReady(page) {
  await page.waitForFunction(() => {
    const record = document.querySelector('[data-record]');
    return !!record && record.getClientRects().length > 0;
  }, null, { timeout: 20000 });
  if (await isDesktop(page)) {
    await page.waitForFunction(() => {
      const button = document.querySelector('[data-capture-rest]');
      return !!button && !button.disabled && button.getClientRects().length > 0;
    }, null, { timeout: 10000 });
    return 'desktop';
  }
  await page.waitForFunction(() => {
    const input = document.querySelector('#captureInput');
    return !!input && !input.disabled && !input.readOnly && input.getClientRects().length > 0;
  }, null, { timeout: 10000 });
  return 'legacy';
}
async function openEditable(page, mode) {
  if (mode === 'desktop') {
    await page.locator('[data-capture-rest]').click();
    await page.waitForFunction(() => {
      const root = document.querySelector('[data-capture-editor]');
      const active = document.activeElement;
      return !!root && !!active && root.contains(active) && (active.isContentEditable || 'value' in active) && !active.disabled && !active.readOnly;
    }, null, { timeout: 10000 });
    return;
  }
  await page.evaluate(() => document.querySelector('#captureInput')?.focus());
  await page.waitForFunction(() => {
    const input = document.querySelector('#captureInput');
    return !!input && document.activeElement === input && !input.disabled && !input.readOnly;
  }, null, { timeout: 5000 });
}
async function reachEditable(page) {
  const mode = await notesReady(page);
  await openEditable(page, mode);
  return mode;
}
async function resources(page) {
  return page.evaluate(() => {
    const nav = performance.getEntriesByType('navigation')[0];
    const entries = performance.getEntriesByType('resource').map(entry => {
      const url = new URL(entry.name);
      return {
        path: url.pathname, type: entry.initiatorType,
        transfer: entry.transferSize || 0, encoded: entry.encodedBodySize || 0, decoded: entry.decodedBodySize || 0,
        start_ms: Math.round(entry.startTime * 10) / 10, duration_ms: Math.round(entry.duration * 10) / 10,
      };
    });
    const bytes = (list, predicate) => list.filter(predicate).reduce((sum, entry) => sum + entry.transfer, 0);
    return {
      navigation_transfer: nav ? nav.transferSize || 0 : 0,
      entries,
      transfer_bytes: bytes(entries, () => true) + (nav ? nav.transferSize || 0 : 0),
      css_bytes: bytes(entries, entry => entry.path.endsWith('.css')),
      script_bytes: bytes(entries, entry => /[.](?:mjs|js)$/.test(entry.path)),
      css_count: entries.filter(entry => entry.path.endsWith('.css')).length,
      script_count: entries.filter(entry => /[.](?:mjs|js)$/.test(entry.path)).length,
      workspace_module_start_ms: entries.find(entry => entry.path === '/workspace.mjs')?.start_ms ?? null,
      optional_styles: [...document.querySelectorAll('link[data-opening-optional]')].map(link => ({
        href: link.getAttribute('href'), media: link.media, loaded: !!link.sheet,
        present: link.isConnected,
      })),
      required_style_count: document.querySelectorAll('link[data-opening-style]').length,
    };
  });
}
function summarize(entries) {
  return [...entries].sort((a, b) => b.transfer - a.transfer || b.duration_ms - a.duration_ms).slice(0, 12)
    .map(entry => ({ path: entry.path, transfer: entry.transfer, start_ms: entry.start_ms, duration_ms: entry.duration_ms }));
}
async function measureLoad(page, navigate) {
  const started = performance.now();
  let workspaceRequestMs = null;
  const requestListener = request => {
    if (workspaceRequestMs === null && new URL(request.url()).pathname === '/workspace.mjs') workspaceRequestMs = Math.round((performance.now() - started) * 10) / 10;
  };
  page.on('request', requestListener);
  try {
    await navigate();
    const mode = await notesReady(page);
    const notesMs = Math.round((performance.now() - started) * 10) / 10;
    const notes = await resources(page);
    await openEditable(page, mode);
    const editableMs = Math.round((performance.now() - started) * 10) / 10;
    const editable = await resources(page);
    const view = usage => ({
      transfer_bytes: usage.transfer_bytes, css_bytes: usage.css_bytes, script_bytes: usage.script_bytes,
      css_count: usage.css_count, script_count: usage.script_count,
      workspace_module_start_ms: usage.workspace_module_start_ms, optional_styles: usage.optional_styles,
      required_style_count: usage.required_style_count, largest: summarize(usage.entries),
    });
    return {
      ms_to_notes: notesMs, ms_to_editable: editableMs, editable_mode: mode, workspace_request_ms: workspaceRequestMs,
      notes: view(notes), editable: view(editable),
    };
  } finally { page.removeListener('request', requestListener); }
}
async function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise(resolve => { timer = setTimeout(() => resolve({ timedOut: true }), ms); });
  try {
    return await Promise.race([
      promise.then(value => ({ value }), error => ({ error: error.message.split('\n')[0] })),
      timeout,
    ]);
  } finally { clearTimeout(timer); }
}
const browserTypes = { chromium, webkit };
const report = {
  measured_at: new Date().toISOString(), origin, synthetic_account: email, synthetic_records: seeded.length,
  environment: { node: process.version, platform: process.platform + ' ' + process.arch }, engines: {},
};
for (const name of engines) {
  const browserType = browserTypes[name];
  if (!browserType) throw new Error('Unsupported measurement browser: ' + name);
  const browser = await browserType.launch({ headless: true });
  try {
    const result = { browser_version: browser.version(), samples };
    const coldRuns = [], warmRuns = [];
    for (let sample = 0; sample < samples; sample++) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      await context.addCookies([{ name: 'tormie_session', value: client.token, url: client.origin, httpOnly: true, secure: client.origin.startsWith('https:'), sameSite: 'Lax' }]);
      const page = await context.newPage();
      coldRuns.push(await measureLoad(page, () => page.goto(origin, { waitUntil: 'commit' })));
      const ready = await withTimeout(page.evaluate(() => Promise.race([
        navigator.serviceWorker.ready.then(registration => ({ scope: registration.scope })),
        new Promise(resolve => setTimeout(() => resolve({ timeout: true }), 20000)),
      ])), 22000);
      result.service_worker = ready.value || { timedOut: true };
      if (result.service_worker.timeout) result.service_worker = { timeout: true };
      await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 5000 }).catch(() => {});
      result.warm_controlled = await page.evaluate(() => !!navigator.serviceWorker.controller);
      warmRuns.push(await measureLoad(page, () => page.reload({ waitUntil: 'commit' })));
      await context.close();
    }
    const middle = runs => runs.toSorted((a, b) => a.ms_to_editable - b.ms_to_editable)[Math.floor((runs.length - 1) / 2)];
    result.cold = middle(coldRuns);
    result.warm = middle(warmRuns);
    result.cold_samples = coldRuns.map(run => ({ ms_to_notes: run.ms_to_notes, ms_to_editable: run.ms_to_editable, notes_transfer_bytes: run.notes.transfer_bytes, editable_transfer_bytes: run.editable.transfer_bytes, workspace_module_start_ms: run.notes.workspace_module_start_ms }));
    result.warm_samples = warmRuns.map(run => ({ ms_to_notes: run.ms_to_notes, ms_to_editable: run.ms_to_editable, notes_transfer_bytes: run.notes.transfer_bytes, editable_transfer_bytes: run.editable.transfer_bytes, workspace_module_start_ms: run.notes.workspace_module_start_ms }));
    result.medians = {
      cold_notes_ms: median(coldRuns.map(run => run.ms_to_notes)),
      cold_editable_ms: median(coldRuns.map(run => run.ms_to_editable)),
      cold_notes_transfer_bytes: median(coldRuns.map(run => run.notes.transfer_bytes)),
      cold_editable_transfer_bytes: median(coldRuns.map(run => run.editable.transfer_bytes)),
      warm_notes_ms: median(warmRuns.map(run => run.ms_to_notes)),
      warm_editable_ms: median(warmRuns.map(run => run.ms_to_editable)),
      warm_notes_transfer_bytes: median(warmRuns.map(run => run.notes.transfer_bytes)),
    };

    const probeContext = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
    await probeContext.addCookies([{ name: 'tormie_session', value: client.token, url: client.origin, httpOnly: true, secure: client.origin.startsWith('https:'), sameSite: 'Lax' }]);

    // Optional stylesheet held: the workspace module must still be requested and Notes editable.
    const heldPage = await probeContext.newPage();
    let releaseHeld;
    const heldGate = new Promise(resolve => { releaseHeld = resolve; });
    await heldPage.route('**/design/workspace-sharing.css', async route => { await heldGate; await route.continue().catch(() => {}); }, { times: 1 });
    const heldStarted = performance.now();
    let heldWorkspaceRequest = null;
    heldPage.on('request', request => { if (heldWorkspaceRequest === null && new URL(request.url()).pathname === '/workspace.mjs') heldWorkspaceRequest = Math.round((performance.now() - heldStarted) * 10) / 10; });
    await heldPage.goto(origin, { waitUntil: 'commit' });
    const heldProbe = await withTimeout((async () => {
      await reachEditable(heldPage);
      return { editable_ms: Math.round((performance.now() - heldStarted) * 10) / 10 };
    })(), 16000);
    releaseHeld();
    const heldBlocked = !!(heldProbe.timedOut || heldProbe.error);
    result.optional_stylesheet_held = {
      workspace_module_requested: heldWorkspaceRequest !== null,
      workspace_request_ms: heldWorkspaceRequest,
      editable: !heldBlocked,
      editable_ms: heldBlocked ? null : heldProbe.value.editable_ms,
      timed_out: heldBlocked,
      ...(heldProbe.error ? { error: heldProbe.error } : {}),
    };
    await heldPage.close();

    // A failed optional stylesheet must not block startup or show the startup failure.
    const optionalFailPage = await probeContext.newPage();
    await optionalFailPage.route('**/design/workspace-sharing.css', route => route.abort());
    const optionalFailStarted = performance.now();
    await optionalFailPage.goto(origin, { waitUntil: 'commit' });
    const optionalResult = await withTimeout((async () => {
      const mode = await reachEditable(optionalFailPage);
      return {
        editable_mode: mode,
        editable_ms: Math.round((performance.now() - optionalFailStarted) * 10) / 10,
        status_message: await optionalFailPage.evaluate(() => document.querySelector('#startup-screen [data-startup-status]')?.textContent || ''),
        styles: await optionalFailPage.evaluate(() => [...document.querySelectorAll('link[href="/design/workspace-sharing.css"]')].map(link => ({ media: link.media, loaded: !!link.sheet, connected: link.isConnected }))),
      };
    })(), 16000);
    result.optional_stylesheet_failed = (!optionalResult.timedOut && !optionalResult.error)
      ? optionalResult.value
      : { timed_out: true, ...(optionalResult.error ? { error: optionalResult.error } : {}) };
    await optionalFailPage.close();

    // A failed required stylesheet keeps the branded failure and recovers through Retry.
    const requiredFailPage = await probeContext.newPage();
    await requiredFailPage.route('**/design/workspace.css', route => route.abort(), { times: 1 });
    const failStarted = performance.now();
    await requiredFailPage.goto(origin, { waitUntil: 'commit' });
    let required = { timed_out: true };
    try {
      await requiredFailPage.getByText('Tormie could not load. Try opening it again.', { exact: true }).first().waitFor({ timeout: 8000 });
      const failureMs = Math.round((performance.now() - failStarted) * 10) / 10;
      const retry = requiredFailPage.getByRole('link', { name: 'Retry', exact: true }).first();
      await retry.waitFor({ timeout: 4000 });
      const retryStarted = performance.now();
      await retry.click();
      await reachEditable(requiredFailPage);
      required = {
        failure_detected_ms: failureMs,
        recovery_ms: Math.round((performance.now() - retryStarted) * 10) / 10,
        failure_message_visible: true,
      };
    } catch (error) {
      required = { timed_out: true, error: error.message.split('\n')[0] };
    }
    result.required_stylesheet_retry = required;
    await requiredFailPage.close();
    await probeContext.close();
    report.engines[name] = result;
  } finally { await browser.close(); }
}
await mkdir('.local/acceptance', { recursive: true });
const output = '.local/acceptance/web-startup-' + label + '.json';
await writeFile(output, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report, null, 2));
console.error('Wrote ' + output);
