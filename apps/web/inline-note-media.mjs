import { chatAttachment as attachmentTile } from './chat-attachment.mjs';
import { createCaptureMedia } from './capture-media.mjs';
import { workspaceIdentity, identityKey } from './workspace-drafts.mjs';
import { activeTranslator } from './interface-language.mjs';
const say = (key, args) => activeTranslator()(key, args);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const scope = owner => owner ? JSON.stringify([owner.origin, owner.userId, owner.workspaceKey]) : '';
const kind = mime => mime.startsWith('image/') ? 'image' : mime.startsWith('audio/') ? 'audio' : mime.startsWith('video/') ? 'video' : 'file';
const failure = (code, message) => Object.assign(new Error(message), { code });

/** Original attachments for the existing inline writer. The host owns text,
 * delivery and account transport. Only Save grants delivery authority; this
 * variant never requests a brief response, transcription or image analysis.
 */
export function createInlineNoteMedia({ getIdentity, drafts, request, readPastedImage, delivery, onChange = () => {}, onQueued = () => {}, onError = () => {}, draftKey = 'mac-inline-note-media', source = 'macos' } = {}) {
  if (typeof getIdentity !== 'function' || typeof request !== 'function' || !drafts?.save || !delivery?.enqueueRecord || !delivery?.flush) throw new TypeError(say('inline.requireDeps'));
  const submissionKey = draftKey + '-submission';
  let identity = workspaceIdentity(getIdentity()), epoch = 0, disposed = false, submission = null, saveFlight = null, restoreFlight = null;
  let panel = null, feedback = null, status = '', pendingPaste = false, mediaFailed = false;
  const owner = () => workspaceIdentity(getIdentity());
  const current = (bound, generation) => !disposed && epoch === generation && identityKey(bound) === identityKey(owner());
  const storage = bound => drafts.forIdentity?.(bound) || drafts;
  function refreshIdentity() {
    const next = owner();
    if (identityKey(next) !== identityKey(identity)) {
      identity = next; epoch++; submission = null; saveFlight = null; restoreFlight = null; status = ''; pendingPaste = false;
    }
    return !!identity && !disposed;
  }
  function notify(items = capture.attachments(), announce = true) {
    refreshIdentity();
    if (feedback) { feedback.textContent = pendingPaste ? say('capture.readingImage') : status; feedback.hidden = !feedback.textContent; }
    if (panel) panel.hidden = !items.length && !submission && !saveFlight && !pendingPaste && !mediaFailed && !status;
    if (!disposed && announce) onChange(items, { hasMedia: !!(items.length || submission || pendingPaste), saving: !!saveFlight || pendingPaste, pending: !!submission, status, identity });
  }
  function report(error) { if (!disposed) { status = error.message || say('inline.retainedTryAgain'); notify(); onError(error); } }
  const capture = createCaptureMedia({ getIdentity, drafts, request, readPastedImage, draftKey, compact: true, attachmentTile,
    onChange: (items, details) => { pendingPaste = details.pendingPaste; mediaFailed = details.failed; notify(items); } });
  function attachments() { refreshIdentity(); return capture.attachments(); }
  // An uncertain Save remains actionable even if its draft cleanup completed.
  function hasMedia() { return !!(attachments().length || submission || pendingPaste); }
  function mount(slot) {
    if (!slot?.replaceChildren) throw new TypeError(say('inline.requireSlot'));
    refreshIdentity();
    if (!panel) {
      const document = slot.ownerDocument || globalThis.document;
      panel = document.createElement('section'); panel.className = 'inline-note-media'; panel.setAttribute('aria-label', say('inline.unsentAttachments'));
      const originals = document.createElement('div'); feedback = document.createElement('p'); feedback.className = 'capture-media-status'; feedback.setAttribute('role', 'status');
      panel.append(originals, feedback); capture.mount(originals);
    }
    // Move the retained panel when the surrounding Mac shell rerenders.
    if (panel.parentNode !== slot) slot.replaceChildren(panel);
    notify(undefined, false); return api;
  }
  function validate(value, bound) {
    if (!value) return null;
    const frozen = value.submission;
    if (value.version !== 1 || scope(value.owner) !== scope(bound) || !frozen || !UUID.test(frozen.key || '') || value.key !== frozen.key || !UUID.test(frozen.body?.id || '') || typeof frozen.body.text !== 'string' || frozen.askFeedback !== false || frozen.body.meta?.source !== source || !Array.isArray(frozen.media) || frozen.media.length > 20 || frozen.media.some(item => !(item.blob instanceof Blob) || !item.blob.size || !UUID.test(item.id || '') || !UUID.test(item.key || '') || typeof item.filename !== 'string' || typeof item.mime !== 'string' || item.transcriptionRequested !== false)) throw failure('inline_submission', say('inline.retainedReview'));
    return frozen;
  }
  function restore() {
    if (!refreshIdentity()) { capture.refreshIdentity(); notify(); return Promise.resolve(); }
    if (restoreFlight) return restoreFlight;
    const bound = identity, generation = epoch, previous = submission;
    const task = (async () => {
      try {
        const [value] = await Promise.all([storage(bound).read(submissionKey), capture.restore({ merge: true })]);
        if (!current(bound, generation)) return;
        if (submission === previous) submission = validate(value, bound);
        if (submission) status = say('inline.previousSaveKept');
        notify();
      } catch (error) { if (current(bound, generation)) report(error); throw error; }
    })();
    restoreFlight = task;
    task.catch(() => { if (restoreFlight === task) restoreFlight = null; });
    return task;
  }
  function save(text) {
    if (!refreshIdentity()) { report(failure('draft_identity', say('inline.signInToSave'))); return Promise.resolve(null); }
    if (saveFlight) return saveFlight;
    if (typeof text !== 'string') { report(failure('inline_text', say('inline.keepText'))); return Promise.resolve(null); }
    const bound = identity, generation = epoch;
    const task = saveOriginal(text, bound, generation);
    saveFlight = task; notify();
    task.finally(() => { if (saveFlight === task) { saveFlight = null; if (current(bound, generation)) notify(); } });
    return task;
  }
  async function saveOriginal(text, bound, generation) {
    try {
      await restore(); await capture.settle(); if (!current(bound, generation)) return null;
      const selected = attachments();
      if (!submission) {
        if (!text.trim() && !selected.length) throw failure('inline_empty', say('capture.empty'));
        const media = selected.map(item => ({ ...item, transcript: null, transcriptionRequested: false }));
        submission = { key: crypto.randomUUID(), body: { id: crypto.randomUUID(), text, kind: text.trim() ? 'text' : media.length === 1 ? kind(media[0].mime) : 'file', meta: { source }, captured_at: new Date().toISOString() }, media, askFeedback: false };
      }
      const frozen = submission;
      status = say('notes.saving'); notify();
      // Persist the exact caller identity and payload before enqueue. A lost
      // local acknowledgement or reload must replay this same note and key.
      await storage(bound).save(submissionKey, { version: 1, owner: bound, key: frozen.key, submission: frozen });
      if (!current(bound, generation)) return null;
      const receipt = await delivery.enqueueRecord(frozen);
      if (!current(bound, generation)) return null;
      await capture.removeMany(frozen.media.map(original=>original.id));
      if (!current(bound, generation)) return null;
      const cleared = await storage(bound).remove(submissionKey, { expectedKey: frozen.key });
      if (!current(bound, generation)) return null;
      if (cleared?.removed === false) throw failure('inline_submission_changed', say('inline.newerSaveNeedsReview'));
      submission = null; status = ''; notify();
      const item = { id: receipt.id, key: receipt.key, kind: 'record', owner: bound, body: frozen.body, media: frozen.media, askFeedback: false, status: receipt.status };
      onQueued(receipt, item);
      if (current(bound, generation)) Promise.resolve(delivery.flush()).catch(error => { if (current(bound, generation)) report(error); });
      return receipt;
    } catch (error) { if (current(bound, generation)) report(error); return null; }
  }
  async function settle() { refreshIdentity(); await capture.settle(); }
  async function prepareClose() {
    if (!refreshIdentity()) return;
    const bound = identity, generation = epoch;
    if (saveFlight) await saveFlight;
    await settle(); if (!current(bound, generation)) return;
    if (attachments().some(item => !item.durable)) throw failure('draft_storage', say('inline.stillKeeping'));
    if (submission) await storage(bound).save(submissionKey, { version: 1, owner: bound, key: submission.key, submission });
  }
  function dispose() { if (disposed) return; disposed = true; epoch++; capture.dispose(); panel?.remove(); panel = null; feedback = null; }
  const api = { mount, bindInput: element => capture.bindInput(element), chooseFiles: () => capture.chooseFiles(), attachments, hasMedia, restore, settle, prepareClose, save, dispose };
  return api;
}
