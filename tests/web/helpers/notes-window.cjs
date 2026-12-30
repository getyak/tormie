'use strict';
const assert = require('node:assert/strict');

const noteIDs = page => page.locator('#saved-notes [data-record]').evaluateAll(nodes => nodes.map(node => node.dataset.record));

// Follow the last rendered row into the next window. Verify every overlapping
// ID, including when the caller already read a page before a delayed refresh.
async function readThrough(page, count, previous = []) {
  const ids = [...previous];
  const cards = page.locator('#saved-notes [data-record]');
  while (ids.length < count) {
    const batch = await noteIDs(page);
    const start = ids.length ? ids.indexOf(batch[0]) : 0;
    assert.ok(start >= 0, 'the next viewport overlaps the previous one');
    assert.deepEqual(batch.slice(0, ids.length - start), ids.slice(start));
    ids.push(...batch.slice(ids.length - start));
    if (ids.length >= count) break;
    await cards.last().evaluate(node => node.scrollIntoView({block:'start'}));
    await page.waitForFunction(last => {
      const nodes = document.querySelectorAll('#saved-notes [data-record]');
      return nodes.length && nodes[nodes.length-1].dataset.record !== last;
    }, batch.at(-1));
  }
  return ids;
}

// Offscreen records count towards the result set even without a live card.
const waitForRange = (page, count, first) => page.waitForFunction(({ count, first }) => {
  const items = document.querySelectorAll('#saved-notes [data-note-card-list] > :is([data-record],[data-note-gap])');
  return (!first || items[0]?.dataset.record === first) && Array.from(items).reduce((total, item) =>
    total + (item.dataset.record ? 1 : Number(item.dataset.end) - Number(item.dataset.noteGap)), 0) === count;
}, { count, first });

module.exports = { noteIDs, readThrough, waitForRange };
