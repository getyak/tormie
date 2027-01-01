import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium, webkit } from 'playwright';
import sharp from 'sharp';
import { fixture } from '../../apps/macos-prototype/tests/helpers/mac-surface.mjs';

const source = '关于 Tormie\n\n1. 完全开源，可自部署\n2. 支持 MacOS、IOS、Web\n3. Agent 提供 A2A 的能力';

// Everything the selection treatment promises, read from the live document.
const read = host => {
  const area = element => element.getBoundingClientRect().width * element.getBoundingClientRect().height;
  // The host also carries a hidden editor surface; the visible one is the field.
  const field = [
    host.querySelector('textarea:not([hidden])'),
    host.querySelector('.vditor-ir .vditor-reset'),
    host.querySelector('pre[contenteditable]')
  ].filter(Boolean).sort((one, other) => area(other) - area(one))[0] || null;
  const mirror = host.querySelector('.writing-source-mirror');
  const bar = document.querySelector('.writing-format-bar:not([hidden])');
  const box = element => {
    if (!element) return null;
    const rect = element.getBoundingClientRect();
    return {left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height};
  };
  const highlight = globalThis.CSS?.highlights?.get('tormie-writing-selection');
  const runs = highlight ? [...highlight].flatMap(range => {
    const parts = [];
    const root = range.commonAncestorContainer.nodeType === 3 ? range.commonAncestorContainer.parentNode : range.commonAncestorContainer;
    const walker = document.createTreeWalker(root, 4);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!range.intersectsNode(node)) continue;
      const from = node === range.startContainer ? range.startOffset : 0;
      const to = node === range.endContainer ? range.endOffset : node.data.length;
      if (to <= from) continue;
      const part = document.createRange();
      part.setStart(node, from);
      part.setEnd(node, to);
      parts.push(part);
    }
    return parts;
  }) : [];
  return {
    painted: host.dataset.writingSelection,
    position: getComputedStyle(host).position,
    field: box(field),
    mirror: box(mirror),
    mirrorParent: mirror?.offsetParent?.className || null,
    bar: box(bar),
    placement: bar?.dataset.placement || null,
    pressed: bar ? [...bar.querySelectorAll('button[aria-pressed="true"]')].map(button => button.dataset.writingFormat) : [],
    ranges: highlight ? highlight.size : 0,
    rects: runs.flatMap(part => [...part.getClientRects()]).map(rect => ({left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height})),
    raw: host.querySelector('textarea').value,
    html: field && field.isContentEditable ? field.innerHTML : '',
    collapsed: document.getSelection().isCollapsed,
    // A textarea keeps its own selection, which the document selection never
    // reports: read it so a control can prove it starts from a caret.
    caret: field && typeof field.selectionStart === 'number' ? field.selectionStart === field.selectionEnd : null,
    selStart: field?.selectionStart ?? null,
    selEnd: field?.selectionEnd ?? null,
    active: document.activeElement?.tagName || null
  };
};

function assertPainted(state, label) {
  assert.equal(state.painted, 'painted', label + ' paints a custom highlight');
  assert.ok(state.ranges > 0, label + ' registers highlight ranges');
  assert.ok(state.rects.length >= 2, label + ' paints one rect per visual line');
  const lines = new Set(state.rects.map(rect => Math.round(rect.top)));
  assert.ok(lines.size >= 2, label + ' paints several lines');
  for (const rect of state.rects) {
    assert.ok(rect.left >= state.field.left - 1 && rect.right <= state.field.right + 1, label + ' keeps the highlight inside the field');
    assert.ok(rect.top >= state.field.top - 1 && rect.bottom <= state.field.bottom + 1, label + ' keeps the highlight inside the field vertically');
    assert.ok(rect.width < state.field.width, label + ' never paints a full-width band');
  }
  assert.equal(state.bar !== null, true, label + ' shows the formatting bar');
  const first = Math.min(...state.rects.map(rect => rect.top));
  assert.equal(state.placement, 'above', label + ' places the bar above the selection');
  assert.ok(state.bar.bottom <= first && state.bar.bottom >= first - 24, label + ' floats the bar just above the first selected line');
  assert.ok(state.bar.left >= state.field.left - 1 && state.bar.right <= state.field.right + 1, label + ' keeps the bar inside the editing column');
}

// Registered ranges are not the same as a painted highlight: count the
// tinted pixels inside the field so a silent engine difference cannot pass.
// The detail says where they sit, because the surface's own focus wash can
// tint a pixel along the field's edge without anything of ours being painted.
async function tinted(page, field) {
  // Two pixels inside the field: the surface draws its own light focus wash
  // along the composer's edge, and that is not ours to count.
  const inset = 2;
  const clip = {
    x: Math.max(0, Math.floor(field.left) + inset),
    y: Math.max(0, Math.floor(field.top) + inset),
    width: Math.max(1, Math.ceil(field.width) - inset * 2),
    height: Math.max(1, Math.ceil(field.height) - inset * 2)
  };
  const { data, info } = await sharp(await page.screenshot({ clip })).raw().toBuffer({ resolveWithObject: true });
  let count = 0, left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  let previous = -2, streak = 0, longest = 0;
  const samples = [];
  for (let at = 0, pixel = 0; at < data.length; at += info.channels, pixel++) {
    const red = data[at], green = data[at + 1], blue = data[at + 2];
    if (!(green > red + 6 && green > blue + 3 && green > 190 && red < 245)) continue;
    count++;
    const x = pixel % info.width, y = Math.floor(pixel / info.width);
    streak = x && previous === pixel - 1 ? streak + 1 : 1;
    previous = pixel;
    longest = Math.max(longest, streak);
    left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
    if (samples.length < 4) samples.push([x, y, red, green, blue]);
  }
  return { count, longest, box: count ? [left, top, right, bottom] : null, samples };
}

const describe = detail => 'tinted ' + detail.count + (detail.box ? ' at ' + detail.box.join(',') + ' e.g. ' + JSON.stringify(detail.samples) : '');

for (const engine of [chromium, webkit]) {
  test(engine.name() + ': a selected note highlights its text and offers formatting in source mode', async t => {
    const { page, errors } = await fixture(t, engine, {});
    const card = page.locator('[data-record="note"]');
    await card.locator('.record-body').dblclick();
    const editor = card.getByRole('textbox', { name: 'Edit note', exact: true });
    await editor.waitFor();
    await editor.fill(source);
    const host = await editor.evaluateHandle(element => element.closest('.capture-editor'));
    await editor.focus();

    // Control: a caret without a selection paints nothing and offers nothing.
    // Filling a field can leave a selection behind on some engines, and the
    // browser's own band would then be counted against us, so start from a caret.
    await page.evaluate(() => {
      const field = document.activeElement;
      if (field && typeof field.setSelectionRange === 'function') field.setSelectionRange(field.value.length, field.value.length);
      document.getSelection()?.removeAllRanges();
    });
    await page.waitForTimeout(250);
    const idle = await page.evaluate(read, host);
    assert.equal(idle.bar, null, 'a caret without a selection shows no bar');
    assert.equal(idle.caret, true, 'the control starts from a caret');
    assert.equal(idle.ranges ?? 0, 0, 'a caret registers no highlight');
    // The mirror may already exist from an earlier selection; with no highlight
    // registered it paints nothing, which the pixel count below confirms.
    assert.equal(idle.painted ?? null, null, 'a caret marks nothing painted');
    // Font antialiasing can tint isolated pixels throughout the unselected
    // text on Linux. A selection also paints a continuous stripe between glyphs.
    const idleTint = await tinted(page, idle.field);
    assert.ok(idleTint.longest < 12, `a caret without a selection paints no band (${describe(idleTint)}, selection ${idle.selStart}-${idle.selEnd}, active ${idle.active})`);

    await page.keyboard.press('ControlOrMeta+a');
    await page.waitForTimeout(300);

    const selected = await page.evaluate(read, host);
    assertPainted(selected, 'source selection');
    const sourceTint = await tinted(page, selected.field);
    assert.ok(sourceTint.count > 100 && sourceTint.longest >= 12, 'source selection actually paints the highlight (' + describe(sourceTint) + ')');
    assert.ok(sourceTint.count - idleTint.count > 100, 'the selection adds the highlight over a caret (' + describe(sourceTint) + ' vs ' + describe(idleTint) + ')');
    // The mirror must repeat the field's own box, whatever the host's position.
    assert.equal(selected.position, 'relative', 'the editor host becomes the mirror origin');
    assert.equal(selected.mirrorParent, 'capture-editor', 'the mirror is positioned inside the editor');
    assert.deepEqual(
      [Math.round(selected.mirror.left), Math.round(selected.mirror.top), Math.round(selected.mirror.width), Math.round(selected.mirror.height)],
      [Math.round(selected.field.left), Math.round(selected.field.top), Math.round(selected.field.width), Math.round(selected.field.height)],
      'the mirror repeats the field geometry'
    );
    assert.deepEqual(selected.pressed, [], 'nothing is pressed before an action');

    const bar = page.locator('.writing-format-bar:not([hidden])');
    for (const [kind, marker] of [['bold', '**'], ['italic', '*'], ['strike', '~~']]) {
      await editor.focus();
      await page.keyboard.press('ControlOrMeta+a');
      await page.waitForTimeout(150);
      await bar.locator('button[data-writing-format="' + kind + '"]').click();
      await page.waitForTimeout(200);
      const applied = await page.evaluate(read, host);
      assert.equal(applied.raw, source.split('\n').map(line => line.replace(/^(\d+\. )?(.+)$/, (_, prefix, text) => (prefix || '') + marker + text + marker)).join('\n'), kind + ' formats each line without breaking the list');
      assert.deepEqual(applied.pressed, [kind], kind + ' shows as pressed');
      await bar.locator('button[data-writing-format="' + kind + '"]').click();
      await page.waitForTimeout(200);
      const removed = await page.evaluate(read, host);
      assert.equal(removed.raw, source, kind + ' unwraps on a second use');
      assert.deepEqual(removed.pressed, [], kind + ' is no longer pressed');
    }

    for (const [kind, first] of [['list', '- 关于 Tormie'], ['ordered', '1. 关于 Tormie'], ['quote', '> 关于 Tormie']]) {
      // Undo can reach past a programmatic fill, so each action starts from the
      // same source and only the marker it added is asserted away afterwards.
      await editor.fill(source);
      await editor.focus();
      await page.keyboard.press('ControlOrMeta+a');
      await page.waitForTimeout(150);
      await bar.locator('button[data-writing-format="' + kind + '"]').click();
      await page.waitForTimeout(200);
      const applied = await page.evaluate(read, host);
      assert.ok(applied.raw.startsWith(first), kind + ' marks the first line');
      assert.deepEqual(applied.pressed, [kind], kind + ' shows as pressed');
      await page.keyboard.press('ControlOrMeta+z');
      await page.waitForTimeout(200);
      const undone = await page.evaluate(read, host);
      assert.ok(!undone.raw.startsWith(first), kind + ' is removed by undo');
    }

    // Keyboard: the bar keeps the selection, applies the action, returns focus.
    await editor.fill(source);
    await editor.focus();
    await page.keyboard.press('ControlOrMeta+a');
    await page.waitForTimeout(150);
    await page.keyboard.press('Alt+F10');
    assert.equal(await bar.locator('button[data-writing-format="bold"]').evaluate(button => button === document.activeElement), true, 'the editor shortcut opens keyboard access to the bar');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(250);
    const keyed = await page.evaluate(read, host);
    assert.ok(keyed.raw.startsWith('**'), 'a keyboard activation formats the selection');
    assert.equal(await page.evaluate(() => document.activeElement?.tagName), 'TEXTAREA', 'focus returns to the editor');
    await bar.locator('button[data-writing-format="italic"]').focus();
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);
    const escaped = await page.evaluate(read, host);
    assert.equal(escaped.raw, keyed.raw, 'Escape from the bar changes nothing');
    assert.equal(await page.evaluate(() => document.activeElement?.tagName), 'TEXTAREA', 'Escape returns focus to the editor');
    assert.notEqual(escaped.bar, null, 'the bar stays while the selection does');

    // A selection that covers only a line break has no text to highlight, so
    // the treatment stays out of the way instead of floating a bar over nothing.
    await editor.fill(source);
    await editor.focus();
    await page.evaluate(() => document.activeElement.setSelectionRange(9, 10));
    await page.waitForTimeout(300);
    const breakOnly = await page.evaluate(read, host);
    assert.equal(breakOnly.bar, null, 'a line break alone offers no formatting');
    assert.equal(breakOnly.ranges ?? 0, 0, 'a line break alone registers no highlight');

    assert.deepEqual(errors, [], 'no page errors');
  });

  test(engine.name() + ': the live editor formats the selection from the bar and keeps it selected', async t => {
    const { page, errors } = await fixture(t, engine, { signedIn: true, native: true, desktop: true });
    const card = page.locator('.records-list [data-record]').first();
    await card.locator('.record-body').dblclick();
    const editor = card.getByRole('textbox', { name: 'Edit note', exact: true });
    await editor.waitFor();
    await editor.fill(source);
    const host = await editor.evaluateHandle(element => element.closest('.capture-editor'));
    await editor.focus();
    await page.keyboard.press('ControlOrMeta+a');
    await page.waitForTimeout(400);

    const selected = await page.evaluate(read, host);
    assertPainted(selected, 'live selection');
    const liveTint = await tinted(page, selected.field);
    assert.ok(liveTint.count > 100, 'live selection actually paints the highlight (' + describe(liveTint) + ')');
    assert.ok(liveTint.box[2] < selected.field.width - 20, 'the Mac inline selection leaves the empty side of each line clear');
    assert.equal(selected.mirror, null, 'the live editor needs no mirror');

    const bar = page.locator('.writing-format-bar:not([hidden])');
    for (const [kind, tag] of [['bold', 'strong'], ['italic', 'em'], ['strike', 's']]) {
      await editor.focus();
      await page.keyboard.press('ControlOrMeta+a');
      await page.waitForTimeout(150);
      await bar.locator('button[data-writing-format="' + kind + '"]').click();
      await page.waitForTimeout(250);
      const applied = await page.evaluate(read, host);
      assert.ok(applied.html.includes('<' + tag), kind + ' formats the live selection');
      assert.deepEqual(applied.pressed, [kind], kind + ' shows as pressed');
      assert.equal(applied.collapsed, false, kind + ' keeps the selection');
      assert.equal(applied.bar !== null, true, kind + ' keeps the bar');
      await page.keyboard.press('ControlOrMeta+z');
      await page.waitForTimeout(250);
    }

    await editor.focus();
    await page.keyboard.press('ControlOrMeta+a');
    await page.waitForTimeout(150);
    await bar.locator('button[data-writing-format="quote"]').click();
    await page.waitForTimeout(300);
    const quoted = await page.evaluate(read, host);
    assert.ok(quoted.html.includes('<blockquote'), 'quote wraps the live selection');
    assert.equal(quoted.collapsed, false, 'quote keeps the block selected');
    assert.equal(quoted.bar !== null, true, 'quote keeps the bar');
    assert.deepEqual(quoted.pressed, ['quote'], 'quote shows as pressed');

    assert.deepEqual(errors, [], 'no page errors');
  });
}
