'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { workspace } = require('./helpers/workspace.cjs');

test('T-11 new attempts win tied callbacks and Undo clears the previous lifecycle', async () => {
  const {mergeRecordProgress, visibleVoiceJob} = await import('../../apps/web/record-text-layer.mjs');
  const t = '2026-12-25T06:10:00.000Z', later = '2026-12-25T06:11:00.000Z';
  const first={id:'A',record_id:'note',expected_version:2,attempt:1,status:'failed',updated_at:later};
  const second={...first,id:'B',attempt:2,status:'processing',updated_at:t};
  const note={id:'note',version:2,text:'Synthetic',updated_at:t};
  const a={...note,voice_processing:first}, b={...note,voice_processing:second};
  assert.equal(mergeRecordProgress(b,a).voice_processing.id,'B');
  assert.equal(mergeRecordProgress(a,b).voice_processing.id,'B');
  const done={...note,voice_processing:{...second,status:'complete'}};
  for(const stale of ['queued','processing','needs_review']){
    const old={...note,voice_processing:{...second,status:stale,updated_at:later}};
    assert.equal(mergeRecordProgress(done,old).voice_processing.status,'complete');
  }
  assert.equal(mergeRecordProgress(b,note).voice_processing.id,'B');
  const restored={...note,updated_at:later};
  assert.equal(mergeRecordProgress(b,restored).voice_processing,undefined);
  assert.equal(mergeRecordProgress(restored,b).voice_processing,undefined);
  assert.equal(mergeRecordProgress({...note,version:3,text:'Corrected'},done).text,'Corrected');
  assert.equal(visibleVoiceJob({...a,version:3}),undefined);
  assert.equal(visibleVoiceJob(a).id,'A');
  const queued={...note,voice_processing:{...second,status:'queued',updated_at:later}};
  assert.equal(mergeRecordProgress(b,queued).voice_processing.status,'queued','Provider busy can legitimately restart the queue');
  assert.equal(mergeRecordProgress(queued,b).voice_processing.status,'queued');
  assert.equal(mergeRecordProgress(done,queued).voice_processing.status,'complete');
  const photo={...a,version:3,text:'',voice_processing:{...first,asset_id:'sound'},
    assets:[{id:'sound',mime_type:'audio/wav'},{id:'image',mime_type:'image/jpeg'}]};
  assert.equal(visibleVoiceJob(photo)?.id,'A','Adding a photo does not replace a missing caption');
  assert.equal(visibleVoiceJob({...photo,assets:[{id:'another',mime_type:'audio/wav'}]}),undefined);
  assert.equal(visibleVoiceJob({...photo,text:'Boarding the train'}),undefined);
  assert.equal(mergeRecordProgress(b,{...note,id:'other'}).voice_processing,undefined);
});


const cases = [
  ['missing layer', { source: 'ios', transcript: { derived: true, text: 'Synthetic legacy words.' } }, true],
  ['null layer', { source: 'ios', text_layer: null, transcript: { derived: true, text: 'Synthetic legacy words.' } }, true],
  ['empty layer', { source: 'ios', text_layer: '', transcript: { derived: true, text: 'Synthetic legacy words.' } }, true],
  ['explicit derived', { source: 'ios', text_layer: 'derived_transcript', transcript: { derived: true, text: 'Synthetic legacy words.' } }, true],
  ['explicit original', { source: 'ios', text_layer: 'original_text', transcript: { derived: true, text: 'Synthetic attached words.' } }, false],
  ['malformed layer', { source: 'ios', text_layer: 'derived_transcript\u0000suffix', transcript: { derived: true, text: 'Synthetic attached words.' } }, false],
  ['plain text', { source: 'web' }, false],
];

test('Web sharing and reading follow the shared layer rule for legacy, explicit and malformed records', async t => {
  const fixture = await workspace(t, { count: 0 });
  const { context } = fixture;
  const origin = new URL(fixture.page.url()).origin;
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(async () => { await page.close(); assert.deepEqual(errors, []); });
  await page.route('**/share-core.mjs', route => route.fulfill({ contentType: 'text/javascript', body: `
    export function noteDocument(body, options = {}) {
      (window.__sharedNotes ||= []).push({ body, options });
      return { kind: 'note', title: options.derived ? 'Derived transcript' : 'Note', derived: options.derived, blocks: [{ text: body, images: [] }], tags: [] };
    }
    export function conversationDocument() { return { kind: 'conversation', title: 'Conversation', blocks: [] }; }
  ` }));
  await page.route('**/share-studio.mjs', route => route.fulfill({ contentType: 'text/javascript', body: `
    export function openShareStudio() { return { dispose() {} }; }
    export function readShareImage() { return Promise.resolve(null); }
  ` }));
  await page.goto(origin + '/');
  const result = await page.evaluate(async ({ cases }) => {
    const { createBrowserWorkspaceHost } = await import('/browser-workspace-host.mjs');
    const { readableNoteText, searchableNoteBody, recordBodyLayer } = await import('/record-text-layer.mjs');
    const state = { user: { id: 'synthetic-owner' }, epoch: 1, config: {} };
    const host = createBrowserWorkspaceHost({ getState: () => state, request: async () => ({}) });
    const body = 'Synthetic words 去 北 京 看 展 览。';
    const records = cases.map(([label, meta]) => ({ id: 'record-' + label.replaceAll(' ', '-'), text: body, kind: 'audio', meta: { ...meta, ...(meta.transcript ? { transcript: { ...meta.transcript, text: body } } : {}) } }));
    for (const record of records) host.shareNote(record);
    await host.dispose();
    return {
      shared: window.__sharedNotes.map(note => ({ body: note.body, derived: note.options.derived })),
      layers: records.map(record => recordBodyLayer(record)),
      readable: records.map(record => readableNoteText(record)),
      searchable: records.map(record => searchableNoteBody(record)),
    };
  }, { cases });
  assert.deepEqual(result.shared.map(note => note.derived), cases.map(entry => entry[2]));
  assert.ok(result.shared.every(note => note.body === 'Synthetic words 去 北 京 看 展 览。'));
  assert.deepEqual(result.shared.map(note => note.body), cases.map(() => 'Synthetic words 去 北 京 看 展 览。'));
  assert.deepEqual(result.layers, cases.map(entry => entry[2] ? 'derived_transcript' : 'original_text'));
  assert.equal(result.readable[1], 'Synthetic words 去北京看展览。');
  assert.equal(result.readable[2], 'Synthetic words 去北京看展览。');
  assert.equal(result.readable[5], 'Synthetic words 去 北 京 看 展 览。');
  assert.equal(result.searchable[1], 'Synthetic words 去北京看展览。');
  assert.equal(result.searchable[3], 'Synthetic words 去北京看展览。');
  assert.equal(result.searchable[5], 'Synthetic words 去 北 京 看 展 览。');
});
