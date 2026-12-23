import { spokenParagraphs } from './record-text-layer.mjs';
import { WorkspaceDrafts, workspaceIdentity, identityKey } from './workspace-drafts.mjs';
import { createVoicePlayer, pauseVoicePlayback } from './voice-player.mjs';

const draftKept = 'Draft kept on this device · not sent.';
const draftRecovered = 'Recovered original draft on this device · not sent.';
const originalKeeping = 'Keeping original files on this device…';
const recordingCancelled = 'Recording cancelled.';

const id = () => crypto.randomUUID();
const stopTracks = stream => { for (const track of stream?.getTracks?.() || []) track.stop(); };
const problem = (code, message) => Object.assign(new Error(message), { code });
const safeAsset = asset => asset?.id ? Object.fromEntries(['id', 'filename', 'mime_type', 'size_bytes', 'url', 'sha256', 'created_at'].filter(key => asset[key] !== undefined).map(key => [key, asset[key]])) : null;
const mediaType = mime => mime.startsWith('video/') ? 'video' : mime.startsWith('audio/') ? 'audio' : mime.startsWith('image/') ? 'image' : 'file';
const hex = bytes => [...new Uint8Array(bytes)].map(value => value.toString(16).padStart(2, '0')).join('');

function transferredFiles(data) {
  // Safari may expose a clipboard image only through DataTransfer.items.
  // Prefer the file list when both exist; they describe the same originals.
  const files = Array.from(data?.files || []);
  return files.length ? files : Array.from(data?.items || []).filter(item => item.kind === 'file').map(item => item.getAsFile?.()).filter(Boolean);
}

function weChatImageReference(value) {
  if (typeof value !== 'string' || value.length > 4096 || /[\r\n\0]/.test(value)) return '';
  let path = value;
  if (value.startsWith('file://')) {
    try {
      const url = new URL(value);
      if (url.host || url.username || url.password || url.search || url.hash) return '';
      path = decodeURIComponent(url.pathname);
    } catch { return ''; }
  }
  return /^\/Users\/[^/]+\/Library\/Containers\/com\.tencent\.xinWeChat\/Data\/Documents\/xwechat_files\/[^/]+\/temp\/RWTemp\/.+\.(?:jpe?g|png|gif|webp|heic|heif|tiff?|bmp|avif)$/i.test(path) ? value : '';
}

function relayRichCaption(event) {
  const target = event.target, editor = target?.closest?.('[contenteditable="true"]');
  const document = editor?.ownerDocument, view = document?.defaultView;
  if (!editor || !view?.DataTransfer || !view?.ClipboardEvent) return false;
  const original = event.clipboardData, plain = original?.getData('text/plain') || '', html = original?.getData('text/html') || '';
  if (!plain && !html) return false;
  // Template contents stay inert: parsing a duplicate image must not fetch it.
  // Its bytes already belong to the retained files; keep the caption's markup,
  // image alt text and ordinary links for the editor's normal paste pipeline.
  const template = document.createElement('template'); template.innerHTML = html;
  for (const image of template.content.querySelectorAll('img, image')) image.replaceWith(document.createTextNode(image.getAttribute('alt') || ''));
  for (const picture of template.content.querySelectorAll('picture')) {
    picture.querySelectorAll('source').forEach(source => source.remove());
    picture.replaceWith(...picture.childNodes);
  }
  const caption = template.innerHTML, text = plain || template.content.textContent || '';
  event.preventDefault(); event.stopPropagation();
  if (!caption && !text) return true;
  const data = new view.DataTransfer();
  data.setData('text/plain', text); if (caption) data.setData('text/html', caption);
  const paste = new view.ClipboardEvent('paste', {clipboardData:data, bubbles:true, cancelable:true});
  target.dispatchEvent(paste);
  // Plain contenteditable hosts have no script-driven paste handler. Preserve
  // their text and undo history; textareas retain their native original event.
  if (!paste.defaultPrevented && text) document.execCommand('insertText', false, text);
  return true;
}

/** Original bytes live in drafts before any upload/explicit processing.
 * request is a current-account pinned transport accepting Blob bodies, an
 * AbortSignal, expectedUserID and stable idempotencyKey. No credential URLs.
 * liveCaptions.start is an authenticated HOST bridge, never a raw browser WS.
 * It receives the active stream and must send 16kHz mono signed PCM, not blobs.
 */
// A file picker, an imported file or device-only preview cannot opt into
// new-note review. Only the recorder marks its own cloud transcription.
export function reviewableVoiceNote(items) {
  return items.length > 0 && items.every(item => item.mime?.startsWith('audio/') &&
    item.automaticTranscription === true && !item.devicePreview &&
    (item.transcriptionRequested || (item.transcript?.stream && item.transcript.text?.trim())));
}
export function recordingMimeType({video=false}={}) {
  const candidates=video?['video/webm;codecs=vp8,opus','video/mp4','video/webm']:['audio/mp4;codecs=mp4a.40.2','audio/mp4','audio/webm;codecs=opus','audio/webm'];
  return candidates.find(type=>globalThis.MediaRecorder?.isTypeSupported?.(type));
}

export function createCaptureMedia({ request, getIdentity, onChange = () => {}, onError = () => {}, drafts, draftKey = 'capture-media', liveCaptions = null, exportFile, deferTranscription = false, compact = false, chatAttachment = null, attachmentTile = null, toolbar = null, readPastedImage = null, captureVoice = null } = {}) {
  if (typeof request !== 'function' || typeof getIdentity !== 'function') throw new TypeError('Capture requires an account request and identity.');
  drafts ||= new WorkspaceDrafts({ getIdentity });
  let identity = workspaceIdentity(getIdentity()), epoch = 0, disposed = false;
  let items = [], root = null, unbindRoot = null, status = '', recording = null, permission = null;
  let persistQueue = Promise.resolve(), caption = '', directClip = null;
  const liveCaptionDescription = 'capture-live-caption-' + id();
  const jobs = new Map(), urls = new Map(), savedTranscriptKeys = new Map(), audioRows = new Map();
  const chat = !!chatAttachment, renderTile = chatAttachment || attachmentTile;
  const macVoice = !!(toolbar?.mac || captureVoice?.mac);
  const noteWriter = !!captureVoice?.finishNote;
  const tiles = new Map();
  let originalList = null, chatControls = null;
  const handledTransfers = new WeakSet(), inputBindings = new Set();
  const owner = () => workspaceIdentity(getIdentity());
  const current = (bound, generation = epoch) => !disposed && generation === epoch && identityKey(bound) === identityKey(owner());
  let mediaIssue = null;
  function emit() {
    if (mediaIssue?.message !== status) mediaIssue = null;
    render();
    onChange(attachments(), { status, failed: !!mediaIssue, recording: !!recording, finalizing: finishingClips.size > 0, paused: !!recording?.pausedAt,
      pendingPermission: !!permission, pendingPaste: pendingPastes.size > 0 || finishingClips.size > 0, caption, identity });
  }
  function fail(error) {
    if (disposed) return;
    status = error.message || 'This action did not complete. Original files are retained.';
    mediaIssue = { code: error.code, message: status };
    onError(error);
    emit();
  }
  function dismissSelectionError() {
    if (!['capture_empty', 'capture_limit'].includes(mediaIssue?.code)) return;
    status = '';
    emit();
  }
  function releaseOriginal(id) {
    tiles.get(id)?.close();
    tiles.delete(id);
    audioRows.get(id)?.player.dispose();
    audioRows.delete(id);
    if (urls.has(id)) URL.revokeObjectURL(urls.get(id));
    urls.delete(id);
  }
  function revokeURLs() { for (const id of urls.keys()) releaseOriginal(id); }
  function abortJobs() { for (const job of jobs.values()) job.abort(); jobs.clear(); }
  function refreshIdentity() {
    const next = owner();
    if (identityKey(next) === identityKey(identity)) return !!next && !disposed;
    epoch++; endVoiceHold(); pendingPastes.clear(); finishingClips.clear(); directClip = null; cancelPermission(); abortJobs(); cancelActiveRecording(true); revokeURLs();
    items = []; savedTranscriptKeys.clear(); identity = next; caption = ''; status = ''; emit();
    return !!next && !disposed;
  }
  function attachments() { refreshIdentity(); return items.map(item => ({ ...item })); }
  function pinnedDrafts(bound) { return drafts.forIdentity?.(bound) || drafts; }
  async function persist(bound = identity, snapshot = items.map(item => ({ ...item }))) {
    const generation = epoch;
    const storage = pinnedDrafts(bound);
    const task = persistQueue.catch(() => {}).then(async () => {
      if (!bound) throw problem('draft_identity', 'Sign in before retaining an original.');
      if (!current(bound, generation)) throw problem('draft_identity', 'The account changed. The previous draft stays with its account.');
      await storage.save(draftKey, { version: 1, key: id(), attachments: snapshot, updatedAt: new Date().toISOString() });
      if (!current(bound, generation)) throw problem('draft_identity', 'The account changed. Reopen the original account to recover its draft.');
      for (const item of items) if (snapshot.some(saved => saved.id === item.id)) item.durable = true;
    });
    persistQueue = task;
    await task;
  }
  const selecting=new Set(), pendingPastes=new Set(), finishingClips=new Set();
  function selectFiles(files, voice = null) {
    const task=retainFiles(files, voice);selecting.add(task);
    return task.finally(()=>selecting.delete(task));
  }
  async function settle(){await Promise.all([...selecting, ...pendingPastes]);await persistQueue;}
  async function retainFiles(files, voice) {
    if (!refreshIdentity()) return fail(problem('draft_identity', 'Sign in before selecting original files.'));
    const bound = identity, generation = epoch;
    const selected = Array.from(files || []);
    if (items.length + selected.length + (recording ? 1 : 0) > 20) return fail(problem('capture_limit', 'Choose at most 20 original files. Your existing selection is retained.'));
    const additions = [];
    try {
      for (const file of selected) {
        if (!(file instanceof Blob) || !file.size) throw problem('capture_empty', 'This file is empty. Choose another original.');
        // A local immutable preview appears before copying or retaining bytes.
        // No conversion, upload or processing is implied by selecting a file.
        const blob = new Blob([file], { type: file.type || 'application/octet-stream' });
        additions.push({ id: id(), key: id(), transcriptionKey: id(), filename: String(file.name || 'original').slice(0, 512), mime: blob.type, blob, durable: false, asset: null, transcript: null, ...voice });
      }
      if (!current(bound, generation)) { refreshIdentity(); return; }
      items.push(...additions); status = originalKeeping; emit();
      for (const [index, item] of additions.entries()) {
        // Materialize picker/clipboard-backed bytes before persistent WebKit
        // storage can outlive their temporary handles. Removal stays immediate.
        if (!items.includes(item)) continue;
        const bytes = await selected[index].arrayBuffer();
        const sha256 = hex(await crypto.subtle.digest('SHA-256', bytes));
        if (current(bound, generation) && items.includes(item)) {
          item.blob = new Blob([bytes], { type: item.mime }); item.sha256 = sha256;
        }
      }
      if (!current(bound, generation)) { refreshIdentity(); return; }
      await persist();
      if (current(bound, generation)) { status = items.length ? draftKept : ''; emit(); }
    } catch (error) { if (current(bound, generation)) fail(error); else refreshIdentity(); }
  }
  function receiveTransfer(event, data, preserveText = false) {
    if (!event || disposed || event.defaultPrevented || event.isComposing || handledTransfers.has(event)) return false;
    const files = transferredFiles(data);
    if (!files.length) return false;
    handledTransfers.add(event);
    // Let the native editor retain a mixed clipboard's text. Ordinary text,
    // rich text and image URLs are never rewritten or fetched by this helper.
    if (!preserveText || !(data.getData?.('text/plain') || data.getData?.('text/html'))) event.preventDefault();
    selectFiles(files);
    return true;
  }
  function handlePaste(event) {
    if (!event || disposed || event.defaultPrevented || event.isComposing || handledTransfers.has(event)) return false;
    const data = event.clipboardData;
    const reference = weChatImageReference(data?.getData?.('text/plain'));
    if (!reference) return receiveTransfer(event, data, true);
    const files = transferredFiles(data), hasImage = files.some(file => file.size && file.type.startsWith('image/'));
    if (!readPastedImage || !event.isTrusted) return receiveTransfer(event, data, !hasImage);

    event.preventDefault(); handledTransfers.add(event);
    if (!refreshIdentity()) { fail(problem('draft_identity', 'Sign in before pasting an image.')); return true; }
    const bound = identity, generation = epoch;
    const task = (async () => {
      try {
        const image = await readPastedImage(reference);
        if (current(bound, generation)) await retainFiles([image]);
      } catch (error) {
        if (!current(bound, generation)) return;
        if (hasImage) await retainFiles(files.filter(file => file.size));
        else fail(error);
      }
    })();
    pendingPastes.add(task);
    status = 'Reading pasted image…'; emit();
    task.finally(() => { pendingPastes.delete(task); if (current(bound, generation)) emit(); });
    return true;
  }
  function handleDrop(event) { return receiveTransfer(event, event?.dataTransfer); }
  function handleDragOver(event) {
    const data = event?.dataTransfer;
    if (!event || disposed || event.defaultPrevented || event.isComposing || !(Array.from(data?.types || []).includes('Files') || Array.from(data?.items || []).some(item => item.kind === 'file') || data?.files?.length)) return false;
    event.preventDefault();
    try { data.dropEffect = 'copy'; } catch { /* Some host transfers are read-only. */ }
    return true;
  }
  /** Bind the existing composer or its form. Returns an idempotent cleanup.
   * Paste/drop retain local originals only; Send remains the authority boundary.
   */
  function bindInput(element, {canReceive=()=>true}={}) {
    if (!element?.addEventListener || disposed) return () => {};
    let composing = false;
    const receive = handler => event => {
      if (composing || !canReceive() || !handler(event)) return;
      if (event.type === 'paste' && !event.defaultPrevented && relayRichCaption(event)) return;
      if (event.defaultPrevented) event.stopPropagation();
    };
    const listeners = { compositionstart: () => { composing = true; }, compositionend: () => { composing = false; },
      paste: receive(handlePaste), drop: receive(handleDrop), dragover: receive(handleDragOver) };
    // Rich editors consume file transfers at their target. Admit originals
    // first and keep their handlers for ordinary/mixed text and composition.
    const options = { capture: true };
    for (const [name, handler] of Object.entries(listeners)) element.addEventListener(name, handler, options);
    const unbind = () => { for (const [name, handler] of Object.entries(listeners)) element.removeEventListener(name, handler, options); inputBindings.delete(unbind); };
    inputBindings.add(unbind); return unbind;
  }
  async function restore({ merge = false, strict = false, savedDraft } = {}) {
    if (!refreshIdentity()) return [];
    const bound = identity, generation = epoch;
    try {
      const value = savedDraft ?? await drafts.read(draftKey);
      if (!current(bound, generation)) { refreshIdentity(); return []; }
      const recovered = value?.attachments || [];
      if (!Array.isArray(recovered) || recovered.some(item => !(item.blob instanceof Blob) || !item.blob.size || typeof item.id !== 'string' || typeof item.key !== 'string' || typeof item.filename !== 'string' || typeof item.mime !== 'string' || typeof item.transcriptionKey !== 'string')) throw problem('draft_invalid', 'This local draft could not be recovered. Keep its original files in device storage.');
      if (merge) items = [...recovered.filter(item => !items.some(current => current.id === item.id)).map(item => ({ ...item, durable: true })), ...items];
      else { revokeURLs(); items = recovered.map(item => ({ ...item, durable: true })); }
      status = items.length ? draftRecovered : ''; emit(); return attachments();
    } catch (error) { if (current(bound, generation)) { fail(error); if (strict) throw error; } else refreshIdentity(); return []; }
  }
  async function removeMany(itemIds) {
    if (!refreshIdentity()) return;
    const bound = identity, generation = epoch, removed = new Set(itemIds);
    for (const id of removed) {
      jobs.get(id)?.abort(); jobs.delete(id);
      releaseOriginal(id);
    }
    items = items.filter(item => !removed.has(item.id));
    emit();
    await persist();
    if (current(bound, generation)) { status = items.length ? draftKept : ''; emit(); }
  }
  async function remove(itemId) {
    const bound = identity, generation = epoch;
    try { await removeMany([itemId]); } catch (error) { if (current(bound, generation)) fail(error); }
  }
  async function clear({ strict = false } = {}) {
    if (!refreshIdentity()) return;
    epoch++; endVoiceHold(); cancelPermission(); abortJobs(); cancelActiveRecording(false); revokeURLs(); items = []; caption = ''; status = ''; emit();
    // Serialize behind any older snapshot so a delayed write cannot resurrect it.
    const bound = identity, generation = epoch;
    const task = persistQueue.catch(() => {}).then(async () => { if (current(bound, generation)) await drafts.remove(draftKey); });
    persistQueue = task;
    try { await task; } catch (error) { if (current(bound, generation)) { fail(error); if (strict) throw error; } }
  }
  async function processOriginal(itemId, action, { again = false } = {}) {
    if (!refreshIdentity()) return null;
    const item = items.find(value => value.id === itemId);
    if (!item || jobs.has(itemId)) return null;
    const bound = identity, generation = epoch, controller = new AbortController();
    jobs.set(itemId, controller);
    try {
      // Never contact even an explicit processing endpoint before local commit.
      await persist(); if (!current(bound, generation) || !items.includes(item)) return null;
      if(action==='transcribe'&&deferTranscription){
        item.transcriptionRequested=true;await persist();if(!current(bound,generation))return null;status=chat ? 'Transcription will start after sending.' : 'Transcription will start after this note is saved.';
        emit();return {transcriptionRequested:true};
      }
      if (action === 'transcribe') {
        if (again && item.transcript && !item.transcriptionPending) item.transcriptionKey = id();
        // An earlier confirmed transcript remains readable while the separate
        // pending recognition keeps its own stable retry identity.
        item.transcriptionPending = true;
        await persist();
      }
      status = action === 'transcribe' ? 'Creating derived transcript · original draft retained.' : 'Uploading original · draft retained; no note saved yet.'; emit();
      if (!current(bound, generation) || controller.signal.aborted || !items.includes(item)) { refreshIdentity(); return null; }
      const result = await request(action === 'transcribe' ? '/voice/transcribe' : '/assets', {
        method: 'POST', body: item.blob,
        headers: { 'Content-Type': item.mime, 'X-Filename': encodeURIComponent(item.filename), ...(item.sha256 ? { 'X-Content-SHA256': item.sha256 } : {}) },
        idempotencyKey: action === 'transcribe' ? item.transcriptionKey : item.key,
        expectedUserID: bound.userId, expectedOrigin: bound.origin, expectedGeneration: bound.generation, signal: controller.signal,
      });
      if (!current(bound, generation) || controller.signal.aborted || !items.includes(item)) { refreshIdentity(); return null; }
      if (result.asset) item.asset = safeAsset(result.asset);
      if (action === 'transcribe') {
        if (typeof result.transcript?.text !== 'string') throw problem('transcript_invalid', 'The transcript response could not be verified. Original files are retained.');
        item.transcript = { text: result.transcript.text, provider: String(result.transcript.provider || ''), derived: true };
        item.transcriptionPending = false;
      }
      await persist(); if (!current(bound, generation)) { refreshIdentity(); return null; }
      status = action === 'transcribe' ? 'Derived transcript created · original file retained.' : 'Original uploaded · no note saved yet.'; emit();
      return action === 'transcribe' ? { asset: item.asset, transcript: { ...item.transcript } } : item.asset;
    } catch (error) {
      if (current(bound, generation) && !controller.signal.aborted) {
        // A failed ASR may already have retained the upload on the service.
        if (error.asset && items.includes(item)) { item.asset = safeAsset(error.asset); try { await persist(); } catch {} }
        fail(error.code === 'draft_storage' ? error : problem(error.code || 'capture_request', 'This request did not complete. Original files are retained; retry uses the same request identity.'));
      } else refreshIdentity();
      return null;
    } finally { if (jobs.get(itemId) === controller) jobs.delete(itemId); if (current(bound, generation)) emit(); }
  }
  async function transcribeSaved(record, { again = false } = {}) {
    if (!refreshIdentity()) return null;
    const recordId = record?.id || record?.record_id, version = Number(record?.version || record?.currentVersion);
    if (!/^[0-9a-f-]{36}$/i.test(recordId || '') || !Number.isInteger(version) || version < 1 || record?.kind !== 'audio') return fail(problem('transcript_record', 'Choose a current saved audio original.'));
    const bound = identity, generation = epoch, slot = recordId + ':' + version;
    if (jobs.has(slot)) return null;
    const storageKey = draftKey + ':transcript:' + slot;
    const controller = new AbortController(); jobs.set(slot, controller);
    try {
      let entry = savedTranscriptKeys.get(slot) || await drafts.read(storageKey);
      if (!current(bound, generation) || controller.signal.aborted) { refreshIdentity(); return null; }
      if (!entry || (again && entry.completed)) entry = { key: id(), completed: false };
      // Freeze the retry identity BEFORE recognition; a lost response or reload
      // replays the service receipt instead of dispatching ASR a second time.
      await drafts.save(storageKey, entry); savedTranscriptKeys.set(slot, entry);
      if (!current(bound, generation) || controller.signal.aborted) { refreshIdentity(); return null; }
      const result = await request('/records/' + recordId + '/transcript', { method: 'POST', body: { expected_version: version }, idempotencyKey: entry.key, expectedUserID: bound.userId, signal: controller.signal });
      if (!current(bound, generation) || controller.signal.aborted) { refreshIdentity(); return null; }
      entry.completed = true; await drafts.save(storageKey, entry); return result;
    } catch (error) { if (current(bound, generation)) fail(problem(error.code || 'transcript_request', 'Transcription did not complete. The saved original is unchanged.')); return null; }
    finally { if (jobs.get(slot) === controller) jobs.delete(slot); }
  }
  let recordAction='voice';
  function cancelPermission() {
    stopTracks(permission?.stream);
    permission = null;
  }
  async function startRecording({ video = false, live = false, held = false, audioOnly = false, device = false } = {}) {
    if (!refreshIdentity() || recording || permission || directClip || disposed || toolbar?.canCapture?.()===false) return;
    if (items.length >= 20) return fail(problem('capture_limit', 'Remove an attachment before recording another original.'));
    const bound = identity, generation = epoch, token = { held, audioOnly };
    const automatic = !video && !audioOnly && !device && captureVoice?.available();
    // Resolve account consent alongside OS permission so recording stays responsive.
    const consent = automatic ? checkConsent(bound) : null;
    recordAction=video?'video':'voice';
    permission = token; status = video ? 'Requesting camera and microphone access…' : 'Requesting microphone access…'; emit();
    let stream;
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw problem('capture_unavailable', 'Recording is unavailable here. Choose an original file instead.');
      const storage = pinnedDrafts(bound);
      const retention = storage.prepareRetention ? storage.prepareRetention(draftKey) : storage.read(draftKey);
      const open = async () => {
        if (!current(bound, generation) || permission !== token) return;
        const input = await navigator.mediaDevices.getUserMedia({ audio: true, video: !!video });
        if (!current(bound, generation) || permission !== token) return stopTracks(input);
        token.stream = input;
      };
      // On Mac warm the mic in the click gesture, alongside the local grant.
      // Neither recording nor streaming starts without the owner's recovery key.
      if (macVoice && !video) await Promise.all([retention, open()]);
      else { await retention; await open(); }
      if (!current(bound, generation) || permission !== token) { refreshIdentity(); return; }
      stream = token.stream;
      if (typeof MediaRecorder !== 'function') throw problem('capture_unavailable', 'Recording is unavailable here. Choose an original file instead.');
      const mimeType = recordingMimeType({video});
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      const offerDevice = !video && !audioOnly && !device && !automatic && !live && !!provider(true);
      const session = { recorder, stream, bound, generation, automatic, consent, device, offerDevice, wantsLive: !!(automatic || live || device),
        clipID: id(), attempt: 0, pausedAt: 0, pausedDuration: 0, chunks: [], cancelled: false, stopped: false, done: null, captionController: new AbortController(), bridge: null, startedAt: performance.now(), clock: null };
      session.done = new Promise(resolve => {
        recorder.ondataavailable = event => { if (!session.cancelled && event.data?.size) session.chunks.push(event.data); };
        recorder.onerror = () => { if (!isRecording(session)) return; status = 'Recording was interrupted. Finish to keep the available original.'; emit(); };
        recorder.onstop = async () => {
          session.stopped = true;
          // A discarded recorder can stop after a new recording has begun.
          if (session.cancelled) { resolve(); return; }
          // Checkpoint the audio immediately. Only a complete, uninterrupted
          // cloud stream may replace the automatic file request.
          const finalWords = session.pausedFinal || session.bridge?.finish?.();
          if (!session.bridge?.drainsFinal) session.captionController.abort();
          stopRecordingFeedback(session); stopTracks(stream);
          if (recording === session) recording = null;
          const blob = new Blob(session.chunks, { type: recorder.mimeType || (video ? 'video/webm' : 'audio/webm') });
          if (!blob.size && current(bound, generation)) fail(problem('capture_empty', 'No recording bytes were captured. Try recording again or choose an original file.'));
          const liveCaption = caption.trim().slice(0, 12000);
          if (current(bound, generation)) caption = '';
          if (blob.size) {
            const extension = blob.type.includes('mp4') ? (video ? 'mp4' : 'm4a') : 'webm';
            if (current(bound, generation)) {
              const voice = { id: session.clipID, duration: elapsed(session), peaks: session.history,
                ...(liveCaption ? { liveCaption } : {}),
                ...(session.device ? { devicePreview: true } : {}),
                ...(session.automatic && session.voiceConsent !== false ? {
                  transcriptionRequested: true, automaticTranscription: true,
                  transcriptionConsentPending: session.voiceConsent !== true,
                } : {}),
              };
              const draining = (!toolbar?.inline || toolbar.voiceEdits) && voice.automaticTranscription && session.attempt === 1 && finalWords;
              if (session.saveOnFinish) directClip = voice.id;
              if (draining || session.saveOnFinish) finishingClips.add(voice.id);
              try {
                await selectFiles([new File([blob], (video ? 'video-' : 'voice-') + id() + '.' + extension, { type: blob.type })], voice);
                if (draining) {
                  const text = await finalWords;
                  const clip = items.find(value => value.id === voice.id);
                  if (text && current(bound,generation) && clip && !clip.transcript && !clip.reviewed) {
                    clip.liveCaption = text;
                    clip.transcript = { text, provider:'doubao', derived:true, stream:true };
                    clip.transcriptionRequested = false;
                    await persist();
                  }
                }
              } catch (error) {
                if (current(bound,generation)) fail(error);
              } finally { finishingClips.delete(voice.id); }
            } else {
              // An already started recording belongs to its original owner even
              // when sign-out interrupts it. Save locally without network work.
              try {
                const storage = pinnedDrafts(bound);
                await persistQueue.catch(() => {});
                const prior = await storage.read(draftKey);
                const attachment = { id: id(), key: id(), transcriptionKey: id(), filename: (video ? 'video-' : 'voice-') + id() + '.' + extension, mime: blob.type, blob, durable: true, asset: null, transcript: null };
                await storage.save(draftKey, { version: 1, attachments: [...(prior?.attachments || []), attachment] });
              } catch { /* No account-crossing callback or false save claim. */ }
            }
          }
          if (current(bound, generation)) {
            emit();
            if (directClip === session.clipID) {
              try {
                if (!mediaIssue && items.length === 1 && items[0].id === directClip && items[0].durable &&
                    captureVoice.canFinishNote()) await captureVoice.finishNote();
              } catch (error) {
                if (current(bound, generation)) fail(error);
              } finally {
                // A failed checkpoint or new draft content falls back to review.
                if (directClip === session.clipID) directClip = null;
                if (current(bound, generation)) emit();
              }
            }
          }
          resolve();
        };
      });
      pauseVoicePlayback();
      recorder.start(250);
      session.held = held;
      recording = session; permission = null; caption = '';
      if (toolbar || captureVoice?.root) startRecordingFeedback(session);
      status = toolbar ? '' : video ? 'Recording video · Finish keeps the original draft.' : 'Recording voice · Finish keeps the original draft.';
      emit();
      if (session.wantsLive) void requestLiveText(session);
    } catch (error) {
      if (current(bound, generation) && permission === token) {
        cancelPermission();
        if (!macVoice && toolbar && !video && !stream && error.name === 'NotAllowedError') {
          status = '';
          emit();
          return;
        }
        fail(error.name === 'NotAllowedError' ? problem('capture_permission', video ? 'Camera or microphone access was denied. Allow access in browser settings, or choose an original file.' : 'Microphone access was denied. Allow access in browser settings, or choose an original file.') : error);
      } else { stopTracks(stream); refreshIdentity(); }
    }
  }
  function isRecording(session) {
    return current(session.bound, session.generation) && recording === session &&
      !session.stopped && !session.cancelled;
  }
  function provider(device = false) {
    const choices = typeof liveCaptions === 'function' ? liveCaptions() : liveCaptions;
    const bridge = device ? choices?.device : choices;
    return bridge?.enabled && typeof bridge.start === 'function' ? bridge : null;
  }
  async function requestLiveText(session) {
    if (!isRecording(session) || session.pausedAt) return;
    const { bound } = session;
    const attempt = ++session.attempt;
    session.retry = false;
    session.offerDevice = false;
    session.listeningSince = null;
    session.liveTextStatus = session.device ? 'Starting on-device dictation…' : 'Connecting…';
    renderLiveCaption();
    if (session.automatic) {
      const consent = session.consent || checkConsent(bound);
      session.consent = null;
      const allowed = await consent;
      if (attempt !== session.attempt || !isRecording(session)) return;
      session.voiceConsent = allowed;
      if (!session.voiceConsent || !provider()) {
        session.feed?.discard();
        session.retry = session.voiceConsent === null;
        session.offerDevice = !!provider(true);
        session.liveTextStatus = session.voiceConsent ? 'Transcription after saving.' : session.voiceConsent === false
          ? 'Enable transcription in Settings → Privacy.' : 'Couldn’t check transcription permission.';
        renderLiveCaption();
        return;
      }
    }
    void beginLiveText(session);
  }
  function checkConsent(bound) {
    return Promise.resolve().then(() => request('/privacy', {
      expectedUserID: bound.userId, expectedOrigin: bound.origin, expectedGeneration: bound.generation,
      signal: AbortSignal.timeout(6000),
    })).then(value => value?.user_id !== bound.userId ? null : value.voice_transcription === true, () => null);
  }
  async function beginLiveText(session) {
    const bridge = provider(session.device);
    if (!bridge || !isRecording(session) || session.pausedAt || session.liveTextRequested) return;
    session.liveTextRequested = true;
    session.wantsLive = true;
    session.liveTextStatus = session.device ? 'Starting on-device dictation…' : 'Connecting…';
    const prefix = caption.trim(), attempt = session.attempt;
    const controller = session.captionController = new AbortController();
    if (!toolbar) render();
    const active = () => !controller.signal.aborted && attempt === session.attempt && isRecording(session);
    const failed = () => {
      if (!active()) return;
      controller.abort();
      session.feed?.discard();
      session.liveTextRequested = false;
      session.retry = true;
      session.offerDevice = !session.device && recordAction === 'voice' && !!provider(true);
      session.liveTextStatus = session.device ? 'On-device dictation unavailable. Still recording.' : 'Live text unavailable. Still recording.';
      if (captureVoice?.root) renderLiveCaption();
      else { status = 'Live text is unavailable. Original recording continues.'; emit(); }
    };
    try {
      const connection = await bridge.start({ stream: session.stream, feed: session.feed, identity: session.bound, signal: controller.signal,
        onReady: () => {
          if (!active()) return;
          session.listeningSince = performance.now();
          session.liveTextStatus = 'Listening…';
          renderLiveCaption();
        },
        onCaption: text => {
          if (controller.signal.aborted || attempt !== session.attempt || !current(session.bound, session.generation)) return;
          const words = String(text?.text ?? text ?? '').trim();
          if (!words) return;
          const preview = (prefix ? prefix + '\n' + words : words).slice(0, 12000);
          if (session.stopped) {
            // A finishing connection can only refine its own unsubmitted clip.
            const clip = items.find(item => item.id === session.clipID);
            if (!clip || clip.reviewed || clip.transcript || clip.liveCaption === preview) return;
            clip.liveCaption = preview;
            emit();
            void persist().catch(() => {});
            return;
          }
          if (!active()) return;
          session.listeningSince = null;
          session.offerDevice = false;
          session.liveTextStatus = '';
          caption = preview;
          if (captureVoice?.root) renderLiveCaption();
          else emit();
        },
        onError: failed,
      });
      if (active()) session.bridge = connection;
      else connection?.cancel?.();
    } catch { failed(); }
  }
  function togglePause() {
    const session = recording;
    if (!session || !isRecording(session) || session.held || session.recorder.state === 'inactive') return;
    if (session.pausedAt) {
      session.recorder.resume();
      if (session.pausedFinal) {
        session.captionController.abort();
        session.pausedFinal = null;
        session.bridge = null;
      }
      session.pausedDuration += performance.now() - session.pausedAt;
      session.pausedAt = 0;
      session.feed?.pause(false);
      if (session.wantsLive) void requestLiveText(session);
    } else {
      session.recorder.pause();
      session.pausedAt = performance.now();
      // Flush the last partial PCM packet before dropping input. While paused
      // the final revision may still refine this phrase. Resume invalidates it.
      if (macVoice && session.bridge?.drainsFinal) session.pausedFinal = session.bridge.finish();
      if (!session.pausedFinal) {
        session.attempt++;
        session.captionController.abort();
        session.bridge?.cancel?.();
        session.bridge = null;
      }
      session.feed?.pause(true);
      session.liveTextRequested = false;
    }
    emit();
  }
  function renderLiveCaption() {
    const preview = captureVoice?.root;
    if (!preview) return;
    const session = recording;
    const saving = directClip && items.some(item => item.id === directClip);
    preview.toggleAttribute('data-saving', !!saving);
    if (saving) {
      // Keep the last readable frame in place while the original is committed.
      preview.hidden = false;
      const heading = preview.querySelector('.capture-speech-heading');
      if (heading) {
        heading.querySelector('[role=status]').textContent = 'Saving voice note…';
        for (const control of heading.querySelectorAll('button,.capture-speech-notice')) control.hidden = true;
      } else preview.textContent = 'Saving voice note…';
      return;
    }
    const preparing = macVoice && recordAction === 'voice' && permission && !permission.held && !permission.audioOnly;
    preview.toggleAttribute('data-preparing', !!preparing);
    if (preparing) {
      preview.hidden = false;
      preview.removeAttribute('data-paused');
      preview.textContent = 'Starting microphone…';
      return;
    }
    if (!session || session.cancelled || !(session.wantsLive || session.offerDevice)) {
      preview.hidden = true;
      preview.replaceChildren();
      return;
    }
    if (!session.words) {
      const heading = element('div', '', { className: 'capture-speech-heading' });
      session.label = element('span');
      session.label.setAttribute('role', 'status');
      session.retryButton = button('Retry', () => void requestLiveText(session));
      session.retryButton.className = 'capture-speech-retry';
      session.retryButton.setAttribute('aria-label', 'Retry live transcription');
      session.localButton = button('On this Mac', () => {
        if (!isRecording(session) || session.pausedAt || !session.offerDevice || !provider(true)) return;
        session.captionController.abort();
        session.bridge?.cancel?.();
        session.bridge = null;
        session.device = session.wantsLive = true;
        session.automatic = session.liveTextRequested = false;
        session.voiceConsent = undefined;
        if (voiceDock) updateRecordingDock();
        void requestLiveText(session);
      });
      session.localButton.className = 'capture-speech-retry';
      session.localButton.title = 'Continue with on-device dictation. Skip cloud transcription on save.';
      session.words = element('div', '', { className: 'capture-speech-words' });
      session.words.dir = 'auto';
      session.words.tabIndex = 0;
      const words = session.words;
      let following = true, lastTop = 0;
      const atEnd = () => words.scrollHeight - words.clientHeight - words.scrollTop < 16;
      words.onscroll = () => {
        following = atEnd();
        lastTop = words.scrollTop;
      };
      session.followWords = () => {
        // A caption or resize can arrive before the scroll event. Do not
        // override an upward scroll, even if we were following the last word.
        if (words.scrollTop < lastTop && !atEnd()) following = false;
        if (following) words.scrollTop = words.scrollHeight;
        lastTop = words.scrollTop;
      };
      if (noteWriter) {
        session.wordObserver = new ResizeObserver(session.followWords);
        session.wordObserver.observe(words);
      }
      session.notice = element('span', '', { className: 'capture-speech-notice' });
      heading.append(session.label, session.notice, session.retryButton, session.localButton);
      preview.replaceChildren(heading, session.words);
    }
    preview.hidden = false;
    preview.toggleAttribute('data-paused', !!session.pausedAt);
    const paused = !!session.pausedAt;
    const label = paused ? 'Paused' : session.retry || session.voiceConsent === false ? 'Recording' :
      session.liveTextRequested ? (session.device ? 'Live · On this Mac' : 'Live · Doubao') : 'Recording';
    if (session.label.textContent !== label) session.label.textContent = label;
    const notice = paused ? '' : session.liveTextStatus || (session.offerDevice ? 'Live text is available on this Mac.' : '');
    session.notice.textContent = caption ? notice : '';
    session.retryButton.hidden = !session.retry || paused;
    session.localButton.hidden = !session.offerDevice || paused;
    const words = session.words, text = (toolbar?.noteTools ? spokenParagraphs(caption) : caption) || notice || (paused ? 'Resume when you’re ready.' : 'Listening…');
    words.toggleAttribute('data-placeholder', !caption);
    if (words.textContent === text) return;
    const grow = noteWriter && !session.held && !reducedMotion.matches;
    const before = grow && words.getBoundingClientRect().height;
    session.resize?.cancel();
    words.textContent = text;
    if (before) {
      const after = words.getBoundingClientRect().height;
      if (Math.abs(after - before) > 1) {
        session.resize = words.animate([{height: before+'px'}, {height: after+'px'}],
          {duration: 195, easing: 'cubic-bezier(.22,.85,.35,1.08)'});
      }
    }
    session.followWords();
  }
  function savesNote(session) {
    return !!session && recordAction === 'voice' && !session.held && !session.device &&
      !items.length && !pendingPastes.size && captureVoice?.canFinishNote?.();
  }
  async function stopRecording({ finishNote = false } = {}) {
    endVoiceHold();
    refreshIdentity();
    if (permission) {
      status = permission.held ? recordingCancelled : 'Recording cancelled before access was granted.';
      cancelPermission(); emit(); return;
    }
    const session = recording; if (!session) return;
    if (session.recorder.state !== 'inactive') {
      session.saveOnFinish = finishNote && savesNote(session);
      session.recorder.stop();
      session.finishedAt = performance.now();
      if (voiceDock) {
        voiceDock.cancel.disabled = true;
        voiceDock.pause.disabled = true;
        voiceDock.finish.disabled = true;
      }
    }
    return session.done;
  }
  function cancelActiveRecording(preserveOriginal) {
    const session = recording; if (!session) return;
    if (!preserveOriginal) {
      // Discard synchronously. Only Finish needs the encoder's final bytes.
      session.cancelled = true;
      session.chunks.length = 0;
      recording = null;
    }
    stopRecordingFeedback(session); session.captionController.abort(); session.bridge?.cancel?.();
    if (session.recorder.state !== 'inactive') session.recorder.stop();
    stopTracks(session.stream);
  }
  function cancelRecording() {
    endVoiceHold();
    if (!recording && !permission) return;
    cancelPermission(); caption = ''; status = recordingCancelled;
    cancelActiveRecording(false);
    emit();
  }
  function element(tag, text, properties = {}) { const node = document.createElement(tag); if (text) node.textContent = text; Object.assign(node, properties); return node; }
  function button(text, action, disabled = false) { const node = element('button', text, { type: 'button', disabled, className: 'quiet-button' }); node.onclick = action; return node; }
  const toolStrip=toolbar?.root, moreTools=toolbar?.secondaryRoot, captionTools=toolbar?.captionRoot;
  const voiceDock = toolStrip ? createRecordingDock() : null;
  const reducedMotion = voiceDock ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  let voiceHold = null, ignoreVoiceClick = false;
  function endVoiceHold() {
    if (!voiceHold) return;
    clearTimeout(voiceHold.timer);
    voiceHold.events.abort();
    voiceHold = null;
    toolStrip?.removeAttribute('data-voice-pressed');
    voiceDock?.cancel.removeAttribute('data-armed');
  }
  function beginVoiceHold(event) {
    if (voiceHold) return;
    const keyboard = event.type === 'keydown';
    if (keyboard ? event.key !== ' ' || event.repeat : !event.isPrimary || event.button !== 0) return;
    ignoreVoiceClick = false;
    const { pointerId, clientX, clientY } = event;
    const gesture = { events: new AbortController(), started: false };
    const listener = { signal: gesture.events.signal, capture: true };
    voiceHold = gesture;
    toolStrip.dataset.voicePressed = '';
    gesture.timer = setTimeout(() => {
      gesture.started = true;
      if (!keyboard) {
        ignoreVoiceClick = true;
        try { toolStrip.setPointerCapture(pointerId); } catch { /* Pointer already ended. */ }
      }
      void startRecording({ held: true, live: false });
    }, 220);
    window.addEventListener('blur', blur => {
      // Disabling the mic for a pending permission can itself move focus.
      if (blur.target !== window && !(keyboard && !gesture.started && blur.target === voiceDock.mic)) return;
      endVoiceHold();
      if (gesture.started) cancelRecording();
    }, listener);
    if (keyboard) {
      // A short Space and Enter still use the regular button click.
      window.addEventListener('keyup', release => {
        if (release.key !== ' ') return;
        endVoiceHold();
        if (!gesture.started) return;
        release.preventDefault();
        void stopRecording();
      }, listener);
      return;
    }
    const overCancel = event => !voiceDock.panel.inert &&
      voiceDock.cancel.contains(document.elementFromPoint(event.clientX, event.clientY));
    window.addEventListener('pointermove', event => {
      if (event.pointerId !== pointerId) return;
      if (gesture.started) {
        voiceDock.cancel.toggleAttribute('data-armed', overCancel(event));
      } else if (Math.hypot(event.clientX - clientX, event.clientY - clientY) > 12) {
        ignoreVoiceClick = true;
        endVoiceHold();
      }
    }, listener);
    window.addEventListener('pointerup', event => {
      if (event.pointerId !== pointerId) return;
      endVoiceHold();
      if (!gesture.started) return;
      if (overCancel(event)) cancelRecording();
      else void stopRecording();
    }, listener);
    window.addEventListener('pointercancel', event => {
      if (event.pointerId !== pointerId) return;
      endVoiceHold();
      if (gesture.started) cancelRecording();
    }, listener);
  }
  function elapsed(session) {
    return ((session.pausedAt || session.finishedAt || performance.now()) - session.startedAt - session.pausedDuration) / 1000;
  }
  function startRecordingFeedback(session) {
    const levels = session.levels = [];
    session.history = [];
    session.bucket = .06;
    try {
      session.feed = microphoneFeed(session.stream, rms => {
        if (session.pausedAt || session.finishedAt || session.stopped) return;
        // Leave headroom for stressed syllables. A linear dB scale makes
        // ordinary speech look nearly as tall as a peak on a 22px meter.
        const decibels = 20 * Math.log10(Math.max(.0001, rms));
        const level = macVoice
          ? Math.min(1, Math.max(0, (decibels + 54) / 40)) ** 1.5
          : Math.min(1, Math.max(0, (decibels + 56) / 50)) ** 2;
        levels.push(level);
        if (levels.length > (voiceDock?.bars.length ?? 48)) levels.shift();
        const bin = Math.floor(elapsed(session) / session.bucket);
        while (session.history.length <= bin) session.history.push(0);
        session.history[bin] = Math.max(session.history[bin], level);
        if (session.history.length >= 512) {
          session.history = session.history.filter((_, i) => i % 2 === 0).map((n, i) => Math.max(n, session.history[i*2 + 1] || 0));
          session.bucket *= 2;
        }
      }, session.wantsLive, provider(session.device)?.leadFrames);
    } catch { /* Recording remains available without Web Audio. */ }
    session.clock = setInterval(() => updateRecordingFeedback(session), 60);
  }
  function stopRecordingFeedback(session) {
    clearInterval(session.clock);
    session.wordObserver?.disconnect();
    session.resize?.cancel();
    session.feed?.release();
  }
  function updateRecordingFeedback(session) {
    if (session !== recording || !root || !voiceDock || document.hidden) return;
    const { clock, bars } = voiceDock;
    const seconds = Math.floor(elapsed(session));
    const time = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
    if (clock.textContent !== time) clock.textContent = time;
    if (!session.pausedAt && !session.retry && session.listeningSince != null &&
        performance.now() - session.listeningSince > 8000) {
      session.listeningSince = null;
      session.liveTextStatus = 'No words yet. Check the microphone input.';
      session.offerDevice = !session.device && recordAction === 'voice' && !!provider(true);
      renderLiveCaption();
    }
    if (session.pausedAt || session.finishedAt || (reducedMotion.matches && !macVoice)) return;
    const levels = session.levels || [];
    bars.forEach((bar, i) => {
      const value = levels[levels.length - bars.length + i] || 0;
      const height = value.toFixed(2);
      if (height !== bar.style.getPropertyValue('--input-level')) {
        bar.style.setProperty('--input-level', height);
      }
    });
  }
  function iconControl(control, label, symbol) {
    control.innerHTML = toolbar.icon(symbol, 16);
    control.setAttribute('aria-label', label);
    control.title = label;
    return control;
  }
  function createRecordingDock() {
    const slot = element('div', '', { className: 'capture-voice-slot' });
    const mic = element('button', '', { type: 'button', className: 'icon-button capture-mic' });
    const panel = element('div', '', { className: 'capture-recording-panel', inert: true });
    const finish = iconControl(button('', () => stopRecording({finishNote:true})), 'Finish recording', 'stop');
    finish.className = 'capture-finish-recording';
    finish.dataset.focusKey = 'finish-recording';
    const cancel = iconControl(button('', cancelRecording), 'Cancel recording', 'close');
    cancel.className = 'capture-cancel-recording';
    cancel.dataset.focusKey = 'cancel-recording';
    const pause = button('', togglePause);
    pause.className = 'capture-pause-recording';
    pause.dataset.focusKey = 'pause-recording';
    const pending = element('span', 'Mic access…', { className: 'capture-mic-access' });
    pending.setAttribute('aria-hidden', 'true');
    const clock = element('time', '', { className: 'capture-recording-clock' });
    clock.dataset.recordingClock = '';
    const meter = element('span', '', { className: 'capture-input-meter' });
    meter.setAttribute('aria-hidden', 'true');
    const macWriter = !macVoice && toolbar.noteTools && toolStrip.closest('.mac-note-composer');
    const bars = Array.from({ length: macVoice ? 180 : macWriter ? 96 : 32 }, () => element('i'));
    meter.append(...bars);
    const status = element('span', '', { className: 'capture-status-sr' });
    status.setAttribute('role', 'status');
    if (macVoice) {
      finish.setAttribute('aria-description', 'Escape stops recording and keeps the draft.');
      finish.setAttribute('aria-keyshortcuts', 'Escape');
      const hint = element('span', 'Stop dictation', { className: 'capture-stop-hint' });
      hint.setAttribute('aria-hidden', 'true');
      hint.append(element('kbd', 'Esc'));
      panel.append(finish, pending, clock, meter, pause, cancel, hint);
    } else if (macWriter) {
      finish.append(element('span', 'Finish'));
      cancel.append(element('span', 'Cancel'));
      panel.append(pending, clock, meter, pause, cancel, finish);
    } else panel.append(finish, pending, clock, meter, pause, cancel);
    slot.append(mic, panel, status);
    if (!macVoice && !noteWriter) panel.onkeydown = event => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      cancelRecording();
    };
    return { slot, mic, panel, finish, cancel, pause, pending, clock, meter, bars, status };
  }
  function finishOnEscape(event) {
    if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.keyCode === 229 ||
        event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    const { slot } = voiceDock;
    const modal = document.querySelector('dialog:modal');
    if (!slot.getClientRects().length || slot.closest('[inert]') || (modal && !modal.contains(slot)) ||
        document.querySelector(':popover-open') || event.target?.closest?.('[role="menu"]')) return;
    const composer = slot.closest('.capture,.inline-editor,.conversation-composer');
    if (event.target !== document.body && !composer?.contains(event.target) && !slot.contains(event.target)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!event.repeat) void stopRecording();
  }
  function removeVoiceShortcut() {
    if (voiceDock) window.removeEventListener('keydown', finishOnEscape, true);
  }
  function updateRecordingDock() {
    const { slot, panel, finish, cancel, pause, pending, clock, meter, status } = voiceDock;
    const state = recording && !recording.cancelled ? (recording.held ? 'held' : 'recording') : permission ? 'pending' : 'idle';
    const paused = !!recording?.pausedAt;
    slot.toggleAttribute('data-paused', paused);
    pause.hidden = state !== 'recording' || typeof recording?.recorder.pause !== 'function';
    const label = paused ? 'Resume recording' : 'Pause recording';
    pause.setAttribute('aria-label', label);
    pause.title = label;
    const direct = !!savesNote(recording);
    if (slot.dataset.state === state && slot.dataset.pausedState === String(paused) && voiceDock.direct === direct) return;
    voiceDock.direct = direct;
    slot.dataset.pausedState = String(paused);
    const active = state === 'held' || state === 'recording';
    const busy = state !== 'idle';
    const dictation = macVoice && recordAction === 'voice' && !(recording || permission)?.held;
    slot.toggleAttribute('data-dictation', dictation && busy);
    if ((macVoice || noteWriter) && busy) window.addEventListener('keydown', finishOnEscape, true);
    else removeVoiceShortcut();
    slot.dataset.state = state;
    slot.toggleAttribute('data-active', busy);
    panel.inert = !busy;
    // Keep the same nodes at the pointer and keyboard focus through permission and capture.
    finish.hidden = clock.hidden = !active;
    meter.hidden = !active && !dictation;
    if (!active && macVoice) {
      clock.textContent = '';
      for (const bar of voiceDock.bars) bar.style.removeProperty('--input-level');
    }
    pending.hidden = active || (dictation && !permission?.audioOnly && !!captureVoice?.root);
    pending.textContent = recordAction === 'video' ? 'Camera access…' : 'Mic access…';
    if (!busy) {
      cancel.removeAttribute('data-armed');
      cancel.disabled = pause.disabled = finish.disabled = false;
    }
    if (noteWriter) {
      finish.setAttribute('aria-description', direct ? 'Finish saves this voice note. Escape keeps a draft.' : 'Escape keeps a draft.');
      finish.querySelector('span')?.replaceChildren(direct ? 'Save' : 'Finish');
    }
    if (direct && !dictation) finish.title = 'Finish and save voice note · Esc for draft';
    else if (dictation) finish.removeAttribute('title');
    else finish.title = state === 'held' ? 'Release to keep' : 'Finish recording';
    if (macVoice) {
      // Keep hold-to-talk's stop target at the pointer. Click dictation
      // places discard at the opposite end from Stop, also in tab order.
      if (dictation && panel.firstChild !== cancel) {
        panel.prepend(cancel);
        pause.after(finish);
      } else if (!busy && panel.firstChild !== finish) {
        panel.prepend(finish);
        pause.after(cancel);
      }
      const hint = panel.querySelector('.capture-stop-hint');
      hint.firstChild.data = direct ? 'Finish and save' : 'Stop dictation';
      hint.querySelector('kbd').textContent = direct ? 'Esc for draft' : 'Esc';
      if (direct) finish.removeAttribute('aria-keyshortcuts');
      else finish.setAttribute('aria-keyshortcuts','Escape');
      hint.hidden = !dictation || !active;
    }
    status.textContent = paused ? 'Recording paused.' : active ? (state === 'held' ? 'Recording. Release to keep.' : 'Recording.') :
      permission ? (recordAction === 'video' ? 'Waiting for camera and microphone access.' : 'Waiting for microphone access.') : '';
  }
  function updatePrimaryTools(buttons) {
    const { slot, mic } = voiceDock;
    for (const child of [...toolStrip.children]) if (child !== slot) child.remove();
    if (slot.parentNode !== toolStrip) toolStrip.append(slot);
    const index = buttons.indexOf(mic);
    toolStrip.prepend(...buttons.slice(0, index));
    toolStrip.append(...buttons.slice(index + 1));
    updateRecordingDock();
  }
  function downloadOriginal(item, url) {
    if (!exportFile) return element('a', 'Download original', { href: url, download: item.filename });
    const bound = identity, generation = epoch;
    return button('Download original', async () => {
      if (!current(bound, generation)) return;
      try { await exportFile({ blob: item.blob, filename: item.filename, isCurrent: () => current(bound, generation) }); }
      catch { if (current(bound, generation)) fail(problem('capture_export', 'The original could not be exported. Its draft is kept.')); }
    });
  }
  function draftWords(item) {
    const text = item.transcript?.text ?? item.liveCaption ?? '';
    return toolbar?.noteTools ? spokenParagraphs(text, item.transcript) : text;
  }
  function renderAudioDraft(item, url) {
    let entry = audioRows.get(item.id);
    if (!entry) {
      const row = element('li', '', { className: 'capture-audio-draft' });
      row.setAttribute('aria-label', item.filename);
      if (!item.durable) row.dataset.entering = '';
      const bound = identity, generation = epoch;
      const player = createVoicePlayer({ localURL: url, localPeaks: item.peaks, durationHint: item.duration, observe: false, waveformEnabled: false, isCurrent: () => current(bound, generation) });
      player.audio.setAttribute('aria-label', 'Original audio: ' + item.filename);
      const actions = element('div', '', { className: 'capture-audio-actions', hidden: true, id: 'audio-actions-' + item.id });
      function showActions(show) {
        actions.hidden = !show;
        more.setAttribute('aria-expanded', String(show));
      }
      const more = iconControl(button('', () => showActions(actions.hidden)), 'Audio options', 'more');
      more.classList.add('capture-audio-options');
      more.setAttribute('aria-controls', actions.id);
      showActions(false);
      actions.onkeydown = event => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        showActions(false);
        more.focus({ preventScroll: true });
      };
      const transcribe = button('', async () => {
        const latest = items.find(value => value.id === item.id);
        if (!latest || latest.transcriptionRequested) return;
        if (await processOriginal(item.id, 'transcribe', { again: !!latest.transcript })) {
          const restoreFocus = actions.contains(document.activeElement);
          showActions(false);
          if (restoreFocus) more.focus({ preventScroll: true });
        }
      });
      const discard = iconControl(button('', () => remove(item.id)), 'Remove audio', 'close');
      discard.classList.add('capture-remove-audio');
      discard.dataset.focusKey = item.id + '-remove';
      const transcript = element('p', '', { className: 'capture-media-transcript' });
      // Correct the transcript in place; never turn it into a typed Agent prompt.
      transcript.oninput = () => {
        if (!current(bound,generation) || !items.includes(item)) return;
        const text = transcript.innerText;
        entry.detail.textContent = '';
        entry.use.hidden = !text.trim() || !toolbar.onUseTranscript || toolbar.noteTools;
        entry.heading.hidden = entry.use.hidden;
        entry.transcribe.hidden = false;
        entry.transcribe.textContent = 'Transcribe again';
        entry.transcribe.setAttribute('aria-disabled','false');
        entry.row.removeAttribute('data-transcription-requested');
        item.reviewed = true;
        item.liveCaption = text;
        item.transcript = { text:text.trim()?text:'', provider:'user-edited', edited:true, derived:true, stream:true };
        item.transcriptionRequested = false;
        onChange(attachments(), {status,recording:!!recording,pendingPermission:!!permission,pendingPaste:pendingPastes.size>0 || finishingClips.size>0,caption,identity});
        void persist().catch(error => { if (current(bound,generation)) fail(error); });
      };
      const heading = element('div', '', { className: 'capture-audio-heading' });
      const detail = element('span');
      const use = button('Use text', () => {
        if (current(bound, generation) && items.includes(item)) toolbar.onUseTranscript?.(draftWords(item));
      });
      use.className = 'capture-use-text';
      use.title = 'Add a copy to your draft for editing';
      heading.append(detail, use);
      transcript.dir = 'auto';
      actions.append(transcribe, downloadOriginal(item, url));
      row.append(heading, transcript, player.element, more, discard, actions);
      entry = { row, player, transcribe, transcript, heading, use, detail };
      audioRows.set(item.id, entry);
    }
    const label = item.transcriptionRequested ? (toolbar.voiceOnly ? 'Transcription selected for Send' : 'Transcription selected for Save') :
      item.transcript ? 'Transcribe again' : toolbar.voiceOnly ? 'Transcribe after sending' : 'Transcribe after saving';
    entry.transcribe.textContent = label;
    entry.transcribe.setAttribute('aria-disabled', String(!!item.transcriptionRequested || jobs.has(item.id)));
    entry.row.toggleAttribute('data-transcription-requested', !!item.transcriptionRequested);
    const text = draftWords(item);
    const when = toolbar.voiceOnly ? 'send' : 'save';
    entry.detail.textContent = item.transcript?.stream || item.reviewed ? '' : item.transcript ? 'Transcript' :
      item.devicePreview && !item.transcriptionRequested ? (text ? 'On this Mac · Use text to keep' : 'No on-device text') :
      item.transcriptionConsentPending
      ? 'Transcription permission unconfirmed' : item.transcriptionRequested
      ? (text ? 'Preview · ' : '') + 'Full transcript on ' + when : text ? 'Live preview' : 'Audio only';
    entry.use.hidden = !text || !toolbar.onUseTranscript || (item.transcript?.stream && toolbar.noteTools);
    entry.heading.hidden = !entry.detail.textContent && entry.use.hidden || !text && !item.automaticTranscription && !toolbar.noteTools && !toolbar.voiceOnly;
    entry.transcribe.hidden = !!item.transcriptionRequested && !entry.heading.hidden;
    if (document.activeElement !== entry.transcript && entry.transcript.textContent !== text) entry.transcript.textContent = text;
    entry.transcript.hidden = !text && !item.reviewed;
    if (item.automaticTranscription && (!toolbar.inline || toolbar.voiceEdits) && !finishingClips.has(item.id)) {
      if (entry.transcript.contentEditable !== 'plaintext-only') entry.transcript.contentEditable = 'plaintext-only';
      entry.transcript.setAttribute('role','textbox');
      entry.transcript.setAttribute('aria-multiline','true');
    }
    entry.transcript.setAttribute('aria-label', item.transcript ? 'Derived transcript' : 'Live transcript preview');
    return entry.row;
  }
  function render() {
    if (!root || disposed) return;
    const activeElement=document.activeElement;
    const focusFinish = recording && voiceDock?.slot.dataset.state === 'pending' && activeElement === voiceDock.cancel;
    const focused = focusFinish ? 'finish-recording' : root.contains(activeElement) || chatControls?.contains(activeElement) || voiceDock?.panel.contains(activeElement) ? activeElement.dataset.focusKey : null;
    const toolbarFocus=toolStrip?.contains(activeElement)||moreTools?.contains(activeElement)||captionTools?.contains(activeElement)?activeElement.dataset.mediaAction:null;
    const list = originalList;
    for (const child of [...root.children]) if (child !== list) child.remove();
    const append = node => root.insertBefore(node, list);
    root.classList.add('capture-media');
    const controls = element('div', '', { className: 'capture-media-controls' });
    const picker = element('input', '', { type: 'file', multiple: true, hidden: true });
    picker.setAttribute('aria-label', 'Choose original files'); picker.onchange = () => { const files = [...picker.files]; picker.value = ''; selectFiles(files); };
    const camera = element('input', '', { type: 'file', accept: 'image/*', hidden: true }); camera.setAttribute('capture', 'environment'); camera.setAttribute('aria-label', 'Take or choose a photo'); camera.onchange = () => { const files = [...camera.files]; camera.value = ''; selectFiles(files); };
    const idle = !recording && !permission;
    const canUseLiveText = !!provider();
    const cannotCapture = !identity || !!directClip || toolbar?.canCapture?.()===false;
    const actions = [
      ['files',moreTools&&!toolbar?.mac&&!toolbar?.noteTools?'Attach file':'Add files','paperclip',() => picker.click(),cannotCapture],
      ['photo','Photo','camera',() => camera.click(),cannotCapture],
      ['voice',moreTools&&!toolbar?.mac&&!toolbar?.noteTools?'Record audio':'Record voice','mic',event => {
        if (toolbar && event.detail && ignoreVoiceClick) return;
        void startRecording();
      },!idle || cannotCapture],
      ['video','Record video','video',() => {
        void startRecording({ video: true });
        toolbar?.onSecondaryRecording?.();
      },!idle || cannotCapture],
    ];
    const buttons=actions.map(([key,label,symbol,action,disabled])=>{
      const mic = key === 'voice' && voiceDock?.mic;
      const control = mic || button(label, action, disabled);
      control.dataset.mediaAction = key;
      if (toolStrip) {
        control.classList.add('icon-button');
        control.title = mic ? (captureVoice?.available() ? 'Record voice with transcription when allowed in Privacy. Hold to talk and release to keep.' : 'Click to record. Hold to talk and release to keep.') : label;
        control.setAttribute('aria-label', label);
        if (!control.querySelector('svg')) control.innerHTML = toolbar.icon(symbol, 18);
        if (mic) {
          control.disabled = disabled;
          control.onclick = action;
          control.onpointerdown = beginVoiceHold;
          control.onkeydown = beginVoiceHold;
          control.oncontextmenu = event => event.preventDefault();
        }
      }
      return control;
    });
    const [files,photo,voice,video]=buttons;
    const macChat = toolbar?.voiceOnly && toolbar.mac;
    if (macChat) {
      for (const control of [files,photo,video]) {
        control.append(element('span',control.title));
        control.classList.remove('icon-button');
      }
    }
    if(toolbar?.inline)files.dataset.inlineAttach='';
    if(moreTools){
      updatePrimaryTools(toolbar.voiceOnly ? [voice] : [files, voice]);
      moreTools.replaceChildren(...(toolbar.voiceOnly ? [files, photo, video] : [photo, video]));
      if(macChat){
        const record=button('Record voice',()=>void startRecording(),!idle || cannotCapture);
        record.dataset.mediaAction='voice-draft';
        record.insertAdjacentHTML('afterbegin',toolbar.icon('mic',18));
        moreTools.append(record);
      }
    }else if(toolStrip)updatePrimaryTools(toolbar.noteTools?[files,voice,photo,video]:buttons);
    else {
      controls.append(...buttons);
      if (captureVoice?.available()) {
        controls.append(button('Record audio only', () => void startRecording({audioOnly:true}), !idle || cannotCapture));
      }
    }
    captionTools?.replaceChildren();
    const captionTarget=captionTools||moreTools;
    if(captionTarget){
      const automatic = captureVoice?.available();
      if (automatic || canUseLiveText || provider(true)) {
        const option = element('div', '', { className: macChat ? 'conversation-caption-actions' : 'capture-live-caption-option' });
        function noteOption(control, symbol, label, detail) {
          const hint = element('small', detail, {id:liveCaptionDescription+'-'+control.dataset.mediaAction});
          control.setAttribute('aria-label',label);
          control.setAttribute('aria-describedby',hint.id);
          control.replaceChildren(element('span',label),hint);
          control.insertAdjacentHTML('afterbegin',toolbar.icon(symbol,18));
          option.append(control);
        }
        if (automatic) {
          const audioOnly = button('Record audio only', () => {
            void startRecording({ audioOnly: true, live: false });
            toolbar.onSecondaryRecording?.();
          }, !idle || cannotCapture);
          audioOnly.dataset.mediaAction = 'voice';
          if (toolbar.noteTools) noteOption(audioOnly,'mic','Record audio only','No transcription');
          else {
            if (macChat) audioOnly.insertAdjacentHTML('afterbegin',toolbar.icon('mic',18));
            option.append(audioOnly);
          }
        }
        if (provider(true)) {
          const local = button('Live text on this Mac', () => {
            void startRecording({ device: true });
            toolbar.onSecondaryRecording?.();
          }, !idle || cannotCapture);
          local.dataset.mediaAction = 'voice-device';
          local.title = 'Preview using an installed dictation language. Choose Use text to keep a copy.';
          if(toolbar.noteTools)noteOption(local,'laptop','Record audio with live text','Preview on this Mac with dictation');
          else if(macChat){
            local.insertAdjacentHTML('afterbegin',toolbar.icon('annotation',18));
            local.title = 'Uses an installed dictation language. No audio is sent for this preview.';
            local.setAttribute('aria-description',local.title);
            option.append(local);
          } else option.append(local, element('span', 'Uses an installed dictation language. No audio is sent for this preview.'));
        }
        if (canUseLiveText) {
          const description = element('span', 'Sends recording audio to Doubao for a live preview.', { id: liveCaptionDescription });
          for (const [key, label] of [['voice', 'Record with live captions'], ['video', 'Record video with live captions']]) {
            if (key === 'voice' && automatic) continue;
            const live = button(label, () => {
              void startRecording({ video: key === 'video', live: true });
              toolbar.onSecondaryRecording?.();
            }, !idle || cannotCapture);
            live.dataset.mediaAction = key + '-live';
            const symbol=key==='video'?'video':'mic';
            if(toolbar.noteTools)noteOption(live,symbol,label,'Sends audio to Doubao for captions');
            else {
              live.setAttribute('aria-describedby', liveCaptionDescription);
              if (macChat) live.insertAdjacentHTML('afterbegin',toolbar.icon(symbol,18));
              option.append(live);
            }
          }
          if(!toolbar.noteTools)option.append(description);
        }
        if (macChat && (automatic || canUseLiveText)) {
          const modes = element('details', '', {className:'conversation-recording-modes'});
          const summary = element('summary','Recording options');
          summary.insertAdjacentHTML('afterbegin',toolbar.icon('sliders',18));
          modes.append(summary,option);
          captionTarget.append(modes);
        } else captionTarget.append(option);
      }
    }
    controls.append(picker,camera);
    if (!idle && !toolbar) {
      const finish=button('Finish recording',() => stopRecording()),cancel=button('Cancel recording',cancelRecording);
      finish.dataset.focusKey='finish-recording';cancel.dataset.focusKey='cancel-recording';
      if (recording && !recording.held && typeof recording.recorder.pause === 'function') {
        const pause = button(recording.pausedAt ? 'Resume recording' : 'Pause recording', togglePause);
        pause.dataset.focusKey = 'pause-recording';
        controls.append(pause);
      }
      controls.append(finish, cancel);
    }
    if (canUseLiveText && !toolbar && recording && !recording.automatic && !recording.device && !recording.liveTextRequested && recording.recorder.state === 'recording') {
      const session = recording;
      const group = element('div', '', { className: 'capture-media-live-text' });
      const enable = button('Enable live text', () => beginLiveText(session));
      const disclosure = element('span', 'Sends microphone audio for transcription.', { id: liveCaptionDescription });
      enable.dataset.focusKey = 'enable-live-text';
      enable.setAttribute('aria-describedby', disclosure.id);
      group.append(enable, disclosure);
      controls.append(group);
    }
    if (chatControls) chatControls.replaceChildren(controls);
    else append(compact ? picker : controls);
    if (recording && toolbar) updateRecordingFeedback(recording);
    if (status && (!compact || mediaIssue)) {
      const feedback = element('p', status, { className: 'capture-media-status' });
      feedback.setAttribute('role', 'status');
      const onlyAudio = items.length > 0 && items.every(item => mediaType(item.mime) === 'audio');
      const routineDraft = [draftKept, draftRecovered, originalKeeping].includes(status);
      if (((chat || toolbar) && routineDraft) ||
          toolbar && (permission || status === recordingCancelled ||
          (onlyAudio && status === 'Transcription will start after this note is saved.'))) {
        feedback.classList.add('capture-status-sr');
      }
      append(feedback);
    }
    renderLiveCaption();
    if (caption && !captureVoice?.root) { const preview = element('p', 'Live text preview · ' + caption); preview.setAttribute('aria-live', 'polite'); append(preview); }
    const rows = [];
    for (const item of items) {
      if (item.id === directClip) continue;
      let url = urls.get(item.id); if (!url) { url = URL.createObjectURL(item.blob); urls.set(item.id, url); }
      const type = mediaType(item.mime);
      // Recorded clips keep the inline player and live caption controls. Picked
      // audio files need their names so several tracks can be distinguished.
      if (toolStrip && type === 'audio' && (!chat || item.peaks || item.liveCaption || item.automaticTranscription)) {
        rows.push(renderAudioDraft(item, url));
        continue;
      }
      // Notes keep inline playback and transcription for audio and video.
      if (chat || (renderTile && (type === 'image' || type === 'file'))) {
        if (!tiles.has(item.id)) {
          tiles.set(item.id, renderTile(item, url, {
            remove, download: () => downloadOriginal(item, url), deferred: deferTranscription,
            transcribe: () => processOriginal(item.id, 'transcribe', { again: !!item.transcript }),
          }));
        }
        rows.push(tiles.get(item.id).row);
        continue;
      }
      const row = element('li'), name = element('span', item.filename, { className: 'capture-media-filename' }); row.append(name);
      if (type === 'image') row.append(element('img', '', { src: url, alt: item.filename }));
      if (type === 'audio' || type === 'video') { const preview = element(type, '', { src: url, controls: true, preload: 'metadata' }); preview.setAttribute('aria-label', 'Original ' + type + ': ' + item.filename); row.append(preview); }
      row.append(downloadOriginal(item, url));
      if (!compact && (type === 'audio' || type === 'video')) {
        const transcribe = button(item.transcriptionRequested ? 'Transcribe after saving' : item.transcript ? 'Transcribe again' : 'Create transcript', () => processOriginal(item.id, 'transcribe', { again: !!item.transcript }), jobs.has(item.id));
        transcribe.dataset.focusKey = item.id + '-transcribe'; row.append(transcribe);
        if (!item.transcript) row.append(element('small',deferTranscription?'Save the original before transcription starts.':'Transcription sends this original for processing.'));
      }
      const discard = button('Remove ' + item.filename, () => remove(item.id)); discard.dataset.focusKey = item.id + '-remove'; row.append(discard);
      if (compact) {
        discard.textContent = 'Remove';
        discard.setAttribute('aria-label', 'Remove ' + item.filename);
      }
      if (item.transcript || item.liveCaption) row.append(element('p', item.transcript?.text || item.liveCaption, { className: 'capture-media-transcript' }));
      if (item.transcript) row.append(element('small', 'Derived transcript · original file retained.'));
      rows.push(row);
    }
    // Keep active audio connected while retention progress or another file changes.
    const tray = chat || tiles.size > 0;
    list.classList.toggle('chat-attachment-list', tray);
    const added = tray && rows.length > list.childElementCount;
    const retainedRows = new Set(rows);
    for (const row of [...list.children]) if (!retainedRows.has(row)) row.remove();
    let next = list.firstElementChild;
    for (const row of rows) {
      if (row !== next) list.insertBefore(row, next);
      next = row.nextElementSibling;
    }
    if (added) list.scrollLeft = list.scrollWidth;
    // Keep keyboard focus on the same original action across progress updates.
    if (focused) {
      const focusable = [...root.querySelectorAll('[data-focus-key]')];
      if (chatControls) focusable.push(...chatControls.querySelectorAll('[data-focus-key]'));
      if (voiceDock && !idle) focusable.push(voiceDock.finish, voiceDock.cancel, voiceDock.pause);
      const matching = focusable.find(node => node.dataset.focusKey === focused && !node.hidden);
      const recordingEnded=idle&&['finish-recording','cancel-recording','pause-recording','enable-live-text'].includes(focused);
      const originalButton=recordingEnded?buttons.find(node=>node.dataset.mediaAction===recordAction&&!node.disabled):null;
      const opener=originalButton&&recordAction==='video'?(moreTools?.closest('details')?.querySelector('summary')||originalButton):originalButton;
      const afterRemoval = focused.endsWith('-remove')
        ? (chat ? root.closest('form')?.querySelector('textarea') : toolStrip?.querySelector('[data-media-action="voice"]:enabled'))
        : null;
      const afterLiveText = focused === 'enable-live-text' ? controls.querySelector('[data-focus-key=finish-recording]') : null;
      (matching || opener || afterLiveText || afterRemoval)?.focus({preventScroll:true});
    }
    if (toolbarFocus && !focused) {
      const replacement=buttons.find(node=>node.dataset.mediaAction===toolbarFocus.replace(/-(live|device)$/,''));
      const target=replacement?.disabled
        ? voiceDock.cancel : replacement;
      target?.focus({preventScroll:true});
    }
  }
  function mount(mountPoint, controlsRoot = null) {
    chatControls = controlsRoot;
    if (!mountPoint?.replaceChildren) throw new TypeError('Capture needs a mount element.');
    unbindRoot?.(); root = mountPoint; unbindRoot = bindInput(root);
    originalList ||= element('ul', '', { className: 'capture-media-originals' });
    originalList.setAttribute('aria-label', 'Unsent original files');
    root.replaceChildren(originalList);
    refreshIdentity(); render(); return api;
  }
  function dispose() { if (disposed) return; epoch++; endVoiceHold(); pendingPastes.clear(); cancelPermission(); removeVoiceShortcut(); abortJobs(); cancelActiveRecording(true); revokeURLs(); for (const unbind of inputBindings) unbind(); disposed = true; root?.replaceChildren(); chatControls?.replaceChildren(); if(captureVoice?.root)captureVoice.root.replaceChildren(); toolStrip?.replaceChildren(); moreTools?.replaceChildren(); captionTools?.replaceChildren(); root = null; items = []; }
  const api = { mount, settle, attachments, dismissSelectionError, selectFiles, handlePaste, handleDrop, handleDragOver, bindInput, startRecording, stopRecording, togglePause, clear, restore, dispose, remove, removeMany, cancelRecording, refreshIdentity,
    chooseFiles: () => { if (refreshIdentity()) root?.querySelector('input[type="file"]')?.click(); },
    upload: itemId => processOriginal(itemId, 'upload'),
    transcribe: (itemId, options) => processOriginal(itemId, 'transcribe', options), transcribeSaved };
  return api;
}

// Tap the same microphone as MediaRecorder. A memory-only lead-in covers
// privacy lookup, socket setup and a slow or proxied connection. Only an
// approved, ready connection may consume samples. This tap never owns or
// changes the original recording.
function microphoneFeed(stream, onLevel = () => {}, bufferSpeech = true, leadFrames = 8) {
  const audio = new AudioContext();
  // One 200 ms frame of 16 kHz mono PCM is 6.4 KB. A service advertising a
  // larger lead permits up to 9 s (45 frames, 288 KB) while a live connection
  // starts; older services keep the 1.6 s queue. Overflow marks the take
  // incomplete so a provider final cannot stand in for audio it never received.
  const maximumLeadFrames = Number.isInteger(leadFrames) ? Math.max(1, Math.min(45, leadFrames)) : 8;
  const pending = [];
  let source, processor, silent, sink, closed = false, paused = false, complete = true, pumpTimer = null;
  let frame = new Int16Array(3200), length = 0, phase = 0;
  const stopPump = () => { if (pumpTimer) { clearTimeout(pumpTimer); pumpTimer = null; } };
  const release = () => {
    if (closed) return;
    closed = true;
    stopPump();
    if (processor) { processor.onaudioprocess = null; processor.disconnect(); }
    source?.disconnect(); silent?.disconnect();
    pending.length = 0; sink = null;
    if (audio.state !== 'closed') void audio.close().catch(() => {});
  };
  function pump() {
    if (pumpTimer || closed || !sink || !pending.length) return;
    // A backlog drains one frame every 10 ms so a slow remote socket is not
    // flooded, while live frames keep their order behind the lead-in.
    const bytes = pending.shift();
    if (sink(bytes) === false) {
      pending.unshift(bytes);
      pumpTimer = setTimeout(() => { pumpTimer = null; pump(); }, 10);
      return;
    }
    if (pending.length) pumpTimer = setTimeout(() => { pumpTimer = null; pump(); }, 10);
  }
  function deliver() {
    if (!length) return;
    const bytes = frame.buffer.slice(0, length * 2);
    length = 0;
    if (sink) { pending.push(bytes); pump(); }
    else if (bufferSpeech) {
      if (pending.length === maximumLeadFrames) { pending.shift(); complete = false; }
      pending.push(bytes);
    }
  }
  try {
    source = audio.createMediaStreamSource(stream);
    processor = audio.createScriptProcessor(2048, 1, 1);
    silent = audio.createGain(); silent.gain.value = 0;
    const ratio = audio.sampleRate / 16000;
    processor.onaudioprocess = event => {
      if (closed || paused) return;
      const samples = event.inputBuffer.getChannelData(0);
      let squares = 0;
      for (const sample of samples) squares += sample * sample;
      onLevel(Math.sqrt(squares / samples.length));
      if (!bufferSpeech && !sink) return;
      // Carry fractional phase between 44.1 or 48 kHz audio blocks.
      for (; phase < samples.length; phase += ratio) {
        const i = Math.floor(phase);
        const sample = Math.max(-1, Math.min(1, samples[i] + (samples[Math.min(i + 1, samples.length - 1)] - samples[i]) * (phase - i)));
        frame[length++] = Math.round(sample * (sample < 0 ? 32768 : 32767));
        if (length === frame.length) deliver();
      }
      phase -= samples.length;
    };
    source.connect(processor); processor.connect(silent); silent.connect(audio.destination);
    void audio.resume().catch(() => {});
  } catch (error) { release(); throw error; }

  return {
    get complete() { return complete; },
    get running() { return !closed && audio.state === 'running'; },
    attach(send) {
      if (closed) return;
      sink = send;
      pump();
    },
    detach(send, flush) {
      if (sink !== send) return null;
      stopPump();
      if (flush && length) {
        pending.push(frame.buffer.slice(0, length * 2));
        length = 0;
      } else if (flush) length = 0;
      sink = null;
      return pending.splice(0);
    },
    pause(value) {
      paused = value; complete = false; stopPump();
      pending.length = length = phase = 0;
      if (!value && !closed) void audio.resume().catch(() => {});
    },
    discard() { complete = false; bufferSpeech = false; stopPump(); pending.length = length = phase = 0; },
    release,
  };
}

/** Supply an authenticated host transport. Requests stay account-bound and
 * only a provider final after our finish frame can confirm a full take. */
export function createLiveCaptionBridge({ connect } = {}) {
  if (typeof connect !== 'function') throw new TypeError('Live text requires an authenticated host connection.');
  return {
    enabled: true,
    async start({ stream, feed, identity, signal, onReady = () => {}, onCaption = () => {}, onError = () => {} }) {
      let closed = false, ready = false, finishing = false, channel, timeout, flushTimer;
      const owned = !feed;
      let settleFinal;
      const finalized = new Promise(resolve => { settleFinal = resolve; });
      const cleanup = () => {
        if (closed) return;
        closed = true;
        settleFinal(null);
        clearTimeout(timeout); clearTimeout(flushTimer);
        signal?.removeEventListener('abort', cancel);
        feed?.detach(send, false);
        if (owned) feed?.release();
        channel?.cancel?.();
      };
      const cancel = () => cleanup();
      const fail = () => {
        if (!closed && !finishing && !signal?.aborted) onError(problem('caption_unavailable', 'Live text is unavailable. Original recording continues.'));
        cleanup();
      };
      const send = bytes => {
        if (closed || signal?.aborted) return true;
        if (typeof channel?.bufferedAmount === 'function' && channel.bufferedAmount() > 32000) return false;
        try { channel.sendPCM(bytes); return true; } catch { fail(); return true; }
      };
      const startSending = () => {
        if (!ready || !channel || closed) return;
        clearTimeout(timeout);
        feed.attach(send);
        if (!closed) onReady();
      };
      function finish() {
        if (closed || finishing) return;
        finishing = true;
        if (!ready) return cleanup();
        // The real transport accepts a partial packet at the end. Retain
        // late final words briefly, without delaying local audio retention.
        // Frames still queued behind a slow connection must reach the
        // provider before its finish marker, in their original order.
        const remaining = feed.detach(send, channel.drainsFinal === true) || [];
        if (owned) feed.release();
        const finishChannel = () => {
          if (closed) return;
          try { channel.finish(); } catch { return cleanup(); }
          if (channel.drainsFinal && !closed) timeout = setTimeout(cleanup, 4000);
          else cleanup();
        };
        let index = 0;
        const deadline = performance.now() + 2000;
        const drain = () => {
          flushTimer = null;
          if (closed) return;
          if (index >= remaining.length) return finishChannel();
          if (send(remaining[index]) === false) {
            if (performance.now() >= deadline) { feed.discard?.(); return finishChannel(); }
            flushTimer = setTimeout(drain, 10); return;
          }
          index++;
          if (index >= remaining.length) return finishChannel();
          flushTimer = setTimeout(drain, 10);
        };
        drain();
      }
      try {
        if (signal?.aborted) throw problem('caption_cancelled', 'Live text was cancelled.');
        feed ||= microphoneFeed(stream);
        signal?.addEventListener('abort', cancel, { once: true });
        timeout = setTimeout(fail, 8500);
        channel = await connect({ identity, signal, onEvent: event => {
          if (closed || signal?.aborted) return;
          if (event?.type === 'ready') { ready = true; startSending(); }
          else if (event?.type === 'caption') {
            if (event.text) onCaption(String(event.text));
            if (finishing && event.final === true) {
              if (event.provider === 'doubao' && feed.complete !== false && typeof event.text === 'string' && event.text.trim())
                settleFinal(event.text.trim());
              cleanup();
            }
          } else if (event?.type === 'error') fail();
        } });
        if (closed || signal?.aborted) { channel?.cancel?.(); return { finish, cancel }; }
        if (typeof channel?.sendPCM !== 'function') throw problem('caption_transport', 'The live-text connection is unavailable.');
        startSending();
        return { finish() { finish(); return channel.drainsFinal ? finalized : null; }, cancel, drainsFinal: channel.drainsFinal === true };
      } catch (error) { cleanup(); throw error; }
    },
  };
}
