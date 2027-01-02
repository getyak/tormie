import {applyTaskCard} from './task-card.mjs';
import {mountChatCards} from './chat-card-mount.mjs';
import {openLiveCall} from './live-call.mjs';
import {renderAnswerView} from './answer-view.mjs';
import {reviewTranscript} from './transcript-review.mjs';
import {ruleParts,scheduleDate} from './task-schedule.mjs';
import {presentation,translator,activeTranslator} from './interface-language.mjs';
const tx=(key,args)=>activeTranslator()(key,args);
const findRetryConnectionMessage=()=>tx('chat.retryConnectFailed');
import {openMcpReview,connectionReviewID} from './chat-mcp.mjs';
import {agentSwitcher} from './agent-switcher.mjs';
import {validatePrivacy} from './account-privacy.mjs';
import {agentPortrait} from './agent-identity.mjs';
import {imagePreviewURL,supportsImagePreview} from './api.mjs';
import {runEventDecoder, committedReply, mergeMessageReceipt, resolveTimeline, timelineInventory} from './conversation-timeline.mjs';
export {mergeMessageReceipt};
import {revealReply} from './reply-ink.mjs';
import {replyExcerpt} from './reply-excerpt.mjs';
import { WorkspaceDrafts, workspaceIdentity, identityKey } from './workspace-drafts.mjs';
import { WorkspaceDelivery, discussionReceiptKey } from './workspace-delivery.mjs';
import { chatAttachment } from './chat-attachment.mjs';
import { createCaptureMedia } from './capture-media.mjs';
import { chatReplyMarkdown, markdown } from './workspace-markdown.mjs';
import { chatDiagnosticLog, createChatTools, isStopReplyCommand } from './workspace-chat-tools.mjs';
import {chatSpacePreview} from './desktop-pages.mjs';
import {desktopCard,desktopMarkdown} from './desktop-view.mjs';
import { createCardCitations } from './card-citations.mjs';
import { citationFromHref, citationKey, pendingCitationText } from './card-citation-core.mjs';
import { collectMessageCitationSources, replySources } from './insight-sources.mjs';
import { readCitationSource } from './card-citation-read.mjs';
import { createChatKeyboard } from './chat-keyboard.mjs';
import { icon } from './desktop-icons.mjs';
import {discussionClose,labelDiscussionClose} from './desktop-companion.mjs';
import {createVoiceReplyPlayer,pruneVoiceReplyPlayers,disposeVoiceReplyPlayers} from './chat-voice-reply.mjs';
import { idlePollAge } from './desktop-feed.mjs';

// The paper companion is articulated at chat size. The eyes, folded corner
// and sleeve can move without shifting the reading column or fetching a pose.
export const replyActivityCharacter = `<svg class="reply-activity-character" viewBox="0 0 64 66" aria-hidden="true" focusable="false" fill="#fff9ec" stroke="#39362f" stroke-width="1.75" stroke-linejoin="round" stroke-linecap="round">
  <ellipse cx="32" cy="62" rx="16" ry="2.4" stroke="none" fill="#362f2224"/>
  <path d="M42 43q13 9 6 14l-6 1M24 41Q12 56 21 58q-1 6 9 3l3-2q15 7 13-3l-4-16"/>
  <path d="M20 53q2-7 6-9l14 1-13 4z" fill="#ded4c1" stroke="none"/>
  <g class="spirit-head">
    <path d="M6 31C9 22 4 12 20 7Q31 3 39 3Q42 3 45 7L56 19C59 22 54 28 58 34Q65 50 43 47Q34 49 22 46Q0 46 6 31Z"/>
    <path d="M5 37Q11 46 23 44Q42 49 58 41Q55 49 43 46Q35 48 22 45Q7 45 5 37" stroke="none" fill="#e2d8c6"/>
    <path class="spirit-fold" d="M39 3Q42 3 45 7L56 19Q38 23 34 14Q40 19 44 18Q43 5 39 3Z" fill="#acc0a4" stroke-width="1.35"/>
    <path d="M33 13Q39 21 55 19" stroke-width="1.3" fill="none"/>
    <g class="spirit-gaze">
      <path d="M18 20q3 0 5-2m15 2q3 0 5 2" fill="none" stroke-width="2"/>
      <g class="spirit-eyes" fill="#2d2d28" stroke="none">
        <ellipse cx="22" cy="29" rx="5.3" ry="6.7"/><ellipse cx="42.5" cy="30" rx="5.3" ry="6.7"/>
        <path fill="#91a67d" d="M18 29q4 7 8 0q-1 10-8 3zm20.5 1q4 7 8 0q-1 10-8 3z"/>
        <g fill="white"><circle cx="20.8" cy="26.4" r="1.7"/><circle cx="41" cy="27.4" r="1.7"/></g>
      </g>
      <path d="M30 36q2 2.5 4 .2" fill="none"/>
    </g>
    <path d="M13 35l-1 2m4-2-1 2m34-1 1 2m2-2 1 2" stroke="#f1aa91" stroke-width="2.2"/>
  </g>
  <g class="spirit-sleeve">
    <path d="M20 51q-4-4 5-10 5-4 6 1 2 3-3 9-4 3-8 0Z"/>
    <path d="M20 50q4 2 10-5" stroke="#baaf97" stroke-width="1.2" fill="none"/>
  </g>
</svg>`;

// Decorative, never a completion estimate. Real counts stay in the label.
const replyOrbit = `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="currentColor">
  <g class="reply-comet">
    <path d="M3 13Q7 24 17 18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" opacity=".23"/>
    <circle cx="3" cy="13" r="2.3"/><circle cx="4.6" cy="17" r="1.45" opacity=".56"/>
    <circle cx="21" cy="11" r="1.9" opacity=".82"/><circle cx="19" cy="7" r="1.1" opacity=".48"/>
  </g>
  <path class="reply-spark" d="M12 5Q13 11 18.5 12Q13 13 12 19Q11 13 5.5 12Q11 11 12 5Z"/>
</svg>`;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const composerWrites = new Map();
function writingExcerpt(draft) {
  const tail=draft.slice(-32000);
  return (tail.trim()?tail:draft.trimEnd().slice(-32000)).replace(/^[\uDC00-\uDFFF]/u,'');
}
const writingDraftLabels=['Text typed by the user so far:','用户正在输入过程中的文字如下：','使用者正在輸入過程中的文字如下：','ユーザーが入力中の文章は次のとおりです：'];
function writingDraftLabel(lang){
  try{return translator(lang)('chat.writingDraft');}catch{return translator('en')('chat.writingDraft');}
}
// Previously prepared sends may already have quoted the draft in the message.
function outgoingQuestion(draft, lang='en') {
  const prepared=draft.prepared;
  if(!prepared?.writingDraftInMessage||!prepared.writingDraft?.trim())return draft.text;
  const quote=prepared.writingDraft.trimEnd().split(/\r?\n/).map(line=>'> '+line).join('\n');
  return draft.text+'\n\n'+writingDraftLabel(lang)+'\n'+quote;
}
// One shared activity clock serves every conversation surface on the page, so an
// unattended window stops reading the account every second and a half.
let lastActivity = 0;
function activityAge() {
  if (!lastActivity) {
    lastActivity = Date.now();
    if (typeof window === 'undefined') return 0;
    let marked = 0;
    const mark = () => { const now = Date.now(); if (now - marked >= 1000) { marked = now; lastActivity = now; } };
    for (const type of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'scroll', 'touchstart']) window.addEventListener(type, mark, { passive: true, capture: true });
    window.addEventListener('focus', mark);
    document.addEventListener('visibilitychange', mark);
  }
  return Date.now() - lastActivity;
}
/** A reply this window is waiting for must stay prompt; otherwise an unattended
 * window backs its conversation reads off like any other account poll. */
export function conversationPollAge(idleMs, waitingOnReply) {
  return waitingOnReply ? 1_200 : idlePollAge(idleMs);
}
const EMOJI = ['👍','❤️','🙏','🙂','😊','🎉','🤔','👀','✨','💡','✅','🧠'];
function iconControl(control,name,label){
  if(label){control.title=label;control.setAttribute('aria-label',label);}
  control.classList.add('conversation-icon-control');
  control.innerHTML=icon(name,17);
  return control;
}
const copy = value => structuredClone(value);
const problem = (code,message) => Object.assign(new Error(message), { code });
/** Generic service and transport fallbacks name neither a cause nor a next step,
 * so the composer keeps them out of its status line. The console keeps the text
 * for diagnosis, and every message that tells the person what to do stays. */
const UNINFORMATIVE_FAILURES = new Set([
  'This action could not finish. Your original records are still saved.',
  'This action could not finish.',
  'The service could not complete this request.',
  'The connection is taking longer than expected. Your saved records remain here.',
  'The request did not finish. Try again.',
  'This action did not finish. Your draft is retained.',
]);
const hasDraftWords = draft => !!(draft?.text || draft?.references?.length || draft?.reply);
const noteDraftPrefix = scope => 'account-note-update:' + scope + ':';
const hasDraftMedia = (storage, key) => storage.read(key, {
  metadataOnly: true,
  project: value => Boolean(value?.attachments?.length),
});

function hasOtherDraftContent(draft, source, { allowEarlierVersion = false } = {}) {
  const references = draft?.references || [];
  return !!(draft?.text || draft?.reply || draft?.noteEditTarget || references.length > 1
    || references.some(ref => !ref || !source || (source.coordinate && source.coordinate !== 'original_text')
      || ref.record_id !== source.record_id
      || (ref.version !== source.version && !(allowEarlierVersion && Number.isSafeInteger(ref.version) && ref.version > 0 && ref.version < source.version))
      || (ref.coordinate || 'original_text') !== 'original_text' || (ref.purpose || 'reference') !== 'reference'
      || (ref.version === source.version && source.source_hash && ref.source_hash && source.source_hash !== ref.source_hash)));
}
export async function readNoteUpdateDraft(storage, scope) {
  const prefix = noteDraftPrefix(scope);
  const keys = await storage.keys?.(prefix) || [];
  const composerKeys = new Set();
  for (const key of keys) {
    const composerKey = key.endsWith(':media') ? key.slice(0, -6) : key;
    if (UUID.test(composerKey.slice(prefix.length))) composerKeys.add(composerKey);
  }
  const entries = await Promise.all([...composerKeys].map(async key => {
    const draft = await storage.read(key);
    if (draft) return { key, draft };
    const media = keys.includes(key + ':media') && await hasDraftMedia(storage, key + ':media');
    return { key, draft: media ? {} : null };
  }));
  return entries.find(({ draft }) => hasDraftWords(draft)) || entries.find(({ draft }) => draft) || null;
}
const audioAssetOf = source => source?.purpose === 'attachment' && Array.isArray(source.assets)
  ? source.assets.find(asset => /^audio\//i.test(asset?.mime_type || '')) : null;
const isVoiceAttachment = source => source?.purpose === 'attachment' && (source.kind === undefined || source.kind === 'audio') && !!audioAssetOf(source);
const voiceTranscriptOf = message => message?.role === 'user' && Array.isArray(message.sources)
  ? message.sources.filter(source => isVoiceAttachment(source) && source.coordinate === 'derived_transcript' && typeof source.quote === 'string' && source.quote.trim())
    .map(source => source.quote.trim()).join('\n\n')
  : '';
const textOf = message => String(message.text ?? message.content ?? '') || voiceTranscriptOf(message);
const authorOf = message => message.role === 'assistant' ? message.agent_name || (message.agent_id && message.agent_id !== 'tormie' ? 'Agent' : 'Tormie') : 'You';
// Last provider input and history coverage are different facts. Never use
// cumulative billing counters or a byte estimate for a window percentage.
export function contextStatus(run,t=translator('en')){
  const m=run?.metrics;
  if(!m||run.kind!=='conversation')return;
  if(run.status==='failed'&&m.context_recovery_failed)return {label:t('chat.contextInterrupted'),detail:t('chat.contextInterruptedDetail')};
  if(run.status==='running'&&m.context_compacting)return {label:t('chat.contextCondensing'),detail:t('chat.contextCondensingDetail')};
  const used=m.last_input_tokens,limit=m.context_input_limit;
  const measured=Number.isSafeInteger(used)&&used>0&&Number.isSafeInteger(limit)&&limit>0;
  const parts=[],details=[];
  if(measured){
    const percent=Math.min(100,Math.round(100*used/limit));
    parts.push(t('chat.lastInput',{percent:percent||'<1'}));
    if(used>=limit*0.9)parts.push(t('chat.nearInputLimit'));
    details.push(t('chat.inputTokensDetail',{used:used.toLocaleString(),limit:limit.toLocaleString()}));
  }
  if(m.context_reductions||m.history_compacted||m.summarized_messages||m.compacted_context_messages){
    parts.push(t('chat.historyCondensed'));
    details.push(t('chat.historyCondensedDetail'));
  }
  if(m.history_omitted>0)parts.push(t('chat.historyOmitted',{n:m.history_omitted}));
  if(m.paged_read_results>0)parts.push(t('chat.resultsPagedOut'));
  // Missing provider metrics are not a context failure. Keep the disclosure
  // hidden unless there is a real measured or condensed state to report.
  if(!measured&&!parts.length)return;
  if(!measured)details.push(t('chat.inputUsageNotReported'));
  if(m.history_compacted&&Number.isInteger(m.retained_turns)&&!m.dsh_context_window)
    details.push(t('chat.earlierMessagesRepresented',{n:m.retained_turns}));
  if(m.context_reductions)details.push(t('chat.compressionSteps',{n:m.context_reductions}));
  return {label:parts.join(' · ')||t('chat.contextUsageUnavailable'),detail:details.join(' ')};
}

function node(tag, text, className) {
  const result = document.createElement(tag); if (text !== undefined) result.textContent = text;
  if (className) result.className = className; return result;
}
function button(text, action, className = 'quiet-button') {
  const result = node('button', text, className); result.type = 'button'; result.onclick = action; return result;
}
function normalizedSource(value) {
  const source = { record_id: value?.record_id || value?.recordId || value?.id, version: Number(value?.version), quote: value?.quote ?? value?.text ?? '', purpose: value?.purpose || 'reference' };
  if (!UUID.test(source.record_id || '') || !Number.isInteger(source.version) || source.version < 1 || typeof source.quote !== 'string') throw problem('conversation_source', tx('chat.referenceNeedsVersion'));
  for (const key of ['source_hash','coordinate','kind','assets','captured_at']) if (value[key] !== undefined) source[key] = copy(value[key]);
  return source;
}
// Provider bodies can contain credentials or quoted context. Only display known causes.
function replyFailure(run){
  const count=Number.isSafeInteger(run.attempt)&&run.attempt>1 ? tx('chat.failAttempts',{n:run.attempt}) : '';
  const code=run.error?.code;
  switch(code){
    case 'provider_timeout': return tx(run.goal?'chat.failTimeoutGoal':'chat.failTimeoutReply',{attempts:count});
    case 'provider_rate_limit': return tx('chat.failRateLimit');
    case 'provider_network': return tx('chat.failNetwork');
    case 'provider_http': case 'provider_unavailable': case 'ai_unavailable': return tx('chat.failUnavailable');
    case 'provider_empty_response': return tx('chat.failEmpty');
    case 'provider_output_limit': return tx('chat.failOutputLimit');
    case 'card_tool_denied': return tx('chat.failToolDenied');
    case 'tool_outcome_uncertain': return tx('chat.failToolUncertain');
    case 'tool_evidence_withheld': return tx('chat.failToolWithheld');
    case 'tool_no_progress': return tx('chat.failToolNoProgress');
    case 'tool_loop_limit': return tx('chat.failToolLimit');
    case 'conversation_evidence_changed': return tx('chat.failEvidenceChanged');
    case 'context_budget': case 'context_too_large': return tx('chat.failContext');
    case 'ai_queue_full': return tx('chat.failQueueFull');
    case 'ai_consent_required': case 'privacy_request_expired': return tx('chat.failConsent');
    case 'capability_permission_changed': return tx('chat.failPermissionChanged');
    case 'restart_interrupted': return tx('chat.failRestart');
    case 'remote_agent_failed':
      if(run.error.message && run.error.message!=='The delegated Agent could not finish this task.')return run.error.message;
      return tx('chat.failRemoteAgent');
    default: return tx('chat.failInterrupted');
  }
}

/** Same account conversation surface for Web and Mac. The host supplies pinned
 * transport, Blob-capable WorkspaceDrafts and sharing. onOriginal receives
 * an exact source object {record_id,version,quote,...}. Opening/referencing never sends a message.
 */
export function createAccountConversation({ root, onNavigate, request, assetURL, notePreview, latestNoteAction, onOpenSpace, onSpacesChanged, openExternal, agentBridge, onManageLocalAgents, readLocalChat, getIdentity, drafts, reminders = null, sharing = {}, onOriginal = () => {}, onSaved = () => {}, onAgentSpace = () => {}, media: suppliedMedia, readPastedImage, liveCaptions, target=null, onResolved=()=>{}, onInspect=null, onReviewContext=null, onTranscriptRecord=()=>{}, noteEditView=null, onReviewNoteTarget=null, headerActions=null, contextBar=null, chatPage=false, macChat=false, paneMode=null, source, onBack=null, onBackToMain=null, prepareContext=null, cardIO=null, capabilities = {} } = {}) {
  const macDiscussion=source==='macos'&&contextBar&&target?.kind==='card';
  const localChat = !!cardIO || source === 'macos' && !!readLocalChat && (chatPage || !!prepareContext);
  let mainSnapshot=null, previousAI=false, accessLost=false;
  // Main has the same turn ownership in a writing panel and a full window.
  // Panel shape only affects navigation and the composer.
  const deepSearch=target?.researchScope?.mode==='question';
  const inlineActivity=chatPage || !!contextBar || !!target?.writing || deepSearch;
  // The directory also owns turns, but keeps its full approval cards.
  const inlineTurns=inlineActivity || ['daily','primary'].includes(target?.kind);
  const restoreBeforeHistory=!!prepareContext||(macDiscussion||!!cardIO)&&!!target?.conversationID;
  if (!root || typeof request !== 'function' || typeof getIdentity !== 'function') throw new TypeError('Conversation requires a root, account request and identity.');
  drafts ||= new WorkspaceDrafts({ getIdentity });
  let disposed = false, epoch = 0, bound = null, agentID = 'tormie', conversationID = null;
  let messages = [], selected = new Set(), nextCursor = null, cursor = null, loading = 0, sending = false, captureBusy = false;
  let failedPage = null;
  let pendingDelivery = [], chatSequence;
  const confirmedDeliveryIDs = new Set();
  const replyInk = new Map();
  let serverClock=null;
  let checkingDeliveryID = null;
  let stagedMessage = null, localHandoff = null, pendingNewDiscussion = null;
  const messageFlights = new Set();
  let composer = emptyComposer(), saveQueue = Promise.resolve(), requestSerial = 0, deliveryRevision = 0;
  let foregroundPageSerial = null, foregroundLatest = false, refreshAfterPage = false;
  let noteDraftKey = null, retainedNoteDraft = null;
  let status = '', opened = false, restoration = null, tools = null, lastPeerCheck = 0;
  let initialChatReady = !restoreBeforeHistory, readingRestored = !restoreBeforeHistory;
  let retryLocalContext=false,checkingLocalContext=false;
  let contacts = [], previousDrafts = [], recoveryNotice = '', previousEditor = null;
  const messageRows = new Map();
  const dayFormatter = new Intl.DateTimeFormat(undefined,{year:'numeric',month:'long',day:'numeric'});
  const citationRuns = new Map();
  let openingCard, noteObserver;
  const observedCards=new Map();
  const announcedRunStatuses = new Map();
  const runStreams=new Map();
  function stopStream(id){
    runStreams.get(id)?.abort();
    runStreams.delete(id);
  }
  const requests = new Set(), urls = new Set(), deliveryURLs = new Set(), runTimers = new Map(), runs = new Map();
  const questionForms=new Map(), retryPolls=new Map();
  const reconnect=()=>{
    if(document.hidden)return;
    for(const retry of [...retryPolls.values()])retry();
    if(localChat && opened && current() && conversationID){
      lastPeerCheck=retryLocalContext ? 0 : Date.now();
      if(initialChatReady && !retryLocalContext && !cursor && !loading && !runStreams.size)void loadMessages(null,{quiet:true});
    }
  };
  window.addEventListener('online',reconnect);
  document.addEventListener('visibilitychange',reconnect);
  const ui = {};
  const initialPresentation=presentation(getIdentity());
  let translateUI=initialPresentation.t, interfaceLang=initialPresentation.lang;
  let permissionCard=null, aiAllowedUntil=0;
  const messageMenuEvents = new AbortController();
  const chatKeyboard = createChatKeyboard({ onSend: () => runAction(send)(), canSend: () => !!ui.send && !ui.send.disabled });
  let unbindCaptureInput;
  let agentName = 'Tormie';
  const research = target?.researchScope;
  const shared = () => capability('shared_agent_conversation') === true && !target?.draftScope && !target?.cardContext && !target?.prepareTopic;
  const needsDiscussionReceipt = () => !!target?.activateSettings || (!conversationID && !!(target?.cardContext||target?.researchStart));
  const focused = () => capability('focused_card_discussions')===true && !!(target?.conversationID || target?.cardContext) &&
    !target.activateSettings && ['card','topic'].includes(target.kind);
  const canChooseResponder = () => !research && !target?.researchHistory && (shared() || focused() || !!target?.prepareTopic);
  const draftSuffix = () => (target?.draftAgentID||agentID) + (target?.draftScope ? ':' + target.draftScope : '');
  const composerScope = () => shared() ? conversationID || 'primary' : draftSuffix();
  const draftKey = () => 'account-conversation:' + composerScope();
  const mediaKey = () => 'account-conversation-media:' + (shared()?conversationID||'primary':draftSuffix());
  const activeMediaKey = () => noteDraftKey ? noteDraftKey + ':media' : mediaKey();
  const canSend = () => !target?.researchHistory && initialChatReady && !target?.sourceUnavailable && !pendingNewDiscussion && !!(conversationID || target?.cardContext || target?.prepareTopic);
  const hasContent = (attachments=capture.attachments()) => !!(composer.text.trim() || composer.references.length || attachments.length);
  const supportsMessageOnly = () => chatPage && shared() && capability('message_only_chat')===true;
  const toolsLabel = () => supportsMessageOnly() ? translateUI('chat.messageOptions') : translateUI('chat.attachments');
  const canSendWithoutNotes = (attachments=capture.attachments()) =>
    supportsMessageOnly() && agentID==='tormie' &&
    replyAvailable() && composer.saveOnlyFor!==agentID && !!composer.text.trim() &&
    !attachments.length && !composer.references.length && !composer.reply &&
    !composer.noteResearch && !composer.noteResearchScope && !composer.noteEditTarget;
  const queuedWords = item => item.restrictedMessage?.text ?? item.body.text;
  function updateSend(attachments) {
    updateSendAvailability();
  }
  const ownsItem = item => {
    const body=item.body;
    if(body.conversation_id)return body.conversation_id===conversationID||
      (!conversationID&&body.start_note_research&&body.conversation_id===target?.researchStart?.id);
    return !!item.draftScope && item.draftScope===target?.draftScope;
  };
  function visibleItem(item){
    if(ownsItem(item))return true;
    // A pending request remains inspectable beside the exact card it came from,
    // even if its old configuration no longer owns the current draft. Only its
    // own controller may adopt a receipt or bind a run to a conversation.
    const card=item.body.card_context,view=target?.cardContext||target?.anchor;
    return !!card && !!view && item.body.agent_id===agentID && card.record_id===view.record_id && card.version===view.version && card.coordinate===view.coordinate;
  }
  const current = (owner = bound, token = epoch) => !disposed && token === epoch && !!owner && identityKey(owner) === identityKey(workspaceIdentity(getIdentity()));
  const sourcesFor = (message, run) => collectMessageCitationSources(message, run?.tool_requests || []);
  const citations = createCardCitations({ root,
    getOwner: () => current() ? identityKey(bound) + ':' + epoch : null,
    resolveSource: anchor => {
      if (!current()) return null;
      const row = anchor.closest('[data-message-id],[data-run-id]');
      const message = messages.find(item => item.id === row?.dataset.messageId);
      const run = row?.dataset.runId ? citationRuns.get(row.dataset.runId) : message ? [...citationRuns.values()].find(item => item.message_id === message.id) : null;
      return citationFromHref(anchor.getAttribute('href'), sourcesFor(message, run));
    },
    loadSource: (source, { signal }) => readCitationSource((path, options) => call(path, options), source, { signal }),
    onOpenSource: (source,anchor,entries) => { if (current()) { const owner=copy(bound),token=epoch;Promise.resolve().then(()=>{if(current(owner,token))return onOriginal({ ...copy(source), identity: owner },anchor,entries);}).catch(error => { if (current(owner,token)) announce(error.message, true); }); } }
  });
  const capability = name => typeof capabilities === 'function' ? capabilities()?.[name] : capabilities[name];
  const pinnedDrafts = owner => drafts.forIdentity?.(owner) || drafts;
  const selectedContact = () => contacts.find(item => item.id === agentID);
  const remoteSelected = () => (selectedContact()?.location || composer.responder?.location) === 'mac';
  const remoteNotesSelected = () => source==='macos' && remoteSelected() && capability('remote_note_research_scope')===true;
  const hasTimeline = () => capability('chat_timeline') === true;
  const continuousChat = () => !research && capability('continuous_chat') === true;
  const replyAvailable = () => {
    if (!remoteSelected()) return capability('ai') !== false;
    const status = selectedContact()?.status;
    return status === 'online' || (continuousChat() && status === 'busy');
  };
  const activeReply = () => (research || shared()) && !!currentVisibleReply();
  const replyBlocksSend = () => !continuousChat() && activeReply();
  function requestedStop() {
    if (!isStopReplyCommand(composer.text) || capability('conversation_run_retry')!==true ||
        composer.prepared ||
        composer.references.length || composer.noteEditTarget || composer.noteResearchScope ||
        capture.attachments().length) return;
    const run=currentVisibleReply();
    if (run?.conversation_id===conversationID && run?.id) return run;
  }
  let liveCall;
  function canCall() {
    return current() && (capability('live_calls')===true || capability('live_seeduplex')===true) && !!conversationID &&
      agentID==='tormie' && !remoteSelected() && !target?.writing && !research &&
      !target?.is_note_research && !accessLost;
  }
  function beginCall(preferred) {
    if(liveCall || !canCall() || captureBusy || sending || replyBlocksSend())return;
    const owner=copy(bound),token=epoch,conversation=conversationID;
    const openai=capability('live_calls')===true,seed=capability('live_seeduplex')===true;
    const valid=()=>current(owner,token)&&conversation===conversationID&&canCall()&&root.isConnected &&
      openai===(capability('live_calls')===true) && seed===(capability('live_seeduplex')===true);
    ui.attachments.open=false;
    setEmojiOpen(false);
    disposeVoiceReplyPlayers();
    liveCall=openLiveCall({
      preferred,openai,seed,
      identity:owner,mac:source==='macos',conversation,
      note:target?.kind==='card'&&notePreview&&target.revision&&notePreview.coordinate?
        {...normalizedSource(notePreview),revision:target.revision}:null,
      character:replyActivityCharacter,current:valid,
      onSaved(){if(valid())void refresh().catch(error=>{if(valid())announce(error.message,true);});},
      onRetry:beginCall,onClose(){liveCall=null;if(valid())ui.call.focus({preventScroll:true});}
    });
  }
  function updateSendAvailability() {
    if (!ui.send) return;
    if(ui.call){
      ui.call.hidden=!canCall() || captureBusy;
      ui.call.disabled=sending || replyBlocksSend();
    }
    const stop=requestedStop();
    const blocked = sending || chatKeyboard.composing || ui.input.disabled || ui.fields?.disabled ||
      !canSend() || !hasContent() || captureBusy ||
      (stop ? activeRunActions.has(stop.id) : replyBlocksSend() || (remoteSelected() && !replyAvailable()));
    const retainedMode = composer.prepared?.messageOnly === true;
    const available = !stop && canSendWithoutNotes() && (!composer.prepared || retainedMode);
    ui.send.disabled = blocked || (retainedMode && !available);
    if (macComposer && ui.voice) {
      const showVoice = captureBusy || !hasContent();
      ui.voice.hidden = !showVoice;
      ui.send.hidden = showVoice;
    }
    if(ui.switcher&&ui.replyAvailability&&!replyBlocksSend()){
      ui.replyAvailability.hidden=!hasContent()||!ui.replyAvailability.textContent;
      if(ui.replyOptions)ui.replyOptions.hidden=ui.replyAvailability.hidden;
    }
    const sendLabel = translateUI(retainedMode?'chat.only':'chat.send');
    ui.send.setAttribute('aria-label',sendLabel);
    ui.send.title=sendLabel;
    if(ui.addMcp)ui.addMcp.hidden=agentID!=='tormie'||remoteSelected();
    ui.sendWithoutNotes.hidden = !available || retainedMode;
    ui.sendWithoutNotes.disabled = blocked || !available;
  }
  function updateReplyAvailability() {
    const available=replyAvailable();
    const run=currentVisibleReply();
    const waiting=canStopReply(run)?translateUI('chat.keepTyping'):capability('conversation_run_retry')===true
      ?translateUI('chat.typingStopHint'):translateUI('chat.waitReply');
    ui.replyAvailability.textContent = replyBlocksSend() ? waiting : available ? '' : remoteSelected() ? translateUI('chat.macAgentUnavailable') : translateUI('chat.agentUnavailable');
    ui.replyAvailability.hidden = !ui.replyAvailability.textContent;
    if(ui.replyOptions)ui.replyOptions.hidden=ui.replyAvailability.hidden;
    if(contextBar)ui.replyAvailability.classList.toggle('discussion-sr-only',!replyBlocksSend()&&(!remoteSelected()||available));
    updateSendAvailability();
  }
  async function refreshContacts(owner = bound, token = epoch) {
    let result;
    if (shared() || capability('remote_agent_chat') === true) {
      try { result = await call('/conversation-agents', {}, owner, token); }
      catch (error) { if (![404,405].includes(Number(error.status))) throw error; result = await call('/agents', {}, owner, token); }
    } else result = await call('/agents', {}, owner, token);
    if (!current(owner,token)) return;
    contacts = Array.isArray(result.agents) ? result.agents : [];
    const contact = selectedContact();if (contact) { agentName=contact.name;composer.responder={id:agentID,name:agentName,location:contact.location||'cloud'}; }
    updateAgentIdentity();
  }
  function emptyComposer() { return { text: '', references: [], reply: null, prepared: null, pendingRuns: [], reactionIntents: {}, toolDecisions: {} }; }
  function announce(text,error=false,{quiet=false}={}) {
    if(error&&UNINFORMATIVE_FAILURES.has(text)){console.warn('Tormie conversation: '+text);text='';error=false;}
    status=text;
    if(ui.status){
      ui.status.textContent=text;
      ui.status.dataset.error=String(error);
      ui.status.classList.toggle('discussion-sr-only',quiet);
    }
  }
  function runAction(action) { return async event => { try { await action(event); } catch (error) { if (!disposed && current()) announce(error.message || 'This action did not finish. Your draft is retained.', true); } }; }
  function saveDraft() {
    const owner = bound, noteKey = noteDraftKey, key = noteKey || draftKey(), snapshot = copy(composer), token = epoch;
    const hasWords = hasDraftWords(snapshot);
    if (snapshot.prepared?.messageOnly === true) {
      // A crash between draft and outbox writes must not expose these words
      // to the ordinary Send action of a tab still using an older bundle.
      snapshot.messageOnlyDraftText = snapshot.text;
      snapshot.text = '';
    }
    const keepsMedia = !!noteKey && capture.attachments().length > 0;
    const writeKey = JSON.stringify([owner?.origin,owner?.userId,owner?.workspaceKey,key]);
    const previous = composerWrites.get(writeKey) || saveQueue;
    const task = previous.catch(()=>{}).then(async()=>{
      if (!owner) throw problem('conversation_identity',translateUI('chat.signInDraft'));
      // A captured-owner store is local retention only, never network authority.
      const storage = pinnedDrafts(owner);
      if (noteKey && !hasWords && !snapshot.pendingRuns?.length && !keepsMedia) await storage.remove(key);
      else await storage.save(key, snapshot);
      if (current(owner,token)) return true;
    });
    saveQueue = task; composerWrites.set(writeKey,task);task.finally(()=>{if(composerWrites.get(writeKey)===task)composerWrites.delete(writeKey);}).catch(()=>{});return task;
  }
  async function readNoteDraft(owner) {
    if (capability('note_edit_proposals') !== true) return null;
    return readNoteUpdateDraft(pinnedDrafts(owner), composerScope());
  }
  function restoreComposer(saved) {
    const {messageOnlyDraftText, ...draft}=saved;
    composer = { ...emptyComposer(), ...draft };
    if (draft.prepared?.messageOnly === true && draft.text === '' && typeof messageOnlyDraftText === 'string')
      composer.text = messageOnlyDraftText;
    const draftAgent=saved.responder?.id||agentID;
    if(saved.replyPreferences?.[draftAgent]===false && hasDraftWords(saved))composer.saveOnlyFor=draftAgent;
    delete composer.replyPreferences;
    if (canChooseResponder() && saved.responder) {
      agentID = saved.responder.id; agentName = saved.responder.name; updateAgentIdentity();
    }
    ui.input.value = composer.text; resizeInput(); renderContexts();
  }
  async function reconcileAcceptedDraft(owner, token) {
    const draft = composer, prepared = draft.prepared;
    if (!UUID.test(prepared?.id || '')) return;
    const item = (await delivery.list()).find(value => value.id === prepared.id && value.key === prepared.key && ownsItem(value));
    let mediaIDs = item?.media.map(original => original.id);
    if (!item) {
      if (!conversationID || !current(owner, token)) return;
      let saved = messages.find(message => message.id === prepared.id);
      if (!saved) {
        try { saved = (await call('/messages/'+prepared.id+'/inspection',{},owner,token)).message; }
        catch { return; }
      }
      if (saved?.role !== 'user' || saved.conversation_id !== conversationID || saved.text !== outgoingQuestion(draft, presentation(getIdentity()).lang)) return;
      mediaIDs = prepared.mediaIDs || [];
    }
    if (!current(owner, token) || composer !== draft || composer.prepared !== prepared) return;
    const included = new Set(mediaIDs);
    const originals = capture.attachments().filter(original => included.has(original.id));
    composer = {...emptyComposer(),responder:draft.responder,pendingRuns:draft.pendingRuns,
      reactionIntents:draft.reactionIntents,toolDecisions:draft.toolDecisions};
    ui.input.value = ''; if (ui.vision) ui.vision.checked = false; if (ui.cardTextLayers) ui.cardTextLayers.checked = false;
    resizeInput(); renderContexts();
    capture.dismissSelectionError?.();
    if (originals.length && capture.removeMany) await capture.removeMany(originals.map(original => original.id));
    else for (const original of originals) {
      if (!current(owner, token)) return;
      await capture.remove?.(original.id);
    }
    if (current(owner, token)) await saveDraft();
  }
  function resizeInput() {
    if(!ui.input)return;
    ui.input.style.height='auto';
    // A container can be widthless during mounting; wrapped placeholder text
    // must not turn an empty composer into a permanently tall input.
    const minimum=40;
    const limit=chatPage?Math.min(200,innerHeight*.28):Math.min(180,innerHeight*.24);
    const height=ui.input.value?Math.min(ui.input.scrollHeight,Math.max(minimum,limit)):minimum;
    ui.input.style.height=height+'px';
  }
  function edited() { dismissPermission();composer.prepared = null;updateSend();resizeInput();saveDraft().then(()=>{ if(current()) announce(translateUI('chat.draftKept'),false,{quiet:true}); }).catch(error=>{if(current())announce(error.message,true);}); }
  async function call(path, options = {}, owner = bound, token = epoch) {
    if (!current(owner,token)) throw problem('conversation_identity',translateUI('chat.accountChanged'));
    const controller = new AbortController(); requests.add(controller);
    const signal = options.signal ? AbortSignal.any([controller.signal, options.signal]) : controller.signal;
    try {
      const result = await request(path,{...options,signal,expectedUserID:owner.userId,expectedOrigin:owner.origin,expectedGeneration:owner.generation,identity:copy(owner)});
      if (!current(owner,token)) { resetForIdentity(); throw problem('conversation_identity',translateUI('chat.accountChangedHidden')); }
      return result;
    } finally { requests.delete(controller); }
  }
  let mcpDialog;
  function reviewMcp(id){
    if(!current()||agentID!=='tormie')return;
    const owner=bound,token=epoch;
    mcpDialog?.close();
    mcpDialog=openMcpReview({id,origin:owner.origin,agent:agentID,openExternal,
      call:(path,options)=>call(path,options,owner,token)});
  }
  let spaceObserver,editObserver;
  const editLoaders=new WeakMap();
  function mountEdit(message,body){
    const {card,refresh}=noteEditView(message,change=>{
      if(!current()||!body.isConnected)return;
      const viewport=captureViewport();
      change();
      restoreViewport(viewport);
      updateJumpToLatest();
    });
    const blocks=body.querySelectorAll(':scope > pre > code.language-tormie-note-edit');
    if(blocks.length===1)blocks[0].parentElement.remove();
    body.append(card);
    // History can contain many revisions. Fetch the exact proposal only as
    // it approaches the viewport, never store draft text in the chat cache.
    editLoaders.set(card,refresh);
    editObserver??=new IntersectionObserver(entries=>{
      for(const entry of entries)if(entry.isIntersecting){
        editObserver.unobserve(entry.target);
        if(entry.target.isConnected&&current())void editLoaders.get(entry.target)?.();
      }
    },{rootMargin:'240px'});
    editObserver.observe(card);
  }
  async function loadSpacePreview(art){
    const id=art.dataset.spaceId,revision=Number(art.dataset.revision);
    try{
      const doc=await call('/library/pages/read?full=1',{method:'POST',body:{id,revision}});
      if(!current()||!art.isConnected||doc.id!==id||doc.revision!==revision)return;
      const frame=node('iframe');
      frame.setAttribute('sandbox','');
      frame.inert=true;
      frame.tabIndex=-1;
      frame.referrerPolicy='no-referrer';
      frame.title=doc.title;
      frame.srcdoc=chatSpacePreview(doc);
      art.replaceChildren(frame);
    }catch{if(art.isConnected)art.textContent=translateUI('chat.previewUnavailable');}
  }
  function spaceCard(message,space){
    const card=node('section',undefined,'chat-space');
    const open=button('',()=>{
      if(current())onOpenSpace?.(space.id);
    },'chat-space-open');
    open.disabled=!!space.deleted;
    open.setAttribute('aria-label',translateUI('chat.openInLibrary',{title:space.title}));
    if(!space.deleted){
      const art=node('span',translateUI('chat.loadingPreview'),'chat-space-art');
      art.setAttribute('aria-hidden','true');
      art.dataset.spaceId=space.id;
      art.dataset.revision=space.revision;
      open.append(art);
      spaceObserver??=new IntersectionObserver(entries=>{
        for(const entry of entries)if(entry.isIntersecting){
          spaceObserver.unobserve(entry.target);
          void loadSpacePreview(entry.target);
        }
      });
      spaceObserver.observe(art);
    }
    const caption=node('span',undefined,'chat-space-caption');
    caption.append(node('strong',space.title),node('small',space.deleted?translateUI('chat.spaceInTrash'):
      translateUI(space.format==='html'?'chat.webPage':'chat.document')+' · '+translateUI('library.space')+' · v'+space.revision));
    open.append(caption);
    card.append(open);
    if(!space.deleted&&!research&&!target?.researchHistory&&capability('typed_replies')){
      const reply=button('',runAction(async()=>{
        if(!current()||sending)return;
        composer.reply={messageID:message.id,spaceID:space.id,quote:tx('conv.spaceQuote',{title:space.title}),author:authorOf(message)};
        composer.prepared=null;
        await saveDraft();
        if(current()){renderContexts();ui.input.focus();}
      }),'chat-space-reply');
      reply.innerHTML=icon('reply',16);
      reply.append(translateUI('chat.reply'));
      reply.setAttribute('aria-label',translateUI('chat.replyTo',{name:space.title}));
      card.append(reply);
    }
    if(space.monthly&&!space.deleted&&agentID==='tormie'){
      const tasks=button(translateUI('chat.reviewMonthlyUpdates'),runAction(()=>onAgentSpace({agentID,tab:'tasks'})),'chat-space-tasks');
      card.append(tasks);
    }
    return card;
  }
  function clearWork() {
    liveCall?.dismiss();
    disposeVoiceReplyPlayers();
    spaceObserver?.disconnect();
    editObserver?.disconnect();
    mcpDialog?.close();mcpDialog=null;
    questionForms.clear();retryPolls.clear();
    ui.switcher?.close();
    dismissPermission();aiAllowedUntil=0;
    closePreviousDraft(false);
    failedPage = null;
    foregroundPageSerial = null;
    refreshAfterPage = false;
    pendingDelivery=[];chatSequence=undefined;
    confirmedDeliveryIDs.clear();
    replyInk.clear();
    serverClock=null;
    checkingDeliveryID = null;
    stagedMessage=localHandoff=pendingNewDiscussion=null;
    messageRows.clear();
    citations.reset();citationRuns.clear();
    tools?.dispose();tools=null;ui.tools?.replaceChildren();
    for (const controller of requests) controller.abort(); requests.clear();
    for(const id of runStreams.keys())stopStream(id);
    for (const timer of runTimers.values()) clearTimeout(timer); runTimers.clear(); runs.clear();supersededRuns.clear();stoppedRuns.clear();announcedRunStatuses.clear();ui.partials?.replaceChildren();
    ui.runAnnouncement?.replaceChildren();
    for (const url of urls) URL.revokeObjectURL(url); urls.clear();for(const url of deliveryURLs)URL.revokeObjectURL(url);deliveryURLs.clear();
  }
  function resetForIdentity() {
    const next = workspaceIdentity(getIdentity());
    if (identityKey(next) === identityKey(bound)) return false;
    mainSnapshot=null;previousAI=false;
    clearNotePreview();
    epoch++; clearWork(); retryLocalContext=checkingLocalContext=false; initialChatReady=readingRestored=!restoreBeforeHistory; bound = next; agentID='tormie';agentName='Tormie';contacts=[];previousDrafts=[];recoveryNotice=''; messages = []; selected.clear(); composer = emptyComposer(); retainedNoteDraft = null; conversationID = null; nextCursor = cursor = null; sending = false; chatKeyboard.reset(); loading = 0; restoration = null;
    if (noteDraftKey) switchNoteDraft(null);
    else capture.refreshIdentity?.();
    if (ui.input) { updateAgentIdentity();renderDraftRecovery();if(ui.vision)ui.vision.checked=false;if(ui.cardTextLayers)ui.cardTextLayers.checked=false;setEmojiOpen(false);ui.fields.disabled=false;ui.input.value = '';ui.attachments.open=false;resizeInput(); ui.input.disabled = false; renderMessages(); renderContexts(); announce(next ? translateUI('chat.openAccountConversation') : translateUI('chat.signInOpenConversation')); }
    return true;
  }
  const directVoice = !research && !suppliedMedia && !!(chatPage || contextBar);
  const macComposer = directVoice && source === 'macos';
  function captureChanged(items, details = {}) {
    const wasBusy = captureBusy;
    captureBusy = !!(details.recording || details.pendingPermission || details.pendingPaste); updateSendAvailability(); if(ui.attachmentsLabel){
      const label=details.finalizing?translateUI('chat.finishingTranscript'):details.pendingPaste?translateUI('chat.readingImage'):captureBusy?translateUI('chat.recording'):items.length?translateUI('chat.attachmentsCount',{count:items.length}):toolsLabel();
      // Keep the icon mounted in every host. A text label would overflow the tool column.
      ui.attachmentsLabel.setAttribute('aria-label',label);
      ui.attachmentsLabel.title=label;
      ui.attachmentsLabel.toggleAttribute('data-active',captureBusy||items.length>0);
    }
    if (ui.attachments) {
      if (directVoice && (details.recording || details.pendingPermission)) {
        ui.attachments.open = false;
        if (!ui.emoji.hidden) setEmojiOpen(false);
      }
      else if (!directVoice && captureBusy) ui.attachments.open = true;
      else if (!suppliedMedia && !captureBusy && items.length > ui.mediaCount) ui.attachments.open = false;
      ui.mediaCount = items.length;
      // The stacked note discussion only has the lower part of a phone screen.
      // Follow the controls at start and stop, never during live revisions.
      if (directVoice && wasBusy !== captureBusy && !details.pendingPaste)
        requestAnimationFrame(() => { if (ui.form.isConnected) ui.form.scrollTop = ui.form.scrollHeight; });
    }
  }
  function useTranscript(words) {
    if (!current() || sending || ui.input.readOnly || ui.fields.disabled || !words?.trim()) return;
    // Only a deliberate edit may put a preview into the outgoing question.
    // Preserve even a selected range; select the inserted text for correction.
    const input = ui.input, offset = input.selectionEnd;
    const before = input.value.slice(0, offset), after = input.value.slice(offset);
    const prefix = before && !before.endsWith('\n') ? '\n' : '';
    const suffix = after && !after.startsWith('\n') ? '\n' : '';
    input.setRangeText(prefix + words + suffix, offset, offset, 'end');
    composer.text = input.value;
    edited();
    input.focus();
    input.setSelectionRange(offset + prefix.length, offset + prefix.length + words.length);
  }
  function makeCapture(key = activeMediaKey(), isActive = () => true) {
    // A replacement draft can load before the current one is retired. Give
    // each its own nodes so an abandoned load cannot clear an active recorder.
    const live = node('div', undefined, 'capture-live-words');
    live.setAttribute('role', 'region');
    live.setAttribute('aria-label', translateUI('chat.liveTranscript'));
    live.dataset.captureLiveWords = '';
    live.tabIndex = 0;
    live.hidden = true;
    const toolbar = directVoice ? {
      root: node('div', undefined, 'capture-media-tools'),
      secondaryRoot: node('div', undefined, 'conversation-media-tools'),
      voiceOnly: true, mac: source === 'macos', icon,
      onUseTranscript: useTranscript,
      onSecondaryRecording: () => { ui.attachments.open = false; },
    } : null;
    const bridge = liveCaptions || capability('liveCaptions');
    const available = () => capability('voice_jobs') === true &&
      (capability('voice') === true || (typeof bridge === 'function' ? bridge() : bridge)?.enabled === true);
    const media = createCaptureMedia({ request, getIdentity, drafts, readPastedImage, toolbar, chatAttachment,
      draftKey: key, deferTranscription: capability('voice_jobs') === true, exportFile: sharing?.exportFile,
      liveCaptions: bridge, captureVoice: { root: live, available },
      onChange: (items, details) => { if (isActive()) captureChanged(items, details); },
    });
    return { ...media, live, toolbar };
  }
  let capture = suppliedMedia || makeCapture();
  function mountCapture() {
    unbindCaptureInput?.();
    if (!suppliedMedia) ui.live.replaceChildren(capture.live);
    if (directVoice) {
      ui.voice.replaceChildren(capture.toolbar.root);
      ui.mediaOptions.replaceChildren(capture.toolbar.secondaryRoot);
    }
    capture.mount(ui.media, ui.attachmentControls);
    if(!research)unbindCaptureInput = capture.bindInput?.(ui.form);
  }
  function switchNoteDraft(key) {
    if (key === noteDraftKey) return;
    noteDraftKey = key;
    if (!suppliedMedia) { capture.dispose(); capture = makeCapture(); mountCapture(); }
  }
  async function loadDraftCapture(key, canSwitch) {
    if (!canSwitch()) return false;
    if (suppliedMedia) { noteDraftKey = key; return true; }
    const replacement = makeCapture(key ? key + ':media' : mediaKey(), () => capture === replacement);
    try { await replacement.restore({ strict: true }); }
    catch (error) { replacement.dispose(); throw error; }
    if (!canSwitch()) { replacement.dispose(); return false; }
    noteDraftKey = key;
    capture.dispose(); capture = replacement; mountCapture(); captureChanged(capture.attachments());
    return true;
  }
  async function finishNoteDraft(owner, token) {
    const key = noteDraftKey;
    const idle = () => current(owner, token) && noteDraftKey === key && !hasDraftWords(composer)
      && !composer.pendingRuns.length && !captureBusy && !capture.attachments().length;
    if (!key || !idle()) return;
    const saved = await pinnedDrafts(owner).read(draftKey());
    if (!await loadDraftCapture(null, idle) || !current(owner, token)) return;
    restoreComposer(saved || { responder: composer.responder });
  }
  function bindDiscussion(receipt) {
    conversationID=target.conversationID=receipt.id;
    target.revision=receipt.context_revision||1;
    target.activateSettings=false;pendingNewDiscussion=null;
    if(receipt.title)ui.title.textContent=receipt.title;
    bindTools();onResolved(receipt);updateSendAvailability();
  }
  const delivery = WorkspaceDelivery({ drafts, request, getIdentity, supportsTypedReplies:()=>capability('typed_replies')===true, onChange: event => {
    if (!current()) return;
    if(event.item?.error?.code==='ai_consent_required'){aiAllowedUntil=0;previousAI=false;cardIO?.permission(false);}
    if (event.type === 'saved') {
      try { onSaved(event.receipt, event.item); } catch {}
      if (event.item.kind === 'message' && ownsItem(event.item)) {
        const message = event.receipt.message;
        if ((event.item.body.card_context && target?.cardContext && (!conversationID || needsDiscussionReceipt()))||
            (event.item.body.start_note_research && !conversationID))
          bindDiscussion(event.receipt.conversation||{id:message.conversation_id});
        if (conversationID && message.conversation_id!==conversationID)return;
        if (pendingNewDiscussion===event.item.id) { pendingNewDiscussion=null; updateSendAvailability(); }
        if (message?.conversation_id === conversationID) {
          invalidateMessageRefresh();
          lastPeerCheck=Date.now();
          if(!chatPage || !cursor || messages.some(item=>item.id===message.id)){
            messages=mergeMessageReceipt(messages,message);
            renderMessages();
          }
        }
        const run = event.receipt.run;
        if (run?.id && !['not_requested','complete'].includes(run.status)) {
          if (!terminalReply(run) && !composer.pendingRuns.some(item=>item.id===run.id)){
            composer.pendingRuns.push({id:run.id,conversationID});
            saveDraft().catch(error=>announce(error.message,true));
          }
          watchRun(run);
        }
        if (!hasDraftWords(composer)) announce(translateUI('chat.messageSaved'),false,{quiet:true});
      }
    }
    if (event.type === 'originalSaved') { try { onSaved(event.receipt,event.item); } catch {} }
    if (['withdrawn','failed'].includes(event.type) && event.item?.id === pendingNewDiscussion &&
        (event.type === 'withdrawn' || event.item.error?.permanent)) { pendingNewDiscussion=null; updateSendAvailability(); }
    void refreshDelivery({checkUnconfirmed:event.type==='change'});
  } });
  async function checkUnconfirmedDelivery(items, savedIDs, owner, token) {
    const conversation = conversationID;
    if (!conversation || checkingDeliveryID) return;
    // Older queues can have several uncertain failures in one conversation.
    // Verify each in turn so one missing message cannot hide a later receipt.
    for (const item of items) {
      if (!current(owner, token) || conversationID !== conversation || navigator.onLine === false) return;
      if (item.kind !== 'message' || item.body?.conversation_id !== conversation || item.status !== 'failed' ||
        !item.error || item.error.permanent || item.error.code === 'delivery_ack' ||
        ((savedIDs.has(item.id) || confirmedDeliveryIDs.has(item.id)) &&
          item.error.code!=='message_delivery_unconfirmed')) continue;
      checkingDeliveryID = item.id;
      let message, inspectionError;
      try {
        ({ message } = await call('/messages/' + item.id + '/inspection', { signal: AbortSignal.timeout(4000) }, owner, token));
      } catch (error) { inspectionError=error; }
      if (!current(owner, token) || checkingDeliveryID !== item.id) return;
      checkingDeliveryID = null;
      if (conversationID !== conversation) return;
      if (inspectionError && item.error.code==='message_delivery_unconfirmed' &&
          !savedIDs.has(item.id) && !confirmedDeliveryIDs.has(item.id)) {
        try { await delivery.retainMissing(item, items, inspectionError); }
        catch (error) { if(current(owner,token))announce(error.message,true); }
      } else if (message?.id === item.id && message.user_id === owner.userId &&
        message.conversation_id === conversation && message.role === 'user' && message.text === queuedWords(item)) {
        confirmedDeliveryIDs.add(item.id);
        if(item.error.code==='message_delivery_unconfirmed'){
          try{
            if(await delivery.confirmSaved(item,message) && current(owner,token) && !cursor)
              await loadMessages(null,{quiet:true});
          }catch{ /* A mismatched receipt or local storage failure keeps the retry available. */ }
        }
      }
      void refreshDelivery();
    }
  }
  async function refreshDelivery({ checkUnconfirmed = false } = {}) {
    const owner = bound, token = epoch, ticket = ++deliveryRevision;
    try {
      const items = await delivery.list();
      if (!current(owner, token) || ticket !== deliveryRevision) return;
      if(needsDiscussionReceipt() && target?.draftScope){
        const pending=items.find(item=>item.kind==='message'&&ownsItem(item)&&(item.body.card_context||item.body.start_note_research)&&item.status!=='withdrawn'&&!item.error?.permanent);
        if(pending){pendingNewDiscussion=pending.id;updateSendAvailability();}
        else{
          const receipt=await pinnedDrafts(owner).read(discussionReceiptKey(target.draftScope));
          if(!current(owner,token)||ticket!==deliveryRevision)return;
          if(UUID.test(receipt?.id||'')){bindDiscussion(receipt);await loadMessages(null,{quiet:true});}
          else{pendingNewDiscussion=null;updateSendAvailability();}
        }
      }
      const localIDs = new Set(items.map(item => item.id)), savedIDs = new Set(messages.map(message => message.id));
      const deliveredByPeer = pendingDelivery.some(({item}) => !localIDs.has(item.id) && !savedIDs.has(item.id));
      if (deliveredByPeer && conversationID && !cursor && !messageFlights.size) await loadMessages(null, {quiet:true});
      if (current(owner, token) && ticket === deliveryRevision) {
        if (checkUnconfirmed) void checkUnconfirmedDelivery(items, savedIDs, owner, token);
        renderDelivery(items);
      }
    } catch (error) { if (current(owner, token) && ticket === deliveryRevision) announce(error.message, true); }
  }
  async function recoverPreviousDrafts(owner, token, contactsReady) {
    if (!shared()) return;
    const storage=pinnedDrafts(owner),markerKey='account-conversation-upgrade:'+conversationID;
    let marker=await storage.read(markerKey);
    let copyFailed=false;
    if(!current(owner,token))return;
    if(!marker)try{
      const [saved,media]=await Promise.all([storage.read(draftKey()),storage.read(mediaKey())]);
      if(!current(owner,token))return;
      // The established primary belongs to Tormie. Never combine a secondary
      // Agent's draft, or an old media selection, with an existing shared draft.
      let adopted=false;
      if(saved===null&&media===null){
        const oldKey='account-conversation:tormie';
        await (composerWrites.get(JSON.stringify([owner.origin,owner.userId,owner.workspaceKey,oldKey]))||Promise.resolve()).catch(()=>{});
        const [oldComposer,oldMedia]=await Promise.all([storage.read(oldKey),storage.read('account-conversation-media:tormie')]);
        if(!current(owner,token))return;
        if(oldComposer!==null||oldMedia!==null){
          // Keep the legacy copies. A failed or interrupted copy remains
          // recoverable through the explicit previous-draft entrance.
          await storage.save(draftKey(),oldComposer||emptyComposer());
          await storage.save(mediaKey(),oldMedia||{version:1,attachments:[]});
          adopted=true;
        }
      }
      if(!current(owner,token))return;
      marker={version:1,adopted};await storage.save(markerKey,marker);
    }catch{if(!current(owner,token))return;copyFailed=true;marker={adopted:false};}
    if(!current(owner,token))return;
    recoveryNotice=copyFailed?translateUI('chat.previousDraftCopy'):marker.adopted?translateUI('chat.previousDraftRecovered'):'';
    if(contactsReady){
      void contactsReady.then(()=>listPreviousDrafts(owner,token)).catch(error=>{
        if(current(owner,token))announce(error.message,true);
      });
      return;
    }
    await listPreviousDrafts(owner,token);
  }
  async function listPreviousDrafts(owner,token){
    if(!current(owner,token))return;
    const storage=pinnedDrafts(owner);
    const keys=typeof storage.keys==='function'?await storage.keys('account-conversation'):[];
    if(!current(owner,token))return;
    const ids=new Set(keys.flatMap(key=>{const match=/^account-conversation(?:-media)?:([^:]+)$/.exec(key);return match&&(match[1]==='tormie'||UUID.test(match[1]))&&match[1]!==conversationID?[match[1]]:[];}));
    // Older Mac storage adapters may not enumerate; known contacts remain
    // recoverable by their exact legacy keys without crossing account scope.
    if(!keys.length)for(const item of [{id:'tormie'},...contacts])ids.add(item.id);
    previousDrafts=[];
    for(const id of ids){
      const [value,media]=await Promise.all([storage.read('account-conversation:'+id),storage.read('account-conversation-media:'+id)]);
      if(!current(owner,token))return;
      if(value!==null||media?.attachments?.length)previousDrafts.push({id,name:contacts.find(item=>item.id===id)?.name||(id==='tormie'?'Tormie':tx('conv.agentFallback',{n:previousDrafts.length+1}))});
    }
    renderDraftRecovery();
  }
  function renderDraftRecovery(){
    ui.recovery.replaceChildren();ui.recovery.hidden=!!previousEditor||(!recoveryNotice&&!previousDrafts.length);
    if(recoveryNotice)ui.recovery.append(node('p',recoveryNotice));
    if(previousDrafts.length){const details=node('details');details.append(node('summary',translateUI('chat.previousDrafts')),node('p',translateUI('chat.previousDraftsHint')));for(const item of previousDrafts)details.append(button(translateUI('chat.openPreviousDraft',{name:item.name}),runAction(()=>openPreviousDraft(item))));ui.recovery.append(details);}
  }
  function closePreviousDraft(focus=true){
    if(!previousEditor)return;const previous=previousEditor;previousEditor=null;previous.controller.dispose();previous.host.remove();
    for(const [element,hidden]of previous.hidden){element.hidden=hidden;element.inert=false;}
    if(focus&&current())ui.input.focus();
  }
  async function openPreviousDraft(item){
    if(!current()||previousEditor)return;await saveQueue;
    if(!current())return;
    const hidden=new Map([...root.children].map(element=>[element,element.hidden]));for(const element of hidden.keys()){element.hidden=true;element.inert=true;}
    const host=node('section',undefined,'conversation-previous-draft');host.dataset.previousDraft='';
    const back=button(translateUI('chat.backSharedConversation'),runAction(async()=>{await previousEditor?.controller.prepareClose();closePreviousDraft();}));host.append(back,node('p',translateUI('chat.previousDraftLabel',{name:item.name}),'conversation-previous-draft-label'));
    const mount=node('section');host.append(mount);root.append(host);
    const controller=createAccountConversation({root:mount,request,getIdentity,drafts,readPastedImage,liveCaptions,source,sharing,onOriginal,onSaved,onAgentSpace:()=>announce(translateUI('chat.returnSharedSettings')),capabilities:{...(typeof capabilities==='function'?capabilities():capabilities),shared_agent_conversation:false}});
    previousEditor={controller,host,hidden};await controller.open({agentID:item.id,agentName:item.name});back.focus();
  }
  function updateJumpToLatest(){
    if(!ui.jumpToLatest)return;
    const {scrollHeight,clientHeight,scrollTop}=ui.scroller;
    ui.jumpToLatest.hidden=!cursor&&scrollHeight-clientHeight-scrollTop<=48;
    if(ui.jumpToLatest.hidden)return;
    const bottom=ui.scroller.getBoundingClientRect().top+clientHeight;
    let below=0;
    if(!cursor)for(let row=ui.list.lastElementChild;row;row=row.previousElementSibling){
      if(!row.dataset.messageId)continue;
      if(row.getBoundingClientRect().top<bottom)break;
      below++;
    }
    const label=below?`${below} below`:translateUI('chat.latestMessages');
    if(ui.jumpLabel.textContent!==label)ui.jumpLabel.textContent=label;
  }
  async function jumpToLatest(){
    const owner=bound,token=epoch;
    if(cursor)await loadMessages(null);
    if(!current(owner,token)||cursor)return;
    ui.scroller.scrollTop=ui.scroller.scrollHeight;
    ui.scroller.focus({preventScroll:true});updateJumpToLatest();
  }
  function translateComposer(){
    if(!current()||!ui.input||chatKeyboard.composing)return;
    const next=presentation(getIdentity());
    const changed=next.lang!==interfaceLang;
    interfaceLang=next.lang;translateUI=next.t;
    root.setAttribute('aria-label',translateUI('chat.title'));
    ui.messageLabel.textContent=translateUI('chat.input');
    if(macChat||deepSearch||!contextBar)ui.input.placeholder=translateUI(deepSearch?'notes.followUp':'chat.placeholder');
    ui.sendWithoutNotes.textContent=translateUI('chat.only');
    ui.sendWithoutNotes.title=translateUI('chat.scope');
    ui.sendWithoutNotes.setAttribute('aria-description',ui.sendWithoutNotes.title);
    updateSendAvailability();
    if(changed){
      translateNoteHeader();
      updateAgentIdentity();
      tools?.refresh?.();
      renderMessages();
    }
  }
  for(const event of ['tormie-interface-change','languagechange','storage'])
    window.addEventListener(event,translateComposer,{signal:messageMenuEvents.signal});
  function mount() {
    const next=presentation(getIdentity());
    interfaceLang=next.lang;translateUI=next.t;
    ui.switcher?.dispose();
    root.replaceChildren(); root.classList.add('account-conversation'); root.setAttribute('aria-label',translateUI('chat.title'));
    root.toggleAttribute('data-mac-note-discussion',!!macDiscussion);
    root.toggleAttribute('data-mac-chat',macChat);
    root.classList.add('desktop-chat');
    root.toggleAttribute('data-chat-turns',inlineTurns);
    root.toggleAttribute('data-writing-chat',!!target?.writing);
    root.toggleAttribute('data-mac-composer',macComposer);
    const heading = node('header',undefined,'account-conversation-heading');
    ui.avatar = button('T',runAction(openAgentSettings), 'conversation-agent-avatar');ui.avatar.setAttribute('aria-label',translateUI('chat.openAgentSpace'));ui.avatar.title=translateUI('chat.agentSettings');
    ui.avatar.addEventListener('animationend',event=>{
      if(event.animationName==='reply-draft-start')ui.avatar.removeAttribute('data-draft-start');
    });
    const notePane=contextBar&&(target?.kind==='card'||macChat)&&onBack&&!onBackToMain;
    if(notePane){
      heading.tabIndex=-1;
      ui.noteClose=discussionClose(translateUI,runAction(onBack),paneMode);
      ui.noteClose.classList.add('conversation-back','conversation-icon-control');
    }else if(onBack||onBackToMain){
      const label=target?.writingID?translateUI('writing.close'):target?.writing?translateUI('chat.closeMainChat'):research?translateUI('chat.backNotesResearch'):onBackToMain?translateUI('chat.back'):contextBar?translateUI('chat.backNote'):translateUI('chat.backNotes');
      const back=button(label,runAction(onBackToMain||onBack),'conversation-back');
      back.setAttribute('aria-label',label);back.title=label;back.innerHTML=icon(target?.writing?'close':'left',18);
      if(contextBar)back.classList.add('conversation-icon-control');
      heading.append(back);
    }
    ui.title = node('h2',translateUI('chat.withAgent',{name:agentName}));
    const headerControls=node('div',undefined,'account-conversation-actions');
    if(inlineTurns){
      ui.stopReply=button('',runAction(async()=>{
        const run=currentVisibleReply();
        if(!current() || !run || run.id!==ui.stopReply.dataset.stopRun || terminalReply(run))return;
        const result=await changeRun(run,'cancel');
        if(!result || !current())return;
        if(!terminalReply(result))throw problem('cancel_unconfirmed',translateUI('chat.confirmStop'));
        ui.input.focus({preventScroll:true});
      }),'chat-stop-reply');
      ui.stopReply.innerHTML=icon('stop',17);
      ui.stopReply.setAttribute('aria-label',translateUI('chat.stopReply'));
      ui.stopReply.hidden=true;
      headerControls.append(ui.stopReply);
    }
    if(headerActions)headerControls.append(headerActions);
    if(notePane)headerControls.append(ui.noteClose);
    const refreshButton=button(translateUI('chat.refresh'),runAction(refresh));
    if(!contextBar&&!(chatPage&&headerActions))headerControls.append(refreshButton);
    if(chatPage)iconControl(refreshButton,'refresh',translateUI('chat.refresh'));
    if(chatPage||contextBar){
      const identity=node('div',undefined,chatPage?'chat-identity':'discussion-identity');
      // Keep the heading accessible, reserving a second row for specific context.
      if(macChat){
        if(paneMode==='main'||(chatPage&&(!target?.kind||['daily','primary'].includes(target.kind)))){
          identity.classList.add('main-chat-identity');
          ui.title.classList.add('discussion-sr-only');
        }
        ui.avatar.classList.add('discussion-agent');
        identity.append(ui.avatar);
      }
      identity.append(ui.title);
      if(contextBar){
        ui.discussionLabel=node('span',target?.writingID?translateUI('writing.draft'):target?.writing?translateUI('notes.main'):deepSearch?translateUI('notes.inquiry'):research?translateUI('notes.searchTitle',{query:research.q}):target?.kind==='card'?translateUI('chat.noteDiscussion'):translateUI('chat.chats'));
        if(notePreview){
          ui.noteSource=button('',runAction(()=>current()&&notePreview&&onOriginal(copy(notePreview),ui.noteSource)),'discussion-source-link');
          ui.noteSummary=node('span',undefined,'discussion-note-summary');
          ui.noteSummary.hidden=true;
          ui.noteSource.append(ui.noteSummary,node('span',undefined,'discussion-source-label'));
          if(macDiscussion)ui.noteSource.insertAdjacentHTML('afterbegin',icon('file',13));
          identity.append(ui.noteSource);
          if(latestNoteAction){
            ui.noteVersion=node('div',undefined,'discussion-note-version');
            ui.latestNote=button('',runAction(()=>current()&&notePreview&&latestNoteAction.run(ui.latestNote)));
            ui.noteVersion.append(macDiscussion?ui.noteSource:node('span'),ui.latestNote);
            identity.append(ui.noteVersion);
          }
        }else if(macChat){
          if(paneMode!=='main')identity.append(ui.discussionLabel);
        }
        else identity.prepend(ui.discussionLabel);
        if(research){
          const date=(value,offset=0)=>new Date(Date.parse(value)+offset).toLocaleDateString('sv-SE');
          const range=[research.captured_from&&date(research.captured_from),
            research.captured_before&&date(research.captured_before,-1)];
          const period=range.some(Boolean)?range[0]===range[1]?range[0]:range.map(day=>day||'…').join(' – '):'';
          const filters=[research.tag,period].filter(Boolean).join(' · ')||(deepSearch?translateUI('notes.permitted'):'');
          if(filters)identity.append(node('small',filters,'research-filters'));
          identity.title=[ui.discussionLabel.textContent,filters].filter(Boolean).join(' · ');
        }
      }
      if(!macChat)heading.append(ui.avatar);
      heading.append(identity,headerControls);
    }else heading.append(ui.avatar,ui.title,headerControls);
    ui.selectBar = node('div',undefined,'conversation-selection');
    ui.selectionCount = node('span',translateUI('chat.noMessagesSelected'));
    ui.copy = button(translateUI('chat.copySelected'),runAction(copySelected)); ui.share = button(translateUI('chat.shareSelected'),runAction(shareSelected));
    ui.clearSelection = button(translateUI('chat.clearSelection'),()=>{selected.clear();renderMessages();});
    ui.selectBar.append(ui.selectionCount,ui.copy,ui.share,ui.clearSelection);
    ui.scroller = node('div',undefined,'message-scroller'); ui.scroller.setAttribute('aria-label',translateUI('chat.conversationMessages'));
    ui.scroller.tabIndex = -1;
    ui.paging = node('div',undefined,'conversation-pages');
    ui.earlier = button(translateUI('chat.earlierMessages'), runAction(() => nextCursor && loadMessages(nextCursor)));
    ui.latest = button(translateUI('chat.latestMessages'), runAction(() => loadMessages(null)));
    ui.pageError = node('span', '', 'conversation-page-error inline-error');
    ui.pageError.setAttribute('role', 'status');
    ui.retryPage = button(translateUI('chat.tryMessagesAgain'), runAction(() => failedPage && loadMessages(failedPage.cursor)));
    ui.paging.append(ui.earlier, ui.latest, ui.pageError, ui.retryPage);
    ui.list = node('div',undefined,'conversation-messages'); ui.list.dataset.accountMessages = '';
    // A review link the companion mentions keeps the person inside the signed-in
    // app; the standalone page stays a fallback for external Agent callers.
    ui.list.addEventListener('click',event=>{
      if(event.defaultPrevented||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey||!current()||agentID!=='tormie')return;
      const anchor=event.target?.closest?.('a[href]');
      if(!anchor||!anchor.closest('.message-body'))return;
      const id=connectionReviewID(anchor.href,bound?.origin||getIdentity()?.origin);
      if(!id)return;
      event.preventDefault();event.stopPropagation();reviewMcp(id);
    },{capture:true,signal:messageMenuEvents.signal});
    ui.pending = node('div',undefined,'conversation-messages conversation-pending-messages');
    ui.replyActivity=node('div',undefined,'conversation-reply-activity');
    ui.replyActivity.hidden=true;
    ui.replyActivity.setAttribute('aria-hidden','true');
    ui.activityPortrait=node('span',undefined,'reply-portrait');
    ui.activityPortrait.setAttribute('aria-hidden','true');
    ui.activityLabel=node('span',undefined,'reply-activity-label');
    ui.activityOrbit=node('span',undefined,'reply-orbit');
    ui.activityOrbit.setAttribute('aria-hidden','true');
    ui.activityOrbit.innerHTML=replyOrbit;
    ui.activityBubble=node('span',undefined,'reply-activity-bubble');
    ui.activityBubble.append(ui.activityLabel,ui.activityOrbit);
    ui.replyActivity.append(ui.activityPortrait,ui.activityBubble);
    ui.activityAnnouncement=node('span',undefined,'discussion-sr-only');
    ui.activityAnnouncement.setAttribute('role','status');
    ui.partials = node('div',undefined,'conversation-partials'); ui.partials.setAttribute('aria-live','polite');
    ui.tools=node('section',undefined,'conversation-tools');ui.tools.setAttribute('aria-label',tx('conv.connectedActivity'));
    if (inlineTurns) ui.scroller.append(ui.paging,ui.partials,ui.list,ui.pending);
    else ui.scroller.append(ui.paging,ui.list,ui.pending,ui.partials,ui.tools);
    ui.scroller.append(ui.replyActivity,ui.activityAnnouncement);
    const updateMessageMenu = () => {
      const menu = ui.list.querySelector('.conversation-message-menu[open]');
      if(menu)positionMessageMenu(menu);
    };
    const updateViewport=()=>{updateMessageMenu();updateJumpToLatest();};
    ui.scroller.addEventListener('scroll',updateViewport);
    const menuResize = new ResizeObserver(updateViewport);
    menuResize.observe(ui.scroller);
    messageMenuEvents.signal.addEventListener('abort',()=>menuResize.disconnect(),{once:true});
    document.addEventListener('pointerdown',event=>{
      const menu = ui.list.querySelector('.conversation-message-menu[open]');
      if(menu&&!menu.contains(event.target))menu.open=false;
      const actions=headerActions?.querySelector('details[open]');
      if(actions&&!actions.contains(event.target))actions.open=false;
    },{signal:messageMenuEvents.signal});
    ui.recovery = node('section',undefined,'conversation-draft-recovery');ui.recovery.hidden=true;
    ui.form = node('form',undefined,'conversation-composer');
    ui.contexts = node('div',undefined,'conversation-contexts');
    const label = ui.messageLabel = node('label',translateUI('chat.input'),'conversation-input-label'); const inputID = 'conversation-'+crypto.randomUUID(); label.htmlFor = inputID;
    ui.input = node('textarea'); ui.input.id = inputID; ui.input.rows = 1; ui.input.name = 'message';
    if(macChat||deepSearch||!contextBar)ui.input.placeholder=translateUI(deepSearch?'notes.followUp':'chat.placeholder');
    // Keep the DOM hint available even in a WebKit host that does not
    // reflect the enterKeyHint property on text areas.
    ui.input.setAttribute('enterkeyhint','send');
    ui.input.setAttribute('aria-keyshortcuts','Enter Meta+Enter Control+Enter');
    ui.input.addEventListener('input',()=>{
      if(!current()){resetForIdentity();return;}
      // A local acknowledgement of the first keystroke only. Draft restoration
      // and follow-up typing while a reply is in flight stay quiet.
      if(inlineTurns && !composer.text && ui.input.value && agentID==='tormie' && !matchMedia('(prefers-reduced-motion: reduce)').matches &&
          !currentVisibleReply() && ui.replyActivity.hidden){
        ui.avatar.setAttribute('data-draft-start','');
      }
      composer.text=ui.input.value;
      if(!composer.text.trim()&&!composer.noteResearchScope)delete composer.noteResearch;
      edited();
    });
    ui.input.addEventListener('compositionstart',()=>{chatKeyboard.compositionStart();updateSend();});
    ui.input.addEventListener('compositionend',event=>{chatKeyboard.compositionEnd(event);translateComposer();updateSend();});
    ui.input.addEventListener('keydown',chatKeyboard.keyDown);
    ui.attachments=node('details',undefined,'conversation-attachments');ui.attachmentsLabel=node('summary','Attachments');
    iconControl(ui.attachmentsLabel,'plus',toolsLabel());
    const attachmentPanel=node('div',undefined,'conversation-attachment-panel');
    ui.media = node('div',undefined,'conversation-media');
    ui.live = node('div',undefined,'conversation-live-transcript');
    if (directVoice) {
      ui.voice = node('div',undefined,'conversation-voice');
      ui.call=button('',beginCall,'call-launch');
      ui.call.innerHTML=icon('phone',18);
      ui.call.hidden=true;
      ui.call.setAttribute('aria-label',translateUI('call.title'));
      ui.call.setAttribute('aria-haspopup','dialog');
      ui.call.setAttribute('aria-keyshortcuts','Meta+Shift+L Control+Shift+L');
      ui.call.title=translateUI('call.title')+' · '+(/Mac/.test(navigator.platform)?'⌘⇧L':'Ctrl+Shift+L');
      root.addEventListener('keydown',event=>{
        if(event.defaultPrevented||event.repeat||event.isComposing||event.altKey||!event.shiftKey||
          !(event.metaKey||event.ctrlKey)||event.key.toLowerCase()!=='l'||ui.call.hidden||ui.call.disabled)return;
        event.preventDefault();beginCall();
      },{signal:messageMenuEvents.signal});
      ui.mediaOptions = node('div',undefined,'conversation-media-options');
      attachmentPanel.append(ui.mediaOptions);
    } else if (suppliedMedia) attachmentPanel.append(ui.live, ui.media);
    else {
      ui.attachmentControls = node('div', undefined, 'capture-media');
      attachmentPanel.append(ui.live, ui.attachmentControls);
    }
    ui.mediaCount = 0;
    ui.attachments.append(ui.attachmentsLabel,attachmentPanel);
    if (macComposer && attachmentPanel.showPopover) {
      // Keep the native disclosure and tab order, but escape the scrollable editor.
      attachmentPanel.popover = 'manual';
      const place = () => {
        if (!attachmentPanel.matches(':popover-open')) return;
        const box = ui.attachmentsLabel.getBoundingClientRect();
        attachmentPanel.style.left = Math.max(8, Math.min(box.left, innerWidth - attachmentPanel.offsetWidth - 8))+'px';
        const editor = ui.fields.getBoundingClientRect();
        const top = editor.top > 200 ? editor.top : box.top;
        const above = top >= innerHeight - box.bottom;
        attachmentPanel.style.maxHeight = Math.max(0,(above ? top : innerHeight-box.bottom)-16)+'px';
        attachmentPanel.style.top = (above ? top-attachmentPanel.offsetHeight-8 : box.bottom+8)+'px';
      };
      ui.attachments.addEventListener('toggle', () => {
        if (!attachmentPanel.isConnected) return;
        attachmentPanel.togglePopover(ui.attachments.open);
        place();
      });
      const resize = new ResizeObserver(place);
      resize.observe(ui.form);
      resize.observe(ui.attachmentsLabel);
      resize.observe(attachmentPanel);
      const signal = messageMenuEvents.signal;
      signal.addEventListener('abort',()=>resize.disconnect(),{once:true});
      window.addEventListener('resize',place,{signal});
      ui.form.addEventListener('scroll',place,{signal});
      const dismiss = event => {
        if (ui.attachments.open && !ui.attachments.contains(event.target)) ui.attachments.open=false;
      };
      document.addEventListener('pointerdown',dismiss,{signal,capture:true});
      document.addEventListener('focusin',event=>{
        // WebKit focuses the containing dialog between pointerdown and click.
        if (!event.target.contains(ui.attachments)) dismiss(event);
      },{signal});
      document.addEventListener('keydown',event=>{
        if(event.key==='Escape' && ui.attachments.open && !event.isComposing && !event.defaultPrevented){
          event.preventDefault();
          event.stopPropagation();
          ui.attachments.open=false;
          ui.attachmentsLabel.focus();
        }
      },{signal,capture:true});
      attachmentPanel.addEventListener('click',event=>{
        if(event.target.closest('[data-media-action]')) ui.attachments.open=false;
      });
    } else if (directVoice) ui.attachments.addEventListener('toggle', () => {
      if (ui.attachments.open) attachmentPanel.scrollIntoView({block:'nearest'});
    });
    mountCapture();
    const options = node('div',undefined,'conversation-send-options');
    ui.replyAvailability=node('small',undefined,contextBar?'discussion-reply-availability':undefined);
    ui.replyAvailability.id=inputID+'-reply-status';
    ui.input.setAttribute('aria-describedby',ui.replyAvailability.id);
    if(!contextBar){options.append(ui.replyAvailability);ui.replyOptions=options;}
    if(capability('vision')&&!capability('image_tools')){const visionLabel=node('label',undefined,'conversation-vision-option');ui.vision=node('input');ui.vision.type='checkbox';visionLabel.append(ui.vision,document.createTextNode(translateUI('chat.inspectImages')));attachmentPanel.append(visionLabel);}
    const cardOptions=node('div');
    if(capability('card_text_layers') && target?.anchorHasTwoTextLayers){
      const label=node('label',undefined,'conversation-vision-option');
      ui.cardTextLayers=node('input');ui.cardTextLayers.type='checkbox';
      label.append(ui.cardTextLayers,document.createTextNode(translateUI('chat.includeCaption')));
      cardOptions.append(label);
    }
    if(cardOptions.childElementCount)ui.cardOptions=cardOptions;
    const actions = node('div',undefined,'conversation-composer-actions');
    ui.emojiToggle=button(translateUI('chat.emoji'),event=>{
      if(!current())return;
      setEmojiOpen(ui.emoji.hidden);
      if(ui.emoji.hidden)return;
      if(event.detail===0)ui.emoji.firstElementChild?.focus();
      else if(!ui.form.contains(document.activeElement))ui.emojiToggle.focus({preventScroll:true});
    });
    iconControl(ui.emojiToggle,'smile',translateUI('chat.emoji'));
    ui.emoji = node('div',undefined,'conversation-emoji');ui.emoji.hidden=true;ui.emoji.setAttribute('aria-label',translateUI('chat.insertEmoji'));
    ui.emoji.id=inputID+'-emoji';
    ui.emoji.setAttribute('role','group');
    ui.emojiToggle.setAttribute('aria-controls',ui.emoji.id);
    ui.emojiToggle.setAttribute('aria-expanded','false');
    for(const emoji of EMOJI)ui.emoji.append(button(emoji,()=>insertEmoji(emoji)));
    ui.form.addEventListener('keydown',event=>{
      if(event.key!=='Escape'||event.defaultPrevented||event.isComposing||event.keyCode===229||chatKeyboard.composing)return;
      if(!ui.emoji.hidden){
        event.preventDefault();event.stopPropagation();
        setEmojiOpen(false);
        ui.emojiToggle.focus();
      }else if(captureBusy||ui.attachments.open){
        event.preventDefault();event.stopPropagation();
        // Dismissing a tool must not navigate away or interrupt a recording.
        if(captureBusy)return;
        ui.attachments.open=false;
        ui.attachmentsLabel.focus();
      }
    });
    ui.attachments.addEventListener('toggle',()=>{
      if(ui.attachments.open)setEmojiOpen(false);
    });
    ui.send = node('button',translateUI('chat.send'),'solid-button');ui.send.type='submit';ui.send.disabled=true;
    iconControl(ui.send,'upArrow',translateUI('chat.send'));
    ui.sendWithoutNotes=button(translateUI('chat.only'),runAction(async()=>{
      ui.attachments.open=false;
      await send(true);
    }),'quiet-button conversation-send-without-notes');
    ui.sendWithoutNotes.title=translateUI('chat.scope');
    ui.sendWithoutNotes.setAttribute('aria-description',ui.sendWithoutNotes.title);
    ui.sendWithoutNotes.hidden=true;
    if(chatPage&&capability('connection_management')){
      ui.addMcp=button(translateUI('chat.addMcp'),()=>{
        ui.attachments.open=false;
        reviewMcp();
      });
      attachmentPanel.append(ui.addMcp);
    }
    attachmentPanel.append(ui.sendWithoutNotes);
    let responderControl;
    if(canChooseResponder()){
      responderControl=node('span',undefined,'conversation-responder-control');
      ui.responderPicker=node('select',undefined,'conversation-responder');
      ui.responderPicker.setAttribute('aria-label',translateUI('chat.chooseResponder'));
      ui.responderPicker.title=translateUI('chat.chooseAgent');
      ui.responderPicker.addEventListener('change',runAction(()=>{
        const contact=contacts.find(item=>item.id===ui.responderPicker.value);
        if(contact)return selectAgent(contact);
      }));
      ui.responderMark=node('span',undefined,'conversation-responder-mark');
      ui.responderMark.setAttribute('aria-hidden','true');
      responderControl.innerHTML=icon('down',12);
      if(source==='macos'&&agentBridge?.request&&agentBridge.authorize){
        ui.switcher=agentSwitcher({root,bridge:agentBridge,current,select:selectAgent,manage:onManageLocalAgents,refresh:refreshContacts,report:announce});
      }
      responderControl.prepend(ui.responderMark,ui.switcher?.trigger||ui.responderPicker);
    }
    actions.append(...(research?[]:[ui.attachments]),ui.emojiToggle,...(directVoice?[ui.voice,ui.call]:[]),...(responderControl?[responderControl]:[]),
      ...(contextBar?[]:[options]),ui.send);
    ui.status=node('p','', 'conversation-status');ui.status.setAttribute('role','status');
    ui.contextUsage=node('details',undefined,'conversation-context-usage');
    ui.contextUsage.hidden=true;
    ui.contextUsage.append(node('summary'),node('div'));
    ui.form.append(ui.contextUsage);
    ui.fields=node('fieldset',undefined,'conversation-fields');ui.fields.append(ui.contexts,label,ui.input,...(ui.cardOptions?[ui.cardOptions]:[]),actions,ui.emoji);ui.form.append(ui.fields,...(contextBar?[ui.replyAvailability]:[]),ui.status);
    if (!suppliedMedia && !research) label.before(ui.media);
    if (directVoice) actions.before(ui.live);
    ui.form.addEventListener('submit',event=>{event.preventDefault();runAction(send)();});
    if(inlineTurns){
      let editorWidth=0,viewportHeight=0;
      const fitEditor=()=>{
        const width=ui.form.clientWidth;
        if(!width||(width===editorWidth&&innerHeight===viewportHeight))return;
        editorWidth=width;viewportHeight=innerHeight;resizeInput();
      };
      let resizeFrame=0;
      function scheduleEditorFit(){
        if(!resizeFrame)resizeFrame=requestAnimationFrame(()=>{resizeFrame=0;fitEditor();});
      }
      const editorResize=new ResizeObserver(scheduleEditorFit);editorResize.observe(ui.form);
      window.addEventListener('resize',scheduleEditorFit,{signal:messageMenuEvents.signal});
      messageMenuEvents.signal.addEventListener('abort',()=>{editorResize.disconnect();cancelAnimationFrame(resizeFrame);},{once:true});
    }
    let history=ui.scroller;
    if(chatPage){
      history=node('div',undefined,'chat-history');
      ui.jumpToLatest=button('',runAction(jumpToLatest),'chat-jump');
      ui.jumpToLatest.setAttribute('aria-label',translateUI('chat.jumpToLatest'));
      ui.jumpToLatest.setAttribute('aria-keyshortcuts','Meta+ArrowDown Control+End');
      ui.jumpToLatest.title=translateUI('chat.latestMessages');
      ui.jumpToLatest.innerHTML=icon('downArrow',16);
      ui.jumpLabel=node('span',translateUI('chat.latestMessages'));ui.jumpToLatest.append(ui.jumpLabel);
      ui.jumpToLatest.hidden=true;ui.scroller.tabIndex=0;
      ui.scroller.addEventListener('keydown',event=>{
        const shortcut=(event.metaKey&&event.key==='ArrowDown')||(event.ctrlKey&&event.key==='End');
        if(event.target!==ui.scroller||!shortcut||event.altKey||event.shiftKey||event.isComposing)return;
        event.preventDefault();void runAction(jumpToLatest)();
      });
      ui.runAnnouncement=node('div',undefined,'discussion-sr-only');
      ui.runAnnouncement.setAttribute('role','status');
      history.append(ui.scroller,ui.jumpToLatest,ui.runAnnouncement);
    }else if(inlineTurns){
      ui.runAnnouncement=node('div',undefined,'discussion-sr-only');
      ui.runAnnouncement.setAttribute('role','status');
      ui.scroller.append(ui.runAnnouncement);
    }
    const replyArea=target?.researchHistory?node('div',undefined,'conversation-research-history'):ui.form;
    if(target?.researchHistory)replyArea.append(node('div',translateUI('chat.researchHistory')),ui.status);
    root.append(heading,...(contextBar?[contextBar]:[]),ui.selectBar,history,ui.recovery,replyArea);renderMessages();renderContexts();resizeInput();updateReplyAvailability();
    if(target?.writingCompanion){
      const companion=node('section',undefined,'writing-observation');
      heading.after(companion);
      target.writingCompanion.mount({node:companion,
        changed:()=>{if(current()&&opened&&companion.isConnected)renderMessages();},
        open:(ref,link)=>Promise.resolve(onOriginal(ref,link)).catch(()=>announce(translateUI('writing.error'),true)),
        discuss:text=>{
          if(!current()||!opened||sending||chatKeyboard.composing||captureBusy||ui.input.disabled||
            hasDraftWords(composer)||composer.prepared||composer.noteEditTarget||capture.attachments().length||agentID!=='tormie'){
            announce(translateUI('writing.busy'),true);return;
          }
          ui.input.value=translateUI('writing.explore')+'\n\n'+text.split('\n').map(line=>'> '+line).join('\n');
          ui.input.dispatchEvent(new Event('input',{bubbles:true}));
          ui.input.focus({preventScroll:true});
        }});
    }
  }
  function renderContexts() {
    updateSend();ui.contexts.replaceChildren();
    if(composer.noteResearchScope&&!research){
      const scope=composer.noteResearchScope,context=node('section',undefined,'conversation-reference');
      context.append(node('small',translateUI('chat.notesSearch')),node('span',[scope.q,scope.tag].filter(Boolean).join(' · ')),
        button(translateUI('chat.removeSearchScope'),()=>{delete composer.noteResearchScope;delete composer.noteResearch;renderContexts();edited();ui.input.focus();}));
      ui.contexts.append(context);
    }
    if (retainedNoteDraft) ui.contexts.append(button(translateUI('chat.resumeNoteDraft'), runAction(async () => {
      const owner = bound, token = epoch, pending = retainedNoteDraft;
      const idle = () => current(owner, token) && retainedNoteDraft === pending && !sending && !captureBusy
        && !hasOtherDraftContent(composer, pending.draft.noteEditTarget, { allowEarlierVersion: true }) && !capture.attachments().length;
      if (!idle()) throw problem('draft_occupied', translateUI('chat.finishDraftBeforeNote'));
      const { key, draft } = pending;
      if (await loadDraftCapture(key, idle) && current(owner, token)) { retainedNoteDraft = null; restoreComposer(draft); ui.input.focus(); }
    })));
    if(composer.reply){const reply=node('section',undefined,'conversation-reply-context');reply.append(node('strong',translateUI('chat.replyTo',{name:composer.reply.author})),node('blockquote',composer.reply.quote),button(translateUI('chat.removeReply'),()=>{composer.reply=null;renderContexts();edited();}));ui.contexts.append(reply);}
    for (const source of composer.references) {
      const updateTarget = composer.noteEditTarget?.record_id === source.record_id && composer.noteEditTarget.version === source.version && source.coordinate === 'original_text';
      const context = node('section', undefined, 'conversation-reference');
      if(source.quote && !updateTarget && macComposer)context.classList.add('compact-note-reference');
      context.append(node('small', updateTarget ? translateUI('chat.noteUpdateTarget') : translateUI('chat.unsentRef')), sourceButton(source), button(translateUI('chat.removeRef'), () => {
        composer.references = composer.references.filter(item => item !== source);
        if (updateTarget) { delete composer.noteEditTarget; delete composer.noteResearch; }
        renderContexts(); edited();
      }));
      ui.contexts.append(context);
    }
  }
  function sourceButton(source) {
    const label = translateUI(source.coordinate==='derived_transcript'?'chat.transcriptVersion':'chat.originalVersion',{n:source.version});
    const open = button(label,runAction(async()=>{if(current())await onOriginal(copy(source),open);}),'sent-source');
    open.dataset.sourceRecord=source.record_id;open.dataset.sourceVersion=String(source.version);
    if(source.quote)open.append(node('span',source.quote,'sent-source-excerpt'));
    return open;
  }
  function renderMatchedImages(row,message,sources) {
    if(!assetURL || !capability('image_previews') || message.role!=='assistant' ||
        message.status!=='complete' || message.source_scope!=='reply')return;
    const gallery=node('div',undefined,'chat-matched-images'), seen=new Set();
    for(const ref of sources){
      if(!['image','attachment'].includes(ref.matched_media) || !ref.source_hash || !citationKey(ref))continue;
      for(const asset of ref.assets||[]){
        if(!UUID.test(asset.id) || seen.has(asset.id) ||
            !(supportsImagePreview(asset.mime_type) || /^image\/hei[cf]$/i.test(asset.mime_type)))continue;
        const preview=imagePreviewURL(assetURL(asset,{id:ref.record_id,version:ref.version}),480);
        if(!preview)continue;
        seen.add(asset.id);
        const open=button('',runAction(()=>onOriginal({...copy(ref),identity:copy(bound)},open)));
        open.setAttribute('aria-label',translateUI('chat.openOriginalAsset',{name:asset.filename||translateUI('chat.originalAttachment')}));
        const image=node('img');
        image.loading='lazy';image.alt='';image.decoding='async';
        image.onerror=()=>{open.remove();if(!gallery.childElementCount)gallery.remove();};
        image.src=preview;
        open.append(image);gallery.append(open);
      }
    }
    if(gallery.childElementCount)row.append(gallery);
  }
  function renderSources(container, sources, memory = false) {
    const trigger = citations.sourceTrigger(sources, {
      ...(memory ? { heading: translateUI('chat.memoryEvidence'), label: translateUI('chat.memoryEvidence') } : {}),
      renderAttachment, directRead: chatPage && !memory,
    });
    if (trigger) container.append(trigger);
  }
  function renderAttachment(asset, signal, reposition) {
    const attachment = node('div', undefined, 'source-preview-attachment');
    const filename = asset.filename || translateUI('chat.originalAttachment');
    const action = button('', async () => {
      if (action.getAttribute('aria-disabled') === 'true') return;
      action.setAttribute('aria-disabled', 'true');
      status.textContent = translateUI('chat.openingAttachment');
      try {
        await openAsset(asset, attachment, signal);
        status.textContent = '';
      } catch {
        if (signal.aborted) return;
        status.textContent = translateUI('chat.attachmentUnavailable');
        action.removeAttribute('aria-disabled');
      } finally {
        if (!signal.aborted) reposition();
      }
    }, 'source-preview-file');
    action.setAttribute('aria-label', translateUI('chat.openOriginalAsset',{name:asset.filename || translateUI('chat.attachment')}));
    action.innerHTML = icon('paperclip', 14);
    action.append(node('span', filename));
    action.insertAdjacentHTML('beforeend', icon('right', 12));
    const status = node('div', '', 'source-preview-attachment-status');
    status.setAttribute('role', 'status');
    attachment.append(action, status);
    return attachment;
  }
  function originalDownload(blob,filename,label=translateUI('chat.downloadOriginal'),scopeURLs=urls,isOpen=()=>true){
    const owner=bound,token=epoch;
    if(sharing?.exportFile)return button(label,runAction(async()=>{if(!current(owner,token)||!isOpen())return;await sharing.exportFile({blob,filename,isCurrent:()=>current(owner,token)&&isOpen()});}));
    const url=URL.createObjectURL(blob);scopeURLs.add(url);const download=node('a',label);download.href=url;download.download=filename;return download;
  }
  async function openAsset(asset,container,signal) {
    if(!UUID.test(asset.id||''))throw problem('conversation_asset',translateUI('chat.originalUnavailable'));
    const owner=bound,token=epoch;
    const isOpen=()=>!signal.aborted&&container.isConnected;
    // The service derives a WebP preview for HEIC too. Without it a photo attachment
    // can only be offered as a download, because no browser renders the original.
    const wantsPreview=capability('image_previews')&&(supportsImagePreview(asset.mime_type)||/^image\/hei[cf]$/i.test(String(asset.mime_type||'')));
    let preview=false,response;
    if(wantsPreview){
      try{response=await call('/assets/'+asset.id+'/preview?size=1600',{responseType:'blob',signal},owner,token);preview=true;}
      catch(error){if(signal.aborted||!current(owner,token))throw error;}
    }
    if(!response)response=await call('/assets/'+asset.id,{responseType:'blob',signal},owner,token);
    const blob=response instanceof Blob?response:response?.blob;
    if(!(blob instanceof Blob))throw problem('conversation_asset',translateUI('chat.originalOpenRecord'));
    if(!current(owner,token)||!isOpen())return;
    const attachmentURLs=new Set();
    signal.addEventListener('abort',()=>{for(const url of attachmentURLs)URL.revokeObjectURL(url);},{once:true});
    const mime=String(asset.mime_type||blob.type);
    const showImage=preview||/^image\/(png|jpeg|gif|webp)$/.test(mime);
    if(showImage||mime.startsWith('audio/')||mime.startsWith('video/')){
      const url=URL.createObjectURL(blob);attachmentURLs.add(url);
      if(showImage){const image=node('img');image.src=url;image.alt=translateUI('chat.originalImage');container.append(image);}
      else{const player=node(mime.startsWith('audio/')?'audio':'video');player.controls=true;player.preload='none';player.src=url;player.setAttribute('aria-label',translateUI(mime.startsWith('audio/')?'chat.originalAudio':'chat.originalVideo'));container.append(player);}
    }
    if(preview)container.append(button(translateUI('chat.downloadOriginal'),runAction(async()=>{
      const result=await call('/assets/'+asset.id,{responseType:'blob',signal},owner,token),original=result instanceof Blob?result:result?.blob;
      if(!current(owner,token)||!isOpen())return;if(!(original instanceof Blob))throw problem('conversation_asset',translateUI('chat.originalBytesNotLoaded'));
      if(sharing?.exportFile)await sharing.exportFile({blob:original,filename:asset.filename||'original',isCurrent:()=>current(owner,token)&&isOpen()});
      else{const link=originalDownload(original,asset.filename||'original',translateUI('chat.downloadOriginal'),attachmentURLs,isOpen);link.click();}
    })));
    else container.append(originalDownload(blob,asset.filename||'original',translateUI('chat.downloadOriginal'),attachmentURLs,isOpen));
  }
  function voiceBubble({ reply, variant, owner, token }) {
    return createVoiceReplyPlayer({
      reply, variant,
      isCurrent: () => current(owner, token),
      onDispose: url => urls.delete(url),
      loadAudio: async () => {
        const response = await call('/assets/' + reply.asset_id, { responseType: 'blob' }, owner, token);
        const blob = response instanceof Blob ? response : response?.blob;
        if (!(blob instanceof Blob)) throw problem('conversation_asset', translateUI(variant === 'message' ? 'chat.voiceMessageUnavailable' : 'chat.voiceReplyUnavailable'));
        if (!current(owner, token)) throw problem('conversation_identity', translateUI('chat.accountChanged'));
        const url = URL.createObjectURL(blob); urls.add(url); return url;
      }
    });
  }
  function renderVoiceReplies(row, message) {
    const owner = bound, token = epoch;
    if (message.role === 'assistant') {
      if (!Array.isArray(message.voice_replies) || !message.voice_replies.length) return;
      const replies = node('div', undefined, 'chat-voice-replies');
      for (const reply of message.voice_replies.slice(0, 4)) {
        if (!UUID.test(reply?.asset_id || '')) continue;
        const player = voiceBubble({ reply, variant: 'reply', owner, token });
        if (player) replies.append(player.element);
      }
      if (!replies.childElementCount) return;
      row.classList.add('has-voice');
      if (!textOf(message).trim()) row.classList.add('voice-only');
      row.append(replies);
      return;
    }
    if (message.role !== 'user') return;
    const sources = (Array.isArray(message.sources) ? message.sources : [])
      .filter(source => isVoiceAttachment(source) && UUID.test(audioAssetOf(source)?.id || ''));
    if (!sources.length) return;
    const replies = node('div', undefined, 'chat-voice-replies');
    for (const source of sources) {
      const asset = audioAssetOf(source);
      const player = voiceBubble({ reply: { asset_id: asset.id, duration_seconds: source.duration_seconds, filename: asset.filename }, variant: 'message', owner, token });
      if (player) replies.append(player.element);
    }
    if (!replies.childElementCount) return;
    row.classList.add('has-voice');
    row.append(replies);
    const transcript = voiceTranscriptOf(message);
    if (transcript) row.append(node('div', transcript, 'chat-voice-transcript'));
  }
  function positionMessageMenu(menu) {
    const panel=menu.querySelector('.conversation-message-actions');
    const trigger=menu.getBoundingClientRect(), viewport=ui.scroller.getBoundingClientRect();
    const margin=6, gap=4;
    if(trigger.bottom<=viewport.top||trigger.top>=viewport.bottom){menu.open=false;return;}
    const left=viewport.left+margin, right=viewport.left+ui.scroller.clientWidth-margin;
    const above=Math.max(0,trigger.top-viewport.top-margin-gap);
    const below=Math.max(0,viewport.bottom-trigger.bottom-margin-gap);
    panel.style.maxWidth=Math.max(0,right-left)+'px';
    panel.style.maxHeight=Math.max(above,below)+'px';
    const {width,height}=panel.getBoundingClientRect();
    const openBelow=height<=below||below>=above;
    menu.dataset.menuBelow=String(openBelow);
    panel.style.maxHeight=(openBelow?below:above)+'px';
    panel.style.left=(Math.max(left,Math.min(trigger.right,right)-width)-trigger.left)+'px';
  }
  function renderPageControls() {
    const focused = document.activeElement;
    ui.earlier.toggleAttribute('hidden', !nextCursor);
    ui.latest.toggleAttribute('hidden', !cursor);
    ui.retryPage.toggleAttribute('hidden', !failedPage);
    ui.paging.toggleAttribute('hidden', !nextCursor && !cursor && !failedPage);
    const error = failedPage?.message || '';
    if (ui.pageError.textContent !== error) ui.pageError.textContent = error;
    if (ui.paging.contains(focused) && focused.hidden) {
      const fallback = [ui.latest, ui.earlier, ui.retryPage].find(control => !control.hidden) || ui.scroller;
      fallback.focus({ preventScroll: true });
    }
  }
  const needsSavedDeliveryRecovery = item => confirmedDeliveryIDs.has(item.id) && item.status === 'failed'
    && (item.manualRetry === true || item.error?.permanent === true);
  function captureViewport() {
    const scroller=ui.scroller,atBottom=scroller.scrollHeight-scroller.clientHeight-scroller.scrollTop<64;
    if(atBottom)return {atBottom};
    const top=scroller.getBoundingClientRect().top;
    const anchor=[...ui.list.children].find(row=>(row.dataset.messageId||row.dataset.toolRun)&&row.getBoundingClientRect().bottom>top);
    return {anchor, anchorTop:anchor?.getBoundingClientRect().top};
  }
  function restoreViewport({atBottom,anchor,anchorTop}) {
    const scroller=ui.scroller;
    const retained=anchor?.isConnected?anchor:messageRows.get(anchor?.dataset.messageId)?.row;
    if(atBottom)scroller.scrollTop=scroller.scrollHeight;
    else if(retained?.isConnected)scroller.scrollTop+=retained.getBoundingClientRect().top-anchorTop;
  }
  // Show observable work only. Never fabricate progress from elapsed time.
  function replyPhase(run){
    if(run.metrics?.context_compacting&&run.status==='running')return translateUI('chat.phaseCondensing');
    if(run.question)return translateUI('chat.phaseAnswer');
    if(run.status==='pending'&&run.metrics?.retry_at)return translateUI('chat.phaseReconnecting');
    if(run.status==='pending'&&!run.analysis_coverage)return translateUI('chat.phaseQueued');
    if(run.status==='waiting_for_agent')return translateUI('chat.phaseWaitingAgent');
    if(run.partial_text)return translateUI('chat.phaseReplying');
    const event=(run.goal?.events||run.activity)?.at(-1)?.kind;
    if(event==='review_started')return translateUI('chat.phaseChecking');
    if(event==='plan_updated')return translateUI('chat.phasePlanning');
    const coverage=run.analysis_coverage;
    if(coverage?.complete)return translateUI('chat.phasePreparing');
    if(Number.isSafeInteger(coverage?.inspected_records) && Number.isSafeInteger(coverage.matched_records))
      return translateUI('chat.phaseReading',{inspected:coverage.inspected_records,matched:coverage.matched_records});
    if(run.card_reflection)return translateUI('reflection.working');
    return deepSearch?translateUI('notes.finding'):research?translateUI('chat.phaseReviewingNotes'):translateUI('chat.phaseThinking');
  }
  // Only list runs we can navigate to on this page. Never infer ownership
  // from chronology: a follow-up may finish before its parent.
  function turnActivity(){
    if(!current())return [];
    const prompts=new Map(messages.filter(m=>m.role==='user').map(m=>[m.id,m]));
    const byID=new Map([...citationRuns,...visibleConversationRuns().map(run=>[run.id,run])]);
    const items=[];
    for(const run of byID.values()){
      const prompt=prompts.get(run.trigger_message_id);
      if(!prompt || supersededRuns.has(run.id) || run.kind!=='conversation' || run.status==='not_requested')continue;
      if(!messageRows.get(prompt.id)?.row.isConnected)continue;
      const status={complete:translateUI('chat.turnAnswered'),failed:run.error?.code==='provider_timeout'?translateUI('chat.turnTimedOut'):translateUI('chat.turnInterrupted'),
        cancelled:translateUI('chat.turnStopped'),awaiting_approval:translateUI('chat.turnNeedsApproval'),pending:translateUI('chat.turnQueued')}[run.status];
      items.push({id:prompt.id,time:prompt.created_at,question:textOf(prompt).split('\n',1)[0]||translateUI('chat.attachedNote'),
        state:run.status,label:status||tools?.progressLabel(run.id)||replyPhase(run)});
    }
    return items.sort((a,b)=>Date.parse(b.time)-Date.parse(a.time));
  }
  function revealTurn(id){
    const row=messageRows.get(id)?.row;
    if(!current()||!row?.isConnected)return;
    row.tabIndex=-1;
    row.focus({preventScroll:true});
    row.scrollIntoView({block:'center',inline:'nearest'});
  }
  function canStopReply(run){
    return !!(ui.stopReply && run && !cursor && !target?.researchHistory && run.id && run.conversation_id===conversationID &&
      capability('conversation_run_retry')===true && run.status!=='awaiting_approval');
  }
  function updateReplyActivity() {
    const run=currentVisibleReply();
    const pending=[stagedMessage?.item,...pendingDelivery.map(({item})=>item)].some(item=>
      item && !item.blockedByEarlier && !confirmedDeliveryIDs.has(item.id) &&
      (item.status==='sending'||item.status==='queued'&&!item.retryCount));
    let motion='', label='', progress='', toolHeading;
    if(!cursor && !target?.researchHistory){
      if(run && !run.progressPaused && run.status!=='awaiting_approval'){
        progress=run.question?'':tools?.progressLabel(run.id)||'';
        if(!progress){
          motion=run.question?'question':run.status==='waiting_for_agent'||run.status==='pending'?'waiting':
            run.partial_text?'writing':'thinking';
          label=replyPhase(run);
        }else if(!run.partial_text && run.status==='running'){
          toolHeading=tools?.activeHeading(run.id);
        }
      }else if(!run && !localChat && pending && navigator.onLine!==false){
        motion='sending';
        label=translateUI('chat.sending');
      }
    }
    if(ui.activityLabel.textContent!==label)ui.activityLabel.textContent=label;
    // A tool disclosure already says what is happening. Give it the single
    // moving portrait instead of adding another status or hiding the review.
    const portrait=ui.activityPortrait, orbit=ui.activityOrbit;
    if(motion || toolHeading){
      ui.avatar.removeAttribute('data-draft-start');
      const id=run?.agent_id||agentID;
      const contact=contacts.find(item=>item.id===id);
      const face=id==='tormie'?replyActivityCharacter:agentPortrait(contact||{id,name:run?.agent_name||agentName},30);
      if(ui.portraitMarkup!==face){
        portrait.innerHTML=face;
        ui.portraitMarkup=face;
      }
      portrait.dataset.motion=toolHeading?'thinking':motion;
    }
    if(toolHeading){
      if(portrait.parentNode!==toolHeading)toolHeading.prepend(portrait);
      if(orbit.parentNode!==toolHeading)toolHeading.querySelector('.chat-trace-title').after(orbit);
    }else{
      if(portrait.parentNode!==ui.replyActivity)ui.replyActivity.prepend(portrait);
      if(orbit.parentNode!==ui.activityBubble)ui.activityBubble.append(orbit);
    }
    const slot=motion && run && inlineTurns && messageRows.get(run.trigger_message_id)?.statusSlot;
    if(slot && ui.replyActivity.parentNode!==slot)slot.append(ui.replyActivity);
    else if(!slot && ui.replyActivity.parentNode!==ui.scroller)ui.activityAnnouncement.before(ui.replyActivity);
    const announcement=label||progress;
    if(ui.stopReply){
      const canStop=canStopReply(run);
      ui.stopReply.hidden=!canStop;
      ui.stopReply.disabled=!canStop || activeRunActions.has(run?.id);
      ui.stopReply.dataset.stopRun=canStop?run.id:'';
      ui.stopReply.title=canStop && announcement ? announcement+' · '+translateUI('chat.stopReply') : translateUI('chat.stopReply');
    }
    if(ui.activityAnnouncement.textContent!==announcement)ui.activityAnnouncement.textContent=announcement;
    if(ui.replyActivity.dataset.motion!==motion)ui.replyActivity.dataset.motion=motion;
    ui.replyActivity.hidden=!motion;
  }
  function appendCommentary(row,run){
    if(!run || run.evidence_withheld)return;
    const updates=Array.isArray(run.commentary)?run.commentary.filter(text=>typeof text==='string' && text.trim()):[];
    const coverage=run.analysis_coverage;
    if(['running','pending'].includes(run.status) && Number.isSafeInteger(coverage?.missing_text) && coverage.matched_records>0)
      updates.push(translateUI('chat.scanScope',{matched:coverage.matched_records}));
    if(!updates.length)return;
    const group=node('div',undefined,'chat-commentary');
    // A progress update is never a second answer, an actionable proposal
    // or a Markdown source. Keep it outside the copy/quote target.
    for(const text of updates)group.append(node('p',text));
    row.append(group);
  }
  function appendActivity(row,run){
    const goal=run?.goal;
    const events=goal?.events||run?.activity;
    if(!events?.length)return;
    // A tool receipt already describes the request and its outcome. Keep the
    // timeline for plans, clarifications, reviews and other distinct steps.
    const shown=events.filter(event=>!run.tool_requests?.length || !['tool_requested','tool_complete'].includes(event.kind));
    if(!shown.length || (!goal && shown.every(event=>['started','reply_ready'].includes(event.kind))))return;
    const details=node('details',undefined,'dsh-goal');
    const labels={tool_complete:'activityToolFinished',reply_ready:'activityReplyReady',compacted:'activityCompacted',started:'activityStarted',plan_updated:'activityPlanUpdated',tool_requested:'activityToolRequested',
      waiting_for_answer:'activityWaitingAnswer',answered:'activityAnswered',skipped:'activitySkipped',
      review_started:'activityReviewStarted',review_complete:'activityReviewComplete',continued:'activityContinued',
      completed:'activityCompleted',incomplete:'activityIncomplete',unverified:'activityUnverified',
      pending:'activityPending',running:'activityRunning',failed:'activityFailed',cancelled:'activityCancelled',
      awaiting_approval:'activityAwaitingApproval',waiting_for_agent:'activityWaitingAgent'};
    const label=key=>translateUI('chat.'+(labels[key]||'activityUpdated'));
    const heading=node('summary',goal?translateUI('chat.activityGoal',{state:label(goal.state)}):translateUI('chat.activityHeading'));
    heading.insertAdjacentHTML('afterbegin',icon('clock',14));
    heading.insertAdjacentHTML('beforeend',icon('right',13));
    details.append(heading);
    for(const {kind,at} of shown){
      const time=Number.isFinite(Date.parse(at))?new Date(at).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})+' · ':'';
      details.append(node('div',time+label(kind)));
    }
    const interruption=row.querySelector('.chat-timeout');
    if(interruption)interruption.append(details);
    else row.append(details);
  }

  // The reference is a read-only Notes card, never a feed selection or a new message.
  function discussionCard(ref) {
    const currentNote=citationKey(ref)===citationKey(notePreview);
    const snapshot=currentNote?notePreview:ref;
    const text=replyExcerpt(snapshot.quote||'');
    const assets=snapshot.assets||[];
    const label=translateUI(ref.coordinate==='derived_transcript'?'view.transcript':'chat.anchor');
    const host=node('div',undefined,'discussion-note');
    const time=snapshot.captured_at;
    host.innerHTML=desktopCard({
      classes:'discussion-miniature',timestamp:time,label,
      ...(!time?{stampLabel:label+' · v'+ref.version,stampTitle:label}:{}),
      writing:desktopMarkdown(text,{interactiveTags:false}),
    });
    const card=host.firstElementChild;
    const body=card.querySelector('.record-body');
    // Keep formatting, but leave links and tasks to the full reader.
    body.inert=true;
    if(!body.textContent.trim())body.textContent=text||assets[0]?.filename||label;
    const photo=assets.find(item=>supportsImagePreview(item.mime_type)||/^image\/hei[cf]$/i.test(item.mime_type));
    if(assetURL&&photo&&capability('image_previews')&&UUID.test(photo.id)){
      const preview=imagePreviewURL(assetURL(photo,{id:ref.record_id,version:ref.version}),480);
      if(preview){
        const image=node('img',undefined,'discussion-note-photo');
        image.loading='lazy';image.alt='';image.onerror=()=>image.remove();
        image.src=preview;
        body.before(image);
      }
    }
    const actions=card.querySelector('.record-actions');
    if(ref.coordinate==='derived_transcript'&&time)actions.append(node('span',label));
    if(assets.length){
      const asset=assets[0], audio=asset.mime_type?.startsWith('audio/');
      const duration=Math.round(snapshot.duration||asset.duration_seconds);
      const media=citations.sourceTrigger([{...ref,assets}],{renderAttachment});
      media.innerHTML=icon(audio?'mic':asset.mime_type?.startsWith('image/')?'image':'paperclip',15);
      media.setAttribute('aria-label',assets.map(item=>item.filename||translateUI('calendar.attachment')).join(', '));
      if(assets.length>1)media.append(String(assets.length));
      else if(audio&&duration>0)media.append(Math.floor(duration/60)+':'+String(duration%60).padStart(2,'0'));
      actions.append(media);
    }
    const open=button('',runAction(async()=>{
      if(current())await onOriginal(copy(ref),open);
    }), 'discussion-note-open');
    open.setAttribute('aria-label',label+' · v'+ref.version+' · '+body.textContent.slice(0,90));
    actions.insertAdjacentHTML('beforeend',icon('open',13));
    card.append(open);
    if(currentNote)host.dataset.currentNote='';
    return host;
  }
  function translateNoteHeader(){
    if(ui.noteClose)labelDiscussionClose(ui.noteClose,translateUI,paneMode);
    if(!notePreview||!ui.noteSource)return;
    ui.noteSource.setAttribute('aria-label',translateUI('chat.viewSource'));
    const earlier=macDiscussion&&ui.noteVersion?.contains(ui.noteSource);
    ui.noteSource.lastElementChild.textContent=translateUI(earlier?'chat.olderVersion':'chat.viewSource');
    if(ui.noteVersion){
      if(!macDiscussion)ui.noteVersion.firstElementChild.textContent=translateUI('chat.olderVersion');
      ui.latestNote.textContent=translateUI(latestNoteAction.label);
    }
  }
  function clearNotePreview(){
    notePreview=openingCard=null;
    ui.noteSource?.remove();
    ui.noteVersion?.remove();
    noteObserver?.disconnect();
    observedCards.clear();
  }
  function updateNotePreview(next){
    notePreview=next;
    if(ui.noteVersion?.contains(ui.noteSource))ui.noteVersion.before(ui.noteSource);
    ui.noteVersion?.remove();
    ui.noteVersion=null;
    openingCard=null;
    renderMessages();
  }
  function trackNoteCard(){
    if(!notePreview||!ui.noteSummary)return;
    const cards=ui.list.querySelectorAll('[data-current-note]');
    const summary=ui.noteSummary;
    const update=()=>{summary.hidden=[...observedCards.values()].some(Boolean);};
    noteObserver??=new IntersectionObserver(entries=>{
      for(const entry of entries)if(observedCards.has(entry.target))observedCards.set(entry.target,entry.intersectionRatio>=0.35);
      update();
    },{root:ui.scroller,threshold:0.35});
    for(const card of observedCards.keys())if(!ui.list.contains(card)){
      noteObserver.unobserve(card);
      observedCards.delete(card);
    }
    for(const card of cards)if(!observedCards.has(card)){
      observedCards.set(card,true);
      noteObserver.observe(card);
    }
    update();
  }
  let lastCardRows;
  function renderMessages(viewport = captureViewport()) {
    if(cardIO && !accessLost && conversationID && !cursor && messages!==lastCardRows && current()){
      lastCardRows=messages;
      if(messages.length || readingRestored)cardIO.rows(messages,conversationID);
    }
    const ordered=[];renderPageControls();
    const visible=new Set(messages.map(message=>message.id));
    // A saved message stays confirmed when the reader moves to a different page.
    const pending = pendingDelivery.filter(({ item }) => {
      if (visible.has(item.id)) confirmedDeliveryIDs.add(item.id);
      const inlineRecovery = chatPage && visible.has(item.id) && item.error?.code === 'message_delivery_unconfirmed';
      return !confirmedDeliveryIDs.has(item.id) || item.error?.code === 'delivery_ack'
        || (needsSavedDeliveryRecovery(item) && !inlineRecovery);
    });
    const unconfirmed = new Map(pendingDelivery.filter(({item})=>item.error?.code==='message_delivery_unconfirmed').map(({item})=>[item.id,item]));
    if (stagedMessage) {
      const id = stagedMessage.item.id;
      if (visible.has(id)) confirmedDeliveryIDs.add(id);
      if (!confirmedDeliveryIDs.has(id) && !pending.some(({ item }) => item.id === id)) pending.push(stagedMessage);
    }
    const after = new Map(), replies = new Map(), replyAnchors = new Map(), replyTools = new Map();
    const byAnswer=new Map();
    const reflections=new Set();
    for(const run of citationRuns.values()){
      if(run.message_id)byAnswer.set(run.message_id,run);
      if(notePreview&&run.card_reflection&&run.trigger_message_id)reflections.add(run.trigger_message_id);
    }
    if(notePreview&&ui.noteSummary){
      if(!openingCard){
        openingCard=discussionCard(notePreview);
        const preview=openingCard.querySelector('.record-body').textContent.trim().split('\n',1)[0].slice(0,140);
        ui.noteSummary.textContent=preview||translateUI('chat.viewSource');
        ui.noteSource.title=ui.noteSummary.textContent+' · v'+notePreview.version;
        ui.noteSource.setAttribute('aria-description',ui.noteSource.title);
        translateNoteHeader();
      }
      // A manually opened or automatic discussion has no exploration prompt.
      if(!nextCursor&&!messages.some(message=>reflections.has(message.id)))ordered.push(openingCard);
    }
    const userIDs = new Set(messages.filter(message=>message.role==='user').map(message=>message.id));
    const assistantIDs = new Set(messages.filter(message=>message.role==='assistant').map(message=>message.id));
    const active = document.activeElement;
    const toolFocus = ui.list.contains(active) && active.closest('[data-tool-run]') ? active : null;
    const place = (map, id, row) => {
      if(!map.has(id))map.set(id,[]);
      map.get(id).push(row);
    };
    if(inlineTurns){
      for(const message of messages){
        if(message.role!=='assistant')continue;
        const trigger=message.trigger_message_id||byAnswer.get(message.id)?.trigger_message_id||messageRows.get(message.id)?.trigger;
        if(trigger)replyAnchors.set(message.id,trigger);
        if(userIDs.has(trigger))place(replies,trigger,message);
      }
    }
    // Off-page history cannot claim the newest turn. An outstanding review
    // must still be reachable even when its original prompt is off page.
    const activity=(tools?.activity()||[]).sort((a,b)=>(a.run.created_at||'').localeCompare(b.run.created_at||''));
    for(const {run,row} of activity){
      if(supersededRuns.has(run.id))continue;
      if(noteEditView && run.tool_requests?.length && run.tool_requests.every(item=>
        item.tool==='tormie_edit_note' && item.connection_id==='tormie-note-edits' && item.status==='complete') &&
        messages.some(message=>message.id===run.message_id && message.note_edit_proposal===true)){
        row.remove();
        continue;
      }
      if(assistantIDs.has(run.message_id))place(replyTools,run.message_id,row);
      else if(userIDs.has(run.trigger_message_id))place(after,run.trigger_message_id,row);
      else if(inlineTurns && ((!cursor && !terminalReply(run)) ||
        run.tool_requests.some(item=>['pending','awaiting_approval','uncertain'].includes(item.status))))ordered.push(row);
      else if(!inlineTurns&&row.parentNode!==ui.tools)ui.tools.append(row);
    }
    if(!messages.length && !pending.length && !ordered.length){
      if(loading || (localChat && prepareContext && !readingRestored && !failedPage)){
        if(!localChat)ordered.push(node('p',translateUI('chat.loadingConversation'),'conversation-empty'));
      }
      else if(!failedPage && !contextBar && !target?.researchHistory && !cursor && !nextCursor){
        if(chatPage && conversationID && !target?.cardContext){
          const welcome=node('div',undefined,'conversation-empty chat-welcome');
          const portrait=node('img');
          portrait.src='/design/assets/tormie/wave.png';
          portrait.alt='';portrait.width=64;portrait.height=64;
          welcome.append(portrait,node('p',translateUI('chat.whatsOnYourMind')));
          ordered.push(welcome);
        }else if(!chatPage)ordered.push(node('p',translateUI('chat.leaveMessage'),'conversation-empty'));
      }
    }
    selected=new Set([...selected].filter(id=>visible.has(id)));
    for(const [id,entry] of messageRows)if(!visible.has(id)){
      entry.row.querySelectorAll('.chat-space-art').forEach(el=>spaceObserver?.unobserve(el));
      entry.row.querySelectorAll('.nr-card').forEach(el=>editObserver?.unobserve(el));
      messageRows.delete(id);
    }
    let previousDay=null,previousMessage=null;
    const retainedDays=inlineTurns?new Map([...ui.list.querySelectorAll('.chat-date')].map(row=>[row.dataset.day,row])):null;
    const followsTrigger = message => message.role==='assistant'&&userIDs.has(replyAnchors.get(message.id));
    const orderedMessages = inlineTurns ? messages.filter(message=>!followsTrigger(message))
      .flatMap(message=>[message,...(replies.get(message.id)||[])]) : messages;
    const displayedOffer=target?.writingCompanion?.shownMessage?.();
    const displayMessages=displayedOffer?orderedMessages.filter(message=>message.id!==displayedOffer):orderedMessages;
    // Merge device-only rows at turn boundaries without reordering server replies or tools.
    const before = new Map(), pendingRows = [];
    let turnIndex=0;
    for(const entry of pending){
      const {item}=entry;
      if(entry.row.hasAttribute('data-saved-delivery-recovery') !== needsSavedDeliveryRecovery(item))
        entry.row=pendingMessage(item);
      // A withdrawn card upload can be restored as a new send against changed
      // settings. Keep its original in recovery, outside the new discussion.
      if(!inlineTurns || (item.status==='withdrawn' && item.body.card_context)){
        pendingRows.push(entry.row);
        continue;
      }
      if(visible.has(item.id)){
        place(after,item.id,entry.row);
        continue;
      }
      const time=Date.parse(item.orderAt ?? item.createdAt);
      if(cursor && time>Date.parse(messages.at(-1)?.created_at))continue;
      // Never move backwards through the queue if the device clock changes.
      while(turnIndex<displayMessages.length){
        const turn=displayMessages[turnIndex];
        if(!followsTrigger(turn)&&Date.parse(turn.created_at)>time)break;
        turnIndex++;
      }
      const next=displayMessages[turnIndex];
      if(next)place(before,next.id,entry);
      else pendingRows.push(entry.row,...(entry.notice?[entry.notice]:[]));
    }
    const appendDay = timestamp => {
      const date=inlineTurns&&timestamp?new Date(timestamp):null;
      const day=date&&Number.isFinite(date.valueOf())?dayFormatter.format(date):null;
      if(day&&day!==previousDay){
        const separator=retainedDays.get(day)||node('div',day,'chat-date');retainedDays.delete(day);separator.dataset.day=day;ordered.push(separator);
      }
      previousDay=day;
      return day;
    };
    const appendPending = id => {
      for(const {item,row,notice} of before.get(id)||[]){
        appendDay(item.orderAt ?? item.createdAt);
        previousMessage=null;
        ordered.push(row);
        if(notice)ordered.push(notice);
      }
    };
    let turnDate;
    const lastUserIndex=displayMessages.findLastIndex(message=>message.role==='user');
    for(let messageIndex=0;messageIndex<displayMessages.length;messageIndex++){
      const message=displayMessages[messageIndex];
      appendPending(message.id);
      const timestamp = followsTrigger(message) ? turnDate || message.created_at : message.created_at;
      if(message.role==='user')turnDate=message.created_at;
      const lastDay=previousDay,day=appendDay(timestamp);
      const continuation=chatPage&&message.role==='assistant'&&previousMessage?.role==='assistant'&&day===lastDay&&
        (message.agent_id||authorOf(message))===(previousMessage.agent_id||authorOf(previousMessage));
      previousMessage=message;
      const run=byAnswer.get(message.id);
      const trustedSources=sourcesFor(message,run);
      // Match the saved run, never the localized wording a person might also type.
      const reflection=message.role==='user' && reflections.has(message.id) &&
        (message.sources||message.references)?.find(ref=>ref.record_id===notePreview.record_id&&citationKey(ref));
      const signature=JSON.stringify([message,trustedSources,reflection?citationKey(notePreview):null,run?.id,run?.goal,run?.activity,run?.commentary,run?.note_import_guide,run?.connection_reviews,run?.tool_requests?.length]),retained=messageRows.get(message.id);
      const statusSlot = inlineTurns && message.role==='user' ? retained?.statusSlot || node('div',undefined,'chat-turn-status') : null;
      const appendRow = row => {
        if(message.role==='assistant'&&agentID==='tormie'&&run?.note_import_guide&&onNavigate&&
           capability('note_import')&&!row.querySelector('.chat-note-import')){
          const actions=node('div',undefined,'chat-note-import');
          actions.append(button(translateUI('bring.title'),()=>{if(current())onNavigate('onboarding',{importNotes:true});}));
          row.append(actions);
        }
        if(message.role==='assistant'&&agentID==='tormie'&&run?.connection_reviews?.length&&!row.querySelector('.chat-mcp-actions')){
          const actions=node('div',undefined,'chat-mcp-actions');
          for(const id of run.connection_reviews)if(UUID.test(id))actions.append(button(translateUI('chat.reviewConnection'),()=>reviewMcp(id)));
          row.append(actions);
        }
        if(chatPage&&message.role==='user'){
          const recovery=target?.researchHistory?null:unconfirmed.get(message.id), prior=row.querySelector(':scope>.chat-send-failure');
          if(recovery&&!prior)row.append(sendFailure(recovery));
          else if(!recovery)prior?.remove();
          row.classList.toggle('chat-send-failed',Boolean(recovery));
        }
        const activity = replyTools.get(message.id);
        if(activity?.length){
          let next = row.querySelector(':scope > .message-body');
          if(inlineTurns){
            // Keep the answer first without detaching an already focused disclosure.
            next = next?.nextElementSibling || null;
            while(next?.classList.contains('conversation-turn-tools')) next=next.nextElementSibling;
          }
          for(let index=activity.length-1;index>=0;index--){
            const trace=activity[index];
            if(trace.parentNode!==row||trace.nextSibling!==next)row.insertBefore(trace,next);
            next=trace;
          }
        }
        ordered.push(row);
        if(statusSlot)ordered.push(statusSlot);
        ordered.push(...(after.get(message.id)||[]));
      };
      if(retained?.signature===signature){retained.trigger=replyAnchors.get(message.id);retained.row.classList.toggle('is-continuation',continuation);retained.row.querySelector('.conversation-message-menu input[type="checkbox"]').checked=selected.has(message.id);appendRow(retained.row);continue;}
      const row=node('article',undefined,'message '+(message.role==='assistant'?'assistant':'user'));row.dataset.messageId=message.id;
      if(continuation)row.classList.add('is-continuation');
      const byline=node('div',undefined,'conversation-byline');
      row.setAttribute('aria-label',message.role==='assistant'?translateUI('chat.replyFrom',{name:authorOf(message)}):translateUI('chat.yourMessage'));
      const menu=node('details',undefined,'conversation-message-menu'),more=node('summary');more.innerHTML=icon('more',15);more.setAttribute('aria-label',translateUI('chat.messageActionsFor',{name:authorOf(message)}));menu.append(more);byline.append(menu);
      const closeMenu=()=>{menu.open=false;more.focus({preventScroll:true});};
      menu.addEventListener('keydown',event=>{if(event.key==='Escape'&&menu.open){event.preventDefault();event.stopPropagation();closeMenu();}});
      const check=node('input');check.type='checkbox';check.checked=selected.has(message.id);check.setAttribute('aria-label',translateUI('chat.selectMessageBy',{name:authorOf(message)}));check.onchange=()=>{if(!current())return;if(check.checked)selected.add(message.id);else selected.delete(message.id);closeMenu();renderSelection();};
      const userVoice=message.role==='user'&&(Array.isArray(message.sources)?message.sources:[]).some(source=>{
        const asset=isVoiceAttachment(source)?audioAssetOf(source):null;
        return !!asset&&UUID.test(asset.id||'');
      });
      const writtenText=userVoice?String(message.text??message.content??''):textOf(message);
      if(userVoice&&!writtenText.trim())row.classList.add('voice-only');
      const body=node('div',undefined,'message-body');
      if(reflection){
        row.classList.add('note-reflection');
        const request=node('div',undefined,'discussion-invitation');
        request.innerHTML=icon('insight',15);
        request.append(textOf(message));
        body.append(discussionCard(reflection),request);
      }else if(message.voice_call){
        body.classList.add('call-receipt');
        const [title,notice,...lines]=message.text.split('\n\n');
        body.append(node('strong',title),node('small',notice));
        for(const line of lines){
          const mine=line.startsWith('You · ');
          const item=node('p');
          item.append(node('b',mine?translateUI('call.me'):'Tormie'),document.createTextNode(line.slice(mine?6:9)));
          body.append(item);
        }
      }else{
        body.innerHTML=inlineTurns && message.role==='assistant' && !message.note_edit_proposal && !research
          ? chatReplyMarkdown(textOf(message),trustedSources)
          : markdown(writtenText,{preserveLineBreaks:message.role!=='assistant',sources:trustedSources});
      }
      row.append(byline);if(message.reply_to?.quote)row.append(node('blockquote',message.reply_to.quote));
      if(message.role==='assistant' && !message.evidence_withheld)appendCommentary(row,run);
      if(!userVoice||writtenText.trim())row.append(body);
      renderVoiceReplies(row,message);
      if(message.role==='assistant'&&!message.evidence_withheld){
        const cardFields=['contact_cards','collection_cards','memory_cards','place_cards','reminder_cards'];
        if(cardFields.some(field=>Array.isArray(message[field]))){
          const owner=copy(bound),token=epoch,messageID=message.id;
          mountChatCards(row,retained,message,cardFields,{
            request:(path,options)=>call(path,options,owner,token),
            openSource:(source,anchor)=>{
              if(!current(owner,token))return;
              Promise.resolve(onOriginal({...copy(source),identity:copy(owner)},anchor))
                .catch(error=>{if(current(owner,token))announce(error.message,true);});
            },
            patch:(field,next)=>{
              const target=messages.find(item=>item.id===messageID);
              if(target?.[field])target[field]=target[field].map(item=>item.id===next.id?next:item);
            },
            reminders,drafts
          });
        }
      }
      if(message.answer_view){
        const owner=copy(bound),token=epoch;
        const answered=message.role==='assistant'&&messageIndex<lastUserIndex;
        const viewKey=JSON.stringify([message.answer_view,message.citation_sources||message.sources||[]]);
        const existing=retained?.row.querySelector(':scope > .answer-view');
        let panel=existing?.dataset.viewKey===viewKey&&existing.dataset.answered===String(answered)?existing:null;
        if(!panel){
          panel=renderAnswerView(message,{
            lang:interfaceLang,translate:translateUI,
            answered,
            onSource:(source,anchor)=>{
              if(current(owner,token))Promise.resolve(onOriginal({...copy(source),identity:copy(owner)},anchor))
                .catch(error=>{if(current(owner,token))announce(error.message,true);});
            },
            onDraft:target?.researchHistory?undefined:text=>{
              if(!current(owner,token)||!opened||sending||ui.input.disabled)return;
              ui.input.value+=(ui.input.value?'\n':'')+text;
              ui.input.dispatchEvent(new Event('input',{bubbles:true}));
              ui.input.focus();
            },
            onOption:target?.researchHistory||research?undefined:text=>replyWithOption(text)
          });
          if(panel){panel.dataset.viewKey=viewKey;panel.dataset.answered=String(answered);}
        }
        if(panel)row.append(panel);
      }
      const action=message.transcript_action;
      if(action && capability('transcript_chat') && action.record_id===(target?.anchor||target?.cardContext)?.record_id){
        const view=node('section',undefined,'transcript-review');
        row.append(view);
        if(action.status==='review'){
          const owner=bound,token=epoch;
          queueMicrotask(()=>{
            const live=()=>current(owner,token)&&ui.list.contains(view);
            if(live())reviewTranscript({view,action,current:live,request:call,onRecord:onTranscriptRecord,
              refresh:()=>loadMessages(null,{quiet:true}),reveal:()=>{if(live()&&message.id===messages.at(-1)?.id&&!cursor)view.scrollIntoView({block:'nearest'});}});
          });
        }else{
          view.setAttribute('role','status');
          view.textContent=action.status==='checking'?translateUI('chat.checkingEdits'):translateUI('chat.transcribingRecording');
        }
      }
      if(message.role==='assistant'&&Array.isArray(message.schedule_cards)){
        const owner=copy(bound),token=epoch,messageID=message.id;
        mountChatCards(row,retained,message,['schedule_cards'],{
          request:(path,options)=>call(path,options,owner,token),
          openTasks:onAgentSpace?detail=>{void runAction(()=>onAgentSpace(detail))();}:undefined,
          patch:(field,next)=>{
            const target=messages.find(item=>item.id===messageID);
            if(target?.[field])target[field]=target[field].map(item=>item.id===next.id?next:item);
          }
        });
      }
      if(onOpenSpace&&message.role==='assistant'&&Array.isArray(message.spaces)){
        if(!retained&&run?.status==='complete'&&replyInk.has(run.id))onSpacesChanged?.();
        retained?.row.querySelectorAll('.chat-space-art').forEach(el=>spaceObserver?.unobserve(el));
        for(const space of message.spaces)if(UUID.test(space.id))row.append(spaceCard(message,space));
      }
      const links=[...body.querySelectorAll('a.card-citation')].map(link=>citationFromHref(link.getAttribute('href'),trustedSources));
      const sources=replySources(message,run,links);
      const cited=reflection?sources.filter(ref=>ref!==reflection):sources;
      renderMatchedImages(row,message,cited);
      renderSources(row,message.role==='user'?cited.filter(source=>!isVoiceAttachment(source)):cited);
      renderSources(row,message.memory_sources,true);
      if(message.role==='assistant')appendActivity(row,run);
      const coverage=message.analysis_coverage;
      if(Number.isSafeInteger(coverage?.inspected_records) && Number.isSafeInteger(coverage?.matched_records)){
        const label=Number.isSafeInteger(coverage.missing_text)
          ? translateUI('chat.scanCoverage',{inspected:coverage.inspected_records,matched:coverage.matched_records})+
            (coverage.missing_text?' · '+translateUI('chat.scanMissing',{missing:coverage.missing_text}):'')
          : coverage.excerpted
          ? `Reviewed ${coverage.inspected_records} of ${coverage.matched_records} matching notes. Included passages from ${coverage.supplied_records} notes.`
          : `Analyzed ${coverage.inspected_records} of ${coverage.matched_records} matching notes`;
        row.append(node('small',label,'conversation-analysis-coverage'));
      }
      retained?.row.querySelectorAll('.nr-card').forEach(el=>editObserver?.unobserve(el));
      if(noteEditView && message.note_edit_proposal===true && capability('note_edit_proposals')===true)
        mountEdit(message,body);
      // A completed page can overtake its poll. Only transition a live run
      // already seen here, never historic replies, reactions or page restores.
      if(message.role==='assistant' && !retained && run?.status==='complete' && replyInk.has(run.id)){
        if(!cursor && !target?.researchHistory && message.status!=='failed')revealReply(body,replyInk.get(run.id),true);
        replyInk.delete(run.id);
      }
      if(message.status==='failed')row.append(node('p',translateUI('chat.replyNotFinished'),'inline-error'));
      const reactions=node('div',undefined,'conversation-reactions');
      for(const reaction of message.reactions||[]){
        const label=translateUI(reaction.actor==='user'?'chat.youReaction':'chat.tormieReaction',{emoji:reaction.emoji});
        const badge=node('span',chatPage?reaction.emoji:label);
        if(chatPage){badge.setAttribute('role','img');badge.setAttribute('aria-label',label);badge.title=label;}
        reactions.append(badge);
      }
      row.append(reactions);
      const actions=node('div',undefined,'conversation-message-actions');
      const palette=node('div',undefined,'conversation-reaction-palette');palette.hidden=true;palette.setAttribute('aria-label',translateUI('chat.chooseReaction'));
      const menuButton=(label,symbol,action)=>{
        const control=button('',action,'conversation-message-action');
        control.innerHTML=icon(symbol,16);control.append(label);return control;
      };
      const perform=action=>runAction(()=>{closeMenu();return action();});
      if(onInspect&&message.role==='assistant')actions.append(menuButton(translateUI('chat.readResult'),'book',perform(()=>onInspect(message))));
      if(!research&&!target?.researchHistory)actions.append(
        menuButton(translateUI('chat.reply'),'reply',perform(async()=>{
          if(!current()||sending)return;
          const fresh=messages.find(item=>item.id===message.id);
          const quote=replyExcerpt(textOf(fresh)||translateUI('chat.attachedOriginal'));
          if(!UUID.test(message.id)||!quote)return;
          composer.reply={messageID:message.id,quote,author:authorOf(fresh)};composer.prepared=null;
          await saveDraft();if(current()){renderContexts();ui.input.focus();}
        }))
      );
      actions.append(menuButton(translateUI('chat.copy'),'copy',perform(()=>copyMessages([message]))));
      if(message.role==='assistant' && UUID.test(run?.id)){
        actions.append(diagnosticActions(run.id, undefined, {closeMenu, more}));
      }
      actions.append(menuButton(translateUI('chat.share'),'share',perform(()=>shareMessages([message]))));
      const reactButton=menuButton(translateUI('chat.react'),'smile',()=>{
        if(!current())return;
        palette.hidden=!palette.hidden;
        reactButton.setAttribute('aria-expanded',String(!palette.hidden));
        positionMessageMenu(menu);
      });
      if(capability('message_reactions')!==false){
        reactButton.setAttribute('aria-expanded','false');
        for(const emoji of EMOJI){const pick=button(emoji,perform(()=>react(message.id,emoji)));pick.setAttribute('aria-label',translateUI('chat.reactEmoji',{emoji}));palette.append(pick);}
        palette.append(button(translateUI('chat.removeReaction'),perform(()=>react(message.id,null))));
        actions.append(reactButton,palette);
      }
      const selectLabel=node('label',undefined,'conversation-message-action');
      selectLabel.append(check,document.createTextNode(translateUI('chat.selectMessage')));actions.append(node('hr'),selectLabel);
      more.onclick=event=>{
        event.preventDefault();
        if(menu.open){menu.open=false;return;}
        for(const other of ui.list.querySelectorAll('.conversation-message-menu[open]'))other.open=false;
        palette.hidden=true;reactButton.setAttribute('aria-expanded','false');
        menu.open=true;
        actions.scrollTop=0;
        positionMessageMenu(menu);
      };
      menu.append(actions);
      appendRow(row);messageRows.set(message.id,{signature,row,statusSlot,trigger:replyAnchors.get(message.id)});
    }
    // Leave unchanged rows attached: moving an audio element interrupts playback.
    const desired=new Set(ordered);for(const row of [...ui.list.childNodes])if(!desired.has(row))row.remove();
    let child=ui.list.firstChild;
    for(const row of ordered){if(row===child)child=child.nextSibling;else ui.list.insertBefore(row,child);}
    while(child){const next=child.nextSibling;child.remove();child=next;}
    if (pendingRows.length !== ui.pending.children.length || pendingRows.some((row, index) => ui.pending.children[index] !== row))
      ui.pending.replaceChildren(...pendingRows);
    updateReplyActivity();
    if(toolFocus?.isConnected&&document.activeElement===document.body)toolFocus.focus({preventScroll:true});
    trackNoteCard();
    pruneVoiceReplyPlayers(ui.list, ui.pending);
    restoreViewport(viewport);
    renderSelection();
    updateJumpToLatest();
    citations.reconcile();
  }
  function renderSelection(){ui.selectBar.hidden=!selected.size;ui.selectionCount.textContent=selected.size?translateUI('chat.selectedCount',{count:selected.size}):translateUI('chat.noMessagesSelected');ui.copy.disabled=ui.share.disabled=!selected.size;}
  async function copyMessages(items){
    if(!current())return;
    const value=items.map(message=>authorOf(message)+':\n'+textOf(message)).join('\n\n');
    try { await navigator.clipboard.writeText(value); }
    catch { throw problem('conversation_copy',translateUI('chat.copyFailed')); }
    if(!current())return;
    if(source==='macos')ui.activityAnnouncement.textContent=translateUI('chat.wordsCopied');
    else announce(translateUI('chat.wordsCopied'));
  }
  const selectedMessages=()=>messages.filter(message=>selected.has(message.id));
  function diagnosticActions(runID, toolID, menu) {
    const owner=bound, token=epoch;
    const group=menu ? document.createDocumentFragment() : node('div',undefined,'chat-diagnostic-actions');
    const add=(label,symbol,value,copied)=>{
      const control=button('',runAction(async()=>{
        if(!current(owner,token)||!control.isConnected)return;
        // Re-read the receipt: a poll may have updated a retained row.
        const receipt=citationRuns.get(runID) ?? runs.get(runID);
        if(!receipt || (toolID && !receipt.tool_requests?.some(item=>item.id===toolID)))return;
        menu?.closeMenu();
        const text=value(receipt);
        try { await navigator.clipboard.writeText(text); }
        catch {
          if(current(owner,token))announce(translateUI('chat.diagnosticCopyFailed'),true);
          return;
        }
        if(!current(owner,token))return;
        ui.activityAnnouncement.textContent=translateUI(copied);
        const target=menu?.more || control;
        const check=target.querySelector('svg');
        if(check){
          check.outerHTML=icon('check',menu?15:14);
          const shown=target.querySelector('svg');
          setTimeout(()=>{if(shown?.isConnected)shown.outerHTML=icon(menu?'more':symbol,menu?15:14);},1600);
        }
      }),menu?'conversation-message-action':'quiet-button');
      control.innerHTML=icon(symbol,menu?16:14);
      control.append(translateUI(label));
      group.append(control);
      return control;
    };
    add('chat.copyRequestID','hash',()=>runID,'chat.requestIDCopied');
    if(toolID)add('chat.copyToolID','code',()=>toolID,'chat.toolIDCopied');
    const log=add('chat.copyDiagnosticLog','records',receipt=>chatDiagnosticLog(receipt,toolID),'chat.logCopied');
    log.classList.add('chat-copy-log');
    log.title=translateUI('chat.diagnosticLogHint');
    return group;
  }
  const copySelected=()=>copyMessages(selectedMessages());
  async function shareMessages(items){if(!current())return;if(!sharing.shareMessages)throw problem('conversation_share',translateUI('chat.shareUnavailable'));const only=items.map(message=>Object.fromEntries(['id','role','text','created_at','agent_id','agent_name'].filter(key=>message[key]!==undefined).map(key=>[key,key==='text'?textOf(message):copy(message[key])])));await sharing.shareMessages(only,new Set(only.map(message=>message.id)));}
  const shareSelected=()=>shareMessages(selectedMessages());
  async function react(id,emoji){
    const owner=bound,token=epoch;if(!current(owner,token))return;
    composer.reactionIntents ||= {};
    if(!composer.reactionIntents[id]||composer.reactionIntents[id].emoji!==emoji)composer.reactionIntents[id]={emoji,key:crypto.randomUUID()};
    const intent=copy(composer.reactionIntents[id]);await saveDraft();if(!current(owner,token))return;
    const result=await call('/messages/'+id+'/reaction',{method:'PUT',body:{emoji},idempotencyKey:intent.key},owner,token);
    if(current(owner,token)&&result.message?.id===id){
      invalidateMessageRefresh();
      messages=messages.map(message=>message.id===id&&Number(message.reaction_version||0)<=Number(result.message.reaction_version||0)?result.message:message);
      if(composer.reactionIntents[id]?.key===intent.key)delete composer.reactionIntents[id];await saveDraft();if(current(owner,token))renderMessages();
    }
  }
  function setEmojiOpen(open){
    ui.emoji.hidden=!open;
    ui.emojiToggle.setAttribute('aria-expanded',String(open));
  }
  function insertEmoji(emoji){
    if(!current()||sending||ui.input.readOnly||ui.fields.disabled)return;
    const input=ui.input;
    input.setRangeText(emoji,input.selectionStart,input.selectionEnd,'end');
    composer.text=input.value;
    setEmojiOpen(false);
    edited();
    input.focus();
  }
  function invalidateMessageRefresh() {
    if (foregroundPageSerial !== null) {
      refreshAfterPage = true;
      // Preserve explicit navigation, but never let an older snapshot of
      // this same window roll a new receipt back, even for a single paint.
      if (!foregroundLatest) return;
    }
    requestSerial++;
  }
  // The device clock can be hours off. Use elapsed time since an authenticated
  // page response, keeping the original device timestamp and retry payload intact.
  function pendingOrderTime(){
    if(!inlineTurns || !serverClock)return undefined;
    return new Date(serverClock.time + performance.now() - serverClock.tick).toISOString();
  }
  async function loadMessages(pageCursor = cursor,{quiet=false}={}){
    if(accessLost)return;
    // Finish the user's page read before reconciling replies and local receipts.
    if (quiet && foregroundPageSerial !== null) {
      refreshAfterPage = true;
      return;
    }
    const owner=bound,token=epoch,serial=++requestSerial;loading++;
    if (!quiet) {
      foregroundPageSerial = serial;
      foregroundLatest = !pageCursor && !cursor;
      if(!localChat)announce(translateUI('chat.loadingConversation'));
    }
    let localShown=false;
    try{
      const params=new URLSearchParams({conversation_id:conversationID,limit:'50'});
      if(pageCursor)params.set('cursor',pageCursor);
      const path='/messages?'+params;
      if(readLocalChat&&!quiet&&!pageCursor&&!messages.length&&!mainSnapshot?.latest){
        const cached=await readLocalChat(path,owner).catch(()=>null);
        if(!current(owner,token)||serial!==requestSerial)return;
        if(cached?.conversation_id===conversationID&&Array.isArray(cached.messages)&&cached.messages.length){
          messages=cached.messages;
          restoreCachedRuns(cached.runs);
          localShown=true;
          nextCursor=null;
          renderMessages();
          if(!localChat)announce(translateUI('chat.showingLocalConversation'));
        }
      }
      // Resolve against the exact rows advertised, even if a stream advances
      // while this read is in flight. Never apply a sparse page on its own.
      const priorMessages=messages, priorRuns=[...citationRuns.values()];
      const versions=!pageCursor && hasTimeline() && timelineInventory(priorMessages,priorRuns);
      const page=await call(versions ? path+'&timeline='+versions : path,{},owner,token);
      if(!current(owner,token)||serial!==requestSerial)return;
      let result=resolveTimeline(page,priorMessages,priorRuns,conversationID);
      if(!result && page?.conversation_id===conversationID){
        result=await call(path,{},owner,token);
        if(!current(owner,token)||serial!==requestSerial)return;
      }
      if(!result || result.conversation_id&&result.conversation_id!==conversationID)throw problem('conversation_scope',translateUI('chat.differentConversation'));
      const serverTime=Date.parse(result.server_time);
      if(!result.cached && Number.isFinite(serverTime)){
        const latest=Date.parse(result.messages?.at(-1)?.created_at);
        serverClock={time:Math.max(serverTime,Number.isFinite(latest)?latest:serverTime),tick:performance.now()};
      }
      if(quiet && page.timeline && result.timeline && !failedPage && cursor===pageCursor &&
        nextCursor===(result.next_cursor||null) && result.messages.length===messages.length &&
        result.messages.every((m,i)=>m===messages[i]) && result.runs.length===citationRuns.size &&
        result.runs.every(r=>citationRuns.get(r.id)===r))return true;
      const viewport=captureViewport();
      if (!quiet || failedPage?.cursor === pageCursor) failedPage = null;
      const advertised=new Map(priorRuns.map(run=>[run.id,run]));
      const received=(result.runs||[]).filter(run=>!run.conversation_id||run.conversation_id===conversationID)
        .map(run=>{
          // A list replica can lag behind an acknowledged stop even on a
          // fresh read. Retry gets a distinct run ID, so it remains visible.
          if(stoppedRuns.has(run.id)&&!terminalReply(run))return stoppedRuns.get(run.id);
          const live=citationRuns.get(run.id);
          return live && runTimers.has(run.id) && live!==advertised.get(run.id) && !terminalReply(run) ? live : run;
        });
      for(const run of received)retireRun(run.retry_of);
      const pageRuns=received.filter(run=>run.id&&!supersededRuns.has(run.id));
      // Refreshes replace terminal history, never the local pending pollers.
      if(!result.cached)for(const [id,run] of runs)if(terminalReply(run)&&!runTimers.has(id))runs.delete(id);
      tools?.replace(pageRuns);
      citationRuns.clear();
      for(const run of pageRuns)citationRuns.set(run.id,run);
      const wasTranscribing=messages.some(m=>m.transcript_action && m.role==='user');
      messages=(result.messages||[]).slice(-50);
      const anchor=target?.anchor||target?.cardContext;
      if(anchor && !result.cached && (wasTranscribing || target.transcriptionRequested) &&
          !messages.some(m=>m.transcript_action && m.role==='user')){
        target.transcriptionRequested=false;
        void call('/records/'+encodeURIComponent(anchor.record_id)+'/transcription',{},owner,token)
          .then(({record})=>{if(current(owner,token)&&record?.id===anchor.record_id)onTranscriptRecord(record);})
          .catch(()=>{}); // Normal Notes sync also delivers the saved version.
      }
      cursor=pageCursor;
      nextCursor=result.next_cursor||null;
      renderMessages(viewport);
      if(!quiet)announce('');
      for(const run of pageRuns){
        if(!run.id || supersededRuns.has(run.id))continue;
        if(!['complete','failed','cancelled'].includes(run.status))watchRun(run);
        else {
          retryPolls.delete(run.id);
          if(!runTimers.has(run.id)) {
            if(run.status==='complete')runs.delete(run.id);
            else if(run.kind==='conversation')runs.set(run.id,run);
          }
        }
      }
      renderPartials();
      return true;
    } catch (error) {
      if (!current(owner,token) || serial!==requestSerial) return;
      if(localChat && [401,403,404,410].includes(error.status)){
        loseAccess();
        return;
      }
      if(localChat && localShown && (!error.status || error.status>=500 || [408,429].includes(error.status)))return true;
      if (!quiet) {
        if(localShown&&error.status&&error.status<500&&!([408,429].includes(error.status))){
          messages=[];renderMessages();localShown=false;
        }
        failedPage = { cursor: pageCursor, message: localShown ? translateUI('chat.refreshLocalFailed') : translateUI('chat.conversationLoadFailed') + (error.message ? ' ' + error.message : '') };
        renderPageControls();
        if(localShown)return true;
      }
    } finally {
      if (current(owner,token)) {
        loading = Math.max(0,loading-1);
        if (!loading && status === translateUI('chat.loadingConversation')) announce('');
        const empty = ui.list.querySelector('.conversation-empty');
        if (!loading && (empty || (localChat && !messages.length))) renderMessages();
        if (foregroundPageSerial === serial) {
          foregroundPageSerial = null;
          if (refreshAfterPage) {
            refreshAfterPage = false;
            void loadMessages(cursor, { quiet: true });
          }
        }
      }
    }
  }
  function pendingSignature(item){
    const media=(item.media||[]).map(original=>[original.id,original.filename,original.mime,original.duration??null,
      original.transcriptionRequested===true,original.transcriptionFailed===true,original.transcriptionSkipped===true,
      original.transcript?.text??null,original.blob instanceof Blob?original.blob.size:null]);
    const state=['sending','queued'].includes(item.status)?'active':item.status;
    return JSON.stringify([state,item.error?.code??null,item.error?.message??null,item.blockedByEarlier===true,
      item.retryCount||0,checkingDeliveryID===item.id,capability('privacy_consent')===true,queuedWords(item),media,needsSavedDeliveryRecovery(item)]);
  }
  function renderDelivery(items){
    const outstanding = new Set(items.map(item => item.id));
    if (stagedMessage) outstanding.add(stagedMessage.item.id);
    for (const id of confirmedDeliveryIDs) if (!outstanding.has(id)) confirmedDeliveryIDs.delete(id);
    const blocked=new Set();
    const previous=new Map(pendingDelivery.map(entry=>[entry.item.id,entry]));
    if(stagedMessage && !previous.has(stagedMessage.item.id))previous.set(stagedMessage.item.id,stagedMessage);
    const liveURLs=new Set(), next=[];
    for(const raw of items){
      if(raw.kind!=='message' || !visibleItem(raw))continue;
      let item=raw;
      const id=item.body.conversation_id;
      if(id && blocked.has(id) && item.status==='queued')item={...item,blockedByEarlier:true};
      if(id && item.status==='failed' && item.error?.code!=='ai_consent_required' &&
          (item.manualRetry || item.error?.permanent))blocked.add(id);
      // Polling keeps the same message row mounted so an audio player does not restart.
      const signature=pendingSignature(item), prior=previous.get(raw.id);
      if(prior && prior.signature===signature && prior.row?.isConnected){
        for(const url of prior.urls||[])liveURLs.add(url);
        next.push({...prior,item,blockedByEarlier:item.blockedByEarlier});
        continue;
      }
      const rowURLs=new Set();
      const row=pendingMessage(item,rowURLs);
      for(const url of rowURLs)liveURLs.add(url);
      let entry={item,row,urls:rowURLs,signature};
      if(chatPage && !target?.researchHistory && item.status==='failed' && !needsSavedDeliveryRecovery(item)){
        const permission=row.querySelector('.conversation-ai-permission');
        const reason=row.querySelector('.conversation-delivery-status .inline-error');
        const uncertain=item.error?.code==='message_delivery_unconfirmed';
        if(permission || reason || uncertain){
          const notice=node('article',undefined,'message assistant partial-reply');
          notice.setAttribute('role','status');
          if(permission){
            permission.classList.add('message-body');
            notice.append(permission);
          }else{
            const text=uncertain ? translateUI('chat.deliveryUnconfirmed') : reason.textContent;
            notice.append(node('div',text,'message-body'));
            reason?.remove();
          }
          entry={...entry,notice};
        }
      }
      next.push(entry);
    }
    pendingDelivery=next;
    for(const url of deliveryURLs)if(!liveURLs.has(url))URL.revokeObjectURL(url);
    deliveryURLs.clear();for(const url of liveURLs)deliveryURLs.add(url);
    if(stagedMessage && (pendingDelivery.some(({item,row})=>item.id===stagedMessage.item.id&&row===stagedMessage.row) ||
        pendingDelivery.some(({item})=>item.id===stagedMessage.item.id) || messages.some(message=>message.id===stagedMessage.item.id))){
      const kept=pendingDelivery.some(({item,row})=>item.id===stagedMessage.item.id&&row===stagedMessage.row);
      if(!kept)for(const url of stagedMessage.urls||[])URL.revokeObjectURL(url);
      stagedMessage=null;
    }
    renderMessages();
  }
  function sendFailure(item) {
    const status=node('div',undefined,'chat-send-failure');
    status.setAttribute('role','status');
    const retry=button(translateUI('chat.confirmRetryLabel'),runAction(async()=>{
      await delivery.retry(item.id);await delivery.flushMessages(item.id);
    }),'chat-send-retry');
    const alert=node('span','!','chat-send-alert');
    alert.setAttribute('aria-hidden','true');
    retry.prepend(alert);
    retry.setAttribute('aria-label',translateUI('chat.retryDelivery'));
    retry.title=item.error.message;
    const options=node('details');
    const more=node('summary',undefined,'chat-send-more');
    more.innerHTML=icon('more',15);more.setAttribute('aria-label',translateUI('chat.deliveryOptions'));
    options.append(more,button(translateUI('chat.stopRetrying'),runAction(()=>delivery.withdraw(item.id))),
      button(translateUI('chat.copyRetained'),runAction(()=>copyMessages([{role:'user',text:queuedWords(item)}]))));
    status.append(retry,options);
    return status;
  }
  function pendingMessage(item, rowURLs = deliveryURLs) {
    const row=node('article',undefined,'message user conversation-pending');
    if(chatPage)row.dataset.pendingMessageId=item.id;
    const savedRecovery = needsSavedDeliveryRecovery(item);
    row.toggleAttribute('data-saved-delivery-recovery', savedRecovery);
    const originals=Array.isArray(item.media)?item.media:[];
    const audioOriginals=originals.filter(original=>original.blob instanceof Blob && /^audio\//i.test(original.mime||original.blob.type||''));
    if (!savedRecovery) {
      const words=(queuedWords(item)||'').trim();
      const spoken=audioOriginals.map(original=>original.transcript?.derived===true&&typeof original.transcript.text==='string'?original.transcript.text.trim():'').filter(Boolean).join('\n\n');
      const hasAudio=audioOriginals.length>0;
      if(hasAudio){
        row.classList.add('has-voice');
        if(!words)row.classList.add('voice-only');
      }
      if(words || !hasAudio){
        const body=node('div',undefined,'message-body');
        body.innerHTML=markdown(words||translateUI('chat.originalAttachment'), {preserveLineBreaks:true});
        row.append(body);
      }
      if(hasAudio){
        const owner=bound,token=epoch;
        const replies=node('div',undefined,'chat-voice-replies');
        for(const original of audioOriginals){
          const player=createVoiceReplyPlayer({variant:'message',
            reply:{asset_id:original.id,duration_seconds:original.duration},
            isCurrent:()=>current(owner,token),
            loadAudio:()=>URL.createObjectURL(original.blob),
          });
          if(player)replies.append(player.element);
        }
        if(replies.childElementCount){
          row.append(replies);
          if(spoken)row.append(node('div',spoken,'chat-voice-transcript'));
        }
      }
      for(const original of originals){
        if(original.blob instanceof Blob)row.append(originalDownload(original.blob,original.filename,translateUI('chat.downloadFile',{name:original.filename}),rowURLs));
      }
    }
    if(target?.researchHistory){
      row.append(node('small',translateUI('chat.retainedOnDevice')),
        button(translateUI('chat.copyRetained'),runAction(()=>copyMessages([{role:'user',text:queuedWords(item)}]))));
      return row;
    }
    if (checkingDeliveryID === item.id && item.status === 'failed' && item.error?.code!=='message_delivery_unconfirmed') {
      row.setAttribute('aria-busy', 'true');
      row.append(node('small', translateUI('chat.checkingDelivery')));
      return row;
    }
    const failed=item.status==='failed',withdrawn=item.status==='withdrawn';
    if(!failed && !withdrawn){
      row.setAttribute('aria-busy','true');
      const waitingTranscript=audioOriginals.some(original=>original.transcriptionRequested===true&&!original.transcriptionFailed&&!original.transcriptionSkipped&&!(original.transcript?.text||'').trim());
      const label = item.blockedByEarlier ? translateUI('chat.resolveEarlier')
        : localChat ? '' : navigator.onLine === false ? translateUI('chat.waitingConnection')
        : waitingTranscript ? translateUI('chat.voiceTranscribing')
        : item.status === 'queued' && item.retryCount ? translateUI('chat.waitingRetry') : '';
      if(label)row.append(node('small', label, chatPage ? 'chat-send-status' : undefined));
      return row;
    }
    if(!savedRecovery && chatPage && item.error?.code==='message_delivery_unconfirmed'){
      row.classList.add('chat-send-failed');
      row.append(sendFailure(item));
      return row;
    }
    const retry = runAction(async()=>{
      if(item.body.card_context&&ownsItem(item)&&needsDiscussionReceipt()){pendingNewDiscussion=item.id;updateSendAvailability();}
      await delivery.retry(item.id);await delivery.flushMessages(item.id);
    });
    const keep = runAction(()=>{dismissPermission();return delivery.withdraw(item.id);});
    const copyText = runAction(()=>copyMessages([{role:'user',text:queuedWords(item)}]));
    if((source==='macos'||capability('privacy_consent')===true) && !savedRecovery && item.error?.code==='ai_consent_required'){
      const details=node('details',undefined,'conversation-ai-permission');
      const device=translateUI(source==='macos'?'chat.thisMac':'chat.thisDevice');
      const label=withdrawn?translateUI('chat.keptOnNotSent',{device}):translateUI('chat.aiPermissionRequired');
      details.append(node('summary',label));
      const inline=capability('privacy_consent')===true;
      if(!inline)details.append(node('p',translateUI('chat.aiConsentHint')));
      if(item.body.writing_draft || (target?.readWritingDraft && writingDraftLabels.some(label=>item.body.text.includes(label)))){
        details.append(node('p',translateUI('chat.retryIncludesExcerpt')));
      }
      const actions=node('div');
      const requestRetry=runAction(async()=>{
        if(await askPermission(retry,{retry:true,messageOnly:!!item.restrictedMessage,writing:!!item.body.writing_draft}))await retry();
      });
      actions.append(button(translateUI(inline?'chat.reviewRetry':'chat.retry'),inline?requestRetry:retry));
      if(failed)actions.append(button(translateUI('chat.keepOnDevice',{device}),keep));
      actions.append(button(translateUI('chat.copyMessage'),copyText));
      details.append(actions);
      row.append(details);
      return row;
    }
    const status=node('div',undefined,'conversation-delivery-status');
    status.setAttribute('role','status');
    const summary = savedRecovery ? translateUI('chat.messageSavedFinish')
      : withdrawn ? translateUI('chat.retainedStopped') : translateUI('chat.accountDeliveryNotFinished');
    status.append(node('strong',summary));
    if(failed && item.error && !savedRecovery)status.append(node('p',item.error.message,'inline-error'));
    row.append(status);
    if(onReviewContext && ['card_context_changed','card_version_choice_required','context_revision_conflict','space_version_conflict'].includes(item.error?.code))row.append(button(translateUI(item.error.code==='space_version_conflict'?'chat.reviewUpdatedSettings':'chat.reviewChangedContext'),runAction(()=>onReviewContext(item))));
    if(onReviewNoteTarget && item.error?.code==='note_edit_target_changed')row.append(button(translateUI('chat.reviewUpdatedNote'),runAction(()=>onReviewNoteTarget(item))));
    else row.append(button(translateUI(withdrawn?'chat.resumeUnchangedDelivery':item.error?.permanent?'chat.retryUnchangedDelivery':'chat.retryDelivery'),retry));
    if(failed)row.append(button(translateUI('chat.stopRetrying'),keep));
    row.append(button(translateUI('chat.copyRetained'),copyText));
    return row;
  }
  function restoreCachedRuns(rows){
    if(!Array.isArray(rows))return;
    citationRuns.clear();
    for(const run of rows){
      if(!run||typeof run.id!=='string'||run.conversation_id!==conversationID)continue;
      if(!['complete','failed','cancelled'].includes(run.status))continue;
      citationRuns.set(run.id,run);
    }
    if(tools)tools.replace([...citationRuns.values()]);
  }
  function bindTools(){
    tools?.dispose();
    const owner=bound,token=epoch,conversation=conversationID;
    const valid=()=>current(owner,token)&&conversationID===conversation;
    tools=createChatTools({root:ui.tools,translate:(key,args)=>translateUI(key,args),isCurrent:valid,diagnosticActions,compactNoteReads:Boolean(contextBar),inlineActivity,readOnly:target?.researchHistory===true,
      request:async(path,options)=>{const result=await call(path,options,owner,token);if(result.run?.conversation_id&&result.run.conversation_id!==conversation)throw problem('conversation_scope',translateUI('chat.toolDecisionOtherConversation'));return result;},
      getRetainedNote:(run,item)=>composer.toolDecisions?.[run.id+':'+item.id+':true']?.noteText,
      getRetainedScope:(run,item)=>composer.toolDecisions?.[run.id+':'+item.id+':true']?.permission,
      getDecisionKey:async(run,item,approved,confirmation,permission)=>{
        if(!valid())throw problem('conversation_identity',translateUI('chat.toolDecisionReopen'));
        const id=run.id+':'+item.id,argumentsBytes=new TextEncoder().encode(JSON.stringify({connection_id:item.connection_id,service:item.service,tool:item.tool,arguments:item.arguments,...(permission?{permission}:{}),...(confirmation?{confirmation}:{})}));
        const argumentsKey=[...new Uint8Array(await crypto.subtle.digest('SHA-256',argumentsBytes))].map(value=>value.toString(16).padStart(2,'0')).join('');
        if(!valid())throw problem('conversation_identity',translateUI('chat.toolDecisionPreparing'));
        composer.toolDecisions ||= {};const intentID=id+':'+approved,prior=composer.toolDecisions[intentID],legacy=composer.toolDecisions[id],opposite=composer.toolDecisions[id+':'+!approved];
        if(approved&&[prior,legacy,opposite].some(value=>value&&value.argumentsKey!==argumentsKey))throw problem('tool_arguments_changed',translateUI('chat.toolDecisionArgsChanged'));
        composer.toolDecisions[intentID] ||= legacy?.approved===approved?legacy:{key:crypto.randomUUID(),approved,argumentsKey,...(approved?{permission:permission||'once'}:{}),...(confirmation?{noteText:confirmation.text}:{})};const key=composer.toolDecisions[intentID].key;
        await saveDraft();if(!valid())throw problem('conversation_identity',translateUI('chat.toolDecisionNotRetained'));return key;
      },
      onRetryUncertain:run=>runAction(async()=>{
        if(!valid())return;
        if(hasDraftWords(composer)){ui.input?.focus();throw new Error(translateUI('chat.retryToolDraftKept'));}
        const prompt=messages.find(message=>message.role==='user'&&message.id===run.trigger_message_id);
        const text=prompt?textOf(prompt).trim():'';
        if(!text)return;
        composer.text=text;ui.input.value=text;resizeInput();updateSendAvailability();await saveDraft();
        await send(false);
      })(),
      onOriginal:async (source,opener)=>{if(valid())await onOriginal({...source,identity:copy(owner)},opener);},
      onRun:async run=>{
        if(!valid())return;
        citationRuns.set(run.id,run);renderMessages();
        if(['complete','failed','cancelled'].includes(run.status)){
          stopStream(run.id);clearTimeout(runTimers.get(run.id));runTimers.delete(run.id);if(run.status==='complete')runs.delete(run.id);else runs.set(run.id,run);renderPartials();
          composer.pendingRuns=composer.pendingRuns.filter(item=>item.id!==run.id);await saveDraft();if(valid())await loadMessages(cursor,{quiet:true});
        }else watchRun(run);
      }
    });
    if(citationRuns.size){tools.replace([...citationRuns.values()]);renderMessages();}
  }
  const terminalReply=run=>['complete','failed','cancelled'].includes(run.status);
  // A page read can win the race against the last poll. Never announce or
  // offer to stop a run whose final answer is already on the page.
  const visibleConversationRuns=()=>[...runs.values()].filter(run=>{
    if(run.conversation_id && run.conversation_id!==conversationID)return false;
    const saved=citationRuns.get(run.id);
    return saved?.status!=='complete' || !messageRows.has(saved.message_id);
  });
  const currentVisibleReply=(visible=visibleConversationRuns())=>
    visible.find(run=>['running','awaiting_approval'].includes(run.status)) ||
    visible.find(run=>run.status==='waiting_for_agent') ||
    visible.find(run=>!terminalReply(run)&&run.status!=='not_requested');
  const retryConnectionMessage=findRetryConnectionMessage();
  const activeRunActions=new Set(),supersededRuns=new Set(),stoppedRuns=new Map();
  function retireRun(id){
    if(!id)return;
    supersededRuns.add(id);stopStream(id);clearTimeout(runTimers.get(id));runTimers.delete(id);runs.delete(id);
  }
  async function changeRun(run,action){
    if(target?.researchHistory||!current()||run.conversation_id!==conversationID||activeRunActions.has(run.id))return;
    const owner=bound,token=epoch;
    if(action==='retry'&&status===retryConnectionMessage)announce('');
    activeRunActions.add(run.id);renderPartials();
    try{
      const {run:next}=await call('/runs/'+run.id+'/'+action,{method:'POST',body:{}},owner,token);
      if(!current(owner,token))return;
      if(next?.conversation_id!==conversationID || (action==='retry'?next.retry_of!==run.id:next.id!==run.id))
        throw problem('conversation_scope',translateUI('chat.replyActionUnconfirmed'));
      invalidateMessageRefresh();
      if(action==='retry'){
        retireRun(run.id);
        renderMessages();
      }
      else {stopStream(run.id);clearTimeout(runTimers.get(run.id));runTimers.delete(run.id);runs.delete(run.id);}
      composer.pendingRuns=composer.pendingRuns.filter(item=>item.id!==run.id);
      if(action==='cancel'&&next.status==='cancelled')stoppedRuns.set(next.id,next);
      if(terminalReply(next))rememberRunUpdate(next);
      if(next.status==='complete')await loadMessages(cursor,{quiet:true});
      else if(terminalReply(next))runs.set(next.id,next);
      else {
        composer.pendingRuns.push({id:next.id,conversationID});
        watchRun(next);
      }
      await saveDraft();
      return next;
    }finally{activeRunActions.delete(run.id);if(current(owner,token))renderPartials();}
  }
  function questionForm(run){
    const batch=run.question;
    if(questionForms.has(batch.id))return questionForms.get(batch.id);
    const owner=bound,token=epoch;
    const panel=node('div',undefined,'dsh-questions');
    panel.append(node('small',translateUI('chat.clarificationOnly')));
    const fields=batch.questions.map((question,index)=>{
      const field=node('fieldset');
      field.append(node('legend',question.question));
      const choices=question.options.map(option=>{
        const label=node('label'),choice=node('input');
        choice.type=question.multiple?'checkbox':'radio';
        choice.name=batch.id+'-'+index;
        choice.value=option;
        label.append(choice,node('span',option));
        field.append(label);
        return choice;
      });
      const custom=node('input');
      custom.type='text';
      custom.maxLength=2000;
      custom.placeholder=translateUI(choices.length?'chat.otherAnswer':'chat.yourAnswer');
      custom.setAttribute('aria-label',question.question);
      if(!question.multiple){
        custom.oninput=()=>{if(custom.value.trim())for(const choice of choices)choice.checked=false;};
        for(const choice of choices)choice.onchange=()=>{custom.value='';};
      }
      field.append(custom);
      panel.append(field);
      return ()=>{
        const typed=custom.value.trim();
        const selected=choices.filter(choice=>choice.checked).map(choice=>choice.value);
        return {id:question.id,selected,...(typed?{custom:typed}:{})};
      };
    });
    const feedback=node('small');
    feedback.setAttribute('role','status');
    async function submit(skip){
      if(!current(owner,token)||send.disabled)return;
      const answers=fields.map(read=>read());
      if(!skip && answers.some(answer=>!answer.custom&&!answer.selected.length)){
        feedback.textContent=translateUI('chat.answerEach');
        return;
      }
      send.disabled=skipButton.disabled=true;
      try{
        await call('/runs/'+run.id+'/answer',{method:'POST',body:{id:batch.id,...(skip?{skip:true}:{answers})}},owner,token);
        panel.hidden=true;
      }catch(error){
        if(!current(owner,token))return;
        feedback.textContent=error.status===409?translateUI('chat.questionClosed'):translateUI('chat.couldNotSend');
        send.disabled=skipButton.disabled=false;
      }
    }
    const send=button(translateUI('chat.answer'),()=>submit(false)),skipButton=button(translateUI('chat.skip'),()=>submit(true));
    panel.append(send,skipButton,feedback);
    questionForms.set(batch.id,panel);
    return panel;
  }
  function updateContextUsage(){
    const el=ui.contextUsage;
    if(!el)return;
    let last;
    for(const run of [...citationRuns.values(),...runs.values()]){
      if(run.kind!=='conversation'||(run.agent_id||'tormie')!==agentID||
        (run.conversation_id&&run.conversation_id!==conversationID))continue;
      if(!last||(run.updated_at||'')>=(last.updated_at||''))last=run;
    }
    const status=!cursor&&contextStatus(last,translateUI);
    el.hidden=!status;
    if(!status||el.dataset.agent!==agentID)el.open=false;
    el.dataset.agent=agentID;
    el.firstElementChild.textContent=status?.label||'';
    el.lastElementChild.textContent=status?.detail||'';
  }
  function renderPartials(){
    updateContextUsage();
    const active=document.activeElement;
    const focusedControl=root.contains(active)&&active.closest('[data-run-id]')?active:null;
    const focusedRun=focusedControl?.closest('[data-run-id]')?.dataset.runId;
    const focusedAction=focusedControl?.dataset.runAction;
    let nextFocus,announcement;
    const viewport=captureViewport();
    const expanded=new Map([...root.querySelectorAll('[data-run-id]')].map(row=>[
      row.dataset.runId, [...row.querySelectorAll('details[open]')].map(detail=>detail.className)
    ]));
    updateReplyAvailability();ui.partials.replaceChildren();
    // Keep identical streaming rows mounted. A page refresh and a run
    // receipt can otherwise detach the same text twice during one frame.
    const stale=new Map();
    if(inlineTurns)for(const row of ui.list.querySelectorAll('.chat-turn-status > .partial-reply'))stale.set(row.dataset.runId,row);
    const visibleRuns=visibleConversationRuns();
    for(const id of replyInk.keys())if(!visibleRuns.some(run=>run.id===id))replyInk.delete(id);
    for(const id of questionForms.keys())if(!visibleRuns.some(run=>run.question?.id===id))questionForms.delete(id);
    const currentReply=currentVisibleReply(visibleRuns);
    for(const run of visibleRuns){
      if (continuousChat() && !terminalReply(run) && run!==currentReply && !run.question &&
          !(inlineTurns && run.trigger_message_id && messageRows.has(run.trigger_message_id))) continue;
      const slot=inlineTurns&&messageRows.get(run.trigger_message_id)?.statusSlot;
      if(inlineTurns && !slot && terminalReply(run))continue;
      const streaming=inlineTurns && !cursor && !target?.researchHistory && !run.question && !run.progressPaused &&
        (run.status==='running' || run.status==='pending' || run.status==='waiting_for_agent');
      const signature=streaming && slot && run.partial_text && JSON.stringify([run,run===currentReply]);
      const prior=stale.get(run.id);
      if(signature && prior?.parentNode===slot && replyInk.get(run.id)?.signature===signature){
        stale.delete(run.id);
        continue;
      }
      const row=node('article',undefined,'message assistant partial-reply');row.dataset.runId=run.id;
      row.dataset.replyState=run.status;
      const retrying=activeRunActions.has(run.id)&&terminalReply(run);
      const failure=replyFailure(run);
      const label={failed:failure,awaiting_approval:translateUI('chat.waitingToolApproval'),waiting_for_agent:translateUI('chat.awaitingAgent'),cancelled:translateUI('chat.replyCancelledShort'),pending:translateUI('chat.queuedShort')}[run.status]||replyPhase(run);
      const status=retrying?translateUI('chat.retryingReply'):run.progressPaused?run.progressError||translateUI('chat.replyUpdatesPaused'):label;
      const separateStatus=run===currentReply&&!cursor&&!target?.researchHistory&&!run.progressPaused&&run.status!=='awaiting_approval';
      if(!separateStatus&&slot&&(!terminalReply(run)||runTimers.has(run.id))&&announcedRunStatuses.get(run.id)!==status){announcedRunStatuses.set(run.id,status);announcement=authorOf({...run,role:'assistant'})+'. '+status;}
      row.setAttribute('aria-label',translateUI('chat.replyFrom',{name:authorOf({...run,role:'assistant'})}));
      const visibleReview=run.status==='awaiting_approval'&&run.tool_requests?.some(item=>['pending','awaiting_approval'].includes(item.status));
      if(!separateStatus&&!visibleReview){
        if((run.status==='failed'||run.progressPaused)&&!retrying){
          if(run.error?.code==='provider_timeout' && run.can_retry && !run.partial_text && inlineTurns){
            const details=node('details',undefined,'chat-timeout');
            const summary=node('summary',translateUI(run.goal?'chat.goalTimedOut':'chat.replyTimedOut'));
            summary.insertAdjacentHTML('afterbegin',icon('clock',14));
            summary.insertAdjacentHTML('beforeend',icon('right',12));
            details.append(summary,node('div',status,'chat-timeout-detail'));
            row.append(details);
          }else{
            const notice=node('div',status,'message-body chat-interruption');
            notice.insertAdjacentHTML('afterbegin',icon('warning',15));
            row.append(notice);
          }
        }
        else row.append(node('small',status));
      }
      appendCommentary(row,run);
      const fragment=run.partial_text||'';
      const body=node('div',undefined,'message-body');
      const words=streaming?pendingCitationText(fragment):fragment;
      const sources=sourcesFor(null,run);
      body.innerHTML=inlineTurns && !research ? chatReplyMarkdown(words,sources) : markdown(words,{sources});
      if(streaming){
        const ink=revealReply(body,replyInk.get(run.id));
        ink.signature=signature;
        replyInk.set(run.id,ink);
        if(run.partial_text && run.status==='running' && run===currentReply)body.classList.add('reply-writing');
      }else replyInk.delete(run.id);
      if(run.partial_text){
        if(run.status==='failed'||run.metrics?.retry_at)row.append(node('small',translateUI('chat.unfinishedReply')));
        row.append(body);
      }
      renderSources(row,run.memory_sources,true);
      if(!separateStatus && !target?.researchHistory && capability('conversation_run_retry')===true && terminalReply(run)&&run.can_retry){
        const action='retry';
        const control=button(translateUI('chat.retryReply'),runAction(async()=>{
          const owner=bound,token=epoch;
          try{await changeRun(run,action);}
          catch(error){
            if(!current(owner,token))return;
            if(error.status===0){
              announce(retryConnectionMessage,true);
              return;
            }
            throw error;
          }
        }));
        control.dataset.runAction=action;
        control.insertAdjacentHTML('afterbegin',icon('refresh',14));
        if(retrying)control.setAttribute('aria-disabled','true');
        else control.disabled=activeRunActions.has(run.id);
        const timeout=row.querySelector('.chat-timeout');
        if(timeout){
          const actions=node('div',undefined,'chat-timeout-actions');
          actions.append(timeout,control);
          row.prepend(actions);
        }else row.append(control);
        if(focusedRun===run.id && focusedAction===action)nextFocus=control;
      }
      if(run.status==='failed' && !retrying && UUID.test(run.id))row.append(diagnosticActions(run.id));
      appendActivity(row,run);
      if(run.todos?.length && run.status==='running'){
        const plan=node('details',undefined,'dsh-plan');
        const done=run.todos.filter(todo=>todo.status==='completed').length;
        plan.append(node('summary',tx('conv.planProgress',{done,total:run.todos.length})));
        for(const todo of run.todos)plan.append(node('div',({completed:'✓ ',in_progress:'◉ ',pending:'○ '})[todo.status]+todo.content));
        row.append(plan);
      }
      for(const detail of row.querySelectorAll('details')){
        if(expanded.get(run.id)?.includes(detail.className))detail.open=true;
      }
      if(run.question && run.status==='running')row.append(questionForm(run));
      if(row.childElementCount){
        if(slot && ui.replyActivity.parentNode===slot)slot.insertBefore(row,ui.replyActivity);
        else (slot||ui.partials).append(row);
      }
    }
    for(const row of stale.values())row.remove();
    for(const id of announcedRunStatuses.keys())if(!runs.has(id))announcedRunStatuses.delete(id);
    if(announcement && ui.runAnnouncement)ui.runAnnouncement.replaceChildren(node('span',announcement));
    updateReplyActivity();
    restoreViewport(viewport);
    updateJumpToLatest();
    nextFocus?.focus({preventScroll:true});citations.reconcile();
  }
  function rememberRunUpdate(run){
    if(stoppedRuns.has(run.id)&&!terminalReply(run))return false;
    const previous=citationRuns.get(run.id);
    if(previous?.status==='complete'&&run.status!=='complete')return false;
    // A send receipt and an older event for the same run can cross in flight.
    if((previous?.steering_revision||0)>(run.steering_revision||0))return false;
    if((run.steering_revision||0)>(previous?.steering_revision||0))replyInk.delete(run.id);
    const viewport=captureViewport();
    const changed=tools?.update(run);citationRuns.set(run.id,run);
    if(changed||run.trigger_message_id!==previous?.trigger_message_id||run.message_id!==previous?.message_id)renderMessages(viewport);
    return true;
  }
  function watchRun(initial){
    if(!initial.id||!current()||supersededRuns.has(initial.id))return;
    // A recovered draft only knows a run ID. Never replace the live tool
    // progress and context metrics with that placeholder on reopen.
    if(initial.status==='pending'&&!initial.kind){
      if(runTimers.has(initial.id))return;
      initial=citationRuns.get(initial.id)??initial;
    }
    retireRun(initial.retry_of);
    if(!rememberRunUpdate(initial))return;
    if(terminalReply(initial)){
      if(initial.status!=='complete')runs.set(initial.id,initial);
      renderPartials();return;
    }
    if(runs.has(initial.id)&&terminalReply(runs.get(initial.id)))return;
    runs.set(initial.id,{...initial,conversation_id:initial.conversation_id||conversationID});renderPartials();if(runTimers.has(initial.id))return;
    const owner=bound,token=epoch,id=initial.id;
    let failures=0;
    const apply=async result=>{
      if(!current(owner,token))return;
      const run=result.run;if(run?.id!==id||(run.conversation_id&&run.conversation_id!==conversationID))throw problem('conversation_scope',translateUI('chat.replyOtherConversation'));
      if(!runTimers.has(id) || (runs.has(id)&&terminalReply(runs.get(id))&&!terminalReply(run)))return;
      const previous=runs.get(id);
      if((previous?.steering_revision||0)>(run.steering_revision||0))return;
      if(previous?.status==='running' && run.status==='running' && !previous.progressPaused &&
        (run.question||run.todos||run.partial_text) && JSON.stringify(previous)===JSON.stringify(run)){
        return;
      }
      if(run.status==='complete' && result.message){
        if(!committedReply(result,id,owner.userId,conversationID))
          throw problem('conversation_scope',translateUI('chat.replyNotVerified'));
        // Commit the bubble, its sources and the pending-to-saved transition
        // in one paint. Neither draft I/O nor a page read gates this receipt.
        invalidateMessageRefresh();
        runTimers.delete(id);
        runs.delete(id);
        composer.pendingRuns=composer.pendingRuns.filter(item=>item.id!==id);
        const viewport=captureViewport();
        citationRuns.set(id,run);
        tools?.update(run);
        if(!cursor || messages.some(m=>m.id===result.message.id))
          messages=mergeMessageReceipt(messages,result.message);
        lastPeerCheck=Date.now();
        renderMessages(viewport);
        renderPartials();
        try{await saveDraft();if(current(owner,token))await finishNoteDraft(owner,token);}
        catch(error){if(current(owner,token))announce(error.message,true);}
        return;
      }
      if(!rememberRunUpdate(run)){return;}
      if(run.status==='complete'){composer.pendingRuns=composer.pendingRuns.filter(item=>item.id!==id);await saveDraft();await finishNoteDraft(owner,token);if(!current(owner,token))return;if(!await loadMessages(cursor,{quiet:true}))throw problem('refresh_pending',translateUI('chat.waitingLatest'));
        if(current(owner,token)){runTimers.delete(id);runs.delete(id);renderPartials();}return;}
      failures=0;
      runs.set(id,run);renderPartials();
      if(['failed','cancelled'].includes(run.status)){runTimers.delete(id);composer.pendingRuns=composer.pendingRuns.filter(item=>item.id!==id);await saveDraft();await finishNoteDraft(owner,token);return;}
    };
    const watching=()=>current(owner,token)&&runTimers.has(id)&&!supersededRuns.has(id);
    const poll=async()=>{
      retryPolls.delete(id);runTimers.set(id,null);if(!current(owner,token)){runTimers.delete(id);return;}
      const sentAt=performance.now();
      try{
        await apply(await call('/runs/'+id+(hasTimeline()?'?receipt=1':''),{},owner,token));
        if(!watching())return;
        const delay=hasTimeline()?Math.max(100,500-(performance.now()-sentAt)):500;
        runTimers.set(id,setTimeout(poll,delay));
      }catch(error){
        if(!current(owner,token)||!runTimers.has(id)||supersededRuns.has(id))return;
        // Retry reads only. Never resubmit a message or replay an approval.
        const stop=error.code==='conversation_scope'||[401,403,404,410].includes(error.status);
        if(stop)runTimers.delete(id);
        else {
          const timer=setTimeout(poll,Math.min(15000,500*2**Math.min(++failures,5)));
          runTimers.set(id,timer);
          retryPolls.set(id,()=>{
            retryPolls.delete(id);
            if(runTimers.get(id)!==timer||!current(owner,token))return;
            clearTimeout(timer);void poll();
          });
        }
        if((stop||failures>=5)&&runs.has(id)){
          const progressError=error.status===401?translateUI('chat.sessionExpiredReply')
            : error.status===403?translateUI('chat.noPermissionReply')
            : stop?translateUI('chat.replyUnavailable')
            : translateUI('chat.replyLoadFailed');
          runs.set(id,{...runs.get(id),progressPaused:true,progressError});
          renderPartials();
        }
      }
    };
    if(!hasTimeline() || capability('chat_run_events')!==true){
      runTimers.set(id,setTimeout(poll,100));
      return;
    }
    // A stream owns this watch until it ends. A lost connection only
    // changes how we read the same run. Never resend the user's message.
    const controller=new AbortController();
    runStreams.set(id,controller);
    runTimers.set(id,null);
    const listen=async()=>{
      let reader,idle,quiet,checking=false;
      // A broken route can keep a socket open after the server has saved
      // the answer. Check once per gap in flowing text, never while waiting
      // for the first word or for approval. Only a terminal read may win.
      const checkReceipt=async()=>{
        if(!watching()||controller.signal.aborted||checking)return;
        checking=true;
        try{
          const receipt=await call('/runs/'+id+'?receipt=1',{signal:controller.signal},owner,token);
          if(watching()&&!controller.signal.aborted&&receipt?.run&&terminalReply(receipt.run)){
            await apply(receipt);
            if(!watching())controller.abort();
          }
        }catch(error){
          if([401,403,404,410].includes(error.status))controller.abort();
        }finally{checking=false;}
      };
      const reset=()=>{
        clearTimeout(idle);
        idle=setTimeout(()=>controller.abort(),24000);
      };
      try{
        reset();
        const response=await call('/runs/'+id+'/events',{responseType:'events',
          headers:{Accept:'text/event-stream'},signal:controller.signal},owner,token);
        if(!response?.headers?.get('content-type')?.startsWith('text/event-stream'))return;
        reader=response.body.getReader();
        const decode=runEventDecoder(id);
        while(watching()&&!controller.signal.aborted){
          const {done,value}=await reader.read();
          if(done)return;
          reset();
          for(const {result} of decode(value)){
            if(!watching()||controller.signal.aborted)return;
            if(result){
              clearTimeout(quiet);
              await apply(result);
              if(watching()&&result.run.status==='running'&&result.run.partial_text&&!result.run.question)
                quiet=setTimeout(checkReceipt,2200);
            }
          }
        }
      }catch{ /* The authenticated receipt read also classifies permission loss. */ }
      finally{
        clearTimeout(idle);clearTimeout(quiet);
        controller.abort();
        void reader?.cancel().catch(()=>{});
        if(runStreams.get(id)===controller){
          runStreams.delete(id);
          // WebKit also ends a stream as the document unloads. Schedule the
          // fallback like a non-streaming watch so teardown can cancel it.
          if(watching())runTimers.set(id,setTimeout(poll,100));
        }
      }
    };
    void listen();
  }
  function dismissPermission(){
    permissionCard?.remove();
    permissionCard=null;
  }
  async function askPermission(resume,{retry=false,messageOnly=false,writing=false}={}){
    const owner=bound,token=epoch,recipient=agentID,draft=composer;
    const read=async()=>validatePrivacy(await call('/privacy',{},owner,token),owner.userId);
    const permission=await read();
    if(!current(owner,token)||draft!==composer||recipient!==agentID)return false;
    previousAI=permission.ai_processing;cardIO?.permission(previousAI);
    if(permission.ai_processing){aiAllowedUntil=Date.now()+60000;return true;}
    aiAllowedUntil=0;
    dismissPermission();
    const card=permissionCard=node('section',undefined,'conversation-consent');
    card.setAttribute('aria-label',translateUI('chat.aiReplies'));
    const disclosure=permission.disclosure;
    const provider=remoteSelected()?translateUI('chat.providerOnMac'):disclosure.ai.provider;
    const title=node('strong',translateUI('chat.enableAiReplies'));
    title.tabIndex=-1;
    const mark=node('span',undefined,'consent-mark');
    mark.innerHTML=icon('shield',17);
    title.prepend(mark);
    const description=translateUI(messageOnly?'chat.onlyThisMessageSent':'chat.aiShareDescription',{provider});
    card.append(title,node('p',description));
    if(writing)card.append(node('p',translateUI(retry?'chat.retryIncludesOriginalExcerpt':'chat.draftExcerptWillGo')));
    const info=node('details');
    info.append(node('summary',translateUI('chat.whatsShared')),node('p',disclosure.ai.description),node('p',disclosure.terms),
      node('p',translateUI('chat.choiceAppliesAccount')));
    const actions=node('div',undefined,'consent-actions');
    const active=()=>permissionCard===card && current(owner,token) && recipient===agentID && draft===composer;
    const cancel=button(translateUI('chat.notNow'),()=>{
      if(!active())return;
      dismissPermission();
      ui.input.focus();
    });
    const accept=button(translateUI(retry?'chat.enableRetry':'chat.enableSend'),runAction(async()=>{
      if(!active()||accept.disabled)return;
      const excerpt=writing&&!retry?target.readWritingDraft():null;
      accept.disabled=cancel.disabled=true;
      try{
        const fresh=await read();
        if(!active())return;
        if(fresh.disclosure.version!==disclosure.version){
          dismissPermission();
          announce(translateUI('chat.aiPermissionsChanged'),true);
          return;
        }
        const saved=fresh.ai_processing?fresh:validatePrivacy(await call('/privacy',{method:'PUT',body:{
          ai_processing:true,ai_only:true,voice_transcription:fresh.voice_transcription,disclosure_version:disclosure.version
        }},owner,token),owner.userId);
        if(!active())return;
        if(!saved.ai_processing||saved.disclosure.version!==disclosure.version||saved.voice_transcription!==fresh.voice_transcription)
          throw problem('privacy_unconfirmed',translateUI('chat.privacyUnconfirmed'));
        previousAI=true;cardIO?.permission(true);aiAllowedUntil=Date.now()+60000;
        dismissPermission();
        if(excerpt!==null && target.readWritingDraft()!==excerpt){
          announce(translateUI('chat.aiRepliesEnabledChanged'));
          return;
        }
        announce('');
        await resume();
      }finally{
        if(active())accept.disabled=cancel.disabled=false;
      }
    }),'consent-accept');
    actions.append(cancel,accept);
    card.append(info,actions);
    ui.form.before(card);
    requestAnimationFrame(()=>{if(active())title.focus({preventScroll:true});});
    return false;
  }
  async function collectReminderCardStates(){
    const cards=[];
    for(const message of [...messages].reverse()){
      if(message.role!=='assistant'||message.evidence_withheld||!Array.isArray(message.reminder_cards))continue;
      for(const card of message.reminder_cards){if(card?.id)cards.push(card);if(cards.length>=8)break;}
      if(cards.length>=8)break;
    }
    if(!cards.length)return [];
    const scheduled=new Map((reminders?.list?.()||[]).map(item=>[item.id,item]));
    const states=[];
    for(const card of cards){
      const item=scheduled.get(card.id);
      if(item){states.push({card_id:card.id,state:'saved',...(item.at?{at:new Date(item.at).toISOString()}:{})});continue;}
      let dismissed=false;
      if(drafts?.read){try{const stored=await drafts.read('reminder-card-dismissed:'+card.id);dismissed=stored?.dismissed===true;}catch{}}
      states.push({card_id:card.id,state:dismissed?'dismissed':'pending'});
    }
    return states;
  }
  function send(withoutNotes = false) {
    if (sending || permissionCard?.querySelector('.consent-accept:disabled')) return;
    if(!research&&agentID==='tormie'&&!remoteSelected()&&ui.input?.value.trim()==='/mcp'&&capability('connection_management')){
      ui.input.value='';composer.text='';edited();reviewMcp();return Promise.resolve();
    }
    const handoff = stageSend(withoutNotes === true || composer.prepared?.messageOnly === true);
    localHandoff = handoff;
    return handoff.finally(()=>{if(localHandoff===handoff)localHandoff=null;});
  }
  function deliverMessage(queued, retainedComposer, nextComposer, owner, token, permission) {
    const task=(async()=>{
      await delivery.flushMessages(queued.id,permission);
      if (!current(owner,token)) return;
      const rejected=(await delivery.list()).find(item=>item.id===queued.id&&item.error?.confirmed_non_admission===true);
      const canRestore=()=>current(owner,token)&&!rejected?.restrictedMessage&&rejected?.body.agent_id===agentID&&!sending&&composer===nextComposer&&!hasDraftWords(composer)&&!composer.noteEditTarget&&!captureBusy&&!capture.attachments().length;
      if (!rejected) {if(!sending && composer===nextComposer)await finishNoteDraft(owner,token);return;}
      if (!canRestore()) return;
      await delivery.withdraw(rejected.id);
      if (!canRestore()) return;
      // Preserve a new draft and reuse any originals the service already saved.
      composer={...retainedComposer,prepared:null,responder:composer.responder,pendingRuns:composer.pendingRuns,
        reactionIntents:composer.reactionIntents,toolDecisions:composer.toolDecisions,
        references:copy(rejected.deliveryBody?.sources||retainedComposer.references)};
      ui.input.value=composer.text;resizeInput();renderContexts();
      await saveDraft();
      if (current(owner,token)) announce(tx('conv.messageBackInComposer'));
    })().catch(error=>{if(current(owner,token)&&!hasDraftWords(composer))announce(error.message,true);});
    messageFlights.add(task);
    void task.finally(()=>messageFlights.delete(task));
  }
  async function stageSend(messageOnly){
    if(!current()){resetForIdentity();return;}
    if(target?.researchHistory||sending||chatKeyboard.composing||ui.input.disabled||ui.fields.disabled||target?.sourceUnavailable)return;
    const stop=!messageOnly && !captureBusy && canSend() && requestedStop();
    if(stop){
      const draft=composer, submitted=draft.text, owner=bound, token=epoch;
      const result=await changeRun(stop,'cancel');
      if(!result || !current(owner,token) || draft!==composer || draft.text!==submitted)return;
      if(!terminalReply(result))throw problem('cancel_unconfirmed',translateUI('chat.confirmStop'));
      composer.text=ui.input.value='';
      resizeInput();updateSendAvailability();
      await saveDraft();
      if(current(owner,token))announce(result.status==='cancelled'?translateUI('chat.replyStopped'):translateUI('chat.replyAlreadyEnded'));
      return;
    }
    if(replyBlocksSend())throw problem('conversation_busy',translateUI('chat.waitReplyKept'));if(remoteSelected()&&!replyAvailable())throw problem('agent_unavailable',translateUI('chat.macAgentDraftKept'));if(captureBusy)throw problem('conversation_recording',translateUI('chat.waitAttachment'));if(!canSend())throw problem('conversation_loading',translateUI('chat.waitLoadThenSend'));
    const owner=bound,token=epoch,recipient=agentID;const attachments=copy(capture.attachments());
    if(!hasContent(attachments))return;
    if(remoteSelected()&&attachments.length)
      throw problem('remote_text_only',translateUI('chat.remoteTextOnly'));
    if(messageOnly && (!canSendWithoutNotes(attachments) || composer.prepared && !composer.prepared.messageOnly))
      throw problem('message_only_unavailable',translateUI('chat.messageOnlyUnavailable'));
    const ask=replyAvailable() && composer.saveOnlyFor!==recipient, acceptsFollowUp=continuousChat();
    const notesResponder=recipient==='tormie'||remoteNotesSelected();
    if(research){
      if(recipient!=='tormie'||!ask||messageOnly||composer.noteEditTarget||capability('scoped_note_research_sessions')!==true)
        throw problem('note_research_session_unavailable',translateUI('chat.useTormieResearch'));
      composer.noteResearch=true;
      composer.noteResearchScope=copy(research);
    }
    if(composer.noteResearchScope){
      if(capability('note_research_scope')!==true){
        announce(translateUI('chat.updateForResearch'),true);return;
      }
      if(!ask||!notesResponder){
        announce(translateUI('chat.chooseOnlineResponder'),true);return;
      }
      if(composer.references.length||composer.reply||attachments.length||ui.vision?.checked||ui.cardTextLayers?.checked){
        announce(translateUI('chat.removeExtraSources'),true);return;
      }
    }
    if (composer.noteEditTarget && (!composer.text.trim() || recipient !== 'tormie' || !ask || capability('note_edit_proposals') !== true)) {
      announce(translateUI('chat.requestReplyWithUpdate'), true); return;
    }
    if(composer.reply && capability('typed_replies')!==true){
      announce(translateUI('chat.cannotSaveReply'),true);return;
    }
    sending=true;ui.fields.disabled=true;ui.send.disabled=true;ui.input.disabled=true;
    let queued, retainedComposer, nextComposer, permission;
    try{
      dismissPermission();
      const voiceAttachments=attachments.filter(item=>/^audio\//i.test(item.mime||item.blob?.type||'')&&(item.transcriptionRequested===true||(item.transcript?.derived===true&&typeof item.transcript.text==='string'&&item.transcript.text.trim())));
      const requestsAI=messageOnly || (ask && (composer.text.trim() || composer.references.some(ref=>ref.purpose!=='attachment') || voiceAttachments.length>0));
      // Snapshot only at Send. Never turn unsaved writing into chat history on older services.
      const writingDraft=composer.prepared ? composer.prepared.writingDraft :
        ask && !messageOnly && composer.text.trim() && !composer.noteResearchScope && !composer.noteEditTarget &&
        target?.readWritingDraft && capability('main_writing_draft') && capability('writing_draft_context')
          ? writingExcerpt(target.readWritingDraft()) : '';
      // The last permission is a staging hint only. Recheck the live owner
      // and consent in the outbox before any queued words leave this Mac.
      const backgroundText = localChat && (!!prepareContext || (!!cardIO && !!conversationID)) && !target?.activateSettings && recipient==='tormie' && !attachments.length &&
        !composer.references.length && !composer.reply && !composer.noteEditTarget && !composer.noteResearch &&
        !writingDraft && !messageOnly && Number.isSafeInteger(target?.revision);
      const checkPrivacy = requestsAI && capability('privacy_consent')===true;
      const verifyBeforeDelivery = !!(checkPrivacy && backgroundText);
      if(checkPrivacy && Date.now()>=aiAllowedUntil && !(verifyBeforeDelivery && previousAI)){
        if(!await askPermission(()=>send(messageOnly),{messageOnly,writing:!!writingDraft}))return;
        if(!current(owner,token))return;
      }
      composer.prepared ||= {id:crypto.randomUUID(),key:crypto.randomUUID(),...(messageOnly?{messageOnly:true}:{}),
        ...(writingDraft?{writingDraft}:{})};
      composer.prepared.mediaIDs=attachments.map(original => original.id);
      retainedComposer=copy(composer);
      // Freeze the entire send intent before storage yields. Choosing the next
      // responder may change live form controls while this draft is committing.
      const hasText=!!retainedComposer.text.trim(),key=retainedComposer.prepared.key;
      const frozen={conversationID,revision:target?.revision,cardContext:copy(target?.cardContext),activateSettings:target?.activateSettings,
        contextTimezone:capability('calendar_note_search')===true?Intl.DateTimeFormat().resolvedOptions().timeZone:undefined,
        vision:!!ui.vision?.checked,imageTools:capability('image_tools')===true&&!remoteSelected()&&!composer.noteEditTarget&&!composer.noteResearchScope&&
          !!(target?.anchorImageCount||attachments.some(item=>item.mime?.startsWith('image/'))||composer.references.some(source=>source.purpose==='attachment')),
        cardTextLayers:!remoteSelected()&&!!ui.cardTextLayers?.checked};
      const provisional={id:retainedComposer.prepared.id,orderAt:pendingOrderTime(),createdAt:new Date().toISOString(),status:'sending',body:{text:retainedComposer.text},media:attachments};
      // Only the send gesture returns to the latest page. A later receipt must
      // respect any navigation that happened while the request was in flight.
      if(chatPage && cursor && foregroundPageSerial===null)void loadMessages(null);
      if(verifyBeforeDelivery)permission=delivery.checkMessagePermission(provisional.id,key);
      const stagedURLs=new Set();
      stagedMessage={item:provisional,row:pendingMessage(provisional,stagedURLs),urls:stagedURLs,signature:pendingSignature(provisional)};
      if(macComposer)stagedMessage.row.classList.add('conversation-entering');
      ui.input.value='';resizeInput();announce('');renderMessages();ui.scroller.scrollTop=ui.scroller.scrollHeight;
      await saveDraft();if(!current(owner,token))return;
      if(!frozen.conversationID && focused() && frozen.cardContext && target?.draftAgentID!==recipient){
        const {record_id,version,coordinate}=frozen.cardContext;
        const lookup=await call('/conversations/card-context?'+new URLSearchParams({record_id,version,coordinate,agent_id:recipient}),{},owner,token);
        if(!current(owner,token))return;
        frozen.cardContext.space_version=lookup.latest_space_version;
      }
      if(!frozen.conversationID && target?.prepareTopic){frozen.conversationID=await target.prepareTopic(retainedComposer.text);if(!current(owner,token))return;conversationID=frozen.conversationID;updateAgentIdentity();frozen.revision=target.revision;bindTools();}
      const message={id:retainedComposer.prepared.id,text:retainedComposer.text};
      const body=messageOnly ? {...message,conversation_id:frozen.conversationID}
        : {...message,...(retainedComposer.reply?{reply_to_message_id:retainedComposer.reply.messageID}:{}),...(retainedComposer.reply?.spaceID?{reply_space_id:retainedComposer.reply.spaceID}:{}),...(retainedComposer.reply?.cardHandoff?{card_handoff:true}:{}),sources:copy(retainedComposer.references),...(frozen.conversationID&&!frozen.activateSettings?{conversation_id:frozen.conversationID,...(frozen.revision?{context_revision:frozen.revision}:{})}:{card_context:frozen.cardContext,...(frozen.revision?{context_revision:frozen.revision}:{})}),agent_id:recipient,request_ai:ask&&(hasText||retainedComposer.references.some(source=>source.purpose!=='attachment')||voiceAttachments.length>0),allow_reaction:ask&&(hasText||voiceAttachments.length>0),analyze_images:frozen.vision&&hasText,...(frozen.imageTools&&ask&&hasText?{image_tools:true}:{}),...(frozen.cardTextLayers&&ask&&hasText?{include_card_text_layers:true}:{}),...((retainedComposer.noteResearch===true||retainedComposer.noteEditTarget)&&notesResponder&&ask&&hasText?{note_research:true}:{}),...(retainedComposer.noteEditTarget?{note_edit_target:retainedComposer.noteEditTarget}:{})};
      if(body.request_ai&&retainedComposer.prepared.writingDraft?.trim()){
        if(retainedComposer.prepared.writingDraftInMessage)body.text=outgoingQuestion(retainedComposer,presentation(getIdentity()).lang);
        else body.writing_draft=retainedComposer.prepared.writingDraft;
      }
      if(body.note_research&&retainedComposer.noteResearchScope&&!retainedComposer.noteEditTarget)
        body.note_research_scope=copy(retainedComposer.noteResearchScope);
      if(research){
        body.note_research_session=true;
        body.allow_reaction=false;
      }
      if(body.request_ai&&hasText&&recipient==='tormie'&&frozen.contextTimezone&&!body.note_research_scope)
        body.context_timezone=frozen.contextTimezone;
      if(body.request_ai&&recipient==='tormie'&&!body.note_research_scope&&!body.writing_draft&&capability('dsh_interactions')===true)
        body.dsh_interactive=true;
      if(body.request_ai && hasText && !messageOnly && !body.note_research && recipient==='tormie' && target?.kind==='card' &&
          capability('note_edit_review')===true && capability('note_edit_proposals')===true && noteEditView)
        body.note_edit_review=true;
      if(body.request_ai&&hasText&&!body.note_research&&capability('note_create_review')===true)body.note_create_review=true;
      if ((messageOnly || body.request_ai) && acceptsFollowUp) body.accept_while_replying = true;
      if(body.accept_while_replying && !messageOnly && recipient==='tormie' && capability('chat_steering')===true &&
          !attachments.length && !body.sources.length && !body.reply_to_message_id && !body.card_context &&
          !body.note_research && !body.writing_draft && !retainedComposer.prepared.writingDraft){
        body.chat_sequence=chatSequence??=crypto.randomUUID();
      }
      if(body.request_ai&&!messageOnly&&recipient==='tormie'){
        const reminderStates=await collectReminderCardStates();
        if(reminderStates.length)body.reminder_card_states=reminderStates;
      }
      queued=await delivery.enqueueMessage({body,orderAt:provisional.orderAt,draftScope:target?.draftScope,media:attachments,key,automaticRetry:chatPage||backgroundText,messageOnly,backgroundText,verifyBeforeDelivery});if(!current(owner,token))return;
      if (body.card_context && needsDiscussionReceipt()) pendingNewDiscussion=queued.id;
      nextComposer=composer={...emptyComposer(),responder:composer.responder,pendingRuns:composer.pendingRuns,reactionIntents:composer.reactionIntents,toolDecisions:composer.toolDecisions};
      if(ui.vision)ui.vision.checked=false;if(ui.cardTextLayers)ui.cardTextLayers.checked=false;
      renderContexts();
      capture.dismissSelectionError?.();
      const originalIDs=attachments.map(original=>original.id);
      const removeOriginals=async()=>{
        if(!originalIDs.length)return;
        if(capture.removeMany)await capture.removeMany(originalIDs);
        else for(const id of originalIDs){await capture.remove?.(id);if(!current(owner,token))return;}
      };
      const retiringDraft=Promise.all([saveDraft(),removeOriginals()]);
      if(originalIDs.length && !capture.removeMany)await retiringDraft;
      else void retiringDraft.catch(error=>{
        if(current(owner,token)&&composer===nextComposer&&!hasDraftWords(composer))announce(error.message,true);
      });
    }finally{
      if(!queued || !current(owner,token))delivery.releaseMessagePermission(permission);
      if(current(owner,token)){
        if(!queued){stagedMessage=null;ui.input.value=composer.text;resizeInput();renderMessages();}
        else if(stagedMessage){void refreshDelivery();}
        sending=false;ui.fields.disabled=false;ui.input.disabled=false;updateSendAvailability();ui.input.focus();
        if(queued)deliverMessage(queued,retainedComposer,nextComposer,owner,token,permission);
      }
    }
  }
  function openAgentSettings(){
    return onAgentSpace({agentID});
  }
  function updateAgentIdentity(){
    if(ui.call)ui.call.hidden=!canCall()||captureBusy;
    updateContextUsage();
    const defaultTitle=translateUI('chat.withAgent',{name:agentName});
    const neutral=shared()||!target?.title||['daily','primary'].includes(target?.kind)||target?.title==='With '+agentName;
    const title=neutral?defaultTitle:target.title;
    ui.title.textContent=source==='macos'&&(ui.responderPicker||chatPage)&&shared()?translateUI('nav.conversation'):title;
    if(target?.writing&&ui.discussionLabel)ui.discussionLabel.textContent=translateUI(target.writingID?'writing.draft':'notes.main');
    ui.avatar.removeAttribute('data-draft-start');
    ui.avatar.innerHTML=agentPortrait(selectedContact()||{id:agentID,name:agentName});
    ui.avatar.setAttribute('aria-label',translateUI('chat.openAgentSpaceNamed',{name:agentName}));
    if(macChat){
      const mark=node('span',undefined,'discussion-agent-mark');
      mark.append(...ui.avatar.childNodes);
      ui.avatar.append(mark,node('span',agentName,'discussion-agent-name'));
      ui.avatar.title=translateUI('chat.agentSettings');
      ui.avatar.setAttribute('aria-label',agentName+' · '+ui.avatar.title);
    }
    if(ui.responderPicker){
      const selected={id:agentID,name:agentName,location:composer.responder?.location};
      const configured=contacts.some(contact=>contact.id===agentID)?contacts:[selected,...contacts];
      ui.switcher?.update(configured,agentID,capability('ai')!==false,continuousChat());
      const options=configured.map(contact=>{
        const harness={pi:'Pi',codex:'Codex',claude:'Claude Code'}[contact.kind];
        const name=harness&&harness!==contact.name?contact.name+' · '+harness:contact.name;
        const unavailable=contact.location==='mac' && !['online','busy'].includes(contact.status);
        return [contact.id,unavailable?name+' · '+translateUI(contact.status==='paused'?'chat.responderPaused':'chat.responderUnavailable'):name];
      });
      const signature=JSON.stringify(options);
      if(ui.responderPicker.dataset.options!==signature){
        ui.responderPicker.replaceChildren(...options.map(([id,label])=>new Option(label,id)));
        ui.responderPicker.dataset.options=signature;
      }
      ui.responderPicker.value=agentID;
      ui.responderMark.innerHTML=agentPortrait(selectedContact()||selected);
    }
    if(ui.cardOptions)ui.cardOptions.hidden=remoteSelected();
    updateReplyAvailability();
  }
  async function selectAgent(agent){
    if(!current()||research)return;
    dismissPermission();
    if(!canChooseResponder()){await open({agentID:agent.id,agentName:agent.name});return;}
    const retainedLocation=composer.responder?.id===agent.id?composer.responder.location:null;
    agentID=agent.id;
    const contact=selectedContact();
    agentName=contact?.name||agent.name||(agentID==='tormie'?'Tormie':'Agent');
    const location=contact?.location||agent.location||retainedLocation;
    composer.responder={id:agentID,name:agentName,...(location?{location}:{})};
    if(!sending)composer.prepared=null;
    updateAgentIdentity();
    await saveDraft();
  }
  function loseAccess(){
    clearNotePreview();
    cardIO?.clear();
    accessLost=true;initialChatReady=false;retryLocalContext=false;
    mainSnapshot=null;previousAI=false;requestSerial++;
    clearWork();messages=[];selected.clear();cursor=nextCursor=null;
    renderMessages();updateSendAvailability();
    announce(translateUI('chat.conversationUnavailable'),true);
  }
  function contextFailure(error) {
    if(accessLost)return;
    retryLocalContext=!!prepareContext&&(!error.status||error.status>=500||[408,429].includes(error.status));
    if(retryLocalContext){
      lastPeerCheck=Date.now();
      if(initialChatReady)return;
    }else if(localChat){
      initialChatReady=false;
      if([401,403,404,410].includes(error.status))return loseAccess();
      updateSendAvailability();
    }
    announce(error.message||translateUI('chat.reopenChatCheck'),true);
  }
  async function open({agentID:nextAgent,agentName:nextAgentName,agentLocation:nextAgentLocation,onDraftReady}={}){
    const requestedAgent=nextAgent;nextAgent ||= agentID;
    if(disposed)return;resetForIdentity();
    if(shared() && conversationID && agentID!==nextAgent){await selectAgent({id:nextAgent,name:nextAgentName,location:nextAgentLocation});return;}
    if(agentID!==nextAgent && !shared()){
      epoch++;clearWork();agentID=nextAgent;agentName=nextAgentName||(nextAgent==='tormie'?'Tormie':'Agent');conversationID=null;messages=[];selected.clear();composer=emptyComposer();noteDraftKey=retainedNoteDraft=null;restoration=null;sending=false;chatKeyboard.reset();captureBusy=false;loading=0;cursor=nextCursor=null;
      ui.input.value='';ui.input.disabled=false;ui.fields.disabled=false;ui.send.disabled=true;setEmojiOpen(false);ui.attachments.open=false;resizeInput();if(ui.vision)ui.vision.checked=false;if(ui.cardTextLayers)ui.cardTextLayers.checked=false;
      if(!suppliedMedia){capture.dispose();capture=makeCapture();mountCapture();}
      renderMessages();renderContexts();announce(translateUI('chat.openingAgentConversation'));
    }
    if(!bound){announce(translateUI('chat.signInOpenConversation'));return;}
    // Agent discovery can yield before the owner-bound draft is restored.
    // Keep provisional empty fields read-only until that restoration settles.
    if(!restoration){ui.fields.disabled=true;ui.input.disabled=true;ui.send.disabled=true;}
    opened=true;updateAgentIdentity();
    const owner=bound,token=epoch;
    if(cardIO?.snapshot && !conversationID){
      conversationID=target.conversationID;
      mainSnapshot=cardIO.snapshot;
      previousAI=mainSnapshot.previousAI===true;
    }
    if(shared()&&!conversationID){
      try{
        const cached=!target?.conversationID?await readLocalChat?.('/conversation',owner).catch(()=>null):null;
        if(!current(owner,token))return;
        const id=target?.conversationID||(cached||await call('/conversation')).conversation?.id;
        if(!current(owner,token))return;
        if(!UUID.test(id||''))throw problem('conversation_missing',translateUI('chat.sharedConversationUnavailable'));
        conversationID=id;
        if(prepareContext){
          target.conversationID=id;
          if(cached){
            mainSnapshot=cached;
            previousAI=cached.previousAI===true;
            if(Number.isSafeInteger(cached.revision) && cached.revision>0)target.revision=cached.revision;
          }
        }
        if(!suppliedMedia){capture.dispose();capture=makeCapture();mountCapture();}
      }catch(error){if(current(owner,token))announce(error.message,true);return;}
    }
    // Read the saved position concurrently with the draft. Main's latest
    // messages arrived in the same local request as its identity.
    const localPosition = mainSnapshot?.latest && !messages.length
      ? pinnedDrafts(owner).read('conversation-reading:'+conversationID).then(position=>{
          if(!current(owner,token) || position?.cursor || messages.length) return position;
          const latest=mainSnapshot.latest;
          if(latest.conversation_id!==conversationID || !Array.isArray(latest.messages))return position;
          messages=latest.messages.slice(-50);
          restoreCachedRuns(latest.runs);
          readingRestored=true;
          renderMessages();
          if(position && !position.atEnd)ui.scroller.scrollTop=position.scrollTop;
          return position;
        }).catch(()=>null) : null;
    // Research is pinned to Tormie and has no responder switcher.
    const contactsReady=deepSearch?Promise.resolve():refreshContacts(owner,token).catch(()=>{
      if(current(owner,token)){contacts=[];updateReplyAvailability();}
    });
    // Attach the rejection handler now, before local draft and history reads.
    const contextReady=prepareContext?.().then(()=>({}),error=>({error}));
    // Upgrade an existing Mac cache without making the first keystroke
    // depend on an account round trip. A hint can never authorize a send.
    if(localChat && (prepareContext||cardIO) && mainSnapshot?.previousAI===undefined &&
        capability('privacy_consent')===true && capability('ai')!==false){
      void call('/privacy',{},owner,token).then(value=>{
        if(current(owner,token) && !accessLost && !aiAllowedUntil)
          {
            previousAI=validatePrivacy(value,owner.userId).ai_processing;
            cardIO?.permission(previousAI);
          }
      }).catch(()=>{});
    }
    if(!restoreBeforeHistory)await contactsReady;
    if(!current(owner,token))return;
    if (!restoration) {
      ui.fields.disabled = true; ui.input.disabled = true;
      restoration = (async () => {
        await (composerWrites.get(JSON.stringify([owner.origin, owner.userId, owner.workspaceKey, draftKey()])) || Promise.resolve()).catch(() => {});
        if (shared()) await recoverPreviousDrafts(owner, token, prepareContext?contactsReady:null);
        const [saved, separate] = await Promise.all([pinnedDrafts(owner).read(draftKey()), readNoteDraft(owner)]);
        if (!current(owner, token)) return;
        if (separate) {
          await capture.restore();
          if (!current(owner, token)) return;
          if (!hasOtherDraftContent(saved, separate.draft.noteEditTarget) && !capture.attachments().length) {
            if (await loadDraftCapture(separate.key, () => current(owner, token))) restoreComposer(separate.draft);
          } else { retainedNoteDraft = separate; restoreComposer(saved || emptyComposer()); }
          return;
        }
        if (saved) restoreComposer(saved);
        await capture.restore();
      })();
    }
    try{
      await restoration;if(!current(owner,token))return;
      const delaySelection=prepareContext&&composer.prepared;
      const requested=requestedAgent&&shared()?{id:requestedAgent,name:nextAgentName,location:nextAgentLocation}:null;
      if(requested&&!delaySelection)await selectAgent(requested);
      if(!current(owner,token))return;
      if((target?.cardContext || target?.prepareTopic) && !target.conversationID){
        updateSend();await refreshDelivery();
        if(current(owner,token))await reconcileAcceptedDraft(owner,token);
        return;
      }
      const result=target?.conversationID?{conversation:{id:target.conversationID}}:shared()?{conversation:{id:conversationID}}:await call('/agents/'+encodeURIComponent(agentID)+'/conversation',{},owner,token);if(!current(owner,token))return;
      if(!UUID.test(result.conversation?.id||''))throw problem('conversation_missing',translateUI('chat.agentConversationUnavailable'));conversationID=result.conversation.id;updateSendAvailability();if(!tools)bindTools();
      const position=target?.transcriptionRequested?null:localPosition?await localPosition:target?await pinnedDrafts(owner).read('conversation-reading:'+conversationID):null;
      if(!current(owner,token))return;
      // Once the owner-bound draft is restored, typing need not wait for
      // network history. Keep Send gated until context and delivery reconcile.
      if(restoreBeforeHistory&&!composer.prepared){
        ui.fields.disabled=false;
        ui.input.disabled=false;
        onDraftReady?.();
        onDraftReady=null;
        updateSendAvailability();
      }
      const warm = !!localPosition && readingRestored && !position?.cursor;
      const localReady = warm && Number.isSafeInteger(target?.revision) && !composer.prepared;
      if(localChat)await refreshDelivery({checkUnconfirmed:warm});
      if(!current(owner,token))return;
      if(warm){
        // A late first page must not win a race with a new local send.
        void loadMessages(null,{quiet:true});
      }else{
        const historyLoaded=await loadMessages(position?.cursor||null);if(!current(owner,token))return;
        if(historyLoaded){
          if(position && !position.atEnd)ui.scroller.scrollTop=position.scrollTop;
          readingRestored=true;
          if(localChat&&!messages.length)renderMessages();
        }
      }
      if(accessLost)return;
      if(localReady){
        initialChatReady=true;
        updateReplyAvailability();
        void contextReady.then(({error})=>{
          if(current(owner,token) && error)contextFailure(error);
        });
      }else if(restoreBeforeHistory){
        const [{error}]=await Promise.all([contextReady||{},contactsReady]);
        if(!current(owner,token))return;
        if(error){
          contextFailure(error);
          return;
        }
      }
      if(!warm)await refreshDelivery({ checkUnconfirmed: true });
      if(!current(owner,token))return;
      if((chatPage||localChat)&&!target?.researchHistory)void delivery.scheduleMessageRetry().catch(()=>{});
      await reconcileAcceptedDraft(owner,token);
      if(!current(owner,token))return;
      if(delaySelection&&requested&&!composer.prepared)await selectAgent(requested);
      if(!current(owner,token))return;
      if(accessLost)return;
      if(!localReady)initialChatReady=true;
      if(prepareContext)lastPeerCheck=Date.now();

      // Reopening inspects only. Existing obligations require explicit retry;
      // restored originals never inherit processing consent.
      for(const pending of composer.pendingRuns||[])if(pending.conversationID===conversationID)watchRun({id:pending.id,conversation_id:conversationID,status:'pending'});
    }catch(error){if(current(owner,token))announce(error.message||translateUI('chat.conversationDidNotLoad'),true);}
    finally{
      if(current(owner,token)){
        ui.fields.disabled=sending;ui.input.disabled=sending;
        if(!sending)onDraftReady?.();
        updateReplyAvailability();
      }
    }
  }
  async function reference(value,{identity:selectionIdentity}={}){
    if(disposed)return;
    if(research)throw problem('research_context',translateUI('chat.openMainToAttach'));
    const selectedOwner=workspaceIdentity(selectionIdentity || value?.identity || value?.owner || bound),token=epoch;
    if(resetForIdentity()||!current(selectedOwner,token))throw problem('conversation_identity',translateUI('chat.accountChangedSource'));
    if(sending)throw problem('conversation_sending',translateUI('chat.waitRetainedThenAttach'));
    if(!opened)await open({agentID});
    if(!current(selectedOwner,token))throw problem('conversation_identity',translateUI('chat.accountChangedSourceShort'));
    const source=normalizedSource(value);
    const existing=messages.find(message=>(message.sources||message.references||[]).some(item=>item.record_id===source.record_id&&item.version===source.version&&(item.coordinate||'original_text')===(source.coordinate||'original_text')));
    if(existing&&capability('focused_card_discussions')!==true){
      const row=messageRows.get(existing.id)?.row;
      if(row){row.scrollIntoView({block:'center'});row.tabIndex=-1;row.focus({preventScroll:true});}
      announce(translateUI('chat.openedExistingRef'));return;
    }
    if(!composer.references.some(item=>item.record_id===source.record_id&&item.version===source.version&&item.quote===source.quote))composer.references.push(source);
    composer.prepared=null;await saveDraft();if(current(selectedOwner,token)){renderContexts();announce(translateUI('chat.referenceAttached'));ui.input.focus();}
  }
  async function quote(message,{cardHandoff=false}={}) {
    if(research)throw problem('research_context',translateUI('chat.openMainToQuote'));
    if(!current()||!conversationID||sending||!UUID.test(message?.id||''))throw problem('conversation_reply',translateUI('chat.openSavedConversation'));
    if(composer.reply && composer.reply.messageID!==message.id)throw problem('conversation_reply',translateUI('chat.removeOtherQuotedReply'));
    composer.reply={messageID:message.id,quote:replyExcerpt(textOf(message)),author:authorOf(message),...(cardHandoff?{cardHandoff:true}:{})};
    composer.prepared=null;
    const owner=bound,token=epoch;await saveDraft();
    if(current(owner,token)){renderContexts();ui.input.focus();}
  }
  async function refresh(){
    if(disposed)return;if(resetForIdentity() && target)return; if(!conversationID || !initialChatReady)return open({agentID});
    await loadMessages(cursor);if(current()){await refreshDelivery({checkUnconfirmed:true});for(const pending of composer.pendingRuns||[])if(pending.conversationID===conversationID)watchRun({id:pending.id,conversation_id:conversationID,status:'pending'});}
  }
  // Older services and interrupted streams retain the single-read fallback.
  const waitingOnReply=()=>[...runs.values()].some(run=>(!run.conversation_id||run.conversation_id===conversationID)&&!['complete','failed','cancelled','not_requested'].includes(run.status));
  const monitor=setInterval(()=>{
    if(disposed)return;
    if(resetForIdentity()){announce(translateUI('chat.accountChangedOpenConversation'));return;}
    if(opened&&pendingNewDiscussion&&!sending&&!document.hidden&&root.isConnected&&Date.now()-lastPeerCheck>=1500){
      lastPeerCheck=Date.now();void refreshDelivery();return;
    }
    if(!initialChatReady||retryLocalContext){
      if(retryLocalContext&&!checkingLocalContext&&current()&&!document.hidden&&Date.now()-lastPeerCheck>=4000){
        const owner=bound,token=epoch;
        checkingLocalContext=true;lastPeerCheck=Date.now();
        void (async()=>{
          try{
            await prepareContext();if(!current(owner,token))return;
            await refreshContacts(owner,token);if(!current(owner,token))return;
            await refreshDelivery({checkUnconfirmed:true});if(!current(owner,token))return;
            await reconcileAcceptedDraft(owner,token);if(!current(owner,token))return;
            if(accessLost)return;
            retryLocalContext=false;initialChatReady=true;updateSend();
            void loadMessages(cursor,{quiet:true});
          }catch(error){
            if(current(owner,token))contextFailure(error);
          }finally{if(current(owner,token))checkingLocalContext=false;}
        })();
      }
      return;
    }
    // An active send or a healthy push already brings its own receipt.
    // Leave peer reconciliation to the idle timeline or explicit refresh.
    if(runStreams.size || messageFlights.size)return;
    const waiting=waitingOnReply();
    const transcribing=messages.some(m=>m.role==='user' && m.transcript_action);
    const peerAge=transcribing ? 800 : hasTimeline() && waiting ? 15000 : conversationPollAge(activityAge(),waiting);
    if(opened&&conversationID&&current()&&!cursor&&!loading&&!sending&&!document.hidden&&root.isConnected&&root.getClientRects().length&&Date.now()-lastPeerCheck>=peerAge){lastPeerCheck=Date.now();void loadMessages(null,{quiet:true});}
  },400);
  function dispose(){if(disposed)return;disposed=true;clearNotePreview();epoch++;window.removeEventListener('online',reconnect);document.removeEventListener('visibilitychange',reconnect);messageMenuEvents.abort();chatKeyboard.reset();clearInterval(monitor);clearWork();ui.switcher?.dispose();citations.dispose();unbindCaptureInput?.();capture.dispose();if(messageFlights.size)void Promise.allSettled(messageFlights).then(()=>delivery.dispose());else delivery.dispose();root.replaceChildren();}
  mount();bound=workspaceIdentity(getIdentity());
  async function recover(item, { noteEditSource, isCurrent = () => true } = {}){
    const owner = bound, token = epoch;
    if(!current(owner,token) || !item?.deliveryBody || item.owner.userId!==owner.userId || item.owner.origin!==owner.origin)throw problem('delivery_owner',translateUI('chat.reopenOriginalAccount'));
    const retained=(await delivery.list()).find(value=>value.id===item.id && value.key===item.key);
    if(!retained || !['failed','withdrawn'].includes(retained.status))throw problem('delivery_active',translateUI('chat.checkOriginalDelivery'));
    if(retained.restrictedMessage)throw problem('message_only_unavailable',translateUI('chat.retryWithoutNotes'));
    const body = retained.deliveryBody;
    const previousTarget = body.note_edit_target;
    const update = noteEditSource && normalizedSource(noteEditSource);
    if (update && (!previousTarget || previousTarget.record_id !== update.record_id || update.coordinate !== 'original_text'))
      throw problem('note_edit_unavailable', translateUI('chat.chooseCurrentWritten'));
    const canRestore = () => {
      if (!current(owner, token) || !isCurrent()) return false;
      if (sending) throw problem('conversation_sending', translateUI('chat.waitRetainedRestore'));
      if (captureBusy || hasOtherDraftContent(composer, previousTarget, { allowEarlierVersion: true }) || capture.attachments().length)
        throw problem('draft_occupied', translateUI('chat.keepFinishDraft'));
      return true;
    };
    if (!canRestore()) return;
    const replyID=retained.deliveryBody.reply_to_message_id;
    let reply = null;
    if(replyID){
      const quoted=messages.find(message=>message.id===replyID) || (await call('/messages/'+replyID+'/inspection',{})).message;
      if (quoted?.id !== replyID) throw problem('conversation_reply',translateUI('chat.reopenOriginalReply'));
      const spaceID=retained.deliveryBody.reply_space_id;
      const space=spaceID&&quoted.spaces?.find(item=>item.id===spaceID&&!item.deleted);
      if(spaceID&&!space)throw problem('conversation_reply',translateUI('chat.reopenSpace'));
      reply={messageID:replyID,...(space?{spaceID}:{}),quote:space?'Space · '+space.title:replyExcerpt(textOf(quoted)),author:authorOf(quoted),...(retained.deliveryBody.card_handoff?{cardHandoff:true}:{})};
    }
    if (!canRestore()) return;
    if (retained.status === 'failed') await delivery.withdraw(item.id);
    if (!canRestore()) return;
    if (previousTarget && !noteDraftKey) switchNoteDraft(noteDraftPrefix(composerScope()) + crypto.randomUUID());
    composer.reply = reply;
    composer.noteEditTarget = update ? { record_id: update.record_id, version: update.version, coordinate: update.coordinate } : copy(previousTarget);
    composer.text=body.text;composer.noteResearch=body.note_research===true;composer.references=copy(body.sources||[]);composer.prepared=null;
    if(body.note_research_scope)composer.noteResearchScope=copy(body.note_research_scope);
    else delete composer.noteResearchScope;
    if (update) {
      composer.references = composer.references.filter(source => source.purpose === 'attachment' || source.record_id !== previousTarget.record_id || source.version !== previousTarget.version);
      composer.references.unshift(update);
    }
    ui.input.value = composer.text; resizeInput(); renderContexts();
    await saveDraft();
    if (current(owner, token)) { ui.input.focus(); announce(translateUI('chat.restoredForReview')); }
  }
  async function prepareClose(){
    const owner=bound,token=epoch;
    if(!current(owner,token))return;
    await previousEditor?.controller.prepareClose();
    await localHandoff?.catch(()=>{});
    await capture.stopRecording?.();await capture.settle?.();await saveQueue;
    if(!current(owner,token))return;
    if(capture.attachments().some(item=>item.durable===false))throw new Error(translateUI('chat.deviceStorageUnconfirmed'));
    if(target && conversationID && readingRestored){
      const {scrollHeight,scrollTop,clientHeight}=ui.scroller;
      await pinnedDrafts(owner).save('conversation-reading:'+conversationID,{cursor,scrollTop,atEnd:scrollHeight-scrollTop-clientHeight<32});
    }
  }
  async function draftNoteEdit(value, { isCurrent = () => true } = {}) {
    const owner = bound, token = epoch;
    const canDraft = () => !research && agentID === 'tormie' && capability('note_edit_proposals') === true;
    if (!current(owner, token) || !opened || sending || ui.input.disabled || !canDraft())
      throw problem('note_edit_unavailable', translateUI('chat.chooseTormieDraftUpdate'));
    const source = normalizedSource(value);
    if (source.coordinate !== 'original_text' || !source.quote.trim()) throw problem('note_edit_unavailable', translateUI('chat.openWrittenNoteDraft'));
    const storage = pinnedDrafts(owner);
    const [draft, hasMedia] = await Promise.all([storage.read(draftKey()), hasDraftMedia(storage, mediaKey())]);
    if (!current(owner, token) || !isCurrent()) return;
    if (!canDraft()) throw problem('note_edit_unavailable', translateUI('chat.chooseTormieDraftUpdate'));
    if (sending || captureBusy || hasOtherDraftContent(composer, source) || hasOtherDraftContent(draft, source)
      || hasMedia || capture.attachments().length)
      throw problem('draft_occupied', translateUI('chat.finishDraftBeforeUpdate'));
    // A sole reference to this original can seed a new update without changing
    // the ordinary draft or taking ownership of another window's edits.
    switchNoteDraft(noteDraftPrefix(composerScope()) + crypto.randomUUID());
    composer.noteEditTarget = { record_id: source.record_id, version: source.version, coordinate: source.coordinate };
    composer.references = [source];
    composer.noteResearch = true;
    delete composer.noteResearchScope;
    composer.prepared = null;
    composer.text = presentation(getIdentity()).t('notes.draftUpdate');
    ui.input.value = composer.text; resizeInput(); renderContexts();
    await saveDraft();
  }
  // A chosen reply is the reader's own message. It stays separate from the
  // typed draft, attachments, references and note-update state.
  async function replyWithOption(text){
    if(typeof text!=='string'||!text.trim()||text.length>240)return false;
    const eligible=()=>current()&&opened&&!research&&!target?.researchHistory&&!sending&&!stagedMessage&&
      !activeReply()&&canSend()&&replyAvailable()&&!captureBusy&&!chatKeyboard.composing&&
      !ui.input.disabled&&!ui.fields?.disabled&&!composer.noteEditTarget&&!!conversationID;
    if(!eligible())return false;
    const owner=bound,token=epoch;
    if(capability('privacy_consent')===true&&Date.now()>=aiAllowedUntil&&!await askPermission(()=>replyWithOption(text)))return false;
    if(!current()||!eligible())return false;
    const key=crypto.randomUUID(),id=crypto.randomUUID(),orderAt=pendingOrderTime();
    const item={id,orderAt,createdAt:new Date().toISOString(),status:'sending',body:{text}};
    let queued=false;
    sending=true;updateSendAvailability();announce('');
    try{
      const body={id,text,agent_id:agentID,conversation_id:conversationID,sources:[],request_ai:true,allow_reaction:true,
        ...(target?.revision?{context_revision:target.revision}:{}),
        ...(agentID==='tormie'&&capability('dsh_interactions')===true?{dsh_interactive:true}:{}),
        ...(agentID==='tormie'?{context_timezone:Intl.DateTimeFormat().resolvedOptions().timeZone}:{})};
      stagedMessage={item,row:pendingMessage(item)};
      renderMessages();ui.scroller.scrollTop=ui.scroller.scrollHeight;
      queued=!!await delivery.enqueueMessage({body,orderAt,draftScope:target?.draftScope,media:[],key,automaticRetry:true});
    }catch(error){
      if(current(owner,token))announce(error.message||'Could not send this reply.',true);
    }finally{
      if(current(owner,token)){
        if(!queued){stagedMessage=null;renderMessages();}
        else void refreshDelivery();
        sending=false;updateSendAvailability();
        if(queued)deliverMessage(queued,null,null,owner,token,undefined);
      }
    }
    return queued;
  }
  // A search click sends a separate immutable intent. Never borrow the
  // follow-up composer, its prepared ID, attachments or any restored draft.
  function submitInquiry(intent){
    const handoff=stageInquiry(intent);
    localHandoff=handoff;
    return handoff.finally(()=>{if(localHandoff===handoff)localHandoff=null;});
  }
  async function stageInquiry({id,key}){
    const owner=bound,token=epoch;
    if(!deepSearch||!current()||!opened||sending||activeReply()||stagedMessage||
        pendingDelivery.some(({item})=>!confirmedDeliveryIDs.has(item.id)))return;
    // If history was unavailable we cannot tell whether this click should
    // resume a running turn. Refresh first instead of creating another run.
    if(failedPage)return;
    if(!canSend()||agentID!=='tormie'||!replyAvailable()||!capability('agent_note_search')){
      if(!replyAvailable())announce(translateUI('notes.agentOff'),true);
      else if(!status)announce(translateUI('notes.unfinished'),true);
      return;
    }
    sending=true;updateSendAvailability();
    let queued,support;
    const retry=()=>current(owner,token)&&submitInquiry({id,key});
    try{
      announce('');
      const item={id,orderAt:pendingOrderTime(),createdAt:new Date().toISOString(),status:'sending',body:{text:research.q}};
      stagedMessage={item,row:pendingMessage(item)};
      renderMessages();ui.scroller.scrollTop=ui.scroller.scrollHeight;
      support=delivery.checkSearchSupport(id,key);
      if(capability('privacy_consent')===true && Date.now()>=aiAllowedUntil && !await askPermission(retry))return;
      if(!current(owner,token)||activeReply())return;
      const opening=!conversationID&&target.researchStart;
      if(!conversationID&&!opening){
        const confirmed=await target.prepareTopic(research.q);
        if(!current(owner,token))return;
        conversationID=confirmed;updateAgentIdentity();bindTools();
      }
      const body={id,text:research.q,agent_id:'tormie',conversation_id:opening?.id||conversationID,
        ...(opening?{start_note_research:true}:target.revision?{context_revision:target.revision}:{}),request_ai:true,sources:[],
        note_research:true,note_research_session:true,note_research_scope:copy(research),allow_reaction:false};
      queued=await delivery.enqueueMessage({body,orderAt:item.orderAt,draftScope:target.draftScope,
        researchKey:opening?.key,media:[],key,automaticRetry:true});
      if(opening&&current(owner,token)&&!conversationID)pendingNewDiscussion=queued.id;
    }catch(error){
      if(current(owner,token)){
        announce(error.message||translateUI('notes.unfinished'),true);
        ui.status.append(' ',button(translateUI('notes.retrySearch'),runAction(retry)));
      }
    }finally{
      if(current(owner,token)){
        if(!queued){stagedMessage=null;renderMessages();}
        else void refreshDelivery();
        sending=false;updateSendAvailability();
        if(queued)deliverMessage(queued,null,null,owner,token,support);
        else delivery.releaseMessagePermission(support);
      }else delivery.releaseMessagePermission(support);
    }
  }
  // An explicit action has its own receipt. Never submit, clear or replace a
  // typed draft, attachments, quoted material or the selected next responder.
  async function reflect({initial=false,attempt}={}) {
    if(!current() || !opened || sending || !capability('card_reflection') || target?.kind!=='card' ||
       target.archived || !canSend() || failedPage || currentVisibleReply() || stagedMessage ||
       (initial && messages.length) || pendingDelivery.some(({item})=>!confirmedDeliveryIDs.has(item.id)))return;
    if(capability('ai')===false || agentID!=='tormie'){
      announce(translateUI('notes.agentOff'),true);
      return;
    }
    const owner=bound,token=epoch;
    const mode=initial || !conversationID?'start':'further';
    const intent=attempt||{key:crypto.randomUUID(),body:{
      id:crypto.randomUUID(),text:translateUI('reflection.'+mode),card_reflection:mode,
      agent_id:'tormie',request_ai:true,sources:[],context_timezone:Intl.DateTimeFormat().resolvedOptions().timeZone,
      dsh_interactive:capability('dsh_interactions')===true,
      ...(target.anchorImageCount && capability('image_tools')?{image_tools:true}:{}),
      ...(mode==='further'?{conversation_id:conversationID,context_revision:target.revision}:{card_context:copy(target.cardContext)})
    }};
    const retry=()=>current(owner,token)&&reflect({initial,attempt:intent});
    sending=true;updateSendAvailability();
    try{
      if(capability('privacy_consent')===true && !await askPermission(retry))return;
      if(!current(owner,token) || currentVisibleReply() || (initial&&messages.length))return;
      announce(translateUI('reflection.starting'));
      const receipt=await call('/messages',{method:'POST',body:intent.body,idempotencyKey:intent.key},owner,token);
      const thread=receipt.conversation;
      if(thread?.kind!=='card'||thread.id!==receipt.message?.conversation_id||thread.id!==receipt.run?.conversation_id||
         (conversationID && conversationID!==thread.id))throw problem('invalid_reflection',translateUI('chat.confirmDiscussion'));
      if(!conversationID)bindDiscussion(thread);
      invalidateMessageRefresh();
      messages=mergeMessageReceipt(messages,receipt.message);
      renderMessages();
      ui.scroller.scrollTop=ui.scroller.scrollHeight;
      announce('');
      watchRun(receipt.run);
      if(receipt.run.status==='complete')await loadMessages(null);
    }catch(error){
      if(!current(owner,token))return;
      if(error.code==='reflection_exists'){
        try{
          if(conversationID){announce('');await loadMessages(null);return;}
          const ref=target.cardContext;
          const query=new URLSearchParams({record_id:ref.record_id,version:ref.version,coordinate:ref.coordinate,agent_id:'tormie',reuse_across_agents:'true'});
          const result=await call('/conversations/card-context?'+query,{},owner,token);
          if(result.conversation){bindDiscussion(result.conversation);announce('');await loadMessages(null);return;}
        }catch(lookupError){
          if(!current(owner,token))return;
          error=lookupError;
        }
      }
      announce(error.message||translateUI('chat.confirmExploration'),true);
      ui.status.append(' ',button(translateUI('auth.retry'),runAction(retry)));
    }finally{
      if(current(owner,token)){sending=false;updateSendAvailability();}
    }
  }
  function offerImportGuide({refs,dates}={}){
    if(!current())return;
    if(agentID!=='tormie'||!opened||sending||chatKeyboard.composing||captureBusy||ui.input.disabled||
       hasDraftWords(composer)||composer.prepared||composer.noteEditTarget||capture.attachments().length){
      announce(translateUI('bring.busy'),true);return;
    }
    if(refs)composer.references=refs.map(normalizedSource);
    ui.input.value=refs?dates.join(' → ')+'\n'+translateUI('bring.prompt'):translateUI('bring.question');
    ui.input.dispatchEvent(new Event('input',{bubbles:true}));
    renderContexts();
    ui.input.focus();
  }
  async function askNotesSearch(search) {
    if(deepSearch && search?.mode==='question'){
      await submitInquiry({id:crypto.randomUUID(),key:crypto.randomUUID()});
      return true;
    }
    if(typeof search==='object'&&!research)return false;
    const owner=bound, token=epoch;
    const canUseComposer=()=>current(owner,token)&&opened&&!ui.input.disabled&&!sending&&!chatKeyboard.composing&&
      !captureBusy&&!hasDraftWords(composer)&&!composer.prepared&&!composer.noteEditTarget&&!capture.attachments().length;
    if(!canUseComposer())return false;
    if(agentID!=='tormie'&&!remoteNotesSelected()){
      if(!shared())return false;
      await selectAgent({id:'tormie',name:'Tormie',location:'cloud'});
      if(!canUseComposer())return false;
    }
    const scope=typeof search==='string'?null:search;
    const query=scope?.q??search;
    const question=/[?？]$/u.test(query)||/^(?:请|帮我|我想|找一下|查找|总结|回顾|what\b|where\b|when\b|how\b|find\b|show\b|please\b)/iu.test(query);
    // Keep a deliberate question intact. A keyword starts a sourced review.
    const {lang}=presentation(getIdentity());
    const language=/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(query)?'ja'
      :lang==='en'&&/\p{Script=Han}/u.test(query)?'zh-Hans':lang;
    const text=question?query:translator(language)('notes.research',{query});
    composer.noteResearch=true;
    if(scope)composer.noteResearchScope=copy(scope);
    else delete composer.noteResearchScope;
    ui.input.value=text;
    ui.input.dispatchEvent(new Event('input',{bubbles:true}));
    renderContexts();
    // Only the search button sends. A plain example from the shortcut guide prepares a draft.
    if(scope&&capability('note_research_scope')===true&&canSend()&&!ui.send.disabled&&replyAvailable()&&composer.saveOnlyFor!==agentID)
      await send();
    return true;
  }
  function updateTaskCard(task){
    if(!current())return;
    for(const message of messages){
      if(!Array.isArray(message.schedule_cards))continue;
      message.schedule_cards=message.schedule_cards.flatMap(card=>{
        if(card.id!==task.id||card.version>task.version)return [card];
        const next=applyTaskCard(card,task);
        return next?[next]:[];
      });
    }
    renderMessages();
  }
  return {offerImportGuide,updateNotePreview,updateTaskCard,open,openAgentSettings,reflect,quote,reference,refresh,dispose,turnActivity,revealTurn,askNotesSearch,draftNoteEdit,prepareClose,recover,selectAgent,restoreFocus:citations.restoreFocus,holdFocus:citations.holdFocus,reconcileSources:citations.reconcile,isShowingMain:()=>!previousEditor,selectedAgent:()=>({id:agentID,name:agentName}),focusAgent:()=>ui.avatar.focus(),visibleReply:()=>current()?copy(messages.findLast(message=>message.role==='assistant')||null):null};
}
