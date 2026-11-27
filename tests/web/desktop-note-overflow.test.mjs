import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium, webkit } from 'playwright';
import { fixture } from '../../apps/macos-prototype/tests/helpers/mac-surface.mjs';

const columns = Array.from({ length: 18 }, (_, index) => 'Column ' + (index + 1));
const row = cells => '| ' + cells.join(' | ') + ' |';
const notes = [
  ['ordinary', Array(8).fill('合成笔记。 A synthetic paragraph. '.repeat(24)).join('\n\n')],
  ['code', '```text\n' + 'x'.repeat(280) + '\n```'],
  ['table', [row(columns), row(columns.map(() => '---')), row(columns.map(() => 'Cell'))].join('\n')],
].map(([id, text], index) => ({
  id,
  text,
  kind: 'text',
  version: 1,
  created_at: new Date(Date.UTC(2026, 10, 27, 5, 10 - index)).toISOString(),
}));

for (const engine of [chromium, webkit]) {
  test(engine.name() + ': Mac Notes keeps horizontal scrolling inside wide Markdown blocks', async t => {
    const { page } = await fixture(t, engine, {
      signedIn: true,
      desktop: true,
      searchPage({ route }) {
        return route.fulfill({ json: { records: notes, next_cursor: null } });
      },
    });
    const feed = page.getByRole('region', { name: 'Saved notes' });
    await feed.locator('[data-record="code"] pre').waitFor();
    await feed.locator('[data-record="table"] .markdown-table').waitFor();

    for (const width of [1126, 760]) {
      await page.setViewportSize({ width, height: 790 });
      const metrics = await feed.evaluate(scroller => {
        const note = scroller.querySelector('[data-record="ordinary"]');
        const text = note.querySelector('.record-body');
        const start = note.getBoundingClientRect().left;
        scroller.scrollLeft = 80;
        const noteShift = note.getBoundingClientRect().left - start;
        const blocks = [...scroller.querySelectorAll('[data-record="code"] pre, [data-record="table"] .markdown-table')];
        return {
          feedWidth: scroller.clientWidth,
          feedScrollWidth: scroller.scrollWidth,
          noteShift,
          textWidth: text.clientWidth,
          textScrollWidth: text.scrollWidth,
          blockScrolls: blocks.map(block => {
            block.scrollLeft = 80;
            return block.scrollWidth > block.clientWidth && block.scrollLeft > 0;
          }),
        };
      });
      assert.equal(metrics.feedScrollWidth, metrics.feedWidth, 'the saved-notes feed fits the viewport');
      assert.equal(metrics.noteShift, 0);
      assert.equal(metrics.textScrollWidth, metrics.textWidth);
      assert.deepEqual(metrics.blockScrolls, [true, true]);
      await feed.evaluate(scroller => {
        scroller.scrollTop = 0;
        // Exercise keyboard paging even if WebKit does not perform its default scroll.
        scroller.addEventListener('keydown', event => event.preventDefault(), { once: true });
      });
      await feed.press('PageDown');
      await page.waitForFunction(() => document.querySelector('#saved-notes').scrollTop > 0);
      await feed.press('PageUp');
      await page.waitForFunction(() => document.querySelector('#saved-notes').scrollTop === 0);
    }
  });
}
