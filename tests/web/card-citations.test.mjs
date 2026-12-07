import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium, webkit } from 'playwright';
import { citationHref, citationKey, citationFromHref, normalizeCitation } from '../../apps/web/card-citations.mjs';
import { markdown } from '../../apps/web/workspace-markdown.mjs';
import { collectMessageCitationSources } from '../../apps/web/insight-sources.mjs';

const ref = { record_id: '11111111-1111-4111-8111-111111111111', version: 2, coordinate: 'derived_transcript', source_hash: 'synthetic-hash' };
const href = citationHref(ref);
test('citations bind only trusted exact versions and layers, including their source hash', () => {
  assert.equal(citationFromHref(href, []), null);
  assert.equal(citationFromHref(href, [{ ...ref, version: 3 }]), null);
  assert.equal(citationFromHref(href, [{ ...ref, coordinate: 'original_text' }]), null);
  assert.deepEqual(citationFromHref(href, [ref]), ref);
  assert.equal(citationFromHref(href, [ref, { ...ref, source_hash: 'other' }]), null);
  assert.equal(normalizeCitation({ ...ref, version: 2.5 }), null);
  assert.equal(normalizeCitation({ ...ref, source_hash: '"><script>' }), null);
  assert.equal(citationFromHref(href + '/extra', [ref]), null);
  assert.equal(citationKey(ref), `${ref.record_id}:2:derived_transcript`);
});
test('in-flight note read citations require nonblank inspected text', () => {
  const exact={...ref,version:3}, pending={...ref,version:4};
  const receipts=[{tool:'tormie_notes_read',connection_id:'tormie-cards',status:'complete',result:{items:[
    {ref,metadata:{}},{ref,payload:'metadata'},{ref,text:' \n'},{ref:exact,text:'Synthetic inspected words.'},
  ],next_requests:[pending]}}];
  const sources=collectMessageCitationSources(undefined,receipts);
  assert.equal(citationFromHref(citationHref(ref),sources),null);
  assert.equal(citationFromHref(citationHref(pending),sources),null);
  assert.deepEqual(citationFromHref(citationHref(exact),sources),exact);
});
test('safe Markdown renders many inline citations, preserving code and ordinary links', () => {
  const source = `An observation [1](${href}) and a counterexample [2](${href}).\n\n`;
  const html = markdown(source.repeat(80), { sources: [ref] });
  assert.equal((html.match(/class="card-citation"/g) || []).length, 160);
  assert.ok(html.includes('synthetic-hash'));
  assert.ok(!html.includes('target="_blank"'));
  const unknown = markdown(`[Unavailable](${href}) [External](https://example.com)`, { sources: [] });
  assert.match(unknown, /<span class="card-citation-unavailable">Unavailable<\/span>/);
  assert.ok(!unknown.includes('data-card-citation'));
  assert.match(unknown, /target="_blank" rel="noopener noreferrer"/);
  assert.ok(!markdown('`[1](' + href + ')`', { sources: [ref] }).includes('data-card-citation'));
  assert.ok(!markdown('[Bad](javascript:alert(1))').includes('href="javascript:'));
});

async function fixture(t, engine) {
  const browser = await engine.launch({ headless: true }); t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 720, height: 680 } });
  page.setDefaultTimeout(5000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.route('http://citation.test/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: `<!doctype html><link rel="stylesheet" href="/card-citations.css"><style>body{padding:24px;font:15px/1.8 system-ui}#content{max-width:620px}dialog{width:520px}</style><main id="content"></main><dialog><div id="dialog-content"></div></dialog><script type="module">
      import { createCardCitations, citationKey } from '/card-citations.mjs';
      import { markdown } from '/workspace-markdown.mjs';
      window.owner='synthetic-owner:1'; window.sources=${JSON.stringify([ref])}; window.calls=[]; window.opened=[];window.pending=false;
      const content=document.querySelector('#content'); content.innerHTML=markdown(${JSON.stringify(`Synthetic insight ${Array.from({ length: 90 }, (_, i) => `[${i + 1}](${href})`).join(' · ')}`)}, {sources:window.sources});
      window.controller=createCardCitations({root:document,getOwner:()=>window.owner,
        resolveSource:anchor=>{try{const requested=JSON.parse(anchor.dataset.cardCitation);return window.sources.find(source=>citationKey(source)===citationKey(requested)&&source.source_hash===requested.source_hash);}catch{return null;}},
        loadSource:(source,{signal})=>{window.calls.push({...source}); return new Promise((resolve,reject)=>{const finish=()=>resolve({ref:window.badHash?{...source,source_hash:'wrong'}:source,text:'Synthetic exact transcript v2.\\n\\nA second paragraph with '+String.fromCharCode(60)+'script>literal text'+String.fromCharCode(60)+'/script>.',text_truncated:true}); if(window.pending)window.finishRead=finish;else finish();signal.addEventListener('abort',()=>{window.aborted=true;reject(new DOMException('Aborted','AbortError'));});});},
        onOpenSource:source=>window.opened.push({...source})}); window.ready=true;
      window.dialogMarkup=()=>{document.querySelector('#dialog-content').innerHTML=markdown(${JSON.stringify(`[Inside dialog](${href})`)},{sources:window.sources});document.querySelector('dialog').showModal();};
      </script>` });
    let file;
    if (path.startsWith('/vendor/markdown-it/')) file = new URL('../../node_modules/markdown-it/' + path.slice('/vendor/markdown-it/'.length), import.meta.url);
    else file = new URL('../../apps/web/' + path.slice(1), import.meta.url);
    try { return route.fulfill({ body: await readFile(file), contentType: path.endsWith('.css') ? 'text/css' : 'text/javascript' }); } catch { return route.fulfill({ status: 404 }); }
  });
  await page.goto('http://citation.test/'); await page.waitForFunction(() => window.ready);
  return { page, errors };
}
for (const engine of [chromium, webkit]) {
  test(`${engine.name()}: many citations load only on hover, retain safe exact text, and open on click`, async t => {
    const { page, errors } = await fixture(t, engine);
    assert.equal(await page.locator('a.card-citation').count(), 90);
    assert.equal(await page.evaluate(() => window.calls.length), 0);
    const anchor = page.locator('a.card-citation').first(); await anchor.hover();
    const panel = page.getByRole('dialog', { name: 'Cited card' });
    await panel.getByText('Cited transcript', { exact: true }).waitFor();
    // DESIGN asks a preview for the cited layer and version, not only the anchor.
    await panel.getByText('Derived transcript · v2', { exact: true }).waitFor();
    await panel.getByText('Synthetic exact transcript v2.', { exact: false }).waitFor();
    assert.equal(await panel.locator('script').count(), 0);
    assert.deepEqual(await page.evaluate(() => window.calls), [ref]);
    await panel.hover(); await page.waitForTimeout(230); assert.equal(await panel.isVisible(), true);
    await panel.getByRole('button', { name: 'Open note' }).click();
    assert.deepEqual(await page.evaluate(() => window.opened), [ref]);
    await page.mouse.move(700, 650); assert.equal(await panel.count(), 0);
    assert.deepEqual(errors, []);
  });
  test(`${engine.name()}: focus, Escape, scrolling, and narrow screens preserve reading`, async t => {
    const { page, errors } = await fixture(t, engine); await page.setViewportSize({ width: 320, height: 360 });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const anchor = page.locator('a.card-citation').nth(20); await anchor.focus();
    const panel = page.getByRole('dialog', { name: 'Cited card' }); await panel.waitFor();
    const box = await panel.boundingBox(); assert.ok(box.x >= 0 && box.x + box.width <= 320); assert.ok(box.y >= 0 && box.y + box.height <= 360);
    await page.keyboard.press('Escape'); assert.equal(await panel.count(), 0); assert.equal(await anchor.evaluate(n => n === document.activeElement), true);
    // Safari's system preference controls whether Tab includes links. Focus
    // the next link directly, then exercise the preview's keyboard actions.
    await page.locator('a.card-citation').nth(21).focus(); await panel.waitFor();
    await page.keyboard.press('ArrowDown'); assert.equal(await panel.getByRole('button').evaluate(n => n === document.activeElement), true);
    await page.keyboard.press('Escape'); await page.waitForTimeout(60); assert.equal(await panel.count(), 0);
    await page.locator('a.card-citation').nth(22).focus(); await panel.waitFor();
    await page.evaluate(() => document.dispatchEvent(new WheelEvent('wheel'))); assert.equal(await panel.count(), 0);
    assert.deepEqual(errors, []);
  });
  test(`${engine.name()}: a dialog that returns focus on close does not reopen a preview`, async t => {
    const { page, errors } = await fixture(t, engine);
    const anchor = page.locator('a.card-citation').nth(3); await anchor.focus();
    const panel = page.getByRole('dialog', { name: 'Cited card' }); await panel.waitFor();
    await page.keyboard.press('Escape'); await panel.waitFor({ state: 'hidden' });
    // Closing a modal returns focus to the opener by itself. That programmatic
    // focus must not drop a new preview over the discussion the reader resumed.
    const restored = await page.evaluate(async () => {
      const link = document.querySelectorAll('a.card-citation')[3];
      const dialog = document.querySelector('dialog');
      window.controller.holdFocus(link);
      dialog.showModal(); dialog.close();
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return { focused: document.activeElement === link, panels: document.querySelectorAll('.card-citation-preview').length };
    });
    assert.equal(restored.focused, true);
    assert.equal(restored.panels, 0);
    // Keyboard focus still opens the preview for the next citation.
    await page.locator('a.card-citation').nth(4).focus(); await panel.waitFor();
    assert.deepEqual(errors, []);
  });
  test(`${engine.name()}: retired owners and detached references cannot admit a late read`, async t => {
    const { page, errors } = await fixture(t, engine); await page.evaluate(() => { window.pending = true; });
    await page.locator('a.card-citation').first().hover(); await page.getByText('Loading this card…').waitFor();
    await page.evaluate(() => { window.owner = 'synthetic-owner:2'; window.controller.reconcile(); window.finishRead(); });
    assert.equal(await page.locator('.card-citation-preview').count(), 0); assert.equal(await page.evaluate(() => window.aborted), true);
    await page.evaluate(() => { window.pending = false; }); await page.mouse.move(700, 650);
    await page.locator('a.card-citation').first().hover(); await page.locator('.card-citation-preview-text').waitFor();
    await page.evaluate(() => document.querySelector('#content').replaceChildren());
    await page.waitForFunction(() => !document.querySelector('.card-citation-preview'));
    assert.deepEqual(errors, []);
  });
  test(`${engine.name()}: altered hashes fail visibly and previews stay above a modal reader`, async t => {
    const { page, errors } = await fixture(t, engine); await page.evaluate(() => { window.badHash = true; });
    await page.locator('a.card-citation').first().focus(); await page.locator('.card-citation-preview[data-unavailable=true]').waitFor();
    assert.equal(await page.locator('.card-citation-preview-text').count(), 0);
    await page.keyboard.press('Escape'); await page.evaluate(() => { window.badHash = false; document.querySelector('dialog').style.cssText='height:120px;overflow:auto';window.dialogMarkup(); });
    const link = page.locator('dialog a.card-citation'); await link.focus();
    await page.locator('dialog .card-citation-preview-text').waitFor();
    const hit = await page.locator('dialog .card-citation-open').evaluate(n => { const r=n.getBoundingClientRect();return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===n; });
    assert.equal(hit, true); assert.deepEqual(errors, []);
  });
}
