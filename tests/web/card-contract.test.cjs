'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
const { chromium } = require('playwright');
const rootPath = join(__dirname, '../..');

async function fixture(t) {
  const server = createServer(async (req, res) => {
    if (req.url === '/') return res.writeHead(200, { 'Content-Type': 'text/html' }).end('<!doctype html><html lang="en"><body><main id="stage"></main></body></html>');
    try {
      const bytes = await readFile(join(rootPath, 'apps/web', req.url.slice(1)));
      res.writeHead(200, { 'Content-Type': req.url.endsWith('.css') ? 'text/css' : 'text/javascript' }).end(bytes);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  t.after(async () => { await browser.close(); await new Promise(resolve => server.close(resolve)); });
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  return { page };
}

test('shared card contract owns keyboard, status and queued update conventions', async t => {
  const { page } = await fixture(t);
  const result = await page.evaluate(async () => {
    const contract = await import('/card-contract.mjs');
    const root = contract.createCardRoot('demo-card');
    document.querySelector('#stage').append(root);
    let editing = true, busy = false, escaped = 0, saved = 0;
    const save = document.createElement('button');
    save.type = 'button';
    root.append(save);
    save.addEventListener('click', () => saved++);
    contract.bindCardKeys(root, {
      busy: () => busy,
      canEscape: () => editing,
      escape: () => { escaped++; editing = false; },
      canSave: () => editing,
      save: () => save.click(),
    });
    const key = (name, init = {}) => {
      const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...init });
      root.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const composing = new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true, cancelable: true });
    Object.defineProperty(composing, 'isComposing', { value: true });
    root.dispatchEvent(composing);
    const afterComposing = saved;
    key('Enter', { metaKey: true });
    const afterChord = saved;
    key('Escape');
    key('Escape');
    const afterEscape = escaped;
    editing = true;
    busy = true;
    key('Enter', { ctrlKey: true });
    key('Escape');
    const whileBusy = { saved, escaped };
    busy = false;

    root.insertAdjacentHTML('beforeend', contract.cardStatusMarkup('demo-status', 'Changed elsewhere', true));
    const marked = root.querySelector('[data-card-status]');
    const markupOk = marked?.dataset.error === 'true' && marked.textContent === 'Changed elsewhere';
    contract.setCardStatus(root, '[data-card-status]', 'Saved', false);
    const cleared = !root.querySelector('[data-card-status]').hasAttribute('data-error') && root.querySelector('[data-card-status]').textContent === 'Saved';

    let current = { id: '10000000-0000-4000-8000-000000000001', version: 1, state: 'pending' };
    let applied = 0, locked = true, updating = false;
    const updater = contract.createCardUpdater({
      current: () => current,
      busy: () => updating,
      locked: () => locked,
      versionOf: next => next.version,
      monotonic: true,
      apply: next => { current = next; applied++; },
    });
    updater.update({ id: current.id, version: 2, state: 'saved' });
    const queuedWhileLocked = updater.queued()?.version;
    locked = false;
    const pending = updater.takeQueued();
    updater.update(pending);
    const appliedAfterRelease = applied;
    updater.update({ id: current.id, version: 3, state: 'saved' });
    updater.update({ id: current.id, version: 2, state: 'pending' });
    return {
      rootTag: root.tagName,
      rootTabIndex: root.tabIndex,
      afterComposing,
      afterChord,
      afterEscape,
      whileBusy,
      markupOk,
      cleared,
      queuedWhileLocked,
      appliedAfterRelease,
      applied,
      finalVersion: current.version,
      finalState: current.state,
    };
  });
  assert.equal(result.rootTag, 'SECTION');
  assert.equal(result.rootTabIndex, -1);
  assert.equal(result.afterComposing, 0);
  assert.equal(result.afterChord, 1);
  assert.equal(result.afterEscape, 1);
  assert.deepEqual(result.whileBusy, { saved: 1, escaped: 1 });
  assert.equal(result.markupOk, true);
  assert.equal(result.cleared, true);
  assert.equal(result.queuedWhileLocked, 2);
  assert.equal(result.appliedAfterRelease, 1);
  assert.equal(result.applied, 2);
  assert.equal(result.finalVersion, 3);
  assert.equal(result.finalState, 'saved');
});

test('chat card registry mounts, updates and reuses cards through one path', async t => {
  const { page } = await fixture(t);
  const result = await page.evaluate(async () => {
    const registry = await import('/chat-card-mount.mjs');
    const stage = document.querySelector('#stage');
    const fields = Object.keys(registry.CHAT_CARD_KINDS);
    const memoryId = '10000000-0000-4000-8000-000000000010';
    const baseCard = { id: memoryId, state: 'saved', profile: { value: 'I like mint tea.', section: 'ongoing' }, previous: null, target: { id: '10000000-0000-4000-8000-000000000011', revision: 1 } };
    const patch = [];
    const context = { request: async () => ({}), openSource: () => {}, patch: (field, next) => patch.push([field, next.id]), reminders: null, drafts: null };
    const row = document.createElement('article');
    stage.append(row);
    registry.mountChatCards(row, null, { role: 'assistant', memory_cards: [baseCard] }, ['memory_cards'], context);
    const panel = row.querySelector('.memory-card');
    const mounted = Boolean(panel) && panel.dataset.memoryCardId === memoryId;

    const retained = { row: document.createElement('article') };
    retained.row.append(panel);
    const rebuilt = document.createElement('article');
    stage.append(rebuilt);
    const savedCard = { ...baseCard, profile: { value: 'I like green tea.', section: 'ongoing' }, target: { id: '10000000-0000-4000-8000-000000000011', revision: 2 } };
    registry.mountChatCards(rebuilt, retained, { role: 'assistant', memory_cards: [savedCard] }, ['memory_cards'], context);
    const reused = rebuilt.querySelector('.memory-card') === panel && panel.dataset.memoryCardState === 'saved';

    const skipped = document.createElement('article');
    registry.mountChatCards(skipped, null, { role: 'assistant', memory_cards: [{ ...baseCard, id: 'not-an-id' }] }, ['memory_cards'], context);
    let unknown = '';
    try { registry.mountChatCards(skipped, null, { role: 'assistant' }, ['unknown_cards'], context); } catch (error) { unknown = error.message; }
    return { fields, mounted, reused, skipped: skipped.querySelectorAll('.memory-card').length, unknown };
  });
  assert.deepEqual(result.fields, ['contact_cards', 'collection_cards', 'memory_cards', 'place_cards', 'reminder_cards', 'schedule_cards']);
  assert.equal(result.mounted, true);
  assert.equal(result.reused, true);
  assert.equal(result.skipped, 0);
  assert.match(result.unknown, /Unknown chat card kind/);
});
