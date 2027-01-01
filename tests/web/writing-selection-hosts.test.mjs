import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import test from 'node:test';
import { chromium, webkit } from 'playwright';
import sharp from 'sharp';
import { fixture } from '../../apps/macos-prototype/tests/helpers/mac-surface.mjs';

const source = '关于 Tormie\n\n1. 完全开源，可自部署';

// The capture workspace fills its textarea and the quick note is a flex column;
// both host shapes must still carry the mirror and the painted highlight.
const page = [
  '<!doctype html><meta charset="utf-8">',
  '<link rel="stylesheet" href="/writing-editor.css">',
  '<link rel="stylesheet" href="/capture-workspace.css">',
  '<link rel="stylesheet" href="/desktop-application-base.css">',
  '<body style="margin:24px;font-family:system-ui">',
  '<div class="capture-workspace" id="workspace"><div class="capture-editor"><textarea id="a" aria-label="Workspace source"></textarea></div></div>',
  '<div class="quick-note" id="quick" style="height:240px;display:flex;flex-direction:column;margin-top:24px"><div class="capture-editor"><textarea id="b" aria-label="Quick note source"></textarea></div></div>',
  '<script type="module">',
  'import {createWritingSelection} from "/writing-selection.mjs";',
  'window.selections={workspace:createWritingSelection({host:document.querySelector("#workspace .capture-editor"),input:()=>document.querySelector("#a"),source:()=>true}),quick:createWritingSelection({host:document.querySelector("#quick .capture-editor"),input:()=>document.querySelector("#b"),source:()=>true})};',
  '</script>'
].join('\n');

async function tintedPixels(page, rect) {
  const { data, info } = await sharp(await page.screenshot({ clip: rect })).raw().toBuffer({ resolveWithObject: true });
  let count = 0;
  for (let at = 0; at < data.length; at += info.channels) {
    const red = data[at], green = data[at + 1], blue = data[at + 2];
    if (green > red + 6 && green > blue + 3 && green > 190 && red < 245) count++;
  }
  return count;
}

for (const engine of [chromium, webkit]) {
  test(engine.name() + ': the capture workspace and quick note hosts paint the same selection', async t => {
    const browser = await engine.launch({ headless: true });
    t.after(() => browser.close());
    const tab = await browser.newPage({ viewport: { width: 1000, height: 800 } });
    const errors = [];
    tab.on('pageerror', error => errors.push(error.message));
    await tab.route('http://localhost:57963/**', async route => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/__hosts.html') return route.fulfill({ contentType: 'text/html', body: page });
      try {
        const file = new URL('../../apps/web' + path, import.meta.url);
        return route.fulfill({
          body: await readFile(file),
          contentType: extname(file.pathname) === '.css' ? 'text/css' : 'text/javascript'
        });
      } catch {
        return route.fulfill({ status: 404 });
      }
    });
    await tab.goto('http://localhost:57963/__hosts.html');
    await tab.waitForFunction(() => !!window.selections);

    for (const [id, label] of [['a', 'capture workspace'], ['b', 'quick note']]) {
      const field = tab.locator('#' + id);
      await field.fill(source);
      await field.focus();
      await tab.keyboard.press('ControlOrMeta+a');
      await tab.waitForFunction(id => {
        const field = document.getElementById(id);
        return field.selectionEnd > field.selectionStart &&
          field.closest('.capture-editor')?.dataset.writingSelection === 'painted';
      }, id);
      const state = await tab.evaluate(id => {
        const textarea = document.getElementById(id);
        const host = textarea.closest('.capture-editor');
        const mirror = host.querySelector('.writing-source-mirror');
        const bar = document.querySelector('.writing-format-bar:not([hidden])');
        const box = element => {
          const rect = element.getBoundingClientRect();
          return [Math.round(rect.x), Math.round(rect.y), Math.round(rect.width), Math.round(rect.height)];
        };
        const highlight = CSS.highlights.get('tormie-writing-selection');
        return {
          position: getComputedStyle(host).position,
          field: box(textarea),
          mirror: mirror && box(mirror),
          mirrorParent: mirror && mirror.offsetParent && mirror.offsetParent.className,
          bar: bar && box(bar),
          ranges: highlight ? highlight.size : 0
        };
      }, id);
      assert.equal(state.position, 'relative', label + ' becomes the mirror origin');
      assert.equal(state.mirrorParent, 'capture-editor', label + ' positions the mirror inside the editor');
      assert.deepEqual(state.mirror, state.field, label + ' repeats the field geometry');
      assert.ok(state.ranges > 0, label + ' registers highlight ranges');
      assert.ok(state.bar, label + ' shows the bar');
      assert.ok(state.bar[0] >= state.field[0] - 1 && state.bar[0] + state.bar[2] <= state.field[0] + state.field[2] + 1, label + ' keeps the bar inside the column');
      const tinted = await tintedPixels(tab, { x: state.field[0], y: state.field[1], width: state.field[2], height: state.field[3] });
      assert.ok(tinted > 100, label + ' actually paints the highlight');
    }
    assert.deepEqual(errors, [], 'no page errors');
  });

  test(engine.name() + ': a tag highlight and the selection highlight coexist', async t => {
    const { page: app, errors } = await fixture(t, engine, { signedIn: true, native: true, desktop: true });
    const composer = app.getByRole('textbox', { name: 'New record', exact: true });
    await composer.waitFor();
    await composer.fill('#project 关于 Tormie 的笔记');
    await app.waitForTimeout(400);
    const before = await app.evaluate(() => ({
      tags: CSS.highlights.get('tormie-capture-tags')?.size || 0,
      selection: CSS.highlights.has('tormie-writing-selection')
    }));
    assert.ok(before.tags > 0, 'the composer paints its tag');
    assert.equal(before.selection, false, 'nothing is selected yet');

    await composer.focus();
    await app.keyboard.press('ControlOrMeta+a');
    await app.waitForTimeout(350);
    const after = await app.evaluate(() => ({
      tags: CSS.highlights.get('tormie-capture-tags')?.size || 0,
      selection: CSS.highlights.get('tormie-writing-selection')?.size || 0
    }));
    assert.equal(after.tags, before.tags, 'selecting keeps the tag highlight');
    assert.ok(after.selection > 0, 'the selection highlight joins it');
    assert.deepEqual(errors, [], 'no page errors');
  });
}
