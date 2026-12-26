import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium, webkit } from 'playwright';

const preferenceKey = 'tormie.macos.sidebar.v1';
// Changing geometry, committing a cancelled/stale drag, remounting authoring,
// or allowing preview geometry into the grid must fail this real-DOM fixture.
async function fixture(t, engine, { preference, brokenStorage = false } = {}) {
  const browser = await engine.launch({ headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1000, height: 540 } });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(({ preference, brokenStorage, preferenceKey }) => {
    if (!sessionStorage.getItem('sidebarFixtureSeeded')) {
      if (preference !== undefined) localStorage.setItem(preferenceKey, preference);
      sessionStorage.setItem('sidebarFixtureSeeded', 'true');
    }
    if (brokenStorage) { Storage.prototype.getItem = () => { throw Error('Storage unavailable'); }; Storage.prototype.setItem = () => { throw Error('Storage unavailable'); }; }
  }, { preference, brokenStorage, preferenceKey });
  await page.route('http://sidebar.synthetic/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/desktop-application-base.css"><link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/work-ui.css"><link rel="stylesheet" href="/sidebar-layout.css"><style>body{margin:0}.shell{height:100dvh}.workspace{background:white}textarea{width:100%;height:120px}button{border:0}.nav svg{width:18px;height:18px;flex:none}</style>
    <div class="shell sidebar-hidden"><aside class="sidebar"><div class="sidebar-scroll" tabindex="-1"><nav class="nav">${Array.from({ length: 25 }, (_, i) => `<button aria-label="Synthetic navigation ${i}"><svg aria-hidden="true"><circle cx="8" cy="8" r="6"/></svg><span>Synthetic navigation ${i}</span></button>`).join('')}</nav><button class="agent-nav" aria-label="Synthetic Agent"><svg></svg><span class="agent-nav-copy"><span class="name">Synthetic Agent</span><span class="agent-nav-caption">Local workspace</span></span></button></div><footer class="sidebar-bottom"><button class="account-row" aria-label="Synthetic account"><span class="account-avatar">S</span><span class="account-row-copy">Synthetic account</span></button></footer></aside><button class="sidebar-scrim" aria-label="Close navigation"></button><div data-sidebar-resize tabindex="0" role="separator" aria-label="Resize navigation" aria-orientation="vertical"></div><main class="workspace"><textarea aria-label="Synthetic draft"># Exact 中文 👩🏽‍💻\n\nDraft **original**</textarea><button id="outside">Outside</button></main></div><button id="toggle">Toggle navigation</button>
    <script type="module">import {createSidebarLayout} from '/sidebar-layout.mjs';window.identity={key:'synthetic:a',generation:1};window.layout=createSidebarLayout({getIdentity:()=>identity});window.shell=document.querySelector('.shell');layout.attach(shell);document.querySelector('#toggle').onclick=()=>layout.toggle();window.ready=true;</script>` });
    try { return route.fulfill({ contentType: path.endsWith('.mjs') ? 'text/javascript' : 'text/css', body: await readFile(new URL((path.startsWith('/desktop-')?'../../web':'../web') + path, import.meta.url)) }); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      // RED exercises the inherited DOM/CSS rather than a failed module import.
      return route.fulfill({ contentType: path.endsWith('.mjs') ? 'text/javascript' : 'text/css', body: path.endsWith('.mjs') ? 'export const createSidebarLayout=()=>({attach(){},toggle(){},dismiss(){},reset(){},dispose(){}})' : '' });
    }
  });
  await page.goto('http://sidebar.synthetic/'); await page.waitForFunction(() => window.ready);
  t.after(() => assert.deepEqual(errors, []));
  return page;
}
const state = page => page.locator('.shell').getAttribute('data-sidebar-state');
const stored = page => page.evaluate(key => JSON.parse(localStorage.getItem(key)), preferenceKey);
const mainBounds = page => page.locator('main').boundingBox();
async function drag(page, x) {
  const box = await page.locator('[data-sidebar-resize]').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + 70); await page.mouse.down(); await page.mouse.move(x, box.y + 70, { steps: 5 });
}

for (const engine of [chromium, webkit]) {
  test(`${engine.name()}: captured drag keeps exact draft focus/selection, persists only completed geometry`, async t => {
    const page = await fixture(t, engine);
    assert.equal(await state(page), 'expanded');
    const editor = page.getByRole('textbox');
    const original = await editor.inputValue();
    await editor.focus(); await editor.evaluate(node => node.setSelectionRange(3, 10));
    await drag(page, 310); await page.mouse.up();
    assert.equal((await mainBounds(page)).x, 310);
    assert.deepEqual(await stored(page), { width: 310, collapsed: false });
    assert.deepEqual(await editor.evaluate(node => [node.value, node.selectionStart, node.selectionEnd, document.activeElement === node]), [original, 3, 10, true]);
    await drag(page, 120); await page.mouse.up();
    assert.equal(await state(page), 'rail'); assert.equal((await mainBounds(page)).x, 60);
    assert.deepEqual(await stored(page), { width: 310, collapsed: true });
    await page.locator('[data-sidebar-resize]').focus(); await page.keyboard.press('End');
    assert.equal((await mainBounds(page)).x, 360);
    await page.keyboard.press('ArrowLeft'); await page.keyboard.press('Shift+ArrowLeft');
    assert.equal(await page.locator('[data-sidebar-resize]').getAttribute('aria-valuenow'), '349');
    await page.keyboard.press('Home'); assert.equal(await state(page), 'rail');
    await page.keyboard.press('ArrowRight'); assert.equal((await mainBounds(page)).x, 349);
  });
  test(`${engine.name()}: pointer cancellation, Escape and owner replacement cannot commit transient width`, async t => {
    const page = await fixture(t, engine, { preference: JSON.stringify({ width: 280, collapsed: false }) });
    await page.evaluate(() => { window.settlements=[]; addEventListener('tormie-sidebar-resize-end',event=>settlements.push(event.detail)); document.body.style.userSelect = 'text'; document.body.style.cursor = 'crosshair'; });
    await drag(page, 340);
    await page.locator('[data-sidebar-resize]').dispatchEvent('pointercancel', { pointerId: 1 }); await page.mouse.up();
    assert.equal((await mainBounds(page)).x, 280);
    await drag(page, 330); await page.keyboard.press('Escape'); await page.mouse.up();
    assert.equal((await mainBounds(page)).x, 280);
    await drag(page, 320); await page.evaluate(() => { identity = { key: 'synthetic:b', generation: 2 }; }); await page.mouse.up();
    assert.deepEqual(await stored(page), { width: 280, collapsed: false });
    await drag(page, 330); await page.evaluate(() => { identity.generation++; layout.reset(); }); await page.mouse.up();
    assert.equal((await mainBounds(page)).x, 280);
    assert.deepEqual(await page.evaluate(() => [document.body.style.userSelect, document.body.style.cursor]), ['text', 'crosshair']);
    assert.equal(await page.locator('.shell').getAttribute('data-sidebar-dragging'), null);
    assert.deepEqual(await page.evaluate(() => settlements), [null, null, null, null]);
  });
  test(`${engine.name()}: hover keeps the rail compact and keyboard preview respects focus/modal Escape`, async t => {
    const page = await fixture(t, engine, { preference: JSON.stringify({ width: 300, collapsed: true }) });
    const before = await mainBounds(page);
    const first = page.getByRole('button', { name: 'Synthetic navigation 0', exact: true });
    await first.hover();
    await page.waitForTimeout(300);
    assert.equal(await state(page), 'rail');
    assert.equal(Math.round((await page.locator('.sidebar').boundingBox()).width), 60);
    await page.mouse.move(600, 100);
    await first.focus();
    assert.equal(await state(page), 'peek');
    assert.deepEqual(await mainBounds(page), before);
    assert.equal(Math.round((await page.locator('.sidebar').boundingBox()).width), 300);
    await page.mouse.move(20, 70); await page.mouse.move(600, 100); await page.waitForTimeout(270); assert.equal(await state(page), 'peek');
    await page.evaluate(() => { const dialog = document.createElement('dialog'); dialog.innerHTML='<button>Dialog</button>'; document.body.append(dialog); dialog.showModal(); });
    await page.keyboard.press('Escape'); assert.equal(await state(page), 'peek');
    await page.keyboard.press('Escape'); assert.equal(await state(page), 'rail');
    await page.getByRole('button', { name: 'Synthetic navigation 1', exact: true }).focus();
    await page.evaluate(() => { const mention=document.createElement('div'); mention.className='mention-picker'; mention.setAttribute('role','listbox'); document.body.append(mention); });
    await page.keyboard.press('Escape'); assert.equal(await state(page), 'peek');
    await page.evaluate(() => document.querySelector('.mention-picker').remove());
    await page.keyboard.press('Escape'); assert.equal(await state(page), 'rail');
    await page.getByRole('button', { name: 'Synthetic navigation 0', exact: true }).focus();
    await page.getByRole('button', { name: 'Outside', exact: true }).focus(); await page.waitForTimeout(270); assert.equal(await state(page), 'rail');
  });
  test(`${engine.name()}: narrow drawer, Quick note, scroll/footer and resize modes retain the mounted draft`, async t => {
    const page = await fixture(t, engine); await page.setViewportSize({ width: 800, height: 380 });
    assert.equal(await page.locator('.shell').getAttribute('data-sidebar-mode'), 'desktop');
    const footer = await page.getByRole('button', { name: 'Synthetic account' }).boundingBox();
    const side = await page.locator('.sidebar').boundingBox(); assert.ok(footer.y + footer.height <= side.y + side.height);
    assert.ok(await page.locator('.sidebar-scroll').evaluate(node => node.scrollHeight > node.clientHeight));
    await page.evaluate(() => { window.editor = document.querySelector('textarea'); editor.setSelectionRange(2, 8); });
    await page.setViewportSize({ width: 680, height: 380 }); await page.waitForFunction(() => shell.dataset.sidebarMode === 'drawer');
    assert.equal(await state(page), 'closed'); assert.equal((await mainBounds(page)).x, 0);
    await page.locator('#toggle').click(); assert.equal(await state(page), 'open');
    assert.equal(await page.locator('.sidebar-scrim').isVisible(), true);
    await page.locator('.sidebar-scrim').click({ position: { x: 600, y: 100 } }); assert.equal(await state(page), 'closed');
    await page.locator('#toggle').click(); await page.keyboard.press('Escape'); assert.equal(await state(page), 'closed');
    await page.evaluate(() => { shell.classList.add('quick-note'); layout.attach(shell); });
    assert.equal(await page.locator('.shell').getAttribute('data-sidebar-mode'), 'hidden');
    await page.locator('#toggle').click(); assert.equal(await page.locator('.sidebar').isVisible(), false);
    await page.evaluate(() => { shell.classList.remove('quick-note'); layout.attach(shell); });
    await page.setViewportSize({ width: 900, height: 540 }); await page.waitForFunction(() => shell.dataset.sidebarMode === 'desktop'); assert.equal(await state(page), 'expanded');
    assert.deepEqual(await page.evaluate(() => [editor === document.querySelector('textarea'), editor.selectionStart, editor.selectionEnd]), [true, 2, 8]);
    await page.emulateMedia({ reducedMotion: 'reduce' }); assert.equal(await page.locator('.sidebar').evaluate(node => getComputedStyle(node).transitionDuration), '0s');
  });
  test(`${engine.name()}: same-owner shell replacement retains drawer/peek for navigation restoration`, async t => {
    const page = await fixture(t, engine, { preference: JSON.stringify({ width: 300, collapsed: true }) });
    await page.evaluate(() => {
      window.replaceShell = () => {
        const previous = shell, scroll = previous.querySelector('.sidebar-scroll');
        const scrollTop = scroll.scrollTop, focusedName = document.activeElement?.getAttribute('aria-label');
        const retainedEditor = previous.querySelector('textarea'), next = previous.cloneNode(true);
        next.querySelector('textarea').replaceWith(retainedEditor);
        previous.replaceWith(next); shell = next; layout.attach(shell);
        // Match root restoration order: controller must expose the drawer before
        // the retained navigation reading position and focused button can return.
        const nextScroll = shell.querySelector('.sidebar-scroll'); nextScroll.scrollTop = scrollTop;
        if (focusedName) [...nextScroll.querySelectorAll('button')].find(node => node.getAttribute('aria-label') === focusedName)?.focus({ preventScroll: true });
        return { scrollTop: nextScroll.scrollTop, focusedName: document.activeElement?.getAttribute('aria-label'), editorRetained: retainedEditor === shell.querySelector('textarea') };
      };
    });
    await page.setViewportSize({ width: 680, height: 380 }); await page.waitForFunction(() => shell.dataset.sidebarMode === 'drawer');
    await page.locator('#toggle').click();
    await page.getByRole('button', { name: 'Synthetic navigation 22', exact: true }).focus();
    const scrollTop = await page.locator('.sidebar-scroll').evaluate(node => node.scrollTop); assert.ok(scrollTop > 500);
    const restored = await page.evaluate(() => replaceShell());
    assert.equal(await state(page), 'open');
    assert.equal(await page.locator('.sidebar').evaluate(node => node.inert), false);
    assert.deepEqual(restored, { scrollTop, focusedName: 'Synthetic navigation 22', editorRetained: true });
    await page.evaluate(() => { layout.dismiss(); replaceShell(); }); assert.equal(await state(page), 'closed');
    await page.locator('#toggle').click();
    await page.evaluate(() => { layout.reset(); identity = { key: 'synthetic:b', generation: 2 }; replaceShell(); });
    assert.equal(await state(page), 'closed');
    // Even a caller that replaces an owner directly must not carry open chrome.
    await page.locator('#toggle').click();
    await page.evaluate(() => { identity = { key: 'synthetic:c', generation: 3 }; replaceShell(); });
    assert.equal(await state(page), 'closed');
    await page.setViewportSize({ width: 1000, height: 540 }); await page.waitForFunction(() => shell.dataset.sidebarMode === 'desktop');
    await page.getByRole('button', { name: 'Outside', exact: true }).focus();
    await page.mouse.move(25, 70); await page.evaluate(() => layout.revealRail()); assert.equal(await state(page), 'peek');
    const bounds = await mainBounds(page);
    await page.evaluate(() => replaceShell());
    assert.equal(await state(page), 'peek'); assert.deepEqual(await mainBounds(page), bounds);
    await page.evaluate(() => { layout.reset(); identity.generation++; replaceShell(); }); assert.equal(await state(page), 'rail');
  });
  test(`${engine.name()}: preview leave deadline survives shell replacement while actual hover/focus stays open`, async t => {
    const page = await fixture(t, engine, { preference: JSON.stringify({ width: 300, collapsed: true }) });
    await page.evaluate(() => {
      window.refreshSidebar = (restoreFocus = false) => {
        const previous = shell, focusedName = document.activeElement?.getAttribute('aria-label');
        const next = previous.cloneNode(true); next.querySelector('textarea').replaceWith(previous.querySelector('textarea'));
        previous.replaceWith(next); shell = next; layout.attach(shell);
        if (restoreFocus) [...shell.querySelectorAll('button')].find(node => node.getAttribute('aria-label') === focusedName)?.focus({ preventScroll: true });
      };
    });
    await page.getByRole('button', { name: 'Outside', exact: true }).focus();
    await page.mouse.move(25, 70); await page.evaluate(() => layout.revealRail()); assert.equal(await state(page), 'peek');
    await page.mouse.move(600, 100); await page.waitForTimeout(50);
    await page.evaluate(() => refreshSidebar()); assert.equal(await state(page), 'peek');
    await page.waitForTimeout(90); await page.evaluate(() => refreshSidebar());
    await page.waitForTimeout(120); assert.equal(await state(page), 'rail');
    // Replacing a node beneath the actual pointer must keep its preview open.
    await page.mouse.move(25, 70); await page.evaluate(() => layout.revealRail());
    await page.evaluate(() => refreshSidebar()); await page.waitForTimeout(300);
    assert.equal(await state(page), 'peek');
    assert.equal(await page.locator('.sidebar').evaluate(node => node.matches(':hover')), true);
    // Keyboard focus inside likewise survives replacement and pointer departure.
    await page.getByRole('button', { name: 'Synthetic navigation 0', exact: true }).focus();
    await page.mouse.move(600, 100); await page.waitForTimeout(50);
    await page.evaluate(() => refreshSidebar(true)); await page.waitForTimeout(300);
    assert.equal(await state(page), 'peek');
    assert.equal(await page.getByRole('button', { name: 'Synthetic navigation 0', exact: true }).evaluate(node => node === document.activeElement), true);
    await page.getByRole('button', { name: 'Outside', exact: true }).focus();
    await page.waitForTimeout(50); await page.evaluate(() => refreshSidebar());
    await page.waitForTimeout(300); assert.equal(await state(page), 'rail');
  });
  test(`${engine.name()}: corrupt, out-of-range and unavailable preferences fail safely`, async t => {
    const page = await fixture(t, engine, { preference: '{broken' });
    assert.equal((await mainBounds(page)).x, 252);
    for (const bad of [{ width: 999, collapsed: false }, { width: 252, collapsed: 'yes' }, { width: 200, collapsed: false, owner: 'forbidden' }, null]) {
      await page.evaluate(({ key, bad }) => localStorage.setItem(key, JSON.stringify(bad)), { key: preferenceKey, bad }); await page.reload(); await page.waitForFunction(() => window.ready);
      assert.equal((await mainBounds(page)).x, 252);
    }
    await page.evaluate(() => { Storage.prototype.setItem = () => { throw Error('Storage unavailable'); }; });
    await page.locator('[data-sidebar-resize]').focus(); await page.keyboard.press('End'); assert.equal((await mainBounds(page)).x, 360);
    const unavailable = await fixture(t, engine, { brokenStorage: true }); assert.equal((await mainBounds(unavailable)).x, 252);
    await unavailable.evaluate(() => layout.dispose());
    await unavailable.setViewportSize({ width: 640, height: 380 });
  });
  test(`${engine.name()}: drawer keeps keyboard focus out of obscured writing and restores prior inert state`, async t => {
    const page = await fixture(t, engine);
    await page.evaluate(() => {
      const held = document.createElement('section'); held.id = 'already-inert'; held.inert = true; shell.append(held);
    });
    await page.setViewportSize({ width: 380, height: 280 });
    const opener = page.locator('#toggle'), first = page.getByRole('button', { name: 'Synthetic navigation 0', exact: true });
    const last = page.getByRole('button', { name: 'Synthetic account', exact: true }), scrim = page.getByRole('button', { name: 'Close navigation', exact: true });
    const openDrawer = async () => { await opener.focus(); await opener.press('Enter'); };
    await openDrawer();
    assert.equal(await page.locator('main').evaluate(node => node.inert), true, 'the covered writer cannot receive keyboard input');
    await last.focus(); await page.keyboard.press('Tab'); assert.equal(await scrim.evaluate(node => node === document.activeElement), true);
    await page.keyboard.press('Tab'); assert.equal(await first.evaluate(node => node === document.activeElement), true);
    await page.keyboard.press('Shift+Tab'); assert.equal(await scrim.evaluate(node => node === document.activeElement), true);
    await page.getByRole('textbox').evaluate(node => node.focus());
    assert.equal(await scrim.evaluate(node => node === document.activeElement), true, 'programmatic focus cannot reach covered writing');
    await page.keyboard.press('Escape');
    assert.equal(await opener.evaluate(node => node === document.activeElement), true);
    assert.equal(await page.locator('main').evaluate(node => node.inert), false);
    assert.equal(await page.locator('#already-inert').evaluate(node => node.inert), true);
    await openDrawer(); await scrim.click({ position: { x: 360, y: 100 } });
    assert.equal(await opener.evaluate(node => node === document.activeElement), true, 'clicking the scrim returns to the opener');
    await openDrawer(); await last.focus(); await page.setViewportSize({ width: 1000, height: 540 });
    await page.waitForFunction(() => shell.dataset.sidebarMode === 'desktop');
    assert.equal(await page.locator('main').evaluate(node => node.inert), false);
    assert.equal(await last.evaluate(node => node === document.activeElement), true, 'visible desktop navigation retains focus');
    await page.setViewportSize({ width: 380, height: 280 });
    await page.waitForFunction(() => shell.dataset.sidebarMode === 'drawer');
    assert.equal(await opener.evaluate(node => node === document.activeElement), true, 'hiding navigation returns focus to its opener');
    await openDrawer();
    await page.evaluate(() => {
      const next = shell.cloneNode(true); shell.replaceWith(next); shell = next; layout.attach(shell); layout.dismiss();
    });
    assert.equal(await page.locator('main').evaluate(node => node.inert), false, 'cloned controller-owned inert state does not become permanent');
    await openDrawer(); await last.focus();
    await page.evaluate(() => { window.retiredFocus = 0; document.querySelector('#toggle').addEventListener('focus', () => retiredFocus++); identity.generation++; layout.attach(shell); });
    assert.equal(await page.locator('main').evaluate(node => node.inert), false);
    assert.equal(await page.evaluate(() => retiredFocus), 0, 'a retired owner cannot restore focus to its opener');
    await openDrawer(); await page.evaluate(() => layout.dispose());
    assert.equal(await page.locator('main').evaluate(node => node.inert), false);
    assert.equal(await page.locator('#already-inert').evaluate(node => node.inert), true);
  });
}
