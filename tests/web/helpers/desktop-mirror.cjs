'use strict';
// Shared synthetic desktop scenarios for Web (Chromium/WebKit) and the Mac
// renderer. Inputs and user-visible assertions live here so an engine cannot
// silently drift from the shared desktop contract. Visual baselines stay
// outside Git under .local/parity, separated by browser engine.
const assert = require('node:assert/strict');
const { mkdir, readFile, writeFile } = require('node:fs/promises');
const path = require('node:path');
const sharp = require('sharp');

const scenario = {
  note: {
    id: 'mirror-note',
    text: 'Synthetic mirror note: 咖啡馆 2026-11-10.',
    edited: 'Synthetic mirror edit: 茶馆 exact.',
    query: '咖啡馆',
    capturedAt: '2026-11-10T01:00:00Z',
  },
  other: {
    id: 'mirror-other',
    text: 'Synthetic unrelated note in the same account.',
    capturedAt: '2026-11-09T01:00:00Z',
  },
};

const visualRoot = path.resolve(process.env.TORMIE_PARITY_EVIDENCE_DIR || '.local/parity', 'desktop-mirror');

async function rawPixels(buffer) {
  return sharp(buffer).removeAlpha().raw().toBuffer({ resolveWithObject: true });
}

async function captureVisualBaseline(page, { engine, host, state }, locator) {
  const directory = path.join(visualRoot, engine);
  await mkdir(directory, { recursive: true });
  const baselinePath = path.join(directory, host + '-' + state + '.png');
  const currentPath = path.join(directory, host + '-' + state + '-current.png');
  const target = locator || page.locator('.records-pane');
  await target.waitFor();
  const image = await target.screenshot({ animations: 'disabled' });
  await writeFile(currentPath, image);
  let baseline;
  try { baseline = await readFile(baselinePath); } catch {}
  if (!baseline || process.env.TORMIE_UPDATE_VISUAL_BASELINES === '1') {
    await writeFile(baselinePath, image);
    return { baselinePath, created: !baseline, ratio: 0 };
  }
  const [expected, actual] = await Promise.all([rawPixels(baseline), rawPixels(image)]);
  assert.equal(actual.info.width, expected.info.width, engine + ' ' + host + ' ' + state + ' visual baseline width changed');
  assert.equal(actual.info.height, expected.info.height, engine + ' ' + host + ' ' + state + ' visual baseline height changed');
  const pixels = actual.info.width * actual.info.height;
  let changed = 0;
  for (let at = 0; at < actual.data.length; at += actual.info.channels) {
    if (Math.max(
      Math.abs(actual.data[at] - expected.data[at]),
      Math.abs(actual.data[at + 1] - expected.data[at + 1]),
      Math.abs(actual.data[at + 2] - expected.data[at + 2])
    ) > 16) changed++;
  }
  const ratio = changed / pixels;
  assert.ok(ratio < 0.004,
    engine + ' ' + host + ' ' + state + ' differs from the per-engine visual baseline (' +
    (ratio * 100).toFixed(2) + '%). Review ' + currentPath + ' and set TORMIE_UPDATE_VISUAL_BASELINES=1 to refresh.');
  return { baselinePath, created: false, ratio };
}

const serviceWrites = calls => calls.filter(call => {
  const method = String(call.method || 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return false;
  return !['/api/client-drafts', '/api/records/view'].includes(call.path || call.endpoint || '');
});

function assertReadVisible(snapshot) {
  assert.equal(snapshot.cardCount, 1, 'one synthetic note is visible');
  assert.equal(snapshot.text, scenario.note.text, 'the note shows its exact original text');
  assert.equal(snapshot.tabindex, '0', 'the note card is keyboard focusable');
  assert.equal(snapshot.focused, true, 'focus lands on the note card');
  assert.equal(snapshot.serviceWrites, 0, 'reading and focusing the note performs no service writes');
}

function assertSearchVisible(snapshot) {
  assert.deepEqual(snapshot.visibleTexts, [scenario.note.text], 'search shows only the matching note');
  assert.equal(snapshot.focused, true, 'the search field keeps keyboard focus');
  assert.equal(snapshot.serviceWrites, 0, 'searching performs no service writes');
}

function assertSearchRestored(snapshot) {
  assert.equal(snapshot.visibleTexts.length, 2, 'clearing search restores both synthetic notes');
  assert.ok(snapshot.visibleTexts.includes(scenario.note.text), 'the scenario note returns after clearing search');
  assert.equal(snapshot.serviceWrites, 0, 'clearing search performs no service writes');
}

function assertEdited(snapshot) {
  assert.equal(snapshot.editorFocused, true, 'the inline editor receives keyboard focus');
  assert.equal(snapshot.serviceWrites, 1, 'explicit edit saves exactly once');
  assert.equal(snapshot.write.text, scenario.note.edited, 'the saved edit keeps exact text');
  assert.equal(snapshot.write.expectedVersion, 1, 'the edit targets the original version');
  assert.equal(snapshot.text, scenario.note.edited, 'the card shows the saved edit');
  assert.equal(snapshot.version, 2, 'the note advances to version 2');
  assert.equal(snapshot.originalVersion, 1, 'version 1 remains retained');
  assert.equal(snapshot.originalText, scenario.note.text, 'the original text is preserved');
}

module.exports = {
  scenario,
  visualRoot,
  captureVisualBaseline,
  serviceWrites,
  assertReadVisible,
  assertSearchVisible,
  assertSearchRestored,
  assertEdited,
};
