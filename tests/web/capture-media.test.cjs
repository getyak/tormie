'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { readFile, mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { chromium, webkit } = require('playwright');

test('uncertain retranscription keeps its pending identity across reload and rotates only after completion',async t=>{
  const {page,setup}=await fixture(t);
  const keys=await page.evaluate(async()=>{
    await capture.selectFiles([new File(['Exact synthetic audio'],'synthetic.wav',{type:'audio/wav'})]);
    const id=capture.attachments()[0].id;await capture.transcribe(id);const first=calls.at(-1).key;
    failRequest=true;await capture.transcribe(id,{again:true});return {first,pending:calls.at(-1).key};
  });
  await page.reload();await setup();
  const retried=await page.evaluate(async()=>{
    await capture.restore();const id=capture.attachments()[0].id;
    await capture.transcribe(id,{again:true});const retry=calls.at(-1).key;
    await capture.transcribe(id,{again:true});return {retry,next:calls.at(-1).key};
  });
  assert.notEqual(keys.first,keys.pending);
  assert.equal(retried.retry,keys.pending);
  assert.notEqual(retried.next,keys.pending);
});

async function fixture(t) {
  const server = createServer(async (req, res) => {
    if (req.url === '/') return res.writeHead(200, { 'Content-Type': 'text/html' }).end('<!doctype html><html lang="en"><title>Synthetic capture fixture</title><main id="media"></main></html>');
    if (!['/capture-media.mjs', '/workspace-drafts.mjs', '/voice-player.mjs', '/record-text-layer.mjs', '/interface-language.mjs', '/interface-catalog.mjs'].includes(req.url)) return res.writeHead(404).end();
    try { const body = await readFile(join(__dirname, '../../apps/web', req.url.slice(1))); res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(body); }
    catch { res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const profile = await mkdtemp(join(tmpdir(), 'tormie-capture-synthetic-'));
  const engine = process.env.TORMIE_TEST_BROWSER === 'webkit' ? webkit : chromium;
  const context = await engine.launchPersistentContext(profile, { headless: true });
  const page = await context.newPage();
  t.after(async () => { await context.close(); await new Promise(resolve => server.close(resolve)); await rm(profile, { recursive: true, force: true }); });
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  const setup = async () => page.evaluate(async () => {
    const { WorkspaceDrafts } = await import('/workspace-drafts.mjs');
    const { createCaptureMedia } = await import('/capture-media.mjs');
    window.identity = { origin: location.origin, userId: '10000000-0000-4000-8000-000000000001' };
    window.calls = []; window.errors = [];
    window.drafts = new WorkspaceDrafts({ getIdentity: () => window.identity });
    window.capture = createCaptureMedia({ drafts, getIdentity: () => window.identity, onError: e => window.errors.push(e.code), request: async (path, options) => {
      window.calls.push({ path, key: options.idempotencyKey, bytes: options.body instanceof Blob ? [...new Uint8Array(await options.body.arrayBuffer())] : null });
      if (window.requestGate) await window.requestGate;
      if (window.failRequest) throw new Error('Synthetic network loss');
      return { asset: { id: '20000000-0000-4000-8000-000000000001', filename: 'synthetic.wav', mime_type: 'audio/wav' }, transcript: { text: 'Synthetic derived words.', derived: true, provider: 'synthetic' } };
    }});
    window.capture.mount(document.querySelector('#media'));
  });
  await setup();
  return { page, setup };
}

test('real IndexedDB recovers media-only original bytes and stable upload identity after reload', async t => {
  const { page, setup } = await fixture(t);
  const first = await page.evaluate(async () => {
    await capture.selectFiles([new File([new Uint8Array([0, 255, 17, 30])], 'Synthetic original.wav', { type: 'audio/wav' })]);
    return { id: capture.attachments()[0].id, key: capture.attachments()[0].key, calls: calls.length };
  });
  assert.equal(first.calls, 0, 'selection must not invoke network or AI');
  await page.reload(); await setup();
  const restored = await page.evaluate(async () => { await capture.restore(); const a = capture.attachments()[0]; return { id: a.id, key: a.key, bytes: [...new Uint8Array(await a.blob.arrayBuffer())] }; });
  assert.deepEqual(restored, { id: first.id, key: first.key, bytes: [0, 255, 17, 30] });
  await page.getByRole('button', { name: 'Create transcript', exact: true }).click();
  await page.waitForFunction(() => calls.length || errors.length);
  const debug = await page.evaluate(() => ({ calls: calls.length, errors, status: document.querySelector('[role=status]')?.textContent }));
  assert.equal(debug.errors.length, 0, JSON.stringify(debug));
  await page.getByText('Synthetic derived words.', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => calls.length), 1);
  assert.deepEqual(await page.evaluate(async () => [...new Uint8Array(await capture.attachments()[0].blob.arrayBuffer())]), [0, 255, 17, 30]);
});

test('draft records isolate same key by account and service origin without localStorage', async t => {
  const { page } = await fixture(t);
  const result = await page.evaluate(async () => {
    await drafts.save('chat', { text: '', attachments: [{ blob: new Blob(['Synthetic media']), filename: 'synthetic.txt' }] });
    identity = { ...identity, userId: '10000000-0000-4000-8000-000000000002' }; const otherAccount = await drafts.read('chat');
    identity = { ...identity, userId: '10000000-0000-4000-8000-000000000001', origin: 'https://synthetic-other.example.test' }; const otherOrigin = await drafts.read('chat');
    identity = { ...identity, origin: location.origin }; const own = await drafts.read('chat');
    return { otherAccount, otherOrigin, own: await own.attachments[0].blob.text(), local: localStorage.length };
  });
  assert.deepEqual(result, { otherAccount: null, otherOrigin: null, own: 'Synthetic media', local: 0 });
});

test('account switch during pending permission stops stream and cannot adopt recording', async t => {
  const { page } = await fixture(t);
  const result = await page.evaluate(async () => {
    let release,enter; let stops = 0;const entered=new Promise(resolve=>enter=resolve);
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: () => {enter();return new Promise(resolve => { release = resolve; });} } });
    const pending = capture.startRecording();
    await entered;
    identity = { ...identity, userId: '10000000-0000-4000-8000-000000000002' };
    release({ getTracks: () => [{ stop: () => stops++ }] });
    await pending;
    return { stops, count: capture.attachments().length, calls: calls.length };
  });
  assert.deepEqual(result, { stops: 1, count: 0, calls: 0 });
});

test('denied microphone permission exposes recovery and does not claim recording or save', async t => {
  const { page } = await fixture(t);
  await page.evaluate(() => Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => { throw new DOMException('Synthetic denial', 'NotAllowedError'); } } }));
  await page.getByRole('button', { name: 'Record voice', exact: true }).click();
  await page.getByRole('status').filter({ hasText: 'Microphone access was denied.' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Record voice', exact: true }).isEnabled(), true);
  assert.equal(await page.evaluate(() => calls.length), 0);
});

test('failed durable storage retains original in tab and blocks network processing', async t => {
  const { page } = await fixture(t);
  const result = await page.evaluate(async () => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function () { throw new DOMException('Synthetic quota', 'QuotaExceededError'); };
    await capture.selectFiles([new File(['Synthetic original'], 'synthetic.wav', { type: 'audio/wav' })]);
    await capture.transcribe(capture.attachments()[0].id);
    IDBObjectStore.prototype.put = put;
    return { calls: calls.length, body: await capture.attachments()[0].blob.text(), errors };
  });
  assert.equal(result.calls, 0);
  assert.equal(result.body, 'Synthetic original');
  assert.ok(result.errors.includes('draft_storage'));
  await page.getByRole('status').filter({ hasText: 'not saved' }).waitFor();
});

test('lost upload acknowledgement retries exact Blob and stable idempotency key', async t => {
  const { page } = await fixture(t);
  const result = await page.evaluate(async () => {
    await capture.selectFiles([new File(['Synthetic retry'], 'synthetic.txt')]);
    const id = capture.attachments()[0].id;
    failRequest = true; await capture.upload(id); failRequest = false; await capture.upload(id);
    return calls;
  });
  assert.equal(result.length, 2); assert.ok(result[0].key);
  assert.equal(result[0].key, result[1].key); assert.deepEqual(result[0].bytes, result[1].bytes);
});

test('identity change while transcription pending rejects stale derived result and hides old originals', async t => {
  const { page } = await fixture(t);
  const result = await page.evaluate(async () => {
    await capture.selectFiles([new File(['Synthetic old account audio'], 'synthetic.wav', { type: 'audio/wav' })]);
    requestGate = new Promise(resolve => { window.releaseRequest = resolve; });
    const pending = capture.transcribe(capture.attachments()[0].id);
    while (!calls.length) await new Promise(resolve => setTimeout(resolve, 5));
    identity = { ...identity, userId: '10000000-0000-4000-8000-000000000002' };
    releaseRequest(); await pending;
    const result = { count: capture.attachments().length, transcriptVisible: document.body.textContent.includes('Synthetic derived words.') };
    identity = { ...identity, userId: '10000000-0000-4000-8000-000000000001' };
    await capture.restore(); result.recovered = await capture.attachments()[0].blob.text(); return result;
  });
  assert.deepEqual(result, { count: 0, transcriptVisible: false, recovered: 'Synthetic old account audio' });
});

test('cancel during permission revokes authority and stops late stream', async t => {
  const { page } = await fixture(t);
  const result = await page.evaluate(async () => {
    let release,enter; let stopped = 0;const entered=new Promise(resolve=>enter=resolve);
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: () => {enter();return new Promise(resolve => { release = resolve; });} } });
    const pending = capture.startRecording({ video: true });await entered;capture.cancelRecording();
    release({ getTracks: () => [{ stop: () => stopped++ }] }); await pending;
    return { stopped, count: capture.attachments().length };
  });
  assert.deepEqual(result, { stopped: 1, count: 0 });
});

test('host adapter receives account-pinned keys and durable Blob values', async t => {
  const { page } = await fixture(t);
  const result = await page.evaluate(async () => {
    const { WorkspaceDrafts } = await import('/workspace-drafts.mjs'); const values = new Map(); const keys = [];
    const adapter = { read: async k => values.get(k) || null, save: async (k, v) => { keys.push(k); values.set(k, structuredClone(v)); }, remove: async k => values.delete(k) };
    const host = new WorkspaceDrafts({ getIdentity: () => identity, adapter });
    await host.save('capture', { attachments: [{ blob: new Blob(['Synthetic helper bytes']) }] });
    const text = await (await host.read('capture')).attachments[0].blob.text(); await host.remove('capture');
    return { text, key: keys[0], after: await host.read('capture') };
  });
  assert.equal(result.text, 'Synthetic helper bytes'); assert.match(result.key, /10000000-0000-4000-8000-000000000001/); assert.equal(result.after, null);
});

test('saved-audio retranscription retry identity survives component recreation and reload', async t => {
  const { page, setup } = await fixture(t);
  const record = { id: '30000000-0000-4000-8000-000000000001', version: 2, kind: 'audio' };
  const first = await page.evaluate(async record => { failRequest = true; await capture.transcribeSaved(record); return calls[0].key; }, record);
  await page.reload(); await setup();
  const next = await page.evaluate(async record => { await capture.transcribeSaved(record); return calls[0].key; }, record);
  assert.equal(next, first, 'uncertain ASR may not create a new request identity after reload');
});

test('draft adapter rejects old-account asynchronous read after ownership changes', async t => {
  const { page } = await fixture(t);
  const result = await page.evaluate(async () => {
    const { WorkspaceDrafts } = await import('/workspace-drafts.mjs'); let release;
    const host = new WorkspaceDrafts({ getIdentity: () => identity, adapter: { read: () => new Promise(resolve => { release = resolve; }) } });
    const pending = host.read('chat').then(() => 'leaked', error => error.code);
    identity = { ...identity, generation: 2 }; release({ text: 'Synthetic previous context' }); return pending;
  });
  assert.equal(result, 'draft_identity');
});

test('live caption bridge requires explicit opt-in and late captions cannot cross identity', async t => {
  const { page } = await fixture(t);
  await page.evaluate(async () => {
    const { createCaptureMedia } = await import('/capture-media.mjs');
    window.captionEvents = [];
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) } });
    window.MediaRecorder = class {
      static isTypeSupported() { return true; }
      constructor() { this.state = 'inactive'; this.mimeType = 'audio/webm'; }
      start() { this.state = 'recording'; }
      stop() { this.state = 'inactive'; this.ondataavailable({ data: new Blob(['Synthetic captured audio']) }); this.onstop(); }
    };
    capture.dispose();
    capture = createCaptureMedia({ drafts, getIdentity: () => identity, request: async () => { throw new Error('No automatic upload'); }, liveCaptions: { enabled: true, start: async options => { captionEvents.push(options); return { finish() {}, cancel() {} }; } } });
    capture.mount(document.querySelector('#media'));
  });
  const enable = page.getByRole('button', { name: 'Enable live text', exact: true });
  const record = page.getByRole('button', { name: 'Record voice', exact: true });
  const finish = page.getByRole('button', { name: 'Finish recording', exact: true });
  assert.equal(await enable.count(), 0);
  await record.click();
  await enable.waitFor();
  assert.equal(await enable.getAttribute('aria-describedby') !== null, true);
  assert.equal(await page.evaluate(() => captionEvents.length), 0);
  await enable.focus();
  await enable.press('Enter');
  assert.equal(await finish.evaluate(node => node === document.activeElement), true);
  await page.evaluate(() => captionEvents[0].onCaption('Synthetic live preview'));
  await page.getByText('Live text preview · Synthetic live preview', { exact: true }).waitFor();
  await page.evaluate(() => capture.stopRecording());
  assert.equal(await enable.count(), 0);
  await record.click();
  await enable.waitFor();
  assert.equal(await page.evaluate(() => captionEvents.length), 1, 'a new recording requires its own choice');
  await enable.click();
  const result = await page.evaluate(() => {
    identity = { ...identity, generation: 2 }; capture.refreshIdentity();
    captionEvents[1].onCaption('Synthetic late caption');
    return { optedIn: captionEvents.length, aborted: captionEvents.every(event => event.signal.aborted), leaked: document.body.textContent.includes('Synthetic late caption') };
  });
  assert.deepEqual(result, { optedIn: 2, aborted: true, leaked: false });
});

test('real MediaRecorder retains synthetic microphone original locally before any request', async t => {
  const { page } = await fixture(t);
  // Match the real Record button's user activation before generating the synthetic audio source.
  await page.mouse.click(10, 10);
  const result = await page.evaluate(async () => {
    const audio = new AudioContext(); const oscillator = audio.createOscillator(); const sink = audio.createMediaStreamDestination();
    await audio.resume();
    oscillator.connect(sink); oscillator.start();
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => sink.stream } });
    await capture.startRecording();
    await new Promise(resolve => setTimeout(resolve, 450));
    await capture.stopRecording(); oscillator.stop(); await audio.close();
    const attachment = capture.attachments()[0];
    await capture.clear();
    return { size: attachment?.blob.size, durable: attachment?.durable, mime: attachment?.mime, filename:attachment?.filename, calls: calls.length, tracks: sink.stream.getTracks().every(track => track.readyState === 'ended') };
  });
  assert.ok(result.size > 0, 'recording produces original container bytes');
  assert.equal(result.durable, true); assert.match(result.mime, /^audio\/mp4/); assert.match(result.filename,/\.m4a$/); assert.equal(result.calls, 0); assert.equal(result.tracks, true);
});

test('account switch during active recording retains stopped bytes only for the original account', async t => {
  const { page } = await fixture(t);
  const result = await page.evaluate(async () => {
    const audio = new AudioContext(); const oscillator = audio.createOscillator(); const sink = audio.createMediaStreamDestination(); oscillator.connect(sink); oscillator.start();
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => sink.stream } });
    const original = { ...identity }; await capture.startRecording(); await new Promise(resolve => setTimeout(resolve, 450));
    identity = { ...identity, userId: '10000000-0000-4000-8000-000000000002', generation: 2 }; capture.refreshIdentity();
    const hidden = capture.attachments().length;
    const originalDrafts = drafts.forIdentity(original);
    let saved;
    for (let attempt = 0; attempt < 100; attempt++) { saved = await originalDrafts.read('capture-media'); if (saved?.attachments?.length) break; await new Promise(resolve => setTimeout(resolve, 20)); }
    oscillator.stop(); await audio.close();
    const newOwner = await drafts.read('capture-media');
    identity = original; await capture.restore();
    return { hidden, newOwner, restored: capture.attachments()[0]?.blob.size || 0, calls: calls.length };
  });
  assert.equal(result.hidden, 0); assert.equal(result.newOwner, null); assert.ok(result.restored > 0); assert.equal(result.calls, 0);
});

test('Mac workspace changes cannot reuse a local draft while session generations can recover it', async t => {
  const { page } = await fixture(t);
  const result = await page.evaluate(async () => {
    identity = { ...identity, workspaceKey: 'synthetic-workspace-a' };
    await drafts.save('chat', { text: 'Synthetic account draft' });
    identity = { ...identity, generation: 2 }; const own = await drafts.read('chat');
    identity = { ...identity, workspaceKey: 'synthetic-workspace-b' }; const other = await drafts.read('chat');
    return { own: own.text, other };
  });
  assert.deepEqual(result, { own: 'Synthetic account draft', other: null });
});

test('shared live-caption bridge sends bounded 16kHz PCM and rejects late derived previews', async t => {
  const { page } = await fixture(t);
  await page.evaluate(() => {
    const start = document.createElement('button'); start.textContent = 'Start synthetic live text';
    start.onclick = async () => {
      try {
        const { createLiveCaptionBridge } = await import('/capture-media.mjs');
        const source = new AudioContext(); const oscillator = source.createOscillator(); const sink = source.createMediaStreamDestination(); oscillator.connect(sink); oscillator.start(); await source.resume();
        const frames = []; const previews = []; let onEvent; let finished = 0; let cancelled = 0;
        const bridge = createLiveCaptionBridge({ connect: async options => { onEvent = options.onEvent; queueMicrotask(() => onEvent({ type: 'ready' })); return { sendPCM: bytes => frames.push(bytes.byteLength), finish: () => finished++, cancel: () => cancelled++ }; } });
        const session = await bridge.start({ stream: sink.stream, identity, signal: new AbortController().signal, onCaption: text => previews.push(text), onError() {} });
        for (let attempt = 0; attempt < 100 && !frames.length; attempt++) await new Promise(resolve => setTimeout(resolve, 20));
        onEvent({ type: 'caption', text: 'Synthetic live derived preview' }); await session.finish(); onEvent({ type: 'caption', text: 'Synthetic stale preview' });
        oscillator.stop(); sink.stream.getTracks().forEach(track => track.stop()); await source.close();
        window.pcmResult = { frames, previews, finished, cancelled };
      } catch (error) { window.pcmResult = { error: error.message }; }
    }; document.body.append(start);
  });
  await page.getByRole('button', { name: 'Start synthetic live text', exact: true }).click();
  await page.waitForFunction(() => window.pcmResult);
  const result = await page.evaluate(() => pcmResult);
  assert.equal(result.error, undefined); assert.ok(result.frames.length > 0); assert.ok(result.frames.every(size => size === 6400));
  assert.deepEqual(result.previews, ['Synthetic live derived preview']); assert.equal(result.finished, 1);
});

test('recording format falls back only when AAC is unavailable and never changes a chosen original',async t=>{
 const{page}=await fixture(t);const result=await page.evaluate(async()=>{const{recordingMimeType}=await import('/capture-media.mjs');const Original=window.MediaRecorder;try{window.MediaRecorder=class{static isTypeSupported(type){return type==='audio/webm;codecs=opus';}};const fallback=recordingMimeType();await capture.selectFiles([new File(['Synthetic legacy bytes'],'original.webm',{type:'audio/webm'})]);const chosen=capture.attachments()[0];return{fallback,mime:chosen.mime,filename:chosen.filename,bytes:await chosen.blob.text(),calls:calls.length};}finally{window.MediaRecorder=Original;}});assert.deepEqual(result,{fallback:'audio/webm;codecs=opus',mime:'audio/webm',filename:'original.webm',bytes:'Synthetic legacy bytes',calls:0});
});

test('clipboard image immediately renders a local preview and remains removable without uploading', async t => {
  const { page } = await fixture(t);
  const result = await page.evaluate(async () => {
    const composer = document.createElement('textarea'); composer.value = 'Synthetic unsent caption'; document.body.append(composer); capture.bindInput(composer);
    const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1sAAAAASUVORK5CYII='), c => c.charCodeAt(0));
    const clipboard = new DataTransfer(); clipboard.items.add(new File([png], 'Synthetic clipboard.png', { type: 'image/png' }));
    const event = new ClipboardEvent('paste', { clipboardData: clipboard, bubbles: true, cancelable: true }); composer.dispatchEvent(event);
    const preview = document.querySelector('#media img');
    const immediate = { image: !!preview, local: preview?.src.startsWith('blob:'), durable: capture.attachments()[0]?.durable, prevented: event.defaultPrevented };
    await capture.settle(); await preview.decode();
    const original = capture.attachments()[0];
    return { immediate, decoded: preview.naturalWidth, caption: composer.value, bytes: [...new Uint8Array(await original.blob.arrayBuffer())], expectedBytes: [...png], mime: original.mime, filename: original.filename, calls: calls.length };
  });
  assert.deepEqual(result.immediate, { image: true, local: true, durable: false, prevented: true });
  assert.equal(result.decoded, 1); assert.equal(result.caption, 'Synthetic unsent caption');
  assert.deepEqual(result.bytes, result.expectedBytes); assert.equal(result.mime, 'image/png'); assert.equal(result.filename, 'Synthetic clipboard.png'); assert.equal(result.calls, 0);
  await page.getByRole('button', { name: 'Remove Synthetic clipboard.png', exact: true }).click();
  await page.waitForFunction(() => capture.attachments().length === 0);
  assert.equal(await page.locator('#media img').count(), 0);
  assert.equal(await page.evaluate(() => calls.length), 0);
});

test('composer drop preserves file order and composition and text paste remain native', async t => {
  const { page } = await fixture(t);
  const result = await page.evaluate(async () => {
    const composer = document.createElement('textarea'); composer.value = 'Synthetic text'; document.body.append(composer); capture.bindInput(composer);
    const files = new DataTransfer(); files.items.add(new File(['Synthetic first original'], 'Synthetic first.png', { type: 'image/png' })); files.items.add(new File(['Synthetic second original'], 'Synthetic second.png', { type: 'image/png' }));
    composer.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    const composing = new ClipboardEvent('paste', { clipboardData: files, bubbles: true, cancelable: true }); composer.dispatchEvent(composing);
    const countWhileComposing = capture.attachments().length;
    composer.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    const text = new DataTransfer(); text.setData('text/plain', '中文、code and email@example.test');
    const plain = new ClipboardEvent('paste', { clipboardData: text, bubbles: true, cancelable: true }); composer.dispatchEvent(plain);
    const drop = new DragEvent('drop', { dataTransfer: files, bubbles: true, cancelable: true }); composer.dispatchEvent(drop);
    await capture.settle();
    return { countWhileComposing, composingPrevented: composing.defaultPrevented, textPrevented: plain.defaultPrevented, dropPrevented: drop.defaultPrevented, names: capture.attachments().map(item => item.filename), calls: calls.length };
  });
  assert.deepEqual(result, { countWhileComposing: 0, composingPrevented: false, textPrevented: false, dropPrevented: true, names: ['Synthetic first.png', 'Synthetic second.png'], calls: 0 });
});
