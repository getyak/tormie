'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { workspace } = require('./helpers/workspace.cjs');

// Fixtures and byte buffers are synthetic. API routes never contact a provider.
test('empty and whitespace composers stay disabled while meaningful drafts enable their action', async t => {
  const { page, calls } = await workspace(t, { count: 0 });
  assert.equal(await page.locator('#saveCapture').isDisabled(), true, 'empty capture cannot appear saveable');
  assert.equal(await page.locator('#sendButton').isDisabled(), true, 'references alone cannot make an empty message sendable');
  await page.getByLabel('Record text', { exact: true }).fill('  \n ');
  assert.equal(await page.locator('#saveCapture').isDisabled(), true);
  await page.getByLabel('Record text', { exact: true }).fill('Synthetic unsaved words.');
  assert.equal(await page.locator('#saveCapture').isEnabled(), true);
  await page.getByLabel('Record text', { exact: true }).fill('');
  assert.equal(await page.locator('#saveCapture').isDisabled(), true);
  // This exercises the hidden message surface without depending on view-control presentation.
  await page.locator('#chatInput').evaluate(input => { input.value = 'Synthetic message draft.'; input.dispatchEvent(new Event('input', { bubbles: true })); });
  assert.equal(await page.locator('#sendButton').isEnabled(), true);
  await page.locator('#chatInput').evaluate(input => { input.value = '\n  '; input.dispatchEvent(new Event('input', { bubbles: true })); });
  assert.equal(await page.locator('#sendButton').isDisabled(), true);
  assert.equal(calls.filter(call => call.method === 'POST').length, 0, 'draft changes do not save or request a response');
});

test('AI unavailable is an honest optional preference and saving never queues feedback', async t => {
  const { page, calls, records } = await workspace(t, { count: 0, ai: false });
  const preference = page.locator('#askAfterSave');
  assert.equal(await preference.isDisabled(), true);
  assert.equal(await preference.isChecked(), false);
  assert.match(await page.locator('#aiPreferenceNote').innerText(), /unavailable|not configured/i);
  await page.getByLabel('Record text', { exact: true }).fill('Synthetic note without a model.');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByText('Saved to your account.', { exact: true }).first().waitFor();
  assert.equal(records[0].text, 'Synthetic note without a model.');
  assert.equal(calls.filter(call => call.endpoint.endsWith('/feedback')).length, 0);
  assert.equal(await page.locator('#saveCapture').isDisabled(), true, 'a cleared saved draft returns to the empty state');
});

test('selected original files enable Save, show readable size, and remain unsaved until chosen', async t => {
  const { page, calls } = await workspace(t, { count: 0, ai: false, viewport: { width: 320, height: 844 } });
  const filename = 'synthetic-' + 'long-original-name-'.repeat(12) + '.txt';
  await page.locator('#attachmentInput').setInputFiles({ name: filename, mimeType: 'text/plain', buffer: Buffer.alloc(1536, 65) });
  assert.equal(await page.locator('#saveCapture').isEnabled(), true);
  assert.match(await page.locator('#attachmentPreview').innerText(), /1\.5 KB/);
  assert.match(await page.locator('#attachmentPreview').innerText(), /not saved/i);
  assert.equal(await page.locator('#attachmentPreview a').getAttribute('download'), filename);
  assert.equal(await page.locator('#attachmentPreview').evaluate(node => node.scrollWidth <= node.clientWidth), true, 'long filenames wrap at phone width');
  assert.equal(calls.filter(call => call.method === 'POST').length, 0, 'file selection does not upload or save');
  await page.locator('#attachmentPreview').getByRole('button', { name: 'Remove', exact: true }).click();
  assert.equal(await page.locator('#saveCapture').isDisabled(), true, 'removing the last original restores the empty state');
});

async function controlsHarness(t) {
  const fixture = await workspace(t, { count: 0 });
  const { page, context } = fixture;
  await context.route('**/composer-controls-harness', route => route.fulfill({ contentType: 'text/html', body: `<!doctype html><html><body>
    <form id="captureForm"><label for="captureInput">Record text</label><textarea id="captureInput"></textarea><div id="voicePreview" hidden></div><div id="attachmentPreview" hidden></div><input id="attachmentInput" type="file"><div class="capture-controls"><button id="voiceButton" type="button">Record voice</button><button id="addFiles" type="button">Add files</button><label class="ask-option"><input type="checkbox" id="askAfterSave" checked>Brief response to text</label><button id="saveCapture" type="submit">Save</button></div><p id="captureStatus" role="status">Original has not been saved.</p></form>
    <form id="messageForm"><div class="chat-input"><label for="chatInput">Conversation input</label><textarea id="chatInput"></textarea><span id="chatStatus" role="status">Only referenced records accompany a message.</span><button id="sendButton" type="submit">Send</button></div></form>
  </body></html>` }));
  await page.goto(new URL('/composer-controls-harness', page.url()).href);
  await page.evaluate(async () => {
    const { mountComposerControls } = await import('/workspace-composer.mjs');
    window.originalCaptureChildren = [...document.getElementById('captureForm').childNodes];
    window.originalControlChildren = [...document.querySelector('.capture-controls').childNodes];
    window.composerState = { config: { capabilities: { ai: true } }, saving: false, sending: false, transcribing: false };
    window.composerMedia = []; window.composerVoice = null; window.composerRecorder = null;
    window.composer = mountComposerControls({ state: window.composerState, getVoiceBlob: () => window.composerVoice, getRecorder: () => window.composerRecorder, getSelectedMedia: () => window.composerMedia });
  });
  return fixture;
}

test('disposing the card restores every original field and control at its original position', async t => {
  const { page } = await controlsHarness(t);
  await page.getByLabel('Record text', { exact: true }).fill('Synthetic original stays mounted through disposal.');
  await page.locator('#askAfterSave').uncheck();
  await page.evaluate(() => window.composer.dispose());
  assert.equal(await page.evaluate(() => {
    const children = [...document.getElementById('captureForm').childNodes];
    const controls = [...document.querySelector('.capture-controls').childNodes];
    return children.length === window.originalCaptureChildren.length && children.every((node, index) => node === window.originalCaptureChildren[index]) && controls.length === window.originalControlChildren.length && controls.every((node, index) => node === window.originalControlChildren[index]);
  }), true, 'presentation wrappers and position markers are removed while original node order is restored');
  assert.equal(await page.getByLabel('Record text', { exact: true }).inputValue(), 'Synthetic original stays mounted through disposal.');
  assert.equal(await page.locator('#askAfterSave').isChecked(), false, 'disposal retains the explicit preference');
  assert.equal(await page.locator('#addFiles').innerText(), 'Add files');
  assert.equal(await page.locator('.composer-draft-area, .composer-actions, .composer-feedback').count(), 0);
});

test('busy capture blocks Save throughout recording, transcription and durable saving', async t => {
  const { page } = await controlsHarness(t);
  await page.getByLabel('Record text', { exact: true }).fill('Synthetic draft during capture.');
  assert.equal(await page.locator('#saveCapture').isEnabled(), true);
  for (const flag of ['saving', 'transcribing', 'recording']) {
    await page.evaluate(flag => {
      if (flag === 'recording') window.composerRecorder = { state: 'recording' };
      else window.composerState[flag] = true;
      window.composer.update();
    }, flag);
    assert.equal(await page.locator('#saveCapture').isDisabled(), true, `${flag} cannot permit a second save`);
    await page.evaluate(flag => {
      if (flag === 'recording') window.composerRecorder = { state: 'inactive' };
      else window.composerState[flag] = false;
      window.composer.update();
    }, flag);
    assert.equal(await page.locator('#saveCapture').isEnabled(), true, `the existing draft returns after ${flag}`);
  }
  await page.getByLabel('Conversation input', { exact: true }).fill('Synthetic pending message.');
  await page.evaluate(() => { window.composerState.sending = true; window.composer.update(); });
  assert.equal(await page.locator('#sendButton').isDisabled(), true);
  await page.evaluate(() => { window.composerState.sending = false; window.composer.update(); });
  assert.equal(await page.locator('#sendButton').isEnabled(), true);
  assert.equal(await page.locator('#captureStatus').innerText(), 'Original has not been saved.', 'control updates never invent a save outcome');
});

test('an explicit brief-response opt-out survives capability changes and update calls', async t => {
  const { page } = await controlsHarness(t);
  await page.getByLabel('Record text', { exact: true }).fill('Synthetic words with a visible preference.');
  await page.locator('#askAfterSave').uncheck();
  await page.evaluate(() => { window.composerState.config.capabilities.ai = false; window.composer.update(); });
  assert.equal(await page.locator('#askAfterSave').isDisabled(), true);
  assert.equal(await page.locator('#askAfterSave').isChecked(), false);
  await page.evaluate(() => { window.composerState.config.capabilities.ai = true; window.composer.update(); window.composer.update(); });
  assert.equal(await page.locator('#askAfterSave').isEnabled(), true);
  assert.equal(await page.locator('#askAfterSave').isChecked(), false);
  await page.evaluate(() => { window.composerState.saving = true; window.composer.update(); window.composer.dispose(); window.composerState.saving = false; window.composer.update(); });
  await page.getByLabel('Record text', { exact: true }).fill('Synthetic text after disposal.');
  assert.equal(await page.locator('#saveCapture').isDisabled(), true, 'disposed input handlers cannot reenable a control');
});

test('synthetic recording and explicit transcription keep Save disabled until the original is ready', { skip: process.env.TORMIE_TEST_BROWSER === 'webkit' }, async t => {
  const { page, calls } = await workspace(t, { count: 0, voice: true });
  await page.getByRole('button', { name: 'Record voice', exact: true }).click();
  await page.getByRole('button', { name: 'Stop recording', exact: true }).waitFor();
  await page.getByLabel('Record text', { exact: true }).fill('Synthetic words while recording.');
  assert.equal(await page.locator('#saveCapture').isDisabled(), true, 'typing must not make an active recording saveable');
  await page.waitForTimeout(150); // Let the synthetic microphone produce original bytes.
  await page.getByRole('button', { name: 'Stop recording', exact: true }).click();
  await page.locator('#voicePreview .voice-play').waitFor();
  assert.equal(await page.locator('#voicePreview audio[controls]').count(),0);
  assert.equal(await page.locator('#saveCapture').isEnabled(), true);
  assert.equal(calls.filter(call => call.method === 'POST').length, 0, 'capturing audio does not upload it');
  let releaseTranscription;
  const transcriptionGate = new Promise(resolve => { releaseTranscription = resolve; });
  t.after(() => releaseTranscription());
  await page.route('**/api/v1/voice/transcribe', async route => { await transcriptionGate; await route.fallback(); });
  try {
    await page.getByRole('button', { name: 'Create transcript', exact: true }).click();
    await page.getByText('Uploading original audio for transcription…', { exact: true }).waitFor();
    await page.getByLabel('Record text', { exact: true }).fill('Synthetic accompanying words remain unchanged.');
    assert.equal(await page.locator('#saveCapture').isDisabled(), true, 'typing during explicit transcription cannot race a save');
    assert.equal(await page.getByRole('button', { name: 'Discard recording', exact: true }).isDisabled(), true);
    releaseTranscription();
    await page.getByText(/Derived transcript · original audio retained/).waitFor();
    assert.equal(await page.locator('#saveCapture').isEnabled(), true);
    assert.equal(await page.getByLabel('Record text', { exact: true }).inputValue(), 'Synthetic accompanying words remain unchanged.');
    assert.equal(calls.filter(call => call.endpoint === '/records' && call.method === 'POST').length, 0);
  } finally { releaseTranscription(); }
});

test('selected originals cannot be removed while their save or transcription is in progress', async t => {
  const { page } = await controlsHarness(t);
  await page.evaluate(() => {
    window.composerMedia = [{ blob: new Blob(['Synthetic original bytes.']) }];
    const preview = document.getElementById('attachmentPreview');
    preview.hidden = false;
    preview.innerHTML = '<button type="button" data-remove-file="synthetic-original">Remove</button>';
    window.composer.update();
  });
  for (const flag of ['saving', 'transcribing']) {
    await page.evaluate(flag => { window.composerState[flag] = true; window.composer.update(); }, flag);
    assert.equal(await page.locator('[data-remove-file]').isDisabled(), true, `an original being ${flag === 'saving' ? 'saved' : 'transcribed'} remains the displayed selection`);
    await page.evaluate(flag => { window.composerState[flag] = false; window.composer.update(); }, flag);
    assert.equal(await page.locator('[data-remove-file]').isEnabled(), true);
  }
});
