import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { chromium, webkit } from 'playwright';
import { fixture as macFixture } from '../../apps/macos-prototype/tests/helpers/mac-surface.mjs';
import mirror from './helpers/desktop-mirror.cjs';

const require = createRequire(import.meta.url);
const { workspace } = require('./helpers/workspace.cjs');
const {
  scenario, captureVisualBaseline, serviceWrites,
  assertReadVisible, assertSearchVisible, assertSearchRestored, assertEdited,
} = mirror;

async function webHost(t, engine, engineName) {
  const f = await workspace(t, { engine, count: 2, viewport: { width: 1440, height: 1000 } });
  const { page, records, calls, versions } = f;
  const note = records[0];
  Object.assign(note, { text: scenario.note.text, version: 1, captured_at: scenario.note.capturedAt, created_at: scenario.note.capturedAt, tags: [], assets: [] });
  Object.assign(records[1], { text: scenario.other.text, version: 1, captured_at: scenario.other.capturedAt, created_at: scenario.other.capturedAt, tags: [], assets: [] });
  versions.clear();
  await page.reload();
  await page.locator('[data-record]').first().waitFor();
  const writes = () => serviceWrites(calls);
  const card = () => page.locator('[data-record="' + note.id + '"]');
  return {
    page, engineName, host: 'web',
    async read() {
      await card().waitFor();
      const body = card().locator('.record-body');
      const text = (await body.innerText()).trim();
      const tabindex = await card().getAttribute('tabindex');
      await card().focus();
      const focused = await card().evaluate(element => element === document.activeElement);
      const snapshot = { cardCount: await card().count(), text, tabindex, focused, serviceWrites: writes().length };
      await captureVisualBaseline(page, { engine: engineName, host: 'web', state: 'read' });
      return snapshot;
    },
    async search() {
      const input = page.locator('#queryInput');
      await input.fill(scenario.note.query);
      await page.waitForFunction(text => {
        const cards = [...document.querySelectorAll('[data-record]')];
        return cards.length === 1 && cards[0].querySelector('.record-body')?.textContent.includes(text);
      }, scenario.note.text);
      const visibleTexts = (await page.locator('[data-record] .record-body').allInnerTexts()).map(text => text.trim());
      const focused = await input.evaluate(element => element === document.activeElement);
      const snapshot = { visibleTexts, focused, serviceWrites: writes().length };
      await captureVisualBaseline(page, { engine: engineName, host: 'web', state: 'search' });
      return snapshot;
    },
    async clearSearch() {
      await page.locator('#queryInput').fill('');
      await page.waitForFunction(() => document.querySelectorAll('[data-record]').length === 2);
      return {
        visibleTexts: (await page.locator('[data-record] .record-body').allInnerTexts()).map(text => text.trim()),
        serviceWrites: writes().length,
      };
    },
    async edit() {
      await card().locator('.record-body').dblclick();
      const editor = card().getByRole('textbox', { name: /^Edit note/ });
      await editor.waitFor();
      const editorFocused = await editor.evaluate(element => element === document.activeElement);
      await editor.fill(scenario.note.edited);
      await editor.press('Meta+Enter');
      await page.waitForFunction(({ id, text }) => {
        const body = document.querySelector('[data-record="' + id + '"] .record-body');
        return body?.textContent.includes(text) && !document.querySelector('[data-record="' + id + '"] [data-inline-editor]');
      }, { id: note.id, text: scenario.note.edited });
      const saved = writes();
      const snapshot = {
        editorFocused,
        serviceWrites: saved.length,
        write: { text: saved[0]?.body?.text, expectedVersion: saved[0]?.body?.expected_version },
        text: (await card().locator('.record-body').innerText()).trim(),
        version: note.version,
        originalVersion: versions.get(note.id)?.[0]?.version,
        originalText: versions.get(note.id)?.[0]?.text,
      };
      await captureVisualBaseline(page, { engine: engineName, host: 'web', state: 'edit' });
      return snapshot;
    },
  };
}

async function macHost(t, engine, engineName) {
  const f = await macFixture(t, engine, {
    signedIn: true, native: true, desktop: true, openCapture: false,
    searchPage: ({ route, params, state }) => {
      const query = (params.get('q') || '').toLowerCase();
      const records = query ? state.records.filter(record => record.text.toLowerCase().includes(query)) : state.records;
      return route.fulfill({ json: { records, next_cursor: null, tag_scope: params.get('tag') || null } });
    },
  });
  const { page, state, mutations, writes: patchWrites, errors } = f;
  state.records = [
    { id: scenario.note.id, version: 1, text: scenario.note.text, createdAt: scenario.note.capturedAt, synthetic: true, versions: [] },
    { id: scenario.other.id, version: 1, text: scenario.other.text, createdAt: scenario.other.capturedAt, synthetic: true, versions: [] },
  ];
  state.recordsRevision = 'mirror-initial';
  await page.evaluate(value => window.emitSyntheticState(value), state);
  await page.locator('[data-record="' + scenario.note.id + '"]').waitFor();
  const edits = [];
  await page.route('**/api/records/*/queue-edit', async route => {
    const request = route.request();
    const id = decodeURIComponent(new URL(request.url()).pathname.split('/')[3]);
    const edit = request.postDataJSON();
    const record = state.records.find(item => item.id === id);
    if (!record || record.version !== edit.expectedVersion) return route.fulfill({ status: 409, json: { error: 'Synthetic edit conflict.' } });
    record.versions ||= [];
    if (!record.versions.some(item => item.version === record.version)) record.versions.push({ version: record.version, text: record.text });
    record.text = edit.text;
    record.version++;
    state.recordsRevision = 'mirror-edit-' + record.version;
    edits.push({ path: new URL(request.url()).pathname, method: request.method(), payload: edit });
    return route.fulfill({ json: { record } });
  });
  const writes = () => serviceWrites([
    ...mutations.map(path => ({ method: 'POST', path })),
    ...patchWrites.map(write => ({ method: 'PATCH', path: write.path })),
    ...edits,
  ]);
  const card = () => page.locator('[data-record="' + scenario.note.id + '"]');
  return {
    page, engineName, host: 'mac', errors,
    async read() {
      await card().waitFor();
      const text = (await card().locator('.record-body').innerText()).trim();
      const tabindex = await card().getAttribute('tabindex');
      await card().focus();
      const focused = await card().evaluate(element => element === document.activeElement);
      const snapshot = { cardCount: await card().count(), text, tabindex, focused, serviceWrites: writes().length };
      await captureVisualBaseline(page, { engine: engineName, host: 'mac', state: 'read' });
      return snapshot;
    },
    async search() {
      const input = page.locator('.feed-heading').getByRole('searchbox', { name: 'Search Notes', exact: true });
      await input.fill(scenario.note.query);
      await page.waitForTimeout(400);
      await input.press('Enter');
      await page.waitForFunction(text => {
        const cards = [...document.querySelectorAll('[data-record]')];
        return cards.length === 1 && cards[0].querySelector('.record-body')?.textContent.includes(text);
      }, scenario.note.text);
      const visibleTexts = (await page.locator('[data-record] .record-body').allInnerTexts()).map(text => text.trim());
      const focused = await input.evaluate(element => element === document.activeElement);
      const snapshot = { visibleTexts, focused, serviceWrites: writes().length };
      await captureVisualBaseline(page, { engine: engineName, host: 'mac', state: 'search' });
      return snapshot;
    },
    async clearSearch() {
      const input = page.locator('.feed-heading').getByRole('searchbox', { name: 'Search Notes', exact: true });
      await input.fill('');
      await input.press('Escape');
      await page.waitForFunction(() => document.querySelectorAll('[data-record]').length === 2);
      return {
        visibleTexts: (await page.locator('[data-record] .record-body').allInnerTexts()).map(text => text.trim()),
        serviceWrites: writes().length,
      };
    },
    async edit() {
      await card().locator('.record-body').dblclick();
      const editor = card().getByRole('textbox', { name: /^Edit note/ });
      await editor.waitFor();
      const editorFocused = await editor.evaluate(element => element === document.activeElement);
      await editor.fill(scenario.note.edited);
      await editor.press('Meta+Enter');
      await page.waitForFunction(() => !document.querySelector('[data-inline-editor]'));
      await page.waitForFunction(({ id, text }) => document.querySelector('[data-record="' + id + '"] .record-body')?.textContent.includes(text), { id: scenario.note.id, text: scenario.note.edited });
      const record = state.records.find(item => item.id === scenario.note.id);
      const snapshot = {
        editorFocused,
        serviceWrites: writes().length,
        write: { text: edits[0]?.payload?.text, expectedVersion: edits[0]?.payload?.expectedVersion },
        text: (await card().locator('.record-body').innerText()).trim(),
        version: record.version,
        originalVersion: record.versions.find(item => item.version === 1)?.version,
        originalText: record.versions.find(item => item.version === 1)?.text,
      };
      await captureVisualBaseline(page, { engine: engineName, host: 'mac', state: 'edit' });
      return snapshot;
    },
  };
}

test('DESK-05 shared desktop mirror reads, searches and edits one note without extra writes across Chromium, WebKit and the Mac renderer', { timeout: 300000 }, async t => {
  for (const [engineName, engine] of [['chromium', chromium], ['webkit', webkit]]) {
    for (const [hostName, open] of [['web', webHost], ['mac', macHost]]) {
      await t.test(engineName + ' ' + hostName + ': read, search and edit one synthetic note with shared assertions', async t => {
        const host = await open(t, engine, engineName);
        assertReadVisible(await host.read());
        assertSearchVisible(await host.search());
        assertSearchRestored(await host.clearSearch());
        assertEdited(await host.edit());
        if (host.errors) assert.deepEqual(host.errors, []);
      });
    }
  }
});
