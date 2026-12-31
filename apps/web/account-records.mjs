import {createVoicePlayer,voiceDuration,voiceStateLabel} from './voice-player.mjs';
import { escapeHTML as esc, supportsImagePreview } from './api.mjs';
import { workspaceIdentity, identityKey } from './workspace-drafts.mjs';
import { derivedRecordBody, observedSource, guardUnstampedSource, mergeRecordProgress, visibleVoiceJob } from './record-text-layer.mjs';
import {activeTranslator} from './interface-language.mjs';
const say=(key,args)=>activeTranslator()(key,args);

// Keep raw metadata spelling in the source; only supported paths become navigation.
const recordTagPath=value=>{
  if(typeof value!=='string')return null;
  const label=(value.startsWith('#')?value:value.trim()).replace(/^#/,'');
  return !label||label.length>199||/[#\u0000-\u001f\u007f]/u.test(label)||label.split('/').some(part=>!part.trim())?null:'#'+label;
};
const clone = value => structuredClone(value);
const hasDerivedBody = record => derivedRecordBody(record);
const snapshots = result => {
  const values = new Map();
  for (const item of result.versions || []) { const record = item.snapshot || item; if (Number.isSafeInteger(record.version)) values.set(record.version, record); }
  if (result.record && Number.isSafeInteger(result.record.version)) values.set(result.record.version, result.record);
  return [...values.values()].sort((a, b) => a.version - b.version);
};
// The legacy /transcript route replaces the body and requires an explicit marker.
const canTranscribe = record => record?.kind === 'audio' && record.assets?.some(asset => asset.mime_type?.startsWith('audio/')) && (!record.text || record.meta?.text_layer === 'derived_transcript');
const sentencePageSize = 40;
function timestampLabel(ms) {
  const seconds = Math.floor(ms / 1000);
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}
function timedSources(record) {
  const aggregate = record.meta?.transcript;
  if (!aggregate || aggregate.edited) return [];
  return (record.assets || []).flatMap(asset => {
    if (!/^(audio|video)\//.test(asset.mime_type || '')) return [];
    const transcript = record.meta.transcripts?.[asset.id] || aggregate;
    if (transcript.original_asset_id !== asset.id || transcript.derived !== true || transcript.edited
      || typeof transcript.text !== 'string' || !Array.isArray(transcript.cues)) return [];
    let lastOffset = 0, lastTime = 0;
    const cues = transcript.cues.slice(0, 2000).filter(cue => {
      if (!Array.isArray(cue) || cue.length !== 4 || !cue.every(Number.isSafeInteger)) return false;
      const [start, end, from, to] = cue;
      if (start < lastOffset || end <= start || end > transcript.text.length || from < lastTime || to <= from) return false;
      lastOffset = end;
      lastTime = to;
      return true;
    });
    return cues.length ? [{ asset, text: transcript.text, cues }] : [];
  });
}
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
export function createAccountRecords({ root, request, assetURL, readLocalOriginal, saveLocalEdit, getIdentity, drafts, sharing, onReference = () => {}, onChanged = () => {}, scheduleReminder, cancelReminder, openExternal, reminders: reminderManager, desktopMarkdown, icon=()=>'', onNoteAction, onClose, onTag,capabilities={},localSaveNotice='record.editSavedWaiting' }) {
  let disposed = false, revision = 0, identity = null, storage = drafts, args = {}, mode = '', result = null, selected = null, selectedVersion = null;
  let edit = null, latest = null, busy = false, message = '', records = [], catalog = [], cursor = null, total = 0, reminders = [], reminderDate = '', editingReminder = null;
  let writeQueue = Promise.resolve(), reminderTimer = null, transcription = null, reviewedTranscriptVersion = null, loadRevision = 0;
  let versionRevision = 0, mediaRevision = 0, readingVersion = false;
  const versionPages = capabilities.record_version_pages === true && capabilities.exact_record_versions === true;
  const transcribable=record=>canTranscribe(record)||(capabilities.voice_jobs===true&&record?.assets?.some(asset=>/^(audio|video)\//.test(asset.mime_type||'')));
  let voiceTimer, missingOriginal = null;
  const urls = new Set(), viewers = new Map(), native = new Map();
  const ownerOptions = () => ({ identity: clone(identity), expectedUserID: identity?.userId, expectedOrigin: identity?.origin, expectedGeneration: identity?.generation });
  function releaseMedia() { mediaRevision++; for (const close of viewers.values()) close(); for (const url of urls) URL.revokeObjectURL(url); urls.clear(); }
  function revokeReminders() {
    clearTimeout(reminderTimer); reminderTimer = null;
    for (const value of native.values()) Promise.resolve().then(() => cancelReminder?.(value)).catch(() => {});
    native.clear();
  }
  function valid(token = revision) {
    if (disposed || token !== revision) return false;
    if (!identity || identityKey(identity) !== identityKey(workspaceIdentity(getIdentity()))) {
      revision++; revokeReminders(); releaseMedia(); root.replaceChildren(); root.textContent = say('record.accountChangedOriginal'); return false;
    }
    return true;
  }
  const monitor = setInterval(() => { if (identity && !disposed) valid(); }, 500);
  const onLanguageChange = () => { if (!disposed && identity && (result || mode)) renderHistoryUpdate(); };
  window.addEventListener('tormie-interface-change', onLanguageChange);
  window.addEventListener('focus', recheckOriginal);
  window.addEventListener('online', recheckOriginal);
  document.addEventListener('visibilitychange', recheckOriginal);
  function status(text) { message = text; const node = root.querySelector('[data-status]'); if (node) node.textContent = text; }
  function persist(key, value) {
    const retained = clone(value), ownerStorage = storage, token = revision;
    writeQueue = writeQueue.catch(() => {}).then(() => ownerStorage.save(key, retained));
    return writeQueue.then(() => { if (valid(token)) status(say('agent.draftSaved')); }).catch(error => { if (valid(token)) status(error.message || say('capture.draftUnconfirmed')); throw error; });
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
    const changed = edit && (edit.expectedVersion !== result.record.version ||
      (edit.restoreFromVersion && edit.expectedUpdatedAt && edit.expectedUpdatedAt !== result.record.updated_at));
    latest = changed && !(edit.restoreFromVersion && edit.attempted) ? result.record : null;
  }
  async function beginEdit(token = revision) {
    if (!selected || selected.version !== result.record.version) { status(say('record.reopenLatestToEdit')); return; }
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
    edit = { text: selected.text, restoreFromVersion: selected.version, expectedVersion: result.record.version,
      expectedUpdatedAt: capabilities.record_layer_restoration === true ? result.record.updated_at : undefined,
      draftID: crypto.randomUUID(), key: crypto.randomUUID() };
    await persist(activeEditKey(), edit);
    if (valid(token)) { render(); root.querySelector('[data-restore-title]')?.focus(); }
  }
  async function call(path, options = {}, token = revision) {
    if (!valid(token)) throw new Error(say('record.accountChangedReopenOriginal'));
    const value = await request(path, { ...options, ...ownerOptions() });
    if (!valid(token)) throw new Error(say('record.accountChangedReopenOriginal'));
    return value;
  }
  const recordPath = id => '/records/' + encodeURIComponent(id);
  const cachedVersion = (state, version) => snapshots(state).find(record => record.version === version) || null;
  const validVersion = version => Number.isSafeInteger(version) && version > 0;
  function checkedVersionPage(page) {
    if (!validVersion(page?.current_version) || !Array.isArray(page.versions) || !page.versions.every(validVersion)
      || page.next_before_version !== null && !validVersion(page.next_before_version)) {
      throw new Error(say('record.historyUnconfirmed'));
    }
    return page;
  }
  function mergeVersionHistory(fresh, previous) {
    if (!previous?.history) return previous?.cached ? { ...fresh, versions: snapshots(previous) } : fresh;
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
      throw new Error(say('record.historyUnconfirmed'));
    }
    return mergeVersionHistory({ record: page.record, versions: [], history: { versions: page.versions, before: page.next_before_version } }, previous);
  }
  async function readVersion(state, version, token) {
    if (!validVersion(version)) return null;
    const cached = cachedVersion(state, version);
    if (cached || !versionPages) return cached;
    try {
      const { record } = await call(recordPath(state.record.id) + '/versions/' + version, {}, token);
      if (record?.id !== state.record.id || record.version !== version) throw new Error(say('record.versionUnconfirmed'));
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
    result = { ...result, record: mergeRecordProgress(result.record, record), versions };
  }
  function renderHistoryUpdate() {
    const active = document.activeElement;
    const editing = active?.matches('[data-edit-form] textarea') && root.contains(active);
    const selection = editing ? [active.selectionStart, active.selectionEnd] : null;
    const name = root.contains(active) ? active.getAttribute('aria-label') : null;
    const focus = editing ? '[data-edit-form] textarea' : [say('record.savedVersionLabel'), say('record.reminderTime')].includes(name) ? `[aria-label="${name}"]` : null;
    render();
    const control = focus && root.querySelector(focus);
    control?.focus({ preventScroll: true });
    if (control && selection) control.setSelectionRange(...selection);
  }
  async function reconcileVersionPages(token) {
    if ((!result?.history && !result?.cached) || !valid(token)) return;
    const id = result.record.id;
    let fresh;
    try { fresh = await readRecordState(id, token); }
    catch (error) {
      if (result?.cached && valid(token) && [401,403,404].includes(error.status)) {
        if (error.status === 404 && error.code === 'not_found' && result.record?.id === id) {
          showMissingOriginal(result.record);
          return;
        }
        result = selected = null;
        message = say('record.originalGone');
        render();
      }
      return; // The verified local original stays visible during connection failures.
    }
    if (!valid(token) || result?.record.id !== id || fresh.record.version < result.record.version) return;
    const previous = result;
    const known = new Set(previous.history?.versions || []);
    const newer = fresh.record.version > previous.record.version;
    const record = mergeRecordProgress(previous.record, fresh.record);
    const progressChanged = voiceProgressChanged(previous.record, record);
    if (!previous.cached && !newer && !progressChanged && fresh.history?.versions.every(version => known.has(version))) return;
    result = fresh.history ? mergeVersionHistory({ ...fresh, record }, previous)
      : { ...fresh, record, versions: [...snapshots(previous), ...snapshots(fresh)] };
    if (selectedVersion === record.version) selected = record;
    if (newer && edit) resumeEdit(edit);
    renderHistoryUpdate();
    if (newer || progressChanged) { onChanged(record); watchVoice(token); }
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
      Promise.resolve().then(() => { if (valid(token)) return operation(e, node, token); }).catch(error => { if (valid(token)) status(error.message || say('prefs.theActionWasNotConfirmedTry')); });
    }));
  }
  async function act(operation) {
    if (busy || !valid()) return;
    const token = revision; busy = true; render();
    try { await operation(token); } catch (error) { if (valid(token)) status(error.message || say('prefs.theActionWasNotConfirmedTry')); }
    finally { if (valid(token)) { busy = false; render(); } }
  }
  function quickTimes(){
    const now=new Date();
    return [['record.tonight',0,20],['agent.tomorrow',1,9],['record.nextMonday',8-(now.getDay()||7),9]].map(([label,days,hour])=>{
      const time=new Date(now);
      time.setDate(now.getDate()+days);time.setHours(hour,0,0,0);
      if(time<=now)return '';
      const value=dateInput(time);
      return `<button type="button" data-quick-time="${value}" aria-pressed="${value===reminderDate}">${say(label)}<span>${time.toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})}</span></button>`;
    }).join('');
  }
  function reminderUI() {
    if(args.noteInfo)return '';
    const relevant = reminders.filter(item => item.source?.record_id === result?.record?.id);
    return `<section class="ar-reminders" aria-label="${say('ios.reminderPageTitle')}"><h3>${say('record.reminders')}</h3><p>${scheduleReminder ? say('record.deviceScheduleHint') : say('record.browserReminderHint')}</p>${relevant.map(item => `<div class="ar-reminder"><strong>${item.state === 'due' ? say('record.reminderDue') : say('record.savedReminder')}</strong><span>${say('record.versionWithTime',{version:item.source.version,time:esc(new Date(item.at).toLocaleString())})}</span><button type="button" data-reminder-open="${esc(item.id)}">${say('record.inspectReminderVersion',{version:item.source.version})}</button><button type="button" data-reminder-change="${esc(item.id)}">${say('record.changeReminder')}</button><button type="button" data-reminder-cancel="${esc(item.id)}">${say('ios.reminderCancel')}</button></div>`).join('')}<form data-reminder>${args.quickReminder?`<div class="quick-times">${quickTimes()}</div>`:''}<label>${say('record.reminderTime')}<input type="datetime-local" aria-label="${say('record.reminderTime')}" value="${esc(reminderDate)}" required></label><p>${say('record.reminderForVersion',{version:selected?.version ?? selectedVersion})}</p><button type="submit" ${busy || !selected ? 'disabled' : ''}>${say('record.saveReminder')}</button></form></section>`;
  }
  function transcriptRecoveryUI() {
    if (!transcription?.conflict) return '';
    const current = result.record;
    return `<section class="ar-conflict" role="region" aria-label="${say('record.transcriptionConflict')}"><h3>${say('record.transcriptionRejectedTitle')}</h3><p>${say('record.transcriptionRequestCannotRetry',{version:transcription.expected_version})}</p><p>${say('record.latestSavedAvailable',{version:current.version})}</p><button type="button" data-inspect-latest-transcript>${say('record.inspectLatestVersion',{version:current.version})}</button><button type="button" data-transcribe-latest ${busy || reviewedTranscriptVersion !== current.version || !transcribable(current) ? 'disabled' : ''}>${transcription.include_timestamps ? say('record.transcribeLatestTimed') : say('record.transcribeLatest')}</button><p>${say('record.transcriptionStartsNew')}</p></section>`;
  }
  function editUI() {
    if (!edit) return '';
    if (!edit.restoreFromVersion) {
      return `<form data-edit-form><h3>${say('record.saveNewVersionTitle')}</h3><p>${say('record.previousVersionsRemain')}</p><label>${say('record.newVersionText')}<textarea aria-label="${say('record.newVersionText')}" rows="8">${esc(edit.text)}</textarea></label><button type="submit" ${busy || latest ? 'disabled' : ''}>${say('record.saveNewVersion')}</button><button type="button" data-discard-edit>${say('record.discardEditDraft')}</button></form>`;
    }
    const base = cachedVersion(result, edit.expectedVersion);
    const canSave = capabilities.record_text_restoration === true && base && !hasDerivedBody(base) && base.text !== edit.text
      && (edit.text.trim() || base.assets?.length);
    return `<form data-edit-form aria-labelledby="ar-restore-title">
      <h3 id="ar-restore-title" data-restore-title tabindex="-1">${say('record.reviewTextRestoration')}</h3>
      <div class="ar-comparison">
        <div><h4>${say('record.textFromVersion',{version:esc(edit.restoreFromVersion)})}</h4><pre>${esc(edit.text)}</pre></div>
        <div><h4>${say(edit.expectedVersion === result.record.version ? 'record.currentVersion' : 'record.reviewedVersion')} ${esc(edit.expectedVersion)}</h4><pre>${esc(base?.text ?? '')}</pre></div>
      </div>
      ${base?.text === edit.text ? `<p>${say('record.reviewedVersionHasWords')}</p>` : ''}
      <div class="ar-actions"><button type="submit" ${busy || latest || !canSave ? 'disabled' : ''}>${edit.attempted ? say('record.retryRestoration') : say('library.restoreAsNew')}</button><button type="button" data-discard-edit>${say('record.discardRestorationDraft')}</button></div>
    </form>`;
  }
  function noteEditSourceUI(record) {
    const source = record.meta?.note_edit;
    if (source?.to_version !== record.version) return '';
    return `<section aria-label="${say('record.noteUpdateSource')}"><p class="ar-meta">${say('record.savedFromSuggestion')}</p><button type="button" data-note-edit-source>${say('record.readSourceReply')}</button><pre data-note-edit-reply hidden></pre></section>`;
  }
  function sentenceTimingUI(record) {
    const sources = timedSources(record);
    return sources.map(({ asset }) => `<details class="ar-sentence-timings" data-timed-original="${esc(asset.id)}"><summary>${sources.length > 1 ? say('record.transcriptTimestampsSource',{name:esc(asset.filename || say('record.originalRecording'))}) : say('record.transcriptTimestamps')}</summary><ol></ol><button type="button" data-more-sentences hidden>${say('record.moreTimestamps')}</button></details>`).join('');
  }
  function bindSentenceTimings() {
    const sources = new Map(timedSources(selected).map(source => [source.asset.id, source]));
    for (const section of root.querySelectorAll('[data-timed-original]')) {
      const source = sources.get(section.dataset.timedOriginal);
      if (!source) continue;
      const list = section.querySelector('ol'), more = section.querySelector('[data-more-sentences]');
      let shown = 0;
      const append = () => {
        for (const [start, end, from] of source.cues.slice(shown, shown + sentencePageSize)) {
          const item = document.createElement('li'), button = document.createElement('button');
          button.type = 'button';
          button.dataset.seek = String(from);
          const time = document.createElement('time');
          time.textContent = timestampLabel(from);
          const text = document.createElement('span');
          text.textContent = source.text.slice(start, end);
          button.append(time, text);
          item.append(button);
          list.append(item);
        }
        shown = list.children.length;
        more.hidden = shown >= source.cues.length;
      };
      section.addEventListener('toggle', () => { if (section.open && !shown) append(); });
      more.addEventListener('click', append);
      list.addEventListener('click', event => {
        const button = event.target.closest('button[data-seek]');
        if (!button || !valid()) return;
        const token = revision;
        void inspectAsset(source.asset, false, Number(button.dataset.seek)).catch(error => {
          if (valid(token)) status(error.message || say('record.savedAudioOpenFailed'));
        });
      });
    }
  }
  function transcriptActions(audioSources, canRequestTranscript) {
    const shared = capabilities.voice_jobs === true;
    const current = result.record;
    const blocked = busy || !canRequestTranscript || ['queued', 'processing'].includes(current.voice_processing?.status) || transcription?.conflict;
    const normalButtons = (shared ? audioSources : audioSources.slice(0, 1)).map(asset => {
      const disabled = blocked || transcription?.include_timestamps || transcription?.asset_id && transcription.asset_id !== asset.id;
      const label = shared && audioSources.length > 1 ? say('record.transcribeNamed',{name:asset.filename || say('record.originalRecordingLower')}) : current.meta?.transcript ? say('record.transcribeAudioAgain') : say('record.transcribeAudio');
      return `<button type="button" data-transcribe data-transcribe-asset="${esc(asset.id)}" ${disabled ? 'disabled' : ''}>${esc(label)}</button>`;
    }).join('');
    const discard = transcription?.include_timestamps && !transcription.conflict ? `<button type="button" data-discard-timed-transcription>${say('record.discardTranscriptionRetry')}</button>` : '';
    if (!shared || selected.version !== current.version || (capabilities.voice_sentence_timing !== true && !transcription?.include_timestamps)) return normalButtons + discard;
    const timedAssets = transcription?.include_timestamps ? audioSources.filter(asset => asset.id === transcription.asset_id) : audioSources;
    const timedButtons = timedAssets.map(asset => {
      const disabled = blocked || transcription && (!transcription.include_timestamps || transcription.asset_id !== asset.id);
      const label = transcription?.include_timestamps && transcription.asset_id === asset.id ? say('record.retryTimedTranscription')
        : (current.meta?.transcript ? say('record.transcribeAgainTimed') : say('record.transcribeTimed')) + (audioSources.length > 1 ? ' · ' + (asset.filename || say('record.originalRecording')) : '');
      return `<button type="button" data-transcribe data-transcribe-asset="${esc(asset.id)}" data-include-timestamps ${disabled ? 'disabled' : ''}>${esc(label)}</button>`;
    }).join('');
    return normalButtons + timedButtons + discard;
  }
  function transcriptionStatus() {
    const job = visibleVoiceJob(result.record);
    if (job?.status === 'complete' && job.include_timestamps && selected.version === (job.result_version ?? job.expected_version + 1)
      && !timedSources(selected).some(source => source.asset.id === job.asset_id)) return say('record.timingUnavailable');
    return voiceStateLabel(job);
  }
  function inspectorUI() {
    const versions = [...new Set([...snapshots(result).map(record => record.version), ...(result.history?.versions || [])])].sort((a, b) => a - b);
    const metadata = selected?.meta || {}, derived = selected && hasDerivedBody(selected);
    const audioSources=[...new Map((result.record.assets||[]).filter(asset=>asset.mime_type?.startsWith('audio/')||capabilities.voice_jobs===true&&asset.mime_type?.startsWith('video/')).map(asset=>[asset.id,asset])).values()],audio=audioSources[0];
    const canRequestTranscript = transcribable(result.record) || !!transcription && !transcription.conflict;
    const transcriptionButtons = selected && audio ? transcriptActions(audioSources, canRequestTranscript) : '';
    return `<h2>${say('card.originalVersions')}</h2><label>${say('record.savedVersionLabel')}<select aria-label="${say('record.savedVersionLabel')}">${versions.includes(selectedVersion) ? '' : `<option value="${esc(selectedVersion)}" selected disabled>${readingVersion ? say('record.versionLabel',{version:esc(selectedVersion)}) : say('record.versionUnavailableOption',{version:esc(selectedVersion)})}</option>`}${versions.map(version => `<option value="${version}" ${version === selectedVersion ? 'selected' : ''}>${version === result.record.version ? say('record.versionLatestOption',{version}) : say('record.versionLabel',{version})}</option>`).join('')}</select></label>${result.history?.before ? `<button type="button" data-more-versions>${say('record.moreVersions')}</button>` : ''}${selected ? `<p class="ar-meta">${say('record.versionMeta',{date:esc(selected.captured_at),version:selected.version})}${selected.version !== result.record.version ? ` · ${say('record.latestIsVersion',{version:result.record.version})}` : ''}</p>${metadata.text_restoration?.to_version === selected.version ? `<p class="ar-meta">${say('record.textRestoredFrom',{version:esc(metadata.text_restoration.from_version)})}</p>` : ''}${noteEditSourceUI(selected)}<h3>${derived ? say('capture.derivedTranscript') : say('chat.originalText')}</h3><pre class="ar-original" data-record-text>${originalMarkup(selected.text || '', args.highlightQuote && args.source?.version === selected.version ? args.source : null)}</pre>${metadata.transcript?.text && !derived ? `<section aria-label="${say('capture.derivedTranscript')}"><h3>${say('capture.derivedTranscript')}</h3><pre data-derived-transcript>${esc(metadata.transcript.text)}</pre><p class="ar-meta">${say('record.derivedFromAudioSaved')}</p></section>` : derived ? `<p class="ar-meta">${say('record.derivedFromAudioAvailable')}</p>` : ''}${sentenceTimingUI(selected)}<div class="ar-actions"><button type="button" data-copy>${derived ? say('record.copyTranscriptText') : say('record.copyOriginalText')}</button><button type="button" data-share ${sharing?.shareNote ? '' : 'disabled'}>${say('record.shareNote')}</button><button type="button" data-reference>${say('card.reference')}</button>${selected.version === result.record.version ? `<button type="button" data-edit>${say('record.editAsNewVersion')}</button>` : canRestoreText() ? `<button type="button" data-review-restoration>${say('record.reviewTextRestoration')}</button>` : ''}</div><p class="ar-meta">${say('record.referenceUnsentDraft')}</p>${(selected.tags || []).length ? `<nav class="ar-tags" aria-label="${say('record.recordTags')}">${selected.tags.map(tag => {const path=recordTagPath(tag);return path?`<button type="button" data-tag="${esc(path)}">${esc(tag)}</button>`:`<span class="ar-meta">${esc(tag)}</span>`;}).join('')}</nav>` : ''}${(selected.assets || []).length ? `<section aria-label="${say('record.originalAttachments')}"><h3>${say('record.originalAttachments')}</h3>${selected.assets.map((asset, index) => `<div class="ar-asset"><span>${esc(asset.filename || say('ios.attachOriginalOther'))} · ${esc(asset.mime_type || say('record.fileLower'))}</span><button type="button" data-inspect-asset="${index}">${say('library.inspectName',{name:esc(asset.filename || say('record.originalFileLower'))})}</button><button type="button" data-download-asset="${index}">${say('notes.downloadOriginal')}</button></div>`).join('')}</section>` : ''}${audio ? `<section><p>${say('record.transcriptionSendsAudio')}</p>${transcriptionButtons}${canRequestTranscript ? '' : `<p>${say('record.writtenOriginalRetained')}</p>`}</section>` : ''}<p role="status">${esc(transcriptionStatus())}</p>${transcriptRecoveryUI()}${args.noteInfo?'':`<details><summary>${say('record.sourceMetadata')}</summary><pre>${esc(JSON.stringify(metadata, null, 2))}</pre></details>${metadata.original_html ? `<details><summary>${say('record.importedOriginalHtml')}</summary><pre data-original-html>${esc(metadata.original_html)}</pre></details>` : ''}`}` : readingVersion ? `<p role="status">${say('record.loadingVersion',{version:esc(selectedVersion)})}</p>` : `<p role="alert">${say('record.versionIsUnavailable',{version:esc(selectedVersion)})}</p>`}${editUI()}${latest ? `<section class="ar-conflict" role="region" aria-label="${say('record.recordConflict')}"><h3>${say('record.originalChangedElsewhere')}</h3><div class="ar-comparison"><div><h4>${say('agent.yourDraft')}</h4><pre>${esc(edit.text)}</pre></div><div><h4>${say('agent.latestVersion',{version:latest.version})}</h4><pre>${esc(latest.text)}</pre></div></div><button type="button" data-use-latest>${say('agent.useLatest')}</button><button type="button" data-keep-draft>${say('agent.keepMyDraft')}</button><p>${say('record.keepDraftBase')}</p></section>` : ''}${reminderUI()}`;
  }
  function tagUI() {
    return `<h2>${esc(args.tag || say('nav.tags'))}</h2><nav class="ar-tags" aria-label="${say('record.tagCatalog')}">${catalog.map(tag => `<button type="button" data-tag="${esc(tag.path)}" ${tag.path === args.tag ? 'aria-current="page"' : ''}>${esc(tag.path)} (${tag.count})</button>`).join('')}</nav>${args.tag ? `<p>${say('record.tagDescendants')}</p><form data-tag-search><label>${say('record.searchThisTag')}<input type="search" aria-label="${say('record.searchThisTag')}" value="${esc(args.query || '')}" maxlength="500"></label><button type="submit">${say('library.search')}</button></form><p>${say('record.recordsInSearch',{count:total})}</p><div class="ar-tag-records">${records.map((record, index) => `<article><p class="ar-meta">${esc(record.captured_at)}</p><pre>${esc(record.text)}</pre><button type="button" data-open-record="${index}">${say('record.inspectVersion',{version:record.version})}</button></article>`).join('')}</div>${cursor ? `<button type="button" data-more>${say('record.moreRecords')}</button>` : ''}` : `<p>${say('record.chooseTag')}</p>`}`;
  }
  function decorateNote(){
    const header=root.querySelector('.ar-header');
    if(args.quickReminder||args.noteInfo)header?.remove();
    if(args.noteInfo)root.querySelector('h2')?.remove();
    if(!result||!selected)return;
    if(args.quickReminder){
      const preview=document.createElement('blockquote');
      preview.textContent=selected.text?.slice(0,220)||say('calendar.attachment');
      const section=root.querySelector('.ar-reminders');
      section.prepend(preview);
      section.querySelector('h3')?.remove();
      section.querySelector('form p')?.remove();
      return;
    }
    if(!args.noteInfo)return;
    const picker=root.querySelector('[aria-label="'+say('record.savedVersionLabel')+'"]');
    const latestVersion=selected.version===result.record.version;
    if(picker?.options.length===1&&!result.history?.before&&latestVersion)picker.closest('label').hidden=true;
    if(latestVersion)root.querySelector('.ar-meta')?.remove();
    const original=root.querySelector('[data-record-text]');
    if(!original)return;
    if(!hasDerivedBody(selected)){
      original.previousElementSibling?.remove();
      if(desktopMarkdown&&!args.highlightQuote&&!selected.meta?.transcript){
        const body=document.createElement('div');
        body.className='ar-original note-markdown';
        body.dataset.recordText='';
        body.innerHTML=desktopMarkdown(selected.text||'',{tags:selected.tags||[]});
        for(const tag of body.querySelectorAll('[data-record-tag]'))tag.dataset.tag=tag.dataset.recordTag;
        original.replaceWith(body);
        const tags=root.querySelector('.ar-tags');
        const inline=new Set([...body.querySelectorAll('[data-tag]')].map(tag=>tag.dataset.tag));
        if(tags){
          for(const tag of tags.querySelectorAll('[data-tag]'))if(inline.has(tag.dataset.tag))tag.remove();
          if(tags.children.length)body.after(tags);else tags.remove();
        }
      }
    }
    const format=value=>value&&Number.isFinite(Date.parse(value))?new Date(value).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'}):'';
    const created=format(selected.captured_at||selected.createdAt||selected.created_at);
    const updated=format(selected.updated_at||selected.updatedAt);
    const rows=[[say('ios.filterCaptured'),created],[say('chat.activityUpdated'),updated!==created?updated:''],[say('library.source'),typeof selected.meta?.source==='string'?selected.meta.source:'']];
    for(const reminder of reminders)if(reminder.source?.record_id===selected.id&&reminder.source.version===selected.version)
      rows.push([reminder.state==='due'?say('record.reminderDue'):say('ios.reminderTitle'),format(reminder.at)]);
    const facts=document.createElement('dl');facts.className='note-facts';
    for(const [name,value] of rows)if(value){
      const term=document.createElement('dt'),description=document.createElement('dd');
      term.textContent=name;description.textContent=value;facts.append(term,description);
    }
    const actions=root.querySelector('.ar-actions');
    if(!actions)return;
    const tools=document.createElement('div');tools.className='note-tools';
    const length=document.createElement('span');
    const count=Array.from(selected.text||'').length;
    length.textContent=say(count===1?'record.characterCount':'record.charactersCount',{count:count.toLocaleString()});
    tools.append(length);
    const tool=(button,label,symbol)=>{
      button.type='button';button.title=label;button.setAttribute('aria-label',label);
      button.innerHTML=icon(symbol,16);tools.append(button);
    };
    tool(actions.querySelector('[data-reference]'),say('card.addToDraft'),'conversation');
    actions.nextElementSibling?.remove();
    if(latestVersion)actions.remove();
    let place;
    if(onNoteAction){
      const action=(kind,payload)=>{
        const button=document.createElement('button');button.type='button';
        button.onclick=()=>{if(valid())Promise.resolve(onNoteAction(kind,clone(payload),button)).catch(error=>{if(valid())status(error.message);});};
        return button;
      };
      tool(action('followup',source(selected)),say('chat.sourceFollow'),'annotation');
      if(latestVersion&&selected.library_organization?.entry_count&&capabilities.shared_library)
        tool(action('library',selected),say('card.viewLibrary'),'book');
      if(latestVersion&&capabilities.note_places&&!selected.pendingEdit){
        place=document.createElement('div');place.className='note-place';
        const button=action('place',selected);
        button.innerHTML=icon('location',15)+say('card.editPlaces');
        place.append(button);

      }
    }
    root.querySelector('[data-status]').before(tools,facts);
    if(place)facts.after(place);
    if(latestVersion&&capabilities.shared_library&&!selected.pendingEdit)showAccess(place||facts,selected);
  }

  function showAccess(after,note){
    const row=document.createElement('div');row.className='note-access';after.after(row);
    const token=revision, current=()=>valid(token)&&row.isConnected&&selected===note;
    const button=document.createElement('button');button.type='button';
    button.innerHTML=icon('shield',15)+say('library.agentAccess');
    const state=document.createElement('span');row.append(button,state);
    const excluded=()=>{state.textContent=say('record.excluded');button.disabled=true;};
    if(note.library_organization?.excluded){excluded();return;}
    let proposal;
    const key=crypto.randomUUID(), confirmKey=crypto.randomUUID();
    button.onclick=async()=>{
      if(!current()||button.disabled)return;
      button.disabled=true;
      try{
        const data=await call('/library/records/'+encodeURIComponent(note.id)+'/organization',{},token);
        if(!current())return;
        if(data.record_id!==note.id||data.version!==note.version||!data.organization)throw new Error(say('record.reopenLatestForAccess'));
        if(data.organization.excluded){excluded();return;}
        const review=document.createElement('div');review.className='note-access-review';
        review.innerHTML=`<p>${say('record.excludeConfirm')}</p><button type="button">${say('auth.cancel')}</button><button type="button">${say('record.excludeNote')}</button>`;
        const [cancel,confirm]=review.querySelectorAll('button');
        row.append(review);cancel.focus();
        cancel.onclick=()=>{review.remove();button.disabled=false;button.focus();};
        confirm.onclick=async()=>{
          if(!current()||!review.isConnected)return;
          cancel.disabled=confirm.disabled=true;
          try{
            const body={operation:'exclude_source',target_id:note.id,expected_revision:note.version};
            proposal??=await call('/library/changes',{method:'POST',body,idempotencyKey:key},token);
            if(!current())return;
            if(!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(proposal.id)||proposal.status!=='pending'||proposal.operation!==body.operation||proposal.target_id!==note.id||proposal.expected_revision!==note.version)
              throw new Error(say('record.reopenLatestToVerify'));
            const saved=await call('/library/changes/'+proposal.id+'/confirm',{method:'POST',body:{},idempotencyKey:confirmKey},token);
            if(!current())return;
            if(saved.id!==proposal.id||saved.status!=='applied')throw new Error(say('record.changeUnconfirmed'));
            review.remove();excluded();status('');
            note.library_organization={...data.organization,excluded:true};onChanged(note);
          }catch(error){if(current()){status(error.message);cancel.disabled=confirm.disabled=false;}}
        };
      }catch(error){if(current()){button.disabled=false;status(error.message);}}
    };
  }
  function render() {
    if (!valid()) return;
    root.classList.add('account-records'); root.hidden = false;
    root.innerHTML = `<header class="ar-header"><span>${say('record.savedOriginals')}</span><button type="button" data-close>${say('notes.close')}</button></header>${mode === 'tags' ? tagUI() : result ? (args.quickReminder?reminderUI():inspectorUI()) : message ? `<p>${say('agent.originalOpenFailed')}</p>` : `<p>${say('record.loadingOriginal')}</p>`}<p data-status role="status">${esc(message)}</p>`;
    decorateNote();
    if (missingOriginal && missingOriginal.token === revision) {
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.textContent = say('library.refresh');
      retry.disabled = missingOriginal.checking;
      retry.addEventListener('click', recheckOriginal);
      root.append(retry);
    }
    root.setAttribute('aria-busy', String(busy));
    root.querySelectorAll('button,input,textarea,select').forEach(control => { if (busy && !control.hasAttribute('data-close')) control.disabled = true; });
    if (selected&&!args.quickReminder) bindSentenceTimings();
    bind('[data-close]', 'click', () => { revision++; releaseMedia(); if(onClose)onClose();else root.hidden = true; if(!reminderManager)armReminders(); });
    bind('[aria-label="'+say('record.savedVersionLabel')+'"]', 'change', (_, node, token) => changeVersion(Number(node.value), token));
    bind('[data-more-versions]', 'click', () => act(loadOlderVersions));
    bind('[data-copy]', 'click', async (_, __, token) => { const text = selected.text || ''; if (sharing?.copyText) await sharing.copyText(text, { ...ownerOptions(), isCurrent: () => valid(token) }); else await navigator.clipboard.writeText(text); if (valid(token)) status(say('record.originalTextCopied')); });
    bind('[data-share]', 'click', (_, __, token) => { const note = clone(selected); return sharing.shareNote(note, { ...ownerOptions(), isCurrent: () => valid(token) }); });
    bind('[data-reference]', 'click', async (_, __, token) => { const ref = source(selected); await onReference(ref, { ...ownerOptions(), isCurrent: () => valid(token) }); if (valid(token)) status(say('record.versionAttachedDraft',{version:ref.version})); });
    bind('[data-tag]', 'click', (_, node) => onTag?onTag(node.dataset.tag):open({ tag: node.dataset.tag }));
    bind('[data-edit]', 'click', (_, __, token) => beginEdit(token));
    bind('[data-review-restoration]', 'click', (_, __, token) => reviewRestoration(token));
    bind('[data-note-edit-source]', 'click', async (_, node, token) => {
      const source = selected.meta.note_edit;
      const { message: reply } = await call('/messages/' + encodeURIComponent(source.message_id) + '/inspection', {}, token);
      if (reply?.id !== source.message_id || reply.conversation_id !== source.conversation_id || typeof reply.text !== 'string') throw new Error(say('record.sourceReplyUnavailable'));
      const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(reply.text));
      const hash = Array.from(new Uint8Array(bytes), value => value.toString(16).padStart(2, '0')).join('');
      if (hash !== source.message_sha256) throw new Error(say('record.sourceReplyMismatch'));
      if (!valid(token) || !root.contains(node)) return;
      const originalReply = root.querySelector('[data-note-edit-reply]');
      originalReply.textContent = reply.text; originalReply.hidden = false;
    });
    bind('[data-edit-form] textarea', 'input', (_, node) => { edit = { ...edit, text: node.value, key: crypto.randomUUID() }; status(say('record.keepingEditDraft')); persist(activeEditKey(), edit).catch(() => {}); });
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
      if (edit.restoreFromVersion) edit.expectedUpdatedAt = capabilities.record_layer_restoration === true ? latest.updated_at : undefined;
      latest = null; await persist(activeEditKey(), edit);
    }));
    bind('[data-inspect-asset]', 'click', (_, node) => inspectAsset(selected.assets[Number(node.dataset.inspectAsset)]));
    bind('[data-download-asset]', 'click', (_, node) => inspectAsset(selected.assets[Number(node.dataset.downloadAsset)], true));
    bind('[data-transcribe]', 'click', (_, node) => act(token => transcribe(token, node.dataset.transcribeAsset, node.hasAttribute('data-include-timestamps'))));
    bind('[data-discard-timed-transcription]', 'click', () => act(async token => {
      await storage.remove(transcriptKey(), { expectedKey: transcription.key });
      if (valid(token)) { transcription = null; status(say('record.transcriptionRetryDiscarded')); }
    }));
    bind('[data-inspect-latest-transcript]', 'click', () => act(async token => {
      const fresh = await readRecordState(result.record.id, token, result);
      result = fresh; selectSaved(fresh.record.version);
      reviewedTranscriptVersion = fresh.record.version; status(say('record.latestOpenedExplicit'));
    }));
    bind('[data-transcribe-latest]', 'click', () => act(async token => {
      if (!transcription?.conflict || reviewedTranscriptVersion !== result.record.version || !transcribable(result.record)) return;
      const { asset_id, include_timestamps } = transcription;
      transcription = null; reviewedTranscriptVersion = null;
      if (valid(token)) await transcribe(token, asset_id, include_timestamps);
    }));
    bind('[data-tag-search]', 'submit', event => { event.preventDefault(); args.query = event.target.querySelector('input').value; return loadTags(false); });
    bind('[data-more]', 'click', () => loadTags(true));
    bind('[data-open-record]', 'click', (_, node) => open({ record: records[Number(node.dataset.openRecord)] }));
    bind('[data-quick-time]', 'click', (_,node)=>{
      reminderDate=node.dataset.quickTime;
      root.querySelector('[data-reminder] input').value=reminderDate;
      root.querySelectorAll('[data-quick-time]').forEach(b=>b.setAttribute('aria-pressed',String(b===node)));
    });
    bind('[data-reminder] input', 'input', (_, node) => {
      reminderDate = node.value;
      root.querySelectorAll('[data-quick-time]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.quickTime===reminderDate)));
    });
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
    if (selectedVersion !== version) releaseMedia();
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
      ? { restore_text_from_version: restoreFromVersion, expected_version: edit.expectedVersion,
        ...(edit.expectedUpdatedAt ? { expected_updated_at: edit.expectedUpdatedAt } : {}) }
      : { text: edit.text, expected_version: edit.expectedVersion };
    try {
      const path = recordPath(id) + (restoreFromVersion ? '/text-restoration' : '');
      const saved = saveLocalEdit && !restoreFromVersion
        ? await saveLocalEdit(id,{text:edit.text,expectedVersion:edit.expectedVersion,receipt:edit.key,identity,record:result.record})
        : await call(path, { method: restoreFromVersion ? 'POST' : 'PATCH', body, idempotencyKey: edit.key }, token);
      if(!valid(token))return;
      if(saved.queued && saved.record?.id===id && saved.record.pendingEdit?.text===edit.text){
        await storage.remove(draftKey,{expectedKey:edit.key});if(!valid(token))return;
        edit=null;latest=null;render();status(say(localSaveNotice));onChanged(saved.record);return;
      }
      const restoration = saved.record?.meta?.text_restoration;
      if (saved.record?.id !== id || saved.record.version !== edit.expectedVersion + 1 || saved.record.text !== edit.text
        || restoreFromVersion && (restoration?.from_version !== restoreFromVersion || restoration.to_version !== saved.record.version)) {
        throw new Error(say('record.savedVersionUnconfirmed'));
      }
      await storage.remove(draftKey, { expectedKey: edit.key }); if (!valid(token)) return;
      edit = null; latest = null;
      if (restoreFromVersion || versionPages) applySavedVersion(saved.record);
      else result = await readRecordState(id, token);
      selectSaved(saved.record.version);
      status(restoreFromVersion ? say('record.textRestoredAsVersion',{from:restoreFromVersion,to:saved.record.version}) : say('record.newVersionSaved'));
      onChanged(restoreFromVersion ? result.record : saved.record);
      if (versionPages) void reconcileVersionPages(token);
    } catch (error) {
      if (error.status !== 409 || !valid(token) || restoreFromVersion && error.code !== 'version_conflict') throw error;
      if (restoreFromVersion) { edit = { ...edit, attempted: false }; await persist(draftKey, edit); }
      result = await readRecordState(id, token, result); latest = result.record;
      status(say('record.reviewDraftBesideLatest'));
    }
  }
  async function transcribe(token, assetID, includeTimestamps = false) {
    if (transcription?.conflict || !transcription && !transcribable(result.record)) return;
    const id = result.record.id;
    const shared = capabilities.voice_jobs === true;
    if (!transcription) {
      if (includeTimestamps && capabilities.voice_sentence_timing !== true) throw new Error(say('record.timedTranscriptionUnavailable'));
      transcription = { expected_version: result.record.version, ...observedSource(result.record), key: crypto.randomUUID(), ...(shared ? { asset_id: assetID } : {}), ...(includeTimestamps ? { include_timestamps: true } : {}) };
    }
    if (shared && !transcription.asset_id) throw new Error(say('record.chooseExactRecording'));
    const intent = transcription;
    await persist(transcriptKey(), intent); if (!valid(token)) return;
    // Shared jobs pin the original chosen at this explicit entrance. Legacy
    // services retain their existing single-source synchronous contract.
    let saved;
    try {
      const route = intent.include_timestamps ? '/timed-transcription' : shared ? '/transcription' : '/transcript';
      saved = await call('/records/' + encodeURIComponent(id) + route, { method: 'POST', ...guardUnstampedSource(intent), body: { expected_version: intent.expected_version, ...observedSource({ updated_at: intent.expected_updated_at }), ...(shared ? { asset_id: intent.asset_id } : {}) }, idempotencyKey: intent.key }, token);
    } catch (error) {
      if (error.status !== 409 || !valid(token)) throw error;
      // A definitive rejection differs from a lost acknowledgement. Persist it
      // before the read, so an offline refresh cannot revive the obsolete retry.
      transcription = { ...intent, conflict: true }; reviewedTranscriptVersion = null;
      await persist(transcriptKey(), transcription); if (!valid(token)) return;
      result = await readRecordState(id, token, result); selectSaved(selectedVersion);
      status(say('record.transcriptionRejectedReview'));
      return;
    }
    if (shared) {
      const job = saved.job;
      if (saved.record?.id !== id || !job?.id || (intent.include_timestamps && (job.include_timestamps !== true || job.record_id !== id
        || job.expected_version !== intent.expected_version || job.asset_ids?.length !== 1 || job.asset_ids[0] !== intent.asset_id))) {
        throw new Error(say('record.transcriptionAdmissionUnconfirmed'));
      }
      await storage.remove(transcriptKey(), { expectedKey: intent.key });
      if (!valid(token)) return;
      const record = mergeRecordProgress(result.record, saved.record);
      transcription = null; result = { ...result, record }; selectSaved(record.version);
      status(voiceStateLabel(visibleVoiceJob(record))); onChanged(record); watchVoice(token); return;
    }
    if (saved.record?.id !== id || saved.record.version !== intent.expected_version + 1) throw new Error(say('record.transcriptionUnconfirmed'));
    if (versionPages) applySavedVersion(saved.record);
    else result = await readRecordState(id, token);
    await storage.remove(transcriptKey(), { expectedKey: intent.key }); if (!valid(token)) return;
    transcription = null; reviewedTranscriptVersion = null; selectSaved(saved.record.version); status(say('record.transcriptSavedNewVersion')); onChanged(saved.record);
    if (versionPages) void reconcileVersionPages(token);
  }
  function voiceProgressChanged(previous, record) {
    const before = visibleVoiceJob(previous), after = visibleVoiceJob(record);
    return record.updated_at !== previous.updated_at || after?.id !== before?.id
      || after?.status !== before?.status || after?.updated_at !== before?.updated_at;
  }
  function showMissingOriginal(record) {
    // An explicit deletion retires the old viewer and any in-flight reads.
    // Keep unsent editor text but never replay a write or reopen stale media.
    missingOriginal = { id: record.id, version: record.version, token: ++revision, checking: false };
    busy = false; // The retiring operation can no longer clear its own controls.
    clearTimeout(voiceTimer);
    releaseMedia();
    result = selected = latest = null;
    message = say('record.originalGone');
    render();
  }
  async function recheckOriginal() {
    const missing = missingOriginal;
    if (!missing || missing.checking || document.hidden || root.hidden || !valid(missing.token)) return;
    const { id, version, token } = missing;
    missing.checking = true;
    try {
      const fresh = await readRecordState(id, token);
      if (!valid(token) || fresh.record?.id !== id || !validVersion(fresh.record.version) || fresh.record.version < version) return;
      const target = selectedVersion === version ? fresh.record.version : selectedVersion;
      const snapshot = await readVersion(fresh, target, token);
      if (!valid(token) || !snapshot) return;
      retainVersion(fresh, snapshot);
      result = fresh;
      missingOriginal = null;
      message = '';
      selectSaved(target);
      resumeEdit(edit);
      render();
      onChanged(fresh.record);
      watchVoice(token);
    } catch {
      // Stay closed when the record still cannot be verified for this account.
    } finally {
      missing.checking = false;
      if (missingOriginal === missing && valid(token)) render();
    }
  }
  function watchVoice(token = revision, delay = 2000) {
    if (!valid(token)) return;
    clearTimeout(voiceTimer);
    if (capabilities.voice_jobs !== true || !['queued', 'processing'].includes(result?.record?.voice_processing?.status)) return;
    voiceTimer = setTimeout(async () => {
      if (!valid(token) || !result?.record) return;
      const monitored = result.record;
      try {
        const { record: incoming } = await call(recordPath(monitored.id) + '/transcription', {}, token);
        if (!valid(token) || !result?.record) return;
        const previous = result.record;
        if (incoming?.id !== previous.id || !validVersion(incoming.version)) throw new Error(say('record.transcriptionUnconfirmed'));
        const record = mergeRecordProgress(previous, incoming);
        const advanced = record.version > previous.version;
        if (advanced || voiceProgressChanged(previous, record)) {
          if (message === voiceStateLabel(visibleVoiceJob(previous)) || message === say('record.savedWordsRetained')) status('');
          result = { ...result, record };
          if (selectedVersion === previous.version) selectSaved(record.version);
          onChanged(record);
          renderHistoryUpdate();
          if (versionPages && advanced) void reconcileVersionPages(token);
        }
        watchVoice(token);
      } catch (error) {
        if (!valid(token)) return;
        if (error.status === 404 && error.code === 'not_found') {
          if (result?.record === monitored && !busy) showMissingOriginal(monitored);
          else watchVoice(token);
          return;
        }
        if (!message || message === voiceStateLabel(visibleVoiceJob(result?.record))) status(say('record.savedWordsRetained'));
        if (!error.status || [408, 429].includes(error.status) || error.status >= 500) watchVoice(token, Math.min(delay * 2, 30000));
      }
    }, delay);
  }
  async function inspectAsset(asset, download = false, fromMs = null) {
    const token = revision, ticket = download ? mediaRevision : ++mediaRevision;
    const record = selected, preview = !download && capabilities.image_previews === true && supportsImagePreview(asset.mime_type);
    const isCurrent = () => valid(token) && (download || ticket === mediaRevision);
    const stream = fromMs !== null && typeof assetURL === 'function';
    const blob = stream ? null : await call('/assets/' + encodeURIComponent(asset.id) + (preview ? '/preview?size=1600' : ''), { responseType: 'blob' }, token);
    if (!stream && !(blob instanceof Blob)) throw new Error(say('record.originalDownloadUnconfirmed'));
    const streamedURL = stream ? await assetURL(asset, record) : null;
    if (!isCurrent()) return;
    if (stream && (typeof streamedURL !== 'string' || !streamedURL)) throw new Error(say('record.audioStreamOpenFailed'));
    const url = stream ? streamedURL : URL.createObjectURL(blob);
    if (!stream) urls.add(url);
    if (download) {
      if (sharing?.exportFile) await sharing.exportFile({ blob, filename: asset.filename || 'original', share: false, ...ownerOptions(), isCurrent: () => valid(token) });
      else { const link = document.createElement('a'); link.href = url; link.download = asset.filename || 'original'; link.click(); }
      return;
    }
    const viewer = document.createElement('dialog'); viewer.className = 'ar-media-viewer'; viewer.setAttribute('aria-label', preview ? say('record.imagePreviewViewer') : say('record.originalFileViewer'));
    const mime = asset.mime_type || blob?.type || '', raster = /^image\/(png|jpeg|gif|webp|avif|bmp)$/i.test(mime), video = mime.startsWith('video/');
    viewer.innerHTML = `<header><h2>${esc(asset.filename || say('ios.attachOriginalOther'))}</h2><button type="button" data-viewer-close>${say('record.closeOriginal')}</button></header>${raster ? `<label>${say('record.imageZoom')}<input type="range" aria-label="${say('record.imageZoom')}" min="100" max="300" step="25" value="100"></label><div class="ar-image-stage"><img alt="${say('record.savedImagePreview')}"></div>` : video ? '<video controls preload="metadata"></video>' : mime.startsWith('audio/') ? ''  : `<p>${say('record.noInlinePreview')}</p>`}`;
    if (preview) { const downloadButton = document.createElement('button'); downloadButton.type = 'button'; downloadButton.textContent = say('notes.downloadOriginal'); downloadButton.onclick = () => { void inspectAsset(asset, true).catch(error => { if(valid(token))status(error.message); }); }; viewer.querySelector('header').append(downloadButton); }
    root.after(viewer);
    const player = mime.startsWith('audio/') ? createVoicePlayer({
      asset,localURL:url,compact:false,waveformEnabled:false,durationHint:voiceDuration(record,asset),isCurrent,
    }) : null;
    if (player) viewer.append(player.element);
    const media = player?.audio || viewer.querySelector('video');
    const close = () => {
      if (player) player.dispose();
      else if (media) { media.pause(); media.removeAttribute('src'); media.load(); }
      viewer.close(); viewer.remove(); viewers.delete(viewer);
      if (!stream) { URL.revokeObjectURL(url); urls.delete(url); }
    };
    viewers.set(viewer, close);
    viewer.querySelector('[data-viewer-close]').onclick = close; viewer.addEventListener('cancel', event => { event.preventDefault(); close(); });
    if (media && fromMs !== null) {
      const info = document.createElement('p');
      info.setAttribute('role', 'status');
      info.textContent = say('record.locatingTime',{time:timestampLabel(fromMs)});
      (player?.element || media).before(info);
      media.addEventListener('loadedmetadata', () => {
        if (!isCurrent() || !viewer.isConnected) return;
        if (!Number.isFinite(media.duration) || fromMs / 1000 >= media.duration) {
          info.textContent = say('record.timestampUnavailable');
          return;
        }
        media.currentTime = fromMs / 1000;
        info.textContent = say('record.originalAtTime',{time:timestampLabel(fromMs)});
      }, { once: true });
      media.addEventListener('error', () => { if (isCurrent() && viewer.isConnected) info.textContent = say('record.savedAudioOpenFailed'); });
    }
    if (raster || video) viewer.querySelector('img,video').src = url;
    viewer.querySelector('input')?.addEventListener('input', event => { viewer.querySelector('img').style.width = event.target.value + '%'; });
    viewer.showModal();
  }
  async function loadTags(append) {
    const token = revision, loading = ++loadRevision, search = new URLSearchParams({ tag: args.tag || '', q: args.query || '', limit: '30' });
    if (args.query) { search.set('match', 'keywords'); search.set('timezone', Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'); }
    if (append && cursor) search.set('cursor', cursor);
    const [tags, page] = await Promise.all([call('/tags', {}, token), args.tag ? call('/records?' + search, {}, token) : Promise.resolve({ records: [], total: 0 })]);
    if (!valid(token) || loading !== loadRevision) return;
    catalog = tags.tags || []; records = append ? [...records, ...(page.records || [])] : page.records || []; cursor = page.next_cursor; total = page.total || 0; render();
  }
  function nativePayload(item) { const captured = clone(identity); return { id: item.id, at: item.at, source: clone(item.source), title: say('reminder.title'), body: say('reminder.body'), identity: captured, isCurrent: () => !disposed && identityKey(captured) === identityKey(workspaceIdentity(getIdentity())) }; }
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
    const at = new Date(reminderDate).toISOString(); if (Date.parse(at) <= Date.now()) throw new Error(say('reminder.futureTime'));
    if (!scheduleReminder && !reminderManager) {
      if (!globalThis.Notification) throw new Error(say('reminder.notificationsUnavailable'));
      if (Notification.permission !== 'granted') { const permission = await Notification.requestPermission(); if (!valid(token)) return; if (permission !== 'granted') throw new Error(say('reminder.permissionDenied')); }
    }
    const previous = reminders.find(value => value.id === editingReminder);
    const item = { id: previous?.id || crypto.randomUUID(), at, source: source(selected), state: 'scheduled' };
    if(reminderManager){await reminderManager.save(item);if(!valid(token))return;reminders=reminderManager.list();editingReminder=null;reminderDate='';status(scheduleReminder?say('record.reminderScheduledDevice'):say('record.reminderSavedOpenTab'));return;}
    const next = [...reminders.filter(value => value.id !== item.id), item];
    await persist(reminderKey, next); if (!valid(token)) return;
    reminders = next;
    if (previous && native.has(previous.id)) { await cancelReminder?.(native.get(previous.id)); native.delete(previous.id); if (!valid(token)) return; }
    await activateReminder(item, token); if (!valid(token)) return;
    editingReminder = null; reminderDate = ''; armReminders(); status(scheduleReminder ? say('record.reminderScheduledDevice') : say('record.reminderSavedOpenTab'));
  }
  async function removeReminder(id, token) {
    if(reminderManager){await reminderManager.remove(id);if(!valid(token))return;reminders=reminderManager.list();editingReminder=null;status(say('record.reminderCancelled'));return;}
    const next = reminders.filter(value => value.id !== id); await persist(reminderKey, next); if (!valid(token)) return;
    reminders = next;
    if (native.has(id)) { await cancelReminder?.(native.get(id)); native.delete(id); }
    if (!valid(token)) return;
    editingReminder = null; armReminders(); status(say('record.reminderCancelled'));
  }
  function armReminders() {
    if(reminderManager)return;
    clearTimeout(reminderTimer); if (!valid()) return;
    const token = revision, due = reminders.filter(item => item.state !== 'due' && Date.parse(item.at) <= Date.now());
    if (due.length) {
      reminders = reminders.map(item => due.some(value => value.id === item.id) ? { ...item, state: 'due' } : item);
      persist(reminderKey, reminders).catch(() => {});
      if (!scheduleReminder && globalThis.Notification?.permission === 'granted') { const notice = new Notification(say('reminder.title'), { body: say('reminder.body') }); notice.onclick = () => { if (valid(token)) { window.focus(); open({ source: due[0].source }); } notice.close(); }; }
      render();
    }
    const upcoming = reminders.filter(item => item.state !== 'due').map(item => Date.parse(item.at)).filter(Number.isFinite);
    if (upcoming.length) reminderTimer = setTimeout(() => { if (valid(token)) armReminders(); }, Math.max(50, Math.min(60000, Math.min(...upcoming) - Date.now())));
  }
  async function open(value = {}) {
    if (disposed) return;
    const nextIdentity = workspaceIdentity(getIdentity());
    if (!nextIdentity) { releaseMedia(); root.textContent = say('record.signInToInspect'); return; }
    await writeQueue; if(disposed)return;
    missingOriginal = null;
    clearTimeout(voiceTimer);
    releaseMedia();
    if (identityKey(identity) !== identityKey(nextIdentity)) revokeReminders();
    identity = nextIdentity; storage = drafts.forIdentity?.(identity) || drafts; revision++; const token = revision; loadRevision++;
    records = []; catalog = []; cursor = null; total = 0; args = clone(value); mode = Object.hasOwn(args, 'tag') || !args.record && !args.source ? 'tags' : 'record'; result = null; selected = null; edit = null; latest = null; busy = false; readingVersion = false; message = ''; reminderDate = ''; editingReminder = null; transcription = null; reviewedTranscriptVersion = null;
    render();
    try {
      reminders = reminderManager ? (await reminderManager.refresh(), reminderManager.list()) : (await storage.read(reminderKey)) || []; if (!valid(token)) return;
      if (mode === 'tags') await loadTags(false);
      else {
        const id = args.source?.record_id || args.record?.record_id || args.record?.id || args.record;
        if (typeof id !== 'string' || !id) throw new Error(say('record.chooseSavedOriginal'));
        const cached = await readLocalOriginal?.({id,version:args.source?.version ?? args.record?.version,identity}).catch(()=>null);
        if(!valid(token))return;
        const response = cached || await readRecordState(id, token);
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
      if(result?.cached)void reconcileVersionPages(token);
      if(args.edit && mode==='record')await beginEdit(token);
      if(!valid(token))return;
      if(args.reminder && mode==='record'){const input=root.querySelector('[aria-label="'+say('record.reminderTime')+'"]');input?.scrollIntoView?.({block:'center'});input?.focus();}
      if(!reminderManager)for (const item of reminders) { if (!valid(token)) return; await activateReminder(item, token); }
    } catch (error) { if (valid(token)) { message = error.message || say('record.originalOpenFailedLower'); render(); } }
  }
  const unsubscribeReminders=reminderManager?.subscribe(value=>{reminders=value;if(!disposed&&identity&&valid())render();});
  return { open, refresh: () => open(args), dispose() { if (disposed) return; disposed = true;
    window.removeEventListener('tormie-interface-change', onLanguageChange);
    window.removeEventListener('focus', recheckOriginal);
    window.removeEventListener('online', recheckOriginal);
    document.removeEventListener('visibilitychange', recheckOriginal);
    clearTimeout(voiceTimer); revision++; clearInterval(monitor); unsubscribeReminders?.(); revokeReminders(); releaseMedia(); root.replaceChildren(); } };
}
