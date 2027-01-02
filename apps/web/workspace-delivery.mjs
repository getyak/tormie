import { observedSource, guardUnstampedSource } from './record-text-layer.mjs';
import { WorkspaceDrafts, workspaceIdentity, identityKey } from './workspace-drafts.mjs';
import {activeTranslator} from './interface-language.mjs';

const deliveryCopy={"The service did not confirm the selected conversation.":"delivery.conversationUnconfirmed","The service did not confirm the selected reply. Your original delivery is kept.":"delivery.replyUnconfirmed","The service did not confirm the selected Space. Your original delivery is kept.":"delivery.spaceUnconfirmed","The service did not confirm the card reply in Main. Your original delivery is kept.":"delivery.cardReplyUnconfirmed","The service did not confirm this note version.":"delivery.versionUnconfirmed","Original saved to your account. Review the saved record before requesting a brief response. This pending response will not run automatically.":"delivery.reviewBeforeBrief","Delivery requires an account request and identity.":"delivery.identityRequired","The account changed. Pending originals remain with their original account.":"delivery.accountChanged","This device queue could not verify its account. Originals are retained without delivery.":"delivery.queueUnverified","Choose at most 20 original files.":"delivery.mediaLimit","An original file is unavailable. Keep its current draft.":"delivery.mediaUnavailable","Send a text-only message without a reply quote or attachments.":"delivery.messageOnly","This save needs original text and a valid identity.":"delivery.identityInvalid","This message exceeds the 256,000-byte text limit. Keep the draft and shorten it before sending.":"delivery.messageTooLong","This original exceeds the 1 MiB text limit.":"delivery.originalTooLong","Choose a conversation and exact original source versions before sending.":"delivery.sourceInvalid","Send a question with your current writing draft.":"delivery.writingDraftRequired","Choose a Space from the selected message.":"delivery.chooseSpace","Choose an existing message to reply to.":"delivery.chooseMessage","This service cannot save the selected reply. Your draft is kept.":"delivery.replyUnsupported","Choose a saved card reply and the account Main conversation.":"delivery.cardReplyRequired","Use at most 20 references and original attachments in one message. Your draft is retained.":"delivery.tooManyReferences","Choose at most eight valid Agents.":"delivery.tooManyAgents","Open a new search from Notes.":"delivery.newSearchOnly","Check AI permission before sending this message.":"delivery.checkAiPermission","A different original already uses this save identity. Keep the current draft.":"delivery.saveIdentityConflict","Device delivery storage is full. Keep this draft and sync pending originals first.":"delivery.storageFull","Sync has started or this draft changed. Your edit is kept. Review the saved note.":"delivery.syncStarted","Delivery stopped. Originals are retained.":"delivery.stopped","The service did not confirm this original. Its device copy is retained.":"delivery.originalUnconfirmed","The account could not be confirmed.":"delivery.accountUnconfirmed","Review AI permission before sending.":"delivery.reviewAiBeforeSend","Update the service to start this Notes search. Your question is kept.":"delivery.updateStartNotes","Update the service to send your question with the writing draft. Your message is kept.":"delivery.updateWritingDraft","This service cannot confirm the selected reply. Your original delivery is kept.":"delivery.confirmReplyUnsupported","This service cannot continue from a card reply in Main. Your original delivery is kept.":"delivery.cardReplyContinueUnsupported","This service cannot request a note update. Your draft is kept.":"delivery.noteUpdateUnsupported","Update the service to continue this Agent search. Your message is kept.":"delivery.updateContinueAgent","Update the service to continue this Notes search. Your message is kept.":"delivery.updateContinueNotes","Update the service to inspect images on demand. Your draft is kept.":"delivery.updateInspectImages","Use a vision-capable service to inspect these saved card images. Your draft is kept.":"delivery.visionRequired","Update the service to include both saved text layers. Your draft is kept.":"delivery.updateTextLayers","The service did not confirm the original bytes. The device copy is retained.":"delivery.bytesUnconfirmed","The account could not be confirmed. Your message stays on this device.":"delivery.messageAccountUnconfirmed","Original saved. Transcription admission was not confirmed.":"delivery.transcriptionAdmissionUnconfirmed","The service did not confirm this message. Its device copy is retained.":"delivery.messageUnconfirmed","The service did not confirm this message was sent without Notes.":"delivery.messageOnlyUnconfirmed","The service did not confirm this research topic.":"delivery.topicUnconfirmed","Originals saved. Review the selected originals before requesting transcription.":"delivery.reviewOriginals","Original saved. The brief response acknowledgement was not confirmed.":"delivery.briefAckUnconfirmed","Wait for the current delivery attempt before stopping retries.":"delivery.waitBeforeStop","Sync pending originals before retrying this local copy.":"delivery.syncBeforeRetry","This delivery is already running.":"delivery.alreadyRunning","Saved on this device. Retry sends the same message.":"delivery.messageRetrySame","Another reply prevented this message from being admitted. Review the retained draft before sending again.":"delivery.busyRetained","Review AI processing in Settings → Privacy, then retry this message.":"delivery.reviewAiProcessing","The assistant settings changed. Your original message is kept here for review.":"delivery.assistantSettingsChanged","Discussion context changed. Your words and originals are kept here. Reopen the discussion to review its selected notes before sending again.":"delivery.contextChanged","Original saved to your account. Transcription was not confirmed. Retry uses the same request.":"delivery.transcriptionNotConfirmed","Original saved to your account. The brief response did not finish.":"delivery.briefDidNotFinish","Saved on this device. Tormie storage is full. Retry after space becomes available.":"delivery.storageUnavailable","The service rejected this unchanged item. Its words and originals remain on this device. Stop retrying to retain a local copy and continue with later messages.":"delivery.rejectedUnchanged","Saved on this device. Account delivery did not finish. Retry uses the same original.":"delivery.didNotFinish","Add words or an original file.":"capture.empty","Update the service to analyze this Notes search. Your draft is kept.":"chat.updateForResearch","Enable transcription in Settings → Privacy.":"capture.enableInPrivacy"};
const sayDelivery=message=>{const key=deliveryCopy[message];return key?activeTranslator()(key):message;};

const QUEUE = 'workspace-delivery-v1';
export const discussionReceiptKey = scope => 'conversation-scope-receipt:' + scope;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const localLocks = new Map();
// Chat and the desktop sync loop share one device outbox. Reserve only the
// exact foreground item while Chat commits and claims it. No permission or
// message content crosses controllers, tabs or account generations.
const foregroundClaims = new Map();
const claimKey = (owner,id,key) => JSON.stringify([identityKey(owner),id,key]);
const messageRetryDelays = [1000, 3000];
const uuid = () => crypto.randomUUID();
const fail = (code, message) => Object.assign(new Error(sayDelivery(message)), { code });
const copy = value => structuredClone(value);
const kindFor = mime => mime.startsWith('audio/') ? 'audio' : mime.startsWith('image/') ? 'image' : mime.startsWith('video/') ? 'video' : 'file';
const ownerKey = owner => JSON.stringify([owner.origin, owner.userId, owner.workspaceKey]);
const hex = value => [...new Uint8Array(value)].map(n => n.toString(16).padStart(2, '0')).join('');
const assetKeys = ['id','filename','mime_type','size_bytes','sha256','url','created_at'];
const assetValue = asset => asset && UUID.test(asset.id || '') ? Object.fromEntries(assetKeys.filter(key => asset[key] !== undefined).map(key => [key, asset[key]])) : null;

const selectedIDs = value => [...new Set(value || [])].sort();
const sameSources = (left, right) => Array.isArray(left) && Array.isArray(right) && JSON.stringify(selectedIDs(left)) === JSON.stringify(selectedIDs(right));
/** Pin an explicit follow-up to the admitted job, never the latest job on a card. */
function validCard(card) {
  return card && UUID.test(card.record_id || '') && Number.isSafeInteger(card.version) && card.version > 0 &&
    ['original_text','derived_transcript'].includes(card.coordinate) &&
    (card.space_version === undefined || (Number.isSafeInteger(card.space_version) && card.space_version >= 0));
}
function checkConversationReceipt(item, result, owner) {
  const {body}=item, {message,conversation,run}=result, cid=message?.conversation_id;
  if (!UUID.test(cid || '') || (body.conversation_id && cid !== body.conversation_id) ||
      (run?.conversation_id && run.conversation_id !== cid) ||
      (body.agent_id && [message?.agent_id,run?.agent_id].some(agent=>agent && agent!==body.agent_id)) ||
      (conversation && (conversation.id !== cid || conversation.user_id && conversation.user_id !== owner.userId ||
        body.card_context && !body.card_context.reuse_across_agents && conversation.agent_id && body.agent_id && conversation.agent_id !== body.agent_id)))
    throw fail('delivery_ack','The service did not confirm the selected conversation.');
  if(body.reply_to_message_id && message.reply_to_message_id!==body.reply_to_message_id)
    throw fail('delivery_ack','The service did not confirm the selected reply. Your original delivery is kept.');
  if(body.reply_space_id && message.reply_to?.space_id!==body.reply_space_id)
    throw fail('delivery_ack','The service did not confirm the selected Space. Your original delivery is kept.');
  if(body.card_handoff && message.card_handoff!==true)
    throw fail('delivery_ack','The service did not confirm the card reply in Main. Your original delivery is kept.');
  const card=body.card_context;
  if (!card) return;
  const sources=conversation ? [conversation.anchor] : message.sources || [];
  if ((conversation && conversation.kind !== 'card') || !sources.some(ref=>ref?.record_id===card.record_id && ref.version===card.version && ref.coordinate===card.coordinate))
    throw fail('delivery_ack','The service did not confirm this note version.');
}
export function transcriptionFollowup(recordID, body, receipt) {
  const job = receipt?.job;
  const ids = body?.asset_ids || (body?.asset_id ? [body.asset_id] : []);
  const sources = job?.asset_ids || (job?.asset_id ? [job.asset_id] : []);
  if (!job?.id || receipt?.record?.id !== recordID || job.record_id !== recordID || job.expected_version !== body?.expected_version || !ids.length || !sameSources(ids, sources)) return null;
  return { record_id: recordID, job_id: job.id, expected_version: body.expected_version, asset_ids: selectedIDs(ids) };
}
export function transcriptionFeedbackCheckpoint(intent, receipt) {
  const job = receipt?.job, record = receipt?.record;
  const sources = job?.asset_ids || (job?.asset_id ? [job.asset_id] : []);
  if (!intent || job?.id !== intent.job_id || job.record_id !== intent.record_id || record?.id !== intent.record_id || job.expected_version !== intent.expected_version || !sameSources(intent.asset_ids, sources)) return { stage: 'transcription_review' };
  if (job.status === 'complete' && record.version === intent.expected_version + 1) return { stage: 'feedback', feedbackBody: { expected_version: record.version, ...observedSource(record), include_transcript: true } };
  if (['queued', 'processing'].includes(job.status) && record.version === intent.expected_version) return { stage: 'transcription_wait' };
  return { stage: 'transcription_review' };
}
const reviewError=()=>({ code: 'transcription_followup_review', permanent: true, message: sayDelivery('Original saved to your account. Review the saved record before requesting a brief response. This pending response will not run automatically.') });

/** Durable original delivery, shared by Notes and Conversation.
 * enqueueRecord({body,media=[],askFeedback=false,organizeInLibrary=false,key?}) and
 * enqueueMessage({body,media=[],key?}) commit before returning a queued receipt.
 * Enqueue never starts network work. Call flush for the first attempt.
 * media uses capture-media attachment values; original Blobs remain until the
 * record acknowledgement. Explicitly created transcripts stay separate metadata.
 * Every transport call binds expectedUserID, expectedOrigin and generation.
 */
export function WorkspaceDelivery({ drafts, request, getIdentity, supportsTypedReplies = () => false, onChange = () => {} } = {}) {
  if (typeof request !== 'function' || typeof getIdentity !== 'function') throw new TypeError(sayDelivery('Delivery requires an account request and identity.'));
  drafts ||= new WorkspaceDrafts({ getIdentity });
  let disposed = false, pollTimer = null, messageRetryTimer = null, recordRetryTimer = null;
  const flights = new Set();
  const identity = () => workspaceIdentity(getIdentity());
  const current = bound => !disposed && identityKey(bound) === identityKey(identity());
  const ensure = bound => { if (!bound || !current(bound)) throw fail('delivery_identity', 'The account changed. Pending originals remain with their original account.'); };
  const storage = bound => drafts.forIdentity?.(bound) || drafts;
  const notify = (bound, event) => { if (current(bound)) { try { onChange(event); } catch {} } };
  async function locked(bound, task, phase = 'edit', mode = 'exclusive') {
    const key = 'tormie-delivery:' + phase + ':' + ownerKey(bound);
    if (globalThis.navigator?.locks?.request) return navigator.locks.request(key, { mode }, task);
    if (mode === 'shared') return task();
    const prior = localLocks.get(key) || Promise.resolve();
    const next = prior.catch(() => {}).then(task); localLocks.set(key, next);
    try { return await next; } finally { if (localLocks.get(key) === next) localLocks.delete(key); }
  }
  function checkedQueue(bound, stored) {
    const value = stored ?? { version: 1, sequence: 0, items: [] };
    if (value.version !== 1 || !Array.isArray(value.items) || value.items.some(item => !item.owner || ownerKey(item.owner) !== ownerKey(bound))) throw fail('delivery_owner', 'This device queue could not verify its account. Originals are retained without delivery.');
    return value;
  }
  async function read(bound) { return checkedQueue(bound, await storage(bound).read(QUEUE)); }
  async function inspectQueue(bound, select) {
    let projected = false;
    const value = await storage(bound).read(QUEUE, { project: stored => {
      projected = true;
      return select(checkedQueue(bound, stored));
    } });
    return projected ? value : select(checkedQueue(bound, value));
  }
  async function change(bound, edit) {
    return locked(bound, async () => {
      const state = await read(bound); const result = edit(state);
      if (result !== undefined) await storage(bound).save(QUEUE, state);
      return result;
    });
  }
  async function list() {
    const bound = identity(); ensure(bound);
    const result = (await read(bound)).items;
    ensure(bound); return result;
  }
  async function mediaValues(input = []) {
    if (!Array.isArray(input) || input.length > 20) throw fail('delivery_media', 'Choose at most 20 original files.');
    const originals = [];
    for (const item of input) {
      if (!(item.blob instanceof Blob) || !item.blob.size || typeof item.filename !== 'string') throw fail('delivery_media', 'An original file is unavailable. Keep its current draft.');
      const bytes = await item.blob.arrayBuffer(), mime = item.mime || item.blob.type || 'application/octet-stream';
      const sha256 = hex(await crypto.subtle.digest('SHA-256', bytes));
      const uploaded = assetValue(item.asset);
      // A prior processing result may be used only when its receipt confirms
      // the exact original bytes. Otherwise perform the stable original upload.
      const asset = uploaded?.sha256 === sha256 && uploaded?.size_bytes === bytes.byteLength ? uploaded : null;
      originals.push({ id: UUID.test(item.id || '') ? item.id : uuid(), key: item.key || uuid(), filename: item.filename.slice(0,512), mime, sha256, blob: new Blob([bytes], { type: mime }), asset,
        ...(Number.isFinite(item.duration) && item.duration > 0 ? { duration: item.duration } : {}),
        transcript: item.transcript?.derived === true && typeof item.transcript.text === 'string' ? { text: item.transcript.text, provider: String(item.transcript.provider || ''), derived: true, ...(item.transcript.stream ? {stream:true} : {}), ...(item.transcript.edited ? {edited:true} : {}) } : null,
        transcriptionRequested:item.transcriptionRequested===true,...(item.automaticTranscription===true?{automaticTranscription:true,transcriptionConsentPending:item.transcriptionConsentPending===true}:{}),transcriptionKey:item.transcriptionKey||uuid(),transcriptionAdmitted:false,recordID: uuid(), recordKey: uuid(), recordBody: null, record: null });
    }
    return originals;
  }
  async function enqueue(kind, input = {}) {
    const bound = identity(); ensure(bound);
    const given = input.body || input;
    const messageOnly = kind === 'message' && input.messageOnly === true;
    if (messageOnly && (typeof given.text !== 'string' || !given.text.trim() || input.media?.length ||
        Object.keys(given).some(name => !['id','text','conversation_id','accept_while_replying'].includes(name))))
      throw fail('delivery_input', 'Send a text-only message without a reply quote or attachments.');
    const allowed = kind === 'record' ? ['text','kind','assets','meta','captured_at','tags','task_capture'] : ['text','sources','reply_to_message_id','reply_space_id','card_handoff','conversation_id','card_context','context_revision','agent_id','request_ai','accept_while_replying','chat_sequence','allow_reaction','analyze_images','analyze_card_images','image_tools','include_card_text_layers','note_research','note_research_session','start_note_research','note_research_scope','note_edit_target','note_edit_review','note_create_review','context_timezone','dsh_interactive','writing_draft','reminder_card_states'];
    const body = Object.fromEntries(allowed.filter(name => given[name] !== undefined).map(name => [name, copy(given[name])]));
    body.id = given.id || input.id || uuid(); body.text ??= '';
    if(body.reminder_card_states!==undefined && (!Array.isArray(body.reminder_card_states)||body.reminder_card_states.length>8||
      body.reminder_card_states.some(item=>!item||typeof item!=='object'||typeof item.card_id!=='string'||item.card_id.length>64||
        !['pending','saved','dismissed'].includes(item.state)||(item.state==='saved'&&!Number.isFinite(Date.parse(item.at||''))))))
      throw fail('delivery_input','Check the reminder card state before sending.');
    if (!UUID.test(body.id) || typeof body.text !== 'string') throw fail('delivery_input', 'This save needs original text and a valid identity.');
    if (new TextEncoder().encode(body.text).byteLength > (kind === 'message' ? 256000 : 1024*1024)) throw fail('delivery_text_limit', kind === 'message' ? 'This message exceeds the 256,000-byte text limit. Keep the draft and shorten it before sending.' : 'This original exceeds the 1 MiB text limit.');
    if (kind === 'message' && ((body.card_context ? !validCard(body.card_context) || body.conversation_id !== undefined : !UUID.test(body.conversation_id || '')) || !Array.isArray(body.sources || []) || (body.sources || []).some(source => !UUID.test(source.record_id || '') || !Number.isInteger(source.version) || source.version < 1 || typeof source.quote !== 'string' || (source.purpose && !['reference','attachment'].includes(source.purpose))))) throw fail('delivery_source', 'Choose a conversation and exact original source versions before sending.');
    if(body.writing_draft!==undefined && (!body.request_ai || !body.text.trim() ||
        typeof body.writing_draft!=='string' || !body.writing_draft.trim() || body.writing_draft.length>32000))
      throw fail('delivery_writing_draft','Send a question with your current writing draft.');
    if(body.reply_space_id!==undefined && (!UUID.test(body.reply_space_id)||!body.reply_to_message_id))
      throw fail('delivery_reply','Choose a Space from the selected message.');
    if(body.reply_to_message_id!==undefined){
      if(!UUID.test(body.reply_to_message_id))throw fail('delivery_reply','Choose an existing message to reply to.');
      if(!supportsTypedReplies())throw fail('typed_reply_unsupported','This service cannot save the selected reply. Your draft is kept.');
    }
    if(body.card_handoff!==undefined && (body.card_handoff!==true || !body.reply_to_message_id || body.card_context))
      throw fail('delivery_reply','Choose a saved card reply and the account Main conversation.');
    if(kind === 'message' && (body.sources || []).length + (input.media || []).length > 20) throw fail('delivery_source_limit','Use at most 20 references and original attachments in one message. Your draft is retained.');
    const originals = await mediaValues(input.media || []); ensure(bound);
    // Live words only bridge local rendering. They are never written into the delivery body or Agent context.
    const voicePreview = kind === 'record' ? (input.media || []).filter(m => m.automaticTranscription === true && typeof m.liveCaption === 'string')
      .map(m => m.liveCaption.trim()).filter(Boolean).join('\n\n').slice(0, 12000) : '';
    if (!body.text.trim() && !originals.length && !(body.assets || []).length && !(body.sources || []).length) throw fail('delivery_empty', 'Add words or an original file.');
    if (kind === 'record') {
      body.captured_at ||= new Date().toISOString();
      body.kind ||= originals.length === 1 ? kindFor(originals[0].mime) : originals.length ? 'file' : 'text';
      body.assets ||= []; body.meta ||= { source: 'web' };
    } else {
      body.sources ||= [];
      // Attachment-only sending preserves the original without manufacturing a
      // user sentence, model request or image understanding permission. A voice
      // attachment may still carry a transcript or wait for one before sending.
      const transcribable = originals.some(m => m.mime.startsWith('audio/') && (m.transcriptionRequested === true ||
        (m.transcript?.derived === true && typeof m.transcript.text === 'string' && m.transcript.text.trim())));
      if (!body.text.trim()) {
        if(!body.sources.some(source=>source.purpose!=='attachment') && !transcribable)body.request_ai=false;
        body.analyze_images=false;delete body.analyze_card_images;delete body.image_tools;delete body.include_card_text_layers;
        if (!transcribable) body.allow_reaction=false;
      }
      body.request_ai ??= false;
      if (!body.request_ai) {delete body.accept_while_replying;delete body.chat_sequence;delete body.analyze_card_images;delete body.image_tools;delete body.include_card_text_layers;delete body.note_edit_review;delete body.note_create_review;delete body.context_timezone;delete body.dsh_interactive;}
    }
    // Older tabs can drain the same queue. Its legacy body must not contain
    // any text that an older build could submit to the ordinary Notes route.
    const restrictedMessage = messageOnly ? {
      text: body.text, ...(given.accept_while_replying === true ? { accept_while_replying: true } : {}),
    } : null;
    if (restrictedMessage) body.text = '';
    const feedbackAgents=kind==='record'&&Array.isArray(input.feedbackAgents)?[...new Set(input.feedbackAgents)]:[];
    if(feedbackAgents.length>8||feedbackAgents.some(id=>id!=='tormie'&&!UUID.test(id)))throw fail('delivery_agent','Choose at most eight valid Agents.');
    const organizeInLibrary = kind === 'record' && input.organizeInLibrary === true && body.kind === 'text' && !!body.text.trim() && !body.assets.length && !originals.length;
    const fingerprint = hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify({ body, media: originals.map(m => [m.id,m.key,m.filename,m.mime,m.sha256,m.transcript,m.transcriptionRequested,...(m.automaticTranscription?['automatic',m.transcriptionConsentPending]:[])]), askFeedback: !!input.askFeedback,...(feedbackAgents.length?{feedbackAgents}:{}),...(organizeInLibrary?{organizeInLibrary}:{}),...(restrictedMessage?{restrictedMessage}:{}) }))));
    const legacyFingerprint=hex(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify({body,media:originals.map(m=>[m.id,m.key,m.filename,m.mime,m.sha256,m.transcript]),askFeedback:!!input.askFeedback}))));
    const key = input.key || input.idempotencyKey || uuid();
    const item = { id: body.id, key, kind, owner: bound, body, ...(restrictedMessage?{restrictedMessage}:{}), ...(organizeInLibrary?{organizeInLibrary}:{}), ...(body.card_context && input.draftScope?{draftScope:input.draftScope}:{}), ...(kind === 'message' && input.automaticRetry ? {automaticRetry:true,retryAt:Date.now()} : {}), media: originals, ...(voicePreview?{voicePreview}:{}), fingerprint, askFeedback: kind === 'record' && input.askFeedback === true,...(feedbackAgents.length?{feedbackAgents}:{}), feedbackKey: uuid(), transcriptionKey:uuid(),stage: 'pending', status: 'queued', createdAt: new Date().toISOString(), sequence: 0, error: null };
    if(kind==='message'&&body.start_note_research){
      if(!input.researchKey?.startsWith('notes-agent:')||input.draftScope!=='topic:'+body.conversation_id||
         body.note_research_scope?.mode!=='question'||!body.note_research_session)
        throw fail('delivery_input','Open a new search from Notes.');
      item.researchKey=input.researchKey;
      item.draftScope=input.draftScope;
    }
    if(kind==='message' && Number.isFinite(Date.parse(input.orderAt)))item.orderAt=input.orderAt;
    if(kind==='message' && input.backgroundText && item.automaticRetry && !originals.length && !restrictedMessage &&
        body.conversation_id && body.agent_id==='tormie' && !body.sources.length && !body.reply_to_message_id &&
        !body.note_research && !body.writing_draft && Number.isSafeInteger(body.context_revision)){
      item.backgroundText=true;
      if(input.verifyBeforeDelivery)item.verifyBeforeDelivery=true;
    }else if(input.verifyBeforeDelivery)throw fail('delivery_identity','Check AI permission before sending this message.');
    const receipt = await change(bound, state => {
      ensure(bound);
      const prior = state.items.find(value => value.id === item.id);
      if (prior) {
        const legacyMatch=!restrictedMessage&&!prior.restrictedMessage&&!organizeInLibrary&&!prior.organizeInLibrary&&feedbackAgents.length===0&&prior.media.every(m=>m.transcriptionRequested===undefined)&&originals.every(m=>!m.transcriptionRequested)&&prior.fingerprint===legacyFingerprint;
        if (prior.key !== key || (prior.fingerprint !== fingerprint && !legacyMatch)) throw fail('delivery_conflict', 'A different original already uses this save identity. Keep the current draft.');
        return { id: prior.id, key: prior.key, kind: prior.kind, status: prior.status, owner: prior.owner };
      }
      // Withdrawn originals keep their storage charge but no longer occupy
      // one of the 100 active delivery slots.
      const encoder = new TextEncoder();
      const originalBytes = value => encoder.encode(value.restrictedMessage?.text ?? value.body.text).byteLength
        + value.media.reduce((n, media) => n + (media.blob?.size || 0), 0);
      if (state.items.filter(value => value.status !== 'withdrawn').length >= 100 ||
          state.items.reduce((n, value) => n + originalBytes(value), originalBytes(item)) > 128*1024*1024) throw fail('delivery_quota', 'Device delivery storage is full. Keep this draft and sync pending originals first.');
      item.sequence = ++state.sequence; state.items.push(item);
      return { id: item.id, key: item.key, kind, status: 'queued', owner: bound };
    });
    ensure(bound); notify(bound, { type: 'queued', item, receipt }); return receipt;
  }
  async function update(bound, id, edit) {
    return change(bound, state => {
      const index = state.items.findIndex(item => item.id === id);
      if (index < 0) return;
      const next = edit(state.items[index], state);
      if (next === undefined) return;
      if (next === null) state.items.splice(index,1); else state.items[index] = next;
      return next;
    });
  }
  async function correctPendingVoice(id, baseline, text) {
    const bound = identity();
    ensure(bound);
    const saved = await update(bound,id,item=>{
      ensure(bound);
      const clip = item.media?.[0];
      if (item.kind !== 'record' || item.body.text || item.stage !== 'pending' ||
          !['queued','failed'].includes(item.status) || item.deliveryBody || item.receipt ||
          item.media.length !== 1 || !clip.mime.startsWith('audio/') ||
          !clip.automaticTranscription || !baseline || (clip.transcript?.text ?? item.voicePreview) !== baseline ||
          typeof text !== 'string' || new TextEncoder().encode(text).length > 256000) return;
      // Preserve the original enqueue receipt. Only the unsent text layer changes.
      const transcript = {text,provider:'user-edited',stream:true,derived:true,edited:true};
      return {...item,voicePreview:text,media:[{...clip,transcript,transcriptionRequested:false}]};
    });
    if (!saved) throw fail('delivery_changed','Sync has started or this draft changed. Your edit is kept. Review the saved note.');
    return saved;
  }
  async function call(bound, controller, path, options) {
    ensure(bound); if (controller.signal.aborted) throw fail('delivery_identity', 'Delivery stopped. Originals are retained.');
    const value = await request(path, { ...options, signal: controller.signal, expectedUserID: bound.userId, expectedOrigin: bound.origin, expectedGeneration: bound.generation, identity: copy(bound) });
    ensure(bound); return value;
  }
  function checkRecord(record, id, bound) {
    if (!record || record.id !== id || !Number.isInteger(record.version) || record.version < 1 || (record.user_id && record.user_id !== bound.userId)) throw fail('delivery_ack', 'The service did not confirm this original. Its device copy is retained.');
    return record;
  }
  // Start only the owner-bound read alongside the foreground draft commit.
  // A ticket is private to this controller, this gesture and this outbox ID.
  // Never persist a permission or pass it to a retry or another queued item.
  const checks=new Map();
  function releaseMessagePermission(ticket){
    const check=checks.get(ticket);
    if(!check)return;
    checks.delete(ticket);
    check.controller?.abort();
    if(foregroundClaims.get(check.claim)===ticket)foregroundClaims.delete(check.claim);
  }
  // Only public capability metadata is requested while consent is checked.
  // Bind it to one foreground send. A restored item always checks again.
  function checkSearchSupport(id,key){
    const owner=identity(),ticket={},controller=new AbortController();
    ensure(owner);
    const support=call(owner,controller,'/config',{}).then(value=>({value}),error=>({error}));
    checks.set(ticket,{owner,id,key,support,controller});
    return ticket;
  }
  function checkMessagePermission(id,key){
    const owner=identity();
    ensure(owner);
    const ticket={},controller=new AbortController();
    const check={owner,id,key,claim:claimKey(owner,id,key)};
    foregroundClaims.set(check.claim,ticket);
    check.result=call(owner,controller,'/privacy',{}).then(value=>({value}),error=>({error}))
      .finally(()=>{check.received=performance.now();});
    checks.set(ticket,check);
    return ticket;
  }
  async function deliver(bound, controller, initial, ticket) {
    let item = initial;
    if(item.verifyBeforeDelivery){
      let privacy;
      const check=checks.get(ticket);
      if(check?.result && check.id===item.id && check.key===item.key && current(check.owner) &&
          !item.retryCount && (check.received===undefined || performance.now()-check.received<1500)){
        releaseMessagePermission(ticket);
        const response=await check.result;
        if(response.error)throw response.error;
        privacy=response.value;
        ensure(bound);
      }else privacy=await call(bound,controller,'/privacy',{});
      if(privacy?.user_id!==bound.userId)throw fail('delivery_identity','The account could not be confirmed.');
      if(privacy.ai_processing!==true)throw fail('ai_consent_required','Review AI permission before sending.');
    }
    if (item.body.reply_to_message_id || item.body.note_edit_target || item.body.note_research_scope || item.body.image_tools || item.body.analyze_card_images || item.body.include_card_text_layers || item.body.writing_draft) {
      // A frozen offline item can outlive the service version that admitted
      // its draft. Check before uploading any originals or sending the words.
      const check=checks.get(ticket);
      let config;
      if(check?.support&&item.body.note_research_scope?.mode==='question'&&!item.retryCount&&
          check.id===item.id&&check.key===item.key&&current(check.owner)){
        const response=await check.support;
        releaseMessagePermission(ticket);
        if(response.error)throw response.error;
        ensure(bound);
        config=response.value;
      }else config=await call(bound,controller,'/config',{});
      if(item.body.start_note_research&&config?.capabilities?.agent_search_start!==true)
        throw fail('note_research_session_unsupported','Update the service to start this Notes search. Your question is kept.');
      if(item.body.writing_draft && config?.capabilities?.writing_draft_context!==true)
        throw fail('writing_draft_unsupported','Update the service to send your question with the writing draft. Your message is kept.');
      if(item.body.reply_to_message_id && config?.capabilities?.typed_replies!==true)throw fail('typed_reply_unsupported','This service cannot confirm the selected reply. Your original delivery is kept.');
      if(item.body.card_handoff && config.capabilities.card_handoff!==true)
        throw fail('typed_reply_unsupported','This service cannot continue from a card reply in Main. Your original delivery is kept.');
      if (item.body.note_edit_target && config?.capabilities?.note_edit_proposals !== true)
        throw fail('note_edit_unsupported', 'This service cannot request a note update. Your draft is kept.');
      if(item.body.note_research_scope?.mode==='question' && config?.capabilities?.agent_note_search!==true)
        throw fail('note_research_session_unsupported','Update the service to continue this Agent search. Your message is kept.');
      if(item.body.note_research_session && config?.capabilities?.scoped_note_research_sessions!==true)
        throw fail('note_research_session_unsupported','Update the service to continue this Notes search. Your message is kept.');
      if (item.body.note_research_scope) {
        const macResearch=item.body.agent_id && item.body.agent_id!=='tormie';
        if(config?.capabilities?.note_research_scope!==true || (macResearch && config.capabilities.remote_note_research_scope!==true))
          throw fail('note_research_scope_unsupported', 'Update the service to analyze this Notes search. Your draft is kept.');
      }
      if (item.body.image_tools && config?.capabilities?.image_tools !== true)
        throw fail('image_tools_unsupported', 'Update the service to inspect images on demand. Your draft is kept.');
      if (item.body.analyze_card_images && config?.capabilities?.card_vision !== true)
        throw fail('card_vision_unsupported', 'Use a vision-capable service to inspect these saved card images. Your draft is kept.');
      if (item.body.include_card_text_layers && config?.capabilities?.card_text_layers !== true)
        throw fail('card_text_layers_unsupported', 'Update the service to include both saved text layers. Your draft is kept.');
    }
    for (const original of item.media) {
      if (!original.asset) {
        const result = await call(bound, controller, '/assets', { method: 'POST', body: original.blob, headers: { 'Content-Type': original.mime, 'X-Filename': encodeURIComponent(original.filename), 'X-Content-SHA256': original.sha256 }, idempotencyKey: original.key });
        const asset = assetValue(result.asset);
        if (!asset || asset.sha256 !== original.sha256 || asset.size_bytes !== original.blob.size) throw fail('delivery_asset_ack', 'The service did not confirm the original bytes. The device copy is retained.');
        item = await update(bound, item.id, value => ({ ...value, media: value.media.map(m => m.id === original.id ? { ...m, asset } : m) }));
        if (!item) return;
      }
    }
    if (item.kind === 'message') {
      for (const original of item.media) {
        if (original.record) continue;
        if (!original.recordBody) {
          // A finished live or edited transcript is already the derived text
          // layer of this original. Keep the audio asset and label the layer.
          const readyTranscript = !original.transcriptionRequested && original.mime.startsWith('audio/') &&
            original.transcript?.derived === true && typeof original.transcript.text === 'string' && original.transcript.text.trim();
          const recordBody = { id: original.recordID, text: readyTranscript ? original.transcript.text : '', kind: kindFor(original.mime), captured_at: item.createdAt, assets: [original.asset], meta: { source: 'web', conversation_attachment: true,
            ...(readyTranscript ? { text_layer: 'derived_transcript' } : {}),
            ...(original.transcript ? { transcript: { ...original.transcript, original_asset_id: original.asset.id } } : {}) } };
          item = await update(bound, item.id, value => ({ ...value, media: value.media.map(m => m.id === original.id ? { ...m, recordBody } : m) }));
        }
        const prepared = item.media.find(m => m.id === original.id);
        const result = await call(bound, controller, '/records', { method: 'POST', body: prepared.recordBody, idempotencyKey: original.recordKey });
        const record = checkRecord(result.record, original.recordID, bound);
        const readyCoordinate = prepared.recordBody.meta?.text_layer === 'derived_transcript' ? 'derived_transcript' : 'original_text';
        item = await update(bound, item.id, value => ({ ...value, media: value.media.map(m => m.id === original.id ? { ...m, record: { id: record.id, version: record.version, ...observedSource(record), text: record.text || prepared.recordBody.text || '', coordinate: readyCoordinate } } : m) }));
        notify(bound, { type: 'originalSaved', item, receipt: result });
      }
    }
    if (item.kind === 'message') {
      for (const original of item.media.filter(m => m.transcriptionRequested && !m.transcriptionAdmitted && !m.transcriptionSkipped && !m.transcriptionFailed)) {
        let admitted;
        try {
          if (original.automaticTranscription && original.transcriptionConsentPending) {
            const privacy = await call(bound, controller, '/privacy', {});
            if (privacy?.user_id !== bound.userId)
              throw fail('delivery_identity', 'The account could not be confirmed. Your message stays on this device.');
            if (privacy.voice_transcription !== true)
              throw fail('voice_consent_required', 'Enable transcription in Settings → Privacy.');
          }
          admitted = await call(bound, controller, '/records/' + original.record.id + '/transcription', { method: 'POST', ...guardUnstampedSource(original.record), body: { expected_version: original.record.version, ...(original.record.expected_updated_at ? { expected_updated_at: original.record.expected_updated_at } : {}), asset_id: original.asset.id }, idempotencyKey: original.transcriptionKey });
          if (admitted.record?.id !== original.record.id || !admitted.job?.id || admitted.job.record_id !== original.record.id || admitted.job.expected_version !== original.record.version)
            throw fail('delivery_transcription_ack', 'Original saved. Transcription admission was not confirmed.');
        } catch (error) {
          // Revocation stops the optional job. The user's explicit Send still
          // carries exactly the original and authored text, never live words.
          if (!original.automaticTranscription || error.code !== 'voice_consent_required') throw error;
          admitted = null;
        }
        item = await update(bound, item.id, value => ({ ...value, media: value.media.map(m => m.id === original.id ? { ...m, ...(admitted ? { transcriptionAdmitted: true, voiceJobID: admitted.job.id, voiceExpectedVersion: original.record.version } : { transcriptionSkipped: true }) } : m) }));
        if (admitted) notify(bound, { type: 'transcription', item, receipt: admitted });
      }
      // A voice message waits for its own transcription before it is sent, so
      // the frozen source carries the transcript as a derived layer. The
      // A confirmed provider failure still permits the original audio.
      // A retired or mismatched source never authorizes a new message.
      const changed = () => Object.assign(fail('voice_source_changed','The service did not confirm this note version.'),{status:409});
      let waitingVoice = false;
      for (const original of item.media.filter(m => m.transcriptionAdmitted && m.voiceJobID && !m.transcriptionFailed && !m.transcriptSettled)) {
        let receipt;
        try {
          receipt = await call(bound, controller, '/records/' + original.record.id + '/transcription', {});
        } catch (error) {
          if ([404, 409, 422].includes(Number(error?.status))) throw changed();
          throw error;
        }
        const record = checkRecord(receipt.record, original.record.id, bound);
        const job = receipt.job, expected = original.voiceExpectedVersion;
        const sameSource = job?.id === original.voiceJobID && job.record_id === original.record.id && job.expected_version === expected &&
          (Array.isArray(job.asset_ids) ? job.asset_ids.length === 1 && job.asset_ids[0] === original.asset.id : job.asset_id === original.asset.id);
        if (!sameSource || !['queued','processing','complete','failed'].includes(job.status)) throw changed();
        if (['queued', 'processing'].includes(job.status)) {
          if (record.version !== expected) throw changed();
          waitingVoice = true;
          continue;
        }
        const transcript = job.status === 'complete' && record.version === expected + 1 &&
          record.meta?.transcript?.original_asset_id === original.asset.id &&
          typeof record.text === 'string' && record.text.trim()
          ? { text: record.text, provider: String(record.meta?.transcript?.provider || 'speech-to-text'), derived: true, stream: true } : null;
        if (!transcript && (job.status !== 'failed' || record.version !== expected)) throw changed();
        item = await update(bound, item.id, value => ({ ...value, media: value.media.map(m => m.id === original.id ? (transcript
          ? { ...m, transcript, transcriptSettled: true, record: { id: record.id, version: record.version, text: record.text, coordinate: 'derived_transcript' } }
          : { ...m, transcriptionFailed: true }) : m) }));
      }
      if (waitingVoice) {
        item = await update(bound, item.id, value => ({ ...value, stage: 'voice_wait', status: 'queued', error: null }));
        notify(bound, { type: 'transcription', item });
        return;
      }
      if (item.stage === 'voice_wait') item = await update(bound, item.id, value => ({ ...value, stage: 'pending', status: 'sending' }));
    }
    if (!item.deliveryBody) {
      const transcripts = item.media.filter(m => m.transcript).map(m => ({ ...m.transcript, original_asset_id: m.asset.id }));
      const derived = transcripts.length === 1 ? { transcript: transcripts[0] } : transcripts.length > 1 ? { transcripts: { ...(item.body.meta?.transcripts || {}), ...Object.fromEntries(transcripts.map(value => [value.original_asset_id,value])) } } : {};
      if (transcripts.length > 1 && transcripts.every(t=>t.stream)) {
        derived.transcript = {text:transcripts.map(t=>t.text).join('\n\n'),derived:true,provider:'multiple',
          original_asset_ids:transcripts.map(t=>t.original_asset_id),...(transcripts.some(t=>t.edited)?{edited:true}:{})};
      }
      // An uncaptioned voice note opens directly on its first editable version.
      // Chat still references an attachment, never a generated user message.
      const voiceBody = item.kind === 'record' && !item.body.text.trim() && transcripts.length > 0 &&
        transcripts.every(t=>t.stream) && item.media.every(m=>m.mime.startsWith('audio/'));
      if (voiceBody) derived.text_layer = 'derived_transcript';
      let body;
      if (item.kind === 'record') body = { ...item.body, ...(voiceBody ? {text:derived.transcript.text} : {}), assets: [...item.body.assets, ...item.media.map(m => m.asset)], meta: { ...item.body.meta, ...derived } };
      else {
        const sources = item.media.map(m => {
          const recorded = m.record || {};
          const coordinate = recorded.coordinate === 'derived_transcript' || m.transcriptSettled ? 'derived_transcript' : 'original_text';
          const quote = coordinate === 'derived_transcript' ? String(m.transcript?.text ?? recorded.text ?? '') : String(recorded.text || '');
          const proof = !m.voiceJobID && /^(audio|video)\//.test(m.mime) && recorded.expected_updated_at
            ? { expected_updated_at: recorded.expected_updated_at } : {};
          return { record_id: recorded.id, version: recorded.version, quote, purpose: 'attachment', coordinate, ...proof };
        });
        body = { ...item.body, sources: [...item.body.sources, ...sources] };
        // A failed or revoked transcription never pretends the model heard the voice.
        const canAsk = !!body.text.trim() || (item.body.sources || []).some(source => source.purpose !== 'attachment') ||
          sources.some(source => source.coordinate === 'derived_transcript' && source.quote.trim());
        if (!canAsk) {
          body.request_ai = false;
          body.allow_reaction = false;
          for (const name of ['accept_while_replying','chat_sequence','analyze_images','image_tools','include_card_text_layers','dsh_interactive','context_timezone','note_create_review','note_edit_review','writing_draft']) delete body[name];
        }
      }
      item = await update(bound, item.id, value => ({ ...value, deliveryBody: body }));
    }
    let result = item.receipt;
    if (!['feedback','transcription','transcription_wait','transcription_review'].includes(item.stage)) {
      const libraryCapture = item.kind === 'record' && item.organizeInLibrary === true;
      const path = item.restrictedMessage ? '/messages/message-only'
        : libraryCapture ? '/library/captures' : item.kind === 'record' ? '/records' : '/messages';
      const body = item.restrictedMessage
        ? { id: item.id, conversation_id: item.body.conversation_id, text: item.restrictedMessage.text,
          ...(item.restrictedMessage.accept_while_replying === true ? { accept_while_replying: true } : {}) }
        : { ...item.deliveryBody };
      if (libraryCapture) delete body.assets;
      const jobs = path === '/messages' ? item.media.filter(m => m.transcriptionAdmitted).map(m => m.voiceJobID) : [];
      if (jobs.some(id => typeof id !== 'string' || !/^[a-f0-9-]{36}$/i.test(id)))
        throw fail('voice_source_changed','The service did not confirm this note version.');
      // Keep proof on retries, including a frozen body whose first reply was
      // lost. The server checks it atomically only for a new delivery.
      result = await call(bound, controller, path, { method: 'POST', body, idempotencyKey: item.key,
        ...(jobs.length ? {headers:{'X-Tormie-Voice-Jobs':jobs.join(',')}} : {}) });
      if (item.kind === 'record') checkRecord(result.record, item.id, bound);
      else if (result.message?.id !== item.id || (result.message.user_id && result.message.user_id !== bound.userId)) throw fail('delivery_ack', 'The service did not confirm this message. Its device copy is retained.');
      if (item.kind === 'message') {
        checkConversationReceipt(item,result,bound);
        if (item.restrictedMessage && (!UUID.test(result.run?.id || '') || result.run?.context_mode !== 'message_only'))
          throw fail('delivery_ack','The service did not confirm this message was sent without Notes.');
        if(item.body.start_note_research){
          const row=result.conversation;
          if(row?.kind!=='topic'||row.agent_id!=='tormie'||row.user_id!==bound.userId)
            throw fail('delivery_ack','The service did not confirm this research topic.');
        }
        if((item.body.card_context||item.body.start_note_research) && item.draftScope){
          const id=result.message.conversation_id;
          await storage(bound).save('conversation-draft-scope:'+id,{scope:item.draftScope});
          const {title,context_revision}=result.conversation||{};
          await storage(bound).save(discussionReceiptKey(item.draftScope),{id,title,context_revision});
          if(item.body.start_note_research)await storage(bound).save(item.researchKey,{id,conversationID:id});
        }
      }
      if (item.kind === 'record' && (item.askFeedback||item.media.some(m=>m.transcriptionRequested))) {
        const selected = item.media.filter(original => original.transcriptionRequested);
        // Default voice capture grants transcription only. An explicit typed reply
        // still uses the saved original version and cannot inherit automatic voice text.
        const transcriptionAfterFeedback = item.askFeedback && selected.some(original => original.automaticTranscription);
        const transcriptionBody = selected.length ? { expected_version: result.record.version, ...observedSource(result.record), asset_ids: [...new Set(selected.map(original => original.asset.id))] } : null;
        item = await update(bound, item.id, value => ({ ...value,
          stage: transcriptionBody && !transcriptionAfterFeedback ? 'transcription' : 'feedback', status: 'queued', media:[],
          transcriptionBody, ...(item.askFeedback ? {feedbackBody: observedSource(result.record)} : {}), ...(transcriptionAfterFeedback ? { transcriptionAfterFeedback } : {}),
          ...(selected.length && selected.every(original => original.automaticTranscription) ? { automaticVoiceRequest: true } : {}),
          ...(selected.some(original => original.transcriptionConsentPending) ? { transcriptionConsentPending: true } : {}),
          receipt: result, error: null,
        }));
        notify(bound, { type: 'saved', item, receipt: result });
      } else {
        await update(bound, item.id, () => null);
        notify(bound, { type: 'saved', item, receipt: result }); return;
      }
    }
    if(item.stage==='transcription'){
      if(!item.transcriptionBody||!item.transcriptionKey)throw fail('delivery_transcription_selection','Originals saved. Review the selected originals before requesting transcription.');
      let admitted;
      try {
        if (item.transcriptionConsentPending) {
          const privacy = await call(bound,controller,'/privacy',{});
          if (privacy?.user_id !== bound.userId || privacy.voice_transcription !== true)
            throw fail('voice_consent_required','Enable transcription in Settings → Privacy.');
        }
        admitted=await call(bound,controller,'/records/'+item.id+'/transcription',{method:'POST',...guardUnstampedSource(item.transcriptionBody),body:item.transcriptionBody,idempotencyKey:item.transcriptionKey});
      } catch (error) {
        // The service still owns the consent decision if authorization was slow
        // or changed between recording and Save. The original is already saved.
        if (!item.automaticVoiceRequest || error.code !== 'voice_consent_required') throw error;
        await update(bound,item.id,()=>null);
        return;
      }
      if(admitted.record?.id!==item.id||!admitted.job?.id)throw fail('delivery_transcription_ack','Original saved. Transcription admission was not confirmed.');
      notify(bound,{type:'transcription',item,receipt:admitted});
      if(!item.askFeedback){await update(bound,item.id,()=>null);return;}
      const intent=transcriptionFollowup(item.id,item.transcriptionBody,admitted);
      item=await update(bound,item.id,value=>({...value,followupIntent:intent,stage:intent?'transcription_wait':'transcription_review',media:[],status:intent?'queued':'failed',reviewVersion:admitted.record?.version,error:intent?null:reviewError()}));
      // Admission is not completion. A later drain reads the same durable job.
      return;
    }
    if(item.stage==='transcription_wait'){
      const receipt=await call(bound,controller,'/records/'+item.id+'/transcription',{});
      checkRecord(receipt.record,item.id,bound);
      const checkpoint=transcriptionFeedbackCheckpoint(item.followupIntent,receipt);
      item=await update(bound,item.id,value=>({...value,...checkpoint,status:checkpoint.stage==='transcription_review'?'failed':'queued',reviewVersion:receipt.record.version,error:checkpoint.stage==='transcription_review'?reviewError():null}));
      notify(bound,{type:'transcription',item,receipt});
      if(item.stage!=='feedback')return;
    }
    if(item.stage==='transcription_review')return;
    const eventVersion = item.feedbackBody?.expected_version ?? item.receipt?.record?.version ?? 1;
    for(const agent of item.feedbackAgents?.length?item.feedbackAgents:['tormie']){
      if(item.feedbackDone?.includes(agent))continue;
      const feedback = await call(bound, controller, '/records/' + item.id + '/feedback', { method: 'POST', ...guardUnstampedSource(item.feedbackBody), body: {...(item.feedbackBody||{}),...(item.feedbackAgents?.length?{agent_id:agent}:{}),expected_version:eventVersion,trigger:'note.created'}, idempotencyKey: item.feedbackAgents?.length?item.feedbackKey+':'+agent:item.feedbackKey });
      if(!feedback.run?.id)throw fail('delivery_feedback_ack','Original saved. The brief response acknowledgement was not confirmed.');
      if(item.feedbackAgents?.length)item=await update(bound,item.id,value=>({...value,feedbackDone:[...(value.feedbackDone||[]),agent]}));
      notify(bound, { type: 'feedback', item, receipt: feedback });
    }
    if (item.transcriptionAfterFeedback) {
      const next = await update(bound, item.id, value => ({ ...value, stage: 'transcription', askFeedback: false, transcriptionAfterFeedback: false }));
      if (next) await deliver(bound, controller, next);
    } else await update(bound, item.id, () => null);
  }
  const confirmedBusy = error => Number(error?.status)===409 && error?.code==='conversation_busy';
  const permanent = error => ['voice_source_changed','feedback_source_changed','transcription_receipt_missing'].includes(error?.code) || confirmedBusy(error) || [400,404,413,422].includes(Number(error?.status)) || ['card_context_changed','card_version_choice_required','context_revision_conflict','space_version_conflict','ai_consent_required','reply_unavailable','typed_reply_unsupported','writing_draft_unsupported','invalid_sources','invalid_source_quote','source_version_missing','note_edit_target_changed','note_edit_unsupported','invalid_message','record_too_large','invalid_kind','invalid_assets','invalid_meta','invalid_time','idempotency_conflict','record_exists'].includes(error?.code);
  const transient = error => {
    const status = Number(error?.status || 0);
    return !permanent(error) && error?.retryable !== false && error?.name !== 'AbortError' &&
      !['delivery_identity','user_context_stale','local_context_changed'].includes(error?.code) &&
      (status === 0 || status === 408 || status === 429 || status >= 500);
  };
  // Only a server inspection can retire a lost acknowledgement. A cached
  // timeline ID alone cannot prove ownership or that the original was saved.
  async function confirmSaved(item, message) {
    const bound=identity(); ensure(bound);
    if (item.kind!=='message' || !item.body.conversation_id || item.restrictedMessage ||
        item.body.card_context || item.media.length || item.body.sources?.length ||
        item.body.writing_draft || message?.id!==item.id || message.user_id!==bound.userId ||
        message.role!=='user' || message.status!=='complete' || message.text!==item.body.text ||
        message.conversation_id!==item.body.conversation_id) return false;
    checkConversationReceipt(item,{message},bound);
    const removed=await change(bound,state=>{
      ensure(bound);
      const index=state.items.findIndex(value=>value.id===item.id && value.key===item.key &&
        value.fingerprint===item.fingerprint && value.status==='failed' && value.manualRetry &&
        value.error?.code==='message_delivery_unconfirmed');
      if(index<0)return;
      state.items.splice(index,1);
      return true;
    });
    if(!removed || !current(bound))return false;
    notify(bound,{type:'reconciled',item});
    await scheduleMessageRetry(bound);
    return true;
  }
  // Inspection can race with a retry, a new send, or a different tab. Keep
  // the exact missing original and only its already blocked text followers
  // as resumable local copies. Never turn an absence into a receipt.
  async function retainMissing(item, snapshot, error) {
    const bound=identity(); ensure(bound);
    if(error?.status!==404 || error.code!=='not_found' || ownerKey(item.owner)!==ownerKey(bound))return false;
    const plainText=value=>value.kind==='message' && value.automaticRetry && value.body.conversation_id &&
      !value.restrictedMessage && !value.body.card_context && !value.body.writing_draft &&
      !value.body.start_note_research && !value.body.note_research && !value.body.reply_to_message_id &&
      !value.body.sources?.length && !value.media.length;
    const same=(a,b)=>a && a.id===b.id && a.key===b.key && a.fingerprint===b.fingerprint &&
      a.sequence===b.sequence && a.status===b.status && a.retryCount===b.retryCount;
    const before=new Map(snapshot.map(value=>[value.id,value]));
    const retained=await change(bound,state=>{
      ensure(bound);
      const head=state.items.find(value=>value.id===item.id);
      if(!same(head,item) || !plainText(head) || head.status!=='failed' || !head.manualRetry ||
          head.error?.code!=='message_delivery_unconfirmed')return;
      const withdrawnAt=new Date().toISOString();
      for(const value of state.items){
        if(value.sequence<head.sequence || deliveryLane(value)!==deliveryLane(head))continue;
        if(value!==head && !(plainText(value) && value.status==='queued' && !value.retryCount &&
            same(before.get(value.id),value)))continue;
        Object.assign(value,{status:'withdrawn',withdrawnAt,error:null,retryAt:null,manualRetry:false});
      }
      return head;
    });
    if(!retained || !current(bound))return false;
    notify(bound,{type:'withdrawn',item:retained});
    await scheduleMessageRetry(bound);
    return true;
  }
  async function withdraw(id) {
    const bound=identity();ensure(bound);
    const item=await update(bound,id,value=>{
      ensure(bound);if(value.status!=='failed')throw fail('delivery_active','Wait for the current delivery attempt before stopping retries.');
      return {...value,status:'withdrawn',withdrawnAt:new Date().toISOString()};
    });
    ensure(bound);notify(bound,{type:'withdrawn',item});
    if(item?.kind==='message')void scheduleMessageRetry(bound).catch(()=>{});
    return item;
  }
  async function retry(id) {
    const bound=identity();ensure(bound);
    const item=await update(bound,id,(value,state)=>{
      if(value.status==='withdrawn' && state.items.filter(item=>item.status!=='withdrawn').length>=100)
        throw fail('delivery_quota','Sync pending originals before retrying this local copy.');
      ensure(bound);if(value.status==='sending')throw fail('delivery_active','This delivery is already running.');
      return {...value,status:'queued',error:null,manualRetry:false,retryAt:value.automaticRetry?Date.now():null,retryCount:0};
    });
    ensure(bound);notify(bound,{type:'queued',item});return item;
  }
  const deniedAI = item => item.kind==='message' && item.status==='failed' && item.error?.code==='ai_consent_required';
  function deliveryLane(item) {
    if (item.kind === 'record') return 'record';
    const context = item.body.card_context;
    const route = item.body.conversation_id || (context
      ? 'card:' + context.record_id
      : JSON.stringify([item.body.agent_id]));
    return 'conversation:' + route;
  }
  async function scheduleMessageRetry(bound = identity()) {
    if(!bound || !current(bound) || globalThis.document?.hidden)return;
    const next = await inspectQueue(bound, state => {
      const lanes = new Set();
      let retry, record;
      for(const item of state.items){
        if (item.kind === 'record') {
          if (item.stage === 'pending' && item.status === 'queued' && item.retryAt &&
              (!record || item.retryAt < record.retryAt)) record = {kind:item.kind,id:item.id,retryAt:item.retryAt};
          continue;
        }
        if (item.kind !== 'message' || item.status === 'withdrawn' || deniedAI(item)) continue;
        const lane = deliveryLane(item);
        if (lanes.has(lane)) continue;
        lanes.add(lane);
        if (item.verifyBeforeDelivery && foregroundClaims.has(claimKey(bound,item.id,item.key))) continue;
        if (item.automaticRetry && ['queued','sending'].includes(item.status) && item.retryAt &&
            (!retry || item.retryAt < retry.retryAt)) retry = {kind:item.kind,id:item.id,retryAt:item.retryAt};
      }
      return {message:retry, record};
    });
    if(!current(bound) || globalThis.document?.hidden)return;
    // An in-flight upload must not block the other kind's retry deadline.
    const arm = item => item ? setTimeout(() => {
      if (current(bound) && !globalThis.document?.hidden) void flush(item.kind, item.id).catch(() => {});
    }, Math.min(2147483647, Math.max(0, item.retryAt - Date.now()))) : null;
    clearTimeout(messageRetryTimer);
    clearTimeout(recordRetryTimer);
    messageRetryTimer = arm(next.message);
    recordRetryTimer = arm(next.record);
  }
  async function flush(kind, itemID, reconnected=false, permission) {
    const bound = identity(); ensure(bound);
    clearTimeout(pollTimer);pollTimer=null;
    for(const prior of flights)if(identityKey(prior.owner)!==identityKey(bound))prior.controller.abort();
    const controller = new AbortController(),active={owner:bound,controller};flights.add(active);
    try {
      // Order sends within a conversation. Uploads and acknowledgements for
      // other conversations and Notes can complete independently.
      const drain = (lane, ids) => locked(bound,async()=>{
        if(!current(bound)||controller.signal.aborted)return;
        for (const id of ids) {
          if (!current(bound) || controller.signal.aborted) break;
          let item, blocked = false;
          try {
            const claimed = await update(bound, id, value => {
              if (!current(bound) || controller.signal.aborted || value.status === 'withdrawn' || value.stage === 'transcription_review') return;
              if(value.verifyBeforeDelivery){
                const holder=foregroundClaims.get(claimKey(bound,value.id,value.key));
                if(holder && (holder!==permission || id!==itemID)){blocked=true;return;}
              }
              // A rejected AI request was never admitted. Keep it for explicit retry
              // without blocking a later question or replaying it after consent.
              if (deniedAI(value)) return;
              const resumeOffline = reconnected && value.resumeOnConnect && value.status==='queued';
              if ((!resumeOffline && value.retryAt > Date.now()) || value.status === 'failed' && (value.error?.permanent || value.manualRetry)) {
                blocked = value.kind === 'message';
                return;
              }
              item = value;
              return { ...value, status: 'sending', ...(resumeOffline?{retryAt:Date.now(),resumeOnConnect:false}:{}) };
            });
            if (blocked) break;
            if(claimed)await deliver(bound,controller,claimed,id===itemID?permission:undefined);
          } catch(error) {
            if (!current(bound) || controller.signal.aborted) break;
            if (!item) throw error;
            // Retrying a capture must not grant permission to restart an
            // optional follow-up or turn a malformed receipt into success.
            if (item.kind === 'record' && item.stage === 'pending' && transient(error) &&
                Number.isInteger(error.status) && error.code !== 'storage_unavailable') {
              const count = item.retryCount || 0;
              const delay = Math.max(error.retryAfterMs || 0, Math.min(60000, 1000 * 2 ** Math.min(count, 6)));
              const deferred = await update(bound, item.id, value => {
                if (value.stage !== 'pending' || value.status !== 'sending') return;
                return {...value, status:'queued', retryCount:count + 1, retryAt:Date.now() + delay,
                  resumeOnConnect:error.status === 0 && !error.retryAfterMs, error:null};
              });
              if (deferred) {
                notify(bound, {type:'deferred',item:deferred});
                continue;
              }
            }
            if (item.automaticRetry && transient(error)) {
              const retryCount = item.retryCount || 0;
              // A disconnected Mac can keep delivering an explicitly queued
              // text using the same key. Malformed acknowledgements need review.
              const offline = item.backgroundText && !['delivery_ack','invalid_response','storage_unavailable'].includes(error.code)
                && (!error.status || [408,502,503,504].includes(Number(error.status)));
              const delay = messageRetryDelays[retryCount] ?? (offline ? Math.min(60000,2000*2**Math.min(retryCount,5)) : null);
              const deferred = await update(bound, item.id, value => ({
                ...value, retryCount:retryCount+1, ...(item.backgroundText?{resumeOnConnect:offline}:{}),
                ...(delay ? {status:'queued',retryAt:Date.now()+delay} : {
                  status:'failed',manualRetry:true,retryAt:null,
                  error:{code:'message_delivery_unconfirmed',permanent:false,message:sayDelivery('Saved on this device. Retry sends the same message.')}
                })
              }));
              notify(bound, {type:delay?'queued':'failed',item:deferred});
              break;
            }
            const failed = await update(bound, item.id, value => value.followupIntent && Number(error.status)===409 ? {...value,stage:'transcription_review',status:'failed',error:reviewError()} : ({ ...value, status: 'failed', error: { code: String(error.code || 'delivery_unconfirmed').slice(0,100), permanent:permanent(error) || (value.kind==='record' && (Number(error.status)===409 || error.retryable===false)), ...(confirmedBusy(error)?{confirmed_non_admission:true}:{}), message: sayDelivery(confirmedBusy(error) ? 'Another reply prevented this message from being admitted. Review the retained draft before sending again.' : error.code==='ai_consent_required'?'Review AI processing in Settings → Privacy, then retry this message.':error.code==='space_version_conflict'?'The assistant settings changed. Your original message is kept here for review.':['card_context_changed','card_version_choice_required','context_revision_conflict'].includes(error.code)?'Discussion context changed. Your words and originals are kept here. Reopen the discussion to review its selected notes before sending again.':value.stage === 'transcription' ? 'Original saved to your account. Transcription was not confirmed. Retry uses the same request.' : ['feedback','transcription_wait'].includes(value.stage) ? 'Original saved to your account. The brief response did not finish.' : error.code === 'storage_unavailable' ? 'Saved on this device. Tormie storage is full. Retry after space becomes available.' : permanent(error) ? 'The service rejected this unchanged item. Its words and originals remain on this device. Stop retrying to retain a local copy and continue with later messages.' : 'Saved on this device. Account delivery did not finish. Retry uses the same original.') } }));
            notify(bound, { type: 'failed', item: failed });
            if (item.kind === 'message') break;
          }
        }
      },'drain:'+lane);
      // Already-open clients still use the original exclusive drain lock.
      const results = await locked(bound, async () => {
        if (!current(bound) || controller.signal.aborted) return [];
        const queues = await inspectQueue(bound, state => {
          const lanes = new Map();
          const item = itemID && state.items.find(value => value.id === itemID && value.kind === kind);
          if (itemID && !item) return lanes;
          const selectedLane = item && deliveryLane(item);
          for (const item of [...state.items].sort((a, b) => a.sequence - b.sequence)) {
            if (kind && item.kind !== kind) continue;
            const lane = deliveryLane(item);
            if (selectedLane && selectedLane !== lane) continue;
            if (!lanes.has(lane)) lanes.set(lane, []);
            lanes.get(lane).push(item.id);
          }
          return lanes;
        });
        const notes = queues.get('record');
        queues.delete('record');
        return Promise.allSettled([
          ...(notes ? [drain('record', notes)] : []),
          // Existing tabs may still use the account-wide message lock exclusively.
          ...(queues.size ? [locked(bound, async () => {
            const results = await Promise.allSettled([...queues].map(([lane, ids]) => drain(lane, ids)));
            const failure = results.find(result => result.status === 'rejected');
            if (failure) throw failure.reason;
          }, 'drain:message', 'shared')] : []),
        ]);
      }, 'drain', 'shared');
      if (current(bound)) notify(bound, { type: 'change', items: (await read(bound)).items });
      const failure = results.find(result => result.status === 'rejected');
      if (failure) throw failure.reason;
    } finally {
      flights.delete(active);
      releaseMessagePermission(permission);
      await scheduleMessageRetry(bound);
      const activePage = () => current(bound) && !globalThis.document?.hidden;
      const waiting = activePage() && await inspectQueue(bound, state => state.items.some(item => ['transcription_wait', 'voice_wait'].includes(item.stage)
        && item.status !== 'withdrawn' && !(item.status === 'failed' && item.error?.permanent)));
      if (waiting && activePage()) {
        clearTimeout(pollTimer);
        pollTimer = setTimeout(() => { pollTimer = null; if (activePage()) void flush().catch(() => {}); }, 1500);
      }
    }
  }
  const resume=event=>{
    if(globalThis.document?.hidden){
      clearTimeout(pollTimer);clearTimeout(messageRetryTimer);clearTimeout(recordRetryTimer);pollTimer=messageRetryTimer=recordRetryTimer=null;
    }else if(!disposed&&identity())void flush(undefined,undefined,event.type==='online').catch(()=>{});
  };
  globalThis.document?.addEventListener('visibilitychange',resume);
  globalThis.addEventListener?.('online',resume);
  function dispose() {
    disposed = true;
    for(const ticket of checks.keys())releaseMessagePermission(ticket);
    clearTimeout(pollTimer);clearTimeout(messageRetryTimer);clearTimeout(recordRetryTimer);globalThis.document?.removeEventListener('visibilitychange',resume);globalThis.removeEventListener?.('online',resume);for(const flight of flights)flight.controller.abort(); }
  return { correctPendingVoice, enqueueRecord: input => enqueue('record', input), enqueueMessage: input => enqueue('message', input), list, flush: () => flush(), checkSearchSupport, checkMessagePermission, releaseMessagePermission, flushMessages: (id,ticket) => flush('message', id, false, ticket), scheduleMessageRetry, confirmSaved, retainMissing, withdraw, retry, dispose };

}
