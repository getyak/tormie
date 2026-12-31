import {firstPath, openingCache, forgetOpening, watchOpening, scheduleExtras} from './web-opening.mjs';
import {presentation, activeTranslator} from './interface-language.mjs';
import {createRecordTrash} from './record-trash.mjs';
import {openingScreen} from './opening-screen.mjs';
import {workTarget} from './work-target.mjs';
import {derivedRecordBody,guardUnstampedSource,mergeRecordProgress} from './record-text-layer.mjs';
import {createVoicePlayer,voiceDuration,createVoiceRecords,voiceRecordMarkup,reconcileVoiceDOM} from './voice-player.mjs';
import { createCaptureMedia, createLiveCaptionBridge } from './capture-media.mjs';
import { createCaptionTransport } from './live-caption-host.mjs';
import { loadWorkspaceStyles } from './desktop-workspace.mjs';
import {installSelectMenus} from './select-menu.mjs';
import {desktopCard,desktopMarkdown,desktopShareButton} from './desktop-view.mjs';
import {createInlineCardEditor} from './desktop-inline-editor.mjs';
import {icon as desktopIcon} from './desktop-icons.mjs';
import { createBrowserWorkspaceHost, sharedWorkspaceAvailable } from './browser-workspace-host.mjs';
import { TormieAPI, APIError, canonicalAsset, escapeHTML as esc, plainOriginal, safeMediaURL, imagePreviewURL } from './api.mjs';
import { Outbox } from './outbox.mjs';
import { mountWorkspaceLayout } from './workspace-layout.mjs';
import { mountComposerControls, formatFileSize } from './workspace-composer.mjs';
import { mountQuietWorkspace } from './workspace-quiet.mjs';
import { motion } from './workspace-motion.mjs';
import { openProductFeedback } from './product-feedback.mjs';
import { paintIssue, clearIssue } from './workspace-feedback.mjs';
import { mountCardWorkspace } from './workspace-cards.mjs';
import { mountRecordWork } from './workspace-record-work.mjs';
import { noteDocument, conversationDocument } from './share-core.mjs';
import { openShareStudio } from './share-studio.mjs';
import { mountOnboarding } from './workspace-onboarding.mjs';
import { createConnections } from './workspace-connections.mjs';
import {createCapabilitySettings} from './capability-settings.mjs';
import { createChatTools } from './workspace-chat-tools.mjs';
import { mountChatAttachments } from './workspace-chat-attachments.mjs';
import { readCitationSource } from './card-citation-read.mjs';
import { createChatKeyboard } from './chat-keyboard.mjs';

// The compatibility workspace writes English status copy directly. Map those
// exact messages to catalog keys at display time so English stays unchanged.
const workspaceCopy = {
 'Edit saved.':'workspace.editSaved',
 'This reply is too long to quote. Select a shorter passage.':'workspace.quoteTooLong',
 'Returned to the existing reference context. No message was sent.':'workspace.returnedToReference',
 'This version is already referenced.':'workspace.versionAlreadyReferenced',
 'Your message is still being saved. Try again in a moment.':'workspace.messageStillSaving',
 'The saved response could not be located in this conversation. Its full result remains available beside the record.':'workspace.savedResponseMissing',
 'Your current draft is kept. Send it or remove references before preparing this review.':'workspace.draftKeptRemoveReferences',
 'Your current draft is kept. Choose fewer or shorter originals.':'workspace.draftKeptFewerOriginals',
 'Choose up to 20 original files for one note.':'workspace.chooseFilesLimit',
 'Write a message before sending your references.':'workspace.writeBeforeSend',
 'Use at most 20 attachments and source references.':'workspace.attachmentLimit',
 'Saved to your account. The device queue could not be updated; retrying will reuse the same save.':'workspace.savedQueueNotUpdated',
 'Save or discard the current recording before starting another.':'workspace.saveOrDiscardRecording',
 'This is taking longer than expected.':'workspace.slowSignIn',
 'Connecting…':'workspace.connecting',
 'Read cached notes offline':'workspace.readCachedNotes',
 'Your getting started guide could not be loaded. Your workspace is ready and your drafts are kept.':'workspace.guideLoadFailed',
 'Try getting started again':'workspace.tryGuideAgain',
 'When allowed in Privacy, microphone audio is sent to Doubao for a live preview.':'workspace.audioPreviewNotice',
 'Results unavailable':'workspace.resultsUnavailable',
 'Loading records…':'workspace.loadingRecords',
 'Your records are still here.':'workspace.recordsStillHere',
 'Records did not load.':'workspace.recordsNotLoaded',
 'Try records again':'workspace.tryRecordsAgain',
 'Records did not refresh':'workspace.recordsNotRefreshed',
 'This original did not open.':'workspace.originalNotOpened',
 'This record changed elsewhere. Copy your edit, close this window, and reopen the current version.':'workspace.recordChangedElsewhere',
 'Your conversation is kept.':'workspace.conversationKept',
 'Conversation did not load.':'workspace.conversationNotLoaded',
 'Saving as a note…':'workspace.savingAsNote',
 'Saved as a note. The original is retained.':'workspace.savedAsNote',
 'Saved':'workspace.savedButton',
 'Save not confirmed. Retry to check the same save.':'workspace.recoverSaveUnconfirmed',
 'Password updated for this account.':'workspace.passwordUpdated',
 'Saved on this device · queued for sync.':'workspace.savedQueued',
 'Not saved yet.':'workspace.notSavedYet',
 'Save not confirmed. Your original remains in this tab.':'workspace.saveNotConfirmedOriginal',
 'Message not saved yet.':'workspace.messageNotSavedYet',
 'Save not confirmed. Your message remains in this tab.':'workspace.saveNotConfirmedMessage',
 'Device outbox unavailable':'workspace.outboxUnavailable',
 'Your newer words are still a draft.':'workspace.newerWordsDraft',
 'Saved on this device · sync blocked. Open the outbox to retry or export the original.':'workspace.savedSyncBlockedOriginal',
 'Saved on this device · sync blocked. Open the outbox to retry or export.':'workspace.savedSyncBlocked',
 'Saved on this device · queued for sync. Account save not confirmed; retries reuse the same save ID.':'workspace.savedQueuedUnconfirmed',
 'Download queued original':'workspace.downloadQueuedOriginal',
 'Offline · save on this device':'workspace.statusOffline',
 'Derived transcript · original audio retained':'workspace.derivedTranscriptRetained',
 'Paused · Stop to review.':'workspace.pausedStopToReview',
 'Recording · microphone active. Stop to review before saving.':'workspace.recordingActive',
 'Waiting for microphone access…':'workspace.waitingMicrophone',
 'Original audio · not saved. Save keeps its original bytes on this device before upload.':'workspace.audioNotSaved',
 'Uploading original audio for transcription…':'workspace.uploadingAudio',
 'Transcription starts after this recording is saved as a note. The original audio is retained.':'workspace.transcriptionAfterSave',
 'Edit the words above. The original audio is retained.':'workspace.editWordsRetained',
 'Transcript created':'workspace.transcriptCreated',
 'The guide did not reopen. Try again to use the latest account progress.':'workspace.guideNotReopened',
 'Tormie · Records':'workspace.documentTitle',
 'Checking your sign-in…':'workspace.checkingSignIn',
 'Find this original later in Account → Recover unsaved uploads, or save it as a note now.':'workspace.findRecoveredOriginal',
 'Original audio stays in this tab.':'workspace.audioStaysInTab',
 'Derived transcript':'capture.derivedTranscript',
 'Clear search':'notes.clear',
 'Cancel recording':'capture.cancelRecording',
 'Pause recording':'capture.pauseRecording',
 'Resume recording':'capture.resumeRecording',
 'Transcribe again':'ios.cardTranscribeAgain',
 'Transcribe after saving':'capture.transcribeAfterSaving',
 'Transcription will start after this note is saved.':'capture.afterSave',
 'Saved to your account.':'capture.account',
 'Message saved to your account.':'chat.messageSaved',
 'Saving on this device…':'capture.saving',
 'Try again':'auth.retry',
 'Try messages again':'chat.tryMessagesAgain',
 'Try saving again':'watch.save',
 'Try sending again':'workspace.trySendingAgain',
 'Loading…':'tags.loadingShort',
 'Connected':'prefs.connected',
 'Up to date':'prefs.upToDate',
 'Cancel':'auth.cancel',
};
function wtext(text){const key=typeof text==='string'?workspaceCopy[text]:null;return key?activeTranslator()(key):text;}

installSelectMenus(document);

let desktopApplication,desktopOpening;
const api = new TormieAPI();
const outbox = new Outbox();
let workspaceLayout;
let composerControls;
let chatKeyboard;
let quietWorkspace;
let cardWorkspace;
let recordWork;
let recordContinuation;
let recordWorkRefresh;
const conversationDrafts = new Map();
let shareStudio;
const inlineEditReceipts=new Map();
const retainedCardDrafts=new Map();
let webInlineEditor;
const voiceRecords=createVoiceRecords({request,getIdentity:()=>state.user?{origin:location.origin,userId:state.user.id,generation:state.epoch}:null,capabilities:()=>state.config?.capabilities||{},loadAudio:async asset=>safeMediaURL('/api/v1/assets/'+encodeURIComponent(asset.id),state.user?.id),onRecord:record=>{const index=state.records.findIndex(item=>recordID(item)===record.id);if(index>=0&&version(state.records[index])<=record.version){state.records[index]=mergeRecordProgress(state.records[index],record);renderRecords();}},drafts:{forIdentity:bound=>commonWorkspace().voiceDrafts.forIdentity(bound),read:async key=>(await commonWorkspace()).voiceDrafts.read(key),save:async(key,value)=>(await commonWorkspace()).voiceDrafts.save(key,value),remove:async key=>(await commonWorkspace()).voiceDrafts.remove(key)}});
let composingRecord=null,pendingRecordRender=false,fullCaptureLease=null;
let onboardingGuide, connections, chatTools, assistantChat, chatAttachments, capabilitySession;
let accountDeletionEpoch, signOutConfirmation;
const $ = selector => document.querySelector(selector);
const state = { conversationID: null, primaryConversationID: null, conversationAgentID: 'tormie', conversationName: 'Tormie', messageAnchor: null, user: null, epoch: 0, config: {}, records: [], messages: [], contexts: [], cursor: null, nextCursor: null, previous: [], total: 0, query: '', tag: '', tagReturn: null, messageCursor: null, messageNextCursor: null, messageRequest: 0, request: 0, busy: false, saving: false, sending: false, status: '', captureMutation: null, messageMutation: null, importResult: null, runTimers: new Set() };
const dialogPlayers=[];
let searchTimer, refreshTimer, previewPlayer, legacyVoice, voiceBlob, voiceURL, voiceDerived, dialogRevision = 0, selectedMedia = [], dialogURLs = [];
const recordTrash=createRecordTrash({request,getOwner:()=>JSON.stringify([location.origin,state.user?.id,state.epoch]),onDeleted:async id=>{
  // Retire list responses captured before the acknowledged deletion, including
  // ordinary, searched and tagged pages. A later restore starts a fresh read.
  state.request++;state.busy=false;$('#recordList')?.removeAttribute('aria-busy');
  const visible=state.records.some(item=>recordID(item)===id);state.records=state.records.filter(item=>recordID(item)!==id);
  if (state.tagReturn?.records?.some(item => recordID(item) === id)) {
    state.tagReturn.records = state.tagReturn.records.filter(item => recordID(item) !== id);
    state.tagReturn.total = Math.max(0, state.tagReturn.total - 1);
  }
  if(visible)state.total=Math.max(0,state.total-1);cardWorkspace?.recordDeleted(id);renderRecords();cardWorkspace?.update();
},onRestored:async()=>{await loadRecords(state.cursor);},onDeleteConflict:async()=>{await loadRecords(state.cursor);},onError:error=>notice(error.message)});


const companionTimers = new Map();
let sharedBrowserWorkspace=null;
function commonWorkspace() {
  if(!sharedBrowserWorkspace)sharedBrowserWorkspace=createBrowserWorkspaceHost({getState:()=>state,request,
    onError:error=>notice(error.message),
    onNotes:()=>workspaceLayout?.setView('records',{focus:false}),
    onBrowseTags:path=>path?selectTagPath(path):cardWorkspace?.showTags(),
    onMoreSettings:()=>account({legacy:true,section:'data'}),
    onSaved:()=>loadRecords(),
    onQueued:(receipt,item)=>{if(item?.body?.meta?.annotation_source)return;const input=$('#captureInput');if(input&&input.value===item?.body?.text&&sharedBrowserWorkspace?.ownsWritingDraft(fullCaptureLease)){input.value='';void sharedBrowserWorkspace.clearWritingDraft(fullCaptureLease);fullCaptureLease=null;composerControls?.update();}},
    onSignOut: signOutBrowser});
  return sharedBrowserWorkspace;
}
function inlineEditor(){
 if(!webInlineEditor)webInlineEditor=createInlineCardEditor({getIdentity:()=>JSON.stringify([location.origin,state.user?.id,state.epoch]),getRecord:id=>state.records.find(record=>recordID(record)===id),storage:()=>state.user?commonWorkspace().cardEdits:null,onChange:()=>renderRecords(),icon:desktopIcon,escape:esc,saveRecord:async(id,payload)=>{
   const epoch=state.epoch,old=inlineEditReceipts.get(id);const receipt=old&&old.text===payload.text&&old.version===payload.expectedVersion?old:{text:payload.text,version:payload.expectedVersion,key:crypto.randomUUID()};inlineEditReceipts.set(id,receipt);
   try{const result=await request('/records/'+encodeURIComponent(id),{method:'PATCH',body:{text:payload.text,expected_version:payload.expectedVersion},idempotencyKey:receipt.key});if(epoch!==state.epoch)throw new Error('The account changed.');const saved=result.record||result;if(recordID(saved)!==id||version(saved)!==payload.expectedVersion+1||saved.text!==payload.text)throw new Error('The saved edit could not be confirmed. Your draft is kept; retry this save.');state.records=state.records.map(record=>recordID(record)===id&&version(record)<=version(saved)?saved:record);inlineEditReceipts.delete(id);return {records:state.records};}
   catch(error){if(error.status===409&&epoch===state.epoch)await loadRecords(state.cursor,{silent:true,reloadLoaded:true});throw error;}
 },onDiscard:id=>retainedCardDrafts.delete(id),onSaved:(result,id)=>{retainedCardDrafts.delete(id);renderRecords();notice('Edit saved.');}});
 return webInlineEditor;
}
function shareSavedNote(id,snapshot){
  const record=snapshot||state.records.find(item=>recordID(item)===id);
  if(record)shareDocument(noteDocument(text(record),{record,nearby:()=>state.records,captureContext:record.meta?.capture_context,assets:record.assets,tags:record.tags,derived:bodyIsDerivedTranscript(record),date:record.captured_at||record.capturedAt||record.created_at||record.createdAt}));
}
function editCard(id,snapshot){const record=snapshot||state.records.find(value=>recordID(value)===id);if(record)return inlineEditor().start({...record,id:recordID(record),text:text(record),version:version(record)},document.querySelector('[data-record="'+CSS.escape(id)+'"] .record-body')?.getBoundingClientRect().height||0);}
async function openCommonWorkspace(kind,detail={}) {try{const host=commonWorkspace();if(kind==='capture')fullCaptureLease=host.writingDraftLease($('#captureInput')?.value||'');return await host.open(kind,detail);}catch(error){notice(error.message);}}
function companionPose(id, pose, { motion = 'none', resetAfter = 0 } = {}) {
  const node = document.getElementById(id); if (!node) return;
  clearTimeout(companionTimers.get(id));
  node.setState?.(pose, { motion });
  if (resetAfter) companionTimers.set(id, setTimeout(() => { if (node.isConnected) node.setState?.('idle'); }, resetAfter));
}
const list = result => result.records || result.messages || result.items || (Array.isArray(result) ? result : []);
const time = value => new Intl.DateTimeFormat('en', { hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(value));
const date = value => new Intl.DateTimeFormat('en', { month: 'long', day: 'numeric', year: 'numeric' }).format(new Date(value));
const timestamp = record => record.captured_at || record.createdAt || record.created_at || record.timestamp || new Date().toISOString();
const text = record => plainOriginal(record);
const recordID = record => record.id || record.uuid;
const messageText = message => message.text || message.content || '';
const token = value => esc(String(value ?? ''));
const version = record => record.version || record.currentVersion || 1;
function bodyIsDerivedTranscript(record) {
  return derivedRecordBody(record);
}
const sourceTextLabel = source => source.coordinate === 'derived_transcript' ? 'Derived transcript' : 'Source text';

// These source boundaries mirror server/tags.mjs. Only the displayed text gains
// links; originals, imported HTML and exact-version reference text stay intact.
const tagEnd = new Set(' \t\r\n#.,;:!?，。、；：！？…()（）【】[]{}<>《》「」“”"\'');
const tagBoundary = value => value === undefined || /\s/u.test(value) || tagEnd.has(value);
function canonicalTag(value) {
  if (typeof value !== 'string') return null;
  const label = value.startsWith('#') ? value.slice(1) : value.trim();
  return !label || label.length > 199 || /[#\u0000-\u001f\u007f]/u.test(label) || label.split('/').some(part => !part.trim()) ? null : '#' + label;
}
function taggedOriginal(display, record, original = display) {
  const known = [...new Set((record.tags || []).map(canonicalTag).filter(Boolean))].sort((a, b) => b.length - a.length || a.localeCompare(b));
  const urls = [...original.matchAll(/(?:[a-z][a-z0-9+.-]{0,31}:\/\/|mailto:|www\.)\S*/giu)].map(match => [match.index, match.index + match[0].length]);
  let result = '', copied = 0, urlIndex = 0;
  for (let start = 0; start < original.length && start < display.length; start++) {
    if (original[start] !== '#' || (start && !tagBoundary(original[start - 1]))) continue;
    while (urlIndex < urls.length && urls[urlIndex][1] <= start) urlIndex++;
    if (urlIndex < urls.length && urls[urlIndex][0] <= start) continue;
    let tag = known.find(value => original.startsWith(value, start) && tagBoundary(original[start + value.length]));
    let end = tag ? start + tag.length : start + 1;
    if (!tag) {
      while (end < original.length && !tagBoundary(original[end])) end++;
      tag = canonicalTag(original.slice(start, end));
    }
    if (tag && end <= display.length && display.slice(start, end) === original.slice(start, end)) {
      result += esc(display.slice(copied, start)) + `<a class="record-tag" href="?tag=${encodeURIComponent(tag)}" data-record-tag="${esc(tag)}" data-tag-record="${token(recordID(record))}" aria-label="Filter by ${esc(tag)}">${esc(original.slice(start, end))}</a>`;
      copied = end;
    }
    start = Math.max(start, end - 1);
  }
  return result + esc(display.slice(copied));
}
async function selectTag(event) {
  const link = event.target.closest?.('[data-record-tag]');
  if (!link) return;
  event.preventDefault(); event.stopPropagation();
  if (event.type === 'dblclick') return;
  return selectTagPath(link.dataset.recordTag,link);
}
async function selectTagPath(path,link){
  const tag = canonicalTag(path);
  if (!tag || tag === state.tag) return;
  clearTimeout(searchTimer);
  const query = $('#queryInput').value.trim(), pendingSearch = query !== state.query || state.committedRecordScope !== recordScope();
  if (!state.tag) state.tagReturn = { query, records: pendingSearch ? [] : [...state.records], nextCursor: pendingSearch ? null : state.nextCursor, total: pendingSearch ? 0 : state.total, scrollTop: pendingSearch ? 0 : $('#recordScroller').scrollTop, record: link?.dataset.tagRecord, tag };
  state.tag = tag; state.cursor = null; state.previous = [];
  state.query = query;
  if ($('#accountDialog').open) $('#accountDialog').close();
  workspaceLayout?.setView('records', { focus: false });
  cardWorkspace?.closeMenu(); cardWorkspace?.update();
  if (await loadRecords(null)) { $('#recordScroller').scrollTop = 0; $('#clearTagFilter')?.focus({ preventScroll: true }); }
}
async function clearTagFilter() {
  if (!state.tag) return;
  clearTimeout(searchTimer);
  const prior = state.tagReturn;
  state.tag = ''; state.tagReturn = null; state.query = prior?.query || ''; state.cursor = null; state.previous = [];
  state.records = prior?.records || []; state.nextCursor = prior?.nextCursor || null; state.total = prior?.total || 0;
  state.recordScope = recordScope(); state.recordPageError = null; state.recordCursors = new Set();
  state.committedRecordScope = state.recordScope;
  renderRecords();
  $('#queryInput').value = state.query; $('#clearSearch').hidden = !state.query;
  cardWorkspace?.update();
  if (await loadRecords(state.cursor)) {
    const row = [...document.querySelectorAll('[data-record]')].find(node => node.dataset.record === prior?.record);
    const entrance = [...(row?.querySelectorAll('[data-record-tag]') || [])].find(node => node.dataset.recordTag === prior?.tag);
    (entrance || $('#queryInput')).focus({ preventScroll: true });
    $('#recordScroller').scrollTop = prior?.scrollTop || 0;
  }
}

document.body.className = 'connected-app';
// Keep the HTML first paint, session check and recovery visually continuous.
document.body.innerHTML = `<div id="application" class="app-loading">${openingScreen('Opening Tormie…')}</div><div id="liveNotice" class="toast" role="status" hidden></div><dialog id="accountDialog" aria-labelledby="dialogTitle"><div class="dialog-heading"><h2 id="dialogTitle"></h2><button type="button" id="closeDialog" class="quiet-button" aria-label="Close dialog">Close</button></div><div id="dialogBody"></div></dialog>`;
$('#closeDialog').onclick = () => { dialogRevision++; motion.closeDialog($('#accountDialog')); };
$('#accountDialog').addEventListener('close', () => { if ($('#accountDialog').open) return; dialogRevision++; disposeDialogMedia(); });

function notice(message) {
  $('#liveNotice').textContent = wtext(message);
  $('#liveNotice').hidden = false;
  clearTimeout(notice.timer);
  notice.timer = setTimeout(() => { $('#liveNotice').hidden = true; }, 6500);
}
function disposeDialogMedia() {
  for (const player of dialogPlayers.splice(0)) player.dispose();
  dialogURLs.forEach(URL.revokeObjectURL);
  dialogURLs = [];
}
function dialog(title, html) {
  disposeDialogMedia();
  dialogRevision++;
  $('#dialogTitle').textContent = title;
  clearIssue($('#dialogBody'));
  $('#dialogBody').innerHTML = html;
  motion.openDialog($('#accountDialog'));
}
const supportLauncher = `<button type="button" class="web-support-trigger web-support-corner" data-web-support aria-haspopup="dialog" aria-label="Help & support" title="Help & support">${desktopIcon('conversation', 18)}<span>Help &amp; support</span></button>`;
document.addEventListener('click', event => {
  if (!event.target.closest('button[data-web-support]')) return;
  dialog('Help & support', `<div class="web-support-content">
    <p>Find a quick answer, or send us an email.</p>
    <details><summary>I can’t find my notes</summary><p>Check the email in Settings. Use the same sign-in method and email you used when you saved the notes.</p></details>
    <details><summary>A note is waiting to sync</summary><p>Reconnect and check the note’s save status. Keep the original device and its app data until the upload finishes.</p></details>
    <details><summary>How do I restore a deleted note?</summary><p>Open Trash from the sidebar and select Restore. Notes stay there for seven days.</p></details>
    <div class="web-support-links">
      <a href="https://tormie.com/support/" target="_blank" rel="noopener noreferrer">Read the help guide <span aria-hidden="true">↗</span></a>
      <a href="mailto:3293172751nss@gmail.com?subject=Tormie%20support">Email support <span aria-hidden="true">↗</span></a>
    </div>
  </div>`);
});
function setStatus(message = '') {
  state.status=message;cardWorkspace?.update();
  const original = message || (navigator.onLine ? 'Connected' : 'Offline · save on this device');
  const label = wtext(original);
  if ($('#syncState') && $('#syncState').textContent !== label) $('#syncState').textContent = label;
  const regionalIssue = [$('#recordsError'), $('#messagesError')].some(node => node && !node.hidden);
  const attention = !navigator.onLine || (!regionalIssue && /did not|unavailable|failed|not confirmed|needs attention/i.test(original));
  if ($('#connectionAlert')) { $('#connectionAlert').hidden = !attention; $('#connectionAlert').textContent = attention ? label : ''; }
}
function authProviderEnabled(provider) {
  const providers = state.config.auth?.providers || state.config.providers || {};
  return Array.isArray(providers) ? providers.includes(provider) : !!(providers[provider]?.enabled ?? providers[provider] ?? (provider === 'email'));
}
function linkProviderButtons() {
  return ['google', 'apple'].filter(authProviderEnabled).map(provider =>
    `<button type="button" class="provider-button" data-provider="${provider}">Link ${provider === 'google' ? 'Google' : 'Apple'}</button>`
  ).join('');
}
function sharedSignInDetails() {
  if (authProviderEnabled('google') || authProviderEnabled('apple')) return null;
  const shared = state.config.auth?.shared_sign_in;
  if (!shared) return null;
  try {
    const url = new URL(shared.origin);
    if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash || url.origin === location.origin) return null;
    return { origin: url.origin, providers: shared.available === true ? ['google', 'apple'].filter(provider => shared.providers?.[provider] === true) : [] };
  } catch { return null; }
}
function signInProviders(t, providers, shared, emailAvailable) {
  if (!providers.length && !shared) return '';
  const attrs = shared ? 'data-shared-provider aria-describedby="sharedSignInScope"' : '';
  const choices = providers.map(provider => `
    <button type="button" class="provider-button" data-provider="${provider}" ${attrs}>
      ${desktopIcon(provider, 20)}${esc(t('auth.' + provider))}
    </button>`).join('');
  return `<div class="provider-group">
    ${choices || `<a class="provider-button" href="${esc(shared.origin)}/" aria-describedby="sharedSignInScope">Open shared workspace</a>`}
    ${shared ? `<p id="sharedSignInScope" class="auth-shared-scope">Opens your shared workspace.${emailAvailable ? ' Email sign-in stays local.' : ''}</p>` : ''}
  </div>`;
}

function emailSignIn(t, collapsed) {
  return `${collapsed ? `
    <button type="button" id="emailToggle" aria-expanded="false" aria-controls="authForm">
      ${desktopIcon('mail', 19)}${esc(t('auth.continue'))}${desktopIcon('down', 16)}
    </button>` : ''}
    <form id="authForm" aria-busy="false" ${collapsed ? 'hidden' : ''}>
      <div class="auth-field">
        <label for="authEmail">${esc(t('auth.email'))}</label>
        <input id="authEmail" name="email" type="email" autocomplete="username" spellcheck="false" autocapitalize="none" required maxlength="254">
      </div>
      <div class="auth-field">
        <label for="authPassword">${esc(t('auth.password'))}</label>
        <input id="authPassword" name="password" type="password" autocomplete="current-password" required minlength="6" maxlength="256">
        <p id="authPasswordHint" class="auth-hint" hidden>${esc(t('auth.hint'))}</p>
      </div>
      <div id="authFeedback" class="auth-feedback" data-visible="false"><div>
        <p id="authError" class="inline-error" role="alert" hidden></p>
        <p id="authRecovery" class="auth-recovery" hidden></p>
      </div></div>
      <button id="authSubmit" class="solid-button" type="submit">${esc(t('auth.login'))}</button>
      <button id="cancelAuth" class="quiet-button auth-cancel" type="button" aria-label="${esc(t('auth.cancelLogin'))}" hidden>${esc(t('auth.cancel'))}</button>
      <button id="switchAuth" class="quiet-button" type="button">${esc(t('auth.create'))}</button>
    </form>`;
}
const developerContinuation='tormie.web.developer-continuation';
function wantsDeveloperSettings() {return new URLSearchParams(location.search).get('settings')==='developer';}
function restoreDeveloperContinuation() {
  try {
    const started=Number(sessionStorage.getItem(developerContinuation));
    sessionStorage.removeItem(developerContinuation);
    if(!started||Date.now()-started<0||Date.now()-started>15*60*1000||wantsDeveloperSettings())return;
    const url=new URL(location.href);url.searchParams.set('settings','developer');history.replaceState(null,'',url);
  } catch {}
}
function bindProviders(root = document, link = false) {
  root.querySelectorAll('[data-provider]').forEach(button => button.onclick = () => {
    const shared = button.hasAttribute('data-shared-provider') ? sharedSignInDetails() : null;
    if (button.hasAttribute('data-shared-provider') && (!shared || link || !shared.providers.includes(button.dataset.provider))) return;
    const url = new URL('/api/v1/auth/' + button.dataset.provider + '/start', shared?.origin || location.origin);
    if (link) {
      if (!state.user) return;
      url.searchParams.set('link', 'true');
      url.searchParams.set('owner', state.user.id);
    } else if (url.origin===location.origin&&wantsDeveloperSettings()) {
      try {sessionStorage.setItem(developerContinuation,String(Date.now()));}catch{}
    }
    location.assign(url.href);
  });
}
let pendingAuthAttempt = null;
let bootNeedsRetry = false;
function beginAuthAttempt() {
  pendingAuthAttempt?.stop('superseded');
  pendingAuthAttempt?.finish();
  const controller = new AbortController(), epoch = state.epoch;
  let rejectStopped, finished = false;
  const interrupted = new Promise((_, reject) => { rejectStopped = reject; });
  const attempt = {
    reason: '',
    signal: controller.signal,
    owns: () => pendingAuthAttempt === attempt && state.epoch === epoch,
    current: () => attempt.owns() && !controller.signal.aborted,
    request: (path, options = {}) => Promise.race([api.request(path, { ...options, signal: controller.signal }), interrupted]),
    wait: promise => Promise.race([promise, interrupted]),
    stop(reason) {
      if (finished || attempt.reason) return;
      attempt.reason = reason;
      controller.abort();
      rejectStopped(new DOMException('The authentication wait was stopped.', 'AbortError'));
    },
    finish() {
      finished = true; clearTimeout(deadline);
      if (pendingAuthAttempt === attempt) pendingAuthAttempt = null;
    }
  };
  const deadline = setTimeout(() => attempt.stop('timeout'), 20_000);
  pendingAuthAttempt = attempt;
  return attempt;
}
watchOpening(() => {
  // Never reload an active writer on another tab's account change. Its bound
  // requests and draft queue already enforce the account boundary.
  if (document.querySelector('[data-offline-reader]')) location.reload();
});
function bootCopy(){
  const identity=state.user?.id?{origin:location.origin,userId:state.user.id}:null;
  return presentation(identity);
}
function authGate(message = '', unavailable = false) {
  forgetOpening(!state.user || capabilitySession?.opening?.valid() === true);
  const {lang,t}=presentation(null);
  document.documentElement.lang=lang;
  document.title = 'Tormie · '+t('auth.login');
  recordContinuation?.dispose(); recordContinuation = null;
  desktopApplication?.dispose();desktopApplication=null;
  capabilitySession?.configurationController?.abort();
  voiceRecords.reset();
  bootNeedsRetry = false;
  webInlineEditor?.reset();webInlineEditor=null;inlineEditReceipts.clear();composingRecord=null;pendingRecordRender=false;fullCaptureLease=null;retainedCardDrafts.clear();
  state.epoch++;recordTrash.reset();
  accountDeletionEpoch = undefined;
  recordWork?.dispose(); recordWork = null;
  state.saving = false; state.sending = false;
  api.bindUser(null);
  state.outboxFlushing?.controller?.abort();
  clearInterval(refreshTimer); clearTimeout(searchTimer);
  state.runTimers.forEach(clearTimeout); state.runTimers.clear();
  clearSelectedFiles(); discardVoice();
  state.user = null; state.recordWork=[];state.records = []; state.messages = []; state.chatToolRuns = []; state.contexts = []; state.queued = [];
  const previousWorkspace = sharedBrowserWorkspace;
  sharedBrowserWorkspace = null;
  void previousWorkspace?.dispose().catch(() => {});
  state.captureMutation = null; state.messageMutation = null;
  onboardingGuide?.dispose(); onboardingGuide = null;
  connections?.dispose(); connections = null; chatTools?.dispose(); chatTools = null;
  assistantChat?.dispose(); assistantChat = null;
  chatAttachments?.dispose(); chatAttachments = null; state.chatAttachmentCount = 0;
  pendingAuthAttempt?.stop('superseded'); pendingAuthAttempt?.finish();
  quietWorkspace?.dispose(); quietWorkspace = null;
  shareStudio?.dispose(); shareStudio = null;
  composerControls?.dispose(); composerControls = null;
  conversationDrafts.clear();
  cardWorkspace?.dispose(); cardWorkspace = null;
  workspaceLayout?.dispose(); workspaceLayout = null;
  if ($('#accountDialog').open) $('#accountDialog').close();
  $('#dialogBody').replaceChildren();
  document.body.classList.remove('conversation-open');
  if (!state.config.auth && !state.config.providers) {
    bootRecovery(t('workspace.bootConnectingSignIn'));
    boot();
    return;
  }
  const shared = sharedSignInDetails();
  const providers = shared?.providers ?? ['google', 'apple'].filter(authProviderEnabled);
  const emailAvailable = authProviderEnabled('email');
  const retryOnly = unavailable || (!emailAvailable && !providers.length && !shared);
  const methods = retryOnly ? `
    <div class="auth-service-feedback">
      <p class="inline-error" role="alert">${esc(message || 'Sign-in is not available on this service yet.')}</p>
      <button id="retryBoot" class="solid-button" type="button">${esc(t('auth.retry'))}</button>
      <button id="cancelBoot" class="quiet-button auth-cancel" type="button" aria-label="Cancel opening Tormie" hidden>${esc(t('auth.cancel'))}</button>
    </div>` : `
    ${message ? `<p class="inline-error" role="alert">${esc(message)}</p>` : ''}
    ${signInProviders(t, providers, shared, emailAvailable)}
    ${emailAvailable ? emailSignIn(t, providers.length > 0) : ''}`;
  $('#application').className = 'auth-screen';
  $('#application').removeAttribute('role');
  $('#application').removeAttribute('aria-busy');
  $('#application').innerHTML = `
    <div class="auth-scene" aria-hidden="true"></div>
    <main class="auth-card" lang="${lang}" aria-labelledby="authTitle">
      <tormie-companion state="wave" motion="once" loading="lazy"></tormie-companion>
      <h1 id="authTitle">${esc(t('auth.welcome'))}</h1>
      <p class="auth-intro">${esc(t(shared || state.config.auth?.mode === 'local' ? 'auth.intro' : 'auth.description'))}</p>
      ${methods}
    </main>`;
  $('#application').insertAdjacentHTML('beforeend', supportLauncher);
  if (signOutConfirmation) {
    const status = document.createElement('p');
    status.setAttribute('role', 'status');
    status.className = 'auth-service-feedback';
    status.textContent = signOutConfirmation;
    $('.auth-intro').after(status);
    signOutConfirmation = undefined;
  }
  if (retryOnly) {
    $('#retryBoot').onclick = () => boot();
    return;
  }
  bindProviders();
  if (!emailAvailable) return;
  const form = $('#authForm');
  const email = $('#authEmail'), password = $('#authPassword'), submit = $('#authSubmit'), switchAuth = $('#switchAuth'), cancel = $('#cancelAuth'), passwordHint = $('#authPasswordHint');
  const authError = $('#authError'), authRecovery = $('#authRecovery');
  let registering = false, submitting = false, composing = false;
  const emailToggle = $('#emailToggle');
  if (emailToggle) emailToggle.onclick = () => {
    form.hidden = !form.hidden;
    emailToggle.setAttribute('aria-expanded', String(!form.hidden));
    if (!form.hidden) {
      form.scrollIntoView({ block: 'nearest' });
      email.focus({ preventScroll: true });
    }
  };
  const submitLabel = () => registering ? t('auth.register') : t('auth.login');
  const describeFields = () => {
    const visibleIDs = nodes => nodes.filter(node => !node.hidden && node.textContent.trim()).map(node => node.id).join(' ');
    for (const [field, nodes] of [[email, [authError, authRecovery]], [password, [passwordHint, authError, authRecovery]]]) {
      const description = visibleIDs(nodes);
      if (description) field.setAttribute('aria-describedby', description);
      else field.removeAttribute('aria-describedby');
    }
  };
  const feedback = (content = '', recovery = '', confirmation = false) => {
    $('#authFeedback').dataset.visible = String(!!content);
    $('#authFeedback').dataset.kind = confirmation ? 'confirmation' : 'error';
    authError.setAttribute('role', confirmation ? 'status' : 'alert');
    authError.textContent = content; authError.hidden = !content;
    authRecovery.textContent = recovery; authRecovery.hidden = !recovery;
    describeFields();
  };
  describeFields();
  form.addEventListener('compositionstart', () => { composing = true; });
  form.addEventListener('compositionend', () => { composing = false; });
  form.addEventListener('keydown', event => {
    if (event.key === 'Enter' && (composing || event.isComposing || event.keyCode === 229)) event.preventDefault();
  });
  $('#switchAuth').onclick = () => {
    if (submitting) return;
    registering = !registering;
    submit.textContent = submitLabel();
    switchAuth.textContent = registering ? t('auth.return') : t('auth.create');
    password.autocomplete = registering ? 'new-password' : 'current-password';
    password.minLength = 6;
    passwordHint.hidden = !registering;
    feedback();
  };
  form.onsubmit = async event => {
    event.preventDefault();
    if (submitting || composing || event.isComposing) return;
    const attempt = beginAuthAttempt(), creating = registering;
    submitting = true;
    form.setAttribute('aria-busy', 'true');
    if (emailToggle) emailToggle.disabled = true;
    submit.disabled = true; switchAuth.disabled = true;
    email.readOnly = true; password.readOnly = true;
    document.querySelectorAll('.auth-card [data-provider]').forEach(button => { button.disabled = true; });
    submit.textContent = registering ? t('auth.creating') : t('auth.wait');
    cancel.hidden = false;
    cancel.setAttribute('aria-label', creating ? t('auth.cancelCreate') : t('auth.cancelLogin'));
    cancel.onclick = () => attempt.stop('cancelled');
    feedback();
    try {
      const result = await attempt.request('/auth/email/' + (creating ? 'register' : 'login'), { method: 'POST', body: { email: email.value, password: password.value, client: 'web' } });
      if (!attempt.current() || !form.isConnected) return;
      if (result.confirmation_required || result.verificationRequired || result.requiresVerification) {
        feedback(t('auth.verify'), t('auth.verified'), true);
        registering = false; switchAuth.textContent = t('auth.create');
        password.autocomplete = 'current-password'; password.minLength = 6;
        passwordHint.hidden = true;
        describeFields();
        return;
      }
      if (!result.user && !result.account) throw new APIError('Sign-in was not confirmed. Try again.');
      attempt.finish();
      await openSession(result);
    } catch (error) {
      if (!attempt.owns() || !form.isConnected) return;
      if (error.name === 'AbortError' || (creating && error.status === 0)) {
        const message = creating ? t('auth.notCreated') : t('auth.notConfirmed');
        const recovery = creating ? t('auth.retryLogin') : attempt.reason === 'timeout' ? t('auth.timeout') : t('auth.stopped');
        if (creating) {
          registering = false; switchAuth.textContent = t('auth.create');
          password.autocomplete = 'current-password'; password.minLength = 6;
          passwordHint.hidden = true;
        }
        feedback(message, recovery);
      } else {
        const recovery = error.status === 401 ? t('auth.invalid') : navigator.onLine ? t('auth.online') : t('auth.offline');
        feedback(lang==='en' ? error.message || 'Sign-in did not finish.' : t(creating?'auth.notCreated':'auth.notConfirmed'), recovery);
      }
      submit.focus();
    } finally {
      if (attempt.owns() && form.isConnected) {
        submitting = false;
        form.setAttribute('aria-busy', 'false');
        if (emailToggle) emailToggle.disabled = false;
        submit.disabled = false; switchAuth.disabled = false; submit.textContent = submitLabel();
        cancel.hidden = true; cancel.onclick = null;
        email.readOnly = false; password.readOnly = false;
        document.querySelectorAll('.auth-card [data-provider]').forEach(button => { button.disabled = false; });
        if (!$('#authError').hidden) submit.focus({ preventScroll: true });
      }
      attempt.finish();
    }
  };
}
async function signOutBrowser({ accountDeleted = false, notice } = {}) {
  const epoch = state.epoch;
  if (!accountDeleted) {
    await desktopApplication?.prepareClose();
    if (epoch !== state.epoch) return;
    await request('/auth/logout', { method: 'POST', body: {} });
  }
  if (epoch !== state.epoch) return;
  signOutConfirmation = accountDeleted ? notice : undefined;
  authGate();
}
async function boot(discovery) {
  restoreDeveloperContinuation();
  const attempt = beginAuthAttempt(), application = $('#application');
  const copy=bootCopy();
  document.documentElement.lang=copy.lang;
  if (application.querySelector('[data-offline-reader]')) application.className = 'app-loading';
  bootNeedsRetry = false;
  if (application.classList.contains('app-loading')) {
    application.removeAttribute('role');
    application.innerHTML = openingScreen(copy.t('workspace.checkingSignIn'), '<button id="cancelBoot" class="quiet-button auth-cancel" type="button" aria-label="'+esc(copy.t('workspace.cancelOpening'))+'">' + esc(copy.t('auth.cancel')) + '</button>');
  }
  const status = $('#application [data-sign-in-status]');
  const slowTimer = setTimeout(() => {
    if (attempt.current() && status?.isConnected) status.textContent = copy.t('workspace.slowSignIn');
  }, 10000);
  const retry = $('#retryBoot'), cancel = $('#cancelBoot');
  if (retry) { retry.disabled = true; retry.textContent = copy.t('workspace.connecting'); retry.parentElement.setAttribute('aria-busy', 'true'); }
  if (cancel) { cancel.hidden = false; cancel.onclick = () => attempt.stop('cancelled'); }
  try {
    // The session carries the workspace contract. Public sign-in discovery
    // can finish later without changing the returning account's workspace.
    const configController = new AbortController();
    const first = discovery?.signal.aborted ? undefined : discovery;
    const cancelConfig = () => { configController.abort(); first?.cancel(); };
    attempt.signal.addEventListener('abort', cancelConfig, { once: true });
    const configDeadline = setTimeout(cancelConfig, 20_000);
    let loadedConfig;
    const configuration = (first?.config ?? new TormieAPI().request('/config', { signal: configController.signal }))
      .then(value => { loadedConfig = value; return { value }; }, error => ({ error }))
      .finally(() => { clearTimeout(configDeadline); attempt.signal.removeEventListener('abort', cancelConfig); });
    const result = await (first ? attempt.wait(first.session) : attempt.request('/auth/session'));
    if (!(result.user || result.account)) {
      const outcome = await attempt.wait(configuration);
      if (outcome.error) throw outcome.error;
    }
    if (!attempt.current()) return;
    state.config = loadedConfig || {};
    application.removeAttribute('aria-busy');
    attempt.finish();
    if (result.user || result.account) {
      const opening = openSession(result, first?.notes), session = capabilitySession;
      session.configurationPending = true; session.configurationController = configController;
      configuration.then(outcome => {
        acceptWorkspaceConfiguration(session, outcome);
      });
      await opening;
    }
    else { first?.notes?.abort(); authGate(); }
  } catch (error) {
    discovery?.notes?.abort();
    if (!attempt.owns()) return;
    application.removeAttribute('aria-busy');
    attempt.finish();
    const copy=bootCopy();
    if (error.name === 'AbortError') {
      bootRecovery(copy.t(attempt.reason !== 'cancelled' ? 'workspace.bootTimeout' : 'workspace.bootStopped'));
      return;
    }
    if (error.status === 401) authGate();
    else if (!navigator.onLine && discovery?.notes?.until && discovery.notes.valid()) {
      bootRecovery(copy.t('workspace.bootOfflineVerify'));
      void offerOfflineNotes(discovery.notes);
    }
    else bootRecovery(copy.t(navigator.onLine ? 'workspace.bootUnreachable' : 'workspace.bootOfflineQueued'));
  } finally { clearTimeout(slowTimer); attempt.finish(); }
}
const keepLegacyWriting = () => $('#workspace') && (capabilitySession?.touched || $('#captureInput')?.value ||
  $('#chatInput')?.value || state.contexts.length || selectedMedia.length || voiceBlob || legacyVoice);
async function activateDesktopApplication() {
  if (desktopApplication || !state.user || state.config.capabilities?.desktop_application !== true) return;
  const owner = state.epoch;
  if (desktopOpening?.owner === owner) return desktopOpening.promise;
  const current = () => owner === state.epoch && !!state.user;
  const report = error => { if (current()) notice(error.message); };
  const recoverQueuedOriginals = () => navigator.onLine ? flushOutbox() : refreshOutbox();
  const promise = (async () => {
    // Overlap the first verified, account-bound page with desktop code and styles.
    // Only the initial default feed in this epoch may consume it, exactly once.
    const initialPath = firstPath;
    const session = capabilitySession;
    const cache = session.opening = openingCache(state.user.id,session.expiresAt,session.openingProfile);
    const probe = session.probe;
    session.probe = null;
    let local = probe?.local;
    const readLocalNotes = async scope => {
      if (scope.query || scope.tag || scope.from || scope.before || scope.sort !== 'newest') return null;
      const page = await local;
      local = null;
      return current() && cache?.valid() && probe?.valid() ? page : null;
    };
    const bound = state.user.id;
    const controller = new AbortController();
    const {signal} = controller;
    signal.addEventListener('abort',()=>probe?.abort(),{once:true});
    const deadline = setTimeout(() => controller.abort(), 20_000);
    async function loadFirst() {
      const result = await probe?.pending;
      signal.throwIfAborted();
      if (!current()) throw new DOMException('Account changed','AbortError');
      if (result && probe.valid()) return result;
      return request(initialPath, {expectedUserID:bound,signal});
    }
    let firstPage = loadFirst()
      .catch(error => {
        if (signal.aborted) throw Error('Notes did not load in time.');
        throw error;
      }).finally(() => clearTimeout(deadline));
    void firstPage.catch(() => {});
    const savePage = page => {
      if (current() && page.records) void cache?.save(page).catch(() => {});
      return page;
    };
    const desktopRequest = (path, options = {}) => {
      if (firstPage && path === initialPath && !options.method && options.expectedUserID === bound && current()) {
        const result = firstPage;
        firstPage = null;
        if (!signal.aborted) {
          options.signal?.throwIfAborted();
          options.signal?.addEventListener('abort', () => controller.abort(), {once:true});
          return result.then(savePage);
        }
      }
      const next = request(path, options);
      return !options.method && (path === initialPath || path.startsWith(initialPath+'&if_revision=')) ? next.then(savePage) : next;
    };
    const { mountBrowserDesktop } = await import('./browser-desktop-entry.mjs');
    if (!current()) return;
    if (keepLegacyWriting()) {
      void attachWorkspaceCapabilities(owner).catch(report);
      return;
    }
    await sharedBrowserWorkspace?.prepareBoundary();
    if (!current()) return;
    const opened = await mountBrowserDesktop({
      root: $('#application'), readLocalNotes, request: desktopRequest, user: state.user, getConfig: () => state.config,
      getIdentity: () => state.user ? { origin: location.origin, userId: state.user.id, generation: state.epoch } : null,
      beforeMount() {
        if (!current() || keepLegacyWriting()) return false;
        recordContinuation?.dispose();
        recordContinuation = null;
        voiceRecords.reset();
        clearInterval(refreshTimer);
        state.request++;
        state.messageRequest++;
        onboardingGuide?.dispose();
        assistantChat?.dispose();
        chatTools?.dispose();
        cardWorkspace?.dispose();
        workspaceLayout?.dispose?.();
        return true;
      },
      onError: report,
      onRecovery: deviceDataSettings,
      async onResume() {
        await recoverQueuedOriginals();
        if (current() && Date.now() - state.sessionVerifiedAt >= 86_400_000) {
          await request('/auth/session');
          if (current()) state.sessionVerifiedAt = Date.now();
        }
      },
      onSignOut: intent => current() ? signOutBrowser(intent) : undefined,
    });
    if (!opened) {
      if (current()) {
        startPolling();
        void attachWorkspaceCapabilities(owner).catch(report);
      }
      return;
    }
    if (!current()) { opened.dispose(); return; }
    desktopApplication = opened;
    await opened.ready;
    if (current()) { void recoverQueuedOriginals(); scheduleExtras(current); }
  })();
  desktopOpening = { owner, promise };
  try { await promise; }
  finally { if (desktopOpening?.promise === promise) desktopOpening = null; }
}
function acceptWorkspaceConfiguration(session, outcome) {
  if (!currentCapabilities(session)) return;
  session.configurationPending = false; session.configurationController = null;
  session.configurationFailed = !!outcome.error;
  if (!outcome.value) return;
  const previousCapabilities = state.config.capabilities || {};
  state.config = outcome.value;
  if (desktopApplication) {
    const nextCapabilities = state.config.capabilities || {};
    if (Object.keys({...previousCapabilities, ...nextCapabilities}).some(key => previousCapabilities[key] !== nextCapabilities[key]))
      desktopApplication.hostChanged();
    return;
  }
  // Compatibility for services that only advertise the shared shell through
  // public discovery. Preserve work already begun in their older entry.
  const retainWriting=keepLegacyWriting();
  if(state.config.capabilities?.desktop_application===true&&!retainWriting){void activateDesktopApplication().catch(error=>notice(error.message));return;}
  const label = $('#aiAvailability');
  if (label) label.hidden = !!state.config.capabilities?.ai;
  composerControls?.update();
  // Discovery attaches to this already verified account without reopening it.
  void Promise.resolve(session.ready).then(() => attachWorkspaceCapabilities(session.epoch)).catch(error => { if (currentCapabilities(session)) notice(error.message); });
}
function retryWorkspaceConfiguration() {
  const session = capabilitySession;
  if (!currentCapabilities(session) || !session.configurationFailed || session.configurationPending || !navigator.onLine) return;
  const controller = new AbortController();
  session.configurationPending = true; session.configurationController = controller;
  const deadline = setTimeout(() => controller.abort(), 20_000);
  void new TormieAPI().request('/config', { signal: controller.signal })
    .then(value => acceptWorkspaceConfiguration(session, { value }), error => acceptWorkspaceConfiguration(session, { error }))
    .finally(() => clearTimeout(deadline));
}
// An offline document cannot establish a live account. Keep reading explicit,
// text-only and separate from the signed-in workspace, drafts and delivery.
async function offerOfflineNotes(probe) {
  const retry = $('#retryBoot'), page = await probe.local;
  if (!page?.records.length || !probe.valid() || !retry?.isConnected || navigator.onLine) return;
  const copy=bootCopy();
  const read = document.createElement('button');
  read.className = 'quiet-button';
  read.textContent = copy.t('workspace.readCachedNotes');
  retry.after(read);
  read.onclick = () => {
    if (!probe.valid() || navigator.onLine || !read.isConnected) return;
    const app = $('#application');
    app.className = 'desktop-surface';
    const lock = () => {
      if (!app.querySelector('[data-offline-reader]')) return;
      if (!probe.valid()) location.reload();
      else setTimeout(lock,Math.max(1000,probe.until-Date.now()));
    };
    setTimeout(lock,Math.max(1000,probe.until-Date.now()));
    const cards = page.records.map(note => desktopCard({
      id:note.id, timestamp:note.captured_at || note.created_at,
      writing:esc(note.text || note.content || copy.t('workspace.offlineAttachmentUnavailable')).replaceAll('\n','<br>')
    })).join('');
    app.innerHTML = '<main data-offline-reader style="overflow:auto;max-height:100dvh;max-width:760px;margin:auto;padding:24px"><p>'+esc(copy.t('workspace.offlineReaderTitle'))+'</p><button class="quiet-button" id="closeOffline">'+esc(copy.t('workspace.offlineReaderClose'))+'</button>'+cards+'</main>';
    $('#closeOffline').onclick = () => location.reload();
  };
}
function bootRecovery(message) {
  bootNeedsRetry = true;
  const application = $('#application');
  const copy=bootCopy();
  document.documentElement.lang=copy.lang;
  document.title='Tormie · '+copy.t('auth.login');
  application.className = 'app-loading';
  application.removeAttribute('aria-busy');
  application.innerHTML = openingScreen(message, '<button id="retryBoot" class="solid-button" type="button">'+esc(copy.t('auth.retry'))+'</button><button id="cancelBoot" class="quiet-button auth-cancel" type="button" aria-label="'+esc(copy.t('workspace.cancelOpening'))+'" hidden>'+esc(copy.t('auth.cancel'))+'</button>', { failed: true });
  $('#retryBoot').onclick = () => boot();
}
async function openSession(result, probe) {
  recordContinuation?.dispose(); recordContinuation = null;
  desktopApplication?.dispose();desktopApplication=null;
  capabilitySession?.configurationController?.abort();
  voiceRecords.reset();
  webInlineEditor?.reset();webInlineEditor=null;inlineEditReceipts.clear();composingRecord=null;pendingRecordRender=false;fullCaptureLease=null;retainedCardDrafts.clear();
  const previousShared=sharedBrowserWorkspace;sharedBrowserWorkspace=null;void previousShared?.dispose();
  state.outboxFlushing?.controller?.abort();
  clearInterval(refreshTimer);
  state.epoch++;recordTrash.reset();
  recordWork?.dispose(); recordWork = null;
  state.saving = false; state.sending = false;
  const epoch = state.epoch;
  capabilitySession = { epoch, pending: null, onboardingRead: null, ready: null, touched: false, acknowledgedRecordID: null, configurationFailed: false, configurationPending: false, configurationController: null };
  onboardingGuide?.dispose(); onboardingGuide = null;
  connections?.dispose(); connections = null; chatTools?.dispose(); chatTools = null;
  conversationDrafts.clear(); state.conversationID = null; state.primaryConversationID = null; state.conversationAgentID = 'tormie'; state.conversationName = 'Tormie'; state.messageAnchor = null;
  assistantChat?.dispose(); assistantChat = null;
  chatAttachments?.dispose(); chatAttachments = null; state.chatAttachmentCount = 0;
  state.user = result.user || result.account;
  state.sessionVerifiedAt = Date.now();
  if (!state.user) { await boot(); return; }
  const verified = result.workspace;
  if (verified?.capabilities?.desktop_application === true)
    state.config = {...state.config, capabilities: verified.capabilities, voice: verified.voice};
  document.title = presentation({origin:location.origin,userId:state.user.id,generation:epoch}).t('workspace.documentTitle');
  api.bindUser(state.user.id);
  if (probe?.user === state.user.id && probe.valid()) capabilitySession.probe = probe;
  else probe?.abort();
  capabilitySession.expiresAt = result.session?.expires_at;
  // Capture only the browser's public profile and workspace contract.
  if (result.session?.realm === location.origin && verified?.capabilities?.desktop_application) {
    const {id,email,email_verified,providers} = state.user;
    capabilitySession.openingProfile = JSON.stringify({
      user:{id,email,email_verified,providers},session:{expires_at:result.session.expires_at,realm:location.origin},workspace:verified
    });
  }
  clearSelectedFiles(); discardVoice();
  state.recordWork=[];state.records = []; state.messages = []; state.contexts = []; state.previous = []; state.cursor = null; state.query = ''; state.tag = ''; state.tagReturn = null; state.renderedTag = null; state.messageCursor = null; state.messageNextCursor = null; state.failedMessage = null; state.captureMutation = null; state.messageMutation = null; state.queued = [];
  state.onboarding = null; state.chatToolRuns = [];
  if (epoch !== state.epoch) return;
  if(state.config.capabilities?.desktop_application===true){const session=capabilitySession;session.ready=activateDesktopApplication();await session.ready;return;}
  shell();
  const session = capabilitySession;
  const assistant = mountLegacyAssistant(epoch).catch(error => {
    if (currentCapabilities(session) && $('#workspace')) notice(error.message);
  });
  // Inspect restored history, drafts and queued originals before guidance can
  // choose its initial entry. Optional guidance never gates capture or sync.
  session.ready = Promise.all([loadRecords(), loadMessages(), refreshOutbox(), enhanceWorkspace(), assistant]);
  await session.ready;
  if (epoch !== state.epoch || !state.user || !$('#workspace')) return;
  startPolling();
  void flushOutbox();
  void attachWorkspaceCapabilities(epoch).catch(error => { if (currentCapabilities(session)) notice(error.message); });
  if(wantsDeveloperSettings()){await openCommonWorkspace('settings',{section:'developer'});return;}
  const entry=new URL(location.href),id=entry.searchParams.get('record'),cited=Number(entry.searchParams.get('version'));
  if(id&&/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id)&&Number.isSafeInteger(cited)&&cited>0){
    entry.searchParams.delete('record');entry.searchParams.delete('version');history.replaceState(null,'',entry);
    await openOriginal(id,cited);
  }
}
async function mountLegacyAssistant(epoch) {
  const root = $('#messageList'), scroller = $('#messageScroller');
  const isCurrent = () => epoch === state.epoch && !!state.user && root.isConnected;
  void loadWorkspaceStyles(['capture-media.css']);
  chatAttachments = mountChatAttachments({ root: $('#chatAttachmentPreview'), picker: $('#chatAttachmentInput'), button: $('#chatAttach'),
    onChange: count => { state.chatAttachmentCount = count; composerControls?.update(); },
    onError: notice, sourceCount: () => state.contexts.length });
  const { mountAssistantChat } = await import('./assistant-ui.generated.mjs');
  if (!isCurrent()) return;
  assistantChat = mountAssistantChat({ root, scroller,
    contactRequest: (path,options) => {
      if(!isCurrent())throw new Error('The account changed. Reopen this conversation.');
      return request(path,options);
    },
    getCitationOwner: () => isCurrent() ? JSON.stringify([location.origin, state.user.id, state.epoch]) : null,
    loadCitationSource: (source, options) => {
      if (!isCurrent()) throw new Error('The account changed. Reopen this conversation.');
      return readCitationSource(request, source, { ...options, expectedUserID: state.user.id });
    },
    onCitationSource: source => {
      if (isCurrent()) void (sharedWorkspaceAvailable(state.config) ? openCommonWorkspace('records', { source }) : openOriginal(source.record_id, source.version)).catch(error => { if (isCurrent()) notice(error.message); });
    },
    sourceHTML: conversationSource, onSource: openOriginal,
    onShare: id => shareDocument(conversationDocument(state.messages, new Set([id]))),
    onSelect: selectSharingMessages,
    onDraft: content => {
      if (!isCurrent()) return;
      const input = $('#chatInput');
      if (input.disabled) return;
      input.value += (input.value ? '\n' : '') + content;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.focus();
    },
    onReply: content => {
      if (!isCurrent()) return;
      const input = $('#chatInput');
      const quote = content.split('\n').map(line => '> ' + line).join('\n');
      if (input.value.length + quote.length + 4 > 30000) { notice('This reply is too long to quote. Select a shorter passage.'); return; }
      input.value = quote + '\n\n' + input.value;
      input.dispatchEvent(new Event('input', { bubbles: true })); input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    },
    onSend: sendMessage, onBrowse: () => document.dispatchEvent(new CustomEvent('tormie:browse-records')),
    onOption: async text => {
      if (!isCurrent() || state.sending || $('#chatInput')?.matches(':disabled')) return false;
      if (state.contexts.length || chatAttachments?.items?.length) { notice('Clear the current references or attachments before choosing a reply.'); return false; }
      return sendMessage(text);
    },
    onDecision: (id, approved) => chatTools?.decide(id, approved)
  });
  renderMessages();
  assistantChat.replaceRuns(state.chatToolRuns || []);
}
function attachSharedEntrances() {
  // Only the legacy form owns these capture-phase bindings. The common desktop
  // shell keeps the same navigation markers and handles its own clicks.
  if (!sharedWorkspaceAvailable(state.config) || !$('#captureForm')?.matches('form')) return;
  if(state.config.capabilities?.conversation_context_management && $('#application').dataset.sharedNavigation!=='true'){
    $('#application').dataset.sharedNavigation='true';
    const session=capabilitySession;
    if(session && !session.touched && !$('#chatInput')?.value){
      workspaceLayout?.setView('records',{focus:false});
      if(new URLSearchParams(location.search).get('view')==='chat')queueMicrotask(()=>{
        if(currentCapabilities(session) && !session.touched)void openCommonWorkspace('conversation',{daily:true});
      });
    }
    cardWorkspace?.update();
  }
  const entrances=[['#conversationButton','conversation'], ['#accountButton','settings']];
  if(state.config.capabilities?.shared_agent_conversation===true)for(const selector of ['[data-card-nav="conversation"]','[data-workspace-view="chat"]','[data-workspace-view="split"]'])entrances.push([selector,'conversation']);
  for (const [selector, page] of entrances) {
    const entrance = $(selector);
    if (!entrance || entrance.dataset.sharedEntrance === 'true') continue;
    entrance.dataset.sharedEntrance = 'true';
    entrance.addEventListener('click', event => {
      event.preventDefault(); event.stopImmediatePropagation();
      // This capture listener owns the route before the sidebar's bubbling
      // navigation handler. Retire its drawer/scrim at that same boundary.
      if(entrance.closest('.sidebar'))cardWorkspace?.sidebar.dismiss();
      void openCommonWorkspace(page);
    }, true);
  }
  const searchButton=$('#searchRecordsButton');
  if(searchButton && !searchButton.dataset.sharedSearch){
    searchButton.dataset.sharedSearch='true';
    searchButton.addEventListener('click',event=>{
      if(!document.querySelector('.desktop-workspace-dialog[open]'))return;
      event.preventDefault();event.stopImmediatePropagation();
      void commonWorkspace().close().then(()=>{cardWorkspace?.sidebar.dismiss();workspaceLayout?.setView('records',{focus:false});$('#application').dataset.notesSearchOpen='true';$('#queryInput')?.focus();}).catch(error=>notice(error.message));
    },true);
  }
  if ($('#full-note-capture')) return;
  const tools = document.createElement('div'); tools.className = 'shared-workspace-entrances';
  for (const [kind,label] of [['capture','Write a note']]) {
    const button = document.createElement('button'); button.type = 'button'; button.className = 'quiet-button'; button.id='full-note-capture';button.setAttribute('aria-label',label);button.title=label;button.innerHTML=desktopIcon('plus',18);
    button.addEventListener('click', () => void openCommonWorkspace(kind, kind === 'capture' ? { text: $('#captureInput')?.value || '' } : {})); tools.append(button);
  }
  const captureTools=$('#captureForm .capture-tools');if(captureTools)captureTools.append(...tools.childNodes);else $('#captureForm').prepend(tools);
  void commonWorkspace().flush().catch(error => notice(error.message));
}
function currentCapabilities(session) { return session === capabilitySession && session?.epoch === state.epoch && !!state.user; }
async function readOnboardingProgress(session) {
  if (!currentCapabilities(session) || state.onboarding) return state.onboarding;
  if (!session.onboardingRead) session.onboardingRead = request('/onboarding', { signal: AbortSignal.timeout(20_000) }).then(response => {
    if (currentCapabilities(session)) state.onboarding = response.onboarding;
    return response.onboarding;
  }).catch(error => { session.onboardingRead = null; throw error; });
  return session.onboardingRead;
}
function mountLegacyGuide(session) {
  if (onboardingGuide || !state.onboarding || !currentCapabilities(session)) return;
  const isCurrent = () => currentCapabilities(session);
  onboardingGuide = mountOnboarding({ root: $('#application'), progress: state.onboarding, request, isCurrent,
    focusOnMount: false,
    onProgress: progress => { state.onboarding = progress; if ($('.companion-empty')) $('.companion-empty').hidden = !!state.contexts.length || progress.status === 'active'; },
    onView: view => { workspaceLayout?.setView(view, { focus: false }); quietWorkspace?.update(); cardWorkspace?.update(); },
    onSaved: () => loadRecords(),
    onMedia: kind => { workspaceLayout?.setView('records'); quietWorkspace?.update(); cardWorkspace?.update(); $('#askAfterSave').checked = false; if (kind === 'voice') recordVoice(); else $('#attachmentInput').click(); },
    onConnections: connections ? () => connections.open() : null
  });
  if (session.acknowledgedRecordID) void onboardingGuide.recordSaved(session.acknowledgedRecordID);
  mountAccountGuideButton(session);
}
// Account settings may already be visible when the optional guide arrives.
// Only enhance the current account dialog. Keep typed settings and focus.
function mountAccountGuideButton(session) {
  const guide = onboardingGuide;
  const dialog = $('#accountDialog');
  const outbox = dialog?.querySelector('#accountOutbox');
  if (!session || !currentCapabilities(session) || !guide || !dialog?.open ||
      !dialog.querySelector('#accountDetails') || !outbox || dialog.querySelector('#restartGuide')) return;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'quiet-button';
  button.id = 'restartGuide';
  button.textContent = 'Open getting started guide';
  outbox.before(button);
  button.onclick = async () => {
    if (button.disabled || !currentCapabilities(session) || guide !== onboardingGuide) return;
    button.disabled = true;
    try {
      const opened = await guide.restart();
      if (!button.isConnected || !dialog.open || !currentCapabilities(session) || guide !== onboardingGuide) return;
      if (opened) dialog.close();
      else if ($('#accountError')) {
        $('#accountError').hidden = false;
        $('#accountError').textContent = wtext('The guide did not reopen. Try again to use the latest account progress.');
      }
    } finally { button.disabled = false; }
  };
}
// Discovery can finish after account settings opened. Add the entrance to
// that dialog in place, without replacing typed settings or stealing focus.
function mountAccountConnections(session) {
  const panel = $('#accountDialog');
  const outbox = panel?.querySelector('#accountOutbox');
  const manager = connections;
  if (!session || !currentCapabilities(session) || !manager || !panel?.open ||
      !panel.querySelector('#accountDetails') || !outbox || panel.querySelector('#accountConnections')) return;
  const button = document.createElement('button');
  button.type = 'button';
  button.id = 'accountConnections';
  button.className = 'quiet-button';
  button.textContent = 'Tormie’s connections';
  button.onclick = () => {
    if (currentCapabilities(session) && manager === connections && panel.open && panel.contains(button)) manager.open();
  };
  outbox.before(button);
}
async function attachWorkspaceCapabilities(epoch) {
  const session = capabilitySession;
  if (!currentCapabilities(session) || session.epoch !== epoch || !$('#workspace')) return;
  const isCurrent = () => currentCapabilities(session);
  attachSharedEntrances();
  updateVoiceChoice();
  voiceRecords.sync($('#recordList'),state.records);
  if (state.config.capabilities?.chat_tools && !chatTools) {
    chatTools = createChatTools({ root: $('#chatToolEvents'), request, isCurrent, onRun: run => watchRun(run), onChange:(runs,toolState,authoritative)=>assistantChat?.tools(runs,toolState,authoritative) });
    chatTools.replace(state.chatToolRuns || []);
    if ($('.companion-empty')) $('.companion-empty').hidden = !!state.contexts.length || state.onboarding?.status === 'active' || !!$('#chatToolEvents').children.length;
  }
  if (state.config.capabilities?.mcp_connections && !connections) connections = state.config.capabilities?.unified_capabilities?createCapabilitySettings({request,getIdentity:()=>isCurrent()?{userId:state.user?.id,epoch:state.epoch}:null}):createConnections({ request, dialog, sharedAdvertised: () => state.config.capabilities?.shared_connections === true, getDialogRevision: () => dialogRevision, isCurrent });
  mountAccountConnections(session);
  if (!state.config.capabilities?.onboarding) return;
  if (session.pending) return session.pending;
  session.pending = (async () => {
    try {
      await session.ready;
      if (!isCurrent() || !$('#workspace')) return;
      await readOnboardingProgress(session);
      if (!isCurrent() || !$('#workspace')) return;
      $('#lateOnboardingRecovery')?.remove();
      if ($('.companion-empty')) $('.companion-empty').hidden = !!state.contexts.length || state.onboarding?.status === 'active' || !!$('#chatToolEvents').children.length;
      if(!sharedWorkspaceAvailable(state.config))mountLegacyGuide(session);
    } catch (error) {
      if (!isCurrent() || !$('#workspace') || $('#lateOnboardingRecovery')) return;
      const recovery = document.createElement('section'); recovery.id = 'lateOnboardingRecovery';
      const message = document.createElement('p'); message.role = 'alert'; message.textContent = wtext('Your getting started guide could not be loaded. Your workspace is ready and your drafts are kept.');
      const retry = document.createElement('button'); retry.type = 'button'; retry.className = 'quiet-button'; retry.textContent = wtext('Try getting started again');
      // The guide is optional even for an empty verified account. Keep capture,
      // history, pending refreshes and local originals in their mounted shell.
      $('#application .workspace-alerts').append(recovery);
      retry.onclick = async () => {
        if (!isCurrent()) return;
        recovery.remove();
        await attachWorkspaceCapabilities(epoch);
        if (isCurrent() && $('#workspace')) { await refreshOutbox(); await flushOutbox(); startPolling(); }
      };
      recovery.append(message, retry);
    }
  })().finally(() => { session.pending = null; });
  return session.pending;
}
function enhanceWorkspace() {
  attachSharedEntrances();
  updateVoiceChoice();
  voiceRecords.sync($('#recordList'),state.records);
  composerControls?.dispose();
  cardWorkspace = mountCardWorkspace({
    root: $('#application'), getState: () => state,
    onRecords:()=>{if(document.querySelector('.desktop-workspace-dialog[open]')){void commonWorkspace().close();return;}workspaceLayout?.setView('records',{focus:false});clearTimeout(searchTimer);state.tag='';state.tagReturn=null;state.query='';state.cursor=null;state.previous=[];$('#queryInput').value='';$('#clearSearch').hidden=true;void loadRecords(null);cardWorkspace?.update();},
    onConversation:()=>{if(sharedWorkspaceAvailable(state.config))return openCommonWorkspace('conversation');if(!switchConversation())return;void loadMessages(null,{around:null});workspaceLayout?.openConversation(true);quietWorkspace?.update();cardWorkspace?.update();},
    request, onSelectTag:selectTagPath,onAgent:()=>openCommonWorkspace('agent'),onError:error=>notice(error.message),
    onAccount: account,
    onOriginal: (id,snapshot) => openOriginal(id,snapshot?version(snapshot):undefined),
    onDiscuss: (id,snapshot) => {const record=snapshot||state.records.find(item=>recordID(item)===id);if(record)return openCommonWorkspace('conversation',{card:{record_id:id,version:version(record),coordinate:bodyIsDerivedTranscript(record)?'derived_transcript':'original_text',quote:text(record)}});},
    onReference: (id,snapshot) => {
      const record=snapshot||state.records.find(item=>recordID(item)===id);
      if(!record)return;
      if(state.config.capabilities?.focused_card_discussions===true && state.config.capabilities?.conversation_context_management===true && sharedWorkspaceAvailable(state.config))
        return commonWorkspace().reference({record_id:id,version:version(record),coordinate:bodyIsDerivedTranscript(record)?'derived_transcript':'original_text',quote:text(record)});
      referenceRecord(record);
    },
    onEdit:editCard,onTrash:()=>recordTrash.open(),
    onCardAction:async(action,record,context)=>{if(!context.isCurrent())return;const source={record_id:recordID(record),version:version(record),quote:text(record)};if(action==='delete'){if(inlineEditor().isEditing(recordID(record)))throw new Error('Save or discard this note’s edit before deleting it.');return recordTrash.remove(record);}if(action==='annotate')return openCommonWorkspace('annotation',{source});if(action==='reminder')return openCommonWorkspace('records',{source,reminder:true});throw new Error('This action is unavailable in this workspace.');},
    onShare: shareSavedNote,
    onClearTag: clearTagFilter,
  });
  const epoch = state.epoch;
  recordWork = mountRecordWork({ root: $('#application'), getState: () => state, request,
    getActivityRecords: readingRecords,
    isCurrent: () => !!state.user && state.epoch === epoch,
    onSource: openOriginal, onNotice: notice,
    onRun: (run, origin) => watchRun(run, 0, origin),
    onConversation: openWorkConversation,
    onPrepareReview: prepareReview,
  });
  $('#voiceButton').after(Object.assign(document.createElement('label'), {
    id:'liveVoiceChoice', hidden:true, innerHTML:'<input id="liveVoiceEnabled" type="checkbox" checked> Live text · Doubao',
    title:wtext('When allowed in Privacy, microphone audio is sent to Doubao for a live preview.'),
  }));
  updateVoiceChoice();
  composerControls = mountComposerControls({ state, getVoiceBlob: () => voiceBlob, getRecorder: () => legacyVoice, getSelectedMedia: () => selectedMedia });
  $('#captureStatus').textContent = '';
  const captureOwner=state.epoch,captureInput=$('#captureInput'),captureHost=commonWorkspace();let captureRevision=0;
  captureInput.addEventListener('input',()=>{if(captureOwner!==state.epoch||!captureInput.isConnected||sharedBrowserWorkspace!==captureHost)return;captureRevision++;clearPreviousCaptureStatus();void captureHost.keepWritingDraft(captureInput.value);});
  const restoredRevision = captureRevision;
  const restoredCapture = !captureInput.value ? captureHost.restoreWritingDraft().then(saved=>{if(saved&&captureOwner===state.epoch&&restoredRevision===captureRevision&&!captureInput.value&&captureInput.isConnected){captureInput.value=saved.text||'';composerControls?.update();cardWorkspace?.update();}}).catch(error=>notice(error.message)) : Promise.resolve();
  const restoredEdits = captureHost.recoverCardDrafts().then(records=>{if(captureOwner!==state.epoch||sharedBrowserWorkspace!==captureHost)return;for(const record of records)retainedCardDrafts.set(record.id,record);renderRecords();}).catch(error=>notice(error.message));
  const clear = document.createElement('button');
  clear.id = 'clearSearch'; clear.type = 'button'; clear.className = 'quiet-button'; clear.textContent = wtext('Clear search'); clear.hidden = !$('#queryInput').value;
  $('#recordSearch').append(clear);
  clear.onclick = clearSearch;
  $('#queryInput').addEventListener('input', () => { clear.hidden = !$('#queryInput').value; });
  $('#recordList').addEventListener('click', event => { if (event.target.closest('[data-clear-search]')) clearSearch(); });
  $('#recordList').addEventListener('compositionstart',event=>{if(event.target.closest('[data-inline-editor]'))composingRecord={input:event.target,epoch:state.epoch};});
  $('#recordList').addEventListener('compositionend',event=>{if(composingRecord?.input!==event.target)return;const epoch=composingRecord.epoch;composingRecord=null;if(pendingRecordRender){pendingRecordRender=false;queueMicrotask(()=>{if(epoch===state.epoch)renderRecords();});}});
  $('#recordList').addEventListener('click',event=>{const control=event.target.closest('[data-resume-inline]');if(!control)return;const id=control.dataset.resumeInline,record=retainedCardDrafts.get(id)||webInlineEditor?.recoveries().find(record=>record.id===id);if(webInlineEditor?.isEditing(id))return;if(record)void inlineEditor().start(record);});
  $('#recordList').addEventListener('click',event=>{
    const button=event.target.closest('[data-desktop-share]');
    if(button)shareSavedNote(button.dataset.desktopShare);
  });
  $('#recordList').addEventListener('click', selectTag);
  $('#recordList').addEventListener('dblclick',selectTag);
  $('#recordList').addEventListener('dblclick',event=>{if(event.defaultPrevented||event.target.closest('a,button,input,textarea,select,code,pre,[data-inline-editor],.voice-player'))return;const body=event.target.closest('.record-body');if(body)editCard(body.closest('[data-record]').dataset.record);});
  mountRecordContinuation();
  quietWorkspace = mountQuietWorkspace({ root: $('#application'), clearSearch });
  return Promise.all([restoredCapture, restoredEdits]);
}
function clearSearch() {
  clearTimeout(searchTimer);
  $('#queryInput').value = ''; $('#clearSearch').hidden = true;
  searchRecords(); $('#queryInput').focus();
}
function shell() {
  shareStudio?.dispose(); shareStudio = null;
  quietWorkspace?.dispose(); quietWorkspace = null;
  composerControls?.dispose(); composerControls = null;
  recordWork?.dispose(); recordWork = null;
  cardWorkspace?.dispose(); cardWorkspace = null;
  workspaceLayout?.dispose();
  $('#application').className = 'connected-workspace';delete $('#application').dataset.sharedNavigation;delete $('#application').dataset.notesSearchOpen;
  $('#application').removeAttribute('role');
  $('#application').innerHTML = `<header class="toolbar">
    <button id="accountButton" class="profile-button" aria-label="Open account"><img class="tormie-app-icon" src="/design/assets/tormie/app-icon.png" alt="" width="30" height="30"><span class="tormie-wordmark">Tormie</span><span class="caret">⌄</span></button>
    <div class="workspace-controls quiet-toolbar-actions">
      <button type="button" id="searchRecordsButton" class="quiet-button" aria-label="Search records" aria-controls="recordSearch" aria-expanded="false"><svg class="compact-nav-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/></svg><span class="search-label">Search</span></button>
      <button type="button" id="conversationButton" class="quiet-button" aria-label="Conversation" data-primary-chat aria-controls="conversationPane" aria-pressed="false" aria-expanded="false"><svg class="compact-nav-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9l-6 4V6a2 2 0 0 1 2-2Z"/></svg><span class="conversation-label">Conversation</span></button>
      <details id="workspaceOptions"><summary aria-label="Workspace view" title="Workspace view"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M14 5v14"/></svg></summary><div class="workspace-options-panel">
        <div class="workspace-view-controls" role="group" aria-label="Workspace view"><button type="button" class="quiet-button" data-workspace-view="chat" aria-controls="conversationPane" aria-pressed="false">Conversation</button><button type="button" class="quiet-button" data-workspace-view="records" aria-controls="recordsPane" aria-pressed="true">Records</button><button type="button" class="quiet-button" data-workspace-view="split" aria-controls="recordsPane conversationPane" aria-pressed="false">Side by side</button></div>
        <label class="pane-width-control" hidden>Width <select id="recordsWidth" aria-label="Records width"><option value="50">Balanced</option><option value="61" selected>More records</option><option value="70">Wide records</option><option value="custom" disabled>Custom</option></select></label>
        <div class="workspace-diagnostics"><span id="recordCount"></span><span id="syncState" class="connection-state" role="status">Connecting…</span><button id="refreshButton" class="quiet-button" type="button">Refresh</button></div>
      </div></details>
    </div>
  </header><div class="workspace-alerts"><p id="connectionAlert" role="status" hidden></p><div id="outboxSummary" class="outbox-summary" hidden><button id="outboxButton" class="quiet-button"></button></div></div>
  <main id="workspace" data-view="records">
    <section id="recordsPane" class="records-pane" aria-label="Records"><h1 class="visually-hidden">Records</h1>
      <form id="recordSearch" class="connected-search" role="search" hidden><label for="queryInput" class="visually-hidden">Search all your records</label><input id="queryInput" type="search" placeholder="Search your records" autocomplete="off" maxlength="200"></form>
      <div id="recordScroller" class="record-scroller" tabindex="-1"><div id="recordsError" class="inline-error" role="alert" hidden></div><div id="recordList" data-note-card-list></div><div id="pageControls" class="page-controls record-continuation"></div></div>
      <section class="capture" aria-label="Capture a record"><form id="captureForm"><label class="visually-hidden" for="captureInput">Record text</label><textarea id="captureInput" placeholder="Leave a thought…" rows="1" maxlength="100000"></textarea><div id="voicePreview" hidden></div><div id="attachmentPreview" class="attachment-preview" hidden></div><input id="attachmentInput" type="file" multiple hidden><div class="capture-controls"><tormie-companion id="liveCaptureCompanion" state="idle"></tormie-companion><button id="voiceButton" class="quiet-button" type="button">Record voice</button><button id="addFiles" class="quiet-button" type="button">Add files</button><label class="ask-option"><input id="askAfterSave" type="checkbox" checked> Brief response to text</label><button id="saveCapture" class="solid-button" type="submit">Save</button></div><div id="captureStatus" class="capture-note" role="status"></div></form></section>
    </section>
    <div id="splitter" class="connected-divider" role="separator" tabindex="0" aria-label="Resize records and conversation" aria-orientation="vertical" aria-controls="recordsPane conversationPane" aria-valuemin="40" aria-valuemax="76" aria-valuenow="61" hidden></div>
    <aside id="conversationPane" class="companion-pane" aria-label="Conversation" hidden><div class="companion-heading"><div class="companion-identity"><div><h2 id="conversationTitle">With Tormie</h2><span id="aiAvailability" class="secondary" ${state.config.capabilities?.ai && !state.config.synthetic_preview ? 'hidden' : ''}>${state.config.synthetic_preview ? 'Synthetic preview · no external actions' : 'AI replies unavailable · messages still save'}</span></div></div><button id="closeConversation" class="quiet-button" aria-label="Close conversation"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button></div>
      <div id="messageScroller" class="message-scroller"><div id="messagePageControls" class="page-controls"></div><div id="messagesError" class="inline-error" role="alert" hidden></div><div id="messageList"></div><div id="chatToolEvents" aria-label="Connected service activity"></div></div>
      <form id="messageForm" class="chat-input-wrap"><div id="contextTray" class="context-tray" hidden></div><div class="chat-input"><ul id="chatAttachmentPreview" class="chat-attachment-list" aria-label="Unsent original files" hidden></ul><input id="chatAttachmentInput" type="file" multiple hidden><label class="visually-hidden" for="chatInput">Conversation input</label><textarea id="chatInput" placeholder="Talk with Tormie…" rows="1" maxlength="30000"></textarea><div class="chat-input-bottom"><button id="chatAttach" class="aui-attach-button" type="button" aria-label="Add chat attachments" title="Attach photos or files">+</button><div class="companion-input-cue"><tormie-companion id="liveConversationCompanion" state="idle"></tormie-companion><div id="chatStatus" role="status"></div></div><button id="sendButton" class="solid-button" type="submit" aria-label="Send">Send</button></div></div></form>
    </aside>
  </main>`;
  if (!state.config.synthetic_preview) $('#application').insertAdjacentHTML('beforeend', supportLauncher);
  $('#accountButton').onclick = account;
  $('#outboxButton').onclick = showOutbox;
  $('#refreshButton').onclick = refresh;
  $('#captureForm').onsubmit = event => { event.preventDefault(); saveCapture(); };
  $('#messageForm').onsubmit = event => { event.preventDefault(); sendMessage(); };
  $('#voiceButton').onclick = recordVoice;
  $('#addFiles').onclick = () => $('#attachmentInput').click();
  $('#attachmentInput').onchange = () => { selectFiles([...$('#attachmentInput').files]); $('#attachmentInput').value = ''; };
  $('#recordSearch').onsubmit = event => { event.preventDefault(); searchRecords(); };
  $('#queryInput').oninput = () => { clearTimeout(searchTimer); searchTimer = setTimeout(searchRecords, 300); };
  $('#captureInput').onkeydown = event => {
    if (event.isComposing || event.keyCode === 229) return;
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') { event.preventDefault(); saveCapture(); }
  };
  const chatInput = $('#chatInput');
  const keyboard = createChatKeyboard({ onSend: () => sendMessage(), canSend: () => chatInput.isConnected && !!state.user && !state.sending && !$('#sendButton').disabled });
  chatKeyboard = keyboard;
  chatInput.addEventListener('compositionstart',keyboard.compositionStart);
  chatInput.addEventListener('compositionend',keyboard.compositionEnd);
  chatInput.addEventListener('keydown',keyboard.keyDown);
  // Unknown capabilities use the verified account's preference immediately;
  // retained older services with a known no-guide config keep their legacy key.
  const accountID = state.config.capabilities?.onboarding || (!state.config.auth && !state.config.providers) ? state.user.id : null;
  workspaceLayout = mountWorkspaceLayout({ root: $('#application'), accountID, entryView: new URLSearchParams(location.search).get('view') === 'chat' ? 'chat' : null });
  const session = capabilitySession;
  for (const event of ['pointerdown', 'keydown', 'input', 'wheel']) $('#workspace').addEventListener(event, () => { if (currentCapabilities(session)) session.touched = true; }, { capture: true, passive: true });
  setStatus();
}
function toggleConversation(open) { workspaceLayout?.openConversation(open); quietWorkspace?.update(); cardWorkspace?.update(); }
async function request(path, options) {
  const epoch = state.epoch;
  const deletesAccount = path === '/auth/account' && options?.method === 'DELETE';
  if (deletesAccount) accountDeletionEpoch = epoch;
  try {
    const result = await api.request(path, options);
    if (epoch === state.epoch && options?.method && options.method !== 'GET' && /^\/(records|trash|imports)(?:[/?]|$)/.test(path))
      capabilitySession?.opening?.invalidate();
    if (epoch !== state.epoch) throw new APIError('The account changed. Reopen the requested item.');
    if (path === '/auth/session' && state.user && result.user?.id !== state.user.id) throw new APIError('Your session ended. Sign in to continue.', 401);
    if (deletesAccount && result.deleted === true) {
      const notice = 'Account deleted. All Tormie sessions and API tokens are revoked.' +
        (result.originals_cleanup_pending === true ? ' Original-file cleanup will retry automatically.' : '');
      await signOutBrowser({ accountDeleted: true, notice });
    }
    return result;
  }
  catch (error) {
    const authorityLost = error.status === 401 || (error.status === 409 && ['user_context_required', 'user_context_mismatch'].includes(error.code));
    // Other in-flight reads may report revocation before the deletion receipt
    // arrives. Let the explicit deletion action own that account transition.
    if (authorityLost && (deletesAccount || accountDeletionEpoch !== epoch) && state.user && epoch === state.epoch) {
      // Keep unsaved words reachable in this tab while reauthentication happens.
      const capture = $('#captureInput')?.value || '', chat = $('#chatInput')?.value || '';
      authGate(error.status === 409 ? 'The signed-in account changed. Sign in again before continuing. Queued originals remain with their original account.' : 'Your session ended. Sign in to continue.');
      if (capture || chat) dialog('Unsaved words', `<p>Your session ended before these words were saved. Copy them before signing in.</p>${capture ? `<h3>Record draft</h3><pre class="original-content">${esc(capture)}</pre>` : ''}${chat ? `<h3>Message draft</h3><pre class="original-content">${esc(chat)}</pre>` : ''}`);
    }
    throw error;
  } finally {
    if (deletesAccount && accountDeletionEpoch === epoch) accountDeletionEpoch = undefined;
  }
}
function recordScope() { return JSON.stringify([state.epoch, state.query, state.tag]); }
function readingRecords() {
  const scroller = $('#recordScroller');
  const top = scroller?.getBoundingClientRect().top;
  const anchor = scroller?.clientHeight && [...$('#recordList').querySelectorAll('[data-record]')].find(node => node.getBoundingClientRect().bottom > top);
  const start = anchor ? Math.max(0, state.records.findIndex(record => recordID(record) === anchor.dataset.record)) : 0;
  return [...new Map([...state.records.slice(0,50), ...state.records.slice(start,start+50)].map(record => [recordID(record),record])).values()];
}
// Same descending pair as the service's keyset pagination.
function compareRecords(a, b) {
  const left = timestamp(a), right = timestamp(b);
  return left === right ? (recordID(a) < recordID(b) ? 1 : recordID(a) > recordID(b) ? -1 : 0) : left < right ? 1 : -1;
}
async function loadRecords(cursor = null, { silent = false, append = false, reloadLoaded = !silent && !append } = {}) {
  if (!state.user || !$('#workspace')) return false;
  const generation = ++state.request;
  const scopeChanged = state.recordScope !== recordScope();
  const reuseLoaded = state.committedRecordScope === recordScope();
  const tagChanged = state.renderedTag !== state.tag;
  const loadedTail = reuseLoaded && state.records.length > 50 ? state.records.at(-1) : null;
  const refreshPages = Math.ceil(state.records.length / 50) + 1;
  state.busy = true; state.appendingRecords = append;
  if (scopeChanged) {
    state.recordScope = recordScope(); state.recordPageError = null; state.recordCursors = new Set();
    state.nextCursor = null;
  }
  if (scopeChanged && tagChanged) {
    state.records = []; state.total = 0;
    renderRecords();
    if(!composingRecord)$('#recordList').innerHTML = '<p class="workspace-empty" role="status">' + wtext('Loading records…') + '</p>';
    $('#recordCount').textContent = wtext('Loading…');
    $('#pageControls').hidden = true;
    $('#recordScroller').scrollTop = 0;
  }
  if (!silent && !append) $('#recordList')?.setAttribute('aria-busy', 'true');
  if (!silent && !append) setStatus('Loading records…');
  const params = new URLSearchParams({ limit: '50' });
  if (cursor) params.set('cursor', cursor);
  if (state.query) { params.set('q', state.query); params.set('match', 'keywords'); params.set('timezone', Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'); }
  if (state.tag) params.set('tag', state.tag);
  try {
    const result = await request('/records?' + params);
    if (generation !== state.request || !state.user) return;
    if (state.tag && result.tag_scope !== state.tag) throw new APIError('Tag filtering is not available on this service. Your records were not changed.', 0, 'tag_scope_unavailable');
    const incoming = list(result).slice(0, 50);
    let nextCursor = result.nextCursor || result.next_cursor || null;
    // Explicit refresh and edit-conflict recovery reconcile the expanded range,
    // staging bounded pages before changing any mounted card. Quiet polling
    // stays a head read, independent of how far the reader has browsed.
    if (reloadLoaded && loadedTail) {
      const seen = new Set();
      for (let page = 1; nextCursor && page < refreshPages && (!incoming.length || compareRecords(incoming.at(-1), loadedTail) < 0); page++) {
        if (seen.has(nextCursor)) throw new APIError('The refreshed page did not advance. Try refreshing again.');
        seen.add(nextCursor); params.set('cursor', nextCursor);
        const result = await request('/records?' + params);
        if (generation !== state.request || !state.user) return false;
        if (state.tag && result.tag_scope !== state.tag) throw new APIError('Tag filtering is not available on this service. Your records were not changed.');
        const pageRecords = list(result).slice(0, 50);
        nextCursor = result.nextCursor || result.next_cursor || null;
        if (nextCursor && (!pageRecords.length || seen.has(nextCursor))) throw new APIError('The refreshed page did not advance. Try refreshing again.');
        incoming.push(...pageRecords);
      }
    }
    const signature = records => records.map(record => [recordID(record), version(record), record.updated_at || record.updatedAt || '',record.voice_processing]);
    const total = result.total ?? result.totalCount ?? incoming.length;
    if (append && nextCursor && (nextCursor === cursor || state.recordCursors?.has(nextCursor) || !incoming.length)) throw new APIError('The next page did not advance. Try loading more notes again.');
    const currentByID = new Map(state.records.map(record => [recordID(record), record]));
    const fresh = incoming.map(record => mergeRecordProgress(currentByID.get(recordID(record)), record));
    // Poll the head without discarding pages already reached by the reader.
    // The fresh boundary removes disappeared head rows; only the older suffix
    // survives. If the head no longer overlaps, refill from its fresh cursor.
    const tail = !append && reuseLoaded && nextCursor && incoming.length ? state.records.filter(record => compareRecords(record, incoming.at(-1)) > 0) : [];
    const rangeIncomplete = reloadLoaded && loadedTail && nextCursor && compareRecords(incoming.at(-1), loadedTail) < 0;
    const keepCursor = tail.length && state.total === total && !rangeIncomplete && incoming.some(record => currentByID.has(recordID(record)));
    const merged = [...new Map([...(append ? state.records : tail), ...fresh].map(record => [recordID(record), record])).values()].sort(compareRecords);
    const continuation = append || !keepCursor ? nextCursor : state.nextCursor;
    const cursorChanged = state.nextCursor !== continuation;
    const changed = scopeChanged || state.total !== total || state.nextCursor !== continuation || JSON.stringify(signature(state.records)) !== JSON.stringify(signature(merged));
    state.records = merged;
    state.committedRecordScope = state.recordScope;
    state.total = total;
    state.cursor = null;
    state.nextCursor = continuation;
    if (append) { state.recordCursors.add(cursor); state.recordPageError = null; }
    else if (!keepCursor && cursorChanged) state.recordCursors = new Set();
    if (!continuation) state.recordPageError = null;
    $('#recordsError').hidden = true;
    clearIssue($('#recordsError'));
    if (changed || !$('#recordList').children.length) renderRecords();
    if (scopeChanged) $('#recordScroller').scrollTop = 0;
    recordWork?.refresh();
    if(state.config.capabilities?.conversation_contexts && incoming.length)void refreshRecordWork(readingRecords(),state.recordScope,state.epoch);
    if (!append) setStatus('Up to date');
    return true;
  } catch (error) {
    if (generation !== state.request || !state.user) return false;
    if (append) { state.recordPageError = error.message; return false; }
    if ($('#recordsError')) {
      if (!state.records.length) { if(composingRecord)pendingRecordRender=true;else $('#recordList').replaceChildren(); $('#recordCount').textContent = wtext('Results unavailable'); }
      paintIssue($('#recordsError'), { title: wtext(state.records.length ? 'Your records are still here.' : 'Records did not load.'), detail: error.message, action: wtext('Try records again'), actionId: 'retryRecords', retry: () => loadRecords(state.cursor) });
    }
    setStatus('Records did not refresh'); return false;
  }
  finally { if (generation === state.request) { state.busy = false; state.appendingRecords = false; $('#recordList')?.removeAttribute('aria-busy'); renderRecordContinuation(); recordContinuation?.schedule(); } }
}
async function refreshRecordWork(records,scope,epoch){
  if (recordWorkRefresh?.scope === scope && recordWorkRefresh.epoch === epoch) return;
  const flight = {scope,epoch}; recordWorkRefresh = flight;
  try{
    const work = [];
    for (let start = 0; start < records.length; start += 50) {
      const result = await request('/record-work?record_ids='+records.slice(start,start+50).map(recordID).join(','));
      if(state.recordScope!==scope || state.epoch!==epoch || recordWorkRefresh!==flight || !Array.isArray(result.work))return;
      work.push(...result.work);
    }
    const ids = new Set(records.map(recordID));
    const loaded = new Set(state.records.map(recordID));
    const merged = [...(state.recordWork || []).filter(row => loaded.has(row.record_id) && !ids.has(row.record_id)), ...work.filter(row => loaded.has(row.record_id))];
    if(JSON.stringify(state.recordWork)!==JSON.stringify(merged)){state.recordWork=merged;renderRecords();}
  }catch{/* An unavailable work preview must not block reading the originals. */}
  finally { if (recordWorkRefresh === flight) recordWorkRefresh = null; }
}
function recordExcerpt(value, limit = 220) {
  const original = String(value || '');
  return original.length > limit ? original.slice(0, limit) + '…' : original;
}
function recordFullTimestamp(value) {
  return new Intl.DateTimeFormat('en', { month: 'long', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, timeZoneName: 'short' }).format(new Date(value));
}
function recordAssets(record) {
  return (record.assets || []).map(item => typeof item === 'string' ? { id: item } : item);
}
function recordAssetName(asset, record) {
  return asset.filename || asset.name || (record.kind === 'audio' ? 'Original audio' : 'Original attachment');
}
function recordAssetType(asset, record) {
  const mime = asset.mime_type || asset.mime || '';
  if (mime === 'application/pdf') return 'PDF document';
  if (mime === 'text/plain') return 'Text file';
  if (mime.startsWith('image/')) return 'Image';
  if (mime.startsWith('audio/') || record.kind === 'audio') return 'Audio';
  if (mime.startsWith('video/')) return 'Video';
  return 'File';
}
function loadMoreRecords({ retry = false } = {}) {
  if (state.busy || !state.user || !state.nextCursor || state.recordScope !== recordScope() || composingRecord || state.recordPageError && !retry) return;
  return loadRecords(state.nextCursor, { append: true, silent: true });
}
function renderRecordContinuation() {
  const footer = $('#pageControls'); if (!footer) return;
  footer.hidden = !state.nextCursor || !state.records.length;
  const markup = state.recordPageError ? `<span role="status">More notes couldn’t load.</span><button type="button" class="quiet-button" id="retryMoreRecords" ${state.appendingRecords ? 'disabled' : ''}>Try loading more notes</button>` : state.appendingRecords ? '<span class="visually-hidden" role="status">Loading more notes…</span>' : '';
  if (footer.innerHTML !== markup) footer.innerHTML = markup;
  if ($('#retryMoreRecords')) $('#retryMoreRecords').onclick = () => loadMoreRecords({ retry: true });
}
function mountRecordContinuation() {
  recordContinuation?.dispose();
  const scroller = $('#recordScroller'), epoch = state.epoch;
  let frame = 0;
  const schedule = () => {
    if (frame || !state.user || !state.nextCursor || state.busy || state.recordPageError || composingRecord || state.recordScope !== recordScope()) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (epoch !== state.epoch || !scroller.isConnected || !scroller.clientHeight || document.hidden) return;
      if (scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= scroller.clientHeight) void loadMoreRecords();
    });
  };
  const resize = new ResizeObserver(schedule);
  resize.observe(scroller); resize.observe($('#recordList'));
  scroller.addEventListener('scroll', schedule, { passive: true });
  document.addEventListener('visibilitychange', schedule);
  recordContinuation = { schedule, dispose() { cancelAnimationFrame(frame); resize.disconnect(); scroller.removeEventListener('scroll', schedule); document.removeEventListener('visibilitychange', schedule); } };
  schedule();
}
function renderRecords() {
  if(!$('#recordList'))return;if(composingRecord?.epoch===state.epoch&&composingRecord.input.isConnected){pendingRecordRender=true;return;}webInlineEditor?.beforeRender();const readingTop=$('#recordScroller').scrollTop;
  const scrollerTop = $('#recordScroller').getBoundingClientRect().top;
  const anchor = [...$('#recordList').querySelectorAll('[data-record]')].find(node => node.getBoundingClientRect().bottom > scrollerTop);
  const anchorTop = anchor?.getBoundingClientRect().top;
  const start = performance.now();
  state.renderedQuery = state.query;
  state.renderedTag = state.tag;
  $('#recordCount').textContent = state.total.toLocaleString() + (state.total === 1 ? ' record' : ' records');
  const visibleRecords=[...state.records];if(!state.query&&!state.tag)for(const recovery of [...(webInlineEditor?.recoveries()||[]),...retainedCardDrafts.values()])if(!visibleRecords.some(record=>recordID(record)===recovery.id))visibleRecords.push(recovery);
  reconcileVoiceDOM($('#recordList'),visibleRecords.length ? visibleRecords.map(record => {
    const stamp = record.inlineUnavailable?'':timestamp(record);
    const unavailableLabel = record.inlineUnavailable?'Unsent edit':undefined;
    const derived = bodyIsDerivedTranscript(record);
    const content = text(record);
    const assets = recordAssets(record);
    const attachments = assets.length ? `<ul class="record-attachments" aria-label="Original attachments">${assets.filter(asset=>!String(asset.mime_type||asset.mime||'').startsWith('audio/')).map(asset => `<li><button type="button" class="record-file-open" data-original="${token(recordID(record))}" aria-label="Inspect attachment: ${esc(recordAssetName(asset, record))}"><span class="record-file-name">${esc(recordAssetName(asset, record))}</span><span class="record-file-type">${esc(recordAssetType(asset, record))}</span></button></li>`).join('')}</ul>` : record.kind === 'audio' ? '<span class="record-origin">Original audio</span>' : '';
    const work=(state.recordWork||[]).filter(row=>row.record_id===recordID(record));
    const related=work.map(row=>`<section class="record-work" aria-label="Note work"><small>${row.agent_id==='tormie'?'Tormie':esc(row.agent_name||'Agent')} · ${row.kind==='feedback'?'Brief reply':'Discussion'} · ${esc(row.status)}${row.version!==version(record)?' · based on an earlier version':''}</small>${row.text?'<p>'+esc(row.text)+'</p>':''}<button type="button" data-note-work="${token(row.run_id)}">${row.status==='complete'?'Read result':'Inspect'}</button><button type="button" data-work-discuss="${token(row.run_id)}">Discuss</button></section>`).join('');
    const editing=webInlineEditor?.isEditing(recordID(record));
    const writing=editing?'':`${record.meta?.derived_from?.message_id?'<span class="record-origin">Saved from a reply</span>':''}${derived?'<span class="record-origin sr-only">Derived transcript</span>':''}${content?desktopMarkdown(content,{id:recordID(record),tags:record.tags||[]}):''}${voiceRecordMarkup({...record,id:recordID(record)})}${record.inlineUnavailable?`<div class="inline-recovery">Original unavailable in this view · your edit is kept <button type="button" data-resume-inline="${token(recordID(record))}" aria-label="Resume unsent edit">Resume edit</button></div>`:''}`;
    return desktopCard({
      id:recordID(record),label:unavailableLabel,classes:'record-row card-record',
      attributes:'id="record-'+token(recordID(record))+'"',timestamp:stamp,stampLabel:unavailableLabel,
      stampTitle:record.inlineUnavailable?'Edit kept on this device':recordFullTimestamp(stamp),
      actions:`${record.inlineUnavailable?'':desktopShareButton(recordID(record))}<button type="button" class="card-record-more" data-card-menu="${token(recordID(record))}" aria-label="Record actions · ${token(record.inlineUnavailable?'Unsent edit':recordFullTimestamp(stamp))}" aria-haspopup="menu" aria-expanded="false">${desktopIcon('more',18)}</button>`,
      writing,attachments:editing?'':attachments,editor:editing?webInlineEditor.markup(recordID(record)):null,
      details:editing?'':related+`<div data-record-work="${token(recordID(record))}"></div>`,
    });
  }).join('') : `<div class="workspace-empty"><p>${state.query || state.tag ? 'No matching records.' : 'A place for your first note.'}</p><span>${state.query || state.tag ? 'Try another phrase or clear the filter.' : 'Write above, record your voice, or add an original file.'}</span>${state.query ? '<button type="button" class="quiet-button" data-clear-search>Clear search</button>' : ''}</div>`);
  voiceRecords.sync($('#recordList'),visibleRecords);
  renderRecordContinuation();
  document.querySelectorAll('[data-original]').forEach(button => button.onclick = () => openOriginal(button.dataset.original));
  for(const button of document.querySelectorAll('[data-note-work],[data-work-discuss]'))button.onclick=()=>{
    const work=state.recordWork?.find(row=>row.run_id===(button.dataset.noteWork||button.dataset.workDiscuss));
    if(work)void openCommonWorkspace('conversation',workTarget(work,!!button.dataset.noteWork));
  };
  webInlineEditor?.attach();
  const readingTarget = anchor?.isConnected ? $('#recordScroller').scrollTop + anchor.getBoundingClientRect().top - anchorTop : readingTop;
  if (Math.abs($('#recordScroller').scrollTop - readingTarget) > 0.5) $('#recordScroller').scrollTop = readingTarget;
  recordContinuation?.schedule();
  cardWorkspace?.update(); recordWork?.update();
  performance.measure('tormie:records:render', { start, end: performance.now() });
}
function searchRecords() {
  const query = $('#queryInput').value.trim();
  if (query === state.query) return;
  state.query = query; state.cursor = null; state.previous = [];
  loadRecords(null);
}
async function openOriginal(id, citedVersion, source) {
  if(sharedWorkspaceAvailable(state.config)){await openCommonWorkspace('records',{source:source||{record_id:id,...(citedVersion?{version:Number(citedVersion)}:{})}});return;}
  dialog(citedVersion ? 'Original · version ' + citedVersion : 'Original', '<p class="dialog-note" role="status">Opening original…</p>');
  const revision = dialogRevision;
  try {
    const result = await request('/records/' + encodeURIComponent(id));
    if (revision !== dialogRevision || !$('#accountDialog').open) return;
    const current = result.record || result;
    const record = citedVersion && Number(citedVersion) !== Number(version(current)) ? (result.versions || []).find(item => Number(item.version) === Number(citedVersion)) : current;
    if (!record) throw new APIError(citedVersion ? 'The referenced version is unavailable. The current version was not substituted.' : 'The original is unavailable. Try again.');
    const assets = recordAssets(record);
    const media = assets.map((asset,index) => {
      const name = recordAssetName(asset, record);
      const url = safeMediaURL(asset.url || (asset.id ? '/api/v1/assets/' + asset.id : ''), state.user?.id);
      const identity = `<p class="original-asset-name">${esc(name)}<span class="muted">${esc(recordAssetType(asset, record))}</span></p>`;
      if (!url) return `<section class="original-asset">${identity}<p class="dialog-note">Original file unavailable · external files are not loaded automatically.</p></section>`;
      if ((asset.mime_type || '').startsWith('audio/') || (!asset.mime_type && record.kind === 'audio')) return `<section class="original-asset">${identity}<div data-original-audio="${index}"></div><a href="${esc(url)}" download="${esc(name)}">Download original audio</a></section>`;
      if (/^image\/(png|jpeg|webp|gif)$/.test(asset.mime_type || '')) return `<section class="original-asset">${identity}<img src="${esc(state.config?.capabilities?.image_previews ? imagePreviewURL(url,1600) : url)}" alt="Image preview" loading="lazy" decoding="async"><a href="${esc(url)}" download="${esc(name)}">Download original image</a></section>`;
      if (/^video\/(mp4|webm)$/.test(asset.mime_type || '')) return `<section class="original-asset">${identity}<video controls preload="metadata" src="${esc(url)}"></video><a href="${esc(url)}" download="${esc(name)}">Download original video</a></section>`;
      return `<section class="original-asset">${identity}<a href="${esc(url)}" download="${esc(name)}">Download ${esc(name)}</a></section>`;
    }).join('');
    const html = record.meta?.original_html;
    const derived = bodyIsDerivedTranscript(record), attachedTranscript = record.meta?.transcript?.text || (typeof record.meta?.transcript === 'string' ? record.meta.transcript : '');
    const content = text(record);
    dialog((derived ? 'Derived transcript' : 'Original') + ' · version ' + version(record), `<p class="muted">${esc(date(timestamp(record)))} · ${esc(time(timestamp(record)))}${record.meta?.source === 'flomo' ? ' · imported from flomo' : ''}</p>${content ? `<h3>${derived ? 'Derived transcript' : 'Original words'}</h3><pre class="original-content">${taggedOriginal(content, record)}</pre>` : ''}${media}${!derived && attachedTranscript ? `<h3>Derived transcript</h3><pre class="original-content">${esc(attachedTranscript)}</pre>` : ''}<div class="dialog-actions">${version(record) === version(current) ? '<button id="editOriginal" class="quiet-button">Edit as new version</button>' : ''}<button id="referenceOriginal" class="solid-button">Reference this version</button></div>${html ? `<details><summary>Original HTML source</summary><pre class="original-content">${esc(html)}</pre></details>` : ''}${(result.versions || []).length ? `<details><summary>Previous versions</summary>${result.versions.map(item => `<button class="quiet-button" data-open-version="${token(item.version)}">Version ${token(item.version)}</button>`).join('')}</details>` : ''}`);
    for (const slot of $('#dialogBody').querySelectorAll('[data-original-audio]')) {
      const asset = assets[slot.dataset.originalAudio], url = slot.nextElementSibling.href;
      const player = createVoicePlayer({asset,durationHint:voiceDuration(record,asset),waveformEnabled:false,loadAudio:()=>url});
      dialogPlayers.push(player);
      slot.append(player.element);
    }
    $('#dialogBody').querySelectorAll('[data-record-tag]').forEach(link => { link.onclick = selectTag; link.ondblclick = selectTag; });
    $('#referenceOriginal').onclick = async () => { if (await motion.closeDialog($('#accountDialog'))) referenceRecord(record); };
    if ($('#editOriginal')) $('#editOriginal').onclick = () => editOriginal(current);
    document.querySelectorAll('[data-open-version]').forEach(button => button.onclick = () => openOriginal(id, button.dataset.openVersion));
  } catch (error) {
    if (revision !== dialogRevision || !$('#accountDialog').open) return;
    paintIssue($('#dialogBody'), { title: wtext('This original did not open.'), detail: error.message, action: wtext('Try again'), actionId: 'retryOriginal', retry: () => openOriginal(id, citedVersion) });
  }
}
function editOriginal(record) {
  const derived = bodyIsDerivedTranscript(record);
  dialog(derived ? 'Edit derived transcript as a new version' : 'Edit as a new version', `<p>${derived ? 'The original audio stays unchanged. ' : ''}The previous text version stays available to existing references.</p><form id="editForm"><label for="editText">${derived ? 'Derived transcript' : 'Original words'}</label><textarea id="editText" class="dialog-textarea" maxlength="100000"></textarea><p id="editStatus" class="inline-error" role="alert"></p><div class="dialog-actions"><button type="submit" id="saveVersion" class="solid-button">Save new version</button></div></form>`);
  $('#editText').value = text(record);
  $('#editForm').onsubmit = async event => {
    event.preventDefault(); const value = $('#editText').value;
    if (!value.trim()) return;
    $('#saveVersion').disabled = true;
    try { await request('/records/' + encodeURIComponent(recordID(record)), { method: 'PATCH', body: { text: value, expected_version: version(record), tags: record.tags || [] } }); await openOriginal(recordID(record)); await loadRecords(); }
    catch (error) { if ($('#editStatus')) { $('#editStatus').textContent = error.status === 409 ? wtext('This record changed elsewhere. Copy your edit, close this window, and reopen the current version.') : error.message; $('#saveVersion').disabled = false; } }
  };
}
function referenceRecord(record) {
  if(sharedWorkspaceAvailable(state.config)){void commonWorkspace().reference({record_id:recordID(record),version:Number(version(record)),quote:text(record),coordinate:bodyIsDerivedTranscript(record)?'derived_transcript':'original_text',purpose:'reference'}).catch(error=>notice(error.message));return;}
  const id = recordID(record), v = Number(version(record));
  const priorMessage = state.messages.find(message => (message.sources || []).some(source => source.record_id === id && Number(source.version) === v));
  if (priorMessage) {
    toggleConversation(true);
    document.querySelector(`[data-message-id="${CSS.escape(priorMessage.id)}"]`)?.scrollIntoView({ block: 'center' });
    notice('Returned to the existing reference context. No message was sent.');
    return;
  }
  const existing = state.contexts.find(item => item.recordId === id && item.version === v);
  if (!existing) state.contexts.push({ recordId: id, version: v, text: text(record), capturedAt: timestamp(record), attachmentLabel: recordAssets(record).map(asset => recordAssetName(asset, record)).join(', '), coordinate: bodyIsDerivedTranscript(record) ? 'derived_transcript' : 'original_text' });
  renderContexts(); toggleConversation(true);
  if (existing) notice('This version is already referenced.');
}
function switchConversation(id = null, agent = 'tormie', name = 'Tormie') {
  const next = id === state.primaryConversationID ? null : id;
  if (next === state.conversationID && agent === state.conversationAgentID) return true;
  if (state.sending) { notice('Your message is still being saved. Try again in a moment.'); return false; }
  const currentKey = state.conversationID || 'primary';
  conversationDrafts.set(currentKey, { text: $('#chatInput').value, contexts: state.contexts });
  const draft = conversationDrafts.get(next || 'primary');
  state.conversationID = next; state.conversationAgentID = agent; state.conversationName = name;
  state.messageRequest++; state.messageLoading = 0; state.lastMessageId = null;
  state.messageCursor = null; state.messageAnchor = null; state.messageNextCursor = null; state.messageMutation = null;
  chatTools?.replace([]);
  state.messages = []; state.contexts = draft?.contexts || [];
  $('#chatInput').value = draft?.text || '';
  $('#conversationTitle').textContent = activeTranslator()('chat.withAgent', {name});
  renderMessages(); renderContexts(); composerControls?.update();
  return true;
}
async function openWorkConversation(entry) {
  const id = entry.run.conversation_id || entry.message?.conversation_id || null;
  const agent = entry.run.agent_id || entry.message?.agent_id || 'tormie';
  if (!switchConversation(id, agent, entry.agent_name || (agent === 'tormie' ? 'Tormie' : 'Agent'))) return;
  toggleConversation(true);
  const target = entry.message?.id;
  const epoch = state.epoch, conversation = state.conversationID;
  if (target && state.config.capabilities?.message_context) await loadMessages(null, { around: target });
  else {
    await loadMessages(null, { around: null });
    // Compatibility for older services; new services locate the context in one
    // bounded read. Never leave an unbounded history scan running in the UI.
    for (let page = 0; target && page < 20 && !state.messages.some(message => message.id === target) && state.messageNextCursor; page++) {
      if (state.epoch !== epoch || state.conversationID !== conversation) return;
      await loadMessages(state.messageNextCursor, { around: null });
    }
  }
  if (state.epoch !== epoch || state.conversationID !== conversation) return;
  if (target) {
    const row = document.querySelector(`[data-message-id="${CSS.escape(target)}"]`);
    if (row) { row.scrollIntoView({ block: 'center' }); $('#chatInput').focus({ preventScroll: true }); }
    else notice('The saved response could not be located in this conversation. Its full result remains available beside the record.');
  }
}
function prepareReview(records, prompt) {
  if (!switchConversation()) return false;
  const input = $('#chatInput');
  const draft = input.value.trim() ? input.value + '\n\n' + prompt : prompt;
  const additions = records.filter(record => !state.contexts.some(source => source.recordId === recordID(record) && source.version === version(record)));
  if (draft.length > 30000 || state.contexts.length + additions.length > 20) { notice('Your current draft is kept. Send it or remove references before preparing this review.'); return false; }
  const bytes = new TextEncoder().encode([...state.contexts.map(source => source.text), ...additions.map(text)].join('')).length;
  if (bytes > 24000) { notice('Your current draft is kept. Choose fewer or shorter originals.'); return false; }
  for (const record of additions) state.contexts.push({ recordId: recordID(record), version: version(record), text: text(record), capturedAt: timestamp(record), coordinate: bodyIsDerivedTranscript(record) ? 'derived_transcript' : 'original_text' });
  input.value = draft;
  renderContexts(); toggleConversation(true); composerControls?.update();
  loadMessages(null, { around: null });
  queueMicrotask(() => input.focus({ preventScroll: true }));
  return true;
}
function renderContexts() {
  $('#contextTray').hidden = !state.contexts.length;
  if ($('.companion-empty')) $('.companion-empty').hidden = !!state.contexts.length || state.onboarding?.status === 'active' || !!$('#chatToolEvents')?.children.length;
  $('#contextTray').innerHTML = `<div class="tray-header">References · not sent</div>${state.contexts.map((source, index) => {
    const display = source.text || source.attachmentLabel || 'Original attachment';
    const long = display.length > 220;
    return `<div class="context-item"><p class="reference-excerpt" id="reference-preview-${index}">${esc(source.previewExpanded ? display : recordExcerpt(display))}</p><span class="context-source">${source.capturedAt ? esc(date(source.capturedAt)) + ' · ' : ''}${sourceTextLabel(source)} · version ${token(source.version)}</span><div class="reference-actions">${long ? `<button type="button" class="quiet-button" data-toggle-reference="${index}" aria-expanded="${source.previewExpanded ? 'true' : 'false'}" aria-controls="reference-preview-${index}">${source.previewExpanded ? 'Show less' : 'Read full reference'}</button>` : ''}<button type="button" class="quiet-button" data-context-source="${index}">Open source</button><button type="button" data-remove-reference="${index}" class="quiet-button" aria-label="Remove reference ${index + 1}">Remove</button></div></div>`;
  }).join('')}`;
  $('#contextTray').querySelectorAll('[data-toggle-reference]').forEach(button => button.onclick = () => {
    const index = Number(button.dataset.toggleReference);
    state.contexts[index].previewExpanded = !state.contexts[index].previewExpanded;
    renderContexts();
    $('#contextTray').querySelector(`[data-toggle-reference="${index}"]`)?.focus();
  });
  $('#contextTray').querySelectorAll('[data-context-source]').forEach(button => button.onclick = () => {
    const source = state.contexts[Number(button.dataset.contextSource)];
    if (source) openOriginal(source.recordId, source.version);
  });
  $('#contextTray').querySelectorAll('[data-remove-reference]').forEach(button => button.onclick = () => {
    const index = Number(button.dataset.removeReference);
    state.contexts.splice(index, 1); renderContexts();
    ($('#contextTray').querySelector(`[data-remove-reference="${Math.min(index, state.contexts.length - 1)}"]`) || $('#chatInput')).focus();
  });
}
async function loadMessages(cursor = state.messageCursor, { around = state.messageAnchor } = {}) {
  if (!state.user || !$('#workspace')) return;
  const generation = ++state.messageRequest;
  state.messageLoading = generation;
  try {
    const params = new URLSearchParams({ limit: '50' }); if (cursor) params.set('cursor', cursor);
    const anchor = cursor ? null : around;
    if (anchor) params.set('around', anchor);
    if (state.conversationID) params.set('conversation_id', state.conversationID);
    const result = await request('/messages?' + params); if (!state.user || generation !== state.messageRequest) return;
    if (Array.isArray(result.runs)) { state.chatToolRuns = result.runs; if(chatTools)chatTools.replace(result.runs);else assistantChat?.replaceRuns(result.runs); }
    if (!state.conversationID && result.conversation_id) state.primaryConversationID = result.conversation_id;
    const incoming = list(result).slice(-50);
    const changed = state.messageAnchor !== anchor || state.messageCursor !== cursor || JSON.stringify(state.messages) !== JSON.stringify(incoming);
    const nextCursor = result.next_cursor || null;
    const pagesChanged = state.messageAnchor !== anchor || state.messageCursor !== cursor || state.messageNextCursor !== nextCursor;
    state.messages = incoming; state.messageAnchor = anchor; state.messageCursor = cursor; state.messageNextCursor = nextCursor;
    if (pagesChanged) {
      $('#messagePageControls').innerHTML = `${state.messageNextCursor ? '<button id="olderMessages" class="quiet-button">Earlier messages</button>' : ''}${state.messageCursor || state.messageAnchor ? '<button id="latestMessages" class="quiet-button">Latest messages</button>' : ''}`;
      if ($('#olderMessages')) $('#olderMessages').onclick = () => loadMessages(state.messageNextCursor, { around: null });
      if ($('#latestMessages')) $('#latestMessages').onclick = () => loadMessages(null, { around: null });
    }
    if (changed || !$('#messageList').children.length) renderMessages(); recordWork?.update(); $('#messagesError').hidden = true; clearIssue($('#messagesError'));
  }
  catch (error) {
    if (generation !== state.messageRequest || !state.user) return;
    if ($('#messagesError')) {
      paintIssue($('#messagesError'), { title: wtext(state.messages.length ? 'Your conversation is kept.' : 'Conversation did not load.'), detail: error.message, action: wtext('Try messages again'), actionId: 'retryMessages', retry: () => loadMessages() });
    }
  }
  finally { if (state.messageLoading === generation) state.messageLoading = 0; }
}
function conversationSource(source, assistant = false) {
  const button = `<button type="button" class="sent-source" data-source-record="${token(source.record_id || source.recordId || source.id)}" data-source-version="${token(source.version)}"><span class="sent-source-meta">${sourceTextLabel(source)} · version ${token(source.version)}</span>${source.quote || source.text ? `<span class="sent-source-excerpt">${esc(recordExcerpt(source.quote || source.text, 100))}</span>` : ''}</button>`;
  if (assistant || source.purpose !== 'attachment') return button;
  const media = (source.assets || []).map(asset => {
    const preview = asset.mime_type?.startsWith('image/') ? (source.viewing_asset || asset) : asset;
    const url = safeMediaURL(preview.url || '/api/v1/assets/' + preview.id, state.user?.id);
    if (!url) return '';
    if (/^image\/(png|jpeg|gif|webp)$/.test(preview.mime_type || '')) return `<img class="chat-original-image" decoding="async" src="${esc(state.config?.capabilities?.image_previews ? imagePreviewURL(url) : url)}" alt="Attached photo" loading="lazy">`;
    if (preview.mime_type?.startsWith('audio/')) return `<audio controls preload="none" aria-label="Voice message" src="${esc(url)}"></audio>`;
    return `<p>${esc(asset.filename || 'Original attachment')}</p>`;
  }).join('');
  return `<section class="chat-original">${media}${source.coordinate === 'derived_transcript' && source.quote ? `<details><summary>Transcript · unreviewed</summary><p>${esc(source.quote)}</p></details>` : ''}${button}</section>`;
}
function renderMessages() {
  assistantChat?.messages(state.messages, !!state.contexts.length || state.onboarding?.status === 'active');
}

function shareDocument(document) {
  shareStudio?.dispose();
  const owner = state.user?.id, epoch = state.epoch;
  if (!owner) return;
  shareStudio = openShareStudio({ document, linkRequest:state.config?.capabilities?.reading_links?(path,args)=>request(path,{...args,expectedUserID:owner}):null,ownerID: owner, isCurrent: () => state.user?.id === owner && state.epoch === epoch });
}
function selectSharingMessages(firstID) {
  const owner = state.user?.id, epoch = state.epoch;
  // Selection is deliberately bounded to the messages visible on this page.
  const messages = state.messages.slice();
  dialog('Share a conversation', `<p class="dialog-note">Choose messages from this loaded page. Only their words will appear on your cards.</p><div id="shareMessageChoices">${messages.map((message, index) => `<label class="share-selection-row"><input type="checkbox" value="${index}" ${message.id === firstID ? 'checked' : ''}><span><strong>${message.role === 'assistant' ? 'Tormie' : 'You'}</strong>${esc(messageText(message).slice(0, 240) || 'No message text')}${messageText(message).length > 240 ? '…' : ''}</span></label>`).join('')}</div><div class="dialog-actions"><button id="previewConversationShare" class="solid-button">Preview cards</button></div>`);
  const expectedDialog = dialogRevision;
  const preview = $('#previewConversationShare');
  const update = () => { preview.disabled = !$('#shareMessageChoices input:checked'); };
  $('#shareMessageChoices').onchange = update;
  update();
  preview.onclick = () => {
    if (state.user?.id !== owner || state.epoch !== epoch || dialogRevision !== expectedDialog) return;
    const selected = new Set([...document.querySelectorAll('#shareMessageChoices input:checked')].map(input => messages[Number(input.value)].id));
    if (!selected.size) return;
    $('#accountDialog').close();
    shareDocument(conversationDocument(messages, selected));
  };
}
function mediaKind(mime = '') { return mime.startsWith('image/') ? 'image' : mime.startsWith('video/') ? 'video' : mime.startsWith('audio/') ? 'audio' : 'file'; }
function selectFiles(files) {
  if (selectedMedia.length + files.length > 20) { notice('Choose up to 20 original files for one note.'); return; }
  if(files.length)clearPreviousCaptureStatus();
  for (const file of files) selectedMedia.push({ id: crypto.randomUUID(), key: crypto.randomUUID(), filename: file.name, mime: file.type || 'application/octet-stream', blob: file, url: URL.createObjectURL(file) });
  renderSelectedFiles();
}
function clearSelectedFiles() {
  selectedMedia.forEach(item => URL.revokeObjectURL(item.url)); selectedMedia = [];
  if ($('#attachmentPreview')) { $('#attachmentPreview').replaceChildren(); $('#attachmentPreview').hidden = true; }
  composerControls?.update();
}
function renderSelectedFiles() {
  $('#attachmentPreview').hidden = !selectedMedia.length;
  $('#attachmentPreview').innerHTML = selectedMedia.map(item => `<div class="selected-file" data-selected-file="${token(item.id)}">${/^image\/(png|jpeg|webp|gif)$/.test(item.mime) ? `<img src="${esc(item.url)}" alt="Selected original image" loading="lazy">` : ''}<div><strong>${esc(item.filename)}</strong><span class="muted">Original ${esc(mediaKind(item.mime))} · ${formatFileSize(item.blob.size)} · not saved</span><a href="${esc(item.url)}" download="${esc(item.filename)}">Download original file</a></div><button type="button" class="quiet-button" data-remove-file="${token(item.id)}">Remove</button></div>`).join('');
  document.querySelectorAll('[data-remove-file]').forEach(button => button.onclick = () => { const item = selectedMedia.find(entry => entry.id === button.dataset.removeFile); if (item) URL.revokeObjectURL(item.url); selectedMedia = selectedMedia.filter(entry => entry.id !== button.dataset.removeFile); renderSelectedFiles(); });
  composerControls?.update();
}
function clearPreviousCaptureStatus(){
  if($('#application')?.dataset.sharedNavigation!=='true')return;
  state.lastCapturedId=null;
  if($('#captureStatus'))$('#captureStatus').replaceChildren();
}
async function saveCapture() {
  if (state.saving || state.transcribing || !state.user || (legacyVoice && (!voiceBlob || legacyVoice.state==='pending'))) return;
  const original = $('#captureInput').value;
  if (!original.trim() && !voiceBlob && !selectedMedia.length) return;
  const owner = state.user.id, epoch = state.epoch,captureHost=commonWorkspace(),draftLease=captureHost.writingDraftLease(original);
  let queued = false;
  state.saving = true; $('#saveCapture').disabled = true;
  composerControls?.update();
  clearIssue($('#captureStatus'));
  $('#captureStatus').textContent = wtext('Saving on this device…');
  const start = performance.now();
  try {
    const filesIdentity = selectedMedia.map(item => item.id).join(',');
    if (!state.captureMutation || state.captureMutation.text !== original || state.captureMutation.blob !== voiceBlob || state.captureMutation.filesIdentity !== filesIdentity||state.captureMutation.transcriptionRequested!==(voiceDerived?.transcriptionRequested===true)) state.captureMutation = { text: original, blob: voiceBlob, filesIdentity, id: crypto.randomUUID(), key: crypto.randomUUID(), capturedAt: new Date().toISOString(), assetKey: crypto.randomUUID(), voiceId: crypto.randomUUID(), asset: voiceDerived?.asset || null, transcript: voiceDerived?.transcript || null,transcriptionRequested:voiceDerived?.transcriptionRequested===true };
    const mutation = state.captureMutation;
    const media = selectedMedia.map(({ id, key, filename, mime, blob }) => ({ id, key, filename, mime, blob }));
    if (voiceBlob && !mutation.asset) media.push({ id: mutation.voiceId, key: mutation.assetKey, filename: 'voice-note.' + (voiceBlob.type.includes('mp4') ? 'm4a' : 'webm'), mime: voiceBlob.type, blob: voiceBlob,...(mutation.transcript?.stream?{streamVoice:true}:{}),transcriptionRequested:mutation.transcriptionRequested });
    const kinds = new Set([...media.map(item => mediaKind(item.mime)), ...(mutation.asset ? ['audio'] : [])]);
    const kind = kinds.size === 1 ? [...kinds][0] : kinds.size > 1 ? 'file' : 'text';
    const body = { id: mutation.id, text: !original && mutation.transcript?.stream ? mutation.transcript.text : original, ...(state.config?.capabilities?.proactive_mode&&(kind==='text'||(voiceBlob&&!selectedMedia.length&&(mutation.transcript?.stream||mutation.transcriptionRequested)))?{task_capture:$('#askAfterSave').checked&&original.trim()?'digest':'new'}:{}), captured_at: mutation.capturedAt, kind, assets: mutation.asset ? [mutation.asset] : [], meta: { source: 'web', ...(mutation.transcript ? { transcript: mutation.transcript, ...(!original&&mutation.transcript.stream?{text_layer:'derived_transcript'}:{}) } : {}) } };
    await outbox.enqueue(owner, { id: mutation.id, key: mutation.key, kind: 'record', body, media,transcriptionRequested:mutation.transcriptionRequested,transcriptionAssetIDs:mutation.transcriptionRequested&&mutation.asset?[mutation.asset.id]:[], askFeedback: !!original.trim() && $('#askAfterSave').checked });
    if (!state.user || state.epoch !== epoch) return;
    state.lastCapturedId = mutation.id;
    if ($('#captureInput').value === original&&(!draftLease||captureHost.ownsWritingDraft(draftLease))){$('#captureInput').value='';if(draftLease)void captureHost.clearWritingDraft(draftLease);}
    discardVoice(); clearSelectedFiles(); state.captureMutation = null;
    if($('#application').dataset.sharedNavigation==='true' && $('#captureInput').value)clearPreviousCaptureStatus();
    else $('#captureStatus').textContent = wtext('Saved on this device · queued for sync.');
    companionPose('liveCaptureCompanion', 'saved', { motion: 'once', resetAfter: 1700 });
    await refreshOutbox();
    if (['captureInput', 'saveCapture'].includes(document.activeElement?.id) || document.activeElement === document.body) $('#captureInput')?.focus({ preventScroll: true });
    queued = true;
    performance.measure('tormie:record:save-visible', { start, end: performance.now() });
  } catch (error) {
    companionPose('liveCaptureCompanion', 'idle');
    if (state.user?.id === owner && $('#captureStatus')) paintIssue($('#captureStatus'), { title: wtext('Not saved yet.'), detail: error.message + ' ' + wtext('Save not confirmed. Your original remains in this tab.'), action: wtext('Try saving again'), actionId: 'retryCapture', retry: () => saveCapture() });
  } finally {
    if (state.epoch === epoch) { state.saving = false; composerControls?.update(); }
  }
  // The immutable original is durable now. Network delivery has its own lock,
  // so a slow acknowledgement must not block capturing the next original.
  if (queued && state.epoch === epoch && navigator.onLine) await flushOutbox();
}
async function sendMessage(automaticText) {
  if (state.sending || !state.user || chatKeyboard?.composing || $('#chatInput')?.matches(':disabled')) return false;
  const input = automaticText || $('#chatInput').value;
  const attachments = chatAttachments?.items || [];
  if (!input.trim() && !attachments.length) { notice('Write a message before sending your references.'); return false; }
  const owner = state.user.id, epoch = state.epoch;
  let queued = false;
  state.sending = true; companionPose('liveConversationCompanion', 'thinking', { motion: 'once' }); $('#sendButton').disabled = true; $('#chatStatus').textContent = wtext('Saving on this device…');
  clearIssue($('#chatStatus')); $('#chatStatus').textContent = wtext('Saving on this device…');
  composerControls?.update();
  const sources = [...state.contexts.map(({ recordId, version, text, coordinate }) => ({ record_id: recordId, version, quote: text, coordinate })),
    ...attachments.map(item => ({ record_id: item.recordId, version: 1, quote: '', coordinate: 'original_text', purpose: 'attachment' }))];
  if (sources.length > 20) { state.sending = false; composerControls?.update(); notice('Use at most 20 attachments and source references.'); return false; }
  try {
    const conversation = { ...(state.conversationID ? { conversation_id: state.conversationID } : {}), ...(state.conversationAgentID !== 'tormie' ? { agent_id: state.conversationAgentID } : {}) };
    const fingerprint = JSON.stringify({ input, sources, conversation });
    if (!state.messageMutation || state.messageMutation.fingerprint !== fingerprint) state.messageMutation = { fingerprint, id: crypto.randomUUID(), key: crypto.randomUUID() };
    const mutation = state.messageMutation;
    const originals = attachments.map(item => ({ id: item.recordId, key: item.recordKey, kind: 'record',
      body: { id: item.recordId, text: '', kind: mediaKind(item.mime), assets: [], captured_at: item.capturedAt, meta: { source: 'web', purpose: 'chat_attachment' } },
      media: [{ id: item.id, key: item.key, filename: item.filename, mime: item.mime, blob: item.blob }], askFeedback: false }));
    const pendingMessage = { id: mutation.id, key: mutation.key, kind: 'message', body: { id: mutation.id, text: input, sources, request_ai: true, ...conversation } };
    if (originals.length) await outbox.enqueueBatch(owner, [...originals, pendingMessage]);
    else await outbox.enqueue(owner, pendingMessage);
    if (!state.user || state.epoch !== epoch) return false;
    state.lastMessageId = mutation.id; state.messageAnchor = null; state.messageCursor = null;
    chatAttachments?.clear(attachments.map(item => item.id));
    if ($('#chatInput').value === input) $('#chatInput').value = '';
    state.contexts = state.contexts.filter(context => !sources.some(source => source.record_id === context.recordId && source.version === context.version));
    state.messageMutation = null; renderContexts();
    $('#chatStatus').textContent = wtext('Saved on this device · queued for sync.');
    await refreshOutbox();
    queued = true;
  } catch (error) { if (state.user?.id === owner && $('#chatStatus')) paintIssue($('#chatStatus'), { title: wtext('Message not saved yet.'), detail: error.message + ' ' + wtext('Save not confirmed. Your message remains in this tab.'), action: wtext('Try sending again'), actionId: 'retryMessage', retry: () => sendMessage() }); }
  finally {
    if (state.epoch === epoch) { state.sending = false; companionPose('liveConversationCompanion', 'idle'); composerControls?.update(); }
  }
  if (queued && state.epoch === epoch) {
    if (navigator.onLine) await flushOutbox();
    if (state.epoch === epoch && $('#messageScroller')) $('#messageScroller').scrollTop = $('#messageScroller').scrollHeight;
  }
  return queued;
}
async function sha256(blob) {
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, '0')).join('');
}
function watchRun(run, attempts = 0, origin = {}) {
  if (!run || !state.user) return;
  if(desktopApplication){if(['complete','failed','cancelled'].includes(run.status))void desktopApplication.refresh();return;}
  const epoch = state.epoch;
  const currentConversation = state.conversationID || state.primaryConversationID;
  if (!run.conversation_id || !currentConversation || run.conversation_id === currentConversation) {if(chatTools)chatTools.update(run);else assistantChat?.updateRun(run);}
  recordWork?.track(run, origin);
  const feedback = origin.kind === 'capture';
  if(feedback && ['complete','failed','cancelled'].includes(run.status) && state.config.capabilities?.conversation_contexts && state.records.length)
    void refreshRecordWork(state.records,state.request,epoch);
  function status(message, viewResponse = false) {
    if (state.epoch !== epoch) return;
    if (!feedback) {
      if (origin.messageId === state.lastMessageId && $('#chatStatus')) $('#chatStatus').textContent = message;
      return;
    }
    if (origin.recordId !== state.lastCapturedId || !$('#captureStatus')) return;
    $('#captureStatus').innerHTML = `<span>Saved to your account.</span> <span>${esc(message)}</span>`;
    if (viewResponse) {
      $('#captureStatus').insertAdjacentHTML('beforeend', ' <button type="button" class="quiet-button" id="viewCaptureResponse">View response</button>');
      $('#viewCaptureResponse').onclick = async () => {
        if(state.config.capabilities?.conversation_contexts){
          const result=await request('/record-work?record_ids='+origin.recordId);
          const work=result.work.find(row=>row.run_id===run.id);
          if(work && state.epoch===epoch)await openCommonWorkspace('conversation',workTarget(work));
          return;
        }
        await openWorkConversation({ run, message: { id: run.message_id, conversation_id: run.conversation_id } });
      };
    }
  }
  if (run.status === 'complete') { companionPose('liveConversationCompanion', 'idle'); loadMessages(null); status(feedback ? 'Brief response saved.' : 'Response saved.', true); return; }
  if (['failed', 'cancelled', 'unavailable', 'not_requested'].includes(run.status)) { companionPose('liveConversationCompanion', 'idle'); status((feedback ? 'Brief response unavailable. ' : 'Your message is saved. ') + (run.error?.message || (run.status === 'not_requested' ? 'No AI response was requested.' : 'The AI response is unavailable.'))); return; }
  if (attempts > 120) { companionPose('liveConversationCompanion', 'idle'); status(feedback ? 'Brief response is still pending. Refresh to check later.' : 'Your message is saved. The response is still pending; refresh to check later.'); return; }
  if (attempts === 0) companionPose('liveConversationCompanion', 'thinking', { motion: 'once' }); status(run.status === 'awaiting_approval' ? 'Review the connected service request below.' : feedback ? 'Waiting for a brief response…' : 'Saved. Waiting for Tormie…');
  const owner = state.user.id;
  const timer = setTimeout(async () => {
    state.runTimers.delete(timer);
    if (!state.user || state.user.id !== owner || state.epoch !== epoch) return;
    try { const result = await request('/runs/' + encodeURIComponent(run.id)); watchRun(result.run, attempts + 1, origin); }
    catch (error) { if (state.user?.id === owner && state.epoch === epoch) status('Saved. ' + error.message); }
  }, Math.min(1000 + attempts * 150, 5000));
  state.runTimers.add(timer);
}
function startPolling() {
  clearInterval(refreshTimer);
  if (!state.user || !$('#workspace') || !navigator.onLine || document.visibilityState !== 'visible') return;
  refreshTimer = setInterval(() => refresh({ silent: true }), 1500);
}
async function refresh({ silent = false } = {}) {
  if (!state.user || !$('#workspace') || !navigator.onLine || document.visibilityState !== 'visible' || state.busy || state.messageLoading || state.refreshing || state.saving || state.sending || state.transcribing || cardWorkspace?.menuOpen || $('#accountDialog').open) return;
  state.refreshing = true;
  try {
    if (Date.now() - state.sessionVerifiedAt >= 86400000) {
      // Renew only on the short session path; data/upload responses cannot
      // overwrite a newer tab's sign-in cookie.
      await request('/auth/session', { headers: { 'X-Tormie-User-ID': state.user.id } });
      state.sessionVerifiedAt = Date.now();
    }
    await flushOutbox(); if (state.user) await Promise.all([loadRecords(state.cursor, { silent }), loadMessages()]);
  } catch (error) { if (state.user) setStatus(error.message); }
  finally { state.refreshing = false; }
}
function updateOutboxSummary(items, epoch) {
  if (!state.user || state.epoch !== epoch) return;
  const summary = $('#outboxSummary'), button = $('#outboxButton');
  if (!items) {
    if (summary) { summary.hidden = false; button.textContent = wtext('Device outbox unavailable'); }
    return;
  }
  state.queued = items;
  desktopApplication?.setRecoveryCount(items.length);
  if (!summary) return;
  summary.hidden = !items.length;
  button.textContent = `On this device · ${items.length} waiting${items.some(item => item.status === 'blocked') ? ' · needs attention' : ''}`;
}
async function refreshOutbox() {
  if (!state.user) return;
  const owner = state.user.id, epoch = state.epoch;
  try { updateOutboxSummary(await outbox.list(owner), epoch); }
  catch { updateOutboxSummary(null, epoch); }
}
async function flushOutbox() {
  if (!state.user || !navigator.onLine || state.outboxFlushing) return;
  const owner = state.user.id, epoch = state.epoch;
  const flight = { owner, epoch, controller: new AbortController() };
  state.outboxFlushing = flight;
  updateOutboxConnectivity();
  let recordsChanged = false, messagesChanged = false, items, attempted = 0;
  try {
    items = await outbox.list(owner);
    updateOutboxSummary(items, epoch);
    // Save originals before optional work on records already acknowledged. The
    // stable sort preserves the causal order of unsaved conversation messages.
    for (const item of items.filter(entry => entry.status === 'pending').sort((a,b)=>Number(a.stage!=='pending')-Number(b.stage!=='pending'))) {
      if (!state.user || state.epoch !== epoch || !navigator.onLine) break;
      // A referring message waits for its queued originals, including a blocked
      // upload. createdAt ties and account refreshes cannot reverse this order.
      if (item.kind === 'message' && item.body.sources?.length) {
        const dependencies = await outbox.list(owner);
        if (dependencies.some(entry => entry.kind === 'record' && entry.stage === 'pending' && item.body.sources.some(source => source.record_id === entry.id))) continue;
      }
      if(attempted>=10)break;
      attempted++;
      let accountAcknowledged = ['feedback','transcription','transcription_wait','transcription_review'].includes(item.stage);
      try {
        let waiting = item;
        if (item.stage === 'pending') {
          for (const original of waiting.media || []) {
            if (original.uploaded) continue;
            const uploaded = await request('/assets', { method: 'POST', body: original.blob, headers: { 'Content-Type': original.mime, 'X-Filename': encodeURIComponent(original.filename), 'X-Content-SHA256': original.sha256 || await sha256(original.blob) }, idempotencyKey: original.key, signal: flight.controller.signal, expectedUserID: owner });
            const asset = canonicalAsset(uploaded.asset);
            if (!asset || asset.sha256 !== original.sha256 || asset.size_bytes !== original.blob.size) throw new APIError('The service did not confirm the original file bytes. The device copy is retained.', 502, 'sync_asset_ack_invalid');
            waiting = await outbox.mediaUploaded(owner, item.id, original.id, asset);
            if (!waiting) break;
          }
          if (!waiting) continue;
          if (!state.user || state.epoch !== epoch) break;
          const result = await request(item.kind === 'record' ? '/records' : '/messages', { method: 'POST', body: waiting.body, idempotencyKey: item.key, signal: flight.controller.signal, expectedUserID: owner });
          if ((item.kind === 'record' ? result.record?.id : result.message?.id) !== item.id) throw new APIError('The service did not confirm this queued item. Its device original is retained.', 502, 'sync_ack_invalid');
          accountAcknowledged = true;
          if (item.kind === 'record') { recordsChanged = true; if (onboardingGuide) onboardingGuide.recordSaved(item.id); else if (capabilitySession?.epoch === epoch) capabilitySession.acknowledgedRecordID ||= item.id; } else messagesChanged = true;
          waiting = await outbox.acknowledge(owner, item.id,result.record);
          if (!state.user || state.epoch !== epoch) break;
          if (item.id === state.lastCapturedId && $('#captureStatus')) $('#captureStatus').textContent = wtext('Saved to your account.') + ($('#captureInput').value ? ' ' + wtext('Your newer words are still a draft.') : '');
          if (item.id === state.lastMessageId && $('#chatStatus')) $('#chatStatus').textContent = wtext('Message saved to your account.');
          if (item.kind === 'message') watchRun(result.run, 0, { kind: 'message', messageId: item.id, sources: waiting?.body?.sources || item.body.sources || [] });
        }
        if(waiting?.stage==='transcription'){
          if(!waiting.transcriptionBody?.asset_ids?.length)throw new APIError('Original saved. Review the selected recordings before transcription.',409,'sync_transcription_selection');
          const admitted=await request('/records/'+encodeURIComponent(waiting.id)+'/transcription',{method:'POST',...guardUnstampedSource(waiting.transcriptionBody),body:waiting.transcriptionBody,idempotencyKey:waiting.transcriptionKey,signal:flight.controller.signal,expectedUserID:owner});
          if(admitted.record?.id!==waiting.id||!admitted.job?.id)throw new APIError('Original saved. Transcription request was not confirmed.',502,'sync_transcription_ack_invalid');
          waiting=await outbox.transcriptionAdmitted(owner,waiting.id,admitted);recordsChanged=true;
          continue;
        }
        if(waiting?.stage==='transcription_wait'){
          const progress=await request('/records/'+encodeURIComponent(waiting.id)+'/transcription',{signal:flight.controller.signal,expectedUserID:owner});
          if(progress.record?.id!==waiting.id||(progress.record.user_id&&progress.record.user_id!==owner))throw new APIError('The service did not confirm this original.',502,'sync_transcription_ack_invalid');
          waiting=await outbox.transcriptionProgress(owner,waiting.id,progress);recordsChanged=true;
        }
        if (waiting?.stage === 'feedback') {
          if (!state.user || state.epoch !== epoch) break;
          const eventVersion = waiting.feedbackBody?.expected_version ?? waiting.feedbackVersion ?? 1;
          const feedback = await request('/records/' + encodeURIComponent(waiting.id) + '/feedback', { method: 'POST', ...guardUnstampedSource(waiting.feedbackBody), body: { ...(waiting.feedbackBody || {}), expected_version: eventVersion, trigger: 'note.created' }, idempotencyKey: waiting.key + ':feedback', signal: flight.controller.signal, expectedUserID: owner });
          if (!feedback.run?.id) throw new APIError('The original is saved. The brief response request was not confirmed.', 502, 'sync_feedback_ack_invalid');
          await outbox.remove(owner, waiting.id);
          if (!state.user || state.epoch !== epoch) break;
          watchRun(feedback.run, 0, { kind: 'capture', recordId: waiting.id });
        }
      } catch (error) {
        if (!state.user || state.epoch !== epoch || error.status === 401) break;
        if(item.followupIntent&&error.status===409){await outbox.reviewFollowup(owner,item.id);continue;}
        if (accountAcknowledged && error.code?.startsWith('outbox_')) notice('Saved to your account. The device queue could not be updated; retrying will reuse the same save.');
        const retryable = error.status === 0 || error.status === 429 || error.retryable === true || (error.status >= 500 && error.retryable !== false);
        if (!retryable && !error.code?.startsWith('outbox_')) await outbox.block(owner, item.id, error);
        if (item.id === state.lastCapturedId && $('#captureStatus') && !accountAcknowledged) $('#captureStatus').textContent = retryable ? wtext('Saved on this device · queued for sync. Account save not confirmed; retries reuse the same save ID.') : wtext('Saved on this device · sync blocked. Open the outbox to retry or export the original.');
        if (item.id === state.lastMessageId && $('#chatStatus') && !accountAcknowledged) $('#chatStatus').textContent = wtext(retryable ? 'Saved on this device · queued for sync.' : 'Saved on this device · sync blocked. Open the outbox to retry or export.');
        if (retryable || error.code?.startsWith('outbox_')) {
          if(item.kind==='record'&&accountAcknowledged)continue;
          break;
        }
      }
    }
  } catch { /* A failed read never removes or publishes a queued original. */ }
  finally {
    if (state.outboxFlushing === flight) state.outboxFlushing = null;
    updateOutboxConnectivity();
    if (state.user && state.epoch === epoch) {
      if (attempted) await refreshOutbox();
      else if (!items) updateOutboxSummary(null, epoch);
      if (recordsChanged) {if(desktopApplication)await desktopApplication.refresh();else await loadRecords(state.cursor, { silent: true });}
      if (messagesChanged) await loadMessages();
    }
  }
}
function updateOutboxConnectivity() {
  const control = $('#syncOutbox');
  if (control) control.disabled = !navigator.onLine || !!state.outboxFlushing;
}
async function showOutbox() {
  if (!state.user) return;
  const owner = state.user.id, epoch = state.epoch;
  try {
    const items = await outbox.list(owner);
    if (!state.user || state.epoch !== epoch) return;
    dialog('On this device', `<p class="dialog-note">Only this account’s queued notes and messages appear here. “Queued for sync” means the device confirmed storage; it does not mean the service has saved it. Signing out keeps these obligations on this device. Download binary originals separately; the JSON export contains text and metadata.</p>${items.map(item => `<article class="queued-item" data-queued-id="${token(item.id)}"><strong>${item.kind === 'record' ? 'Record' : 'Message'} · ${item.stage==='transcription_review'?'Original saved to account · brief response needs review':item.stage==='transcription_wait'?'Original saved to account · waiting for transcription':item.stage==='transcription'?'Original saved to account · transcription admission waiting':item.stage === 'feedback' ? 'Original saved to account · brief response waiting' : item.status === 'blocked' ? 'Sync blocked' : 'Queued for sync'}</strong><pre class="original-content">${esc(item.body.text || 'Original media reference')}</pre>${item.kind === 'record' ? `<label class="ask-option"><input type="checkbox" data-queued-feedback="${token(item.id)}" ${item.askFeedback ? 'checked' : ''} ${item.stage !== 'pending' ? 'disabled' : ''}> Brief response after saving</label>` : (item.body.sources || []).map(source => `<p class="muted">${sourceTextLabel(source)} · version ${token(source.version)}<br>${esc(source.quote || '')}</p>`).join('')}${item.error ? `<p class="inline-error">${esc(item.error.message)}</p>${item.stage==='transcription_review'?`<button data-review-followup="${token(item.id)}" class="quiet-button">Review saved record</button><button data-cancel-followup="${token(item.id)}" class="quiet-button">Cancel brief response</button>`:`<button data-retry-queued="${token(item.id)}" class="quiet-button">Retry this item</button>`}` : ''}</article>`).join('') || '<p>No queued items for this account.</p>'}<div class="dialog-actions"><button id="exportOutbox" class="quiet-button" ${items.length ? '' : 'disabled'}>Export text and metadata</button><button id="syncOutbox" class="solid-button" ${navigator.onLine ? '' : 'disabled'}>Sync now</button></div>`);
    updateOutboxConnectivity();
    for (const item of items) for (const media of item.media || []) {
      if (!(media.blob instanceof Blob)) continue;
      const row = document.querySelector(`[data-queued-id="${CSS.escape(item.id)}"]`);
      const link = document.createElement('a'); link.className = 'queued-original-download';
      const url = URL.createObjectURL(media.blob); dialogURLs.push(url);
      link.href = url; link.download = media.filename; link.textContent = wtext('Download queued original') + ' · ' + media.filename;
      row.append(link);
    }
    document.querySelectorAll('[data-queued-feedback]').forEach(input => input.onchange = async () => { try { await outbox.feedbackIntent(owner, input.dataset.queuedFeedback, input.checked); await refreshOutbox(); } catch (error) { notice(error.message); } });
    document.querySelectorAll('[data-retry-queued]').forEach(button => button.onclick = async () => { try { await outbox.retry(owner, button.dataset.retryQueued); await flushOutbox(); if (state.user?.id === owner) await showOutbox(); } catch (error) { notice(error.message); } });
    document.querySelectorAll('[data-review-followup]').forEach(button => button.onclick = () => { const item=items.find(value=>value.id===button.dataset.reviewFollowup); if(item)void openOriginal(item.id,item.reviewVersion).catch(error=>notice(error.message)); });
    document.querySelectorAll('[data-cancel-followup]').forEach(button => button.onclick = async () => { try { await outbox.remove(owner,button.dataset.cancelFollowup); if(state.user?.id===owner){await refreshOutbox();await showOutbox();} } catch(error){notice(error.message);} });
    $('#syncOutbox').onclick = async () => { $('#syncOutbox').disabled = true; await flushOutbox(); if (state.user?.id === owner) await showOutbox(); };
    $('#exportOutbox').onclick = async () => {
      try {
        const currentItems = await outbox.list(owner);
        if (state.user?.id !== owner || state.epoch !== epoch) return;
        const metadataItems = currentItems.map(item => ({ ...item, media: (item.media || []).map(({ blob, ...metadata }) => ({ ...metadata, size_bytes: blob?.size || 0, original_download: 'Download this original separately using the queued-original link.' })) }));
        const content = { format: 'tormie-outbox-v1', exportedAt: new Date().toISOString(), accountId: owner, originals: 'Binary originals are available as separate downloads; they are not embedded in JSON.', items: metadataItems };
        const url = URL.createObjectURL(new Blob([JSON.stringify(content, null, 2)], { type: 'application/json' }));
        const link = document.createElement('a'); link.href = url; link.download = 'tormie-queued-originals.json'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch (error) { notice(error.message); }
    };
  } catch (error) { notice(error.message); }
}
function deviceDataSettings() {
  if(!state.user)return;
  const owner=state.user.id,epoch=state.epoch;
  dialog('Data on this device','<p class="dialog-note">Manage queued work and recover uploaded originals for this account.</p><div class="dialog-actions"><button id="accountOutbox" class="quiet-button">Device outbox</button><button id="recoverUploads" class="quiet-button">Recover unsaved uploads</button><button id="importInstructions" class="quiet-button">Import instructions</button><button id="accountDiagnostics" class="quiet-button">Connection details</button>'+(connections?'<button id="accountConnections" class="quiet-button">Tormie’s connections</button>':'')+'<button id="productFeedbackButton" class="quiet-button">Send feedback</button></div><p><a class="companion-gallery-link" href="/companion/">Explore the character ↗</a></p>');
  const bind=(id,operation)=>{$(id).onclick=()=>{if(state.user?.id===owner&&state.epoch===epoch)operation();};};
  bind('#accountOutbox',showOutbox);bind('#recoverUploads',recoverUploads);bind('#importInstructions',importDialog);bind('#accountDiagnostics',diagnostics);if(connections)bind('#accountConnections',()=>connections.open());bind('#productFeedbackButton',()=>openProductFeedback({owner,dialog,request}));
}
function account(options={}) {
  if(options.section==='data'){deviceDataSettings();return;}
  if(sharedWorkspaceAvailable(state.config)&&!options.legacy){void openCommonWorkspace('settings');return;}
  const identities = state.user.identities || (state.user.providers || []).map(provider => ({ provider }));
  dialog('Your account', `<div class="profile-identity"><tormie-companion state="wave" motion="once"></tormie-companion><div><strong>Tormie</strong><p><a class="companion-gallery-link" href="/companion/">Explore the character ↗</a></p></div></div><p>${esc(state.user.email || 'Signed in')}</p>${state.config.auth?.mode === 'local' ? '<p class="dialog-note">Local development account. Records live on this service; cross-device access needs a reachable shared service.</p>' : ''}<details id="accountDetails"><summary>Sign-in and account details</summary><div class="account-id"><span>Account ID</span><code>${esc(state.user.id || state.user.uuid)}</code></div><p class="dialog-note">Link another sign-in with the same verified email to keep this account and its records. A different email, including an Apple private-relay address, uses a separate account.</p><h3>Connected sign-ins</h3>${identities.length ? identities.map(identity => `<div class="dialog-row"><span>${esc(identity.provider)}${identity.email ? '<small>' + esc(identity.email) + '</small>' : ''}</span><span class="muted">Connected</span></div>`).join('') : '<p class="muted">Email sign-in</p>'}<div class="provider-group">${linkProviderButtons()}</div></details><div class="dialog-actions"><button id="signOut" class="quiet-button">Sign out</button></div><p id="accountError" class="inline-error" role="alert" hidden></p>`);
  $('#accountDetails').insertAdjacentHTML('beforebegin', `<button id="accountOutbox" class="quiet-button">Device outbox</button><button id="recoverUploads" class="quiet-button">Recover unsaved uploads</button><details><summary>${identities.some(identity => identity.provider === 'email') ? 'Update email password' : 'Add email password'}</summary><form id="passwordForm"><p class="muted">Changes the password for this account. Your account ID and records stay the same.</p><label for="newPassword">New password</label><input id="newPassword" type="password" autocomplete="new-password" minlength="6" maxlength="256" required><button type="submit" id="savePassword" class="solid-button">Save password</button><p id="passwordStatus" role="status"></p></form></details>`);
  $('#accountDetails').insertAdjacentHTML('beforebegin', '<button id="productFeedbackButton" type="button" class="quiet-button">Send feedback</button>');
  $('#productFeedbackButton').onclick = () => openProductFeedback({ owner: state.user.id, dialog, request });
  if (state.config.capabilities?.cli_knowledge_read === true || state.config.capabilities?.cli_device_login === true) {
    $('#accountDetails').insertAdjacentHTML('beforebegin', '<button type="button" id="accountDeveloper" class="quiet-button">Developer access</button>');
    $('#accountDeveloper').onclick = () => {
      $('#accountDialog').close();
      void openCommonWorkspace('settings', {section: 'developer'});
    };
  }
  mountAccountGuideButton(capabilitySession);
  mountAccountConnections(capabilitySession);
  $('#accountOutbox').onclick = showOutbox;
  $('#recoverUploads').onclick = () => recoverUploads();
  $('#recoverUploads').insertAdjacentHTML('afterend', '<button type="button" id="importInstructions" class="quiet-button">Import instructions</button><button type="button" id="accountDiagnostics" class="quiet-button">Connection details</button>');
  $('#importInstructions').onclick = importDialog;
  $('#accountDiagnostics').onclick = diagnostics;
  bindProviders($('#dialogBody'), true);
  $('#passwordForm').onsubmit = async event => {
    event.preventDefault(); $('#savePassword').disabled = true;
    try { const result = await request('/auth/email/password', { method: 'POST', body: { password: $('#newPassword').value } }); if (result.user) state.user = result.user; $('#newPassword').value = ''; $('#passwordStatus').textContent = wtext('Password updated for this account.'); }
    catch (error) { if ($('#passwordStatus')) $('#passwordStatus').textContent = error.message; }
    finally { if ($('#savePassword')) $('#savePassword').disabled = false; }
  };
  $('#signOut').onclick = async () => {
    const button = $('#signOut'), epoch = state.epoch;
    button.disabled = true;
    try {
      await sharedBrowserWorkspace?.prepareBoundary();
      if (epoch === state.epoch && button.isConnected) await signOutBrowser();
    } catch (error) {
      const status = $('#accountError');
      if (epoch === state.epoch && button.isConnected && status) {
        status.hidden = false;
        status.textContent = error.message;
        button.disabled = false;
      }
    }
  };
}
async function recoverUploads(cursor = null, previous = []) {
  dialog('Recover unsaved uploads', '<p class="dialog-note">These originals reached your account but are not yet part of a saved note. You can download them or choose “Save as note”. No AI request is made.</p><div id="recoveryList" role="status">Loading uploaded originals…</div><div id="recoveryPages" class="page-controls"></div>');
  const revision = dialogRevision;
  const params = new URLSearchParams({ unattached: 'true', limit: '50' });
  if (cursor) params.set('cursor', cursor);
  try {
    const result = await request('/assets?' + params);
    if (revision !== dialogRevision || !$('#accountDialog').open) return;
    const assets = (Array.isArray(result.assets) ? result.assets : []).slice(0, 50).map(canonicalAsset).filter(Boolean);
    $('#recoveryList').innerHTML = assets.length ? assets.map(asset => `<article class="recovery-upload" data-recovery-asset="${token(asset.id)}"><div><strong>${esc(asset.filename || 'Original upload')}</strong><span class="muted">${esc(asset.mime_type || 'File')} · ${Number(asset.size_bytes || 0).toLocaleString()} bytes${asset.created_at ? ' · ' + esc(date(asset.created_at)) : ''}</span></div><div class="recovery-actions"><a href="${esc(safeMediaURL(asset.url, state.user?.id))}" download="${esc(asset.filename || 'original')}">Download original</a><button type="button" class="quiet-button" data-recover-upload="${token(asset.id)}">Save as note</button></div><p class="recovery-status muted" role="status">Uploaded original · not yet a note</p></article>`).join('') : '<p>No unsaved uploads were found in this account.</p>';
    const next = typeof result.next_cursor === 'string' ? result.next_cursor : null;
    $('#recoveryPages').innerHTML = `<button type="button" id="newerUploads" class="quiet-button" aria-label="Newer uploads" ${previous.length ? '' : 'disabled'}>← Newer</button><span>Up to 50 uploads per page</span><button type="button" id="olderUploads" class="quiet-button" aria-label="Older uploads" ${next ? '' : 'disabled'}>Older →</button>`;
    $('#newerUploads').onclick = () => { if (previous.length) recoverUploads(previous.at(-1), previous.slice(0, -1)); };
    $('#olderUploads').onclick = () => { if (next) recoverUploads(next, [...previous, cursor]); };
    document.querySelectorAll('[data-recover-upload]').forEach(button => button.onclick = async () => {
      const asset = assets.find(item => item.id === button.dataset.recoverUpload);
      if (!asset || button.disabled) return;
      button.disabled = true;
      const status = button.closest('[data-recovery-asset]').querySelector('.recovery-status');
      status.textContent = wtext('Saving as a note…');
      const kind = asset.mime_type?.startsWith('audio/') ? 'audio' : asset.mime_type?.startsWith('image/') ? 'image' : asset.mime_type?.startsWith('video/') ? 'video' : 'file';
      try {
        // The deterministic key and bounded, canonical payload survive a reload
        // or an uncertain response without creating a second recovery record.
        await request('/records', { method: 'POST', body: { text: '', kind, assets: [asset], meta: { source: 'web', recovered_upload: true } }, idempotencyKey: 'recover-upload:' + state.user.id + ':' + asset.id });
        if (revision !== dialogRevision) return;
        status.textContent = wtext('Saved as a note. The original is retained.'); button.textContent = wtext('Saved');
        state.cursor = null; state.previous = []; state.query = ''; $('#queryInput').value = '';
        await loadRecords(null);
      } catch (error) {
        if (revision !== dialogRevision) return;
        status.textContent = error.message + ' ' + wtext('Save not confirmed. Retry to check the same save.'); button.disabled = false;
      }
    });
  } catch (error) {
    if (revision !== dialogRevision || !$('#recoveryList')) return;
    $('#recoveryList').innerHTML = `<p class="inline-error" role="alert">${esc(error.message)}</p><button id="retryRecovery" class="quiet-button">Try again</button>`;
    $('#retryRecovery').onclick = () => recoverUploads(cursor, previous);
  }
}
function importDialog() {
  dialog('Import instructions', `<p>Import a flomo ZIP archive with the Tormie command-line tool. It preserves original text, dates and media.</p><p class="dialog-note">Browser archive upload is not available yet. Imports never request AI feedback. Reimporting the same archive skips existing records.</p><details><summary>Local import steps</summary><p>Sign in to the same service and account with the Tormie command-line tool, then check the archive before applying it.</p><pre class="original-content">tormie import flomo --input /path/to/archive.zip --dry-run\ntormie import flomo --input /path/to/archive.zip --apply</pre><p class="dialog-note">The export timezone defaults to Asia/Shanghai. Set --timezone if the archive uses a different timezone.</p><p class="muted">Account ID: ${esc(state.user.id)}</p></details><div class="dialog-actions"><button id="refreshImported" class="solid-button">Refresh records</button></div>`);
  $('#refreshImported').onclick = async () => { state.cursor = null; state.previous = []; await loadRecords(null); $('#accountDialog').close(); };
}
// The compatibility form still owns its tab-only preview and explicit upload.
// Share microphone, privacy, pause and caption handling with the full composer.
const voiceIdentity = () => state.user ? { origin: location.origin, userId: state.user.id, generation: state.epoch } : null;
const liveAvailable = () => state.config?.voice?.live_captions === true;
function updateVoiceChoice() {
  const choice = $('#liveVoiceChoice');
  if (choice) choice.hidden = !liveAvailable() || !!legacyVoice;
}
function recordVoice() {
  if (legacyVoice) {
    if (voiceBlob) notice('Save or discard the current recording before starting another.');
    else void legacyVoice.capture.stopRecording();
    return;
  }
  if (!state.user || state.saving || state.transcribing) return;
  const preview = $('#voicePreview'), live = document.createElement('div');
  live.className = 'capture-live-words';
  live.tabIndex = 0;
  live.hidden = true;
  live.setAttribute('role','region');
  live.setAttribute('aria-label','Live transcript');
  const pause = document.createElement('button');
  pause.className = 'quiet-button';
  pause.type = 'button';
  pause.hidden = true;
  const cancel = document.createElement('button');
  cancel.className = 'quiet-button';
  cancel.type = 'button';
  cancel.textContent = wtext('Cancel recording');
  const timer = document.createElement('time');
  timer.className = 'legacy-voice-time';
  preview.replaceChildren(live, timer, pause, cancel);
  preview.hidden = false;
  const session = legacyVoice = { state: 'pending', elapsed: 0 };
  updateVoiceChoice();
  clearPreviousCaptureStatus();
  void loadWorkspaceStyles(['capture-media.css']);
  const withLive = liveAvailable() && $('#liveVoiceEnabled').checked;
  const bridge = withLive ? { ...createLiveCaptionBridge({ connect:createCaptionTransport({getIdentity: voiceIdentity}) }), leadFrames: state.config?.voice?.live_lead_frames } : null;
  const tick = () => {
    const elapsed = session.elapsed + (session.started ? performance.now() - session.started : 0);
    const seconds = Math.floor(elapsed / 1000);
    timer.textContent = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2,'0');
  };
  // Old servers have no workspace media drafts. Do not silently persist this
  // tab's recording or opt it in to a file transcription when it is saved.
  let scratch;
  const drafts = { read: async () => scratch, save: async (_, value) => { scratch = value; } };
  session.capture = createCaptureMedia({
    getIdentity: voiceIdentity, request, drafts, liveCaptions: bridge, captureVoice: { root: live, available: () => withLive },
    onChange: (items, details) => {
      if (legacyVoice !== session) return;
      if (details.pendingPermission) {
        $('#captureStatus').textContent = wtext('Waiting for microphone access…');
      } else if (details.recording) {
        if (!session.clock) {
          session.clock = setInterval(tick, 300);
          companionPose('liveCaptureCompanion', 'listening', { motion:'once' });
          $('#voiceButton').innerHTML = desktopIcon('stop',18);
        }
        if (details.paused && session.started) {
          session.elapsed += performance.now() - session.started;
          session.started = null;
        }
        if (!details.paused) session.started ??= performance.now();
        session.state = details.paused ? 'paused' : 'recording';
        tick();
        pause.hidden = !window.MediaRecorder?.prototype?.pause;
        pause.textContent = wtext(details.paused ? 'Resume recording' : 'Pause recording');
        $('#captureStatus').textContent = wtext(details.paused ? 'Paused · Stop to review.' : 'Recording · microphone active. Stop to review before saving.');
      } else if (items.length) {
        if (!voiceBlob) {
          session.state = 'inactive';
          clearInterval(session.clock);
          companionPose('liveCaptureCompanion', 'idle');
          $('#voiceButton').innerHTML = desktopIcon('mic',18);
          reviewVoice(items[0].blob);
        }
        const words = $('#voiceWords');
        session.state = details.finalizing ? 'pending' : 'inactive';
        if (!session.reviewed && !voiceDerived?.asset && !voiceDerived?.transcriptionRequested) {
          if (items[0].transcript?.stream) voiceDerived = { transcript: items[0].transcript };
          words.textContent = items[0].liveCaption || '';
          words.hidden = !words.textContent;
        }
        if (!details.finalizing && !words.hidden) {
          words.contentEditable = 'plaintext-only';
          words.oninput = () => {
            session.reviewed = true;
            state.captureMutation = null;
            voiceDerived = { transcript: { text: words.innerText, provider: 'user-edited', stream:true, derived:true, edited:true } };
          };
        }
        $('#transcribeVoice').disabled = !!details.finalizing;
        if (voiceDerived?.transcript?.stream) {
          $('#transcribeVoice').textContent = wtext('Transcribe again');
          $('#transcriptionScope').textContent = wtext('Edit the words above. The original audio is retained.');
        }
      } else {
        discardVoice();
        $('#captureStatus').textContent = details.status;
      }
      composerControls?.update();
    },
  });
  pause.onclick = () => session.capture.togglePause();
  cancel.onclick = () => session.capture.cancelRecording();
  void session.capture.startRecording({audioOnly:!withLive});
}
function reviewVoice(blob) {
  voiceBlob = blob;
  voiceURL = URL.createObjectURL(voiceBlob);
  $('#voicePreview').innerHTML = '<div id="voiceWords" aria-label="Live transcript preview" dir="auto" hidden></div><div data-recording-preview></div><a id="downloadVoice" download="voice-note.webm">Download original audio</a><button type="button" id="discardVoice" class="quiet-button">Discard recording</button><button type="button" id="transcribeVoice" class="quiet-button" aria-describedby="transcriptionScope">Create transcript</button><p id="transcriptionScope" class="muted">Create transcript uploads this audio for transcription. The original is retained.</p><p id="transcriptStatus" class="muted" role="status"></p>';
  previewPlayer?.dispose();
  previewPlayer = createVoicePlayer({localURL:voiceURL,compact:false,waveformEnabled:false});
  $('#voicePreview [data-recording-preview]').append(previewPlayer.element);
  $('#discardVoice').onclick = discardVoice;
  $('#downloadVoice').href = voiceURL;
  $('#downloadVoice').download = 'voice-note.' + (voiceBlob.type.includes('mp4') ? 'm4a' : 'webm');
  if(state.config?.capabilities?.voice_jobs===true)$('#transcriptionScope').textContent=wtext('Transcription starts after this recording is saved as a note. The original audio is retained.');
  $('#transcribeVoice').onclick = transcribeVoice;
  $('#captureStatus').textContent = wtext('Original audio · not saved. Save keeps its original bytes on this device before upload.');
}
function discardVoice() {
  companionPose('liveCaptureCompanion', 'idle');
  const session = legacyVoice;
  legacyVoice = null;
  if (session) {
    clearInterval(session.clock);
    session.capture.dispose();
    if ($('#captureStatus') && !state.saving) $('#captureStatus').textContent = '';
    if ($('#voiceButton')) $('#voiceButton').innerHTML = desktopIcon('mic',18);
  }
  previewPlayer?.dispose();previewPlayer=null;
  if (voiceURL) URL.revokeObjectURL(voiceURL);
  voiceBlob = null; voiceURL = null; voiceDerived = null;
  if ($('#voicePreview')) { $('#voicePreview').replaceChildren(); $('#voicePreview').hidden = true; }
  updateVoiceChoice();
  composerControls?.update();
}
async function transcribeVoice() {
  if(state.config?.capabilities?.voice_jobs===true&&voiceBlob){voiceDerived={transcriptionRequested:true};$('#transcriptStatus').textContent=wtext('Transcription will start after this note is saved.');$('#transcribeVoice').textContent=wtext('Transcribe after saving');return;}
  if (!voiceBlob || !$('#transcribeVoice') || state.saving || state.transcribing) return;
  state.transcribing = true;
  composerControls?.update();
  $('#transcribeVoice').disabled = true; $('#saveCapture').disabled = true;
  $('#transcriptStatus').textContent = wtext('Uploading original audio for transcription…');
  const blob = voiceBlob;
  try {
    const result = await request('/voice/transcribe', { method: 'POST', body: blob, headers: { 'X-Filename': encodeURIComponent('voice-note.' + (blob.type.includes('mp4') ? 'm4a' : 'webm')) } });
    if (voiceBlob !== blob) return;
    voiceDerived = result;
    $('#transcriptStatus').textContent = wtext('Derived transcript · original audio retained') + ': ' + result.transcript.text;
    $('#transcribeVoice').textContent = wtext('Transcript created');
  } catch (error) {
    if (voiceBlob === blob && error.asset) voiceDerived = { asset: error.asset };
    if ($('#transcriptStatus')) { $('#transcriptStatus').textContent = error.message + (error.asset ? ' ' + wtext('Find this original later in Account → Recover unsaved uploads, or save it as a note now.') : ' ' + wtext('Original audio stays in this tab.')); $('#transcribeVoice').disabled = false; }
  }
  finally { state.transcribing = false; composerControls?.update(); }
}
function diagnostics() {
  const timings = api.timings.slice(-8);
  dialog('Connection details', `<div class="dialog-row"><span>Storage</span><span class="muted">Tormie account service</span></div><div class="dialog-row"><span>Account record cache</span><span class="muted">Not used</span></div><div class="dialog-row"><span>Explicitly saved offline notes, messages and media</span><span class="muted">Device outbox · pending account sync</span></div><div class="dialog-row"><span>Unsaved drafts and unqueued originals</span><span class="muted">Open tab only</span></div><p class="dialog-note">An account save is confirmed only after the service acknowledges it. Queued items use separate device storage until then. Cross-device updates need a connection. Timing measurements contain operation names and durations only.</p>${timings.map(item => `<div class="dialog-row"><span>${esc(item.operation)}</span><span class="muted">${item.durationMs} ms</span></div>`).join('')}`);
}
window.addEventListener('offline', () => { updateOutboxConnectivity(); startPolling(); setStatus(); });
window.addEventListener('online', () => { updateOutboxConnectivity(); if (bootNeedsRetry && !pendingAuthAttempt) { boot(); return; } retryWorkspaceConfiguration(); startPolling(); setStatus(); refresh({ silent: true }); });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && bootNeedsRetry && !pendingAuthAttempt) { boot(); return; } startPolling(); if (document.visibilityState === 'visible') refresh({ silent: true }); });
window.addEventListener('beforeunload', event => {
  if ($('#captureInput')?.value || $('#chatInput')?.value || selectedMedia.length || voiceBlob || legacyVoice || state.saving || state.sending) { event.preventDefault(); event.returnValue = ''; }
});
export {boot as openWorkspace};
