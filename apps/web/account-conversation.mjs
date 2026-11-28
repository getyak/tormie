import {agentPortrait} from './agent-identity.mjs';
import {supportsImagePreview} from './api.mjs';
import {replyExcerpt} from './reply-excerpt.mjs';
import { WorkspaceDrafts, workspaceIdentity, identityKey } from './workspace-drafts.mjs';
import { WorkspaceDelivery } from './workspace-delivery.mjs';
import { createCaptureMedia } from './capture-media.mjs';
import { markdown } from './workspace-markdown.mjs';
import { createChatTools } from './workspace-chat-tools.mjs';
import { createCardCitations, citationFromHref } from './card-citations.mjs';
import { collectMessageCitationSources } from './insight-sources.mjs';
import { readCitationSource } from './card-citation-read.mjs';
import { createChatKeyboard } from './chat-keyboard.mjs';
import { icon } from './desktop-icons.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const composerWrites = new Map();
const EMOJI = ['👍','❤️','🙏','🙂','😊','🎉','🤔','👀','✨','💡','✅','🧠'];
function iconControl(control,name,label){
  if(label){control.title=label;control.setAttribute('aria-label',label);}
  control.classList.add('conversation-icon-control');
  control.innerHTML=icon(name,17);
  return control;
}
const copy = value => structuredClone(value);
const problem = (code,message) => Object.assign(new Error(message), { code });
const textOf = message => String(message.text ?? message.content ?? '');
const authorOf = message => message.role === 'assistant' ? message.agent_name || (message.agent_id && message.agent_id !== 'tormie' ? 'Agent' : 'Tormie') : 'You';
function node(tag, text, className) {
  const result = document.createElement(tag); if (text !== undefined) result.textContent = text;
  if (className) result.className = className; return result;
}
function button(text, action, className = 'quiet-button') {
  const result = node('button', text, className); result.type = 'button'; result.onclick = action; return result;
}
function normalizedSource(value) {
  const source = { record_id: value?.record_id || value?.recordId || value?.id, version: Number(value?.version), quote: value?.quote ?? value?.text ?? '', purpose: value?.purpose || 'reference' };
  if (!UUID.test(source.record_id || '') || !Number.isInteger(source.version) || source.version < 1 || typeof source.quote !== 'string') throw problem('conversation_source', 'This reference needs an exact original version.');
  for (const key of ['source_hash','coordinate','kind','assets','captured_at']) if (value[key] !== undefined) source[key] = copy(value[key]);
  return source;
}
/** Same account conversation surface for Web and Mac. The host supplies pinned
 * transport, Blob-capable WorkspaceDrafts and sharing. onOriginal receives
 * an exact source object {record_id,version,quote,...}. Opening/referencing never sends a message.
 */
export function createAccountConversation({ root, request, getIdentity, drafts, sharing = {}, onOriginal = () => {}, onSaved = () => {}, onAgentSpace = () => {}, media: suppliedMedia, readPastedImage, target=null, onResolved=()=>{}, onInspect=null, onReviewContext=null, headerActions=null, contextBar=null, chatPage=false, onBack=null, onBackToMain=null, capabilities = {} } = {}) {
  if (!root || typeof request !== 'function' || typeof getIdentity !== 'function') throw new TypeError('Conversation requires a root, account request and identity.');
  drafts ||= new WorkspaceDrafts({ getIdentity });
  let disposed = false, epoch = 0, bound = null, agentID = 'tormie', conversationID = null;
  let messages = [], selected = new Set(), nextCursor = null, cursor = null, loading = 0, sending = false, captureBusy = false;
  let composer = emptyComposer(), saveQueue = Promise.resolve(), requestSerial = 0;
  let status = '', opened = false, restoration = null, tools = null, lastPeerCheck = 0;
  let contacts = [], previousDrafts = [], recoveryNotice = '', previousEditor = null;
  const messageRows = new Map();
  const outgoing = new Map();
  let stagingMessage = null, deliveryRead = 0, deliveryFlights = 0, localHandoff = null;
  const dayFormatter = new Intl.DateTimeFormat(undefined,{year:'numeric',month:'long',day:'numeric'});
  const emptyLabel=()=>contextBar?'No messages yet.':chatPage?(target?.kind==='topic'?'Send a message to start this side chat.':'Write to '+agentName+' to start chatting.'):'Leave a message when you want to talk.';
  const citationRuns = new Map();
  const announcedRunStatuses = new Map();
  const requests = new Set(), urls = new Set(), deliveryURLs = new Set(), runTimers = new Map(), runs = new Map();
  const ui = {};
  const messageMenuEvents = new AbortController();
  const chatKeyboard = createChatKeyboard({ onSend: () => runAction(send)(), canSend: () => !!ui.send && !ui.send.disabled });
  let unbindCaptureInput;
  let agentName = 'Tormie';
  const shared = () => capability('shared_agent_conversation') === true && !target?.draftScope && !target?.cardContext && !target?.prepareTopic;
  const focused = () => capability('focused_card_discussions')===true && !!(target?.conversationID || target?.cardContext) &&
    !target.activateSettings && ['card','topic'].includes(target.kind);
  const draftSuffix = () => (target?.draftAgentID||agentID) + (target?.draftScope ? ':' + target.draftScope : '');
  const draftKey = () => 'account-conversation:' + (shared()?conversationID||'primary':draftSuffix());
  const mediaKey = () => 'account-conversation-media:' + (shared()?conversationID||'primary':draftSuffix());
  const canSend = () => !target?.sourceUnavailable && !!(conversationID || target?.cardContext || target?.prepareTopic);
  const hasContent = (attachments=capture.attachments()) => !!(composer.text.trim() || composer.references.length || attachments.length);
  function updateSend(attachments) {
    updateSendAvailability();
  }
  const ownsItem = item => {
    const body=item.body;
    if(body.conversation_id)return body.conversation_id===conversationID;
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
    onOpenSource: (source,anchor) => { if (current()) { const owner=copy(bound),token=epoch;Promise.resolve().then(()=>{if(current(owner,token))return onOriginal({ ...copy(source), identity: owner },anchor);}).catch(error => { if (current(owner,token)) announce(error.message, true); }); } }
  });
  const capability = name => typeof capabilities === 'function' ? capabilities()?.[name] : capabilities[name];
  const pinnedDrafts = owner => drafts.forIdentity?.(owner) || drafts;
  const selectedContact = () => contacts.find(item => item.id === agentID);
  const remoteSelected = () => (selectedContact()?.location || composer.responder?.location) === 'mac';
  const replyAvailable = () => remoteSelected() ? selectedContact()?.status === 'online' : capability('ai') !== false;
  const activeReply = () => shared() ? [...runs.values()].find(run => (!run.conversation_id || run.conversation_id === conversationID) && !['complete','failed','cancelled','not_requested'].includes(run.status)) : null;
  const askAgent = () => chatPage ? replyAvailable() : !!ui.ask?.checked;
  const wantsReply = ({text, references}) => askAgent() && (!!text.trim() || references.some(source=>source.purpose!=='attachment'));
  const replyBlocksSend = () => chatPage
    ? shared() && wantsReply(composer) && (activeReply() || [...outgoing.values()].some(item=>
      item.body.request_ai && ['queued','sending'].includes(item.status) && !messages.some(message=>message.id===item.id)))
    : activeReply();
  function updateSendAvailability() {
    if (!ui.send) return;
    const replyBlocked=replyBlocksSend();
    ui.send.disabled = sending || chatKeyboard.composing || ui.input.disabled || ui.fields?.disabled || !canSend() || !hasContent() || captureBusy || replyBlocked || (remoteSelected() && !replyAvailable());
    if(chatPage){
      const run=activeReply();
      const canStop=!!run&&capability('conversation_run_retry')===true;
      const focused=document.activeElement;
      ui.send.hidden=canStop;
      ui.stop.hidden=!canStop;
      ui.stop.disabled=!!run&&activeRunActions.has(run.id);
      ui.send.title=replyBlocked?'Wait for the current reply':'Send';
      if(canStop&&focused===ui.send)ui.stop.focus({preventScroll:true});
      if(!canStop&&focused===ui.stop)ui.input.focus({preventScroll:true});
    }
  }
  function updateReplyAvailability({restorePreference=true}={}) {
    const available=replyAvailable();
    if(ui.ask){
      const changed=ui.ask.disabled===available;
      ui.ask.disabled=!available;
      if(restorePreference||changed)ui.ask.checked=available && composer.replyPreferences?.[agentID]!==false;
    }
    ui.replyAvailability.textContent = !chatPage&&activeReply() ? 'Waiting for the current reply · your next draft stays here.' : available ? '' : remoteSelected() ? 'This Mac Agent is not available to reply.' : chatPage?'Agent unavailable. Messages can still be saved.':'AI replies unavailable · messages still save';
    ui.replyAvailability.hidden = !ui.replyAvailability.textContent;
    if(contextBar){
      ui.replyAvailability.classList.toggle('discussion-sr-only',!activeReply()&&(!remoteSelected()||available));
      ui.ask.parentElement.title=ui.replyAvailability.textContent||'Ask '+agentName+' to reply';
    }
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
  async function clearAcceptedDraft(attachments, owner, token) {
    for(const original of attachments){
      await capture.remove?.(original.id);
      if(!current(owner,token))return;
    }
    composer={...emptyComposer(),responder:composer.responder,replyPreferences:composer.replyPreferences,pendingRuns:composer.pendingRuns,reactionIntents:composer.reactionIntents,toolDecisions:composer.toolDecisions};
    ui.input.value='';resizeInput();renderContexts();
    if(ui.vision)ui.vision.checked=false;
    await saveDraft();
  }
  async function reconcileAcceptedDraft(owner, token){
    const prepared=composer.prepared;
    if(!chatPage||!UUID.test(prepared?.id||''))return;
    const item=outgoing.get(prepared.id);
    let mediaIDs;
    if(item&&item.key===prepared.key&&ownsItem(item))mediaIDs=item.media.map(original=>original.id);
    else{
      let message=messages.find(value=>value.id===prepared.id);
      if(!message){
        try{message=(await call('/messages/'+prepared.id+'/inspection',{},owner,token)).message;}
        catch{return;}
      }
      if(message?.role!=='user'||message.conversation_id!==conversationID)return;
      mediaIDs=prepared.mediaIDs||[];
    }
    if(!current(owner,token))return;
    const included=new Set(mediaIDs);
    await clearAcceptedDraft(capture.attachments().filter(original=>included.has(original.id)),owner,token);
  }
  function announce(text,error=false,{quiet=false}={}) {
    status=text;
    if(ui.status){
      ui.status.textContent=text;
      ui.status.dataset.error=String(error);
      if(contextBar||chatPage)ui.status.classList.toggle('discussion-sr-only',quiet);
    }
  }
  function runAction(action) { return async event => { try { await action(event); } catch (error) { if (!disposed && current()) announce(error.message || 'This action did not finish. Your draft is retained.', true); } }; }
  function saveDraft() {
    const owner = bound, key = draftKey(), snapshot = copy(composer), token = epoch;
    const writeKey = JSON.stringify([owner?.origin,owner?.userId,owner?.workspaceKey,key]);
    const previous = composerWrites.get(writeKey) || saveQueue;
    const task = previous.catch(()=>{}).then(async()=>{
      if (!owner) throw problem('conversation_identity','Sign in before keeping a conversation draft.');
      // A captured-owner store is local retention only, never network authority.
      await pinnedDrafts(owner).save(key, snapshot);
      if (current(owner,token)) return true;
    });
    saveQueue = task; composerWrites.set(writeKey,task);task.finally(()=>{if(composerWrites.get(writeKey)===task)composerWrites.delete(writeKey);}).catch(()=>{});return task;
  }
  function resizeInput() {
    if(!ui.input)return;
    ui.input.style.height='auto';
    // A container can be widthless during mounting; wrapped placeholder text
    // must not turn an empty composer into a permanently tall input.
    const minimum=chatPage?42:44;
    const limit=chatPage?Math.min(200,innerHeight*.28):Math.min(180,innerHeight*.24);
    const height=ui.input.value?Math.min(ui.input.scrollHeight,Math.max(minimum,limit)):minimum;
    ui.input.style.height=height+'px';
  }
  function edited() {
    if(stagingMessage?.retryDraft){stagingMessage=null;renderMessages();}
    updateSend();resizeInput();composer.prepared = null;
    saveDraft().then(()=>{ if(current()) announce('Draft kept on this device · not sent.',false,{quiet:true}); }).catch(error=>{if(current())announce(error.message,true);});
  }
  async function call(path, options = {}, owner = bound, token = epoch) {
    if (!current(owner,token)) throw problem('conversation_identity','The account changed. Reopen this conversation.');
    const controller = new AbortController(); requests.add(controller);
    const signal = options.signal ? AbortSignal.any([controller.signal, options.signal]) : controller.signal;
    try {
      const result = await request(path,{...options,signal,expectedUserID:owner.userId,expectedOrigin:owner.origin,expectedGeneration:owner.generation,identity:copy(owner)});
      if (!current(owner,token)) { resetForIdentity(); throw problem('conversation_identity','The account changed. Previous results were hidden.'); }
      return result;
    } finally { requests.delete(controller); }
  }
  function clearWork() {
    closePreviousDraft(false);
    for (const entry of messageRows.values()) for (const url of entry.downloads||[]) URL.revokeObjectURL(url);
    messageRows.clear();
    outgoing.clear();stagingMessage=null;deliveryRead++;deliveryFlights=0;localHandoff=null;
    citations.reset();citationRuns.clear();
    tools?.dispose();tools=null;ui.tools?.replaceChildren();
    for (const controller of requests) controller.abort(); requests.clear();
    for (const timer of runTimers.values()) clearTimeout(timer); runTimers.clear(); runs.clear();supersededRuns.clear();announcedRunStatuses.clear();ui.partials?.replaceChildren();
    ui.runAnnouncement?.replaceChildren();
    ui.deliveryAnnouncement?.replaceChildren();
    for (const url of urls) URL.revokeObjectURL(url); urls.clear();for(const url of deliveryURLs)URL.revokeObjectURL(url);deliveryURLs.clear();
  }
  function resetForIdentity() {
    const next = workspaceIdentity(getIdentity());
    if (identityKey(next) === identityKey(bound)) return false;
    epoch++; clearWork(); bound = next; agentID='tormie';agentName='Tormie';contacts=[];previousDrafts=[];recoveryNotice=''; messages = []; selected.clear(); composer = emptyComposer(); conversationID = null; nextCursor = cursor = null; sending = false; chatKeyboard.reset(); loading = 0; restoration = null;
    capture.refreshIdentity?.();
    if (ui.input) { updateAgentIdentity();renderDraftRecovery();if(ui.vision)ui.vision.checked=false;ui.emoji.hidden=true;ui.fields.disabled=false;ui.input.value = '';ui.attachments.open=false;resizeInput(); ui.input.disabled = false; renderMessages(); renderContexts(); renderDelivery([]); announce(next ? 'Open this account’s conversation.' : 'Sign in to open your conversation.'); }
    return true;
  }
  const makeCapture = () => createCaptureMedia({ request, getIdentity, drafts, readPastedImage, draftKey: mediaKey(),deferTranscription:capability('voice_jobs')===true, exportFile:sharing?.exportFile, liveCaptions: capability('liveCaptions') || null, onChange: (items, details = {}) => { captureBusy = !!(details.recording || details.pendingPermission || details.pendingPaste); updateSendAvailability(); if(ui.attachmentsLabel){
      const label=details.pendingPaste?'Reading image…':captureBusy?'Recording…':items.length?'Attachments ('+items.length+')':'Attachments';
      if(contextBar||chatPage){ui.attachmentsLabel.setAttribute('aria-label',label);ui.attachmentsLabel.title=label;ui.attachmentsLabel.toggleAttribute('data-active',captureBusy||items.length>0);}
      else ui.attachmentsLabel.textContent=label;
    }if(ui.attachments&&(captureBusy||items.length))ui.attachments.open=true; }, onError: error => announce(error.message,true) });
  let capture = suppliedMedia || makeCapture();
  function mountCapture() { unbindCaptureInput?.(); capture.mount(ui.media); unbindCaptureInput = capture.bindInput?.(ui.form); }
  const delivery = WorkspaceDelivery({ drafts, request, getIdentity, supportsTypedReplies:()=>capability('typed_replies')===true, onChange: event => {
    if (!current()) return;
    if (event.type === 'saved') {
      try { onSaved(event.receipt, event.item); } catch {}
      if (event.item.kind === 'message' && ownsItem(event.item)) {
        const message = event.receipt.message;
        if (conversationID && message.conversation_id!==conversationID)return;
        if(target)target.activateSettings=false;
        if (!conversationID && target?.cardContext) {if(event.receipt.conversation?.title)ui.title.textContent=event.receipt.conversation.title;conversationID=message.conversation_id;target.conversationID=conversationID;target.revision=event.receipt.conversation?.context_revision||1;bindTools();onResolved(event.receipt.conversation||{id:conversationID});}
        if (message?.conversation_id === conversationID) { requestSerial++; outgoing.delete(message.id);messages = [...messages.filter(m=>m.id!==message.id),message]; renderMessages(); }
        const run = event.receipt.run;
        if (run?.id && !['not_requested','complete'].includes(run.status)) {
          if (!composer.pendingRuns.some(item=>item.id===run.id)) composer.pendingRuns.push({id:run.id,conversationID});
          saveDraft().catch(error=>announce(error.message,true)); watchRun(run);
        }
        if(chatPage)ui.deliveryAnnouncement.textContent='Message sent.';
        else announce('Message saved to your account.');
      }
    }
    if (event.type === 'originalSaved') { try { onSaved(event.receipt,event.item); } catch {} }
    if (event.item?.kind==='message' && visibleItem(event.item)) {
      if(chatPage && ['queued','failed','withdrawn'].includes(event.type)){
        outgoing.set(event.item.id,event.item);renderMessages();updateSendAvailability();
        if(event.type==='failed')ui.deliveryAnnouncement.textContent='Message could not be sent. Retry is available on the message.';
      }else if (!chatPage&&event.type==='failed')announce(event.item.error?.message || 'Saved on this device. Delivery did not finish.',true);
    }
    refreshDelivery().catch(error=>{if(current())announce(error.message,true);});
  } });
  async function recoverPreviousDrafts(owner, token) {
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
    recoveryNotice=copyFailed?'The previous draft could not be copied. Open Previous drafts to recover it.':marker.adopted?'Recovered your previous primary draft on this device.':'';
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
      if(value!==null||media?.attachments?.length)previousDrafts.push({id,name:contacts.find(item=>item.id===id)?.name||(id==='tormie'?'Tormie':'Agent '+(previousDrafts.length+1))});
    }
    renderDraftRecovery();
  }
  function renderDraftRecovery(){
    ui.recovery.replaceChildren();ui.recovery.hidden=!!previousEditor||(!recoveryNotice&&!previousDrafts.length);
    if(recoveryNotice)ui.recovery.append(node('p',recoveryNotice));
    if(previousDrafts.length){const details=node('details');details.append(node('summary','Previous drafts'),node('p','Kept separately on this device. Opening a draft does not send it.'));for(const item of previousDrafts)details.append(button('Open previous draft with '+item.name,runAction(()=>openPreviousDraft(item))));ui.recovery.append(details);}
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
    const back=button('Back to shared conversation',runAction(async()=>{await previousEditor?.controller.prepareClose();closePreviousDraft();}));host.append(back,node('p','Previous '+item.name+' draft · kept separately','conversation-previous-draft-label'));
    const mount=node('section');host.append(mount);root.append(host);
    const controller=createAccountConversation({root:mount,request,getIdentity,drafts,readPastedImage,sharing,onOriginal,onSaved,onAgentSpace:()=>announce('Return to the shared conversation to open Agent settings.'),capabilities:{...(typeof capabilities==='function'?capabilities():capabilities),shared_agent_conversation:false}});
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
      if(row.getBoundingClientRect().top<bottom)break;
      if(row.dataset.messageId)below++;
    }
    const label=below?`${below} below`:'Latest messages';
    if(ui.jumpLabel.textContent!==label)ui.jumpLabel.textContent=label;
  }
  async function jumpToLatest(){
    const owner=bound,token=epoch;
    if(cursor)await loadMessages(null);
    if(!current(owner,token)||cursor)return;
    ui.scroller.scrollTop=ui.scroller.scrollHeight;
    ui.scroller.focus({preventScroll:true});updateJumpToLatest();
  }
  function mount() {
    root.replaceChildren(); root.classList.add('account-conversation'); root.setAttribute('aria-label','Account conversation');
    const heading = node('header',undefined,'account-conversation-heading');
    ui.avatar = button('T',runAction(()=>onAgentSpace({agentID})), 'conversation-agent-avatar');ui.avatar.setAttribute('aria-label','Open Tormie Agent space');ui.avatar.title='Agent settings';
    if(onBack||onBackToMain){
      const label=onBackToMain?'Back to main chat':contextBar?'Back to note':'Back to notes';
      const back=button(label,runAction(onBackToMain||onBack),'conversation-back');
      back.setAttribute('aria-label',label);back.title=label;back.innerHTML=icon('left',18);
      if(contextBar)back.classList.add('conversation-icon-control');
      heading.append(back);
    }
    ui.title = node('h2','With Tormie');
    const headerControls=node('div',undefined,'account-conversation-actions');
    if(headerActions)headerControls.append(headerActions);
    const refreshButton=button('Refresh',runAction(refresh));
    if(!contextBar)headerControls.append(refreshButton);
    if(chatPage)iconControl(refreshButton,'refresh','Refresh');
    if(chatPage){
      const identity=node('div',undefined,'chat-identity');
      identity.append(ui.title,node('span',!target?.kind||['daily','primary'].includes(target.kind)?'Main chat':'Side chat'));
      heading.append(ui.avatar,identity,headerControls);
    }else if(contextBar){
      const identity=node('div',undefined,'discussion-identity');
      ui.agentName=node('span','Tormie');
      identity.append(ui.agentName,ui.title);
      heading.append(ui.avatar,identity,headerControls);
    }else heading.append(ui.avatar,ui.title,headerControls);
    ui.selectBar = node('div',undefined,'conversation-selection');
    ui.selectionCount = node('span','No messages selected');
    ui.copy = button('Copy selected',runAction(copySelected)); ui.share = button('Share selected',runAction(shareSelected));
    ui.selectBar.append(ui.selectionCount,ui.copy,ui.share,button('Clear selection',()=>{selected.clear();renderMessages();}));
    ui.scroller = node('div',undefined,'message-scroller'); ui.scroller.setAttribute('aria-label','Conversation messages');
    ui.paging = node('div',undefined,'conversation-pages');
    ui.list = node('div',undefined,'conversation-messages'); ui.list.dataset.accountMessages = '';
    ui.partials = node('div',undefined,'conversation-partials'); ui.partials.setAttribute('aria-live','polite');
    ui.tools=node('section',undefined,'conversation-tools');ui.tools.setAttribute('aria-label','Connected service activity');ui.scroller.append(ui.paging,ui.list,ui.partials,ui.tools);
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
    },{signal:messageMenuEvents.signal});
    ui.delivery = node('section',undefined,'conversation-delivery'); ui.delivery.setAttribute('aria-label','Pending delivery');
    if(chatPage){
      ui.deliveryAnnouncement=node('span',undefined,'discussion-sr-only');
      ui.deliveryAnnouncement.setAttribute('role','status');ui.scroller.append(ui.deliveryAnnouncement);
    }
    ui.recovery = node('section',undefined,'conversation-draft-recovery');ui.recovery.hidden=true;
    ui.form = node('form',undefined,'conversation-composer');
    ui.contexts = node('div',undefined,'conversation-contexts');
    const label = node('label','Message','conversation-input-label'); const inputID = 'conversation-'+crypto.randomUUID(); label.htmlFor = inputID;
    ui.input = node('textarea'); ui.input.id = inputID; ui.input.rows = 1; ui.input.name = 'message'; ui.input.placeholder = 'Write to Tormie…';
    ui.input.setAttribute('aria-keyshortcuts','Enter Meta+Enter Control+Enter');ui.input.title='Enter to send. Shift+Enter for a new line.';
    ui.input.addEventListener('input',()=>{if(!current()){resetForIdentity();return;}composer.text=ui.input.value;if(!composer.text.trim())delete composer.noteResearch;edited();});
    ui.input.addEventListener('compositionstart',()=>{chatKeyboard.compositionStart();updateSend();});
    ui.input.addEventListener('compositionend',event=>{chatKeyboard.compositionEnd(event);updateSend();});
    ui.input.addEventListener('keydown',chatKeyboard.keyDown);
    ui.attachments=node('details',undefined,'conversation-attachments');ui.attachmentsLabel=node('summary','Attachments');
    if(contextBar||chatPage)iconControl(ui.attachmentsLabel,'paperclip','Attachments');
    const attachmentPanel=node('div',undefined,'conversation-attachment-panel');
    ui.media = node('div',undefined,'conversation-media');attachmentPanel.append(ui.media);ui.attachments.append(ui.attachmentsLabel,attachmentPanel);mountCapture();
    const options = node('div',undefined,'conversation-send-options');
    if(!chatPage){
      const askLabel = node('label'); ui.ask = node('input'); ui.ask.type='checkbox'; ui.ask.checked = capability('ai') !== false;
      ui.askText=document.createTextNode(contextBar?'AI reply':'Ask Tormie to reply');
      askLabel.append(ui.ask,ui.askText); options.append(askLabel);
      ui.ask.addEventListener('change',()=>{if(!current())return;composer.replyPreferences||={};composer.replyPreferences[agentID]=ui.ask.checked;composer.prepared=null;edited();});
    }
    ui.replyAvailability=node('small',undefined,contextBar?'discussion-reply-availability':undefined);
    if(contextBar){
      ui.replyAvailability.id=inputID+'-reply-status';
      ui.ask.setAttribute('aria-describedby',ui.replyAvailability.id);
    }else options.append(ui.replyAvailability);
    if(capability('vision')){const visionLabel=node('label',undefined,'conversation-vision-option');ui.vision=node('input');ui.vision.type='checkbox';visionLabel.append(ui.vision,document.createTextNode('Let Tormie inspect these attached images'));ui.media.after(visionLabel);}
    const actions = node('div',undefined,'conversation-composer-actions');
    ui.emojiToggle=button('Emoji',()=>{if(current())ui.emoji.hidden=!ui.emoji.hidden;});
    if(contextBar||chatPage)iconControl(ui.emojiToggle,'smile','Emoji');
    ui.emoji = node('div',undefined,'conversation-emoji');ui.emoji.hidden=true;ui.emoji.setAttribute('aria-label','Insert emoji');
    for(const emoji of EMOJI)ui.emoji.append(button(emoji,()=>insertEmoji(emoji)));
    ui.send = node('button','Send','solid-button');ui.send.type='submit';ui.send.disabled=true;
    if(contextBar||chatPage)iconControl(ui.send,chatPage?'upArrow':'send','Send');
    actions.append(ui.attachments,ui.emojiToggle,options,ui.send);
    if(chatPage){
      ui.stop=iconControl(button('',runAction(async()=>{
        const run=activeReply();
        if(run)await changeRun(run,'cancel');
      }),'solid-button'),'stop','Stop reply');
      ui.stop.hidden=true;actions.append(ui.stop);
    }
    ui.status=node('p','', 'conversation-status');ui.status.setAttribute('role','status');
    ui.fields=node('fieldset',undefined,'conversation-fields');ui.fields.append(ui.contexts,label,ui.input,actions,ui.emoji);ui.form.append(ui.fields,...(contextBar?[ui.replyAvailability]:[]),ui.status);
    ui.form.addEventListener('submit',event=>{event.preventDefault();runAction(send)();});
    if(chatPage){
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
      ui.jumpToLatest.setAttribute('aria-label','Jump to latest');
      ui.jumpToLatest.setAttribute('aria-keyshortcuts','Meta+ArrowDown Control+End');
      ui.jumpToLatest.title='Jump to latest messages';
      ui.jumpToLatest.innerHTML=icon('downArrow',16);
      ui.jumpLabel=node('span','Latest messages');ui.jumpToLatest.append(ui.jumpLabel);
      ui.jumpToLatest.hidden=true;ui.scroller.tabIndex=0;
      ui.scroller.addEventListener('keydown',event=>{
        const shortcut=(event.metaKey&&event.key==='ArrowDown')||(event.ctrlKey&&event.key==='End');
        if(event.target!==ui.scroller||!shortcut||event.altKey||event.shiftKey||event.isComposing)return;
        event.preventDefault();void runAction(jumpToLatest)();
      });
      ui.runAnnouncement=node('div',undefined,'discussion-sr-only');
      ui.runAnnouncement.setAttribute('role','status');
      history.append(ui.scroller,ui.jumpToLatest,ui.runAnnouncement);
    }
    root.append(heading,...(contextBar?[contextBar]:[]),ui.selectBar,history,...(chatPage?[]:[ui.delivery]),ui.recovery,ui.form);renderMessages();renderContexts();resizeInput();updateReplyAvailability();
  }
  function renderContexts() {
    updateSend();ui.contexts.replaceChildren();
    if(composer.reply){const reply=node('section',undefined,'conversation-reply-context');reply.append(node('strong','Reply to '+composer.reply.author),node('blockquote',composer.reply.quote),button('Remove reply',()=>{composer.reply=null;renderContexts();edited();}));ui.contexts.append(reply);}
    for(const source of composer.references){const context=node('section',undefined,'conversation-reference');context.append(node('small','Unsent reference'),sourceButton(source),button('Remove reference',()=>{composer.references=composer.references.filter(item=>item!==source);renderContexts();edited();}));ui.contexts.append(context);}
  }
  function sourceButton(source,{compact=false}={}) {
    const label = `${source.coordinate==='derived_transcript'?'Derived transcript':'Original'} · version ${source.version}`;
    const open = button(label,runAction(async()=>{if(current())await onOriginal(copy(source),open);}),'sent-source');
    open.dataset.sourceRecord=source.record_id;open.dataset.sourceVersion=String(source.version);
    if(compact){
      open.classList.add('discussion-inline-source');
      open.title=source.quote?.trim().split('\n',1)[0].slice(0,140)||label;
      open.setAttribute('aria-description',label);
      open.innerHTML=icon('file',13);
      open.append((source.coordinate==='derived_transcript'?'Transcript':'Note')+' · v'+source.version);
    }else if(source.quote)open.append(node('span',source.quote,'sent-source-excerpt'));
    return open;
  }
  function renderSources(container, sources, memory = false) {
    if(!sources?.length)return;
    const source=sources[0];
    if(contextBar&&!memory&&sources.length===1&&source.record_id&&source.version&&!source.assets?.length){
      container.append(sourceButton(source,{compact:true}));return;
    }
    const details=node('details',undefined,memory?'message-memory-sources':'message-sources');
    const summary=node('summary',memory?'Memory evidence':'Sources');
    if(contextBar||chatPage){
      summary.innerHTML=icon(memory?'book':'link',13);
      summary.append(memory?'Memory':sources.length===1?'1 source':sources.length+' sources');
    }
    details.append(summary);
    if(memory)details.append(node('p','Curated Memory is a later interpretation. Its original sources remain separate.','secondary'));
    for(const source of sources){if(source.record_id&&source.version){const section=node('section',undefined,'message-source');section.append(sourceButton(source));
      for(const asset of source.assets||[]){const attachment=node('div',undefined,'chat-original');attachment.append(node('span',asset.filename||'Original attachment'),button('Open original '+(asset.filename||'attachment'),runAction(()=>openAsset(asset,attachment))));section.append(attachment);}
      details.append(section);
    }else if(source.sources){details.append(node('p',source.text||source.title||'Memory interpretation'));renderSources(details,source.sources);}}
    container.append(details);
  }
  function originalDownload(blob,filename,label='Download original',scopeURLs=urls){
    const owner=bound,token=epoch;
    if(sharing?.exportFile)return button(label,runAction(async()=>{if(!current(owner,token))return;await sharing.exportFile({blob,filename,isCurrent:()=>current(owner,token)});}));
    const url=URL.createObjectURL(blob);scopeURLs.add(url);const download=node('a',label);download.href=url;download.download=filename;return download;
  }
  async function openAsset(asset,container) {
    if(!UUID.test(asset.id||''))throw problem('conversation_asset','This original file is unavailable.');
    const owner=bound, token=epoch;
    const preview=capability('image_previews')&&supportsImagePreview(asset.mime_type);
    const response=await call('/assets/'+asset.id+(preview?'/preview?size=1600':''),{responseType:'blob'},owner,token);const blob=response instanceof Blob?response:response?.blob;
    if(!(blob instanceof Blob))throw problem('conversation_asset','The original bytes did not load. Try opening the original record.');
    if(!current(owner,token))return;
    const url=URL.createObjectURL(blob);urls.add(url);
    const mime=String(asset.mime_type||blob.type);
    if(/^image\/(png|jpeg|gif|webp)$/.test(mime)){const image=node('img');image.src=url;image.alt='Original image';container.append(image);}
    else if(mime.startsWith('audio/')||mime.startsWith('video/')){const player=node(mime.startsWith('audio/')?'audio':'video');player.controls=true;player.preload='none';player.src=url;player.setAttribute('aria-label','Original '+(mime.startsWith('audio/')?'audio':'video'));container.append(player);}
    if(preview)container.append(button('Download original',runAction(async()=>{
      const result=await call('/assets/'+asset.id,{responseType:'blob'},owner,token),original=result instanceof Blob?result:result?.blob;
      if(!current(owner,token))return;if(!(original instanceof Blob))throw problem('conversation_asset','The original bytes did not load.');
      if(sharing?.exportFile)await sharing.exportFile({blob:original,filename:asset.filename||'original',isCurrent:()=>current(owner,token)});
      else{const link=originalDownload(original,asset.filename||'original');link.click();}
    })));
    else container.append(originalDownload(blob,asset.filename||'original'));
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
  function renderMessages() {
    const scroller=ui.scroller,atBottom=scroller.scrollHeight-scroller.clientHeight-scroller.scrollTop<64;
    const top=scroller.getBoundingClientRect().top,anchor=[...ui.list.children].find(row=>row.dataset.messageId&&row.getBoundingClientRect().bottom>top);
    const anchorID=anchor?.dataset.messageId,anchorTop=anchor?.getBoundingClientRect().top;
    const ordered=[];ui.paging.replaceChildren();
    if(nextCursor)ui.paging.append(button('Earlier messages',runAction(()=>loadMessages(nextCursor))));
    if(cursor)ui.paging.append(button('Latest messages',runAction(()=>loadMessages(null))));
    const visible=new Set(messages.map(message=>message.id));selected=new Set([...selected].filter(id=>visible.has(id)));
    const pending=chatPage?[...outgoing.values(),...(stagingMessage&&!outgoing.has(stagingMessage.id)?[stagingMessage]:[])].filter(item=>!visible.has(item.id)):[];
    const pendingIDs=new Set(pending.map(item=>item.id));
    if(!visible.size&&!pending.length)ordered.push(node('p',loading?'Loading conversation…':emptyLabel(),'conversation-empty'));
    for(const [id,entry] of messageRows)if(!visible.has(id)&&!pendingIDs.has(id)){
      for(const url of entry.downloads||[])URL.revokeObjectURL(url);
      messageRows.delete(id);
    }
    let previousDay=null,previousMessage=null;
    const retainedDays=chatPage?new Map([...ui.list.querySelectorAll('.chat-date')].map(row=>[row.dataset.day,row])):null;
    const timeline=[...messages,...pending.map(item=>({id:item.id,role:'user',created_at:item.createdAt,deliveryItem:item}))];
    for(const message of timeline){
      const date=chatPage&&message.created_at?new Date(message.created_at):null;
      const day=date&&Number.isFinite(date.valueOf())?dayFormatter.format(date):null;
      if(day&&day!==previousDay){
        const separator=retainedDays.get(day)||node('div',day,'chat-date');retainedDays.delete(day);separator.dataset.day=day;ordered.push(separator);
      }
      const continuation=chatPage&&message.role==='assistant'&&previousMessage?.role==='assistant'&&day===previousDay&&
        (message.agent_id||authorOf(message))===(previousMessage.agent_id||authorOf(previousMessage));
      previousDay=day;previousMessage=message;
      if(message.deliveryItem){ordered.push(renderOutgoing(message.deliveryItem));continue;}
      const run=[...citationRuns.values()].find(item=>item.message_id===message.id);
      const trustedSources=sourcesFor(message,run);
      const signature=JSON.stringify([message,trustedSources]),retained=messageRows.get(message.id);
      if(retained?.signature===signature){retained.row.classList.toggle('is-continuation',continuation);retained.row.querySelector('input[type="checkbox"]').checked=selected.has(message.id);ordered.push(retained.row);continue;}
      const row=retained?.outgoing?retained.row:node('article',undefined,'message '+(message.role==='assistant'?'assistant':'user'));
      if(retained?.outgoing){
        for(const url of retained.downloads)URL.revokeObjectURL(url);
        row.replaceChildren();delete row.dataset.deliveryState;
      }
      row.dataset.messageId=message.id;
      if(continuation)row.classList.add('is-continuation');
      const byline=node('div',undefined,'conversation-byline');
      if(chatPage)row.setAttribute('aria-label',message.role==='assistant'?'Reply from '+authorOf(message):'Your message');
      else byline.append(node('strong',authorOf(message)+(message.role==='assistant'?' · AI':''),'author'));
      const menu=node('details',undefined,'conversation-message-menu'),more=node('summary');more.innerHTML=icon('more',15);more.setAttribute('aria-label','Message actions for '+authorOf(message));menu.append(more);byline.append(menu);
      const closeMenu=()=>{menu.open=false;more.focus({preventScroll:true});};
      menu.addEventListener('keydown',event=>{if(event.key==='Escape'&&menu.open){event.preventDefault();event.stopPropagation();closeMenu();}});
      const check=node('input');check.type='checkbox';check.checked=selected.has(message.id);check.setAttribute('aria-label','Select message by '+authorOf(message));check.onchange=()=>{if(!current())return;if(check.checked)selected.add(message.id);else selected.delete(message.id);closeMenu();renderSelection();};
      const body=node('div',undefined,'message-body');body.innerHTML=markdown(textOf(message),{preserveLineBreaks:message.role!=='assistant',sources:trustedSources});
      row.append(byline);if(message.reply_to?.quote)row.append(node('blockquote',message.reply_to.quote));row.append(body);renderSources(row,message.sources||message.references);renderSources(row,message.memory_sources,true);
      if(message.status==='failed')row.append(node('p','The reply did not finish. Your message was saved.','inline-error'));
      const reactions=node('div',undefined,'conversation-reactions');
      for(const reaction of message.reactions||[]){
        const label=(reaction.actor==='user'?'You':'Tormie')+' reacted '+reaction.emoji;
        const badge=node('span',chatPage?reaction.emoji:label);
        if(chatPage){badge.setAttribute('role','img');badge.setAttribute('aria-label',label);badge.title=label;}
        reactions.append(badge);
      }
      row.append(reactions);
      const actions=node('div',undefined,'conversation-message-actions');
      const palette=node('div',undefined,'conversation-reaction-palette');palette.hidden=true;palette.setAttribute('aria-label','Choose a reaction');
      const menuButton=(label,symbol,action)=>{
        const control=button('',action,'conversation-message-action');
        control.innerHTML=icon(symbol,16);control.append(label);return control;
      };
      const perform=action=>runAction(()=>{closeMenu();return action();});
      if(onInspect&&message.role==='assistant')actions.append(menuButton('Read result','book',perform(()=>onInspect(message))));
      actions.append(
        menuButton('Reply','reply',perform(async()=>{
          if(!current()||sending)return;
          const fresh=messages.find(item=>item.id===message.id);
          const quote=replyExcerpt(textOf(fresh)||'Attached original');
          if(!UUID.test(message.id)||!quote)return;
          composer.reply={messageID:message.id,quote,author:authorOf(fresh)};composer.prepared=null;
          await saveDraft();if(current()){renderContexts();ui.input.focus();}
        })),
        menuButton('Copy','copy',perform(()=>copyMessages([message]))),
        menuButton('Share','share',perform(()=>shareMessages([message])))
      );
      const reactButton=menuButton('React','smile',()=>{
        if(!current())return;
        palette.hidden=!palette.hidden;
        reactButton.setAttribute('aria-expanded',String(!palette.hidden));
        positionMessageMenu(menu);
      });
      if(capability('message_reactions')!==false){
        reactButton.setAttribute('aria-expanded','false');
        for(const emoji of EMOJI){const pick=button(emoji,perform(()=>react(message.id,emoji)));pick.setAttribute('aria-label','React '+emoji);palette.append(pick);}
        palette.append(button('Remove reaction',perform(()=>react(message.id,null))));
        actions.append(reactButton,palette);
      }
      const selectLabel=node('label',undefined,'conversation-message-action');
      selectLabel.append(check,document.createTextNode('Select message'));actions.append(node('hr'),selectLabel);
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
      if(chatPage&&message.role==='user')row.append(node('div',undefined,'chat-turn-status'));
      ordered.push(row);messageRows.set(message.id,{signature,row});
    }
    // Leave unchanged rows attached: moving an audio element interrupts playback.
    const desired=new Set(ordered);for(const row of [...ui.list.childNodes])if(!desired.has(row))row.remove();
    let child=ui.list.firstChild;
    for(const row of ordered){if(row===child)child=child.nextSibling;else ui.list.insertBefore(row,child);}
    while(child){const next=child.nextSibling;child.remove();child=next;}
    if(atBottom)scroller.scrollTop=scroller.scrollHeight;
    else if(anchorID){const retained=messageRows.get(anchorID)?.row;if(retained?.isConnected)scroller.scrollTop+=retained.getBoundingClientRect().top-anchorTop;}
    renderSelection();
    updateJumpToLatest();
    citations.reconcile();
  }
  function renderSelection(){ui.selectBar.hidden=!selected.size;ui.selectionCount.textContent=selected.size?`${selected.size} selected`:'No messages selected';ui.copy.disabled=ui.share.disabled=!selected.size;}
  async function copyMessages(items){if(!current())return;const value=items.map(message=>authorOf(message)+':\n'+textOf(message)).join('\n\n');try{await navigator.clipboard.writeText(value);if(current())announce('Selected words copied.');}catch{throw problem('conversation_copy','Copy did not finish. Select the visible message text and copy it.');}}
  const selectedMessages=()=>messages.filter(message=>selected.has(message.id));
  const copySelected=()=>copyMessages(selectedMessages());
  async function shareMessages(items){if(!current())return;if(!sharing.shareMessages)throw problem('conversation_share','Sharing is unavailable in this window.');const only=items.map(message=>Object.fromEntries(['id','role','text','created_at','agent_id','agent_name'].filter(key=>message[key]!==undefined).map(key=>[key,copy(message[key])])));await sharing.shareMessages(only,new Set(only.map(message=>message.id)));}
  const shareSelected=()=>shareMessages(selectedMessages());
  async function react(id,emoji){
    const owner=bound,token=epoch;if(!current(owner,token))return;
    composer.reactionIntents ||= {};
    if(!composer.reactionIntents[id]||composer.reactionIntents[id].emoji!==emoji)composer.reactionIntents[id]={emoji,key:crypto.randomUUID()};
    const intent=copy(composer.reactionIntents[id]);await saveDraft();if(!current(owner,token))return;
    const result=await call('/messages/'+id+'/reaction',{method:'PUT',body:{emoji},idempotencyKey:intent.key},owner,token);
    if(current(owner,token)&&result.message?.id===id){
      messages=messages.map(message=>message.id===id&&Number(message.reaction_version||0)<=Number(result.message.reaction_version||0)?result.message:message);
      if(composer.reactionIntents[id]?.key===intent.key)delete composer.reactionIntents[id];await saveDraft();if(current(owner,token))renderMessages();
    }
  }
  function insertEmoji(emoji){if(!current()||sending)return;const input=ui.input;const start=input.selectionStart,end=input.selectionEnd;input.setRangeText(emoji,start,end,'end');composer.text=input.value;edited();input.focus();ui.emoji.hidden=true;}
  async function loadMessages(pageCursor = cursor,{quiet=false}={}){
    const owner=bound,token=epoch,serial=++requestSerial;loading++;if(!quiet)announce('Loading conversation…');
    try{const params=new URLSearchParams({conversation_id:conversationID,limit:'50'});if(pageCursor)params.set('cursor',pageCursor);const result=await call('/messages?'+params,{},owner,token);if(!current(owner,token)||serial!==requestSerial)return;
      if(result.conversation_id&&result.conversation_id!==conversationID)throw problem('conversation_scope','The service returned a different conversation. Try again.');
      tools?.replace(result.runs||[]);citationRuns.clear();for(const run of result.runs||[])citationRuns.set(run.id,run);messages=(result.messages||[]).slice(-50);cursor=pageCursor;nextCursor=result.next_cursor||null;renderMessages();if(!quiet)announce('');
      const pageRuns=result.runs||[];
      for(const run of pageRuns)retireRun(run.retry_of);
      for(const run of pageRuns){
        if(!run.id || supersededRuns.has(run.id))continue;
        if(!['complete','failed','cancelled'].includes(run.status))watchRun(run);
        else if(run.kind==='conversation'&&['failed','cancelled'].includes(run.status))runs.set(run.id,run);
      }
      renderPartials();
    }catch(error){if(!quiet&&current(owner,token)){announce('Conversation did not load. Your draft is kept. '+(error.message||''),true);ui.paging.append(button('Try messages again',runAction(()=>loadMessages(pageCursor))));}}
    finally{if(current(owner,token)){loading=Math.max(0,loading-1);const empty=ui.list.querySelector('.conversation-empty');if(empty)empty.textContent=loading?'Loading conversation…':emptyLabel();}}
  }
  async function refreshDelivery(){
    const owner=bound,token=epoch,read=++deliveryRead;
    const items=await delivery.list();
    if(current(owner,token)&&read===deliveryRead)renderDelivery(items);
  }
  async function flushChatDelivery(retryID){
    const owner=bound,token=epoch;
    deliveryFlights++;renderMessages();
    try{
      if(retryID)await delivery.retry(retryID);
      if(current(owner,token))await delivery.flush();
    }
    finally{if(current(owner,token)){deliveryFlights--;await refreshDelivery();}}
  }
  function renderOutgoing(item){
    const failed=item.status==='failed',withdrawn=item.status==='withdrawn';
    const paused=!failed&&!withdrawn&&!deliveryFlights&&stagingMessage?.id!==item.id;
    const state=paused?'paused':failed||withdrawn?item.status:'sending';
    const signature=JSON.stringify([item.body.text,item.body.sources,item.replyQuote,item.media.map(original=>original.filename),state,item.error]);
    const retained=messageRows.get(item.id);
    if(retained?.outgoing&&retained.signature===signature)return retained.row;
    const row=retained?.outgoing?retained.row:node('article',undefined,'message user');
    if(!retained&&stagingMessage?.id===item.id)row.classList.add('chat-message-enter');
    const restoreFocus=row.contains(document.activeElement);
    for(const url of retained?.downloads||[])URL.revokeObjectURL(url);
    const downloads=new Set();
    row.replaceChildren();
    row.dataset.messageId=item.id;
    row.dataset.deliveryState=state;
    row.setAttribute('aria-label',failed?'Message could not be sent':withdrawn?'Message kept on this device':paused?'Message awaiting delivery':'Sending your message');
    if(item.replyQuote)row.append(node('blockquote',item.replyQuote));
    const body=node('div',undefined,'message-body');
    body.innerHTML=markdown(item.body.text,{preserveLineBreaks:true});
    row.append(body);
    renderSources(row,item.body.sources);
    for(const original of item.media)row.append(node('div',original.filename,'chat-outgoing-file'));
    if(failed||withdrawn||paused){
      const status=node('div',undefined,'chat-delivery-status');
      const busy=item.error?.confirmed_non_admission===true;
      status.append(node('span',withdrawn?'Kept on this device':paused?'Send incomplete':'Couldn’t send','chat-delivery-label'));
      let retry;
      if(item.retryDraft)retry=button('Retry',runAction(send));
      else if(withdrawn&&busy)retry=button('Restore draft',runAction(()=>recover(item)));
      else retry=button(withdrawn?'Resume send':'Retry',runAction(()=>flushChatDelivery(paused?undefined:item.id)));
      status.append(retry);
      const details=node('details',undefined,'chat-delivery-details');
      details.append(node('summary','Delivery details'));
      if(item.error?.message){
        const message=busy?'Another reply was in progress. Retry after it finishes.':item.error.code==='ai_consent_required'
          ?'Review AI processing in Settings → Privacy, then retry this message.':item.error.message;
        details.append(node('p',message));
      }
      if(onReviewContext && ['card_context_changed','card_version_choice_required','context_revision_conflict','space_version_conflict'].includes(item.error?.code))
        details.append(button(item.error.code==='space_version_conflict'?'Review updated settings':'Review changed context',runAction(()=>onReviewContext(item))));
      if(failed&&!item.retryDraft)details.append(button('Stop retrying; keep originals',runAction(async()=>{await delivery.withdraw(item.id);await flushChatDelivery();})));
      if(item.body.text)details.append(button('Copy retained words',runAction(()=>copyMessages([{role:'user',text:item.body.text}]))));
      for(const original of item.media)if(original.blob instanceof Blob)details.append(originalDownload(original.blob,original.filename,'Download '+original.filename,downloads));
      status.append(details);row.append(status);
      if(restoreFocus)retry.focus({preventScroll:true});
    }
    else if(restoreFocus){row.tabIndex=-1;row.focus({preventScroll:true});}
    messageRows.set(item.id,{signature,row,outgoing:true,downloads});
    return row;
  }
  function renderDelivery(items){
    const visible=items.filter(item=>item.kind==='message'&&visibleItem(item));
    if(chatPage){
      outgoing.clear();
      for(const item of visible)outgoing.set(item.id,item);
      renderMessages();updateSendAvailability();return;
    }
    for(const url of deliveryURLs)URL.revokeObjectURL(url);deliveryURLs.clear();ui.delivery.replaceChildren();
    for(const item of visible){const row=node('article',undefined,'conversation-pending');row.append(node('strong',item.status==='withdrawn'?'Retained on this device · retries stopped':item.status==='failed'?'Account delivery did not finish':item.status==='sending'?'Delivering · originals retained on this device':'Queued on this device'),node('p',item.body.text||'Original attachment · no generated message'));
      if(item.error)row.append(node('p',item.error.message,'inline-error'));
      if(onReviewContext && ['card_context_changed','card_version_choice_required','context_revision_conflict','space_version_conflict'].includes(item.error?.code))row.append(button(item.error.code==='space_version_conflict'?'Review updated settings':'Review changed context',runAction(()=>onReviewContext(item))));
      if(item.error?.confirmed_non_admission!==true)row.append(button(item.status==='withdrawn'?'Resume unchanged delivery':item.error?.permanent?'Retry unchanged delivery':'Retry delivery',runAction(async()=>{await delivery.retry(item.id);await delivery.flush();})));
      else row.append(node('p','Another reply prevented admission. Review the restored draft before sending again.'));
      if(item.status==='failed')row.append(button('Stop retrying; keep originals',runAction(()=>delivery.withdraw(item.id))));row.append(button('Copy retained words',runAction(()=>copyMessages([{role:'user',text:item.body.text}]))));for(const original of item.media||[]){if(!(original.blob instanceof Blob))continue;row.append(originalDownload(original.blob,original.filename,'Download '+original.filename,deliveryURLs));}ui.delivery.append(row);
    }
  }
  function bindTools(){
    const owner=bound,token=epoch,conversation=conversationID;
    const valid=()=>current(owner,token)&&conversationID===conversation;
    tools=createChatTools({root:ui.tools,isCurrent:valid,
      request:async(path,options)=>{const result=await call(path,options,owner,token);if(result.run?.conversation_id&&result.run.conversation_id!==conversation)throw problem('conversation_scope','This tool decision belongs to a different conversation.');return result;},
      getDecisionKey:async(run,item,approved)=>{
        if(!valid())throw problem('conversation_identity','The account changed. Reopen this tool request.');
        const id=run.id+':'+item.id,argumentsBytes=new TextEncoder().encode(JSON.stringify({connection_id:item.connection_id,service:item.service,tool:item.tool,arguments:item.arguments}));
        const argumentsKey=[...new Uint8Array(await crypto.subtle.digest('SHA-256',argumentsBytes))].map(value=>value.toString(16).padStart(2,'0')).join('');
        if(!valid())throw problem('conversation_identity','The account changed while preparing this decision.');
        composer.toolDecisions ||= {};const intentID=id+':'+approved,prior=composer.toolDecisions[intentID],legacy=composer.toolDecisions[id],opposite=composer.toolDecisions[id+':'+!approved];
        if(approved&&[prior,legacy,opposite].some(value=>value&&value.argumentsKey!==argumentsKey))throw problem('tool_arguments_changed','These tool arguments changed after an earlier decision. Start a new request before allowing it.');
        composer.toolDecisions[intentID] ||= legacy?.approved===approved?legacy:{key:crypto.randomUUID(),approved,argumentsKey};const key=composer.toolDecisions[intentID].key;
        await saveDraft();if(!valid())throw problem('conversation_identity','The account changed before this decision was retained.');return key;
      },
      onOriginal:async source=>{if(valid())await onOriginal({...source,identity:copy(owner)});},
      onRun:async run=>{
        if(!valid())return;
        if(['complete','failed','cancelled'].includes(run.status)){
          clearTimeout(runTimers.get(run.id));runTimers.delete(run.id);if(run.status==='complete')runs.delete(run.id);else runs.set(run.id,run);renderPartials();
          composer.pendingRuns=composer.pendingRuns.filter(item=>item.id!==run.id);await saveDraft();if(valid())await loadMessages(cursor);
        }else watchRun(run);
      }
    });
  }
  const terminalReply=run=>['complete','failed','cancelled'].includes(run.status);
  const retryConnectionMessage='Retry could not connect. Your message is saved.';
  const activeRunActions=new Set(),supersededRuns=new Set();
  function retireRun(id){
    if(!id)return;
    supersededRuns.add(id);clearTimeout(runTimers.get(id));runTimers.delete(id);runs.delete(id);
  }
  async function changeRun(run,action){
    if(!current()||run.conversation_id!==conversationID||activeRunActions.has(run.id))return;
    const owner=bound,token=epoch;
    if(action==='retry'&&status===retryConnectionMessage)announce('');
    activeRunActions.add(run.id);renderPartials();
    try{
      const {run:next}=await call('/runs/'+run.id+'/'+action,{method:'POST',body:{}},owner,token);
      if(!current(owner,token))return;
      if(next?.conversation_id!==conversationID || (action==='retry'?next.retry_of!==run.id:next.id!==run.id))
        throw problem('conversation_scope','The service did not confirm this reply action.');
      requestSerial++;
      if(action==='retry')retireRun(run.id);
      else {clearTimeout(runTimers.get(run.id));runTimers.delete(run.id);runs.delete(run.id);}
      composer.pendingRuns=composer.pendingRuns.filter(item=>item.id!==run.id);
      if(next.status==='complete')await loadMessages(cursor);
      else if(terminalReply(next))runs.set(next.id,next);
      else {
        composer.pendingRuns.push({id:next.id,conversationID});
        watchRun(next);
      }
      await saveDraft();
    }finally{activeRunActions.delete(run.id);if(current(owner,token))renderPartials();}
  }
  function renderPartials(){
    const active=document.activeElement;
    const focusedControl=root.contains(active)&&active.closest('[data-run-id]')?active:null;
    const focusedRun=focusedControl?.closest('[data-run-id]')?.dataset.runId;
    const focusedAction=focusedControl?.dataset.runAction;
    let nextFocus,announcement;
    const scroller=ui.scroller,atBottom=scroller.scrollHeight-scroller.clientHeight-scroller.scrollTop<64;
    updateReplyAvailability({restorePreference:false});ui.partials.replaceChildren();
    if(chatPage)for(const slot of ui.list.querySelectorAll('.chat-turn-status:not(:empty)'))slot.replaceChildren();
    for(const run of runs.values()){
      if(run.conversation_id&&run.conversation_id!==conversationID)continue;
      const terminal=terminalReply(run),working=['pending','running'].includes(run.status);
      const slot=chatPage&&terminal&&messageRows.get(run.trigger_message_id)?.row.querySelector('.chat-turn-status');
      const row=node('article',undefined,'message assistant partial-reply');row.dataset.runId=run.id;
      const retrying=activeRunActions.has(run.id)&&terminal;
      const label={failed:'Reply interrupted. Your message is saved.',awaiting_approval:'Waiting for explicit tool approval',waiting_for_agent:'Waiting for the Agent',cancelled:'Reply cancelled'}[run.status]||'Reply in progress';
      const status=retrying?'Retrying reply…':chatPage&&working?'Working…':label;
      if(chatPage&&announcedRunStatuses.get(run.id)!==status){announcedRunStatuses.set(run.id,status);announcement=authorOf({...run,role:'assistant'})+'. '+status;}
      if(!chatPage)row.append(node('strong',authorOf({...run,role:'assistant'})+' · AI'));
      else row.setAttribute('aria-label','Reply from '+authorOf({...run,role:'assistant'}));
      if(chatPage&&working){
        const activity=node('div',undefined,'chat-reply-activity');
        const dots=node('span',undefined,'chat-reply-dots');
        dots.setAttribute('aria-hidden','true');for(let i=0;i<3;i++)dots.append(node('i'));
        activity.append(dots,node('small',status));row.append(activity);
      }else row.append(node('small',status));
      const body=node('div',undefined,'message-body');body.innerHTML=markdown(run.partial_text||'',{sources:sourcesFor(null,run)});
      row.append(body);renderSources(row,run.memory_sources,true);
      if(capability('conversation_run_retry')===true && (terminal?run.can_retry:!chatPage||run.id!==activeReply()?.id)){
        const action=terminal?'retry':'cancel';
        const control=button(action==='retry'?'Retry reply':'Stop reply',runAction(async()=>{
          const owner=bound,token=epoch;
          try{await changeRun(run,action);}
          catch(error){
            if(!current(owner,token))return;
            if(action==='retry'&&error.status===0){
              announce(retryConnectionMessage,true);
              return;
            }
            throw error;
          }
        }));
        control.dataset.runAction=action;
        if(retrying)control.setAttribute('aria-disabled','true');
        else control.disabled=activeRunActions.has(run.id);
        row.append(control);
        if(focusedRun===run.id && focusedAction===action)nextFocus=control;
      }
      (slot||ui.partials).append(row);
    }
    for(const id of announcedRunStatuses.keys())if(!runs.has(id))announcedRunStatuses.delete(id);
    if(announcement)ui.runAnnouncement.replaceChildren(node('span',announcement));
    else if(chatPage&&!runs.size)ui.runAnnouncement.replaceChildren();
    if(chatPage&&atBottom)scroller.scrollTop=scroller.scrollHeight;
    updateJumpToLatest();
    nextFocus?.focus({preventScroll:true});citations.reconcile();
  }
  function watchRun(initial){
    if(!initial.id||!current()||supersededRuns.has(initial.id))return;retireRun(initial.retry_of);tools?.update(initial);citationRuns.set(initial.id,initial);
    if(terminalReply(initial)){
      if(initial.status!=='complete')runs.set(initial.id,initial);
      renderPartials();return;
    }
    if(runs.has(initial.id)&&terminalReply(runs.get(initial.id)))return;
    runs.set(initial.id,{...initial,conversation_id:initial.conversation_id||conversationID});renderPartials();if(runTimers.has(initial.id))return;
    const owner=bound,token=epoch,id=initial.id;
    const poll=async()=>{
      runTimers.set(id,null);if(!current(owner,token)){runTimers.delete(id);return;}
      try{const result=await call('/runs/'+id,{},owner,token);if(!current(owner,token))return;const run=result.run;if(run?.id!==id||(run.conversation_id&&run.conversation_id!==conversationID))throw problem('conversation_scope','The reply belongs to a different conversation.');
        if(!runTimers.has(id) || (runs.has(id)&&terminalReply(runs.get(id))&&!terminalReply(run)))return;
        tools?.update(run);citationRuns.set(run.id,run);if(run.status==='complete'){runTimers.delete(id);runs.delete(id);composer.pendingRuns=composer.pendingRuns.filter(item=>item.id!==id);await saveDraft();if(!current(owner,token))return;renderPartials();await loadMessages(cursor);return;}
        runs.set(id,run);renderPartials();
        if(['failed','cancelled'].includes(run.status)){runTimers.delete(id);composer.pendingRuns=composer.pendingRuns.filter(item=>item.id!==id);await saveDraft();return;}
        runTimers.set(id,setTimeout(poll,500));
      }catch(error){runTimers.delete(id);if(current(owner,token)){announce('Your message is saved. Reply updates paused; refresh to check again.',true);}}
    };
    runTimers.set(id,setTimeout(poll,100));
  }
  async function send(){
    if(!current()){resetForIdentity();return;}
    if(sending||chatKeyboard.composing||ui.input.disabled||ui.fields.disabled||target?.sourceUnavailable)return;if(replyBlocksSend())throw problem('conversation_busy','Wait for the current reply to finish. Your draft is kept.');if(remoteSelected()&&!replyAvailable())throw problem('agent_unavailable','This Mac Agent is not available to reply. Your draft is kept.');if(captureBusy)throw problem('conversation_recording','Wait for the attachment or finish recording before sending.');if(!canSend())throw problem('conversation_loading','Wait for this conversation to load, then send.');
    const owner=bound,token=epoch,recipient=agentID;const attachments=copy(capture.attachments());
    if(!hasContent(attachments))return;
    if(composer.reply && capability('typed_replies')!==true){
      announce('This service cannot save a reply to this message. Your words and quote are kept in this draft.',true);return;
    }
    sending=true;ui.fields.disabled=true;ui.send.disabled=true;ui.input.disabled=true;
    try{
      composer.prepared ||= {id:crypto.randomUUID(),key:crypto.randomUUID()};
      if(chatPage)composer.prepared.mediaIDs=attachments.map(original=>original.id);
      const retainedComposer=copy(composer);
      // Freeze the entire send intent before storage yields. Choosing the next
      // responder may change live form controls while this draft is committing.
      const hasText=!!retainedComposer.text.trim(),key=retainedComposer.prepared.key;
      const frozen={conversationID,revision:target?.revision,cardContext:copy(target?.cardContext),activateSettings:target?.activateSettings,ask:askAgent(),vision:!!ui.vision?.checked};
      if(chatPage){
        stagingMessage={id:retainedComposer.prepared.id,body:{text:retainedComposer.text,sources:retainedComposer.references},
          createdAt:new Date().toISOString(),media:attachments,replyQuote:retainedComposer.reply?.quote};
        ui.input.value='';resizeInput();
        announce('');renderMessages();ui.scroller.scrollTop=ui.scroller.scrollHeight;updateJumpToLatest();
      }
      await saveDraft();if(!current(owner,token))return;
      if(!frozen.conversationID && focused() && frozen.cardContext && target?.draftAgentID!==recipient){
        const {record_id,version,coordinate}=frozen.cardContext;
        const lookup=await call('/conversations/card-context?'+new URLSearchParams({record_id,version,coordinate,agent_id:recipient}),{},owner,token);
        if(!current(owner,token))return;
        frozen.cardContext.space_version=lookup.latest_space_version;
      }
      if(!frozen.conversationID && target?.prepareTopic){
        try{frozen.conversationID=await target.prepareTopic(retainedComposer.text);}
        catch(error){
          if(!chatPage)throw error;
          if(current(owner,token)){
            stagingMessage={...stagingMessage,retryDraft:true,status:'failed',error:{message:'Couldn’t start this side chat. Your draft is kept on this device.'}};
            renderMessages();ui.deliveryAnnouncement.textContent='Side chat could not be started. Retry is available on the message.';
          }
          return;
        }
        if(!current(owner,token))return;
        updateAgentIdentity();conversationID=frozen.conversationID;frozen.revision=target.revision;bindTools();
      }
      const body={id:retainedComposer.prepared.id,text:retainedComposer.text,...(retainedComposer.reply?{reply_to_message_id:retainedComposer.reply.messageID}:{}),...(retainedComposer.reply?.cardHandoff?{card_handoff:true}:{}),sources:copy(retainedComposer.references),...(frozen.conversationID&&!frozen.activateSettings?{conversation_id:frozen.conversationID,...(frozen.revision?{context_revision:frozen.revision}:{})}:{card_context:frozen.cardContext,...(frozen.revision?{context_revision:frozen.revision}:{})}),agent_id:recipient,request_ai:frozen.ask&&(hasText||retainedComposer.references.some(source=>source.purpose!=='attachment')),allow_reaction:frozen.ask&&hasText,analyze_images:frozen.vision&&hasText,...(retainedComposer.noteResearch===true&&recipient==='tormie'&&frozen.ask&&hasText?{note_research:true}:{})};
      localHandoff=(async()=>{
        const receipt=await delivery.enqueueMessage({body,draftScope:target?.draftScope,media:attachments,key,manualRetry:chatPage,replyQuote:chatPage?retainedComposer.reply?.quote:undefined});
        if(current(owner,token))await clearAcceptedDraft(attachments,owner,token);
        return receipt;
      })();
      const queued=await localHandoff;if(!current(owner,token))return;
      localHandoff=null;
      if(chatPage){
        void flushChatDelivery().catch(error=>{if(current(owner,token))announce(error.message,true);});
        return;
      }
      announce('Saved on this device · waiting for account delivery.');await delivery.flush();
      if(!current(owner,token))return;
      const rejected=(await delivery.list()).find(item=>item.id===queued.id&&item.error?.confirmed_non_admission===true);
      if(rejected){
        // This error confirms that no message/run was admitted. Other failures
        // retain their frozen delivery intent and are never treated as rejection.
        await delivery.withdraw(rejected.id);if(!current(owner,token))return;
        const nextResponder=composer.responder;
        composer={...retainedComposer,prepared:null,responder:nextResponder};
        // Original attachment records may already have saved before message
        // admission. Reuse their exact refs; never create them a second time.
        composer.references=copy(rejected.deliveryBody?.sources||retainedComposer.references);
        await saveDraft();if(!current(owner,token))return;
        ui.input.value=composer.text;resizeInput();renderContexts();await refreshDelivery();await loadMessages(cursor);
        announce('Another reply is still running. Your draft is restored; send again when it finishes.');
      }
    }finally{if(current(owner,token)){
      localHandoff=null;
      if(stagingMessage&&!stagingMessage.retryDraft){stagingMessage=null;renderMessages();}
      if(chatPage&&ui.input.value!==composer.text){ui.input.value=composer.text;resizeInput();}
      sending=false;ui.fields.disabled=false;ui.input.disabled=false;updateSendAvailability();ui.input.focus();
    }}
  }
  function updateAgentIdentity(){
    ui.title.textContent=shared()||!target?.title?'With '+agentName:target.title;if(ui.agentName)ui.agentName.textContent=agentName;ui.avatar.innerHTML=agentPortrait(selectedContact()||{id:agentID,name:agentName});ui.avatar.setAttribute('aria-label','Open '+agentName+' Agent space');ui.input.placeholder='Write to '+agentName+'…';const ask='Ask '+agentName+' to reply';
    if(!chatPage&&!contextBar)ui.askText.textContent=ask;
    updateReplyAvailability();
  }
  async function selectAgent(agent){
    if(!current())return;
    if(!shared()&&!focused()){await open({agentID:agent.id,agentName:agent.name});return;}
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
  async function open({agentID:nextAgent,agentName:nextAgentName,agentLocation:nextAgentLocation}={}){
    const requestedAgent=nextAgent;nextAgent ||= agentID;
    if(disposed)return;resetForIdentity();
    if(shared() && conversationID && agentID!==nextAgent){await selectAgent({id:nextAgent,name:nextAgentName,location:nextAgentLocation});return;}
    if(agentID!==nextAgent && !shared()){
      epoch++;clearWork();agentID=nextAgent;agentName=nextAgentName||(nextAgent==='tormie'?'Tormie':'Agent');conversationID=null;messages=[];selected.clear();composer=emptyComposer();restoration=null;sending=false;chatKeyboard.reset();captureBusy=false;loading=0;cursor=nextCursor=null;
      ui.input.value='';ui.input.disabled=false;ui.fields.disabled=false;ui.send.disabled=true;ui.emoji.hidden=true;ui.attachments.open=false;resizeInput();if(ui.vision)ui.vision.checked=false;
      if(!suppliedMedia){capture.dispose();capture=makeCapture();mountCapture();}
      renderMessages();renderContexts();renderDelivery([]);announce('Opening Agent conversation…');
    }
    if(!bound){announce('Sign in to open your conversation.');return;}
    // Agent discovery can yield before the owner-bound draft is restored.
    // Keep provisional empty fields read-only until that restoration settles.
    if(!restoration){ui.fields.disabled=true;ui.input.disabled=true;ui.send.disabled=true;}
    opened=true;updateAgentIdentity();
    const owner=bound,token=epoch;
    if(shared()&&!conversationID){
      try{
        const id=target?.conversationID||(await call('/conversation')).conversation?.id;
        if(!current(owner,token))return;
        if(!UUID.test(id||''))throw problem('conversation_missing','The shared conversation is unavailable.');
        conversationID=id;
        if(!suppliedMedia){capture.dispose();capture=makeCapture();mountCapture();}
      }catch(error){if(current(owner,token))announce(error.message,true);return;}
    }
    try{await refreshContacts(owner,token);}catch{if(!current(owner,token))return;contacts=[];updateReplyAvailability();}
    if(!restoration){ui.fields.disabled=true;ui.input.disabled=true;restoration=(async()=>{await (composerWrites.get(JSON.stringify([owner.origin,owner.userId,owner.workspaceKey,draftKey()])) || Promise.resolve()).catch(()=>{});if(shared())await recoverPreviousDrafts(owner,token);const saved=await pinnedDrafts(owner).read(draftKey());if(!current(owner,token))return;if(saved){composer={...emptyComposer(),...saved};if((shared()||focused())&&saved.responder){agentID=saved.responder.id;agentName=saved.responder.name;updateAgentIdentity();}ui.input.value=composer.text;resizeInput();renderContexts();}await capture.restore();})();}
    try{await restoration;if(!current(owner,token))return;
      if((target?.cardContext || target?.prepareTopic) && !target.conversationID){updateSend();await refreshDelivery();return;}
      const result=target?.conversationID?{conversation:{id:target.conversationID}}:shared()?{conversation:{id:conversationID}}:await call('/agents/'+encodeURIComponent(agentID)+'/conversation',{},owner,token);if(!current(owner,token))return;
      if(!UUID.test(result.conversation?.id||''))throw problem('conversation_missing','This Agent conversation is unavailable.');conversationID=result.conversation.id;updateSendAvailability();if(!tools)bindTools();
      const position=target?await pinnedDrafts(owner).read('conversation-reading:'+conversationID):null;
      if(!current(owner,token))return;
      await loadMessages(position?.cursor||null);if(!current(owner,token))return;
      if(position && !position.atEnd)ui.scroller.scrollTop=position.scrollTop;
      await refreshDelivery();
      if(!current(owner,token))return;
      await reconcileAcceptedDraft(owner,token);
      if(!current(owner,token))return;
      if(shared()&&requestedAgent)await selectAgent({id:requestedAgent,name:nextAgentName,location:nextAgentLocation});

      // Reopening inspects only. Existing obligations require explicit retry;
      // restored originals never inherit processing consent.
      for(const pending of composer.pendingRuns||[])if(pending.conversationID===conversationID)watchRun({id:pending.id,conversation_id:conversationID,status:'pending'});
    }catch(error){if(current(owner,token))announce(error.message||'Conversation did not load. Try refresh.',true);}
    finally{if(current(owner,token)){ui.fields.disabled=sending;ui.input.disabled=sending;updateReplyAvailability();}}
  }
  async function reference(value,{identity:selectionIdentity}={}){
    if(disposed)return;
    const selectedOwner=workspaceIdentity(selectionIdentity || value?.identity || value?.owner || bound),token=epoch;
    if(resetForIdentity()||!current(selectedOwner,token))throw problem('conversation_identity','The account changed after this source was selected. Select it again in its original account.');
    if(sending)throw problem('conversation_sending','Wait for the current message to be retained, then attach this reference.');
    if(!opened)await open({agentID});
    if(!current(selectedOwner,token))throw problem('conversation_identity','The account changed after this source was selected.');
    const source=normalizedSource(value);
    const existing=messages.find(message=>(message.sources||message.references||[]).some(item=>item.record_id===source.record_id&&item.version===source.version&&(item.coordinate||'original_text')===(source.coordinate||'original_text')));
    if(existing&&capability('focused_card_discussions')!==true){
      const row=messageRows.get(existing.id)?.row;
      if(row){row.scrollIntoView({block:'center'});row.tabIndex=-1;row.focus({preventScroll:true});}
      announce('Opened the existing reference context.');return;
    }
    if(!composer.references.some(item=>item.record_id===source.record_id&&item.version===source.version&&item.quote===source.quote))composer.references.push(source);
    composer.prepared=null;await saveDraft();if(current(selectedOwner,token)){renderContexts();announce('Reference attached · not sent.');ui.input.focus();}
  }
  async function quote(message,{cardHandoff=false}={}) {
    if(!current()||!conversationID||sending||!UUID.test(message?.id||''))throw problem('conversation_reply','Open a saved conversation to attach this result.');
    if(composer.reply && composer.reply.messageID!==message.id)throw problem('conversation_reply','Remove the other quoted reply before attaching this result.');
    composer.reply={messageID:message.id,quote:replyExcerpt(textOf(message)),author:authorOf(message),...(cardHandoff?{cardHandoff:true}:{})};
    composer.prepared=null;
    const owner=bound,token=epoch;await saveDraft();
    if(current(owner,token)){renderContexts();ui.input.focus();}
  }
  async function refresh(){
    if(disposed)return;if(resetForIdentity() && target)return; if(!conversationID)return open({agentID});
    await loadMessages(cursor);if(current()){await refreshDelivery();for(const pending of composer.pendingRuns||[])if(pending.conversationID===conversationID)watchRun({id:pending.id,conversation_id:conversationID,status:'pending'});}
  }
  const monitor=setInterval(()=>{
    if(disposed)return;
    if(resetForIdentity()){announce('Account changed. Open this account’s conversation.');return;}
    // Inspect only the visible latest page; never retry sends or disturb history.
    if(opened&&conversationID&&current()&&!cursor&&!loading&&!sending&&!document.hidden&&root.isConnected&&root.getClientRects().length&&Date.now()-lastPeerCheck>=1500){lastPeerCheck=Date.now();void loadMessages(null,{quiet:true});}
  },400);
  function dispose(){if(disposed)return;disposed=true;epoch++;messageMenuEvents.abort();chatKeyboard.reset();clearInterval(monitor);clearWork();citations.dispose();unbindCaptureInput?.();capture.dispose();delivery.dispose();root.replaceChildren();}
  mount();bound=workspaceIdentity(getIdentity());
  async function recover(item){
    if(!current() || !item?.deliveryBody || item.owner.userId!==bound.userId || item.owner.origin!==bound.origin)throw problem('delivery_owner','Reopen this message in its original account.');
    if(composer.text || composer.references.length || capture.attachments().length)throw problem('draft_occupied','Keep or finish your current draft before restoring these words.');
    const retained=(await delivery.list()).find(value=>value.id===item.id && value.key===item.key);
    if(!retained || !['failed','withdrawn'].includes(retained.status))throw problem('delivery_active','Check the original delivery before reviewing it.');
    if(retained.status === 'failed')await delivery.withdraw(item.id);
    if(!current())return;
    const replyID=retained.deliveryBody.reply_to_message_id;
    if(replyID){
      const quoted=messages.find(message=>message.id===replyID) || (await call('/messages/'+replyID+'/inspection',{})).message;
      if(!current()||quoted?.id!==replyID)throw problem('conversation_reply','Reopen the original reply before restoring this draft.');
      composer.reply={messageID:replyID,quote:replyExcerpt(textOf(quoted)),author:authorOf(quoted),...(retained.deliveryBody.card_handoff?{cardHandoff:true}:{})};
    }
    composer.text=retained.deliveryBody.text;composer.noteResearch=retained.deliveryBody.note_research===true;composer.references=copy(retained.deliveryBody.sources||[]);composer.prepared=null;
    await saveDraft();if(!current())return;ui.input.value=composer.text;renderContexts();resizeInput();ui.input.focus();announce('Restored for review. Send when you are ready.');
  }
  async function prepareClose(){
    const owner=bound,token=epoch;
    if(!current(owner,token))return;
    await previousEditor?.controller.prepareClose();
    await capture.stopRecording?.();await capture.settle?.();await saveQueue;
    await localHandoff?.catch(()=>{});
    if(!current(owner,token))return;
    if(capture.attachments().some(item=>item.durable===false))throw new Error('Device storage did not confirm this original. Keep the editor open.');
    if(target && conversationID){
      const {scrollHeight,scrollTop,clientHeight}=ui.scroller;
      await pinnedDrafts(owner).save('conversation-reading:'+conversationID,{cursor,scrollTop,atEnd:scrollHeight-scrollTop-clientHeight<32});
    }
  }
  function putSearchInDraft(query) {
    if(!current()||!opened||ui.input.disabled)return false;
    if(composer.text||composer.references.length||composer.reply||capture.attachments().length)return false;
    if(agentID!=='tormie'){
      if(!shared())return false;
      void selectAgent({id:'tormie',name:'Tormie',location:'cloud'}).catch(error=>announce(error.message,true));
    }
    const question=/[?？]$/u.test(query)||/^(?:请|帮我|我想|找一下|查找|总结|回顾|what\b|where\b|when\b|how\b|find\b|show\b|please\b)/iu.test(query);
    const text=question?query:/\p{Script=Han}/u.test(query)?'我的笔记里有哪些内容和「'+query+'」相关？':'What do my notes say about “'+query+'”?';
    composer.noteResearch=true;
    ui.input.value=text;
    ui.input.dispatchEvent(new Event('input',{bubbles:true}));
    return true;
  }
  return {open,quote,reference,refresh,dispose,putSearchInDraft,prepareClose,recover,selectAgent,isShowingMain:()=>!previousEditor,selectedAgent:()=>({id:agentID,name:agentName}),focusAgent:()=>ui.avatar.focus(),visibleReply:()=>current()?copy(messages.findLast(message=>message.role==='assistant')||null):null};
}
