import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium, webkit } from 'playwright';
import { fixture } from './helpers/mac-surface.mjs';

for (const engine of [chromium, webkit]) {
  test(`${engine.name()}: Mac shared desktop keeps a long identity at 220px and reads card time to the minute`, async t => {
    const email = 'desktop-audit-long-synthetic-account-name@example.invalid';
    const { page, state, errors } = await fixture(t, engine, { signedIn: true, native: true, openCapture: false, account: { email } });
    state.records = [
      { id: 'timed', version: 2, text: 'Synthetic Mac note with a valid capture time.', createdAt: '2026-10-31T00:15:18Z', captured_at: '2026-10-31T00:15:18Z', synthetic: true, versions: [] },
      { id: 'invalid-time', version: 1, text: 'Synthetic Mac note with an invalid capture time.', createdAt: '2026-10-31T00:15:18Z', captured_at: 'not-a-real-timestamp', synthetic: true, versions: [] },
    ];
    state.recordsRevision = 'reading-density';
    await page.evaluate(next => window.emitSyntheticState(next), state);
    await page.locator('[data-record="timed"]').waitFor();

    const layout = await page.evaluate(() => {
      const sidebar = document.querySelector('.sidebar');
      const footer = document.querySelector('.sidebar-bottom');
      const row = document.querySelector('#accountButton');
      const copy = row.querySelector('.account-row-copy');
      const strong = row.querySelector('strong');
      const status = row.querySelector('.account-row-status');
      const rect = node => { const box = node.getBoundingClientRect(); return { left: box.left, top: box.top, right: box.right, bottom: box.bottom, width: box.width, height: box.height }; };
      const contained = (child, parent) => child.left >= parent.left - 1 && child.right <= parent.right + 1 && child.top >= parent.top - 1 && child.bottom <= parent.bottom + 1;
      const expectedDate = new Date('2026-10-31T00:15:18Z');
      const pad = value => String(value).padStart(2, '0');
      const expectedMinute = expectedDate.getFullYear() + '-' + pad(expectedDate.getMonth() + 1) + '-' + pad(expectedDate.getDate()) + ' ' + pad(expectedDate.getHours()) + ':' + pad(expectedDate.getMinutes());
      const time = document.querySelector('[data-record="timed"] .card-record-time');
      const invalid = document.querySelector('[data-record="invalid-time"] .card-record-time');
      return {
        root: document.querySelector('.common-desktop-root') !== null,
        sidebarWidth: sidebar.getBoundingClientRect().width,
        nameText: strong.textContent,
        nameTitle: strong.getAttribute('title'),
        nameOwnsLine: rect(strong).width >= rect(copy).width - 1,
        nameInsideCopy: contained(rect(strong), rect(copy)),
        nameEllipsis: strong.scrollWidth > strong.clientWidth,
        footerContained: footer.scrollWidth <= footer.clientWidth + 1 && contained(rect(footer), rect(sidebar)),
        statusEmpty: status.textContent === '',
        expectedMinute,
        time: { text: time.textContent, datetime: time.getAttribute('datetime'), title: time.title },
        invalid: { text: invalid.textContent, datetime: invalid.getAttribute('datetime') },
        docOverflow: document.documentElement.scrollWidth > innerWidth + 1,
      };
    });
    assert.equal(layout.root, true);
    assert.equal(layout.sidebarWidth, 220, 'Mac keeps its 220px default sidebar');
    assert.equal(layout.nameText, 'desktop-audit-long-synthetic-account-name');
    assert.equal(layout.nameTitle, email);
    assert.equal(layout.nameOwnsLine, true, 'the name uses the full copy width at 220px');
    assert.equal(layout.nameInsideCopy, true);
    assert.equal(layout.nameEllipsis, true);
    assert.equal(layout.footerContained, true);
    assert.equal(layout.statusEmpty, true);
    assert.equal(layout.docOverflow, false);
    assert.equal(layout.time.text, layout.expectedMinute, 'the reading surface omits seconds');
    assert.match(layout.time.text, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    assert.equal(layout.time.datetime, '2026-10-31T00:15:18Z', 'the exact capture time stays accessible');
    assert.equal(layout.invalid.text, 'Time unavailable');

    state.account.loaded = 1234;
    state.account.total = 9999;
    state.account.syncStatus = 'loading';
    state.recordsRevision = 'reading-density-status';
    await page.evaluate(next => window.emitSyntheticState(next), state);
    await page.locator('#accountButton .account-row-status').filter({ hasText: 'Loading 1,234 of 9,999 notes' }).waitFor();
    const failure = await page.evaluate(() => {
      const footer = document.querySelector('.sidebar-bottom');
      const sidebar = document.querySelector('.sidebar');
      const status = document.querySelector('#accountButton .account-row-status');
      const box = status.getBoundingClientRect();
      return {
        text: status.textContent,
        title: status.title,
        visible: box.width > 0 && box.height > 0,
        clipped: status.scrollWidth > status.clientWidth + 1 || status.scrollHeight > status.clientHeight + 1,
        contained: box.left >= sidebar.getBoundingClientRect().left - 1 && box.right <= sidebar.getBoundingClientRect().right + 1 && box.bottom <= footer.getBoundingClientRect().bottom + 1,
        footerOverflow: footer.scrollWidth <= footer.clientWidth + 1,
        docOverflow: document.documentElement.scrollWidth > innerWidth + 1,
      };
    });
    assert.equal(failure.text, 'Loading 1,234 of 9,999 notes');
    assert.equal(failure.title, 'Loading 1,234 of 9,999 notes');
    assert.equal(failure.visible, true);
    assert.equal(failure.clipped, false, 'loading failure states stay fully readable');
    assert.equal(failure.contained, true);
    assert.equal(failure.footerOverflow, true);
    assert.equal(failure.docOverflow, false);
    assert.deepEqual(errors, []);
  });
}
