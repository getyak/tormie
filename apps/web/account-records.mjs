import {voiceStateLabel} from './voice-player.mjs';
import { escapeHTML as esc, supportsImagePreview } from './api.mjs';
import { workspaceIdentity, identityKey } from './workspace-drafts.mjs';

// Keep raw metadata spelling in the source; only supported paths become navigation.
const recordTagPath=value=>{
  if(typeof value!=='string')return null;
  const label=(value.startsWith('#')?value:value.trim()).replace(/^#/,'');
  return !label||label.length>199||/[#\u0000-\u001f\u007f]/u.test(label)||label.split('/').some(part=>!part.trim())?null:'#'+label;
};
const clone = value => structuredClone(value);
const hasDerivedBody = record => record.meta?.text_layer === 'derived_transcript'
  || (!record.meta?.text_layer && record.meta?.source === 'ios' && record.kind === 'audio' && record.meta?.transcript?.derived === true);
const snapshots = result => {
  const values = new Map();
  for (const item of result.versions || []) { const record = item.snapshot || item; if (Number.isSafeInteger(record.version)) values.set(record.version, record); }
  if (result.record && Number.isSafeInteger(result.record.version)) values.set(result.record.version, result.record);
  return [...values.values()].sort((a, b) => a.version - b.version);
};
const canTranscribe = record => record?.kind === 'audio' && record.assets?.some(asset => asset.mime_type?.startsWith('audio/')) && (!record.text || record.meta?.text_layer === 'derived_transcript');
function originalMarkup(text, source) {
  const quote = source?.quote;
  if (typeof quote !== 'string' || !quote || source.coordinate && source.coordinate !== 'original_text') return esc(text);
  const span = source.span;
  const start = span ? span.start : text.indexOf(quote);
  const end = span ? span.end : start + quote.length;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || (span && span.unit !== 'utf16') || text.slice(start, end) !== quote) return esc(text);
  if (!span && text.indexOf(quote, start + 1) >= 0) return esc(text);
  return esc(text.slice(0, start)) + '<mark class="ar-library-source">' + esc(quote) + '</mark>' + esc(text.slice(end));
}
const reminderKey = 'account-record-reminders';
const dateInput = value => { const date = new Date(value); return new Date(date - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };

/** Unchanged shared Web/WKWebView surface. Requests and callbacks carry the
 * captured account; importing or inspecting a source never authorizes a run. */
export function createAccountRecords({ root, request, getIdentity, drafts, sharing, onReference = () => {}, onChanged = () => {}, scheduleReminder, cancelReminder, openExternal, reminders: reminderManager, onClose, onTag,capabilities={} }) {
  let disposed = false, revision = 0, identity = null, storage = drafts, args = {}, mode = '', result = null, selected = null, selectedVersion = null;
  let edit = null, latest = null, busy = false, message = '', records = [], catalog = [], cursor = null, total = 0, reminders = [], reminderDate = '', editingReminder = null;
  let writeQueue = Promise.resolve(), reminderTimer = null, transcription = null, reviewedTranscriptVersion = null, loadRevision = 0;
  let versionRevision = 0, readingVersion = false;
  const versionPages = capabilities.record_version_pages === true && capabilities.exact_record_versions === true;
  const transcribable=record=>canTranscribe(record)||(capabilities.voice_jobs===true&&record?.assets?.some(asset=>/^(audio|video)\//.test(asset.mime_type||'')));
  let voiceTimer;
  const urls = new Set(), viewers = new Set(), native = new Map();
  const ownerOptions = () => ({ identity: clone(identity), expectedUserID: identity?.userId, expectedOrigin: identity?.origin, expectedGeneration: identity?.generation });
  function releaseMedia() { for (const viewer of viewers) { viewer.close?.(); viewer.remove(); } viewers.clear(); for (const url of urls) URL.revokeObjectURL(url); urls.clear(); }
  function revokeReminders() {
    clearTimeout(reminderTimer); reminderTimer = null;
    for (const value of native.values()) Promise.resolve().then(() => cancelReminder?.(value)).catch(() => {});
    native.clear();
  }
  function valid(token = revision) {
    if (disposed || token !== revision) return false;
    if (!identity || identityKey(identity) !== identityKey(workspaceIdentity(getIdentity()))) {
      revision++; revokeReminders(); releaseMedia(); root.replaceChildren(); root.textContent = 'Account changed. Reopen the original in its account.'; return false;
    }
    return true;
  }
  const monitor = setInterval(() => { if (identity && !disposed) valid(); }, 500);
  function status(text) { message = text; const node = root.querySelector('[data-status]'); if (node) node.textContent = text; }
  function persist(key, value) {
    const retained = clone(value), ownerStorage = storage, token = revision;
    writeQueue = writeQueue.catch(() => {}).then(() => ownerStorage.save(key, retained));
    return writeQueue.then(() => { if (valid(token)) status('Draft saved on this device.'); }).catch(error => { if (valid(token)) status(error.message || 'Device storage did not confirm this draft. Keep this editor open.'); throw error; });
  }
  const editKey = id => 'account-record-edit:' + id;
  const restorationPrefix = id => 'account-record-text-restoration:' + id + ':';
  const activeEditKey = () => edit.restoreFromVersion ? restorationPrefix(result.record.id) + edit.draftID : editKey(result.record.id);
  const transcriptKey = () => 'account-record-transcript:' + result.record.id;
  const source = record => ({ record_id: record.id, version: record.version, quote: record.text || '', purpose: 'reference' });
  async function readRestoration(id, version, ownerStorage) {
    if (capabilities.record_text_restoration !== true) return null;
    const keys = await ownerStorage.keys(restorationPrefix(id));
    const pending = (await Promise.all(keys.map(key => ownerStorage.read(key)))).filter(Boolean);
    return pending.find(draft => draft.restoreFromVersion === version) || pending[0] || null;
  }
  function resumeEdit(draft) {
    edit = draft;
    latest = edit && edit.expectedVersion !== result.record.version && !(edit.restoreFromVersion && edit.attempted) ? result.record : null;
  }
  async function beginEdit(token = revision) {
    if (!selected || selected.version !== result.record.version) { status('Reopen the latest version before editing this original.'); return; }
    if (!edit || edit.restoreFromVersion) {
      const draft = await storage.read(editKey(result.record.id));
      if (!valid(token)) return;
      if (!selected || selected.version !== result.record.version) return;
      if (!edit || edit.restoreFromVersion) {
        resumeEdit(draft || { text: result.record.text || '', expectedVersion: result.record.version, key: crypto.randomUUID() });
        if (!draft) await persist(activeEditKey(), edit);
      }
    }
    if(valid(token)){render();root.querySelector('[data-edit-form] textarea')?.focus();}
  }
  function canRestoreText() {
    return capabilities.record_text_restoration === true && !edit && selected && selected.version < result.record.version
      && !hasDerivedBody(selected) && !hasDerivedBody(result.record) && selected.text !== result.record.text
      && (selected.text.trim() || result.record.assets?.length);
  }
  async function reviewRestoration(token) {
    if (!canRestoreText()) return;
    edit = { text: selected.text, restoreFromVersion: selected.version, expectedVersion: result.record.version, draftID: crypto.randomUUID(), key: crypto.randomUUID() };
    await persist(activeEditKey(), edit);
    if (valid(token)) { render(); root.querySelector('[data-restore-title]')?.focus(); }
  }
  async function call(path, options = {}, token = revision) {
    if (!valid(token)) throw new Error('The account changed. Reopen this original.');
    const value = await request(path, { ...options, ...ownerOptions() });
    if (!valid(token)) throw new Error('The account changed. Reopen this original.');
    return value;
  }
  const recordPath = id => '/records/' + encodeURIComponent(id);
  const cachedVersion = (state, version) => snapshots(state).find(record => record.version === version) || null;
  const validVersion = version => Number.isSafeInteger(version) && version > 0;
  function checkedVersionPage(page) {
    if (!validVersion(page?.current_version) || !Array.isArray(page.versions) || !page.versions.every(validVersion)
      || page.next_before_version !== null && !validVersion(page.next_before_version)) {
      throw new Error('This note history could not be confirmed. Try opening it again.');
    }
    return page;
  }
  function mergeVersionHistory(fresh, previous) {
    if (!previous?.history) return fresh;
    const versions = new Set(previous.history.versions);
    const overlaps = fresh.history.versions.some(version => versions.has(version));
    for (const version of fresh.history.versions) versions.add(version);
    return { record: fresh.record, versions: snapshots(previous), history: {
      versions: [...versions], before: overlaps ? previous.history.before : fresh.history.before,
    } };
  }
  async function readRecordState(id, token, previous = null) {
    const path = recordPath(id);
    if (!versionPages) return call(path, {}, token);
    const page = checkedVersionPage(await call(path + '/versions', {}, token));
    if (page.record?.id !== id || page.current_version !== page.record.version) {
      throw new Error('This note history could not be confirmed. Try opening it again.');
    }
    return mergeVersionHistory({ record: page.record, versions: [], history: { versions: page.versions, before: page.next_before_version } }, previous);
  }
  async function readVersion(state, version, token) {
    if (!validVersion(version)) return null;
    const cached = cachedVersion(state, version);
    if (cached || !versionPages) return cached;
    try {
      const { record } = await call(recordPath(state.record.id) + '/versions/' + version, {}, token);
      if (record?.id !== state.record.id || record.version !== version) throw new Error('The selected note version could not be confirmed.');
      return record;
    } catch (error) {
      if (error.status === 404 && error.code === 'source_version_missing') return null;
      throw error;
    }
  }
  function retainVersion(state, record) {
    if (record && state.history && !cachedVersion(state, record.version)) state.versions.push(record);
  }
  function applySavedVersion(record) {
    const versions = [...snapshots(result), record];
    result = { ...result, record: record.version >= result.record.version ? record : result.record, versions };
  }
  function renderHistoryUpdate() {
    const active = document.activeElement;
    const editing = active?.matches('[data-edit-form] textarea') && root.contains(active);
    const selection = editing ? [active.selectionStart, active.selectionEnd] : null;
    const name = root.contains(active) ? active.getAttribute('aria-label') : null;
    const focus = editing ? '[data-edit-form] textarea' : ['Saved version', 'Reminder time'].includes(name) ? `[aria-label="${name}"]` : null;
    render();
    const control = focus && root.querySelector(focus);
    control?.focus({ preventScroll: true });
    if (control && selection) control.setSelectionRange(...selection);
  }
  async function reconcileVersionPages(token) {
    if (!result?.history || !valid(token)) return;
    const id = result.record.id;
    let fresh;
    try { fresh = await readRecordState(id, token); }
    catch { return; } // The confirmed receipt stays visible while offline.
    if (!valid(token) || result?.record.id !== id || fresh.record.version < result.record.version) return;
    const previous = result;
    const known = new Set(previous.history.versions);
    const newer = fresh.record.version > previous.record.version;
    if (!newer && fresh.history.versions.every(version => known.has(version))) return;
    const record = newer ? fresh.record : previous.record;
    result = mergeVersionHistory({ ...fresh, record }, previous);
    if (selectedVersion === record.version) selected = record;
    if (newer && edit) resumeEdit(edit);
    renderHistoryUpdate();
    if (newer) onChanged(record);
  }
  async function changeVersion(version, token) {
    const ticket = ++versionRevision;
    const state = result;
    selectedVersion = version; selected = cachedVersion(state, version); reminderDate = ''; editingReminder = null; releaseMedia();
    readingVersion = versionPages && !selected;
    renderHistoryUpdate();
    if (!readingVersion) return;
    try {
      const record = await readVersion(state, version, token);
      if (!valid(token) || ticket !== versionRevision) return;
      retainVersion(result, record); selected = record;
    } catch (error) {
      if (valid(token) && ticket === versionRevision) status(error.message);
    } finally {
      if (valid(token) && ticket === versionRevision) { readingVersion = false; renderHistoryUpdate(); }
    }
  }
  async function loadOlderVersions(token) {
    const { before } = result.history;
    if (!before) return;
    const page = checkedVersionPage(await call(recordPath(result.record.id) + '/versions?before_version=' + before, {}, token));
    result.history.versions = [...new Set([...result.history.versions, ...page.versions])];
    if (result.history.before === before) result.history.before = page.next_before_version;
  }
  function bind(selector, event, operation) {
    root.querySelectorAll(selector).forEach(node => node.addEventListener(event, e => {
      const token = revision; if (!valid(token)) return;
      Promise.resolve().then(() => { if (valid(token)) return operation(e, node, token); }).catch(error => { if (valid(token)) status(error.message || 'The action was not confirmed. Try again.'); });
    }));
  }
  async function act(operation) {
    if (busy || !valid()) return;
    const token = revision; busy = true; render();
    try { await operation(token); } catch (error) { if (valid(token)) status(error.message || 'The action was not confirmed. Try again.'); }
    finally { if (valid(token)) { busy = false; render(); } }
  }
  function reminderUI() {
    const relevant = reminders.filter(item => item.source?.record_id === result?.record?.id);
    return `<section class="ar-reminders" aria-label="Record reminders"><h3>Reminders</h3><p>${scheduleReminder ? 'This device can schedule notifications using private, generic text.' : 'Browser reminders work only while this tab remains open. Closing this tab stops checks; overdue reminders appear when you reopen it.'}</p>${relevant.map(item => `<div class="ar-reminder"><strong>${item.state === 'due' ? 'Reminder due' : 'Saved reminder'}</strong><span>Version ${item.source.version} · ${esc(new Date(item.at).toLocaleString())}</span><button type="button" data-reminder-open="${esc(item.id)}">Inspect reminder version ${item.source.version}</button><button type="button" data-reminder-change="${esc(item.id)}">Change reminder</button><button type="button" data-reminder-cancel="${esc(item.id)}">Cancel reminder</button></div>`).join('')}<form data-reminder><label>Reminder time<input type="datetime-local" aria-label="Reminder time" value="${esc(reminderDate)}" required></label><p>For this original, version ${selected?.version ?? selectedVersion}.</p><button type="submit" ${busy || !selected ? 'disabled' : ''}>Save reminder</button></form></section>`;
  }
  function transcriptRecoveryUI() {
    if (!transcription?.conflict) return '';
    const current = result.record;
    return `<section class="ar-conflict" role="region" aria-label="Transcription conflict"><h3>The transcription request was rejected</h3><p>The request for version ${transcription.expected_version} cannot be retried. Inspect the latest saved version before authorizing another transcription.</p><p>Latest saved version: ${current.version}. Original audio and earlier versions remain available.</p><button type="button" data-inspect-latest-transcript>Inspect latest version ${current.version}</button><button type="button" data-transcribe-latest ${busy || reviewedTranscriptVersion !== current.version || !transcribable(current) ? 'disabled' : ''}>Transcribe latest audio</button><p>Starting again sends the saved original audio to the configured speech provider with a new request.</p></section>`;
  }
  function editUI() {
    if (!edit) return '';
    if (!edit.restoreFromVersion) {
      return `<form data-edit-form><h3>Save a new version</h3><p>The previous saved versions and imported source remain available.</p><label>New version text<textarea aria-label="New version text" rows="8">${esc(edit.text)}</textarea></label><button type="submit" ${busy || latest ? 'disabled' : ''}>Save new version</button><button type="button" data-discard-edit>Discard edit draft</button></form>`;
    }
    const base = cachedVersion(result, edit.expectedVersion);
    const canSave = capabilities.record_text_restoration === true && base && !hasDerivedBody(base) && base.text !== edit.text
      && (edit.text.trim() || base.assets?.length);
    return `<form data-edit-form aria-labelledby="ar-restore-title">
      <h3 id="ar-restore-title" data-restore-title tabindex="-1">Review text restoration</h3>
      <div class="ar-comparison">
        <div><h4>Text from version ${esc(edit.restoreFromVersion)}</h4><pre>${esc(edit.text)}</pre></div>
        <div><h4>${edit.expectedVersion === result.record.version ? 'Current version' : 'Reviewed version'} ${esc(edit.expectedVersion)}</h4><pre>${esc(base?.text ?? '')}</pre></div>
      </div>
      ${base?.text === edit.text ? '<p>The reviewed version already has these words.</p>' : ''}
      <div class="ar-actions"><button type="submit" ${busy || latest || !canSave ? 'disabled' : ''}>${edit.attempted ? 'Retry restoration' : 'Restore as new version'}</button><button type="button" data-discard-edit>Discard restoration draft</button></div>
    </form>`;
  }
  function noteEditSourceUI(record) {
    const source = record.meta?.note_edit;
    if (source?.to_version !== record.version) return '';
    return `<section aria-label="Note update source"><p class="ar-meta">Saved from a reviewed discussion suggestion.</p><button type="button" data-note-edit-source>Read source reply</button><pre data-note-edit-reply hidden></pre></section>`;
  }
  function inspectorUI() {
    const versions = [...new Set([...snapshots(result).map(record => record.version), ...(result.history?.versions || [])])].sort((a, b) => a - b);
    const metadata = selected?.meta || {}, derived = selected && hasDerivedBody(selected);
    const audioSources=[...new Map((result.record.assets||[]).filter(asset=>asset.mime_type?.startsWith('audio/')||capabilities.voice_jobs===true&&asset.mime_type?.startsWith('video/')).map(asset=>[asset.id,asset])).values()],audio=audioSources[0];
    const canRequestTranscript = transcribable(result.record) || !!transcription && !transcription.conflict;
    const transcriptionButtons=(capabilities.voice_jobs===true?audioSources:audio?[audio]:[]).map(asset=>`<button type="button" data-transcribe data-transcribe-asset="${esc(asset.id)}" ${busy||!canRequestTranscript||['queued','processing'].includes(result.record.voice_processing?.status)||transcription?.conflict||transcription?.asset_id&&transcription.asset_id!==asset.id?'disabled':''}>${capabilities.voice_jobs===true&&audioSources.length>1?'Transcribe '+esc(asset.filename||'original recording'):(result.record.meta?.transcript?'Transcribe audio again':'Transcribe audio')}</button>`).join('');
    return `<h2>Original and versions</h2><label>Saved version<select aria-label="Saved version">${versions.includes(selectedVersion) ? '' : `<option value="${esc(selectedVersion)}" selected disabled>Version ${esc(selectedVersion)}${readingVersion ? '' : ' · unavailable'}</option>`}${versions.map(version => `<option value="${version}" ${version === selectedVersion ? 'selected' : ''}>Version ${version}${version === result.record.version ? ' · latest' : ''}</option>`).join('')}</select></label>${result.history?.before ? '<button type="button" data-more-versions>More versions</button>' : ''}${selected ? `<p class="ar-meta">${esc(selected.captured_at)} · Version ${selected.version}${selected.version !== result.record.version ? ` · Latest is version ${result.record.version}` : ''}</p>${metadata.text_restoration?.to_version === selected.version ? `<p class="ar-meta">Text restored from version ${esc(metadata.text_restoration.from_version)}.</p>` : ''}${noteEditSourceUI(selected)}<h3>${derived ? 'Derived transcript' : 'Original text'}</h3><pre class="ar-original" data-record-text>${originalMarkup(selected.text || '', args.highlightQuote && args.source?.version === selected.version ? args.source : null)}</pre>${metadata.transcript?.text && !derived ? `<section aria-label="Derived transcript"><h3>Derived transcript</h3><pre data-derived-transcript>${esc(metadata.transcript.text)}</pre><p class="ar-meta">Derived from original audio. The saved original text and audio remain unchanged.</p></section>` : derived ? '<p class="ar-meta">Derived from original audio. Original audio and earlier saved versions remain available.</p>' : ''}<div class="ar-actions"><button type="button" data-copy>${derived ? 'Copy transcript text' : 'Copy original text'}</button><button type="button" data-share ${sharing?.shareNote ? '' : 'disabled'}>Share note</button><button type="button" data-reference>Reference in conversation</button>${selected.version === result.record.version ? '<button type="button" data-edit>Edit as new version</button>' : canRestoreText() ? '<button type="button" data-review-restoration>Review text restoration</button>' : ''}</div><p class="ar-meta">Reference attaches this exact version to an unsent draft.</p>${(selected.tags || []).length ? `<nav class="ar-tags" aria-label="Record tags">${selected.tags.map(tag => {const path=recordTagPath(tag);return path?`<button type="button" data-tag="${esc(path)}">${esc(tag)}</button>`:`<span class="ar-meta">${esc(tag)}</span>`;}).join('')}</nav>` : ''}${(selected.assets || []).length ? `<section aria-label="Original attachments"><h3>Original attachments</h3>${selected.assets.map((asset, index) => `<div class="ar-asset"><span>${esc(asset.filename || 'Original file')} · ${esc(asset.mime_type || 'file')}</span><button type="button" data-inspect-asset="${index}">Inspect ${esc(asset.filename || 'original file')}</button><button type="button" data-download-asset="${index}">Download original</button></div>`).join('')}</section>` : ''}${audio ? `<section><p>Transcription sends the saved original audio to the configured speech provider and creates a new text version.</p>${transcriptionButtons}${canRequestTranscript ? '' : '<p>The written original is retained. Transcription cannot replace its caption.</p>'}</section>` : ''}<p role="status">${esc(voiceStateLabel(result.record.voice_processing))}</p>${transcriptRecoveryUI()}<details><summary>Source metadata</summary><pre>${esc(JSON.stringify(metadata, null, 2))}</pre></details>${metadata.original_html ? `<details><summary>Imported original HTML</summary><pre data-original-html>${esc(metadata.original_html)}</pre></details>` : ''}` : readingVersion ? `<p role="status">Loading version ${esc(selectedVersion)}…</p>` : `<p role="alert">Version ${esc(selectedVersion)} is unavailable.</p>`}${editUI()}${latest ? `<section class="ar-conflict" role="region" aria-label="Record conflict"><h3>This original changed on another device</h3><div class="ar-comparison"><div><h4>Your draft</h4><pre>${esc(edit.text)}</pre></div><div><h4>Latest saved version ${latest.version}</h4><pre>${esc(latest.text)}</pre></div></div><button type="button" data-use-latest>Use latest</button><button type="button" data-keep-draft>Keep my draft</button><p>Keeping your draft updates its comparison base. Save explicitly to create a new version.</p></section>` : ''}${reminderUI()}`;
  }
  function tagUI() {
    return `<h2>${esc(args.tag || 'Tags')}</h2><nav class="ar-tags" aria-label="Tag catalog">${catalog.map(tag => `<button type="button" data-tag="${esc(tag.path)}" ${tag.path === args.tag ? 'aria-current="page"' : ''}>${esc(tag.path)} (${tag.count})</button>`).join('')}</nav>${args.tag ? `<p>Includes this tag and its descendants.</p><form data-tag-search><label>Search this tag<input type="search" aria-label="Search this tag" value="${esc(args.query || '')}" maxlength="500"></label><button type="submit">Search</button></form><p>${total} records in this search</p><div class="ar-tag-records">${records.map((record, index) => `<article><p class="ar-meta">${esc(record.captured_at)}</p><pre>${esc(record.text)}</pre><button type="button" data-open-record="${index}">Inspect version ${record.version}</button></article>`).join('')}</div>${cursor ? '<button type="button" data-more>More records</button>' : ''}` : '<p>Choose a tag to read its records.</p>'}`;
  }
  function render() {
    if (!valid()) return;
    root.classList.add('account-records'); root.hidden = false;
    root.innerHTML = `<header class="ar-header"><span>Saved originals</span><button type="button" data-close>Close</button></header>${mode === 'tags' ? tagUI() : result ? inspectorUI() : message ? '<p>The original could not be opened.</p>' : '<p>Loading original…</p>'}<p data-status role="status">${esc(message)}</p>`;
    root.setAttribute('aria-busy', String(busy));
    root.querySelectorAll('button,input,textarea,select').forEach(control => { if (busy && !control.hasAttribute('data-close')) control.disabled = true; });
    bind('[data-close]', 'click', () => { revision++; releaseMedia(); if(onClose)onClose();else root.hidden = true; if(!reminderManager)armReminders(); });
    bind('[aria-label="Saved version"]', 'change', (_, node, token) => changeVersion(Number(node.value), token));
    bind('[data-more-versions]', 'click', () => act(loadOlderVersions));
    bind('[data-copy]', 'click', async (_, __, token) => { const text = selected.text || ''; if (sharing?.copyText) await sharing.copyText(text, { ...ownerOptions(), isCurrent: () => valid(token) }); else await navigator.clipboard.writeText(text); if (valid(token)) status('Original text copied.'); });
    bind('[data-share]', 'click', (_, __, token) => { const note = clone(selected); return sharing.shareNote(note, { ...ownerOptions(), isCurrent: () => valid(token) }); });
    bind('[data-reference]', 'click', async (_, __, token) => { const ref = source(selected); await onReference(ref, { ...ownerOptions(), isCurrent: () => valid(token) }); if (valid(token)) status(`Version ${ref.version} attached to the conversation draft. Nothing sent.`); });
    bind('[data-tag]', 'click', (_, node) => onTag?onTag(node.dataset.tag):open({ tag: node.dataset.tag }));
    bind('[data-edit]', 'click', (_, __, token) => beginEdit(token));
    bind('[data-review-restoration]', 'click', (_, __, token) => reviewRestoration(token));
    bind('[data-note-edit-source]', 'click', async (_, node, token) => {
      const source = selected.meta.note_edit;
      const { message: reply } = await call('/messages/' + encodeURIComponent(source.message_id) + '/inspection', {}, token);
      if (reply?.id !== source.message_id || reply.conversation_id !== source.conversation_id || typeof reply.text !== 'string') throw new Error('The original reply is unavailable.');
      const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(reply.text));
      const hash = Array.from(new Uint8Array(bytes), value => value.toString(16).padStart(2, '0')).join('');
      if (hash !== source.message_sha256) throw new Error('The original reply no longer matches this version.');
      if (!valid(token) || !root.contains(node)) return;
      const originalReply = root.querySelector('[data-note-edit-reply]');
      originalReply.textContent = reply.text; originalReply.hidden = false;
    });
    bind('[data-edit-form] textarea', 'input', (_, node) => { edit = { ...edit, text: node.value, key: crypto.randomUUID() }; status('Keeping edit draft…'); persist(activeEditKey(), edit).catch(() => {}); });
    bind('[data-edit-form]', 'submit', event => { event.preventDefault(); return act(saveEdit); });
    bind('[data-discard-edit]', 'click', () => act(discardEdit));
    bind('[data-use-latest]', 'click', () => act(async token => {
      if (edit.restoreFromVersion) {
        selectSaved(latest.version);
        await discardEdit(token); return;
      }
      edit = { text: latest.text || '', expectedVersion: latest.version, key: crypto.randomUUID() };
      latest = null; await persist(activeEditKey(), edit);
    }));
    bind('[data-keep-draft]', 'click', () => act(async () => {
      const { attempted, ...draft } = edit;
      edit = { ...draft, expectedVersion: latest.version, key: crypto.randomUUID() };
      latest = null; await persist(activeEditKey(), edit);
    }));
    bind('[data-inspect-asset]', 'click', (_, node) => inspectAsset(selected.assets[Number(node.dataset.inspectAsset)]));
    bind('[data-download-asset]', 'click', (_, node) => inspectAsset(selected.assets[Number(node.dataset.downloadAsset)], true));
    bind('[data-transcribe]', 'click', (_,node) => act(token=>transcribe(token,node.dataset.transcribeAsset)));
    bind('[data-inspect-latest-transcript]', 'click', () => act(async token => {
      const fresh = await readRecordState(result.record.id, token, result);
      result = fresh; selectSaved(fresh.record.version);
      reviewedTranscriptVersion = fresh.record.version; status('Latest saved version opened. Transcription requires your next explicit action.');
    }));
    bind('[data-transcribe-latest]', 'click', () => act(async token => {
      if (!transcription?.conflict || reviewedTranscriptVersion !== result.record.version || !transcribable(result.record)) return;
      transcription = { expected_version: result.record.version, key: crypto.randomUUID(),...(transcription.asset_id?{asset_id:transcription.asset_id}:{}) }; reviewedTranscriptVersion = null;
      if (valid(token)) await transcribe(token);
    }));
    bind('[data-tag-search]', 'submit', event => { event.preventDefault(); args.query = event.target.querySelector('input').value; return loadTags(false); });
    bind('[data-more]', 'click', () => loadTags(true));
    bind('[data-open-record]', 'click', (_, node) => open({ record: records[Number(node.dataset.openRecord)] }));
    bind('[data-reminder] input', 'input', (_, node) => { reminderDate = node.value; });
    bind('[data-reminder]', 'submit', event => { event.preventDefault(); reminderDate = event.target.querySelector('input').value; return act(saveReminder); });
    bind('[data-reminder-change]', 'click', (_, node, token) => act(async () => {
      const item = reminders.find(value => value.id === node.dataset.reminderChange);
      const snapshot = await readVersion(result, item.source.version, token);
      retainVersion(result, snapshot); selectSaved(item.source.version);
      editingReminder = item.id; reminderDate = dateInput(item.at);
    }));
    bind('[data-reminder-cancel]', 'click', (_, node) => act(token => removeReminder(node.dataset.reminderCancel, token)));
    bind('[data-reminder-open]', 'click', (_, node) => open({ source: reminders.find(value => value.id === node.dataset.reminderOpen).source }));
  }
  function selectSaved(version) {
    versionRevision++; readingVersion = false;
    selectedVersion = version; selected = cachedVersion(result, version);
  }
  async function discardEdit(token) {
    if (!edit) return;
    const key = activeEditKey(), receiptKey = edit.key, id = result.record.id;
    await writeQueue;
    if (!valid(token)) return;
    await storage.remove(key, { expectedKey: receiptKey });
    if (!valid(token)) return;
    const draft = await storage.read(editKey(id)) || await readRestoration(id, selectedVersion, storage);
    if (!valid(token)) return;
    if (draft?.restoreFromVersion) retainVersion(result, await readVersion(result, draft.expectedVersion, token));
    if (valid(token)) resumeEdit(draft);
  }
  async function saveEdit(token) {
    if (!edit || latest) return;
    const restoreFromVersion = edit.restoreFromVersion;
    if (restoreFromVersion) {
      if (capabilities.record_text_restoration !== true) return;
      edit = { ...edit, attempted: true };
    }
    const draftKey = activeEditKey();
    await persist(draftKey, edit); if (!valid(token)) return;
    const id = result.record.id, body = restoreFromVersion
      ? { restore_text_from_version: restoreFromVersion, expected_version: edit.expectedVersion }
      : { text: edit.text, expected_version: edit.expectedVersion };
    try {
      const path = recordPath(id) + (restoreFromVersion ? '/text-restoration' : '');
      const saved = await call(path, { method: restoreFromVersion ? 'POST' : 'PATCH', body, idempotencyKey: edit.key }, token);
      const restoration = saved.record?.meta?.text_restoration;
      if (saved.record?.id !== id || saved.record.version !== edit.expectedVersion + 1 || saved.record.text !== edit.text
        || restoreFromVersion && (restoration?.from_version !== restoreFromVersion || restoration.to_version !== saved.record.version)) {
        throw new Error('The saved version was not confirmed. Your draft is retained.');
      }
      await storage.remove(draftKey, { expectedKey: edit.key }); if (!valid(token)) return;
      edit = null; latest = null;
      if (restoreFromVersion || versionPages) applySavedVersion(saved.record);
      else result = await readRecordState(id, token);
      selectSaved(saved.record.version);
      status(restoreFromVersion ? `Version ${restoreFromVersion} text restored as version ${saved.record.version}.` : 'New version saved. Previous versions retained.');
      onChanged(restoreFromVersion ? result.record : saved.record);
      if (versionPages) void reconcileVersionPages(token);
    } catch (error) {
      if (error.status !== 409 || !valid(token) || restoreFromVersion && error.code !== 'version_conflict') throw error;
      if (restoreFromVersion) { edit = { ...edit, attempted: false }; await persist(draftKey, edit); }
      result = await readRecordState(id, token, result); latest = result.record;
      status('Review your draft beside the latest saved version.');
    }
  }
  async function transcribe(token,assetID) {
    if (transcription?.conflict || !transcription && !transcribable(result.record)) return;
    const id = result.record.id;
    if (!transcription) transcription = { expected_version: result.record.version, key: crypto.randomUUID(),...(capabilities.voice_jobs===true?{asset_id:assetID}:{}) };
    if(capabilities.voice_jobs===true&&!transcription.asset_id)throw new Error('Choose the exact original recording for transcription.');
    await persist(transcriptKey(), transcription); if (!valid(token)) return;
    // Shared jobs pin the original chosen at this explicit entrance. Legacy
    // services retain their existing single-source synchronous contract.
    let saved;
    try {
      saved = await call('/records/' + encodeURIComponent(id) + (capabilities.voice_jobs===true?'/transcription':'/transcript'), { method: 'POST', body: { expected_version: transcription.expected_version,...(capabilities.voice_jobs===true?{asset_id:transcription.asset_id}:{}) }, idempotencyKey: transcription.key }, token);
    } catch (error) {
      if (error.status !== 409 || !valid(token)) throw error;
      // A definitive rejection differs from a lost acknowledgement. Persist it
      // before the read, so an offline refresh cannot revive the obsolete retry.
      transcription = { ...transcription, conflict: true }; reviewedTranscriptVersion = null;
      await persist(transcriptKey(), transcription); if (!valid(token)) return;
      result = await readRecordState(id, token, result); selectSaved(selectedVersion);
      status('Transcription was rejected. Review the latest version before explicitly starting again.');
      return;
    }
    if(capabilities.voice_jobs===true){
      if(saved.record?.id!==id||!saved.job?.id)throw new Error('Transcription admission was not confirmed. Retry keeps the same request.');
      await storage.remove(transcriptKey());if(!valid(token))return;transcription=null;result={...result,record:saved.record};selectedVersion=saved.record.version;selected=saved.record;status(voiceStateLabel(saved.record.voice_processing));onChanged(saved.record);watchVoice(token);return;
    }
    if (saved.record?.id !== id || saved.record.version !== transcription.expected_version + 1) throw new Error('Transcription was not confirmed. Retry keeps the same request.');
    if (versionPages) applySavedVersion(saved.record);
    else result = await readRecordState(id, token);
    await storage.remove(transcriptKey()); if (!valid(token)) return;
    transcription = null; reviewedTranscriptVersion = null; selectSaved(saved.record.version); status('Transcript saved as a new version. Original audio retained.'); onChanged(saved.record);
    if (versionPages) void reconcileVersionPages(token);
  }
  function watchVoice(token=revision){
    clearTimeout(voiceTimer);if(!valid(token)||capabilities.voice_jobs!==true||!['queued','processing'].includes(result?.record?.voice_processing?.status))return;
    voiceTimer=setTimeout(async()=>{try{const fresh=await call('/records/'+result.record.id+'/transcription',{},token);if(!valid(token))return;if(fresh.record?.id===result.record.id&&fresh.record.version>=result.record.version){const previous=result.record.version,followLatest=selectedVersion===previous;result={...result,record:fresh.record};if(followLatest)selectSaved(fresh.record.version);onChanged(fresh.record);renderHistoryUpdate();if(versionPages&&fresh.record.version>previous)void reconcileVersionPages(token);}watchVoice(token);}catch{if(valid(token))status('Saved words retained. Reopen to check transcription.');}},2000);
  }
  async function inspectAsset(asset, download = false) {
    const token = revision, preview = !download && capabilities.image_previews === true && supportsImagePreview(asset.mime_type);
    const blob = await call('/assets/' + encodeURIComponent(asset.id) + (preview ? '/preview?size=1600' : ''), { responseType: 'blob' }, token);
    if (!(blob instanceof Blob)) throw new Error('Original file download was not confirmed.');
    if (!valid(token)) return;
    const url = URL.createObjectURL(blob); urls.add(url);
    if (download) {
      if (sharing?.exportFile) await sharing.exportFile({ blob, filename: asset.filename || 'original', share: false, ...ownerOptions(), isCurrent: () => valid(token) });
      else { const link = document.createElement('a'); link.href = url; link.download = asset.filename || 'original'; link.click(); }
      return;
    }
    const viewer = document.createElement('dialog'); viewer.className = 'ar-media-viewer'; viewer.setAttribute('aria-label', preview ? 'Image preview viewer' : 'Original file viewer');
    const mime = asset.mime_type || blob.type, raster = /^image\/(png|jpeg|gif|webp|avif|bmp)$/i.test(mime), playable = /^(audio|video)\//.test(mime);
    viewer.innerHTML = `<header><h2>${esc(asset.filename || 'Original file')}</h2><button type="button" data-viewer-close>Close original</button></header>${raster ? '<label>Image zoom<input type="range" aria-label="Image zoom" min="100" max="300" step="25" value="100"></label><div class="ar-image-stage"><img alt="Saved image preview"></div>' : playable ? `<${mime.startsWith('audio/') ? 'audio' : 'video'} controls preload="metadata"></${mime.startsWith('audio/') ? 'audio' : 'video'}>` : '<p>This file has no inline preview. Download the original to open it in an appropriate app.</p>'}`;
    if (preview) { const downloadButton = document.createElement('button'); downloadButton.type = 'button'; downloadButton.textContent = 'Download original'; downloadButton.onclick = () => { void inspectAsset(asset, true).catch(error => { if(valid(token))status(error.message); }); }; viewer.querySelector('header').append(downloadButton); }
    root.append(viewer); viewers.add(viewer);
    const close = () => { viewer.querySelector('audio,video')?.pause(); viewer.remove(); viewers.delete(viewer); URL.revokeObjectURL(url); urls.delete(url); };
    viewer.querySelector('[data-viewer-close]').onclick = close; viewer.addEventListener('cancel', event => { event.preventDefault(); close(); });
    if (raster || playable) viewer.querySelector('img,audio,video').src = url;
    viewer.querySelector('input')?.addEventListener('input', event => { viewer.querySelector('img').style.width = event.target.value + '%'; });
    viewer.showModal();
  }
  async function loadTags(append) {
    const token = revision, loading = ++loadRevision, search = new URLSearchParams({ tag: args.tag || '', q: args.query || '', limit: '30' });
    if (append && cursor) search.set('cursor', cursor);
    const [tags, page] = await Promise.all([call('/tags', {}, token), args.tag ? call('/records?' + search, {}, token) : Promise.resolve({ records: [], total: 0 })]);
    if (!valid(token) || loading !== loadRevision) return;
    catalog = tags.tags || []; records = append ? [...records, ...(page.records || [])] : page.records || []; cursor = page.next_cursor; total = page.total || 0; render();
  }
  function nativePayload(item) { const captured = clone(identity); return { id: item.id, at: item.at, source: clone(item.source), title: 'Tormie reminder', body: 'You have a saved reminder.', identity: captured, isCurrent: () => !disposed && identityKey(captured) === identityKey(workspaceIdentity(getIdentity())) }; }
  async function activateReminder(item, token) {
    if (!scheduleReminder || item.state === 'due' || !valid(token)) return;
    const previous = native.get(item.id);
    if (previous?.at === item.at) return;
    if (previous) { await cancelReminder?.(previous); if (native.get(item.id) === previous) native.delete(item.id); if (!valid(token)) return; }
    const payload = nativePayload(item); native.set(item.id, payload);
    try { await scheduleReminder(payload); if (!payload.isCurrent()) { await cancelReminder?.(payload); if (native.get(item.id) === payload) native.delete(item.id); } }
    catch (error) { if (native.get(item.id) === payload) native.delete(item.id); throw error; }
  }
  async function saveReminder(token) {
    const at = new Date(reminderDate).toISOString(); if (Date.parse(at) <= Date.now()) throw new Error('Choose a future reminder time.');
    if (!scheduleReminder && !reminderManager) {
      if (!globalThis.Notification) throw new Error('Notifications are unavailable here. Keep this tab open to see due reminders.');
      if (Notification.permission !== 'granted') { const permission = await Notification.requestPermission(); if (!valid(token)) return; if (permission !== 'granted') throw new Error('Notification permission was not granted. No reminder was scheduled.'); }
    }
    const previous = reminders.find(value => value.id === editingReminder);
    const item = { id: previous?.id || crypto.randomUUID(), at, source: source(selected), state: 'scheduled' };
    if(reminderManager){await reminderManager.save(item);if(!valid(token))return;reminders=reminderManager.list();editingReminder=null;reminderDate='';status(scheduleReminder?'Reminder scheduled by this device.':'Reminder saved for this open tab. Closing the tab stops delivery.');return;}
    const next = [...reminders.filter(value => value.id !== item.id), item];
    await persist(reminderKey, next); if (!valid(token)) return;
    reminders = next;
    if (previous && native.has(previous.id)) { await cancelReminder?.(native.get(previous.id)); native.delete(previous.id); if (!valid(token)) return; }
    await activateReminder(item, token); if (!valid(token)) return;
    editingReminder = null; reminderDate = ''; armReminders(); status(scheduleReminder ? 'Reminder scheduled by this device.' : 'Reminder saved for this open tab. Closing the tab stops delivery.');
  }
  async function removeReminder(id, token) {
    if(reminderManager){await reminderManager.remove(id);if(!valid(token))return;reminders=reminderManager.list();editingReminder=null;status('Reminder cancelled.');return;}
    const next = reminders.filter(value => value.id !== id); await persist(reminderKey, next); if (!valid(token)) return;
    reminders = next;
    if (native.has(id)) { await cancelReminder?.(native.get(id)); native.delete(id); }
    if (!valid(token)) return;
    editingReminder = null; armReminders(); status('Reminder cancelled.');
  }
  function armReminders() {
    if(reminderManager)return;
    clearTimeout(reminderTimer); if (!valid()) return;
    const token = revision, due = reminders.filter(item => item.state !== 'due' && Date.parse(item.at) <= Date.now());
    if (due.length) {
      reminders = reminders.map(item => due.some(value => value.id === item.id) ? { ...item, state: 'due' } : item);
      persist(reminderKey, reminders).catch(() => {});
      if (!scheduleReminder && globalThis.Notification?.permission === 'granted') { const notice = new Notification('Tormie reminder', { body: 'You have a saved reminder.' }); notice.onclick = () => { if (valid(token)) { window.focus(); open({ source: due[0].source }); } notice.close(); }; }
      render();
    }
    const upcoming = reminders.filter(item => item.state !== 'due').map(item => Date.parse(item.at)).filter(Number.isFinite);
    if (upcoming.length) reminderTimer = setTimeout(() => { if (valid(token)) armReminders(); }, Math.max(50, Math.min(60000, Math.min(...upcoming) - Date.now())));
  }
  async function open(value = {}) {
    if (disposed) return;
    const nextIdentity = workspaceIdentity(getIdentity());
    if (!nextIdentity) { root.textContent = 'Sign in to inspect saved originals.'; return; }
    await writeQueue; if(disposed)return;
    if (identityKey(identity) !== identityKey(nextIdentity)) { revokeReminders(); releaseMedia(); }
    identity = nextIdentity; storage = drafts.forIdentity?.(identity) || drafts; revision++; const token = revision; loadRevision++;
    records = []; catalog = []; cursor = null; total = 0; args = clone(value); mode = Object.hasOwn(args, 'tag') || !args.record && !args.source ? 'tags' : 'record'; result = null; selected = null; edit = null; latest = null; busy = false; readingVersion = false; message = ''; reminderDate = ''; editingReminder = null; transcription = null; reviewedTranscriptVersion = null;
    render();
    try {
      reminders = reminderManager ? (await reminderManager.refresh(), reminderManager.list()) : (await storage.read(reminderKey)) || []; if (!valid(token)) return;
      if (mode === 'tags') await loadTags(false);
      else {
        const id = args.source?.record_id || args.record?.record_id || args.record?.id || args.record;
        if (typeof id !== 'string' || !id) throw new Error('Choose a saved original to inspect.');
        const response = await readRecordState(id, token);
        const desiredVersion = args.source?.version ?? args.record?.version ?? response.record.version;
        const [draft, retry, restoration, snapshot] = await Promise.all([
          storage.read(editKey(id)), storage.read('account-record-transcript:' + id), readRestoration(id, desiredVersion, storage), readVersion(response, desiredVersion, token),
        ]);
        if (!valid(token)) return;
        const resumed = args.edit ? (desiredVersion === response.record.version ? draft : null)
          : restoration?.restoreFromVersion === desiredVersion ? restoration : draft || restoration;
        retainVersion(response, snapshot);
        if (resumed?.restoreFromVersion) retainVersion(response, await readVersion(response, resumed.expectedVersion, token));
        if (!valid(token)) return;
        result = response; selectSaved(desiredVersion); resumeEdit(resumed);
        transcription = retry;
      }
      if (!valid(token)) return;
      render(); armReminders();watchVoice(token);
      if(args.highlightQuote)root.querySelector('.ar-library-source')?.scrollIntoView?.({block:'nearest'});
      if(args.edit && mode==='record')await beginEdit(token);
      if(!valid(token))return;
      if(args.reminder && mode==='record'){const input=root.querySelector('[aria-label="Reminder time"]');input?.scrollIntoView?.({block:'center'});input?.focus();}
      if(!reminderManager)for (const item of reminders) { if (!valid(token)) return; await activateReminder(item, token); }
    } catch (error) { if (valid(token)) { message = error.message || 'This original could not be opened.'; render(); } }
  }
  const unsubscribeReminders=reminderManager?.subscribe(value=>{reminders=value;if(!disposed&&identity&&valid())render();});
  return { open, refresh: () => open(args), dispose() { if (disposed) return; disposed = true;clearTimeout(voiceTimer); revision++; clearInterval(monitor); unsubscribeReminders?.(); revokeReminders(); releaseMedia(); root.replaceChildren(); } };
}
