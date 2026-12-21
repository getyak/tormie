import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { chromium, webkit } from 'playwright';

// A real writer + vendor Vditor, with no app bootstrap, account or network data.
// Reintroducing bounded editor CSS, remounting the document during layout, or
// accepting queued work for a retired owner must break these tests.
async function fixture(page, { legacy = false } = {}) {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(8000);
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.hostname !== 'capture.synthetic') return route.abort();
    const path = url.pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: `<!doctype html>
      <meta name="viewport" content="width=device-width,initial-scale=1">
      <link rel="stylesheet" href="/vendor/vditor/dist/index.css">
      <link rel="stylesheet" href="/desktop-application-base.css">
      <link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/work-ui.css">
      ${legacy ? '' : '<link rel="stylesheet" href="/fluid-writing.css">'}
      <style>.shell{grid-template-columns:minmax(0,1fr)!important}</style>
      <script id="vditorLuteScript" src="/vendor/vditor/dist/js/lute/lute.min.js"></script>
      <script id="vditorI18nScripten_US" src="/vendor/vditor/dist/js/i18n/en_US.js"></script>
      <script src="/vendor/vditor/dist/index.min.js"></script>
      <div class="topbar">Synthetic capture fixture</div><div id="root"></div>
      <script type="module">
        import {createCaptureEditor} from '/writing-editor.mjs';
        import {createCaptureLayout} from '/capture-layout.mjs';
        window.identity={key:'synthetic:a',generation:1};window.draft='';window.saves=0;
        window.writer=createCaptureEditor({owner:()=>identity,change:value=>window.draft=value,save:()=>window.saves++,modeChanged:()=>{}});
        window.layout=${legacy ? '{attach(){},refresh(){},reset(){},dispose(){}}' : "createCaptureLayout({getIdentity:()=>identity.key+':'+identity.generation})"};
        window.render=()=>{
          writer.beforeRender();
          document.querySelector('#root').innerHTML='<div class="shell sidebar-hidden"><main class="workspace"><section class="records-pane"><div class="feed-column"><div class="capture-dock"><div class="pane-header feed-heading"><h1>All notes</h1></div><div class="capture"><div id="capture-slot"></div><div class="capture-footer"><div class="capture-tools"><button aria-label="Formatting">Aa</button><button id="source">&lt;/&gt;</button></div><select aria-label="Agent"><option>Save only</option></select><button class="capture-save mention-save" id="save">Save</button></div></div><div class="feed-status">Synthetic saved notes</div></div><div class="record-scroll"><article class="record"><p>Only synthetic fixture content.</p></article></div><div class="quick-footer">Synthetic workspace</div></div></section></main></div>';
          writer.mount(document.querySelector('#capture-slot'),identity,draft);
          document.querySelector('#source').onclick=()=>writer.toggleSource();
          document.querySelector('#save').onclick=()=>window.saves++;
          layout.attach(document.querySelector('.shell'));
        };render();window.ready=true;
      </script>` });
    const file = /^\/vendor\/(vditor|markdown-it)\//.test(path)
      ? new URL('../../../node_modules/' + path.slice('/vendor/'.length), import.meta.url)
      : (path.endsWith('.mjs') && path!=='/capture-layout.mjs') || path.startsWith('/desktop-')
        ? new URL('../../web/'+path.slice(1), import.meta.url)
        : new URL('../web/' + path.slice(1), import.meta.url);
    try {
      return route.fulfill({ contentType: ['.mjs', '.js'].includes(extname(path)) ? 'text/javascript' : 'text/css', body: await readFile(file) });
    } catch (error) {
      // Before the implementation exists, exercise the old real layout so RED
      // is a content-height failure rather than a missing-import failure.
      if (error.code === 'ENOENT' && path === '/capture-layout.mjs') return route.fulfill({ contentType: 'text/javascript', body: 'export const createCaptureLayout=()=>({attach(){},refresh(){},reset(){},dispose(){}});' });
      if (error.code === 'ENOENT' && path === '/fluid-writing.css') return route.fulfill({ contentType: 'text/css', body: '' });
      return route.fulfill({ status: 404, body: 'Unavailable synthetic fixture asset' });
    }
  });
  await page.goto('http://capture.synthetic/');
  await page.waitForFunction(() => window.ready && document.querySelector('.vditor-ir [contenteditable]'));
  await page.getByRole('textbox', { name: 'New record', exact: true }).waitFor();
  return errors;
}

const longDraft = Array.from({ length: 70 }, (_, i) => `Synthetic line ${i}: 中文 👩🏽‍💻 café, a thought with room to wrap at narrow widths.`).join('\n\n');
async function settled(page) { await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))); }
async function geometry(page) {
  return page.evaluate(() => {
    const pane = document.querySelector('.records-pane'), input = document.querySelector('.capture-editor>textarea:not([hidden]),.capture-live:not([hidden]) .vditor-ir .vditor-reset');
    return { height: input.clientHeight, scroll: input.scrollHeight, paneHeight: pane.clientHeight, paneScroll: pane.scrollHeight, width: input.clientWidth, font: getComputedStyle(input).fontSize, nestedOverflow: getComputedStyle(input.parentElement).overflowY };
  });
}

test('legacy actual Vditor reproduces a bounded long draft', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
    await fixture(page, { legacy: true });
    await page.getByRole('textbox', { name: 'New record', exact: true }).fill(longDraft);await settled(page);
    const bounds = await page.locator('.vditor-ir .vditor-reset').evaluate(node => ({ height: node.clientHeight, scroll: node.scrollHeight }));
    assert.ok(bounds.scroll > bounds.height + 500, JSON.stringify(bounds));
    assert.ok(bounds.height <= 180, JSON.stringify(bounds));
  } finally { await browser.close(); }
});

for (const [name, engine] of [['Chromium', chromium], ['WebKit', webkit]]) {
  test(`${name}: the blank capture anchors the system caret and restores its hint after deletion`, async () => {
    const browser = await engine.launch({ headless: true });
    try {
      const page = await browser.newPage({ viewport: { width: 800, height: 640 } });
      const errors = await fixture(page);
      const editor = page.getByRole('textbox', { name: 'New record', exact: true });
      const assertBlank = async () => {
        await page.waitForFunction(() => document.querySelector('.vditor-ir pre')?.hasAttribute('data-writing-empty'));
        assert.deepEqual(await editor.evaluate(node => ({
          hint: node.getAttribute('aria-placeholder'),
          line: node.innerHTML,
          selectionOnLine: node.firstChild?.contains(getSelection().anchorNode),
          serialized: writer.read()
        })), {
          hint: 'What’s on your mind?', line: '<p data-block="0"><br></p>',
          selectionOnLine: true, serialized: ''
        });
      };
      await editor.click({ position: { x: 14, y: 10 } });
      await assertBlank();
      await page.keyboard.insertText('中文 👩🏽‍💻');
      assert.equal(await editor.getAttribute('data-writing-empty'), null);
      assert.equal(await page.evaluate(() => writer.read()), '中文 👩🏽‍💻\n');
      await editor.press('ControlOrMeta+a');
      await editor.press('Backspace');
      await assertBlank();
      await page.keyboard.insertText('Back here');
      assert.equal(await page.evaluate(() => writer.read()), 'Back here\n');
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  });

  test(`${name}: measuring a long raw draft preserves outer scroll during selection and passive refresh`,async()=>{
    const browser=await engine.launch({headless:true});
    try {
      const page=await browser.newPage({viewport:{width:460,height:360}}),errors=await fixture(page);
      await page.locator('#source').click();
      const raw=page.getByRole('textbox',{name:'New record Markdown source',exact:true});
      await raw.fill(longDraft);await raw.press('ControlOrMeta+End');await raw.press('x');await settled(page);
      const before=await page.locator('.records-pane').evaluate(node=>node.scrollTop);
      assert.ok(before>1000);
      await raw.press('Shift+ArrowLeft');await settled(page);
      assert.deepEqual(await raw.evaluate(node=>({start:node.selectionStart,end:node.selectionEnd,value:node.value})),{start:longDraft.length,end:longDraft.length+1,value:longDraft+'x'});
      const after=await page.locator('.records-pane').evaluate(node=>node.scrollTop);
      assert.ok(Math.abs(after-before)<=1,`Shift selection moved the viewport from ${before} to ${after}`);
      const passive=await page.evaluate(()=>{
        const pane=document.querySelector('.records-pane');pane.scrollTop=1500;
        const before=pane.scrollTop;layout.refresh();return {before,after:pane.scrollTop};
      });
      assert.equal(passive.before,1500);assert.equal(passive.after,1500,'Passive refresh must retain the reading position with a noncollapsed selection');
      assert.deepEqual(errors,[]);
    } finally {await browser.close();}
  });

  test(`${name}: live and raw drafts grow and shrink without an inner scrollbar or text/selection changes`, async () => {
    const browser = await engine.launch({ headless: true });
    try {
      const page = await browser.newPage({ viewport: { width: 1200, height: 720 } });
      const errors = await fixture(page);
      const live = page.getByRole('textbox', { name: 'New record', exact: true });
      await live.fill(longDraft); await settled(page);
      let size = await geometry(page);
      assert.ok(size.height > 1000 && size.scroll <= size.height + 2, JSON.stringify(size));
      assert.ok(size.paneScroll > size.paneHeight + 1000, JSON.stringify(size));
      assert.equal(size.font, '15px');
      const wideLiveHeight=size.height;
      await page.evaluate(() => {
        const input = document.querySelector('.vditor-ir .vditor-reset'); window.retained=input;
        const walker=document.createTreeWalker(input,NodeFilter.SHOW_TEXT);let text;
        while((text=walker.nextNode()) && text.length<7){}window.selectionNode=text;
        window.getSelection().setBaseAndExtent(text,2,text,7);window.before=writer.read();
        layout.refresh();
      });
      await page.setViewportSize({ width: 460, height: 360 }); await settled(page);
      assert.ok((await geometry(page)).height > wideLiveHeight,'Narrower live content reflows to its full height');
      assert.deepEqual(await page.evaluate(() => ({ same:retained===document.querySelector('.vditor-ir .vditor-reset'),text:writer.read()===before,node:getSelection().anchorNode===selectionNode,start:getSelection().anchorOffset,end:getSelection().focusOffset })), { same:true,text:true,node:true,start:2,end:7 });
      await live.fill('Short 中文 👩🏽‍💻'); await settled(page);
      size=await geometry(page);assert.ok(size.height >= 88 && size.height < 150, JSON.stringify(size));
      await page.locator('#source').click();
      const raw = page.getByRole('textbox', { name: 'New record Markdown source', exact: true });
      const exact='\t  **原样** 👩🏽‍💻\n\n'+longDraft+'\n\n   ';
      await raw.fill(exact);await settled(page);
      size=await geometry(page);assert.ok(size.height > 1000 && size.scroll <= size.height + 2,JSON.stringify(size));
      const narrowRawHeight=size.height;
      await raw.evaluate(node=>{node.setSelectionRange(3,11,'backward');window.rawNode=node;node.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true,data:'输入'}));layout.refresh();});
      await page.setViewportSize({width:800,height:500});await settled(page);
      assert.ok((await geometry(page)).height < narrowRawHeight,'Wider raw content shrinks after wrapping changes');
      assert.deepEqual(await raw.evaluate(node=>({same:node===rawNode,value:node.value,start:node.selectionStart,end:node.selectionEnd,direction:node.selectionDirection})),{same:true,value:exact,start:3,end:11,direction:'backward'});
      await raw.dispatchEvent('compositionend',{data:'输入'});
      await raw.fill('  \n中\t🙂  ');await settled(page);
      size=await geometry(page);assert.ok(size.height>=88 && size.height<150,JSON.stringify(size));assert.equal(await raw.inputValue(),'  \n中\t🙂  ');
      assert.ok(await raw.evaluate((node,text)=>{node.value=text;layout.refresh();return node.clientHeight>1000;},exact),'Explicit refresh measures immediately before reading anchors are restored');
      assert.equal(await page.evaluate(()=>saves),0);assert.deepEqual(errors,[]);
    } finally { await browser.close(); }
  });

  test(`${name}: short windows keep long-draft tools and the active caret reachable; retained shells and owners stay isolated`,async()=>{
    const browser=await engine.launch({headless:true});
    try {
      const page=await browser.newPage({viewport:{width:380,height:280}}),errors=await fixture(page);
      const live=page.getByRole('textbox',{name:'New record',exact:true});
      await live.fill(longDraft);await live.press('ControlOrMeta+End');await live.press('x');await settled(page);
      const liveCaret=await page.evaluate(()=>{
        const rect=[...getSelection().getRangeAt(0).getClientRects()].at(-1),footer=document.querySelector('.capture-footer').getBoundingClientRect();
        return {top:rect?.top,bottom:rect?.bottom,footer:footer.top};
      });
      assert.ok(liveCaret.top>=54&&liveCaret.bottom<=liveCaret.footer,JSON.stringify(liveCaret));
      await page.locator('#source').click();
      const raw=page.getByRole('textbox',{name:'New record Markdown source',exact:true});
      await raw.fill(longDraft);await raw.press('ControlOrMeta+End');await raw.press('x');await settled(page);
      const tool=await page.locator('#save').boundingBox();assert.ok(tool.y>=54 && tool.y+tool.height<=280,JSON.stringify(tool));
      const caret=await page.evaluate(()=>({top:document.querySelector('.records-pane').scrollTop,inner:document.querySelector('#capture').scrollTop}));
      assert.ok(caret.top>1000,JSON.stringify(caret));assert.equal(caret.inner,0);
      await page.locator('#save').click();assert.equal(await page.evaluate(()=>saves),1);
      await page.evaluate(()=>document.querySelector('.shell').classList.add('quick-note'));await settled(page);
      assert.equal(await page.locator('.record-scroll').isVisible(),false);
      const quickSave=await page.locator('#save').boundingBox();assert.ok(quickSave.y>=54&&quickSave.y+quickSave.height<=280,JSON.stringify(quickSave));
      await page.evaluate(()=>document.querySelector('.shell').classList.remove('quick-note'));
      await raw.evaluate(node=>{node.focus({preventScroll:true});node.setSelectionRange(4,9);window.retainedRaw=node;window.oldText=writer.read();render();});await settled(page);
      assert.deepEqual(await raw.evaluate(node=>({same:node===retainedRaw,value:node.value===oldText,start:node.selectionStart,end:node.selectionEnd})),{same:true,value:true,start:4,end:9});
      await page.evaluate(()=>{window.oldRaw=document.querySelector('#capture');oldRaw.value='A queued retired change';oldRaw.dispatchEvent(new Event('input',{bubbles:true}));identity={key:'synthetic:b',generation:2};layout.reset();writer.dispose();draft='Independent B draft';render();});await settled(page);
      assert.equal(await page.evaluate(()=>writer.read().trim()),'Independent B draft');
      await page.evaluate(()=>{oldRaw.value='Retired '+('long '.repeat(100));oldRaw.dispatchEvent(new Event('input',{bubbles:true}));});await settled(page);
      assert.equal(await page.evaluate(()=>writer.read().trim()),'Independent B draft');
      await page.locator('#source').click();await raw.fill(longDraft);await settled(page);
      await page.evaluate(()=>{window.lastHeight=document.querySelector('#capture').style.height;identity={...identity,generation:3};document.querySelector('#capture').value='Stale owner';document.querySelector('#capture').dispatchEvent(new Event('input',{bubbles:true}));});await settled(page);
      assert.equal(await page.evaluate(()=>document.querySelector('#capture').style.height===lastHeight),true);
      await page.evaluate(()=>layout.dispose());assert.equal(await page.locator('.shell').getAttribute('data-capture-layout'),null);
      assert.deepEqual(errors,[]);
    } finally {await browser.close();}
  });
}
