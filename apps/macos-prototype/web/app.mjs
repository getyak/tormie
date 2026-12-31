import {noteVolumes} from './note-volumes.mjs';
import {chooseFiles,encodeFile,localCopy,offerTransfer,saveFile} from './local-ui.mjs';
import {presentation} from './interface-language.mjs';
import {mountMacKeyboard} from './keyboard-shortcuts.mjs';
import {imagePreviewURL,supportsImagePreview} from '/api.mjs';
import {agentPortrait} from './agent-identity.mjs';
import {createMacNoteSearch,macSearchButton} from './mac-note-search.mjs';
import {createLocalDesktopHost} from './local-desktop-host.mjs';
import {mountMacDesktop} from './mac-desktop-entry.mjs';
import {createReinstallPanel} from './moving-day-settings.mjs';
import {createMovingDay} from './moving-day.mjs';
import {createRecordTrash} from '/record-trash.mjs';
import {installSelectMenus} from './select-menu.mjs';
import {workTarget} from './workspace-conversations.mjs';
import { isNoteDiscussion, localRows, rowKey } from './conversation-directory.mjs';
import {createVoiceRecords,voiceRecordMarkup,reconcileVoiceDOM} from './voice-player.mjs';
import {desktopNavItem,desktopSidebar,desktopCard,desktopMarkdown,desktopInsightButton,desktopShareButton,desktopTimestamp} from './desktop-view.mjs';
import { createTagNavigation } from './tag-navigation.mjs';
import { createDiscussionLayout } from './discussion-layout.mjs';
import { createInlineCardEditor } from './inline-card-editor.mjs';
import { createMacWorkspaceHost } from './shared-workspace-host.mjs';
import { loginView, accountRow, accountDetails } from './account-ui.mjs';
import { markdown } from './markdown.mjs';
import { createCardCitations } from '/card-citations.mjs';
import { collectInsightSources, collectInspectedSources, resolveInsightCitation, validateInsightRead } from '/insight-sources.mjs';
import { icon } from './icons.mjs';
import { createCaptureLayout } from './capture-layout.mjs';
import { createSidebarLayout } from './sidebar-layout.mjs';
import { createCardMenu, recordLink } from './card-menu.mjs';
import { createCaptureEditor } from './capture-editor.mjs';
import { validateMentionEnvelope, findMentionQuery, selectMention, reconcileMentions, removeMentionRecipient, mentionPickerMarkup, recipientStripMarkup, changeRecipientSelection } from './mentions.mjs';
import { agentReadiness, harnessPresentation, localConnection, capabilityReadiness } from './agent-readiness.mjs';
import {pluginMark,skillSymbol} from './plugin-art.mjs';
import { libraryPage, abilitiesPage, capabilityModal } from './capabilities-ui.mjs';
import { tormieProfile, agentIdentity } from './tormie-agent-ui.mjs';
import { workCard, active, workStatus as label, sourceSnapshot, workSources, requestErrorDetails, requestRecovery } from './work-card.mjs';
import { cardInsightTarget } from './card-insight.mjs';
import { createChatKeyboard } from '/chat-keyboard.mjs';
import { isStopReplyCommand } from '/workspace-chat-tools.mjs';
import { replyActivityCharacter } from '/account-conversation.mjs';
import { createMacImageOcr, OCR_PROVIDER } from './image-ocr.mjs';
import { loadWorkspaceStyles } from '/desktop-workspace.mjs';
import {createCapabilitySettings} from '/capability-settings.mjs';
import {createDeviceCapabilities} from './device-capabilities.mjs';
import {createMacRequest} from './host-adapters.mjs';

const capabilityArt={
 skill:skill=>skillSymbol(skill.name),
 connection:row=>pluginMark({id:row.accountOwned?row.presetId||row.provider:null,name:row.name}),
};
installSelectMenus(document);

const $ = value => document.querySelector(value);
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const canQueueReply = thread => !!thread && ['pi','codex','claude'].includes(agent(thread.agentId)?.kind);
const time = value => new Date(value).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false });
const date=value=>desktopTimestamp(value);
const app = { state: null, page: 'records', selectedRecord: null, selectedThread: null, selectedAgent: null, profileTab: 'overview', capture: '', recipient: 'none', reply: '', search: '', modal: null, setup: null, busy: false, hideInspector: true, quickNote: false, pinned: false, formatting: false };
app.captureEnvelope = {recipient_agent_ids:[],mentions:[],dispatch_mode:'none'};
app.replyEnvelope = {recipient_agent_ids:[],mentions:[],dispatch_mode:'none'};
app.mentionQuery = null; app.mentionIndex = 0;
const replyDrafts = new Map();
const replyDraftWrites=new Map();
const draftKey=(id,generation=0)=>JSON.stringify([id,generation]);
const writerKey=(id,generation)=>JSON.stringify([cardOwner(),id,generation]);
function retainReply(thread,text,envelope,generation){
 if(thread?.provisional){
  replyDrafts.set(draftKey(thread.id),{text,envelope:structuredClone(envelope)});
  if(app.state?.account?.status!=='signed_in')return;
  generation=0;
 }
 if(!thread||!native)return;
 if(generation===undefined){
  if(thread.id!==app.renderedThread)return;
  generation=app.renderedGeneration||0;
 }
 const owner=cardOwner(),key=writerKey(thread.id,generation);
 let entry=replyDraftWrites.get(key);
 if(!entry){entry={revision:thread.replyDraft?.revision||0,pending:null,writing:false,conflict:false};replyDraftWrites.set(key,entry);}
 entry.pending={text,envelope:structuredClone(envelope)};
 if(entry.writing||entry.conflict)return;
 entry.writing=(async()=>{
  try{while(entry.pending&&owner===cardOwner()){
   const value=entry.pending;
   if(thread.provisional)await accountWorkspace().voiceDrafts.save('mac-'+thread.id,value);
   else{
    const result=await api('threads/'+thread.id+'/draft',{...value,generation,expectedRevision:entry.revision});
    entry.revision=result.revision;
   }
   if(entry.pending===value)entry.pending=null;
  }}catch(error){if(owner===cardOwner()){entry.conflict=!thread.provisional;toast(error.message);render();}}finally{entry.writing=false;}
 })();
}
function previousReplyDraft(thread){
 if(!thread?.runtimeGeneration)return null;
 const previous=replyDrafts.get(draftKey(thread.id,thread.runtimeGeneration-1));
 return previous?.text?previous:thread.earlierReplyDraft;
}
async function reviewReplyDraft(earlier){
 const thread=currentThread(),generation=app.renderedGeneration,owner=cardOwner();
 const {draft,generation:current}=await api('threads/'+thread.id+'/draft');
 if(owner!==cardOwner()||thread.id!==app.renderedThread||generation!==app.renderedGeneration||current!==generation)return;
 const mine=earlier?previousReplyDraft(thread):{text:app.reply,envelope:structuredClone(app.replyEnvelope)};
 if(!mine)return;
 app.modal={type:'reply-draft-review',id:thread.id,generation,owner,earlier,mine,saved:draft};renderModal();
}
function resolveReplyDraft(useMine){
 const m=app.modal,thread=currentThread();
 if(m?.type!=='reply-draft-review'||m.owner!==cardOwner()||m.id!==thread?.id||m.generation!==(thread.runtimeGeneration||0))return;
 const draft=useMine?m.mine:m.saved||{text:'',envelope:{recipient_agent_ids:[thread.agentId],mentions:[],dispatch_mode:'single'}};
 replyDraftWrites.set(writerKey(thread.id,m.generation),{revision:m.saved?.revision||0,writing:false,conflict:false,pending:null});
 replyDrafts.set(draftKey(thread.id,m.generation),structuredClone(draft));
 app.reply=draft.text;app.replyEnvelope=structuredClone(draft.envelope);app.modal=null;
 if(useMine)retainReply(thread,app.reply,app.replyEnvelope,m.generation);
 render();
}
const auth = { email: '', showEmail: false, register: false, busy: false, error: null };
let viewRequest = 0; let recordsRevision; let lastRenderedState;
let events,eventRecovery; let workspaceGate = false; let authGeneration = 0; let searchGeneration = 0;
const draftOwners = new Map();
const capabilityDrafts = new Map(); let capabilitySequence = 0; let capabilityModalKey = 0;
app.libraryView = {tab:'skills',search:''}; app.capabilityBusy = false;
let composing = false; let compositionSession = null; let deferredRender = false;
const native = new URLSearchParams(location.search).get('native') === '1';
const imageOcr = createMacImageOcr({
  getState: () => app.state,
  nativeRequest: native ? (kind, payload) => nativeRequest(kind, payload) : undefined,
  fetchAsset: (asset, account) => fetch('/api/account/assets/' + encodeURIComponent(asset.id) + (account?.status === 'signed_in' ? '?workspace=' + encodeURIComponent(account.workspaceKey) + '&epoch=' + encodeURIComponent(account.generation ?? 0) : ''), { credentials: 'same-origin' }),
  saveDerivedText: (asset, text, account) => account?.status === 'local_archive'
    ? api('account/assets/' + encodeURIComponent(asset.id) + '/derived-text', { provider: OCR_PROVIDER, text }, 'PUT')
    : accountWorkspace().voiceRequest('/assets/' + encodeURIComponent(asset.id) + '/derived-text', { method: 'PUT', body: { provider: OCR_PROVIDER, text } })
});
let macUpdate = null;
function syncMacUpdateButton() {
  if (!native) return;
  const footer = document.querySelector('#app .sidebar-bottom');
  if (!footer) return;
  const previous = footer.querySelector('[data-mac-update]');
  if (!macUpdate) { previous?.remove(); return; }
  const {version,ready} = macUpdate;
  const action = ready ? 'Install update' : 'Update available';
  const label = action + ', version ' + version;
  if (previous?.getAttribute('aria-label') === label) return;
  const control = previous || document.createElement('button');
  control.type = 'button';
  control.className = 'mac-update-button';
  control.id = 'mac-update-button';
  control.dataset.macUpdate = '';
  control.setAttribute('aria-label',label);
  control.title = label;
  control.innerHTML = icon('download',16) + '<span class="mac-update-copy"><strong></strong><small></small></span>';
  control.querySelector('strong').textContent = action;
  control.querySelector('small').textContent = 'Version ' + version;
  control.onclick = ()=>void nativeRequest('reviewMacUpdate');
  if (!previous) footer.prepend(control);
}
window.addEventListener('tormie-mac-update',event=>{
  if (!native) return;
  const {version,ready} = event.detail || {};
  macUpdate = typeof version==='string' && /^\d+(?:\.\d+){1,3}$/.test(version) ? {version,ready:ready===true} : null;
  syncMacUpdateButton();
});
const movingDay=createMovingDay({request:api,getState:()=>app.state,onContinue:()=>render()});
window.addEventListener('tormie-replay-welcome',()=>movingDay.replay());
const reinstallPanel=createReinstallPanel({request:api,nativeRequest,getState:()=>app.state,isNative:native,prepareDraft:prepareReinstallDraft});
window.addEventListener('tormie-prepare-reinstall',()=>void reinstallPanel.open());

let commonDesktop=null,commonDesktopOwner=null,accountQuickNote=false;
let noteSearch,localPane,localDesktopHost;
function localWorkspace(){
  return localDesktopHost??=createLocalDesktopHost({
    getState:()=>app.state,api,nativeRequest:native?nativeRequest:undefined,onError:error=>toast(error.message),
    footer:()=>accountRow(app.state.account,app.state.localLanguage),
    route:()=>({conversations:'conversation',chat:'conversation',library:'plugins','account-library':'library',records:'notes'})[app.page]||'agent',
    closeDiscussion:()=>{
      if(document.querySelector('.workspace > .inspector')){
        app.hideInspector=true;
        renderLocalDiscussion();
      }
    },
    openCard:async(action,item,opener)=>{
      if(action==='work'){
        app.page='records';app.selectedRecord=item.record_id;app.selectedThread=item.thread_id;
        app.selectedItem=findRecord(item.record_id);app.hideInspector=false;
        app.discussionOpener='record-work-'+item.run_id;
        render();
        return;
      }
      const owner=cardOwner();
      return performCardAction(action==='discuss'?'ask':action,item,{opener,isCurrent:()=>owner===cardOwner()});
    },
  });
}

// The installed Mac app has the account desktop even before service discovery.
const hasAccountDesktop=()=>app.state?.account?.status==='signed_in'&&usesHeaderSearch();
const hasSharedChat=()=>app.state?.account?.status==='signed_in'&&app.state.account.capabilities?.shared_agent_conversation===true;
const usesHeaderSearch=()=>native || app.state?.account?.capabilities?.desktop_application===true;
let sharedWorkspaceHost=null;
let inlineMediaBinding=null,inlineMediaOwner=null;
function accountWorkspace() {
  if(!sharedWorkspaceHost)sharedWorkspaceHost=createMacWorkspaceHost({getState:()=>app.state,hasConversationDirectory:()=>app.page==='conversations',getCardMount:()=>app.page==='records'?document.querySelector('#local-card-discussion'):null,nativeRequest:native?nativeRequest:undefined,
    onCapture:async frozen=>{
      const intent=frozen.intent||{recipient_agent_ids:[],mentions:[],dispatch_mode:'none',reception:'none'};
      const record=await saveLocalCapture({text:frozen.body.text,receipt:frozen.key,capture_intent:'feedback',
        ...(frozen.writingRecordID?{writingRecordID:frozen.writingRecordID}:{}),
        ...(frozen.body.tags?.length?{tags:frozen.body.tags}:{}),
        ...(frozen.body.meta?.capture_context?{captureContext:frozen.body.meta.capture_context}:{}),
        ...(frozen.body.task_capture?{task_capture:frozen.body.task_capture}:{}),
        organizeInLibrary:frozen.organizeInLibrary===true,reception:intent.reception,agentIds:intent.recipient_agent_ids,
        ...(intent.reception==='rules'?{}:{recipient_agent_ids:intent.recipient_agent_ids,mentions:intent.mentions,dispatch_mode:intent.dispatch_mode})});
      return {record:{...record,captured_at:record.createdAt,pendingSync:record.syncState!=='synced'},scope:'device'};
    },
    onLocalWork:work=>commonDesktop?.navigate('local-notes',{work}),
    onDeviceState:state=>updateState(state),
    onMediaChange:(_items,state)=>{app.mediaSaving=state.saving;refreshRouting();},
    onBrowseTags:path=>{if(path)selectTag(path);else{app.page='records';if(!tagNavigation.state.open)tagNavigation.toggle();else render();const shell=document.querySelector('.shell');if(shell?.dataset.sidebarMode==='drawer'&&shell.dataset.sidebarState==='closed')sidebarLayout.toggle();document.getElementById('tag-query')?.focus({preventScroll:true});}},
    onDeviceReview:result=>{clearRecordFilter();app.reviewMode=true;app.search='';app.searchResult=result.records;app.searchNext=null;app.page='records';render();},
    onSaved:async()=>{if(app.state?.account?.status==='signed_in'){app.state=await api('state');void api('account/sync',{});void refreshView();render();}},
    onQueued:(receipt,item)=>{if(item?.body?.meta?.annotation_source)return;const text=item?.body?.text;if(typeof text==='string'&&app.capture===text){captureEditor.clear();app.capture='';void sharedWorkspaceHost.keepWritingDraft('',app.captureEnvelope);render();}},
    onSignOut:async()=>{const owner=cardOwner(),result=await api('account/logout',{});const acknowledged=JSON.stringify([result.account.workspaceKey,result.account.generation]);if(owner===cardOwner()||result.account.status==='signed_out'&&acknowledged===cardOwner())await adoptWorkspace(result.account);},
    onError:error=>toast(error.message||'This draft could not be kept. Keep the editor open.')});
  return sharedWorkspaceHost;
}
async function prepareReinstallDraft(){
 const owner=cardOwner(),text=app.capture,envelope=structuredClone(app.captureEnvelope);
 if(app.state?.account?.status==='signed_in'){
  await accountWorkspace().keepWritingDraft(text,envelope);
  await accountWorkspace().prepareBoundary();
  await inlineEditor.prepareClose();
  const kept=await accountWorkspace().restoreWritingDraft();
  if(owner!==cardOwner()||kept?.text!==text)throw new Error('The writing draft could not be verified. Keep Tormie open and try again.');
  const deadline=Date.now()+6000;
  while([...replyDraftWrites.values()].some(x=>x.writing||x.pending)&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,50));
  if([...replyDraftWrites.values()].some(x=>x.writing||x.pending||x.conflict))throw new Error('A reply draft still needs saving. Keep Tormie open.');
 }
 if(owner!==cardOwner())throw new Error('The account changed. Reopen this Mac’s settings.');
 return {text,envelope};
}
if(native){
 let composingInput=false,heldDesk=null,releaseTimer;
 document.addEventListener('compositionstart',()=>{composingInput=true;},true);
 document.addEventListener('compositionend',()=>{queueMicrotask(()=>{composingInput=false;});},true);
 window.tormieReleaseUpdateDesk=()=>{
  clearTimeout(releaseTimer);
  if(heldDesk){heldDesk.root.inert=heldDesk.wasInert;heldDesk=null;}
 };
 window.tormiePrepareForUpdate=async()=>{
  const owner=cardOwner(),status=app.state?.account?.status,root=$('#app');
  const busy=()=>composingInput||composing||auth.busy||app.busy||app.captureSaving||app.mediaSaving||app.replySending
   ||document.querySelector('.share-studio[open], #mac-shortcut-capture[open], .inline-editor, .capture-voice-slot[data-active], .capture-media-controls [data-focus-key="finish-recording"]');
  if(!root||heldDesk||busy()||!['signed_in','signed_out','local_archive'].includes(status)
    ||commonDesktop&&!commonDesktop.canRestart())return false;
  heldDesk={root,wasInert:root.inert};root.inert=true;
  releaseTimer=setTimeout(window.tormieReleaseUpdateDesk,15000);
  const kept=heldDesk;
  let ready=false;
  try{
   const before=await api('lifecycle/inventory');
   if(owner!==cardOwner()||updateWorkPending(before))return false;
   if(commonDesktop){if(!await commonDesktop.prepareForRestart())return false;}
   else if(status!=='signed_out'){
    const draft=await prepareReinstallDraft();
    const result=await nativeRequest('reinstallPrepare',{draft});
    if(result?.kept!==true)return false;
   }
   const after=await api('lifecycle/inventory');
   ready=kept===heldDesk&&owner===cardOwner()&&!busy()&&!updateWorkPending(after);
   return ready;
  }finally{
   if(!ready&&kept===heldDesk)window.tormieReleaseUpdateDesk();
  }
 };
}
function updateWorkPending(inventory){
 if(inventory.inspectionAvailable===false)return false;
 // Durable upload queues resume on launch. Active runs and unacknowledged work receipts need review.
 return ['activeRuns','pendingReceipts'].some(key=>inventory[key]!==0);
}
async function openAccountWorkspace(kind,detail={}){try{return await (commonDesktop||accountWorkspace()).open(kind,detail);}catch(error){toast(error.message);}}
let unifiedSettings,deviceCapabilities;
function openDeviceCapabilities(onBack=()=>void openUnifiedSettings()){
 deviceCapabilities?.dispose();
 deviceCapabilities=createDeviceCapabilities({request:api,getState:()=>app.state,onState:updateState,onBack});
 deviceCapabilities.open();
}
function capabilityIdentity(){const account=app.state?.account;return account?.status==='signed_in'?{origin:account.origin,userId:account.userId,generation:account.generation,workspaceKey:account.workspaceKey}:null;}
async function openUnifiedSettings(localAgentID){
 const accountAgentID=localAgentID?agent(localAgentID)?.accountAgentID:undefined;
 if(commonDesktop)return commonDesktop.navigate('plugins',{agentId:accountAgentID,section:'connections'});
 if(!unifiedSettings)unifiedSettings=createCapabilitySettings({request:createMacRequest({getIdentity:capabilityIdentity}),getIdentity:capabilityIdentity,manageLocal:openDeviceCapabilities,onChanged:()=>void api('state').then(updateState).catch(()=>{}),openExternal:url=>native?void nativeRequest('openExternal',{url}):window.open(url,'_blank','noopener,noreferrer')});
 await unifiedSettings.open({agentId:accountAgentID});
}

document.documentElement.classList.toggle('native', native);
const captureEditor = createCaptureEditor({
  owner: () => ({ key: app.state?.workspaceKey, generation: app.state?.account?.generation }),
  change: value => { updateComposerText('capture',value); refreshRouting(); },
  authored: info => updateMentionQuery('capture',info),
  save: () => document.querySelector('[data-action="save-record"]')?.click(),
  modeChanged: (source, ready) => { const toggle = document.querySelector('[data-action="toggle-source"]'); if (toggle) { toggle.setAttribute('aria-pressed', String(source)); toggle.title = ready ? source ? 'Show live Markdown' : 'Show Markdown source' : 'Markdown source · live editor unavailable'; toggle.disabled = !ready; } }
});
const replyKeyboard=createChatKeyboard({
  onSend:()=>document.querySelector('[data-action="send-reply"]')?.click(),
  isComposing:()=>composing,
  canSend:()=>!!document.querySelector('[data-action="send-reply"]:not(:disabled)')&&!app.insightLoading&&!app.busy,
});
function inlineMedia(){return app.state?.account?.status==='signed_in'?accountWorkspace().inlineMedia:null;}
function mountInlineMedia(){
 inlineMediaBinding?.();inlineMediaBinding=null;
 const slot=document.querySelector('#inline-note-media'),media=slot&&inlineMedia();
 if(!media)return;
 media.mount(slot);inlineMediaBinding=media.bindInput(document.querySelector('.capture'));
 const owner=cardOwner();if(inlineMediaOwner!==owner){inlineMediaOwner=owner;void media.restore().catch(()=>{});}
}


async function api(path, data, method = data ? 'POST' : 'GET', options = {}) {
  const { expectedWorkspace = app.state?.workspaceKey, expectedEpoch = app.state?.account?.generation } = options;
  const stillCurrent = () => expectedWorkspace === app.state?.workspaceKey && expectedEpoch === app.state?.account?.generation;
  const response = await fetch('/api/' + path, { method, credentials: 'same-origin', signal: options.signal, headers: { 'Content-Type': 'application/json', 'X-Tormie-Prototype': '1', 'X-Tormie-Workspace': expectedWorkspace || 'signed-out', 'X-Tormie-Epoch': String(expectedEpoch ?? '') }, body: data ? JSON.stringify(data) : undefined });
  // A restarted helper issues a new prototype cookie. Take it once and retry.
  if (response.status === 401 && response.headers.get('X-Tormie-Prototype-Session') === 'required' && !options.retried) {
    try { await fetch('/', { credentials: 'same-origin', cache: 'no-store', signal: options.signal }); } catch (error) { if (error.name === 'AbortError') throw error; }
    if (!stillCurrent()) throw new Error('The workspace changed before this request finished.');
    return api(path, data, method, { ...options, expectedWorkspace, expectedEpoch, retried: true });
  }
  const result = await response.json(); if (!path.startsWith('account/') && expectedWorkspace && (expectedWorkspace !== app.state?.workspaceKey || expectedEpoch !== app.state?.account?.generation)) throw new Error('The workspace changed before this request finished.'); if (!response.ok) throw Object.assign(new Error(result.error || 'This action could not finish.'),{status:response.status,...(/^[a-z][a-z0-9_]{0,63}$/.test(result.code||'')?{code:result.code}:{})}); return result;
}
async function saveLocalCapture(payload) {
  const {recordId,record}=await api('records?receipt=local',payload);
  if(!recordId||record?.id!==recordId||record.version!==1||record.text!==payload.text)
    throw Error('The saved original could not be verified. Retry this unchanged note.');
  return record;
}
function toast(text) { $('#toast').textContent = text; $('#toast').classList.add('toast-visible'); clearTimeout(toast.timer); toast.timer = setTimeout(() => $('#toast').classList.remove('toast-visible'), 4500); }
function agent(id) { return app.state.agents.find(item => item.id === id); }
function record() { return [...tagNavigation.state.records,...app.state.records, ...(app.selectedItem ? [app.selectedItem] : []), ...(app.olderRecords || []), ...(app.searchResult || [])].find(item => item.id === app.selectedRecord); }
function currentThread() {
  if(app.page==='chat')return app.state.threads.find(thread=>thread.id===app.selectedThread&&thread.direct&&thread.agentId===app.selectedAgent);
  const all = app.state.threads.filter(thread => thread.recordId === app.selectedRecord);
  if(!app.selectedThread&&app.insightDraft?.recordId===app.selectedRecord)return app.insightDraft;
  return all.find(thread => thread.id === app.selectedThread) || [...all].reverse().find(thread => thread.recordVersion === record()?.version) || all.at(-1);
}
async function openCardInsight(item){
 if(unavailableSource(item))throw new Error('This saved original is unavailable.');
 if(item.cloud&&app.state.account.capabilities?.conversation_context_management)return openAccountWorkspace('conversation',{card:cardSource(item),insight:true});
 const target=cardInsightTarget(app.state,item,app.selectedAgent),owner=cardOwner();
 app.selectedRecord=item.id;app.selectedItem=item;app.selectedThread=target.provisional?null:target.id;app.insightDraft=target.provisional?target:null;
 app.hideInspector=false;app.page='records';app.modal=null;
 app.insightLoading=target.provisional&&native&&app.state.account.status==='signed_in';render();
 if(app.insightLoading){
  try{const saved=await accountWorkspace().voiceDrafts.read('mac-'+target.id);if(owner!==cardOwner()||app.insightDraft!==target)return;if(saved&&!replyDrafts.has(draftKey(target.id))){replyDrafts.set(draftKey(target.id),saved);app.reply=saved.text||'';app.replyEnvelope=saved.envelope||{recipient_agent_ids:target.agentId?[target.agentId]:[],mentions:[],dispatch_mode:target.agentId?'single':'none'};}}
  finally{if(owner===cardOwner()&&app.insightDraft===target){app.insightLoading=false;render();}}
 }
 document.getElementById('reply')?.focus({preventScroll:true});
}
async function sendInsightDraft(thread){
 if(app.busy||app.insightLoading||!app.reply.trim())return;
 const envelope=composerEnvelope('reply');
 if(envelope.recipient_agent_ids.length!==1)throw new Error('Choose one Agent for this first question. Invite another from the conversation menu.');
 const recipient=agent(envelope.recipient_agent_ids[0]);if(!recipient?.enabled)throw new Error('This Agent is unavailable. Your question is kept.');
 const owner=cardOwner(),submitted=app.reply,key=JSON.stringify([owner,thread.id,submitted,envelope]);
 if(app.replySend?.key!==key)app.replySend={key,receipt:crypto.randomUUID()};
 const receipt=app.replySend.receipt;app.insightSending=thread.id;app.busy=true;render();
 try{
  const result=await api('records/'+thread.recordId+'/invite',{agentId:recipient.id,expectedVersion:thread.recordVersion,text:submitted,receipt});
  if(owner!==cardOwner())return;
  const writer=writerKey(thread.id,0);
  await replyDraftWrites.get(writer)?.writing;
  if(owner!==cardOwner())return;
  const draft=replyDrafts.get(draftKey(thread.id));
  const unchanged=!draft||draft.text===submitted&&JSON.stringify(draft.envelope)===JSON.stringify(envelope);
  if(unchanged){replyDrafts.delete(draftKey(thread.id));replyDraftWrites.delete(writer);if(native)await accountWorkspace().voiceDrafts.remove('mac-'+thread.id);}
  if(owner!==cardOwner())return;
  const viewing=app.insightDraft===thread&&!app.hideInspector;
  app.state=result.state;
  if(viewing){app.selectedThread=result.threadId;app.insightDraft=null;app.revealReply=result.runId;if(unchanged)app.reply='';else{replyDrafts.set(draftKey(result.threadId),draft);}}
  if(app.replySend?.key===key)app.replySend=null;
 }finally{if(owner===cardOwner()){app.insightSending=null;app.busy=false;render();}}
}
function localStopTarget(thread) {
  if(!thread || !isStopReplyCommand(app.reply) || app.replyEnvelope.researchRefs?.length || app.replyEnvelope.mentions?.length)return;
  const run=runForThread(thread.id);
  return active(run)?run:undefined;
}
// A follow-up can already be visible while the previous turn is still running.
function runForThread(id) {
  const runs = app.state.runs.filter(run => run.threadId === id);
  return runs.find(run => active(run) && run.status !== 'queued')
    || runs.find(active) || runs.at(-1);
}
function dot(run, sage = false) { return '<span class="dot ' + (run?.status === 'failed' ? 'failed' : active(run) ? 'running' : sage ? 'sage' : '') + '"></span>'; }
function button(action, text, cls = '', extra = '') { return '<button class="button ' + cls + '" data-action="' + action + '" ' + extra + '>' + text + '</button>'; }
function iconButton(action, name, title, extra = '') { return '<button class="icon-button" data-action="' + action + '" aria-label="' + title + '" title="' + title + '" ' + extra + '>' + icon(name, 18) + '</button>'; }

let cardMenuRequest=0;
const cardOwner=()=>JSON.stringify([app.state?.workspaceKey,app.state?.account?.generation]);

function macNoteSearch() {
  if (!noteSearch) {
    const archiveHistory = new Map();
    noteSearch = createMacNoteSearch({
      getOwner:cardOwner,
      getCached:()=>app.state?.records || [],
      getCacheRevision:()=>app.state?.recordsRevision,
      async localPage(filter,cursor,signal) {
        const params = new URLSearchParams({q:filter.query,tag:filter.tag,kind:filter.kind,sort:filter.sort||'newest'});
        if (filter.cutoff!==null) params.set('cutoff',String(filter.cutoff));
        if(filter.from)params.set('captured_from',filter.from);
        if(filter.before)params.set('captured_before',filter.before);
        if (cursor) {
          const {offset,revision,sort='newest'} = JSON.parse(cursor);
          if(sort!==(filter.sort||'newest'))throw Object.assign(new Error('Search order changed.'),{status:409});
          params.set('offset',String(offset));
          params.set('revision',String(revision));
        }
        const page = await api('records/search?'+params,undefined,'GET',{signal});
        return {...page,next_cursor:page.next_offset===null?null:
          JSON.stringify({offset:page.next_offset,revision:page.revision,sort:filter.sort||'newest'})};
      },
      async remotePage(filter,cursor,signal) {
        const params = new URLSearchParams({q:filter.query,tag:filter.tag,limit:'60',sort:filter.sort||'newest'});
        if(filter.query){params.set('match','keywords');params.set('timezone',Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC');}
        if(filter.from)params.set('captured_from',filter.from);
        if(filter.before)params.set('captured_before',filter.before);
        if (cursor) params.set('cursor',cursor);
        return accountWorkspace().voiceRequest('/records?'+params,{signal});
      },
      async readNote(id,where,signal) {
        const result = where==='remote'
          ? await accountWorkspace().voiceRequest('/records/'+encodeURIComponent(id),{signal})
          : await api('records/search?'+new URLSearchParams({id}),undefined,'GET',{signal});
        return result.record;
      },
      assetURL(asset,note,where) {
        if (app.state.account.status!=='signed_in') return null;
        const params=new URLSearchParams({workspace:app.state.workspaceKey,epoch:String(app.state.account.generation)});
        if (where==='remote') params.set('record',note.id);
        return '/api/account/assets/'+encodeURIComponent(asset.id)+'?'+params;
      },
      storageFor:()=>app.state.account.status==='signed_in' ? accountWorkspace().voiceDrafts : {
        async read(key) { return archiveHistory.get(cardOwner()+key); },
        async save(key,value) { archiveHistory.set(cardOwner()+key,value); },
      },
    });
  }
  return noteSearch;
}
function openLocalSearch(toggle = false) {
  if (app.modal || app.quickNote || app.page!=='records') return;
  closeSidebarMore();
  closeNoteFilter();
  macNoteSearch().open({
    account:false,tag:tagNavigation.state.scope,getTrigger:()=> $('[data-mac-note-search]'),toggle,
    mount:localPane?.querySelector('#local-note-search-slot'),
    onReference:app.state.account.status==='signed_in'?source=>(commonDesktop||accountWorkspace()).reference(source):undefined,
  });
}
function insightSources(run, thread = app.state?.threads.find(item => item.id === run?.threadId)) {
  return collectInsightSources({thread,run,runs:app.state?.runs || []});
}
function citationSources(anchor) {
  const context=anchor.closest('[data-citation-run]');
  const run=app.state?.runs.find(item=>item.id===context?.dataset.citationRun);
  return run ? insightSources(run) : [];
}
async function readInsightSource(source,{signal,offset=0,length=1600}={}) {
  if(signal?.aborted)throw new DOMException('This source preview closed.','AbortError');
  if(app.state?.account?.status==='local_archive') {
    if(typeof source.quote!=='string')throw new Error('This archived source is unavailable.');
    const chars=[...source.quote],text=chars.slice(offset,offset+length).join('');
    return {ref:source,text,coordinate:source.coordinate,range_codepoints:[offset,Math.min(chars.length,offset+length)],total_codepoints:chars.length,text_truncated:source.quote_truncated===true||offset+length<chars.length,next_offset:offset+length<chars.length?offset+length:null,captured_at:source.captured_at};
  }
  const response=await api('research/read',{record_id:source.record_id,version:source.version,coordinate:source.coordinate,...(source.source_hash?{source_hash:source.source_hash}:{}),offset,length},'POST',{signal});
  return validateInsightRead(source,response.result);
}
const cardCitations=createCardCitations({root:document,getOwner:()=>!workspaceGate&&['local_archive','signed_in'].includes(app.state?.account?.status)?cardOwner():null,
  resolveSource:anchor=>resolveInsightCitation(anchor,citationSources(anchor)),loadSource:readInsightSource,onOpenSource:source=>openResearchSource(source)});
const recordTrash=createRecordTrash({getOwner:cardOwner,request:(path,options={})=>{
  if(options.method==='DELETE')return api(path.slice(1),{expectedVersion:options.body.expected_version,expectedUpdatedAt:options.body.expected_updated_at,receipt:options.idempotencyKey},'DELETE');
  if(path.endsWith('/restore'))return api(path.slice(1),{...options.body,receipt:options.idempotencyKey},'POST');
  return api(path.slice(1));
},onDeleted:async(id,result)=>{
  viewRequest++;searchGeneration++;app.viewRefreshing=false;recordPageAttempt=null;recordPageFailure=null;tagNavigation.recordDeleted(id);
  if(app.selectedRecord===id){app.selectedRecord=null;app.selectedItem=null;app.selectedThread=null;}
  app.olderRecords=(app.olderRecords||[]).filter(item=>item.id!==id);app.searchResult=app.searchResult?.filter(item=>item.id!==id);
  if(app.tagReturn){app.tagReturn.olderRecords=app.tagReturn.olderRecords?.filter(item=>item.id!==id);app.tagReturn.searchResult=app.tagReturn.searchResult?.filter(item=>item.id!==id);}
  updateState(result.state);await refreshView();render();
},onRestored:async(record,result)=>{updateState(result.state);await refreshView();render();},onDeleteConflict:async()=>{
  const owner=cardOwner(),result=await api('account/sync',{});
  if(owner!==cardOwner()||JSON.stringify([result.workspaceKey,result.account?.generation])!==owner)return;
  updateState(result);await refreshView();if(owner===cardOwner())render();
},onError:error=>toast(error.message)});

const tagNavigation=createTagNavigation({request:api,getOwner:cardOwner,getQuery:()=>app.search,onChange:()=>render(),icon,escape:esc});
const sidebarLayout=createSidebarLayout({getIdentity:cardOwner});
const captureLayout=createCaptureLayout({getIdentity:cardOwner});
const discussionLayout=createDiscussionLayout({getIdentity:cardOwner,onClose:closeDiscussion,isComposing:()=>composing});
let closingLocalDiscussion=null;
function closeDiscussion(){
  app.hideInspector=true;
  render();
  const opener=app.page==='conversations'
    ? $('.directory-row[aria-current="true"]')||$('#directory-query')
    : document.getElementById(app.discussionOpener);
  if(opener?.getClientRects().length)opener.focus({preventScroll:true});
  else captureEditor.focus();
}
function localDiscussionScope(){
  const thread=currentThread();
  return JSON.stringify([cardOwner(),app.page,app.selectedRecord,thread?.id,thread?.runtimeGeneration||0]);
}
const localDiscussionIsClosing=()=>closingLocalDiscussion?.pane.isConnected&&
  closingLocalDiscussion.scope===localDiscussionScope();
function closeDiscussionFromShortcut(pane){
  if(localDiscussionIsClosing())return;
  const scope=localDiscussionScope(),thread=currentThread();
  const generation=thread?.runtimeGeneration||0;
  const draft=replyDraftWrites.get(writerKey(thread?.id,generation));
  const finish=()=>{
    if(pane.isConnected&&scope===localDiscussionScope())closeDiscussion();
  };
  if(thread?.provisional&&draft?.pending&&!draft.writing)retainReply(thread,app.reply,app.replyEnvelope,generation);
  if(draft?.writing){
    const closing={pane,scope};
    closingLocalDiscussion=closing;
    void draft.writing.then(()=>{
      if(!draft.pending&&!draft.conflict)finish();
    }).finally(()=>{if(closingLocalDiscussion===closing)closingLocalDiscussion=null;});
  }else if(!draft?.pending&&!draft?.conflict)finish();
}
if(native){
  const localDiscussion='.workspace > .inspector:not(.agent-chat),.desktop-local-pane > .inspector:not(.agent-chat)';
  const accountDiscussion='dialog[open]:is(.card-discussion-pane,.mac-conversation-detail)';
  let activeDiscussion=null;
  const trackDiscussion=event=>{
    activeDiscussion=event.target.closest?.(localDiscussion+','+accountDiscussion)??null;
  };
  document.addEventListener('focusin',trackDiscussion,true);
  document.addEventListener('pointerdown',event=>{
    if(event.button===0)trackDiscussion(event);
  },true);
  window.addEventListener('tormie-command-w',event=>{
    if(localDiscussionIsClosing()||document.querySelector(accountDiscussion+'[data-discussion-closing]')){
      event.preventDefault();
      return;
    }
    const pane=activeDiscussion;
    if(!pane?.isConnected||!pane.getClientRects().length||pane.closest('[inert]')||app.modal)return;
    if(pane.matches(localDiscussion)){
      event.preventDefault();
      if(!composing)closeDiscussionFromShortcut(pane);
    }else if(pane.matches(accountDiscussion)&&!pane.dispatchEvent(new Event('tormie-close-discussion',{cancelable:true}))){
      event.preventDefault();
    }
  });
}
const inlineEditor=createInlineCardEditor({
  getIdentity:cardOwner,getRecord:findRecord,saveRecord:(id,payload)=>api('records/'+encodeURIComponent(id),payload,'PATCH'),
  storage:()=>app.state?.account?.status==='signed_in'?accountWorkspace().cardEdits:null,
  editMedia:()=>app.state?.account?.status==='signed_in'?accountWorkspace().editMedia:null,
  onChange:()=>render(),
  onSaved:state=>{
    if(state.records){
      if(state.records.some(item=>(findRecord(item.id)?.version||0)>item.version))render();else updateState(state);
      void api('state').then(updateState).catch(()=>{});
    }else{
      const owner=cardOwner();
      render();
      void api('account/sync',{}).then(next=>{
        if(owner!==cardOwner()||owner!==JSON.stringify([next.workspaceKey,next.account?.generation]))return;
        updateState(next);void refreshView();
      }).catch(()=>{});
    }
    void refreshView();toast('Edit saved.');
  },icon,escape:esc
});
const unavailableSource=item=>!item||item.remoteDeleted||app.state?.records?.some(current=>current.id===item.id&&current.remoteDeleted);
const cardMenu=createCardMenu({getIdentity:cardOwner,icon,unavailable:(action,item)=>unavailableSource(item)&&['ask','reference','discuss'].includes(action)?'The original is unavailable.':null,onAction:async(action,item,context)=>{
  try{await performCardAction(action,item,context);}catch(error){if(context.isCurrent())toast(error.message);}
}});
function findRecord(id){return [...tagNavigation.state.records,...(app.state?.records||[]),...(app.searchResult||[]),...(app.olderRecords||[]),...(app.selectedItem?[app.selectedItem]:[])].find(item=>item.id===id);}
const cardSource=item=>({record_id:item.id,version:item.version,quote:item.text,purpose:'reference'});
async function openCardMenu(anchor,id){
  const request=++cardMenuRequest,owner=cardOwner(),cached=findRecord(id);if(!cached)return;
  try{
    const result=await api('records/'+encodeURIComponent(id)+'/card?version='+cached.version);
    const resolveAnchor=()=>[...document.querySelectorAll('[data-action="record-menu"]')].find(button=>button.dataset.id===id);
    if(request===cardMenuRequest&&owner===cardOwner()&&resolveAnchor())cardMenu.open({anchor:anchor.isConnected?anchor:resolveAnchor(),resolveAnchor,record:{...result.record,canDeleteFromAccount:result.canDeleteFromAccount}});
  }catch(error){if(request===cardMenuRequest&&owner===cardOwner())toast(error.message);}
}
async function performCardAction(action,item,context){
  if(!context.isCurrent())return;
  const shared=app.state.account.status==='signed_in',source=cardSource(item);
  if(action==='edit'){app.modal=null;renderModal();return inlineEditor.start(item,document.querySelector('[data-record="'+CSS.escape(item.id)+'"] .record-body')?.getBoundingClientRect().height||0);}
  if(action==='share')return accountWorkspace().shareNote(item);
  if(action==='copy-text'||action==='copy-link'){await navigator.clipboard.writeText(action==='copy-link'?recordLink(item):item.text);if(context.isCurrent())toast(action==='copy-link'?'Note link copied.':'Original copied.');return;}
  if(action==='export-markdown')return accountWorkspace().exportFile({blob:new Blob([item.text],{type:'text/markdown;charset=utf-8'}),filename:'tormie-note-v'+item.version+'.md',isCurrent:context.isCurrent});
  if(action==='pin'){const result=await api('records/'+item.id+'/pin',{pinned:!item.pinned,expectedVersion:item.version},'PUT');if(context.isCurrent()){updateState(result.state);toast(result.pinned?'Pinned on this Mac.':'Unpinned on this Mac.');}return;}
  if(action==='open-window'||action==='floating'){
    if(native){const result=await nativeRequest('openRecordWindow',{recordID:item.id,version:item.version,floating:action==='floating'});if(result?.error)throw new Error(result.error);}
    else{if(action==='floating')throw new Error('Floating windows are available in the Mac app.');const query=new URLSearchParams({record:item.id,version:item.version,workspace:app.state.workspaceKey,epoch:app.state.account.generation});window.open('/record-window.html?'+query,'_blank','noopener');}
    return;
  }
  if(action==='related'){
    const result=await api('records/'+item.id+'/related?version='+item.version);if(!context.isCurrent())return;
    app.modal={type:'card-related',source:item,records:result.records,owner:cardOwner()};renderModal();return;
  }
  if(action==='delete'){
    if(item.canDeleteFromAccount===false)throw new Error('Account deletion requires an updated account service.');
    if(inlineEditor.isEditing(item.id))throw new Error('Save or discard this note’s edit before deleting it.');
    await recordTrash.remove(item);return;
  }
  if(unavailableSource(item)&&['ask','reference','discuss'].includes(action))throw new Error('The original is unavailable.');
  if(action==='ask'){
    app.selectedRecord=item.id;app.selectedItem=item;app.selectedThread=null;app.hideInspector=false;
    app.modal={type:app.state.agents.some(agent=>agent.enabled)?'invite':'discover',source:item,owner:cardOwner()};renderModal();return;
  }
  if(shared){
    if(action==='reference')return (commonDesktop||accountWorkspace()).reference(source);
    if(action==='annotate')return openAccountWorkspace('annotation',{source:{...source,purpose:'annotation'}});
    if(action==='edit'||action==='original'||action==='reminder')return openAccountWorkspace('records',{source,edit:action==='edit',reminder:action==='reminder'});
  }
  if(action==='reference'||action==='annotate'||action==='reminder')throw new Error('Sign in to use this account feature.');
  app.selectedRecord=item.id;app.selectedItem=item;app.selectedThread=null;
  const cached=findRecord(item.id);
  app.modal=action==='edit'?{type:'edit-record',expectedVersion:item.version,editText:item.text}:{type:'card-original',source:item,owner:cardOwner(),versions:[...new Set([...(cached?.versions||[]).map(value=>value.version),cached?.version||item.version])].sort((a,b)=>b-a)};renderModal();
}

function updateComposerText(composer,text) {
  const key=composer+'Envelope',researchRefs=app[key].researchRefs;
  app[key]=reconcileMentions(app[composer],text,app[key]);app[composer]=text;
  if(composer==='reply'&&researchRefs)app[key].researchRefs=researchRefs;
  if(composer==='reply')retainReply(currentThread(),text,app[key]);
  if(composer==='capture'&&app.recipient==='mentions'&&!app[key].recipient_agent_ids.length)app.recipient='none';
  if(composer==='capture'&&app.state?.account?.status==='signed_in')void accountWorkspace().keepWritingDraft(text,app[key]);
}
function composerRecipients(composer) {return app[composer+'Envelope'].recipient_agent_ids.map(id=>{const item=agent(id);return {id,...item,name:item?.name||app[composer+'Envelope'].mentions.find(value=>value.agent_id===id)?.display||'Unavailable Agent',unavailable:!item||!item.enabled||(item.kind==='tormie'?item.accountSetup?.status!=='ready':!localConnection(item,app.state).connected)};});}
let attachments=[];
const isLocal=()=>app.state?.account?.status==='local_archive';
const localText=()=>localCopy(app.state?.localLanguage);
function selectAttachments(files){
  if(!isLocal()||app.captureSaving)return;
  const next=[...attachments,...files];
  if(next.length>12||next.reduce((n,file)=>n+file.size,0)>12*1024*1024||next.some(file=>!file.size))return toast('Choose up to 12 non-empty files, 12 MB in total.');
  attachments=next;render();refreshRouting();
}
document.addEventListener('change',async event=>{
  if(event.target.id!=='local-language'||!isLocal())return;
  try{updateState(await api('local-language',{language:event.target.value}));renderModal();}
  catch(error){toast(error.message);}
});
function captureSaveLabel() {
  const recipients=composerRecipients('capture');
  if(isLocal()&&localText().lang!=='en'&&!recipients.length&&app.recipient!=='rules')return localText().t('capture.save');
  if(agent(app.recipient))return 'Save with brief reply from '+agent(app.recipient).name;
  return recipients.length>1?'Save & ask separately':recipients.length?'Save & ask '+recipients[0].name:app.recipient==='rules'?'Save with rules':'Save only';
}
function captureSaveText() {
  const count=app.captureEnvelope.recipient_agent_ids.length;
  if(isLocal()&&!count)return localText().t('capture.save');
  return agent(app.recipient)?'Save':count>1?'Ask separately':count?'Save & ask':'Save';
}
function captureSaveMarkup(){return '<span>'+esc(captureSaveText())+'</span>';}
function activeRecipientIds() {
  const composer=app.page==='chat'?'reply':app.activeComposer==='capture'?'capture':!app.hideInspector&&currentThread()?'reply':'capture';
  return app[composer+'Envelope']?.recipient_agent_ids||[];
}
function routingMarkup(composer) {
  return recipientStripMarkup({recipients:composerRecipients(composer),envelope:app[composer+'Envelope'],composer});
}
function openRecipientChoices(id,composer) {
  if(!app[composer+'Envelope'].recipient_agent_ids.includes(id))return;
  app.activeComposer=composer;app.mentionQuery={composer,query:'',text:app[composer],mode:'recipient',previousId:id};app.mentionIndex=0;refreshRouting();refreshMentionPicker();
  if(composer==='capture')captureEditor.focus();else $('#reply')?.focus({preventScroll:true});
}

function refreshRouting() {
  if(!app.state)return;
  for(const composer of ['capture','reply']) {const target=document.querySelector('#'+composer+'-routing');if(target)target.innerHTML=routingMarkup(composer);}
  const hasMedia=isLocal()?attachments.length>0:sharedWorkspaceHost?.inlineMedia?.hasMedia()&&app.state.account.status==='signed_in';
  const saving=!!(app.captureSaving||app.mediaSaving);
  const save=document.querySelector('[data-action="save-record"]');if(save){save.setAttribute?.('aria-busy',String(saving));save.innerHTML=saving?'Saving…':hasMedia?'<span>'+localText().t('capture.save')+'</span>':captureSaveMarkup();save.setAttribute?.('aria-label',saving?'Saving original note':hasMedia?'Save original note':captureSaveLabel());save.title=(hasMedia?'Save original note':captureSaveLabel())+' (⌘ Return)';save.disabled=(!app.capture.trim()&&!hasMedia)||app.busy||saving;}
  const picker=document.querySelector('#capture-recipient');if(picker?.tagName==='SELECT'){if(app.recipient==='mentions'&&![...picker.options].some(option=>option.value==='mentions')){const option=document.createElement('option');option.value='mentions';option.textContent='Selected Agents';picker.append(option);}picker.value=app.recipient;}
  const reply=document.querySelector('[data-action="send-reply"]');if(reply){reply.setAttribute?.('aria-busy',String(!!app.renderedThread&&(app.replySending===app.renderedThread||app.insightSending===app.renderedThread)));reply.title='Send (Enter; Shift+Enter for a new line)';reply.setAttribute?.('aria-label',app.replyEnvelope.recipient_agent_ids.length>1?'Ask separately':'Send follow-up');reply.disabled=(currentThread()?.direct&&!canChatAgent(agent(currentThread().agentId)))||!app.reply.trim()||!app.replyEnvelope.recipient_agent_ids.length||app.busy||app.insightLoading||!!active(runForThread(currentThread()?.id))&&!canQueueReply(currentThread())&&!localStopTarget(currentThread())||!!currentThread()?.requiresNewConversation||!!replyDraftWrites.get(writerKey(app.renderedThread,app.renderedGeneration||0))?.conflict;}
  const replyInput=document.querySelector('#reply');replyInput?.setAttribute?.('aria-label',app.replyEnvelope.recipient_agent_ids.length?'Reply to '+composerRecipients('reply').map(item=>item.name).join(', '):'Choose an Agent with @');
  document.querySelector('.capture')?.classList?.toggle('has-recipients',!!app.captureEnvelope.recipient_agent_ids.length);
  if(picker?.tagName==='SELECT')picker.hidden=!!app.captureEnvelope.recipient_agent_ids.length;
  const current=activeRecipientIds();
  for(const node of document.querySelectorAll('.agent-nav[data-id]')) {const selected=app.page==='records'&&current.includes(node.dataset.id);node.classList?.toggle('recipient-current',selected);node.setAttribute?.('data-recipient-active',String(selected));}
  for(const node of document.querySelectorAll('[data-action="choose-recipient"]'))node.setAttribute('aria-expanded',String(app.mentionQuery?.mode==='recipient'&&app.mentionQuery.previousId===node.dataset.id&&app.mentionQuery.composer===node.dataset.composer));
}
function mentionCandidates() {
  const query=app.mentionQuery?.query.toLocaleLowerCase()||'';
  return (app.state?.agents||[]).filter(item=>item.name.toLocaleLowerCase().includes(query)).map(item=>{const readiness=agentReadiness(item,localConnection(item,app.state),app.state.runs);return {...item,availability:readiness.text,availabilityTone:!item.enabled||(item.kind==='tormie'?item.accountSetup?.status!=='ready':!localConnection(item,app.state).connected)?'attention':readiness.tone};});
}
function refreshMentionPicker() {
  for(const node of document.querySelectorAll('[data-action="choose-recipient"]'))node.setAttribute('aria-expanded',String(app.mentionQuery?.mode==='recipient'&&app.mentionQuery.previousId===node.dataset.id&&app.mentionQuery.composer===node.dataset.composer));
  for(const composer of ['capture','reply']) {
    const target=document.querySelector('#'+composer+'-mention-picker');if(!target)continue;
    const choices=mentionCandidates();target.innerHTML=app.mentionQuery?.composer===composer?mentionPickerMarkup(choices,app.mentionIndex,composer,app[composer+'Envelope'].recipient_agent_ids):'';
    const panel=target.querySelector?.('.mention-picker');if(!panel||!target.getBoundingClientRect)continue;
    const rect=target.getBoundingClientRect(),height=window.innerHeight||800,titlebar=document.querySelector('.topbar')?.getBoundingClientRect?.().bottom||44;
    const below=height-rect.top-21,above=rect.top-titlebar-20;
    const ideal=Math.min(400,choices.length*66+72),placement=below>=Math.min(ideal,220)||below>=above?'below':'above';
    target.dataset.placement=placement;panel.style.maxHeight=Math.max(110,Math.min(400,placement==='below'?below:above))+'px';
    const highlighted=panel.querySelector('.highlighted');
    if(highlighted){const head=panel.querySelector('.mention-picker-heading')?.offsetHeight||0,foot=panel.querySelector('.mention-picker-footer')?.offsetHeight||0,top=highlighted.offsetTop,bottom=top+highlighted.offsetHeight;
      if(top<panel.scrollTop+head+6)panel.scrollTop=Math.max(0,top-head-6);
      else if(bottom>panel.scrollTop+panel.clientHeight-foot-6)panel.scrollTop=bottom-panel.clientHeight+foot+6;
    }
  }
}
function updateMentionQuery(composer,info) {
  if(composer==='reply'&&currentThread()?.direct){app.mentionQuery=null;return;}
  app.activeComposer=composer;
  const query=info?.collapsed&&!composing?findMentionQuery(info.text,info.caret,info):null;
  app.mentionQuery=query?{...query,composer,text:info.text}:null;app.mentionIndex=0;refreshMentionPicker();
}
function chooseMention(id,composer) {
  const query=app.mentionQuery;if(!query||query.composer!==composer||query.text!==app[composer])return;
  const selected=agent(id);if(!selected)return;
  app.activeComposer=composer;
  const replacing=query.mode==='recipient';
  const next=replacing?changeRecipientSelection(app[composer],query.previousId,selected,app[composer+'Envelope']):selectMention(app[composer],query,selected,app[composer+'Envelope']);
  let text=app[composer];
  if(next.replacement!==null) {
    const previous=app[composer+'Envelope'].mentions.find(item=>item.agent_id===query.previousId);
    const range=replacing?{...query,start:next.replace_start,end:previous.range_utf16[1],query:previous.display,replace_end:next.replace_end}: {...query,replace_end:next.replace_end};
    if(composer==='capture')text=captureEditor.replaceMention(range,next.replacement);
    else {const input=$('#reply');if(input?.value!==query.text||!replacing&&(input.selectionStart!==query.end||input.selectionEnd!==query.end))return;input.setRangeText(next.replacement,range.start,next.replace_end,'end');text=input.value;input.focus({preventScroll:true});}
  }
  if(text===null||text===undefined){app.mentionQuery=null;refreshMentionPicker();toast('Choose Markdown source to select this mention. Your draft is unchanged.');return;}
  app[composer]=text;app[composer+'Envelope']=reconcileMentions(next.text,text,next);
  if(composer==='reply')retainReply(currentThread(),text,app.replyEnvelope);
  if(composer==='capture')app.recipient='mentions';app.mentionQuery=null;refreshRouting();refreshMentionPicker();
}

function composerEnvelope(composer) {
  const result=validateMentionEnvelope(app[composer],app[composer+'Envelope'],app.state.agents);
  for(const id of result.recipient_agent_ids) {
    const item=agent(id);
    if(!item.enabled||(item.kind==='tormie'?item.accountSetup?.status!=='ready':!localConnection(item,app.state).connected))throw new Error(item.name+' is unavailable. Your draft is kept. Choose another Agent or Save only.');
  }
  return result;
}

function closeSidebarMore(focus=false) {
  app.sidebarMoreOpen=false;
  const menu=$('#sidebar-more-menu');if(menu)menu.hidden=true;
  const toggle=menu?.parentElement.querySelector('#sidebar-more-toggle');toggle?.setAttribute('aria-expanded','false');
  if(focus)toggle?.focus({preventScroll:true});
}
function positionSidebarMore() {
  if(!app.sidebarMoreOpen)return;
  if(app.sidebarMoreOwner!==cardOwner()){closeSidebarMore();return;}
  const menu=$('#sidebar-more-menu'),anchor=$('#sidebar-more-toggle');if(!menu||!anchor)return;
  const rect=anchor.getBoundingClientRect(),bounds=menu.getBoundingClientRect(),margin=8;
  menu.style.left=Math.max(margin,Math.min(rect.right+8,innerWidth-bounds.width-margin))+'px';
  menu.style.top=Math.max(44,Math.min(rect.top,innerHeight-bounds.height-margin))+'px';
}
function topbar(authorized = true) {
  return `<header class="topbar ${app.sidebarOpen?'drawer-open':''}"><span class="native-window-space" aria-hidden="true"></span>${authorized && !app.quickNote ? iconButton('toggle-sidebar', 'sidebar', 'Toggle sidebar', 'id="sidebar-toggle"') : ''}${app.quickNote ? '<span class="quick-title">Quick note</span>' : !authorized ? '<span class="wordmark chrome-wordmark">Tormie</span>' : ''}<div class="titlebar-drag"></div>${authorized ? `<div class="window-actions">${iconButton('toggle-pin','pin',app.pinned ? 'Stop keeping on top' : 'Keep on top',`aria-pressed="${app.pinned}"`)}${iconButton('toggle-quick',app.quickNote ? 'expand' : 'shrink',app.quickNote ? 'Expand window' : 'Quick note',`aria-pressed="${app.quickNote}"`)}</div>` : ''}</header>`;
}
function localAgentPortrait(agent) {
  return '<span class="agent-identity" data-kind="'+esc(agent.kind)+'" aria-hidden="true">'+agentPortrait(agent)+'</span>';
}

// Older signed-in hosts still render this navigation outside the shared desktop.
function refreshLegacyNavigation(){
  if(commonDesktop||!capabilityIdentity())return;
  const {t}=presentation(capabilityIdentity());
  for(const [id,key] of Object.entries({'nav-records':'notes','nav-tags':'tags','more-toggle':'more','more-settings':'settings','more-host':'local','more-trash':'trash','more-library':'library','more-agents':'agent'})){
    const button=document.getElementById('sidebar-'+id);
    const label=button?.querySelector(':scope > span');
    if(!label)continue;
    const value=t('nav.'+key);
    label.textContent=value;
    if(button.hasAttribute('title'))button.title=value;
    if(button.hasAttribute('aria-label')){
      const count=button.querySelector('.nav-count');
      button.setAttribute('aria-label',value+(count?' '+count.textContent:''));
    }
  }
}
window.addEventListener('tormie-interface-change',refreshLegacyNavigation);
window.addEventListener('languagechange',refreshLegacyNavigation);
function sidebar() {
  const {t}=isLocal()?localText():presentation(capabilityIdentity());
  const selected=app.page==='records'&&(tagNavigation.state.open||tagNavigation.state.scope)?'tags':app.page==='setup'||app.page==='profile'?'agents':app.page;
  const pages=['records','tags'];
  const names={records:t('nav.notes'),conversations:isLocal()&&localText().lang!=='en'?t('nav.conversation'):'Conversations',conversation:'Conversation','account-agent':'Account Agent',tags:t('nav.tags'),agents:t('nav.agent'),library:t('nav.library'),activity:isLocal()?localText().label('activity'):'Activity',trash:t('nav.trash')};
  const symbols={conversations:'conversation',trash:'trash',conversation:'conversation','account-agent':'agentSpace',tags:'hash'};
  let navigation=pages.map(page=>desktopNavItem({id:'sidebar-nav-'+page,label:names[page],symbol:icon(symbols[page]||page,18),selected:selected===page,count:page==='records'?app.state.recordsTotal:null,attributes:'data-action="nav" data-page="'+page+'"',expanded:page==='tags'?tagNavigation.state.open:undefined,after:page==='tags'?tagNavigation.markup():''})).join('');
  const secondary=['conversations',...(app.state.account.status==='signed_in'?['account-agent']:[]),'agents','library','activity','trash'];
  navigation+=`<div class="sidebar-more"><button id="sidebar-more-toggle" data-action="toggle-sidebar-more" aria-label="${esc(t('nav.more'))}" title="${esc(t('nav.more'))}" aria-haspopup="menu" aria-controls="sidebar-more-menu" aria-expanded="${Boolean(app.sidebarMoreOpen)}">${icon('more',18)}<span>${esc(t('nav.more'))}</span></button><div id="sidebar-more-menu" class="sidebar-more-menu" role="menu" aria-label="More workspace options" ${app.sidebarMoreOpen?'':'hidden'}>${secondary.map(page=>`<button id="sidebar-more-${page}" role="menuitem" data-action="nav" data-page="${page}">${icon(symbols[page]||page,17)}<span>${names[page]}</span></button>`).join('')}<button id="sidebar-more-assistant" role="menuitem" data-action="assistant-settings" aria-label="Tormie assistant settings">${icon('agentSpace',17)}<span>Assistant settings</span></button><div role="separator"></div><button id="sidebar-more-reinstall" role="menuitem" data-action="prepare-reinstall"><span>Prepare for reinstall…</span></button><button id="sidebar-more-host" role="menuitem" data-action="host">${icon('laptop',17)}<span>${esc(t('nav.local'))}</span></button><button id="sidebar-more-settings" role="menuitem" data-action="account">${icon('settings',17)}<span>${esc(t('nav.settings'))}</span></button></div></div>`;
  const contacts=app.state.agents.map(item=>{
    const work=app.state.runs.findLast(run=>run.agentId===item.id&&active(run));
    const subtitle=!item.enabled?'Paused':work?agentReadiness(item,localConnection(item,app.state),app.state.runs).text:item.kind==='tormie'?'Your account':'On this Mac';
    return `<button id="sidebar-agent-${esc(item.id)}" class="agent-nav ${['profile','chat'].includes(app.page)&&item.id===app.selectedAgent?'selected':''} ${app.page==='records'&&activeRecipientIds().includes(item.id)?'recipient-current':''}" data-action="${item.kind==='tormie'?(app.state.account?.status==='signed_in'?'open-tormie-conversation':'profile'):'agent-chat'}" data-id="${esc(item.id)}" aria-label="${esc(item.name)}" title="${esc(item.name)} · ${esc(subtitle)}"><span class="agent-nav-avatar">${localAgentPortrait(item)}</span><span class="agent-nav-copy"><span class="name">${esc(item.name)}</span><span class="agent-nav-caption agent-nav-state">${esc(subtitle)}</span></span><span class="local-glyph">${icon(item.kind==='tormie'?'agents':'laptop',13)}</span></button>`;
  }).join('');
  const add=isLocal()?localText().label('add'):'Add an Agent';
  return desktopSidebar({navigation,contacts:(isLocal()?'<p class="local-agents">'+t('nav.agent')+'</p>':'')+contacts,addition:`<button id="sidebar-add-agent" class="agent-nav add-agent" data-action="add-agent" aria-label="${add}" title="${add}">${icon('plus',16)}<span>${add}</span></button>`,footer:accountRow(app.state.account,app.state.localLanguage)});
}

let directory={owner:'',serial:0,rows:[],work:[],scope:'chat',filter:'All',query:'',cursor:null,error:''};
async function loadDirectory(more=false){
 const owner=cardOwner();
 if(directory.owner!==owner)directory={owner,serial:0,rows:[],work:[],scope:'chat',filter:'All',query:'',cursor:null,error:''};
 const d=directory,ticket=++d.serial;
 if(!more){d.rows=[];d.work=[];d.cursor=null;}d.error='';render();
 if(app.state.account.status!=='signed_in'||!app.state.account.capabilities?.conversation_context_management)return;
 const params={view:'workspace',limit:'30',q:d.query,archived:String(d.filter==='Archived')};
 if(app.state.account.capabilities?.conversation_directory_scopes)params.directory_scope=d.scope;
 if(d.filter==='Active'||d.filter==='Needs attention')params.activity=d.filter==='Active'?'active':'attention';
 if(more&&d.cursor)params.cursor=d.cursor;
 try{
  const result=await accountWorkspace().listConversations(params);
  if(owner!==cardOwner()||ticket!==d.serial)return;
  d.rows.push(...result.conversations);d.work=result.note_work||[];d.cursor=result.next_cursor;
 }catch(error){if(owner===cardOwner()&&ticket===d.serial)d.error=error.message;}
 if(owner===cardOwner()&&app.page==='conversations')render();
}
let directoryChoice=0;
async function selectDirectoryRow(location,id,remember=true){
 const choice=++directoryChoice;
 const owner=cardOwner(),account=app.state.account.status==='signed_in';
 if(account&&remember)await accountWorkspace().saveSelection({location,id});
 if(choice!==directoryChoice||owner!==cardOwner()||app.page!=='conversations')return;
 directory.selection={location,id};
 if(location==='account'){
  app.hideInspector=true;render();
  await openAccountWorkspace('conversation',id?{conversationID:id}:{daily:true});return;
 }
 await sharedWorkspaceHost?.close();
 if(choice!==directoryChoice||owner!==cardOwner()||app.page!=='conversations')return;
 const thread=app.state.threads.find(t=>t.id===id);if(!thread)return;
 app.selectedRecord=thread.recordId;app.selectedThread=id;app.selectedItem=findRecord(thread.recordId)||null;
 if(!app.selectedItem){try{app.selectedItem=(await api('records/'+thread.recordId+'/card?version='+thread.recordVersion)).record;}catch{if(owner!==cardOwner())return;}}
 if(choice!==directoryChoice||owner!==cardOwner()||app.page!=='conversations')return;
 app.hideInspector=false;render();
}
function localAccountEntry(kind){
 const {t,label}=localText();
 const chat=kind==='chat';
 return '<section class="local-chat-start"><h1>'+esc(t(chat?'nav.conversation':'nav.library'))+'</h1><p>'+esc(label(kind))+'</p><div>'+
   button('show-sign-in',esc(t('auth.login')),'primary')+(chat?button('add-agent',esc(label('add')),'subtle'):'')+'</div></section>';
}
function conversationsPage(){
 const d=directory.owner===cardOwner()?directory:{rows:[],work:[],scope:'chat',filter:'All',query:''};
 const row=(location,id,title,caption)=>button('open-directory-row',esc(title)+'<small>'+esc(caption)+'</small>','directory-row','data-key="'+esc(rowKey(app.state,location,id))+'" aria-current="'+(d.selection?.location===location&&d.selection.id===id?'true':'false')+'" data-location="'+location+'" data-id="'+esc(id)+'"');
 const accountPage=app.state.account.status==='signed_in';
 if(localDesktopHost&&!app.state.threads.length)return localAccountEntry('chat');
 const scoped=accountPage&&app.state.account.capabilities?.conversation_directory_scopes===true;
 const scope=scoped?d.scope:undefined;
 const notes=scope==='notes';
 const local=localRows(app.state,d.filter,d.query,scope).map(r=>({...r,location:'local',caption:'On this Mac'+(r.work?' · '+label(r.work):'')}));
 const shared=d.rows.filter(r=>!r.is_primary||d.query||d.filter!=='All').map(r=>({id:r.id,title:r.title||'With Tormie',location:'account',caption:'In your account',updatedAt:r.updated_at||''}));
 const history=[...shared,...local].sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)||a.id.localeCompare(b.id)).map(r=>row(r.location,r.id,r.title,r.caption)).join('');
 const pendingMirrors=app.state.runs.filter(r=>app.state.threads.some(t=>t.id===r.threadId&&t.agentId==='tormie'&&(!scope||notes===isNoteDiscussion(t)))&&(d.filter==='Needs attention'?['interrupted','failed','awaiting_approval'].includes(r.status):d.filter==='Active'&&active(r))).filter(r=>!d.work.some(w=>w.run_id===r.remoteRunId)&&!d.rows.some(row=>row.id===r.remoteConversationId)).map(r=>row('receipt',r.id,r.followup||'Note work',label(r.status))).join('');
 const work=d.work.filter(w=>d.filter==='Needs attention'?['failed','awaiting_approval'].includes(w.status):d.filter==='Active'&&['running','pending','awaiting_approval'].includes(w.status)).map(w=>row('work',w.run_id,w.text||'Note feedback',label(w.status))).join('');
 const topic=accountPage&&!notes&&app.state.account.capabilities?.conversation_context_management?button('new-topic','New conversation','subtle'):'';
 const daily=accountPage&&!notes&&!d.query&&d.filter==='All'?button('daily-discussion','With Tormie','directory-row'):'';
 const scopeControl=scoped?'<select id="directory-scope" aria-label="Conversation type"><option value="chat"'+(notes?'':' selected')+'>Chats</option><option value="notes"'+(notes?' selected':'')+'>Note discussions</option></select>':'';
 return '<section class="full-pane"><h1>Conversations</h1><div class="directory-controls">'+scopeControl+'<input type="search" id="directory-query" aria-label="Search conversations" placeholder="Search conversations" value="'+esc(d.typedQuery??d.query)+'">'+button('directory-search','Search','subtle')+'<select id="directory-filter" aria-label="Conversation filter">'+['All','Active','Needs attention','Archived'].map(f=>'<option '+(f===d.filter?'selected':'')+'>'+f+'</option>').join('')+'</select>'+topic+'</div>'+daily+history+work+pendingMirrors+(d.cursor?button('directory-more','More conversations'):'')+(d.error?'<p role="alert">'+esc(d.error)+'</p>'+button('directory-search','Try again'):'')+'</section>';
}
function assistantSettings(){
 const nav=(page,title)=>button('nav',title,'directory-row','data-page="'+page+'"');
 return '<div>'+nav('agents','Manage agents')+nav('library','Tools &amp; connections')+(app.state.account.status==='signed_in'?nav('account-agent','Assistant setup and scheduled tasks'):'')+nav('activity','Activity and history')+button('host','On this Mac','directory-row')+'</div>';
}
function recordWorkEntries(item) {
  const latestByAgent = new Map();
  const pending = [];
  const runOrder = new Map(app.state.runs.map((run,index) => [run.id,index]));
  for (const thread of app.state.threads.filter(value => value.recordId === item.id)) {
    const run = runForThread(thread.id);
    if (!run) continue;
    if (active(run)) pending.push({thread,run});
    const previous = latestByAgent.get(thread.agentId);
    const current = thread.recordVersion === item.version;
    if (!previous || (current && previous.thread.recordVersion !== item.version) || (current === (previous.thread.recordVersion === item.version) && runOrder.get(run.id) > runOrder.get(previous.run.id))) latestByAgent.set(thread.agentId, {thread, run});
  }
  const entries = [...latestByAgent.values()];
  for (const entry of pending) if (!entries.some(value=>value.run.id===entry.run.id)) entries.push(entry);
  return entries.sort((a,b) => Number(active(b.run)) - Number(active(a.run)));
}
function workText(entry) {
  return entry.run.text || [...entry.thread.messages].reverse().find(message => message.runId === entry.run.id && message.role === 'assistant')?.text || '';
}
function workExcerpt(value) {
  const paragraph=String(value).split(/\n\s*\n/).map(block=>block.split('\n').filter(line=>line.trim()&&!/^#{1,6}\s/.test(line)).join(' ')).find(block=>block.trim())||'';
  return paragraph.replace(/[*`]/g,'').replace(/\s+/g,' ').slice(0,180);
}
let accountWork={owner:null,key:null,rows:new Map()},accountWorkFrame=0;
function scheduleAccountWork(){
 if(accountWorkFrame||app.page!=='records'||!app.state?.account.capabilities?.conversation_context_management)return;
 accountWorkFrame=requestAnimationFrame(async()=>{
  accountWorkFrame=0;
  const owner=cardOwner(),viewport=recordViewport();if(!viewport||!viewport.clientHeight)return;
  const bounds=viewport.getBoundingClientRect();
  const ids=[...viewport.querySelectorAll('[data-record]')].filter(el=>{
   const box=el.getBoundingClientRect();return box.bottom>=bounds.top-200&&box.top<=bounds.bottom+200&&findRecord(el.dataset.record)?.cloud;
  }).slice(0,50).map(el=>el.dataset.record);
  if(!ids.length)return;
  if(accountWork.owner!==owner)accountWork={owner,key:null,rows:new Map()};
  const cache=accountWork,key=JSON.stringify([ids,app.state.account.lastSyncedAt,app.state.recordsRevision]);
  if(cache.key===key)return;cache.key=key;
  try{
   const {work}=await accountWorkspace().recordWork(ids);
   if(cardOwner()!==owner||cache.key!==key||!Array.isArray(work))return;
   let changed=false;
   for(const id of ids){const rows=work.filter(row=>row.record_id===id);if(JSON.stringify(rows)!==JSON.stringify(cache.rows.get(id)||[])){cache.rows.set(id,rows);changed=true;}}
   if(changed)render();
  }catch{
   // The next visibility refresh can retry the same notes after an outage.
   if(cache.key===key)cache.key=null;
  }
 });
}
function recordWorkMarkup(item) {
  const entries = recordWorkEntries(item);
  const accountRows=accountWork.owner===cardOwner()?(accountWork.rows.get(item.id)||[]):[];
  const remote=accountRows.filter(row=>!app.state.runs.some(run=>run.remoteRunId===row.run_id)).map(row=>{
    const status=row.status==='complete'?'Completed':label(row.status);
    return '<div class="record-work-item"><button class="record-feedback" data-action="read-account-work" data-id="'+esc(item.id)+'" data-run="'+esc(row.run_id)+'"><span class="feedback-meta"><strong>'+esc(row.agent_id==='tormie'?'Tormie':row.agent_name||'Agent')+'</strong> '+esc(status)+' · v'+esc(row.version)+'</span><span class="feedback-preview">'+esc(workExcerpt(row.text||''))+'</span></button></div>';
  }).join('');
  if (!entries.length&&!remote) return '';
  return `<section class="record-work" aria-label="Agent work on this note">${entries.map(entry => {
    const {thread,run} = entry, author = agent(thread.agentId), text = workText(entry), preview = workExcerpt(text);
    const discussing = !run.delegation && !app.hideInspector && app.page === 'records' && app.selectedRecord === item.id && currentThread()?.id === thread.id;
    return workCard({run, thread, author, record:item, text, preview, discussing, receipts:discussing ? '' : serviceReceipts(run, true, 'work-')});
  }).join('')}${remote}</section>`;
}
function recordCard(item) {
  const editing=inlineEditor.isEditing(item.id),displayText=item.pendingEdit?.status==='pending'?item.pendingEdit.text:item.text;
  const review = ((item.syncState==='conflict'&&!item.pendingEdit)||(item.remoteDeleted&&item.pendingEdit?.status==='conflict')) ? `<button class="pending-edit" data-action="review-original" data-id="${item.id}">Original needs review</button>` : item.pendingEdit ? `<button class="pending-edit" data-action="review-edit" data-id="${item.id}">${item.pendingEdit.status==='conflict'?'Edit needs review':'Edit saved here · waiting to sync'}</button>` : '';
  const recovery=item.inlineUnavailable&&!editing?`<div class="inline-recovery">Unsent edit · original unavailable <button data-action="resume-inline" data-id="${esc(item.id)}">Resume edit</button></div>`:'';
  const details=recovery+(editing?voiceRecordMarkup(item):'')+review+
    (item.receptionIssues||[]).map(issue=>`<p class="note-save-state">Saved · ${esc(agent(issue.agentId)?.name||'Agent')} needs setup. ${esc(issue.message)}</p>`).join('')+
    recordWorkMarkup(item)+(item.syncState==='pending'?'<div class="note-save-state">Saved here · waiting to sync</div>':'');
  return desktopCard({
    id:item.id,classes:!app.hideInspector&&item.id===app.selectedRecord?'selected':'',
    timestamp:item.createdAt,stampTitle:new Date(item.createdAt).toLocaleString(),
    badges:`${item.synthetic?'<span class="example-label">Example</span>':''}${item.pinned?'<span class="record-pinned">'+icon('pin',12)+' Pinned</span>':''}`,
    actions:`${unavailableSource(item)?'':desktopInsightButton(item.id,{local:true})}${desktopShareButton(item.id,{local:true})}${iconButton('record-menu','more','Note actions',`data-id="${item.id}" aria-haspopup="menu" aria-expanded="false"`)}`,
    writing:editing?'':desktopMarkdown(displayText,{id:item.id,tags:item.tags||[]})+voiceRecordMarkup(item),
    attachments:mediaMarkup(item),editor:editing?inlineEditor.markup(item.id):null,details,
  });
}
function selectTag(path){
  if(!tagNavigation.state.scope){rememberRecordScroll();app.tagReturn={search:app.search,searchResult:app.searchResult,searchNext:app.searchNext,olderRecords:app.olderRecords,olderOffset:app.olderOffset,reviewMode:app.reviewMode,recordReadPosition:app.recordReadPosition};}
  clearTimeout(app.searchTimer);searchGeneration++;viewRequest++;app.returningQuickRead=false;app.quickReadPosition=null;app.reviewMode=false;app.search='';app.page='records';
  void tagNavigation.select(path);
  if(document.querySelector('.shell')?.dataset.sidebarMode==='drawer')sidebarLayout.dismiss();
}
function clearTag(){
  clearTimeout(app.searchTimer);searchGeneration++;viewRequest++;tagNavigation.clear();
  const prior=app.tagReturn;app.tagReturn=null;if(prior){Object.assign(app,prior);app.recordReadSuspended=true;}
  render();document.getElementById('sidebar-nav-tags')?.focus({preventScroll:true});if(app.search||app.reviewMode||app.olderRecords?.length)void refreshView();
}
function clearRecordFilter() {
  tagNavigation.clear();app.tagReturn=null;
  app.returningQuickRead=false;app.quickReadPosition=null;
  clearTimeout(app.searchTimer); searchGeneration++; viewRequest++;
  app.search = ''; app.searchResult = null; app.searchNext = null; app.reviewMode = false; app.viewRefreshing = false; app.noteFilterOpen=false; app.noteFilterError=null;
}
function recordReadKey() { return JSON.stringify([app.state.workspaceKey,app.search,app.reviewMode,tagNavigation.state.scope]); }
// The shared workspace owns its own feed and reading anchor.
function recordViewport(){return document.querySelector('.record-scroll[data-read-key]');}
let recordPageAttempt=null,recordPageFailure=null,recordContinuationFrame=0;
function recordPageKey(){
  if(!app.state||app.reviewMode)return null;
  const cursor=tagNavigation.state.scope?tagNavigation.state.cursor:app.search?app.searchNext:app.state.hasMoreRecords&&(app.olderOffset||80)<app.state.recordsTotal?app.olderOffset||80:null;
  return cursor===null||cursor===undefined?null:JSON.stringify([cardOwner(),recordReadKey(),app.state.recordsRevision,cursor]);
}
function recordContinuationMarkup(){
  const key=recordPageKey();
  if(!key)return '';
  const error=recordPageFailure?.key===key?recordPageFailure.message:'';
  if(tagNavigation.state.scope&&tagNavigation.state.error)return '';
  return `<div id="record-continuation" class="record-continuation" role="status">${error?`<span>${esc(error)}</span><button class="load-records" data-action="load-records" aria-label="Retry earlier notes">Try again</button>`:recordPageAttempt?.key===key?'Loading earlier notes…':''}</div>`;
}
function scheduleRecordContinuation(){
  if(recordContinuationFrame)return;
  recordContinuationFrame=requestAnimationFrame(()=>{
    recordContinuationFrame=0;
    const viewport=recordViewport(),key=recordPageKey();
    if(!key||app.page!=='records'||app.quickNote||app.modal||composing||app.viewRefreshing||tagNavigation.state.loading||tagNavigation.state.error||recordPageFailure?.key===key||!viewport?.clientHeight||!viewport.getClientRects().length)return;
    // Start one viewport ahead, including short pages after a resize or append.
    if(viewport.scrollHeight-viewport.scrollTop-viewport.clientHeight<=Math.max(600,viewport.clientHeight))void loadEarlierRecords();
  });
}
async function loadEarlierRecords(){
  const key=recordPageKey(),context=JSON.stringify([cardOwner(),recordReadKey()]);
  if(!key||recordPageAttempt?.context===context||app.viewRefreshing||tagNavigation.state.loading)return;
  const attempt={key,context};recordPageAttempt=attempt;recordPageFailure=null;
  render();
  try{
    if(tagNavigation.state.scope)await tagNavigation.load(true);
    else await searchRecords(true);
  }catch(error){
    if(recordPageAttempt===attempt&&recordPageKey()===key)recordPageFailure={key,message:error.message||'Earlier notes could not load.'};
  }finally{
    if(recordPageAttempt===attempt){recordPageAttempt=null;render();}
  }
}
// Cards stack in reading order, so the first one crossing the viewport is a
// binary search rather than a layout read per card.
function firstVisibleRecord(notes,bounds) {
  const cards=[...notes.querySelectorAll('[data-record]')];
  let low=0,high=cards.length-1,index=-1;
  while(low<=high){
    const middle=(low+high)>>1;
    if(cards[middle].getBoundingClientRect().bottom>bounds.top+1){index=middle;high=middle-1;}else low=middle+1;
  }
  const anchor=index<0?null:cards[index];
  return anchor&&anchor.getBoundingClientRect().top<bounds.bottom?anchor:null;
}
function rememberRecordScroll(viewport=recordViewport()) {
  const notes=document.querySelector('.record-scroll');
  if(!viewport||!notes)return;
  if(app.quickNote||!viewport.clientHeight||!notes.getClientRects().length){app.recordReadSuspended=true;return;}
  if(app.recordReadSuspended||app.returningQuickRead)return;
  const bounds=viewport.getBoundingClientRect();
  const anchor=firstVisibleRecord(notes,bounds);
  app.recordReadPosition={key:viewport.dataset.readKey,top:viewport.scrollTop,anchor:anchor?.dataset.record,offset:anchor?anchor.getBoundingClientRect().top-bounds.top:0};
}
function restoreRecordScroll() {
  const viewport=recordViewport(),notes=document.querySelector('.record-scroll'),position=app.returningQuickRead?app.quickReadPosition:app.recordReadPosition;
  if(!viewport||!notes)return;
  if(app.quickNote||!viewport.clientHeight||!notes.getClientRects().length){app.recordReadSuspended=true;return;}
  if(position?.key===viewport.dataset.readKey){
    const anchor=position.anchor?notes.querySelector('[data-record="'+CSS.escape(position.anchor)+'"]'):null;
    viewport.scrollTop=anchor?viewport.scrollTop+anchor.getBoundingClientRect().top-viewport.getBoundingClientRect().top-position.offset:position.top;
  }
  if(position&&position.key!==viewport.dataset.readKey)viewport.scrollTop=0;
  app.recordReadSuspended=false;rememberRecordScroll(viewport);
}
function closeNoteFilter(focus=false) {
  app.noteFilterOpen=false;
  const menu=$('#note-filter-menu');if(menu)menu.hidden=true;
  const toggle=$('#note-filter-toggle');toggle?.setAttribute('aria-expanded','false');
  if(focus)toggle?.focus({preventScroll:true});
}
function noteFilterMarkup() {
  const scope=app.reviewMode?'review':'all';
  const title='Tormie';
  return `<div class="note-filter"><h1><button id="note-filter-toggle" class="feed-title-button" data-action="toggle-note-filter" aria-label="${title}" aria-haspopup="menu" aria-controls="note-filter-menu" aria-expanded="${Boolean(app.noteFilterOpen)}"><span class="wordmark" data-brand>${title}</span>${icon('down',14)}</button></h1>${app.reviewMode||app.search?`<span class="note-filter-context">${app.reviewMode?'Needs review':'Search results'}</span>`:''}<div id="note-filter-menu" class="note-filter-menu" role="menu" aria-label="Filter notes" ${app.noteFilterOpen?'':'hidden'}>${[{id:'all',title:'All notes',detail:'Every saved note'},{id:'review',title:'Needs review',detail:'Sync and edit conflicts'}].map(item=>`<button id="note-filter-${item.id}" role="menuitemradio" aria-checked="${scope===item.id}" data-action="filter-notes" data-filter="${item.id}"><span><strong>${item.title}</strong><span>${item.detail}</span></span><span class="note-filter-check">${scope===item.id?icon('check',14):''}</span></button>`).join('')}</div></div>`;
}


function captureMarkup(){
  const formats=[['heading','Heading'],['bold','Bold'],['list','List'],['task','To-do'],['quote','Quote'],['code','Code'],['table','Table']];
  return `<div class="capture"><div id="capture-slot"></div><div id="inline-note-media">${attachments.map((file,i)=>'<button class="button" data-action="remove-local-file" data-index="'+i+'">'+esc(file.name)+' ×</button>').join('')}</div><div class="capture-footer"><div class="format-menu" ${app.formatting?'':'hidden'}>${formats.map(([kind,name])=>`<button data-action="format-note" data-format="${kind}">${name}</button>`).join('')}</div><div class="capture-tools" role="toolbar" aria-label="Note tools">${iconButton('insert-tag','hash','Add a tag')}${app.state.account.status==='signed_in'?iconButton('add-note-media','image','Add an image or file · paste or drop here')+iconButton('shared-capture','mic','Voice and full note'):iconButton('add-local-file','image',localText().label('attach'))}${iconButton('toggle-format','type','Formatting',`aria-expanded="${app.formatting}"`)}<button class="icon-button source-toggle" data-action="toggle-source" aria-label="Markdown source" aria-pressed="false" title="Show Markdown source">${icon('code',18)}</button></div>${usesHeaderSearch()?'':captureSearchMarkup()}<div id="capture-routing">${routingMarkup('capture')}</div><button class="capture-save mention-save" data-action="save-record" aria-label="${esc(captureSaveLabel())}" title="${esc(captureSaveLabel())} (⌘ Return)" ${(!app.capture.trim()&&!attachments.length)||app.busy?'disabled':''}>${captureSaveMarkup()}</button></div><div id="capture-mention-picker" class="mention-anchor"></div></div>`;
}
function captureSearchMarkup(){return `<div class="search" role="search">${icon('search',15)}<input id="search" aria-label="Search your records" placeholder="Search notes" value="${esc(app.search)}">${app.search||app.reviewMode?`<button class="search-clear" data-action="clear-note-filter" aria-label="Show all notes" title="Show all notes">${icon('close',13)}</button>`:'<kbd aria-hidden="true">⌘ K</kbd>'}</div>`;}
function displayedRecords(){
  const available=tagNavigation.state.scope?tagNavigation.state.records:app.searchResult||[...new Map([...app.state.records,...(app.olderRecords||[])].map(item=>[item.id,item])).values()];
  const records=tagNavigation.state.scope?[...available]:available.filter(item=>item.text.toLowerCase().includes(app.search.toLowerCase()));
  if(!app.search&&!tagNavigation.state.scope)for(const item of inlineEditor.recoveries?.()||[])if(!records.some(record=>record.id===item.id))records.push(item);
  return records;
}
function applyVoiceRecord(record){
  for(const list of [app.state?.records,app.searchResult,app.olderRecords,tagNavigation.state.records,app.tagReturn?.searchResult,app.tagReturn?.olderRecords])for(const local of list||[])if(local.id===record.id&&local.version<=record.version)Object.assign(local,record);
  render();
}
function recordsPane() {
  const records=displayedRecords();
  return `<section class="records-pane" aria-label="Notes"><div class="feed-column"><div class="capture-dock">${usesHeaderSearch()?'<div class="mac-notes-heading">'+noteFilterMarkup()+macSearchButton()+'</div><div id="mac-note-search-slot" data-desktop-mount></div>':noteFilterMarkup()}${tagNavigation.scopeMarkup()}${captureMarkup()}</div><div id="saved-notes" class="record-scroll" role="region" aria-label="Saved notes" tabindex="0" data-read-key="${esc(recordReadKey())}"><div class="records-list" data-note-card-list>${records.length?records.map(recordCard).join(''):tagNavigation.state.scope?(!tagNavigation.state.loading&&!tagNavigation.state.error?'<div class="no-records" role="status" aria-live="polite">No notes in this tag match your search.</div>':''):`<div class="no-records" role="status" aria-live="polite">${app.noteFilterError?`<p>${esc(app.noteFilterError)}</p><button class="text-button" data-action="filter-notes" data-filter="review">Try again</button>`:app.viewRefreshing?'Loading notes…':app.reviewMode?'Nothing needs review.':app.search?'No notes match this search.':isLocal()?localText().label('first'):'Leave your first thought above.'}</div>`}</div>${tagNavigation.resultMarkup()}${app.reviewMode&&app.searchNext!=null?'<button class="load-records" data-action="load-records">More notes</button>':''}${recordContinuationMarkup()}</div><div class="quick-footer"><span>${app.state.account.status==='signed_in'?esc(app.state.account.email):localText().t('nav.local')}</span><button data-action="expand-workspace">Recent notes ${icon('right',13)}</button></div></div></section>`;
}

function activityMarkup(run) {
  return '<details class="activity-disclosure" data-keep="activity-' + run.id + '"><summary>' + icon('right', 14) + '<strong>Activity</strong><span class="muted">· ' + (run.activity||[]).length + ' steps</span></summary><div class="activity-list">' + (run.activity||[]).map(item => '<div class="activity-item"><span class="dot ' + (item.status === 'failed' ? 'failed' : item.status === 'running' ? 'running' : 'sage') + '"></span><span><strong>' + esc(item.label) + '</strong><br><span class="muted">' + esc(item.detail) + '</span></span></div>').join('') + '</div></details>';
}

function researchSourcesMarkup(run) {
  if(!run?.researchRefs?.length)return '';
  const key=ref=>ref.record_id+':'+ref.version;
  const selected=new Set(run.researchRefs.map(key));
  const sources=collectInspectedSources([],run.toolRequests).filter(ref=>selected.has(key(ref)));
  const inspected=new Set(sources.map(key)).size;
  const links=sources.map((ref,index)=>'[Source '+(index+1)+'](#tormie-source/'+ref.record_id+'/'+ref.version+'/'+ref.coordinate+')');
  return '<p class="small muted" data-local-analysis-coverage>'+inspected+' of '+selected.size+' selected notes inspected</p>'+
    (links.length?'<div class="markdown">'+markdown(links.join(' · '),{sources})+'</div>':'');
}

function messageMarkup(message, thread) {
  const run = app.state.runs.find(item => item.id === message.runId); const author = agent(thread.agentId);
  if (message.role === 'user') return '<div class="message user" aria-label="Your message"><div class="message-head">You<time class="time">' + time(message.at) + '</time></div><div class="markdown">' + markdown(message.text) + '</div></div>';
  const accountVersion = run?.accountSpaceVersion != null ? '<p class="small muted">Account setup v'+esc(run.accountSpaceVersion)+'</p>' : '';
  let status='';
  if(active(run)){
    const animated = ['starting','running','waiting_for_agent'].includes(run.status);
    const progress = run.status==='running' ? (message.text ? 'Replying…' : 'Thinking…') : label(run.status);
    if(animated)void loadWorkspaceStyles(['account-conversation.css']).catch(()=>{});
    const activity = animated
      ? '<span class="conversation-reply-activity" data-motion="'+(run.status==='starting'?'sending':'thinking')+'">'+replyActivityCharacter+esc(progress)+'</span>'
      : esc(run.status==='queued'?'Queued':progress);
    status='<span class="reply-state" role="status">'+activity+'</span>'+(animated && !hasSharedChat() && !thread.requiresNewConversation ? '' : iconButton('stop','stop',run.status==='queued'?'Cancel queued reply':'Stop this run','data-id="'+run.id+'"'));
  }
  const approval = run?.toolRequests?.find(item => item.status === 'awaiting_approval');
  const approvalMarkup = approval ? '<div class="cap-pending-call"><p><strong>' + esc(approval.connectionName) + '</strong> · ' + esc(approval.name) + '</p><button class="button primary" data-cap-action="review-tool" data-run-id="' + run.id + '" data-request-id="' + approval.id + '">Review tool call</button><p class="small muted">Waiting for your decision. This tool call has not been sent.</p></div>' : '';
  const memory = run?.memorySources?.length ? '<button class="text-button" data-action="account-memory-sources" data-run-id="'+run.id+'">Account Memory · '+run.memorySources.length+' sources</button>' : run?.memorySourcesRedacted ? '<p class="small muted">Account Memory sources are unavailable in this session.</p>' : '';
  const hasDetails = run && (run.status !== 'queued' || run.activity?.length || run.toolRequests?.length || run.requestError || accountVersion || memory);
  const contextDetail=run?.activity?.some(step=>step.label==='History condensed')?'History condensed · original messages saved':'Context usage unavailable';
  const details = hasDetails ? '<details class="message-details" data-keep="message-details-'+esc(run.id)+'"><summary id="discussion-details-'+esc(run.id)+'" aria-label="Reply details">Details'+icon('right',12)+'</summary><div>'+requestErrorDetails(run)+accountVersion+memory+serviceReceipts(run)+activityMarkup(run)+'<small>'+contextDetail+'</small>'+'</div></details>' : '';
  return '<article class="message assistant" aria-label="Reply from '+esc(author?.name||'Agent')+'" data-reply-run="'+esc(message.runId||'')+'" data-citation-run="'+esc(message.runId||'')+'"><div class="message-head"><span class="reply-author">'+esc(author?.name||'Agent')+'</span><time>'+time(message.at)+'</time>'+status+'</div>'+approvalMarkup+(message.text?'<div class="markdown">'+markdown(message.text,{sources:insightSources(run,thread)})+'</div>':'')+researchSourcesMarkup(run)+(run?.error?'<div class="notice error">'+esc(run.error)+requestRecovery(run,author)+'</div>':'')+(run?.status==='cancelled'?'<p class="notice">Stopped.</p>':'')+(run?.artifacts||[]).map(file=>'<button class="artifact" data-action="artifact" data-id="'+file.id+'"><span class="file-icon">'+icon('file',24)+'</span><div><strong>'+esc(file.name)+'</strong><span>Saved in '+esc(file.workspaceLabel)+'</span></div><span class="arrow">'+icon('open',17)+'</span></button>').join('')+details+'</article>';
}

function serviceReceipts(run, expanded = false, scope = '') {
  if(!run?.toolRequests?.length)return '';
  const words={completed:'Call completed',declined:'Declined',blocked:'Blocked before dispatch',expired:'Approval expired',interrupted:'Interrupted before dispatch',uncertain:'Outcome needs checking',awaiting_approval:'Waiting for your decision',approved:'Approved',dispatching:'Call sent'};
  return '<details class="cap-receipts" '+(expanded?'open ':'')+'data-keep="service-receipts-'+scope+run.id+'"><summary>Service calls · '+run.toolRequests.length+'</summary>'+run.toolRequests.map(item=>'<div class="cap-receipt"><strong>'+esc(item.connectionName)+' · '+esc(item.name)+'</strong><p>'+esc(words[item.status]||item.status)+'</p>'+(item.error?'<p class="cap-inline-error">'+esc(item.error)+'</p>':'')+cardResultMarkup(item,run.id)+'<details data-keep="receipt-arguments-'+esc(scope+run.id+'-'+item.id)+'"><summary id="receipt-arguments-'+esc(scope+run.id+'-'+item.id)+'">Exact arguments</summary><pre class="cap-arguments">'+esc(JSON.stringify(item.arguments,null,2))+'</pre></details></div>').join('')+'</details>';
}
function cardResultData(receipt) {
  if(!receipt?.name?.startsWith('tormie_')||!receipt.result)return null;
  let result=receipt.result.structuredContent?.data||receipt.result;
  if(result.content?.[0]?.type==='text') {try{result=JSON.parse(result.content[0].text);}catch{return null;}}
  if(!result||typeof result!=='object'||Array.isArray(result))return null;
  if(['items','evidence','groups'].some(key=>result[key]!==undefined&&!Array.isArray(result[key])))return null;
  if((result.groups||[]).some(group=>!group||!Array.isArray(group.members)))return null;
  return result;
}
function cardResultMarkup(receipt,runId) {
  const result=cardResultData(receipt);if(!result)return '';
  const evidence=[...(result.terms||[]).flatMap(term=>(term.occurrences||[]).map(item=>({ref:item.ref}))),...(result.items||[]),...(result.evidence||[]),...(result.ref?[result]:[]),...(result.groups||[]).flatMap(group=>(group.members||[]).map(ref=>({ref})))];
  const seen=new Set(),refs=evidence.filter(item=>{const key=item?.ref?.record_id+':'+item?.ref?.version+':'+(item?.ref?.coordinate||item?.coordinate||'original_text');if(!item?.ref?.record_id||!Number.isInteger(item.ref.version)||seen.has(key))return false;seen.add(key);return true;}).slice(0,30);
  const coverage=Array.isArray(result.terms)?'<p>'+esc(result.terms.length)+' literal terms · '+esc(result.coverage?.analyzed_refs??0)+(result.coverage?.analyzed_refs===1?' card analyzed':' cards analyzed')+(result.coverage?.omitted_terms?' · '+esc(result.coverage.omitted_terms)+' terms omitted':'')+'</p>':Number.isInteger(result.coverage?.included)?'<p>'+esc(result.coverage.included)+' included · '+esc(result.coverage.omitted??0)+' omitted</p>':Array.isArray(result.items)?'<p>'+esc(result.items.length)+' candidates shown'+(result.next_cursor?' · more available':'')+'</p>':'';
  const terms=Array.isArray(result.terms)?'<p class="cap-literal-terms">'+result.terms.slice(0,20).map(item=>esc(item.term)).join(' · ')+'</p>':'';
  const mode=result.query_info?.fallback_reason?'<p>Keyword results for this query</p>':'';
  const groups=(result.groups||[]).slice(0,10).map(group=>'<p><strong>'+esc(group.title)+'</strong> · Inferred group'+(group.rationale?'<br>'+esc(group.rationale):'')+'</p>').join('');
  const save=refs.length&&receipt.id&&['tormie_context_build','tormie_groups_preview'].includes(receipt.name)?'<button class="text-button" data-action="review-topic" data-run-id="'+esc(runId)+'" data-receipt-id="'+esc(receipt.id)+'">Save topic…</button>':'';
  return '<div class="cap-result">'+mode+coverage+terms+groups+refs.map(item=>'<button class="cap-source-link" data-action="research-source" data-id="'+esc(item.ref.record_id)+'" data-version="'+item.ref.version+'" data-source-hash="'+esc(item.ref.source_hash||'')+'" data-coordinate="'+esc(item.ref.coordinate||item.coordinate||'original_text')+'">'+(item.ref.coordinate==='derived_transcript'||item.coordinate==='derived_transcript'?'Transcript':'Original')+' · version '+item.ref.version+(item.preview?'<br>'+esc(item.preview):'')+'</button>').join('')+(result.text_truncated?'<p>Excerpt only · open the original to read more.</p>':'')+save+'<details><summary>Result details</summary><pre>'+esc(JSON.stringify(result,null,2).slice(0,12000))+'</pre></details></div>';
}
async function openResearchSource(ref,offset=0) {
  const returnTo=app.modal?.type==='research-topic'?app.modal:app.modal?.returnTo;
  const owner=cardOwner(),modal=app.modal={type:'research-source',ref,loading:true,returnTo};renderModal();
  try {const result=await readInsightSource(ref,{offset,length:2000});if(app.modal!==modal||owner!==cardOwner())return;modal.result=result;modal.loading=false;}
  catch(error){if(app.modal!==modal||owner!==cardOwner())return;modal.loading=false;modal.error=error.message;}
  renderModal();
}

function discussionSource(item=record(),thread=currentThread()) {
  const version=thread?.recordVersion??item?.version,layer=thread?.sourceLayer||'original_text';
  const frozen=typeof thread?.originalText==='string'?thread.originalText:undefined;
  const text=frozen!==undefined?frozen:layer==='original_text'?(version===item?.version?item?.text:item?.versions?.find(value=>value.version===version)?.text):undefined;
  const name=layer==='derived_transcript'?'Derived transcript':layer==='original_text'?'Original note':'Source text';
  return {text,version,layer,name,inspect:layer==='original_text'?'Inspect original':'Inspect '+name.toLowerCase()};
}

// A follow-up re-anchors its thread to the current card revision when the same
// text layer advanced. Source inspection still shows the thread's exact frozen
// version, never the newer current text.
function followupRecordVersion(thread,item=record()) {
  if(!thread||thread.direct)return thread?.recordVersion??item?.version;
  const layer=thread.sourceLayer||'original_text';
  if(item?.id===thread.recordId && item?.version>thread.recordVersion &&
     (item.sourceLayer||(item.derivedTranscript?'derived_transcript':'original_text'))===layer)
    return item.version;
  return discussionSource(item,thread).version;
}
function inspector() {
  const item=record();if(unavailableSource(item)){const thread=currentThread();return thread?'<aside class="inspector local-chat-surface"><div class="inspector-heading"><h2>On this Mac</h2>'+iconButton('close-inspector','close','Close record discussion')+'<p>Original unavailable</p></div><div class="conversation">'+thread.messages.map(m=>messageMarkup(m,thread)).join('')+'</div></aside>':'';}
  const thread=currentThread(),recipient=thread&&agent(thread.agentId),latest=thread&&runForThread(thread.id);
  const allThreads=app.state.threads.filter(value=>value.recordId===item.id);
  const sourceInfo=discussionSource(item,thread),title=sourceInfo.text===undefined?'Source unavailable':sourceInfo.text.split('\n').find(line=>line.trim())?.replace(/^#{1,6}\s+/,'').slice(0,160)||'Empty source';
  const source='<button id="discussion-source" class="discussion-source" data-action="source" aria-label="'+esc(sourceInfo.inspect)+'" title="'+esc(sourceInfo.name)+' · version '+esc(sourceInfo.version)+'">'+icon('file',14)+(sourceInfo.layer==='derived_transcript'?'<em>Transcript</em>':'')+'<span>'+esc(title)+'</span><b>v'+esc(sourceInfo.version)+'</b></button>';
  const menu='<details class="discussion-actions" data-keep="discussion-actions-'+esc(thread?.id||item.id)+'"><summary id="discussion-actions" aria-label="Conversation actions" title="Conversation actions">'+icon('more',18)+'</summary><div>'+(thread&&!thread.provisional&&!active(latest)?button('ask-again','Ask again','subtle'):'')+(thread&&!thread.provisional&&recipient?.kind==='pi'?button('archive-local',thread.archived?'Restore conversation':'Archive conversation','subtle')+(!active(latest)?button('fresh-context','Review fresh context','subtle'):''):'')+button('invite','Invite another','subtle')+'</div></details>';
  const header='<div class="discussion-header"><div class="discussion-identity"><span class="discussion-avatar">'+(recipient?localAgentPortrait(recipient):icon('agents',22))+'</span><div><h2>'+esc(recipient?.name||'Agent discussion')+'</h2><p>'+esc(recipient?(recipient.kind==='tormie'?'In your account':'On this Mac'):'Replies stay with this note')+'</p></div></div><div class="discussion-controls">'+menu+iconButton('close-inspector','close','Close record discussion','id="discussion-close"')+'</div></div>';
  const threadSelect=allThreads.length>1?'<select id="thread-select" aria-label="Record conversation">'+allThreads.map(value=>'<option value="'+esc(value.id)+'" '+(value.id===thread?.id?'selected':'')+'>'+esc(agent(value.agentId)?.name)+(value.agentRevision!==agent(value.agentId)?.revision?' · earlier setup':'')+(value.recordVersion!==item.version?' · earlier version '+value.recordVersion:'')+'</option>').join('')+'</select>':'';
  const content=thread?(thread.provisional?'<div class="empty-conversation insight-start"><h3>Insight</h3><p>Ask a question about this note. Its exact saved version stays attached.</p>'+(!recipient?button('add-agent','Connect an Agent','subtle'):'')+'</div>':'')+(thread.recordVersion!==item.version?'<p class="discussion-earlier">Earlier record · version '+thread.recordVersion+'. Replies keep their original source.</p>':'')+thread.messages.map(message=>messageMarkup(message,thread)).join(''):'<div class="empty-conversation"><h3>Give this thought some room</h3><p>Invite an Agent to work with this record. Its reply and anything it makes stay here.</p>'+button(app.state.agents.length?'invite':'add-agent',app.state.agents.length?'Ask an Agent':'Connect your Pi','primary')+'<p class="small">Your original stays unchanged.</p></div>';
  const sharedContinuation=!thread?.provisional&&recipient?.kind==='tormie'&&app.state.account.capabilities?.conversation_context_management;
  const conflict=thread&&replyDraftWrites.get(writerKey(thread.id,thread.runtimeGeneration||0))?.conflict;
  const draftReview=conflict?button('review-draft-conflict','Review draft conflict','subtle'):previousReplyDraft(thread)?button('review-earlier-draft','Review earlier draft','subtle'):'';
  const composer=sharedContinuation?'<div class="reply-wrap">'+button('continue-shared','Discuss','primary')+'</div>':thread?'<div class="reply-wrap">'+draftReview+'<div class="reply-composer">'+(thread.requiresNewConversation?'<div class="notice">This earlier conversation predates versioned Skills. Start with the current setup to continue.</div>'+button('ask-again','Start with current setup','primary'):'')+'<textarea id="reply" aria-label="'+esc(app.replyEnvelope.recipient_agent_ids.length?'Reply to '+composerRecipients('reply').map(item=>item.name).join(', '):'Choose an Agent with @')+'" placeholder="Ask a follow-up…" '+(thread.requiresNewConversation||app.insightLoading||(thread.provisional&&app.insightSending===thread.id)?'disabled':'')+'>'+esc(app.reply)+'</textarea><div id="reply-mention-picker" class="mention-anchor"></div><div class="reply-actions"><div class="reply-recipient-area"><div id="reply-routing">'+routingMarkup('reply')+'</div>'+(active(latest)?'<span class="reply-hint">'+(canQueueReply(thread)?'Type “stop” to interrupt, or queue a message.':'Type “stop” to interrupt the reply.')+'</span>':'')+'</div><button class="send" data-action="send-reply" aria-label="Send follow-up" title="Send follow-up (⌘ Return)" '+(!app.reply.trim()||active(latest)&&!canQueueReply(thread)&&!localStopTarget(thread)||thread.requiresNewConversation||app.busy||app.insightLoading||!recipient?.enabled?'disabled':'')+'>'+icon('send',18)+'</button></div></div></div>':'';
  return '<aside class="inspector local-chat-surface"><div class="inspector-heading">'+header+source+threadSelect+'</div><div class="conversation" id="conversation">'+content+'</div>'+composer+'</aside>';
}

function harnessCards() {
  return '<div class="harness-list">' + (app.state.harnesses || []).map(item => {
    const state = harnessPresentation(item, app.state.host);
    return '<div class="harness-card"><div class="harness-heading"><span class="harness-mark" aria-hidden="true">' + (item.kind === 'pi' ? 'π' : item.kind === 'codex' ? 'C' : '✳') + '</span><h3>' + esc(item.displayName) + '</h3><span class="harness-version">' + esc(item.version || '') + '</span></div><p class="harness-state">' + esc(state.text) + '</p><p class="helper">' + esc(state.detail) + '</p>' + ((item.kind==='pi'?app.state.host.connected:item.connected)?button('connect-harness','Continue with '+esc(item.displayName),'subtle','data-kind="'+item.kind+'"'):'') + '</div>';
  }).join('') + '</div>';
}
function agentsPage() {
  const contacts = app.state.agents.map(item => {
    const state = agentReadiness(item, localConnection(item,app.state), app.state.runs);
    const routing = !item.routing || item.routing === 'manual' ? 'When invited' : item.routing === 'all' ? 'New records automatically' : item.tags.map(tag => '#' + tag).join(' ');
    return '<button class="agent-contact" data-action="profile" data-id="' + item.id + '"><div class="contact-heading"><span class="agent-avatar">' + localAgentPortrait(item) + '</span><div><h3>' + esc(item.name) + '</h3><p class="small muted">' + esc(agentIdentity(item)) + '</p></div>' + icon('right', 16) + '</div><p class="contact-purpose">' + esc(item.instructions || 'A little help with the records you choose.') + '</p><div class="contact-context">' + icon('folder', 14) + '<span>' + esc(item.workspaceLabel) + '</span><span>·</span><span>' + esc(routing) + '</span></div><div class="contact-status"><span class="dot ' + state.tone + '"></span>' + esc(state.text) + '<span class="contact-evidence">' + (state.lastSuccess ? esc(date(state.lastSuccess)) : 'No reply verified for this setup') + '</span></div></button>';
  }).join('');
  return '<section class="full-pane agents-pane"><div class="pane-header"><div><h1>Agents</h1><p class="agents-intro">A familiar name. A place to work. Help when you need it.</p></div>' + button('add-agent', icon('plus', 16) + ' Add an Agent', 'primary') + '</div>' + (contacts ? '<div class="agent-contacts">' + contacts + '</div>' : '<div class="empty-agents"><h2>Give your local Agent a name</h2><p>Choose a workspace and try one record. You can decide later which new records it receives.</p>' + button('add-agent', 'Add an Agent', 'primary') + '</div>') + '<div class="local-section"><div class="pane-header"><div><h2>On this Mac</h2><p class="helper">Found locally. Nothing is invited until you choose.</p></div>' + button('discover-again', icon('refresh', 14) + ' Check again', 'subtle', app.state.host.checking ? 'disabled' : '') + '</div>' + harnessCards() + '</div></section>';
}

const canChatAgent=item=>!!item?.enabled&&(item.kind==='tormie'?item.accountSetup?.status==='ready':!!localConnection(item,app.state).connected);
const harnessTitle=kind=>({pi:'Pi',codex:'Codex',claude:'Claude Code'})[kind]||'Agent';
let chatNavigation=0;
function inspectLocalAgent(id){
  if(!agent(id))return;
  chatNavigation++;
  app.selectedAgent=id;app.page='profile';app.profileTab='overview';app.modal=null;
  render();
  const heading=$('.profile-header h1');heading?.setAttribute('tabindex','-1');heading?.focus({preventScroll:true});
}
async function openAgentChat(id,threadId=null,{isCurrent=()=>true,onOpen}={}){
  const request=++chatNavigation,owner=cardOwner();
  const current=()=>request===chatNavigation&&owner===cardOwner()&&isCurrent();
  if(!onOpen&&commonDesktop){
    if(!threadId&&hasSharedChat())
      return commonDesktop.navigate('conversation');
    return commonDesktop.navigate('local',{agentID:id,threadId,conversation:true});
  }
  if(!onOpen&&sharedWorkspaceHost){
    const closed=await sharedWorkspaceHost.close();
    if(!closed||!current())return;
  }
  const saved=threadId&&app.state.threads.find(item=>item.id===threadId&&item.direct&&item.agentId===id);
  if(hasSharedChat()&&!saved)throw new Error('This Mac conversation history is unavailable.');
  let result;
  try{
    result=saved?{threadId:saved.id,state:app.state}:await api('agents/'+encodeURIComponent(id)+'/chat',{});
  }catch(error){
    if(current())throw error;
    return;
  }
  if(!current())return;
  onOpen?.();
  app.state=result.state;app.selectedAgent=id;app.selectedThread=result.threadId;app.page='chat';app.modal=null;app.hideInspector=true;render();$('#reply')?.focus({preventScroll:true});
}
function directChatPage(){
  const item=agent(app.selectedAgent),thread=currentThread();if(!item||!thread)return '<section class="full-pane"><p>Opening conversation…</p></section>';
  const latest=runForThread(thread.id),ready=canChatAgent(item);
  const history=thread.messages.map(message=>messageMarkup(message,thread)).join('');
  if(hasSharedChat()){
    const retained=app.reply?'<label>Saved draft<textarea readonly>'+esc(app.reply)+'</textarea></label>':'';
    return '<section class="inspector agent-chat local-chat-surface" aria-label="Local conversation history"><div class="inspector-heading"><h2>'+
      esc(item.name)+' · Local history</h2>'+button('agent-chat','Open Chat','subtle')+'</div><div class="conversation" id="conversation">'+
      (history||'<p>No saved messages.</p>')+'</div>'+retained+'</section>';
  }
  const notesActions=localPane?.isConnected?
    '<button type="button" class="text-button" data-action="search-local-chat-notes">Search Notes</button><button type="button" class="text-button" data-action="review-local-chat-duplicates">Review duplicates</button>':'';
  const chooser = '<label class="local-chat-harness">'+icon('down',12)+'<select aria-label="Choose responder" id="local-chat-harness">'+
    app.state.agents.filter(contact=>contact.id===item.id||canChatAgent(contact)).map(contact=>{
      const name=harnessTitle(contact.kind);
      const label=name==='Agent'||name===contact.name?contact.name:contact.name+' · '+name;
      return '<option value="'+esc(contact.id)+'" '+(contact.id===item.id?'selected':'')+'>'+esc(label)+'</option>';
    }).join('')+'</select></label>';
  const selectedNotes=app.replyEnvelope.researchRefs?.length;
  const noteContext=selectedNotes?'<div class="local-chat-research">'+selectedNotes+' exact note versions selected <button type="button" class="text-button" data-action="clear-local-chat-notes">Remove</button></div>':'';
  return '<section class="inspector agent-chat local-chat-surface" aria-label="Chat with '+esc(item.name)+'"><div class="inspector-heading"><div class="discussion-header"><div class="discussion-identity"><span class="discussion-avatar">'+localAgentPortrait(item)+'</span><div><h2>'+esc(item.name)+'</h2><p>'+esc(agentIdentity(item))+(capabilityReadiness(item)?' · '+esc(capabilityReadiness(item)):'')+'</p></div></div>'+notesActions+button('profile','Agent details','subtle','data-id="'+esc(item.id)+'"')+'</div></div><div class="conversation" id="conversation">'+history+'</div><div class="reply-wrap">'+noteContext+(!ready?'<p class="notice">'+esc(!item.enabled?'This Agent is paused. Open Agent details to resume.':'Check this Agent’s connection before sending.')+'</p>':'')+'<div class="reply-composer"><textarea id="reply" aria-label="Reply to '+esc(item.name)+'">'+esc(app.reply)+'</textarea><div class="reply-actions">'+(active(latest)&&canQueueReply(thread)?'<span class="small muted">Type “stop” to interrupt, or queue a message.</span>':'')+chooser+'<button class="send" data-action="send-reply" aria-label="Send follow-up" title="Send (⌘ Return)" '+(!app.reply.trim()||!ready||active(latest)&&!canQueueReply(thread)&&!localStopTarget(thread)||app.busy?'disabled':'')+'>'+icon('send',18)+'</button></div></div></div></section>';
}
function cliSetupPage(draft,editing){
 const name=harnessTitle(draft.kind);
 return '<section class="setup"><div class="setup-main"><button class="back" data-action="cancel-setup">'+icon('left',16)+'Agents</button><h1>'+(editing?'Edit '+esc(draft.name):'Set up '+name)+'</h1><p class="setup-subtitle">Use the sign-in already on your Mac.</p><form id="agent-form"><div class="form-row"><label for="agent-name">Name</label><input class="field" id="agent-name" data-setup="name" value="'+esc(draft.name)+'" required maxlength="80"></div><div class="form-row"><label for="instructions">Instructions</label><textarea class="field" id="instructions" data-setup="instructions">'+esc(draft.instructions)+'</textarea></div><p class="helper">Chat and instruction Skills are available. Use Pi for file tools and connected services.</p><div class="form-footer">'+button('cancel-setup','Cancel','','type="button"')+'<button class="button primary" type="submit" '+(app.busy||!draft.name.trim()?'disabled':'')+'>'+(editing?'Save setup':'Create '+esc(draft.name))+'</button></div></form></div></section>';
}

function setupPage() {
  const draft = app.setup; const editing = !!draft.agentId;
  if(draft.kind&&draft.kind!=='pi')return cliSetupPage(draft,editing);
  const chosenModel = app.state.host.models?.find(model => model.provider + '/' + model.id === draft.modelKey);
  const environmentLabel = (chosenModel?.name || 'Pi default model') + ' · ' + (draft.tools.map(tool => tool[0].toUpperCase() + tool.slice(1)).join(' & ') || 'No file access');
  return '<section class="setup"><div class="setup-main"><button class="back" data-action="cancel-setup">' + icon('left', 16) + 'Agents</button><h1>' + (editing ? 'Edit ' + esc(draft.name) : 'Set up Pi') + '</h1><p class="setup-subtitle">Use the Pi already on your Mac.</p><form id="agent-form"><div class="form-row"><label for="agent-name">Name</label><input class="field" id="agent-name" data-setup="name" value="' + esc(draft.name) + '" required maxlength="80"></div><div class="form-row"><span class="row-label">Workspace</span><div><div class="folder-field">' + icon('folder', 19) + '<span id="workspace-label">' + esc(draft.workspaceLabel || 'Tormie / Agent workspace') + '</span><button type="button" data-action="pick-folder" ' + (editing ? 'disabled' : '') + '>Choose…</button></div><p class="helper">' + (editing ? 'Existing conversations keep their original environment.' : 'Files stay in this folder.') + '</p></div></div><div class="form-row"><span class="row-label">Receive records</span><div><div class="segmented"><button type="button" data-action="routing" data-value="manual" class="' + (draft.routing === 'manual' ? 'active' : '') + '">When invited</button><button type="button" data-action="routing" data-value="all" class="' + (draft.routing !== 'manual' ? 'active' : '') + '">Automatically</button></div><p class="helper">' + (draft.routing === 'manual' ? 'You can invite Pi from any record.' : 'Applies to new records after you save this setup.') + '</p>' + (draft.routing !== 'manual' ? '<select id="routing-scope" class="field" style="margin-top:9px"><option value="all" ' + (draft.routing === 'all' ? 'selected' : '') + '>All new records</option><option value="tags" ' + (draft.routing === 'tags' ? 'selected' : '') + '>Only records with these tags</option></select>' + (draft.routing === 'tags' ? '<input class="field" data-setup="tags" aria-label="Receiving tags" style="margin-top:8px" placeholder="#reading #ideas" value="' + esc(draft.tags) + '">' : '') : '') + '</div></div><div class="form-row"><label for="instructions">Instructions</label><div><textarea class="field" id="instructions" data-setup="instructions">' + esc(draft.instructions) + '</textarea><p class="helper">Describe how you want Pi to work, in your own words.</p></div></div><details class="environment" data-keep="setup-environment"><summary><span class="chevron">' + icon('right', 14) + '</span><strong>Environment</strong><span class="summary-end">' + esc(environmentLabel) + '</span></summary><div class="environment-body"><div class="env-row"><label for="model-select">Model</label><select id="model-select" class="field" style="width:65%"><option value="">Use Tormie default · ' + esc(app.state.host.modelName || 'Local default') + '</option>' + (app.state.host.models || []).map(model => '<option value="' + esc(model.provider + '/' + model.id) + '" ' + (draft.modelKey === model.provider + '/' + model.id ? 'selected' : '') + '>' + esc(model.name) + ' · ' + esc(model.provider.replace(/^cc-switch-/, '')) + '</option>').join('') + '</select></div><p class="helper">Uses your existing Pi sign-in. This Agent’s model does not change Pi’s default.</p><div class="env-row"><span>Tools</span><div class="check-group">' + ['read', 'write', 'edit'].map(tool => '<label><input type="checkbox" name="tool" value="' + tool + '" ' + (draft.tools.includes(tool) ? 'checked' : '') + (editing ? ' disabled' : '') + '>' + tool[0].toUpperCase() + tool.slice(1) + '</label>').join('') + '</div></div>' + (!editing ? '<div class="env-row"><span>' + esc(draft.skillName || 'Skill') + '</span><button type="button" class="text-button" data-action="pick-skill">' + (draft.skillPath ? 'Change…' : 'Add SKILL.md…') + '</button></div>' : '') + '<p class="helper">Shared tools and Skills are managed in Connections & Skills. File access stays on this Mac.</p></div></details><div class="form-footer"><p class="helper">Changes apply to ' + (editing ? 'new conversations for ' : '') + 'this Agent only.</p>' + button('cancel-setup', 'Cancel', '', 'type="button"') + '<button class="button primary" type="submit" ' + (app.busy || !draft.name.trim() ? 'disabled' : '') + '>' + (editing ? 'Save setup' : 'Create ' + esc(draft.name || 'Pi')) + '</button></div></form></div><aside class="agent-preview"><p class="eyebrow">YOUR AGENT</p><div class="preview-identity">' + dot() + '<div><h2 id="preview-name">' + esc(draft.name || 'Pi') + '</h2><p>On My Mac</p></div></div><div class="preview-lines"><p>' + icon('invite', 20) + (draft.routing === 'manual' ? 'Only when invited' : draft.routing === 'all' ? 'All new records' : 'Selected tags') + '</p><p>' + icon('folder', 20) + esc(draft.workspaceLabel || 'Agent workspace') + '</p><p>' + icon('circleCheck', 20) + 'Ready to chat</p></div><p class="preview-foot">Your Pi sign-in stays on this Mac.</p></aside></section>';
}

function profilePage() {
  const item = agent(app.selectedAgent); if (!item) return agentsPage();
  const runs = app.state.runs.filter(run => run.agentId === item.id);
  if (item.kind === 'tormie') return tormieProfile(item, runs, app.profileTab, capabilityViewState(item.id), app.state.account.status==='signed_in');
  const readiness = agentReadiness(item, localConnection(item,app.state), app.state.runs);
  let body;
  if (app.profileTab === 'abilities') body = abilitiesPage(capabilityViewState(item.id), item.id, capabilityArt);
  else if(app.profileTab==='environment'&&item.kind!=='pi'){
    const connection=localConnection(item,app.state);
    body='<div class="profile-grid"><div><div class="detail-row"><label>Execution</label><p>'+esc(harnessTitle(item.kind)+(connection.version?' '+connection.version:'')+' · On this Mac')+'</p><p class="small muted">Uses the sign-in and configuration for '+esc(harnessTitle(item.kind))+' on this Mac.</p></div></div></div>';
  }
  else if (app.profileTab === 'environment') body = '<div class="profile-grid"><div><div class="detail-row"><label>Execution</label><p>Pi ' + esc(app.state.host.version) + ' · My Mac</p><p class="small muted">Model and sign-in from your existing Pi configuration.</p></div><div class="detail-row"><label>Model</label><p>' + esc(item.model) + '</p></div><div class="detail-row"><label>Workspace</label><p>' + esc(item.workspaceLabel) + '</p><p class="small muted">' + esc(item.workspace) + '</p></div><div class="detail-row"><label>Enabled tools</label><p>' + item.tools.map(esc).join(' · ') + '</p></div><div class="detail-row"><label>Selected Skills</label><p>' + (item.skills.map(esc).join(' · ') || 'No Skills selected') + '</p></div><div class="detail-row"><label>Other services</label><p class="small muted">Global Pi extensions stay disabled. Manage tools and Skills in Abilities.</p></div></div></div>';
  else if (app.profileTab === 'activity') body = runsTable(runs);
  else body = '<div class="profile-grid"><div><div class="detail-row"><label>Instructions</label><p>' + esc(item.instructions || 'No custom instructions.') + '</p></div><div class="detail-row"><label>Receives</label><p>' + (item.routing === 'manual' ? 'Only when invited' : item.routing === 'all' ? 'All new records' : item.tags.map(tag => '#' + esc(tag)).join(' ')) + '</p><p class="small muted">Existing records are only processed when you invite this Agent.</p></div><div class="detail-row"><label>Workspace</label><p>' + esc(item.workspaceLabel) + '</p></div><div class="detail-row"><label>Conversation environment</label><p class="small muted">Each record keeps the setup it started with. Updates apply to new conversations.</p></div></div><aside class="profile-side"><p class="eyebrow">ON THIS MAC</p><div class="run-status"><span class="dot ' + readiness.tone + '"></span>' + esc(readiness.text) + '</div><p class="small muted">' + esc(item.model) + '</p><p class="small muted" style="margin-top:14px">' + runs.filter(run => run.status === 'completed').length + ' confirmed replies</p></aside></div>';
  return '<section class="full-pane"><button class="back" data-action="nav" data-page="agents">' + icon('left', 15) + 'Agents</button><div class="profile-header"><span class="agent-avatar">' + localAgentPortrait(item) + '</span><div><h1>' + esc(item.name) + '</h1><p class="small muted" style="margin-top:6px">'+esc(agentIdentity(item))+(capabilityReadiness(item)?' · '+esc(capabilityReadiness(item)):'')+'</p></div><div class="actions">' + button('agent-chat',hasSharedChat()?'Open Chat':'Open local conversation','primary')+button('pause-agent', item.enabled ? 'Pause Agent' : 'Resume Agent', 'subtle') + button('edit-agent', icon('edit', 14) + ' Edit setup') + '</div></div><nav class="tabs" aria-label="Agent details">' + ['overview', 'abilities', 'environment', 'activity'].map(tab => '<button data-action="profile-tab" data-tab="' + tab + '" class="' + (app.profileTab === tab ? 'active' : '') + '">' + tab[0].toUpperCase() + tab.slice(1) + '</button>').join('') + '</nav>' + body + '</section>';
}

function runsTable(runs) {
  return runs.length ? '<table class="run-table"><thead><tr><th>Record</th><th>Agent</th><th>Status</th><th class="hide-small">Started</th></tr></thead><tbody>' + [...runs].reverse().map(run => '<tr data-run="' + run.id + '"><td><div class="run-title">' + esc(run.direct?'Direct conversation':app.state.records.find(item => item.id === run.recordId)?.text || 'Record') + '</div></td><td>' + esc(agent(run.agentId)?.name || 'Pi') + '</td><td>' + label(run.status) + '</td><td class="hide-small muted">' + time(run.createdAt) + '</td></tr>').join('') + '</tbody></table>' : '<p class="no-records">No runs yet. Invite an Agent from a record to begin.</p>';
}

function disposeCommonDesktop() {
  if(!commonDesktop)return;
  commonDesktop.dispose();commonDesktop=null;localPane=null;
  localDesktopHost?.dispose();localDesktopHost=null;
  delete document.documentElement.dataset.nativeToolbarPending;
  delete document.documentElement.dataset.nativeWorkspaceToolbar;
  delete document.documentElement.dataset.nativeNoteActions;
  if(native)void nativeRequest('workspaceToolbar',{enabled:false});
}
function enableNativeWorkspaceToolbar(desktop) {
  if(!native||!window.webkit?.messageHandlers?.tormie)return;
  // The Notes DOM can paint before readiness. Reserve the toolbar for AppKit
  // synchronously, keeping search focusable for early keyboard shortcuts.
  document.documentElement.dataset.nativeToolbarPending='';
  void desktop.ready.then(async()=>{
    if(commonDesktop!==desktop)return;
    const result=await nativeRequest('workspaceToolbar',{enabled:true});
    if(result?.ok&&commonDesktop===desktop){
      document.documentElement.dataset.nativeWorkspaceToolbar='';
      document.documentElement.toggleAttribute('data-native-note-actions',result.noteActions===true);
    }
  }).catch(()=>{}).finally(()=>{
    if(commonDesktop===desktop)delete document.documentElement.dataset.nativeToolbarPending;
  });
}
const readingCaptureLinks=new WeakSet();
async function deliverCaptureLink(desktop=commonDesktop) {
  if(!native||isLocal()||!desktop||desktop!==commonDesktop||readingCaptureLinks.has(desktop))return;
  readingCaptureLinks.add(desktop);
  try {
    await desktop.ready;
    if(desktop!==commonDesktop||!desktop.canOpenImportedDraft())return;
    const result=await nativeRequest('pendingCaptureLink');
    if(result?.draft&&desktop===commonDesktop&&await desktop.openImportedDraft({...result.draft,returnToWorkspace:result.returnToWorkspace===true})){
      if(desktop===commonDesktop)await nativeRequest('acknowledgeCaptureLink',{draftID:result.draft.id});
    }
  }finally{readingCaptureLinks.delete(desktop);}
}
function checkCaptureLinks(desktop){
  void deliverCaptureLink(desktop).catch(error=>toast(error.message));
}
window.addEventListener('tormie-capture-link-ready',()=>{
  if(commonDesktop)checkCaptureLinks(commonDesktop);
  else if(native&&!workspaceGate&&hasAccountDesktop())render();
});
window.addEventListener('tormie-toggle-workspace-sidebar',()=>{
  if(native&&commonDesktop)$('html[data-native-workspace-toolbar] #app #sidebar-toggle')?.click();
});
window.addEventListener('tormie-search-workspace-notes',()=>{
  if(native)void commonDesktop?.focusSearch().catch(error=>toast(error.message));
});
window.addEventListener('tormie-compose-workspace-note',()=>{
  if(native)void commonDesktop?.focusCapture().catch(error=>toast(error.message));
});
function restoreVisibleReply() {
  const editorContext=app.renderedThread;
  const viewed=currentThread(),generation=viewed?.runtimeGeneration||0;
  const threadChanged=app.renderedThread!==viewed?.id||app.renderedGeneration!==generation;
  if(threadChanged){
    if(editorContext)replyDrafts.set(draftKey(editorContext,app.renderedGeneration),{text:app.reply,envelope:structuredClone(app.replyEnvelope)});
    app.renderedThread=viewed?.id;app.renderedGeneration=generation;
    const draft=replyDrafts.get(draftKey(viewed?.id,generation))||viewed?.replyDraft;
    app.reply=draft?.text||'';app.replyEnvelope=draft?.envelope||{recipient_agent_ids:viewed?[viewed.agentId]:[],mentions:[],dispatch_mode:viewed?'single':'none'};app.mentionQuery=null;
    if(app.modal?.type==='reply-draft-review')app.modal=null;
  }
  return threadChanged;
}
function localArchiveMarkup() {
  const records=displayedRecords();
  return '<section class="records-pane" aria-label="Local notes"><div class="feed-column">'+
    '<div class="capture-dock"><header class="mac-notes-heading"><h1>Local notes</h1>'+macSearchButton()+'</header>'+
    '<div id="local-note-search-slot" data-desktop-mount></div>'+tagNavigation.scopeMarkup()+'</div>'+
    '<div id="saved-notes" class="record-scroll" role="region" aria-label="Local originals" tabindex="0" data-read-key="'+esc(recordReadKey())+'">'+
    '<div class="records-list" data-note-card-list>'+(records.length?records.map(recordCard).join(''):'<p class="no-records">No local notes in this view.</p>')+
    '</div>'+tagNavigation.resultMarkup()+recordContinuationMarkup()+'</div></div></section>'+
    (app.hideInspector?'':inspector());
}

// A local reply belongs beside the shared feed. Do not mount a second
// Notes page just to inspect a result or continue a conversation.
function renderLocalDiscussion(){
  const workspace=document.querySelector('#app.common-desktop-root .workspace');
  if(!workspace)return;
  const previous=workspace.querySelector(':scope > .inspector');
  const divider=workspace.querySelector(':scope > [data-discussion-resize]');
  if(app.hideInspector||app.page!=='records'||workspace.querySelector('[data-mac-notes]').hidden){
    if(previous){
      discussionLayout.reset();previous.remove();divider?.remove();
      workspace.classList.remove('discussion-open');delete workspace.dataset.discussionMode;
    }
    return;
  }
  if(composing){deferredRender=true;return;}
  const focused=previous?.contains(document.activeElement)?document.activeElement.id:null;
  const threadChanged=restoreVisibleReply();
  const view=previous?.querySelector('#conversation'),top=view?.scrollTop;
  const following=!view||view.scrollHeight-view.clientHeight-top<60;
  const template=document.createElement('template');
  template.innerHTML=inspector();
  if(!template.content.firstElementChild)return;
  if(previous)previous.replaceWith(template.content);
  else workspace.append(template.content);
  if(!divider)workspace.insertAdjacentHTML('beforeend','<div class="discussion-resize" data-discussion-resize role="separator" aria-label="Resize notes and AI" aria-orientation="vertical" tabindex="0" hidden></div>');
  workspace.classList.add('discussion-open');discussionLayout.attach(workspace);
  const next=workspace.querySelector(':scope > .inspector #conversation');
  if(next)next.scrollTop=threadChanged||following?next.scrollHeight:top;
  refreshRouting();
  if(focused)document.getElementById(focused)?.focus({preventScroll:true});
}
function renderLocalPane() {
  if(composing){deferredRender=true;return;}
  const focused=document.activeElement,focusId=localPane.contains(focused)?focused.id:null;
  const conversation=localPane.querySelector('#conversation');
  const scrollTop=conversation?.scrollTop||0;
  const following=!conversation||conversation.scrollHeight-conversation.clientHeight-scrollTop<60;
  const threadChanged=restoreVisibleReply();
  const reply=localPane.querySelector('#reply');
  if(reply&&reply.value!==app.reply)reply.value=app.reply;
  localPane.dataset.localView=app.page;
  const markup={
    agents:agentsPage,profile:profilePage,setup:setupPage,chat:directChatPage,records:localArchiveMarkup,
    conversations:()=>conversationsPage()+(app.hideInspector?'':inspector()),
    'account-library':()=>localAccountEntry('library'),
    library:()=>libraryPage({...app.state,capabilityBusy:app.capabilityBusy},app.libraryView,capabilityArt),
    activity:()=>'<section class="full-pane"><div class="pane-header"><h1>'+esc(localText().label('activity'))+'</h1></div>'+runsTable(app.state.runs)+'</section>',
  }[app.page]?.()||agentsPage();
  const openDetails=new Set([...localPane.querySelectorAll('details[data-keep][open]')].map(node=>node.dataset.keep));
  reconcileVoiceDOM(localPane,markup);
  for(const detail of localPane.querySelectorAll('details[data-keep]'))if(openDetails.has(detail.dataset.keep))detail.open=true;
  const next=localPane.querySelector('#conversation');
  if(next)next.scrollTop=threadChanged||following?next.scrollHeight:scrollTop;
  if(focusId&&!focused.isConnected)document.getElementById(focusId)?.focus({preventScroll:true});
  if(app.page==='records'){syncVoiceRecords();inlineEditor.attach();noteSearch?.reconcile();scheduleRecordContinuation();}
  refreshRouting();renderModal();cardCitations.reconcile();
}
function render() {
  noteSearch?.reconcile();
  applyAccountStatus();
  if(native&&app.state) movingDay.present(app.state);
  if(!workspaceGate&&usesHeaderSearch()&&['local_archive','signed_in'].includes(app.state?.account?.status)){
    const owner=cardOwner();
    if(commonDesktopOwner!==owner){disposeCommonDesktop();commonDesktopOwner=owner;}
    if(!commonDesktop){commonDesktop=mountMacDesktop({root:$('#app'),workspaceHost:isLocal()?localWorkspace():accountWorkspace(),
      agentBridge:native?{
        request:(operation,input={})=>api('acp/'+operation,input),
        authorize:(operation,adapter)=>nativeRequest('acpAdapter',{operation,adapter}),
      }:undefined,nativeShortcuts:!!macKeyboard,onError:error=>toast(error.message),
      onImportedDraftClosed:()=>checkCaptureLinks(commonDesktop),
      onDeviceTools:()=>openDeviceCapabilities(()=>{}),
      onPluginsChanged:()=>void api('state').then(updateState).catch(()=>{}),
      onFloatWriter:macKeyboard?async()=>{
        const result=await nativeRequest('window',{action:'floatWriter'});
        if(!result?.ok)throw Error(result?.error||'Could not float this draft. Your editor is still open.');
      }:undefined,
      onExpandQuickNote:native?async()=>{
        const result=await nativeRequest('window',{action:'expand'});
        if(!result?.ok)throw Error('The workspace window did not expand.');
      }:undefined,
      onLocalWorkspace:({agentID,threadId,conversation,archive,work,isCurrent,mount,localRoute})=>{
        if(agentID&&!agent(agentID))throw new Error('This Agent is unavailable on this Mac.');
        if(conversation)return openAgentChat(agentID,threadId,{isCurrent,onOpen:()=>{localPane=mount();}});
        if(!isCurrent())return;
        localPane=mount();
        if(agentID){inspectLocalAgent(agentID);return;}
        app.page=archive?'records':({conversation:'conversations',plugins:'library',library:'account-library'})[localRoute]||'agents';
        if(app.page==='conversations'&&directory.owner!==cardOwner()){
          directory={owner:cardOwner(),serial:0,rows:[],work:[],scope:'chat',filter:'All',query:'',cursor:null,error:''};
        }
        app.modal=null;
        app.hideInspector=!work;
        if(work){app.selectedRecord=work.record_id;app.selectedThread=work.thread_id;}
        render();
      },
      onLocalSearch:()=>{
        if(app.page!=='records'||app.modal||localPane?.hidden)return false;
        openLocalSearch();return true;
      },
      prepareLocalPane:async()=>{
        if(app.page==='records')await inlineEditor.prepareClose();
        noteSearch?.close(false);
      },
      onLocalNoteScope:refs=>{
        const thread=currentThread();
        if(!localPane?.isConnected||!thread?.direct)throw Error('Reopen the Mac conversation before attaching notes.');
        if(!agent(thread.agentId)?.capabilities?.connections?.some(binding=>binding.id==='tormie-cards'&&binding.tools?.includes('tormie_notes_read')))
          throw Error('Allow this Agent to read Tormie notes in Agent details before sending an analysis.');
        app.replyEnvelope={...app.replyEnvelope,researchRefs:refs};
        retainReply(thread,app.reply,app.replyEnvelope);renderLocalPane();
      },
      onSignOut:async()=>{await commonDesktop?.prepareClose();const result=await api('account/logout',{});await adoptWorkspace(result.account);}});
      if(accountQuickNote)commonDesktop.setQuickNote(true,true);
      enableNativeWorkspaceToolbar(commonDesktop);
      checkCaptureLinks(commonDesktop);
      void commonDesktop.ready.then(()=>{syncMacUpdateButton();return macKeyboard?.workspaceReady();}).catch(()=>{});
    }
    localDesktopHost?.refreshLanguage();
    commonDesktop.hostChanged();
    if(localPane?.isConnected&&!localPane.hidden)renderLocalPane();
    else if(localDesktopHost){renderLocalDiscussion();renderModal();}
    return;
  }
  if(commonDesktop){disposeCommonDesktop();commonDesktopOwner=null;}

  reinstallPanel.observe();
  if (composing || document.querySelector('.shell')?.dataset?.sidebarDragging==='true' || document.querySelector('.workspace')?.dataset?.discussionDragging==='true') { deferredRender = true; return; }
  if (!app.state) { $('#app').innerHTML = '<div class="loading">' + localCopy().t('auth.openingLocalWorkspace') + '</div>'; return; }
  if (workspaceGate || !['local_archive', 'signed_in'].includes(app.state.account?.status)) {
    cardCitations.reset();
    const password = document.querySelector('#auth-password')?.value || '';
    const focusedAuth = document.activeElement?.id;
    tagNavigation.reset();app.tagReturn=null;sidebarLayout.reset();discussionLayout.reset();captureLayout.reset();inlineEditor.reset();
    const previousLogin = $('.journal-login');
    const loginScroll = previousLogin?.scrollTop;
    const panelScroll = previousLogin?.querySelector('.login-panel').scrollTop;
    const disclosure = previousLogin?.querySelector('.auth-email-disclosure');
    if (disclosure) auth.showEmail = disclosure.open;
    document.documentElement.lang = localCopy(app.state?.localLanguage).lang;
    $('#app').innerHTML = topbar(false) + loginView(app.state.account, auth, native, workspaceGate);
    const login = $('.journal-login');
    if (login && !previousLogin) login.classList.add('arriving');
    if (login && previousLogin) {
      login.scrollTop = loginScroll;
      login.querySelector('.login-panel').scrollTop = panelScroll;
    }
    const passwordField = document.querySelector('#auth-password'); if (passwordField && !auth.busy && app.state.account.status !== 'signing_in') passwordField.value = password;
    if (focusedAuth) document.getElementById(focusedAuth)?.focus({preventScroll:true});
    $('#overlay').innerHTML = ''; return;
  }
  rememberRecordScroll();
  captureEditor.beforeRender();inlineEditor.beforeRender();
  const editorContext = app.renderedThread;
  const preservedEditors = new Map([...document.querySelectorAll('textarea[id]:not(#capture):not([data-inline-editor] textarea)')].map(node=>[node.id,{node,start:node.selectionStart,end:node.selectionEnd,direction:node.selectionDirection,top:node.scrollTop,thread:editorContext}]));
  const preservedMedia = new Map([...document.querySelectorAll('[data-asset][data-owner]')].map(node => [node.dataset.owner + '/' + node.dataset.asset, node]));
  const focused = document.activeElement; const focusId = focused?.id; const range = focused && 'selectionStart' in focused ? [focused.selectionStart, focused.selectionEnd, focused.selectionDirection] : null;
  const threadChanged=restoreVisibleReply();
  const scrolls = [...document.querySelectorAll('.conversation,.records-pane,.record-scroll,.capture-dock,.full-pane,.setup,.sidebar-scroll,.tag-list')].map(el => [el.className, el.scrollTop, el.scrollHeight - el.clientHeight - el.scrollTop < 60]);
  const textareaScrolls = [...document.querySelectorAll('textarea[id]')].map(el=>[el.id,el.scrollTop]);
  const disclosures = [...document.querySelectorAll('details[data-keep]')].map(el => [el.dataset.keep,el.open]);
  if (!app.selectedRecord) app.selectedRecord = app.state.records[0]?.id;
  // Equal markup can still contain a dirty textarea value after a thread switch.
  const replyInput=$('#reply');if(replyInput&&replyInput.value!==app.reply)replyInput.value=app.reply;
  const trashSurface=document.querySelector('.record-trash-page');
  if(app.page==='trash')trashSurface?.remove();else recordTrash.close();
  const content = app.page==='conversations'?conversationsPage()+(app.hideInspector?'':inspector()):app.page==='trash'?'<div id="trash-page" class="trash-page-host"></div>':app.page==='chat'?directChatPage():app.page === 'records' ? recordsPane() + (app.hideInspector ? '' : inspector()) : app.page === 'setup' ? setupPage() : app.page === 'profile' ? profilePage() : app.page === 'library' ? libraryPage({...app.state,capabilityBusy:app.capabilityBusy}, app.libraryView, capabilityArt) : app.page === 'activity' ? '<section class="full-pane"><div class="pane-header"><h1>Activity</h1></div>' + runsTable(app.state.runs) + '</section>' : agentsPage();
  reconcileVoiceDOM($('#app'),topbar() + '<main data-capture-position="pinned" class="shell desktop-surface '+(app.quickNote?'quick-note':'')+'">'+sidebar()+'<div id="sidebar-resize" class="sidebar-resize" data-sidebar-resize role="separator" aria-label="Resize sidebar" aria-orientation="vertical" aria-valuemin="60" aria-valuemax="360" aria-valuenow="252" tabindex="0" style="position:absolute"></div><button id="sidebar-scrim" class="sidebar-scrim" aria-label="Close sidebar"></button><div class="workspace '+(app.hideInspector?'':'discussion-open')+'">'+content+'<div id="discussion-resize" class="discussion-resize" data-discussion-resize role="separator" aria-label="Resize notes and AI" aria-orientation="vertical" tabindex="0" hidden></div><div id="local-card-discussion" data-desktop-mount data-card-discussion-slot></div></div></main>');
  syncMacUpdateButton();
  syncVoiceRecords();
  if(app.page==='trash')void recordTrash.open({root:$('#trash-page')});
  if(isLocal()){
    const {lang,t}=localText();auth.localLanguage=app.state.localLanguage;document.documentElement.lang=lang;
    captureEditor.setInterfaceCopy(lang==='en'?'New record':t('notes.new'),t('capture.placeholder'));
  }
  if(!isLocal())captureEditor.setInterfaceCopy('New record',presentation(capabilityIdentity()).t('capture.placeholder'));
  captureEditor.mount($('#capture-slot')||document.querySelector('.capture-dock .capture-editor'), { key: app.state.workspaceKey, generation: app.state.account.generation }, app.capture);
  mountInlineMedia();
  sidebarLayout.attach(document.querySelector('.shell'));
  positionSidebarMore();
  captureLayout.attach(document.querySelector('.shell'));
  inlineEditor.attach();
  discussionLayout.attach(document.querySelector('.workspace'));
  noteSearch?.reconcile();
  for (const node of document.querySelectorAll('textarea[id]:not(#capture):not([data-inline-editor] textarea)')) {
    const old=preservedEditors.get(node.id);
    if(old && old.node.value===node.value && old.node.getAttribute('aria-label')===node.getAttribute('aria-label') && (node.id!=='reply'||old.thread===app.renderedThread)) {
      old.node.disabled=node.disabled; node.replaceWith(old.node); old.node.setSelectionRange(old.start,old.end,old.direction); old.node.scrollTop=old.top;
    }
  }
  for (const node of document.querySelectorAll('[data-asset][data-owner]')) { const old = preservedMedia.get(node.dataset.owner + '/' + node.dataset.asset); if (old) node.replaceWith(old); }
  for (const [key,open] of disclosures) { const el = document.querySelector('details[data-keep="' + key + '"]'); if (el) el.open = open; }
  for (const [cls, top, atBottom] of scrolls) { const el = [...document.querySelectorAll('.conversation,.records-pane,.record-scroll,.capture-dock,.full-pane,.setup,.sidebar-scroll,.tag-list')].find(item => item.className === cls); if (el) el.scrollTop = cls === 'conversation' && threadChanged ? 0 : cls === 'conversation' && atBottom ? el.scrollHeight : top; }
  if(app.revealReply){const pane=$('#conversation'),message=pane&&[...pane.querySelectorAll('[data-reply-run]')].find(node=>node.dataset.replyRun===app.revealReply);if(message)pane.scrollTop=Math.max(0,pane.scrollTop+message.getBoundingClientRect().top-pane.getBoundingClientRect().top-12);app.revealReply=null;}
  if (focusId && (app.modal?.type!=='source'||focused?.closest?.('#overlay')) && document.getElementById(focusId)) { const el = document.getElementById(focusId); el.focus({ preventScroll: true }); if (range && Number.isInteger(range[0]) && Number.isInteger(range[1]) && el.setSelectionRange) el.setSelectionRange(...range); }
  restoreRecordScroll();
  refreshRouting(); refreshMentionPicker();
  renderModal();
  if (focusId && (app.modal?.type!=='source'||focused?.closest?.('#overlay')) && document.getElementById(focusId)) { const el = document.getElementById(focusId); el.focus({ preventScroll: true }); if (range && Number.isInteger(range[0]) && Number.isInteger(range[1]) && el.setSelectionRange) el.setSelectionRange(...range); }
  if (focused?.isConnected && (focused.closest?.('#overlay')||focused.closest?.('.record-trash-page'))) focused.focus({preventScroll:true});
  for (const [id,top] of textareaScrolls) { const el=document.getElementById(id); if(el) el.scrollTop=top; }
  scheduleRecordContinuation();scheduleAccountWork();
  cardCitations.reconcile();
}

function renderModal() {
  const sourceFocus=document.activeElement?.closest?.('#overlay')?document.activeElement.id:null;
  const value = app.modal; if(value&&app.noteFilterOpen)closeNoteFilter(); if(value&&app.sidebarMoreOpen)closeSidebarMore(); const pane=document.querySelector('.desktop-workspace-dialog[open]');if(pane)pane.inert=!!value; if (!value) { $('#overlay').innerHTML = ''; cardCitations.reconcile(); return; }
  let title; let body; let footer = ''; let cls = '';
  let resultKey;
  const retainedForm = document.querySelector('#overlay form[data-cap-key]');
  const modalFocus=document.activeElement?.closest?.('.modal')?{cap:document.activeElement.dataset.capAction,action:document.activeElement.dataset.action,args:document.activeElement.matches('[aria-label="Exact tool arguments"]')}:null;
  if(value.type==='cap-approval'){const run=app.state.runs.find(item=>item.id===value.runId),request=run?.toolRequests?.find(item=>item.id===value.request.id);value.request={...(request||value.request),resolved:!request||request.status!=='awaiting_approval'||run.status!=='awaiting_approval'};}
  if (value.type.startsWith('cap-')) {
    let presentation=value;
    if(value.type==='cap-approval'){
      const latest=app.state.runs.find(run=>run.id===value.runId)?.toolRequests?.find(request=>request.id===value.request?.id);
      const unchanged=latest&&JSON.stringify([latest.arguments,latest.review])===JSON.stringify([value.request.arguments,value.request.review]);
      presentation={...value,request:{...value.request,resolved:!unchanged||latest.status!=='awaiting_approval'}};
    }
    ({title,body,footer}=capabilityModal({...app.state,capabilityBusy:app.capabilityBusy},presentation)); cls='cap-modal';
  } else if(value.type==='assistant-settings'){
    title='Assistant settings';body=assistantSettings();
  } else if(value.type==='reply-draft-review'){
    const preview=(name,d)=>'<h3>'+name+'</h3><pre class="source-original">'+esc(d?.text||'Empty draft')+'</pre><p>'+esc(d?.envelope.recipient_agent_ids.map(id=>agent(id)?.name||id).join(', ')||'No recipients')+'</p>';
    title=value.earlier?'Review earlier draft':'Review draft conflict';
    body=preview(value.earlier?'Earlier runtime':'This editor',value.mine)+preview('Saved in this context',value.saved);
    footer=button('close-modal','Cancel','subtle')+button('use-saved-draft','Use saved draft','subtle')+button('keep-reply-draft',value.earlier?'Use in this context':'Keep my draft','primary');
  } else if(value.type==='fresh-context') {
    title='Review fresh context';
    body='<p>The next Send uses this note (version '+esc(value.version)+') and '+esc(value.name)+'’s current setup (revision '+esc(value.revision)+'). Earlier messages and tool receipts stay in history.</p><p class="source-original">'+esc(value.source)+'</p>';
    footer=button('close-modal','Cancel','subtle')+button('confirm-fresh-context','Use fresh context','primary');
  } else if(value.type==='research-source') {
    title=(value.ref.coordinate==='derived_transcript'?'Transcript':'Original')+' · version '+esc(value.ref.version);const result=value.result;
    body=value.loading?'<p class="muted">Reading this exact source…</p>':value.error?'<p class="notice error">'+esc(value.error)+'</p>':'<p class="small muted">'+(result.coordinate==='derived_transcript'?'Derived transcript':'Original text')+' · characters '+esc(result.range_codepoints?.[0])+'–'+esc(result.range_codepoints?.[1])+' of '+esc(result.total_codepoints)+'</p><div class="source-original">'+esc(result.text)+'</div>';
    if(result?.next_offset!==null&&Number.isInteger(result?.next_offset))footer=button('research-source-next','Next excerpt','subtle');
    if(value.returnTo)footer+=button('research-back-topic','Back to topic');
  } else if(value.type==='research-topic') {
    title='Save topic';body='<p class="muted">Save a derived collection of these exact sources. Originals stay unchanged.</p><label class="helper" for="topic-title">Title</label><input id="topic-title" class="field" maxlength="160" value="'+esc(value.title)+'">'+(value.draft.groups||[]).map(group=>'<p class="small"><strong>'+esc(group.title)+'</strong> · Inferred group</p>').join('')+value.draft.refs.map(ref=>'<button class="cap-source-link" data-action="research-source" data-id="'+esc(ref.record_id)+'" data-version="'+ref.version+'" data-source-hash="'+esc(ref.source_hash||'')+'" data-coordinate="'+esc(ref.coordinate||'original_text')+'">'+(ref.coordinate==='derived_transcript'?'Transcript':'Original')+' · version '+ref.version+'</button>').join('')+(value.error?'<p class="notice error">'+esc(value.error)+'</p>':'');footer=button('confirm-topic',value.saving?'Saving…':'Save topic','primary',value.saving?'disabled':'');
  } else if (value.type === 'card-original') {
    title='Original and versions';body='<p class="small muted">Original note · Version '+esc(value.source.version)+'</p><nav aria-label="Saved versions">'+value.versions.map(version=>button('card-original-version','Version '+version,'subtle','data-version="'+version+'" aria-pressed="'+(version===value.source.version)+'"')).join('')+'</nav><div class="source-original">'+esc(value.source.text)+'</div>';footer=button('card-original-copy','Copy original');
  } else if (value.type === 'card-related') {
    title='Related notes';body='<p class="muted">Matching tags and words in notes cached on this Mac. Based on version '+esc(value.source.version)+'.</p><div class="card-related-list">'+(value.records.length?value.records.map(item=>'<button class="card-related-note" data-action="card-related-open" data-id="'+esc(item.id)+'" data-version="'+item.version+'"><p>'+esc(item.text.slice(0,260))+'</p><span>Version '+item.version+' · '+esc(date(item.createdAt||item.captured_at))+'</span></button>').join(''):'<p class="helper">No matching notes in this Mac’s cache.</p>')+'</div>';
  } else if (value.type === 'discover') {
    title = 'Add an Agent'; body = '<p class="muted">Choose an Agent already installed on this Mac.</p>' + harnessCards() + '<p class="helper" style="margin-top:17px">' + (app.state.host.error ? esc(app.state.host.error) : 'A connection check does not send a record or test a model.') + '</p>';
    footer = button('discover-again', icon('refresh', 14) + ' Check again', 'subtle', app.state.host.checking ? 'disabled' : '');
  } else if (value.type === 'invite') {
    title = 'Ask an Agent'; body = '<p class="muted">Share this record with one Agent. Your original stays unchanged.</p><div style="margin-top:20px">' + app.state.agents.filter(item => item.enabled).map(item => '<button class="agent-row" style="width:100%;text-align:left" data-action="invite-agent" data-id="' + item.id + '"><span class="agent-avatar">' + dot() + '</span><div><h3>' + esc(item.name) + '</h3><p class="small muted">' + esc(agentIdentity(item)) + '</p></div><span style="margin-left:auto">' + icon('right', 17) + '</span></button>').join('') + '</div>';
    footer = button('add-agent', icon('plus', 14) + ' Create another Agent', 'subtle');
  } else if (value.type === 'record-result' || value.type === 'record-result-source') {
    const run=app.state.runs.find(item=>item.id===value.runId),thread=run&&app.state.threads.find(item=>item.id===run.threadId),item=thread&&[...app.state.records,...(app.olderRecords||[]),...(app.searchResult||[])].find(item=>item.id===thread.recordId);
    if(!run||!thread){app.modal=null;renderModal();return;}
    const author=agent(thread.agentId);
    const selectedSource=value.fromWork||run.delegation?workSources(run,thread,item)[value.sourceIndex||0]:null;
    const original=selectedSource?selectedSource.text:sourceSnapshot(thread,item);
    const layer=thread.sourceLayer;
    const synthetic=thread.synthetic??item?.synthetic;
    const citations=insightSources(run,thread);
    resultKey=JSON.stringify(value.type==='record-result-source'?[value.type,run.id,original,layer,thread.recordVersion,synthetic,value.fromWork,value.sourceIndex]:[value.type,run.id,run.status,workText({run,thread}),thread.recordVersion,author?.name,author?.kind,run.artifacts,run.memorySources,run.memorySourcesRedacted,citations]);
    if(document.querySelector('.record-result-modal')?.dataset.resultKey===resultKey)return;
    cls='result-modal record-result-modal';
    if(value.type==='record-result-source'){
      title='Source for this result';
      body='<p class="result-provenance">'+(selectedSource?esc(selectedSource.label):layer==='derived_transcript'?'Derived transcript':layer==='original_text'?'Original note':'Source text')+' · version '+esc(selectedSource?selectedSource.version:thread.recordVersion)+(synthetic?' · Synthetic example':'')+'</p><div class="source-original">'+esc(original??'This earlier original is not available in this view.')+'</div>';
      footer=value.fromWork?button('close-modal','Back to note','subtle'):button('back-record-result','Back to result','subtle',`data-run-id="${esc(run.id)}"`);
    }else{
      title='A result from '+(author?.name||'your Agent');
      body='<p class="result-provenance">'+esc(label(run.status))+' · '+(author?.kind==='tormie'?'Your account':'On My Mac')+' · source version '+esc(run.recordVersion??thread.recordVersion)+'</p><div class="markdown" data-citation-run="'+esc(run.id)+'">'+markdown(workText({run,thread}),{sources:citations})+'</div>'+(run?.memorySources?.length?'<button class="text-button" data-action="account-memory-sources" data-run-id="'+esc(run.id)+'">Account Memory · '+run.memorySources.length+' sources</button>':run.memorySourcesRedacted?'<p class="small muted">Account Memory sources are unavailable in this session.</p>':'')+(run.artifacts||[]).map(file=>'<button class="artifact" data-action="artifact" data-id="'+esc(file.id)+'"><span class="file-icon">'+icon('file',22)+'</span><div><strong>'+esc(file.name)+'</strong><span>Verified local file</span></div>'+icon('open',16)+'</button>').join('');
      footer=button('record-result-source','Inspect source','subtle',`data-run-id="${esc(run.id)}"`)+button('result-discussion','Continue discussion','primary',`data-run-id="${esc(run.id)}"`);
    }
  } else if (value.type === 'account-memory-sources') {
    title='Account Memory sources'; const sources=app.state.runs.find(item=>item.id===value.runId)?.memorySources||[]; body='<p class="muted">Saved Memory used for this reply, separate from the card you selected. Correct or disable saved Memory in your Tormie account settings.</p>'+sources.map(ref=>'<div class="detail-row"><label>Original · version '+esc(ref.version)+'</label><div class="source-original">'+esc(ref.quote)+'</div><p class="helper">Record '+esc(ref.record_id)+'</p></div>').join('');
  } else if (value.type === 'source') {
    const item=record(),source=discussionSource(item);
    cls='source-modal';
    title=source.layer==='original_text'?'Original record':source.name;
    body='<p class="small muted">'+esc(source.name)+' · version '+esc(source.version)+(item.synthetic?' · Synthetic example':'')+'</p><div class="source-original">'+esc(source.text??'This source version is unavailable in this view.')+'</div><p class="helper source-boundary">Agent replies and files are kept separately from this source.</p>';
    footer=button('copy-source',icon('copy',14)+' '+(source.layer==='derived_transcript'?'Copy transcript':source.layer==='original_text'?'Copy original':'Copy source'),'','id="source-copy" '+(source.text===undefined?'disabled':''))+button('edit-record','Edit current note','','id="source-edit"');
  } else if (value.type === 'edit-record') {
    title = 'Edit record'; body = '<p class="muted">Save a new version. Earlier replies keep their original source.</p><textarea class="field" id="edit-record" style="margin-top:20px;min-height:170px">' + esc(value.editText ?? record().pendingEdit?.text ?? record().text) + '</textarea>'; footer = button('save-edit', 'Save new version', 'primary');
  } else if (value.type === 'review-original') {
    title = 'Keep this original'; body = '<p class="muted">This original could not sync. Review it and save a new card. The earlier original and failed request stay on this Mac.</p><textarea id="review-original-text" class="field" style="min-height:170px;margin-top:20px">' + esc(value.draft) + '</textarea><p class="helper">This action saves a card only. It does not invite an Agent.</p>'; footer = button('recover-original', 'Save as a new card', 'primary');
  } else if (value.type === 'review-edit') {
    title = 'Review your edit'; body = '<p class="small muted">Current saved version ' + value.version + '</p><div class="source-original">' + esc(value.currentText) + '</div><label class="helper" for="review-edit-text">Your edit</label><textarea id="review-edit-text" class="field" style="min-height:150px;margin-top:8px">' + esc(value.draft) + '</textarea><p class="helper">Save another version explicitly. The current original stays in history.</p>'; footer = button('resolve-edit', 'Save my edit as a new version', 'primary');
  } else if (value.type === 'artifact') {
    title = value.name || 'Opening file…'; cls = 'result-modal'; body = value.loading ? '<p class="muted">Reading the verified result…</p>' : '<p class="small muted">Verified local file · immutable preview</p><div class="markdown">' + markdown(value.text) + '</div>';
    footer = value.loading ? '' : button('copy-artifact', icon('copy', 14) + ' Copy text') + button('reveal-artifact', icon('folder', 14) + ' Reveal on My Mac', 'primary');
  } else if (value.type === 'path') {
    title = value.kind === 'folder' ? 'Choose a workspace' : 'Add a Skill'; body = '<p class="muted">' + (native ? 'Choose a path on this Mac.' : 'For browser testing, enter an absolute path on this Mac.') + '</p><input id="local-path" class="field" style="margin-top:20px" value="' + esc(value.pathText || '') + '" placeholder="' + (value.kind === 'folder' ? '/Users/you/Documents/Reading' : '/path/to/SKILL.md') + '">'; footer = button('use-path', 'Use this ' + (value.kind === 'folder' ? 'folder' : 'Skill'), 'primary');
  } else if (value.type === 'account') {
    const details = app.state.account.status === 'local_archive' ? {...app.state.account,total:app.state.recordsTotal,localLanguage:app.state.localLanguage} : app.state.account;
    title = isLocal()?localText().t('nav.settings'):'Settings'; body = accountDetails(details,app.state.preferences,value); footer = app.state.account.status === 'local_archive' ? button('show-sign-in',localText().t('auth.login'),'primary') : button('sync-now', 'Sync now') + button('sign-out', 'Sign out', 'subtle');
  } else if (value.type === 'host') {
    title = 'On this Mac'; body = harnessCards()+'<div class="detail-row"><label>Connection</label><p>' + (app.state.host.connected ? 'RPC connection checked' : 'Not connected') + '</p></div><div class="detail-row"><label>Pi version</label><p>' + esc(app.state.host.version || 'Not found') + '</p></div><div class="detail-row"><label>Selected model</label><p>' + esc(app.state.host.modelName || 'Unavailable') + '</p></div><p class="helper">Connection checked means Pi responds. A confirmed reply requires a successful model run. Pi replies and files remain local to this workspace.</p>';
    footer = button('discover-again', 'Check connection', 'primary', app.state.host.checking ? 'disabled' : '');
  }
  $('#overlay').innerHTML = '<div class="modal-backdrop"><section class="modal ' + cls + '" role="dialog" aria-modal="true" aria-label="' + esc(title) + '"><div class="modal-head"><h2>' + esc(title) + '</h2>' + iconButton('close-modal', 'close', 'Close dialog',value.type==='source'?'id="source-close"':'') + '</div>' + body + '<div class="modal-footer">' + footer + '</div></section></div>';
  cardCitations.reconcile();
  if(value.type==='source')(document.getElementById(sourceFocus)||document.getElementById('source-close'))?.focus({preventScroll:true});
  if(value.type==='cap-approval'){const controls=[...document.querySelectorAll('#overlay button,#overlay [tabindex="0"]')];const target=controls.find(node=>modalFocus?.cap?node.dataset.capAction===modalFocus.cap:modalFocus?.args?node.matches('[aria-label="Exact tool arguments"]'):node.dataset.action==='close-modal');(target||controls[0])?.focus({preventScroll:true});}
  if(resultKey){const modal=document.querySelector('.record-result-modal');modal.dataset.resultKey=resultKey;modal.querySelector('[data-action="close-modal"]').focus({preventScroll:true});}
  if (value.type.startsWith('cap-')) {
    const fresh = document.querySelector('#overlay form');
    const lease = app.state.workspaceKey + ':' + app.state.account.generation;
    if (fresh) {
      if (retainedForm?.dataset.capKey === String(value.capKey) && retainedForm.dataset.capLease === lease && retainedForm.getAttribute('id') === fresh.getAttribute('id')) {
        for (const fieldset of retainedForm.querySelectorAll('fieldset')) fieldset.disabled = app.capabilityBusy;
        fresh.replaceWith(retainedForm);
      } else { fresh.dataset.capKey=String(value.capKey); fresh.dataset.capLease=lease; }
      refreshCapabilityValidity();
    }
  }

}
function closeModal() {
  const focus=app.modal?.returnFocus;app.modal=null;renderModal();
  if(focus)document.getElementById(focus)?.focus({preventScroll:true});
}

function abilityDraft(id) {
  const saved=agent(id); const previous=capabilityDrafts.get(id);
  if (!previous || !previous.dirty && previous.expectedRevision!==saved.revision) {
    const item=saved;
    capabilityDrafts.set(id,{expectedRevision:item.revision,skills:structuredClone(item.capabilities?.skills||[]),connections:structuredClone(item.capabilities?.connections||[]),dirty:false});
  }
  return capabilityDrafts.get(id);
}
function capabilityViewState(id) {
  const draft=abilityDraft(id); const source=agent(id); const resources=app.state.library;
  const skills=draft.skills.map(binding=>{
    const known=source.abilities?.skills.find(item=>item.id===binding.id&&item.version===binding.version);
    const latest=resources.skills.find(item=>item.id===binding.id);
    const detail=known||latest||{}; const missing=(detail.requires||[]).filter(key=>!resources.connections.some(item=>item.id===key&&item.status==='connected')||!draft.connections.some(item=>item.id===key&&item.tools.length));
    return {...detail,...binding,latestVersion:latest?.version,status:detail.unavailable?'unavailable':missing.length?'needs_connection':'ready',reason:detail.unavailable?'The imported Skill is unavailable. Import its instructions again.':missing.length?'Select the required connection tools below.':''};
  });
  return {...app.state,capabilityBusy:app.capabilityBusy,agents:app.state.agents.map(item=>item.id===id?{...item,revision:draft.expectedRevision,capabilities:draft,abilities:{...item.abilities,skills,status:skills.some(x=>x.enabled&&x.status!=='ready')?'needs_setup':'ready',dirty:draft.dirty,conflict:draft.dirty&&draft.expectedRevision!==source.revision,appliedRevision:draft.dirty?null:item.abilities?.appliedRevision}}:item)};
}
function readAbilities(form) {
  const enabled=new Set([...form.querySelectorAll('[name="skillEnabled"]:checked')].map(node=>node.value));
  const skills=[...form.querySelectorAll('[name="skillVersion"]')].filter(node=>node.dataset.bound==='true'||enabled.has(node.dataset.skillId)).map(node=>({id:node.dataset.skillId,version:Number(node.value),enabled:enabled.has(node.dataset.skillId)}));
  const connections=[];
  for(const input of form.querySelectorAll('[name="grantTool"]:checked')) {
    let grant=connections.find(item=>item.id===input.dataset.connectionId);
    if(!grant){grant={id:input.dataset.connectionId,tools:[],autoApprovedTools:[]};connections.push(grant);}
    grant.tools.push(input.value);
    const approval=[...form.querySelectorAll('[name="toolApproval"]')].find(node=>node.dataset.connectionId===grant.id&&node.dataset.toolName===input.value);
    if(approval?.value==='auto')grant.autoApprovedTools.push(input.value);
  }
  for(const grant of connections) { const scope=[...form.querySelectorAll('[name="cardScope"]')].find(node=>node.dataset.connectionId===grant.id); if(scope) {grant.scope=scope.value==='library'?'library':'selected'; const save=[...form.querySelectorAll('[name="cardCollectionSave"]')].find(node=>node.dataset.connectionId===grant.id); grant.allowCollectionSave=!!save?.checked&&grant.tools.includes('tormie_collection_save');} }
  return {expectedRevision:Number(form.elements.expectedRevision.value),skills,connections};
}
function rememberAbilities() {
  const form=document.querySelector('#cap-abilities-form'); if(!form?.matches?.('form'))return;
  capabilityDrafts.set(form.elements.agentId.value,{...readAbilities(form),dirty:true});
}
function rememberCapabilityModal() {
  const form=document.querySelector('#overlay form'); if(!form?.matches?.('form')||!app.modal?.type.startsWith('cap-'))return;
  const values={}; for(const [name,value] of new FormData(form)) {if(name==='token'||name==='client_secret')continue;if(name==='requires'){values.requires||=[];values.requires.push(value);}else values[name]=value;}
  values.requires||=[]; app.modal.values=values;
}
function refreshCapabilityValidity() {
  const form=document.querySelector('#overlay form'); if(!form?.matches?.('form'))return;
  const valid=[...form.querySelectorAll('[required]')].every(input=>input.value.trim()&&input.validity.valid);
  const tokenOkay=form.getAttribute('id')!=='cap-connection-form'||new FormData(form).get('authType')!=='bearer'||Boolean(form.elements.token.value.trim());
  for(const button of document.querySelectorAll('[data-cap-submit]')) if(button.getAttribute('form')===form.getAttribute('id'))button.disabled=app.capabilityBusy||!valid||!tokenOkay;
}
function openCapabilityModal(value) {rememberAbilities();app.modal={...value,capKey:++capabilityModalKey};renderModal();}
async function capabilityMutation(operation,onSuccess) {
  if(app.capabilityBusy)return;
  const seq=++capabilitySequence,key=app.state.workspaceKey,generation=app.state.account.generation,modal=app.modal;
  const current=()=>seq===capabilitySequence&&key===app.state?.workspaceKey&&generation===app.state?.account?.generation;
  app.capabilityBusy=true;render();
  try {const next=await operation();if(!current())return;updateState(next);onSuccess?.(next);if(app.modal===modal)app.modal=null;}
  catch(error){if(!current())return;if(error.status===409){try{const latest=await api('state');if(current())updateState(latest);}catch{}}if(!current())return;if(modal&&app.modal===modal)modal.error=error.message;else toast(error.message);}
  finally {if(current()){app.capabilityBusy=false;render();}}
}
async function submitCapabilityForm(form) {
  if(form.getAttribute('id')==='cap-library-search'){app.libraryView.search=form.elements.search?.value||'';render();return;}
  if(app.capabilityBusy)return;
  if(form.getAttribute('id')==='cap-abilities-form') {
    const id=form.elements.agentId.value,input=readAbilities(form);
    await capabilityMutation(()=>api('agents/'+id+'/capabilities',input,'PATCH'),()=>{capabilityDrafts.delete(id);toast('Abilities saved for new conversations on this Mac.');});return;
  }
  rememberCapabilityModal();const values={...app.modal?.values};
  if(form.getAttribute('id')==='cap-skill-form') {
    const input={name:values.name,description:values.description||'',instructions:values.instructions,requires:values.requires||[]};
    if(values.id)input.expectedVersion=Number(values.expectedVersion);
    await capabilityMutation(()=>api('library/skills'+(values.id?'/'+values.id:''),input,values.id?'PATCH':'POST'),()=>toast(values.id?'New Skill version saved. Agent selections stay unchanged.':'Skill added to Library. Choose its Agents when ready.'));return;
  }
  if(form.getAttribute('id')==='cap-connection-form') {
    const input={name:values.name,url:values.url,location:values.location,authType:values.authType,token:form.elements.token.value,client_id:values.client_id,client_secret:form.elements.client_secret?.value,id:values.id,expectedGeneration:values.expectedGeneration?Number(values.expectedGeneration):undefined};form.elements.token.value='';if(form.elements.client_secret)form.elements.client_secret.value='';
    await capabilityMutation(()=>api('library/connections'+(input.id?'/'+input.id:''),input,input.id?'PATCH':'POST'),next=>{openConnectionAuthorization(next);toast(next.authorization_url?'Continue authorization in your browser, then refresh Connections.':'Connection checked. Select its tools for an Agent.');});return;
  }
  if(form.getAttribute('id')==='cap-import-form')await capabilityMutation(()=>api('library/skills/import',{path:values.path}),()=>toast('Skill instructions imported. Scripts were not installed.'));
}
function openConnectionAuthorization(result) {
  if(!result.authorization_url)return;
  const url=new URL(result.authorization_url),origin=new URL(app.state.account.origin).origin;
  if(url.origin!==origin||!url.pathname.startsWith('/api/v1/connections/')||url.username||url.password)throw new Error('The service authorization address could not be verified.');
  const key=app.state.workspaceKey,generation=app.state.account.generation;
  if(native)void nativeRequest('openExternal',{url:url.href}).then(response=>{if(key===app.state.workspaceKey&&generation===app.state.account.generation&&response?.error)toast(response.error);}).catch(error=>{if(key===app.state.workspaceKey&&generation===app.state.account.generation)toast(error.message);});
  else window.open(url.href,'_blank','noopener,noreferrer');
}
window.addEventListener('focus',()=>{
  if(app.state?.account?.status!=='signed_in'||app.page!=='library'||app.capabilityBusy)return;
  const key=app.state.workspaceKey,generation=app.state.account.generation;
  void api('library/refresh',{}).then(next=>{if(key===app.state?.workspaceKey&&generation===app.state?.account?.generation)updateState(next);}).catch(()=>{});
});
async function handleCapabilityAction(control) {
  if(app.capabilityBusy)return;
  const action=control.dataset.capAction;
  try {
    if(action==='reload-abilities'){capabilityDrafts.delete(control.dataset.agentId);render();}
    if(action==='reauthorize-connection')openCapabilityModal({type:'cap-connection',id:control.dataset.id});
    if(action==='library-tab'){app.libraryView.tab=control.dataset.tab;app.libraryView.search='';render();}
    if(action==='new-skill')openCapabilityModal({type:'cap-skill'});
    if(action==='edit-skill')openCapabilityModal({type:'cap-skill',id:control.dataset.id,expectedVersion:Number(control.dataset.version)});
    if(action==='new-connection')openCapabilityModal({type:'cap-connection'});
    if(action==='connect-gmail')await capabilityMutation(()=>api('library/connections',{preset_id:'gmail',name:'Gmail'}),next=>{openConnectionAuthorization(next);toast('Continue Gmail authorization in your browser, then refresh Connections.');});
    if(action==='refresh-connections')await capabilityMutation(()=>api('library/refresh',{}),()=>toast('Account connections refreshed.'));
    if(action==='import-skill') {
      if(native){const key=app.state.workspaceKey,generation=app.state.account.generation;const result=await nativeRequest('chooseSkill');if(key!==app.state.workspaceKey||generation!==app.state.account.generation||!result?.path)return;openCapabilityModal({type:'cap-import',path:result.path});}
      else openCapabilityModal({type:'cap-import'});
    }
    if(action==='check-connection')await capabilityMutation(()=>api('library/connections/'+control.dataset.id+'/check',{}),next=>{openConnectionAuthorization(next);toast(next.authorization_url?'Continue authorization in your browser, then refresh Connections.':'Connection check finished.');});
    if(action==='disconnect-connection')await capabilityMutation(()=>api('library/connections/'+control.dataset.id,undefined,'DELETE'),()=>{toast('Disconnected. Agents can no longer call this service.');});
    if(action==='update-skill-binding'){rememberAbilities();const draft=abilityDraft(control.dataset.agentId),binding=draft.skills.find(item=>item.id===control.dataset.id);if(binding){binding.version=Number(control.dataset.version);draft.dirty=true;}render();}
    if(action==='repair-dependency') {
      rememberAbilities();const section=document.getElementById('cap-connection-'+app.state.library.connections.findIndex(item=>item.id===control.dataset.id));
      if(section&&app.state.library.connections.find(item=>item.id===control.dataset.id)?.status==='connected'){section.scrollIntoView({block:'center',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});section.focus();}
      else {app.page='library';app.libraryView.tab='connections';app.libraryView.search='';render();}
    }
    if(action==='review-tool'){const run=app.state.runs.find(item=>item.id===control.dataset.runId),request=run?.toolRequests.find(item=>item.id===control.dataset.requestId);if(request)openCapabilityModal({type:'cap-approval',runId:run.id,request,returnFocus:control.id});}
    if(action==='send-email')await capabilityMutation(()=>api('runs/'+control.dataset.runId+'/tools/'+control.dataset.requestId+'/decision',{approved:true,confirmation:{type:'email_send',review_digest:control.dataset.reviewDigest}}),()=>toast('Email send confirmed.'));
    if(['allow-tool','allow-task','deny-tool'].includes(action)){
      const approved=action!=='deny-tool';
      await capabilityMutation(()=>api('runs/'+control.dataset.runId+'/tools/'+control.dataset.requestId+'/decision',
        {approved,...(action==='allow-task'?{permission:'task'}:{})}),()=>toast(!approved?'Tool call declined.':
          action==='allow-task'?'Identical calls allowed for this task.':'This exact tool call was approved.'));
    }
  } catch(error){toast(error.message);}
}

function startSetup(existing,kind='pi') {
  sidebarLayout.dismiss();
  app.setup = existing ? { kind:existing.kind,agentId: existing.id, name: existing.name, workspace: existing.workspace, workspaceLabel: existing.workspaceLabel, routing: existing.routing, tags: existing.tags.join(' '), instructions: existing.instructions, tools: existing.tools, modelKey: existing.provider + '/' + existing.model } : { name: 'Pi', workspace: '', workspaceLabel: '', routing: 'manual', tags: '', instructions: '', tools: [] };
  if(!existing){app.setup.kind=kind;if(kind!=='pi'){app.setup.name=kind==='codex'?'Codex':'Claude Code';}}
  app.page = 'setup'; app.modal = null; render();
}
async function inviteAgent(id, again = false, requestText = undefined) {
  if (app.viewRefreshing) throw new Error('The record is updating. Review it again in a moment.');
  if (app.busy) return; app.busy = true;
  const selected=app.modal?.source||record();
  try { const result = await api('records/' + selected.id + (again ? '/again' : '/invite'), { agentId: id, receipt: crypto.randomUUID(), expectedVersion: selected.version, ...(requestText ? {text:requestText} : {}) }); app.state = result.state; app.selectedThread = result.threadId; app.revealReply = result.runId; app.modal = null; app.hideInspector = false; app.page = 'records'; }
  finally { app.busy = false; render(); }
}
async function saveReplyLanguage(replyLanguage) {
  const modal=app.modal;if(modal?.type!=='account'||modal.preferenceSaving)return;
  const workspace=app.state.workspaceKey,generation=app.state.account.generation;
  modal.preferenceSaving=true;modal.preferenceDraft=replyLanguage;modal.preferenceSaved=false;modal.preferenceError=null;renderModal();
  try {
    const result=await api('preferences',{replyLanguage},'PATCH');
    if(app.state?.workspaceKey!==workspace||app.state?.account?.generation!==generation)return;
    app.state=result;modal.preferenceSaved=true;
  } catch(failure) {if(app.modal===modal)modal.preferenceError=failure.message;}
  finally {if(app.modal===modal){modal.preferenceSaving=false;renderModal();$('#reply-language')?.focus?.({preventScroll:true});}}
}
function openSettings() {if(app.state?.account?.status==='signed_in'){void openAccountWorkspace('settings',{section:'account'});return;}if(app.state?.account?.status==='local_archive'){app.modal={type:'account'};renderModal();}}
const nativeRequests = new Map();
const macKeyboard=native&&window.webkit?.messageHandlers?.tormie?mountMacKeyboard({
 request:nativeRequest,getDesktop:()=>commonDesktop,
 getHost:()=>localDesktopHost?.desktopHost()??(hasAccountDesktop()?accountWorkspace().desktopHost():null),
 flushCaptures:()=>localDesktopHost?Promise.resolve():accountWorkspace().flush(),
 onError:toast
}):null;
function nativeRequest(kind, extra = {}) {
  if (!window.webkit?.messageHandlers?.tormie) return Promise.resolve(null);
  const id = crypto.randomUUID(); return new Promise(resolve => { nativeRequests.set(id, { resolve, workspaceKey: app.state?.workspaceKey, generation: app.state?.account?.generation }); window.webkit.messageHandlers.tormie.postMessage({ id, kind, workspaceKey: app.state?.workspaceKey, generation: app.state?.account?.generation, ...extra }); });
}
window.addEventListener('tormie-native-result', event => { const pending = nativeRequests.get(event.detail.id); if (pending && pending.workspaceKey === app.state?.workspaceKey && pending.generation === app.state?.account?.generation) pending.resolve(event.detail); nativeRequests.delete(event.detail.id); });
async function choosePath(kind) {
  const draft = app.setup;
  const result = await nativeRequest(kind === 'folder' ? 'chooseFolder' : 'chooseSkill');
  if (!native) { app.modal = { type: 'path', kind }; renderModal(); return; }
  if (result?.path && app.setup === draft) setPath(kind, result.path);
}
function setPath(kind, path) {
  if (kind === 'folder') { app.setup.workspace = path; app.setup.workspaceLabel = path.split('/').filter(Boolean).at(-1); }
  else { app.setup.skillPath = path; app.setup.skillName = path.split('/').slice(-2, -1)[0] || 'Custom skill'; }
  app.modal = null; render();
}

function insertWriting(kind) {
  captureEditor.insert(kind); app.formatting=false; render();
}

async function changeWindow(action) {
  if(action==='quick'){rememberRecordScroll();app.quickReadPosition=app.recordReadPosition?{...app.recordReadPosition}:null;app.returningQuickRead=false;app.quickReturnReading=(recordViewport()?.scrollTop||0)>0;}
  if(action==='expand'&&app.quickReadPosition)app.returningQuickRead=true;
  if(action!=='pin')sidebarLayout.dismiss();
  if (native) { const result=await nativeRequest('window',{action}); if (!result?.ok) return; app.quickNote=!!result.compact; app.pinned=!!result.pinned; }
  else if (action==='pin') { toast('Keep on top is available in the Mac app.'); return; }
  else app.quickNote=action==='quick';
  if (action!=='pin') { app.page='records';  }
  render();
  if(action==='expand'&&app.quickReturnReading){window.getSelection()?.removeAllRanges();document.querySelector('#saved-notes')?.focus({preventScroll:true});app.quickReturnReading=false;}
  else if(commonDesktop&&action==='quick')await commonDesktop.focusCapture();
  else captureEditor.focus();
}
window.addEventListener('tormie-window-state',event=>{
  const value=event.detail;
  if(typeof value.quickNote==='boolean')accountQuickNote=value.quickNote;
  if(commonDesktop){
    app.quickNote=!!value.compact;app.pinned=!!value.pinned;
    if(typeof value.quickNote==='boolean')commonDesktop.setQuickNote(accountQuickNote,value.focusCapture);
    return;
  }
  if(value.compact&&!app.quickNote){rememberRecordScroll();app.quickReadPosition=app.recordReadPosition?{...app.recordReadPosition}:null;app.returningQuickRead=false;app.quickReturnReading=(recordViewport()?.scrollTop||0)>0;}
  if(!value.compact&&app.quickNote&&app.quickReadPosition)app.returningQuickRead=true;
  const changed=app.quickNote!==!!value.compact||app.pinned!==!!value.pinned;
  app.quickNote=!!value.compact;app.pinned=!!value.pinned;
  if(changed&&app.state)render();
  if(value.focusCapture){app.page='records';app.hideInspector=true;render();if(!value.compact&&app.quickReturnReading){window.getSelection()?.removeAllRanges();document.querySelector('#saved-notes')?.focus({preventScroll:true});}else if(commonDesktop&&value.compact)void commonDesktop.focusCapture().catch(error=>toast(error.message));else captureEditor.focus();}
});
window.addEventListener('tormie-open-settings',openSettings);
window.addEventListener('tormie-discussion-resize-end',()=>{if(deferredRender&&!composing){deferredRender=false;requestAnimationFrame(()=>render());}});
window.addEventListener('tormie-sidebar-resize-end',()=>{if(deferredRender&&!composing){deferredRender=false;requestAnimationFrame(()=>render());}});
document.addEventListener('focusin',event=>{const composer=event.target.id==='reply'?'reply':captureEditor.contains(event.target)?'capture':null;if(composer&&app.state){app.activeComposer=composer;refreshRouting();}});
document.addEventListener('compositionstart',event=>{
  if (!event.target.isConnected || !(event.target.matches('input,textarea') || captureEditor.contains(event.target))) return;
  app.mentionQuery=null; refreshMentionPicker();
  if(event.target.id==='reply')replyKeyboard.compositionStart();
  composing=true; compositionSession={element:event.target,key:app.state?.workspaceKey,generation:app.state?.account?.generation};
});
document.addEventListener('compositionend',event=>{
  const session=compositionSession;
  if (!session || session.element!==event.target || !event.target.isConnected || session.key!==app.state?.workspaceKey || session.generation!==app.state?.account?.generation) return;
  if(event.target.id==='reply')replyKeyboard.compositionEnd(event);
  composing=false; compositionSession=null;
  if(captureEditor.contains(event.target)) app.capture=captureEditor.read() ?? app.capture;
  else if(event.target.id==='capture') app.capture=event.target.value;
  if(event.target.id==='reply') updateComposerText('reply',event.target.value);
  app.mentionQuery=null; refreshMentionPicker();
  if(deferredRender) { deferredRender=false; requestAnimationFrame(()=>render()); }
});
document.addEventListener('input', event => {
  const input = event.target; if (!input.isConnected) return;
  if (input.closest?.('#cap-skill-form,#cap-connection-form,#cap-import-form')) { rememberCapabilityModal(); refreshCapabilityValidity(); return; }
  if (input.id === 'cap-library-query') { app.libraryView.search=input.value; render(); return; }
  if (input.id === 'auth-email') auth.email = input.value;
  if (input.id === 'topic-title'&&app.modal?.type==='research-topic') {app.modal.title=input.value;app.modal.receipt=crypto.randomUUID();}
  if (input.id === 'edit-record') app.modal.editText = input.value;
  if (input.id === 'local-path') app.modal.pathText = input.value;
  if (input.id === 'review-original-text') app.modal.draft = input.value;
  if (input.id === 'review-edit-text') app.modal.draft = input.value;
  if (input.id === 'capture') { updateComposerText('capture',input.value); refreshRouting(); }
  if (input.id === 'reply') { updateComposerText('reply',input.value); updateMentionQuery('reply',{text:input.value,caret:input.selectionStart,collapsed:input.selectionStart===input.selectionEnd,inputType:event.inputType,isComposing:event.isComposing}); refreshRouting(); }
  if(input.id==='directory-query'){directory.typedQuery=input.value;return;}
  if(input.id==='tag-query'){tagNavigation.setFilter(input.value);return;}
  if (input.id === 'search') {closeNoteFilter();app.noteFilterError=null;searchGeneration++;viewRequest++;app.viewRefreshing=false;app.searchNext=null;recordPageFailure=null;if(tagNavigation.state.scope)tagNavigation.queryChanged(); app.returningQuickRead=false;app.quickReadPosition=null; app.reviewMode = false; app.search = input.value; app.searchResult = null; clearTimeout(app.searchTimer); app.searchTimer = setTimeout(() => searchRecords(), 180); render(); }
  if (input.dataset.setup) {
    app.setup[input.dataset.setup] = input.value;
    if (input.dataset.setup === 'name') {
      const preview = $('#preview-name'), submit = $('#agent-form [type=submit]');
      if (preview) preview.textContent = input.value || 'Pi';
      if (submit) {
        submit.textContent = app.setup.agentId ? 'Save setup' : 'Create ' + (input.value || 'Agent');
        submit.disabled = !input.value.trim();
      }
    }
  }
});
document.addEventListener('change', event => {
  if(event.target.id==='directory-scope'){
    directory.scope=event.target.value;
    void loadDirectory().then(()=>{
      if(document.activeElement===document.body)$('#directory-scope')?.focus({preventScroll:true});
    });
    return;
  }
  if(event.target.id==='directory-filter'){directory.filter=event.target.value;void loadDirectory();return;}
  const input = event.target;
  if(input.id==='reply-language'){void saveReplyLanguage(input.value);return;}
  if(input.id==='local-chat-harness'){
    const contact=agent(input.value);
    if(contact && contact.id!==app.selectedAgent && canChatAgent(contact)){
      void openAgentChat(contact.id).catch(error=>toast(error.message));
    }
    return;
  }
  if (input.closest?.('#cap-abilities-form')) { rememberAbilities(); render(); return; }
  if (input.closest?.('#cap-skill-form,#cap-connection-form,#cap-import-form')) { rememberCapabilityModal(); refreshCapabilityValidity(); return; }
  if (input.id === 'capture-recipient') { app.recipient=input.value; app.captureEnvelope={recipient_agent_ids:['none','rules','mentions'].includes(input.value)?[]:[input.value],mentions:[],dispatch_mode:['none','rules','mentions'].includes(input.value)?'none':'single'}; app.mentionQuery=null; refreshRouting(); refreshMentionPicker(); }
  if (input.id === 'routing-scope') { app.setup.routing = input.value; render(); }
  if (input.id === 'model-select') app.setup.modelKey = input.value;
  if (input.name === 'tool') app.setup.tools = [...document.querySelectorAll('input[name=tool]:checked')].map(el => el.value);
  if (input.id === 'thread-select') { app.selectedThread = input.value; render(); }
});

document.addEventListener('submit', async event => {
  const formName = event.target.getAttribute?.('id') || '';
  if (formName.startsWith('cap-')) { event.preventDefault(); if (event.target.isConnected) await submitCapabilityForm(event.target); return; }
  if (!event.target.isConnected) return;
  if (event.target.id === 'sign-in-form') {
    event.preventDefault(); if (auth.busy) return;
    const email = $('#auth-email').value; const password = $('#auth-password').value; const attempt = ++authGeneration; auth.email = email; auth.busy = true; auth.error = null; $('#auth-password').value = '';
    try { const result = await api('account/login', { email, password, register: auth.register }); if (attempt === authGeneration) await adoptWorkspace(result.account); }
    catch (failure) { if (attempt === authGeneration) auth.error = failure.message; }
    finally { if (attempt === authGeneration) { auth.busy = false; render(); } } return;
  }
  if (event.target.id !== 'agent-form') return; event.preventDefault(); if (app.busy) return; app.busy = true; render();
  try {
    const draft = app.setup;
    if (draft.agentId) { app.state = await api('agents/' + draft.agentId, { name: draft.name, instructions: draft.instructions, routing: draft.routing, tags: draft.tags, modelKey: draft.modelKey }, 'PATCH'); app.selectedAgent = draft.agentId; }
    else { const result = await api('agents', draft); app.state = result.state; app.selectedAgent = result.agentId; }
    app.page = 'profile'; app.profileTab = 'overview'; toast(draft.agentId ? 'Setup saved for new conversations.' : draft.name+' is ready. Open a conversation when you want to chat.');
  } catch (failure) { toast(failure.message); }
  finally { app.busy = false; render(); }
});

document.addEventListener('click', async event => {
  if (!event.target.isConnected||event.target.closest?.('[data-inline-editor]')?.dataset?.inlineEditor) return;
  const summary = event.target.closest('.journal-login summary');
  if (summary) {
    // Follow the native disclosure as the centered column changes height.
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const column = summary.closest('.sign-in-content');
    const start = summary.getBoundingClientRect().top;
    requestAnimationFrame(() => {
      if (!column.isConnected || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      for (const animation of column.getAnimations()) animation.cancel();
      const distance = start - summary.getBoundingClientRect().top;
      if (distance) column.animate(
        [{ transform: `translateY(${distance}px)` }, { transform: 'none' }],
        { duration: 280, easing: 'cubic-bezier(.2,.78,.24,1)' }
      );
    });
    return;
  }
  const capControl = event.target.closest('[data-cap-action]');
  if (capControl?.dataset.capAction) { await handleCapabilityAction(capControl); return; }
  if (usesHeaderSearch() && event.target.closest('.mac-notes-heading [data-mac-note-search]')) { openLocalSearch(true); return; }
  const control = event.target.closest('[data-action]');
  if (!control) {
    if(event.target.closest('.work-facets,.activity-disclosure,.cap-receipts'))return;
    const card = event.target.closest('[data-record]'); const row = event.target.closest('[data-run]');
    if (card && !event.target.closest('.record-body,.voice-player,audio,video,a') && !window.getSelection()?.toString()) { app.selectedRecord = card.dataset.record; app.selectedThread = null; render(); }
    if (row) { const run = app.state.runs.find(item => item.id === row.dataset.run);if(run.direct){await openAgentChat(run.agentId,run.threadId);return;} app.selectedRecord = run.recordId; app.selectedThread = run.threadId; app.page = 'records'; app.hideInspector = false; render(); }
    return;
  }
  const action = control.dataset.action,actionOwner=cardOwner();
  if(['nav','open-tormie-conversation','open-directory-row','add-agent'].includes(action))chatNavigation++;
  if(control.closest?.('#sidebar-more-menu'))closeSidebarMore();
  if(action==='resume-inline'){inlineEditor.resume(control.dataset.id);return;}
  if(['nav','profile','account'].includes(action)&&!(action==='nav'&&control.dataset.page==='tags'))sidebarLayout.dismiss();
  try {
    if(action==='record-menu'){await openCardMenu(control,control.dataset.id);return;}
    if(action==='card-original-copy'){const modal=app.modal;if(modal?.owner===cardOwner())await performCardAction('copy-text',modal.source,{isCurrent:()=>modal.owner===cardOwner()});return;}
    if(action==='card-original-version'){const modal=app.modal,version=Number(control.dataset.version);if(modal?.owner!==cardOwner()||!modal.versions.includes(version))return;const result=await api('records/'+modal.source.id+'/card?version='+version);if(app.modal===modal&&modal.owner===cardOwner()){modal.source=result.record;renderModal();}return;}
    if(action==='card-related-open'){const modal=app.modal;if(modal?.owner!==cardOwner())return;const item=modal.records.find(item=>item.id===control.dataset.id&&item.version===Number(control.dataset.version));if(item){closeModal();await performCardAction('original',item,{isCurrent:()=>modal.owner===cardOwner()});}return;}
    if(action==='review-topic') {const receipt=app.state.runs.find(item=>item.id===control.dataset.runId)?.toolRequests?.find(item=>item.id===control.dataset.receiptId),result=cardResultData(receipt);if(!result)return;const candidates=[...(result.evidence||[]).map(item=>item.ref),...(result.groups||[]).flatMap(group=>group.members||[])],seen=new Set(),refs=candidates.filter(ref=>{const key=ref.record_id+':'+ref.version+':'+(ref.coordinate||'original_text');if(seen.has(key))return false;seen.add(key);return true;});app.modal={type:'research-topic',title:result.groups?.[0]?.title||'Related notes',draft:{refs,evidence:result.evidence||[],groups:result.groups||[],task:result.task||''},receipt:crypto.randomUUID()};renderModal();return;}
    if(action==='research-back-topic'){app.modal=app.modal.returnTo;renderModal();return;}
    if(action==='confirm-topic'){const modal=app.modal;if(modal?.type!=='research-topic'||modal.saving)return;if(!modal.title.trim())throw new Error('Give this topic a title.');modal.saving=true;modal.error=null;renderModal();try{const result=await api('research/save',{title:modal.title.trim(),draft:modal.draft,expected_revision:0,receipt:modal.receipt});if(app.modal===modal){app.modal=null;toast('Topic saved · '+result.result.collection.source_count+' exact sources.');}}catch(error){if(app.modal===modal)modal.error=error.message;}finally{modal.saving=false;renderModal();}return;}
    if(action==='research-source'){await openResearchSource({record_id:control.dataset.id,version:Number(control.dataset.version),coordinate:control.dataset.coordinate||'original_text',...(control.dataset.sourceHash?{source_hash:control.dataset.sourceHash}:{})});return;}
    if(action==='research-source-next'){await openResearchSource(app.modal.ref,app.modal.result.next_offset);return;}
    if(action==='choose-recipient'){openRecipientChoices(control.dataset.id,control.dataset.composer);return;}
    if(action==='select-mention'){chooseMention(control.dataset.id,control.dataset.composer);return;}
    if(action==='ask-separately'){app[control.dataset.composer+'Envelope'].dispatch_mode='separate';if(control.dataset.composer==='reply')retainReply(currentThread(),app.reply,app.replyEnvelope);refreshRouting();return;}
    if(action==='remove-mention'){const composer=control.dataset.composer;app[composer+'Envelope']=removeMentionRecipient(app[composer+'Envelope'],control.dataset.id);if(composer==='capture'&&!app.captureEnvelope.recipient_agent_ids.length)app.recipient='none';if(composer==='reply')retainReply(currentThread(),app.reply,app.replyEnvelope);refreshRouting();return;}
    if(action==='save-only'){app.captureEnvelope={recipient_agent_ids:[],mentions:[],dispatch_mode:'none'};app.recipient='none';app.mentionQuery=null;refreshRouting();refreshMentionPicker();return;}
    if(action==='prepare-reinstall'){app.sidebarMoreOpen=false;render();void reinstallPanel.open();return;}
    if(action==='assistant-settings'){app.modal={type:'assistant-settings',returnFocus:control.id};renderModal();document.querySelector('#overlay [data-action=close-modal]')?.focus({preventScroll:true});return;}
    if(action==='nav'&&localDesktopHost&&['records','tags','trash','conversations','library','agents'].includes(control.dataset.page)){
      const page=control.dataset.page;
      await commonDesktop.navigate(({records:'notes',conversations:'conversation',library:'plugins',agents:'agent'})[page]||page);
      return;
    }
    if(action==='nav'&&control.dataset.page==='conversations'){
      const owner=cardOwner(),choice=++directoryChoice;app.page='conversations';app.hideInspector=true;await loadDirectory();
      if(app.state.account.capabilities?.conversation_context_management&&owner===cardOwner()&&app.page==='conversations'){
       const saved=await accountWorkspace().readSelection();
       if(choice!==directoryChoice||owner!==cardOwner()||app.page!=='conversations')return;
       directory.selection=saved||{location:'account',id:null};
       if(innerWidth>=1000)await selectDirectoryRow(directory.selection.location,directory.selection.id,false);else render();
      }return;
    }
    if(action==='directory-search'){directory.query=$('#directory-query').value;await loadDirectory();return;}
    if(action==='directory-more'){await loadDirectory(true);return;}
    if(action==='new-topic'){const workspace=await openAccountWorkspace('conversation',{daily:true});await workspace?.newTopic();return;}
    if(action==='continue-shared'){const t=currentThread();if(t.remoteConversationId)await openAccountWorkspace('conversation',{conversationID:t.remoteConversationId});else await openAccountWorkspace('conversation',{card:{record_id:t.recordId,version:t.recordVersion,...(t.sourceLayer?{coordinate:t.sourceLayer}:{})}});return;}
    if(action==='daily-discussion'){await selectDirectoryRow('account',null);return;}
    if(action==='read-account-work'){
      const row=accountWork.owner===cardOwner()&&accountWork.rows.get(control.dataset.id)?.find(w=>w.run_id===control.dataset.run);
      if(row)await openAccountWorkspace('conversation',workTarget(row));return;
    }
    if(action==='discuss-card'||action==='card-insight'){const item=findRecord(control.dataset.id);if(item){app.discussionOpener=control.id;await openCardInsight(item);}return;}
    if(action==='open-directory-row'){
     const {id,location,key}=control.dataset;if(key!==rowKey(app.state,location,id))return;
     if(location==='account'||location==='local'){await selectDirectoryRow(location,id);return;}
     if(location==='work'){const work=directory.work.find(w=>w.run_id===id);if(work)await openAccountWorkspace('conversation',workTarget(work));return;}
     const threadID=location==='receipt'?app.state.runs.find(r=>r.id===id)?.threadId:id;
     const thread=app.state.threads.find(t=>t.id===threadID);if(!thread)return;
     app.selectedRecord=thread.recordId;app.selectedThread=thread.id;app.selectedItem=findRecord(thread.recordId)||null;
     if(!app.selectedItem){try{app.selectedItem=(await api('records/'+thread.recordId+'/card?version='+thread.recordVersion)).record;}catch{if(key!==rowKey(app.state,location,id))return;}}
     app.page='records';app.hideInspector=false;render();return;
    }
    if (action === 'toggle-sidebar') { sidebarLayout.toggle();return; }
    if (action === 'toggle-quick') await changeWindow(app.quickNote ? 'expand' : 'quick');
    if (action === 'expand-workspace') { app.page = 'records'; app.hideInspector = true; await changeWindow('expand'); }
    if (action === 'toggle-pin') await changeWindow('pin');
    if (action === 'insert-tag') insertWriting('tag');
    if (action === 'insert-mention') {captureEditor.insertText('@');return;}
    if (action === 'toggle-format') { app.formatting = !app.formatting; render(); }
    if (action === 'format-note') insertWriting(control.dataset.format);
    if(action==='work-source'){app.modal={type:'record-result-source',runId:control.dataset.runId,fromWork:true,sourceIndex:Number(control.dataset.sourceIndex||0),returnFocus:control.id};renderModal();return;}
    if (['read-record-result','record-result-source','back-record-result'].includes(action)) { app.modal={type:action==='record-result-source'?'record-result-source':'record-result',runId:control.dataset.runId,returnFocus:app.modal?.returnFocus||control.id};renderModal();return; }
    if (action === 'result-discussion') { const run=app.state.runs.find(item=>item.id===control.dataset.runId);if(!run)return;app.modal=null;app.selectedRecord=run.recordId;app.selectedThread=run.threadId;app.hideInspector=false;app.page='records';render();return; }
    if (action === 'show-discussion') { app.discussionOpener=control.id; app.selectedRecord = control.dataset.id; app.selectedThread = control.dataset.thread; app.hideInspector = false; render(); }
    if (action === 'invite-from-card') { app.selectedRecord = control.dataset.id; app.selectedThread = null; app.hideInspector = false; app.modal = {type:app.state.agents.some(item=>item.enabled)?'invite':'discover'}; render(); }
    if (action === 'toggle-register') { auth.register = !auth.register; auth.showEmail = true; auth.error = null; render(); }
    if(action==='retry-restore'){const result=await api('account/restore',{});await adoptWorkspace(result.account);return;}
    if (action === 'retry-account') { const result = await api('account/discover', {}); app.state.account = result.account; render(); }
    if (action === 'account') {control.focus({preventScroll:true});if(app.state.account.status==='signed_in')await openAccountWorkspace('settings',{section:'account'});else openSettings();}
    if (action === 'review-sync') { const result = await api('records/review'); app.reviewMode = true; app.search = ''; app.searchResult = result.records; app.searchNext = null; app.modal = null; app.page = 'records'; render(); }
    if (action === 'sync-now') { const result = await api('account/sync', {}); updateState(result); }
    if(action==='show-sign-in'&&localDesktopHost){
      const owner=cardOwner();
      await commonDesktop.prepareClose();
      if(owner!==cardOwner())return;
      auth.localLanguage=app.state.localLanguage;
      await inlineEditor.prepareClose();
      if(owner!==cardOwner())return;
      authGeneration++;
      const result=await api('account/sign-in',{});
      app.modal=null;await adoptWorkspace(result.account);return;
    }
    if(action==='show-sign-in'&&isLocal()&&!localDesktopHost&&(attachments.length||app.captureSaving||(captureEditor.read()??app.capture).trim())){
      toast('Save or clear your draft before signing in.');return;
    }
    if (action === 'sign-out' || action === 'show-sign-in') { await sharedWorkspaceHost?.prepareBoundary();await inlineEditor.prepareClose();authGeneration++; const result = await api('account/logout', {}); app.modal = null; await adoptWorkspace(result.account); }
    if (action === 'open-local-archive') { authGeneration++; const result = await api('account/local-archive', {create:true}); await adoptWorkspace(result.account); }
    if (action === 'adopt-workspace') { const result = await api('account/status'); await adoptWorkspace(result.account); }
    if (action === 'oauth') await signInProvider(control.dataset.provider);
    if(action==='toggle-sidebar-more'){if(app.sidebarMoreOpen)closeSidebarMore(true);else{app.sidebarMoreOpen=true;app.sidebarMoreOwner=cardOwner();render();$('#sidebar-more-menu [role="menuitem"]')?.focus({preventScroll:true});}return;}
    if(action==='toggle-note-filter'){if(app.noteFilterOpen)closeNoteFilter(true);else{app.noteFilterOpen=true;render();$('#note-filter-menu [aria-checked="true"]')?.focus({preventScroll:true});}return;}
    if(action==='filter-notes'){const review=control.dataset.filter==='review';clearRecordFilter();if(review){app.reviewMode=true;app.searchResult=[];app.viewRefreshing=true;}render();$('#note-filter-toggle')?.focus({preventScroll:true});if(review)await refreshView({forFilter:true});return;}
    if(action==='record-tag'){selectTag(control.dataset.recordTag);return;}
    if(action==='select-tag'){selectTag(control.dataset.tag);return;}
    if(action==='tag-branch'){tagNavigation.branch(control.dataset.tag);return;}
    if(action==='retry-tags'){void tagNavigation.catalog();return;}
    if(action==='retry-tagged'){void tagNavigation.retry();return;}
    if(action==='clear-tag-filter'){clearTag();return;}
    if (action === 'load-records') {if(app.reviewMode)await refreshView({forFilter:true,moreReview:true});else await loadEarlierRecords();}
    if (action === 'clear-note-filter') {if(tagNavigation.state.scope){app.search='';clearTimeout(app.searchTimer);void tagNavigation.load();return;} clearRecordFilter(); render(); $('#search')?.focus(); }
    if (action === 'shared-capture') { await openAccountWorkspace('capture',{text:captureEditor.read()??app.capture});return; }
    if (action === 'share-note') {const value=findRecord(control.dataset.id);if(value)accountWorkspace().shareNote(value);return;}
    if(action==='nav'&&control.dataset.page==='tags'){
      app.page='records';
      const collapsed=control.closest('.shell')?.dataset.sidebarState==='rail';
      if(collapsed&&tagNavigation.state.open)render();
      else tagNavigation.toggle();
      sidebarLayout.revealRail();
      return;
    }
    if (action === 'nav' && ['conversation','account-agent'].includes(control.dataset.page)) {await openAccountWorkspace(control.dataset.page==='conversation'?'conversation':control.dataset.page==='account-agent'?'agent':'records');return;}
    if(action==='nav'&&control.dataset.page==='library'&&!isLocal()&&app.state.account?.capabilities?.unified_capabilities){await openUnifiedSettings();return;}
    if (action === 'nav') { await sharedWorkspaceHost?.close(); if (control.dataset.page === 'records') { tagNavigation.state.open=false; clearRecordFilter(); app.hideInspector = true; } app.page = control.dataset.page; app.modal = null; render(); }
    if(action==='open-tormie-conversation')await openAccountWorkspace('conversation',{shortcutAgent:{id:'tormie',name:'Tormie',location:'cloud'}});
    if(action==='agent-chat')await openAgentChat(control.dataset.id||app.selectedAgent);
    if(action==='connect-harness')startSetup(null,control.dataset.kind);
    if(action==='profile')inspectLocalAgent(control.dataset.id||app.selectedAgent);
    if (action === 'profile-tab') {if(control.dataset.tab==='abilities'&&app.state.account?.capabilities?.unified_capabilities){await openUnifiedSettings(app.selectedAgent);return;}app.profileTab = control.dataset.tab; render(); }
    if (action === 'add-agent') { app.modal = { type: 'discover' }; renderModal(); }
    if (action === 'close-modal') closeModal();
    if (action === 'continue-pi') startSetup();
    if (action === 'cancel-setup') { app.page = app.setup?.agentId ? 'profile' : 'agents'; render(); }
    if (action === 'routing') { app.setup.routing = control.dataset.value; render(); }
    if (action === 'pick-folder') await choosePath('folder');
    if (action === 'pick-skill') await choosePath('skill');
    if (action === 'use-path') { const path = $('#local-path').value; if (!path.startsWith('/')) throw new Error('Enter an absolute path on this Mac.'); setPath(app.modal.kind, path); }
    if (action === 'host') { app.modal = { type: 'host' }; renderModal(); }
    if (action === 'discover-again') { await api('discover', {}); }
    if (action === 'edit-agent') startSetup(agent(app.selectedAgent));
    if (action === 'pause-agent') { const item = agent(app.selectedAgent); app.state = await api('agents/' + item.id, { enabled: !item.enabled }, 'PATCH'); render(); }
    if (action === 'invite') { if (!app.state.agents.filter(item => item.enabled).length) { app.modal = { type: 'discover' }; } else app.modal = { type: 'invite' }; renderModal(); }
    if (action === 'invite-agent') await inviteAgent(control.dataset.id);
    if (action === 'account-memory-sources') { app.modal={type:'account-memory-sources',runId:control.dataset.runId}; renderModal(); }
    if (action === 'refresh-tormie') { app.state=await api('agents/tormie/refresh',{}); render(); }
    if (action === 'ask-again') await inviteAgent(currentThread().agentId, true);
    if (action === 'stop') { app.state = await api('runs/' + control.dataset.id + '/cancel', {}); render(); }
    if(action==='reconcile-account'){app.state=await api('runs/'+control.dataset.id+'/reconcile',{});render();return;}
    if(action==='review-request-privacy'){await openAccountWorkspace('settings',{section:'privacy'});return;}
    if(action==='archive-local'){const t=currentThread();app.state=await api('threads/'+t.id+'/archive',{archived:!t.archived});render();return;}
    if(action==='review-draft-conflict'||action==='review-earlier-draft'){await reviewReplyDraft(action==='review-earlier-draft');return;}
    if(action==='use-saved-draft'||action==='keep-reply-draft'){resolveReplyDraft(action==='keep-reply-draft');return;}
    if(action==='fresh-context'){
      const t=currentThread(),a=agent(t.agentId);
      app.modal={type:'fresh-context',id:t.id,generation:t.runtimeGeneration||0,revision:a.revision,version:t.recordVersion,name:a.name,source:t.originalText};renderModal();return;
    }
    if(action==='confirm-fresh-context'&&app.modal?.type==='fresh-context'){
      const m=app.modal;app.state=await api('threads/'+m.id+'/fresh-context',{expectedGeneration:m.generation,expectedRevision:m.revision});app.modal=null;render();return;
    }
    if (action === 'close-inspector') closeDiscussion();
    if (action === 'toggle-source') { captureEditor.toggleSource(); return; }
    if(isLocal()){
      const owner=cardOwner(),current=()=>isLocal()&&owner===cardOwner();
      if(action==='add-local-file'){chooseFiles(files=>{if(current())selectAttachments(files);});return;}
      if(action==='remove-local-file'){if(!app.captureSaving){attachments.splice(Number(control.dataset.index),1);render();refreshRouting();}return;}
      if(action==='local-export'){
        const data=await api('local-notes/export');
        const volumes=noteVolumes(data);
        for(const [index,volume] of volumes.entries()){
          const suffix=volumes.length>1?'-'+(index+1)+'-of-'+volumes.length:'';
          if(!current()||!await saveFile(new Blob([JSON.stringify(volume)],{type:'application/json'}),'Tormie-notes'+suffix+'.json',nativeRequest,current))break;
        }
        return;
      }
      if(action==='local-backup'){
        if(!native)throw Error('Open the Mac app to back up this workspace.');
        const draft=await prepareReinstallDraft();
        if(!current())return;
        const result=await nativeRequest('reinstallExport',draft?{draft}:{});
        if(result?.error)throw Error(result.error);
        if(current()&&result?.verified)toast('Workspace backup verified.');
        return;
      }
      if(action==='local-import'){
        chooseFiles(async ([file])=>{
          try{
            if(file.size>18*1024*1024)throw Error('Choose a Notes export up to 18 MB.');
            const input=JSON.parse(await file.text());if(!current())return;
            const result=await api('local-notes/import',input);
            toast(localText().label('import')+' · '+result.added+'   '+localText().label('skipped')+' · '+result.skipped);
          }catch(error){if(current())toast(error.message);}
        },true);return;
      }
      if(action==='local-download'){
        const response=await fetch(control.dataset.url,{cache:'no-store'});
        if(!response.ok)throw Error('The original is unavailable.');
        const blob=await response.blob();
        if(current())await saveFile(blob,control.dataset.name,nativeRequest,current);return;
      }
    }
    if (action === 'add-note-media') { inlineMedia()?.chooseFiles(); return; }
    if (action === 'save-record') {
      if(app.busy||app.captureSaving||app.mediaSaving)return;
      const draft=captureEditor.read()??app.capture;
      if(draft!==app.capture)updateComposerText('capture',draft);
      if(inlineMedia()?.hasMedia()){await inlineMedia().save(app.capture);return;}
      if ((!app.capture.trim()&&!attachments.length) || app.busy||app.captureSaving) return;
      const envelope=composerEnvelope('capture'),submitted=app.capture,signature=JSON.stringify(app.captureEnvelope),reception=app.recipient==='rules'?'rules':envelope.recipient_agent_ids.length?'manual':'none';
      const intent=agent(app.recipient)?'feedback':undefined;
      const key=JSON.stringify([app.state.workspaceKey,submitted,envelope,reception,intent,attachments.map(file=>[file.name,file.size,file.lastModified])]);
      if(app.captureSend?.key!==key)app.captureSend={key,receipt:crypto.randomUUID()};
      const owner=cardOwner();app.captureSaving=true;refreshRouting();
      try {
        const files=attachments.length?await Promise.all(attachments.map(encodeFile)):[];
        if(owner!==cardOwner())return;
        await saveLocalCapture({...(files.length?{localFiles:files}:{}),text:submitted,receipt:app.captureSend.receipt,reception,capture_intent:intent,
          agentIds:envelope.recipient_agent_ids,...(reception==='rules'?{}:envelope)});
        if(owner!==cardOwner())return;
        if(files.length){attachments=[];render();}
        const latestDraft=captureEditor.read()??app.capture;
        if(latestDraft===submitted&&JSON.stringify(app.captureEnvelope)===signature){
          captureEditor.clear();app.captureEnvelope={...envelope,mentions:[]};app.captureSend=null;
          updateComposerText('capture','');app.mentionQuery=null;refreshMentionPicker();
        }else updateComposerText('capture',latestDraft);
      } finally {if(owner===cardOwner()){app.captureSaving=false;refreshRouting();}}
    }
    if(action==='search-local-chat-notes'){await commonDesktop?.focusSearch();return;}
    if(action==='review-local-chat-duplicates'){await commonDesktop?.reviewDuplicates();return;}
    if(action==='clear-local-chat-notes'){delete app.replyEnvelope.researchRefs;retainReply(currentThread(),app.reply,app.replyEnvelope);render();return;}
    if (action === 'send-reply') {
      const thread=currentThread();if(!thread||thread.requiresNewConversation||!app.reply.trim()||app.busy||active(runForThread(thread.id))&&!canQueueReply(thread)&&!localStopTarget(thread))return;if(thread.provisional){await sendInsightDraft(thread);return;}
      const stop=localStopTarget(thread);
      const envelope=thread.direct?{recipient_agent_ids:[thread.agentId],mentions:[],dispatch_mode:'single'}:composerEnvelope('reply');if(!envelope.recipient_agent_ids.length)throw new Error('Choose an Agent with @ before sending.');
      const generation=app.renderedGeneration||0,scope=draftKey(thread.id,generation),owner=cardOwner();
      if(thread.id!==app.renderedThread||replyDraftWrites.get(writerKey(thread.id,generation))?.conflict)throw new Error('Review this draft before sending.');
      const submitted=app.reply,signature=JSON.stringify(app.replyEnvelope),researchRefs=thread.direct?app.replyEnvelope.researchRefs:undefined,key=JSON.stringify([app.state.workspaceKey,scope,submitted,envelope,researchRefs]);
      if(app.replySend?.key!==key)app.replySend={key,receipt:crypto.randomUUID()};app.replySending=thread.id;app.busy=true;refreshRouting();
      try {
        const result=stop ? {state:await api('runs/'+stop.id+'/cancel',{})}
          : await api('threads/'+thread.id+'/messages',{text:submitted,receipt:app.replySend.receipt,idempotency_key:app.replySend.receipt,record_version:followupRecordVersion(thread),runtime_generation:generation,...envelope,...(researchRefs?{research_refs:researchRefs}:{})});
        if(owner!==cardOwner())return;
        const ownsVisibleDraft=app.renderedThread===thread.id&&app.renderedGeneration===generation;
        const submittedDraft=ownsVisibleDraft?{text:app.reply,envelope:app.replyEnvelope}:replyDrafts.get(scope);
        if(submittedDraft?.text===submitted&&JSON.stringify(submittedDraft.envelope)===signature){
          replyDrafts.set(scope,{text:'',envelope});retainReply(thread,'',envelope,generation);
          if(ownsVisibleDraft){app.reply='';app.replyEnvelope={...envelope,mentions:[]};}
          if(app.replySend?.key===key)app.replySend=null;
        }
        const stillViewing=(app.page==='chat'&&thread.direct||app.page==='records'&&app.selectedRecord===thread.recordId)&&ownsVisibleDraft;
        app.state=result.state;
        if(stillViewing){if(result.threadId)app.selectedThread=result.threadId;app.revealReply=result.runId;app.mentionQuery=null;}
      }catch(error){
        if(error.code==='runtime_generation_conflict')updateState(await api('state'));
        throw error;
      }finally{if(owner===cardOwner()){app.replySending=null;app.busy=false;render();}}
    }
    if (action === 'source') { if (control.dataset.id) { app.selectedRecord = control.dataset.id; app.selectedThread = null; } app.modal = { type: 'source',returnFocus:control.id||app.discussionOpener }; render(); }
    if (action === 'edit-record') { const selected=record();app.modal=null;renderModal();void inlineEditor.start(selected); }
    if (action === 'review-original') { app.selectedRecord = control.dataset.id; const value = record(); app.modal = {type:'review-original',recordId:value.id,draft:value.pendingOriginal ?? value.pendingEdit?.text ?? value.text}; renderModal(); }
    if (action === 'recover-original') { const result = await api('records/' + app.modal.recordId + '/recover', {text:app.modal.draft}); app.state = result.state; app.selectedRecord = result.recordId; app.modal = null; void refreshView(); render(); }
    if (action === 'review-edit') { app.selectedRecord = control.dataset.id; const value = record(); if (value.pendingEdit?.status === 'conflict') app.modal = {type:'review-edit',recordId:value.id,version:value.version,currentText:value.text,draft:value.pendingEdit.text}; else app.modal = {type:'source'}; renderModal(); }
    if (action === 'resolve-edit') { const value = app.modal; app.state = await api('records/' + value.recordId + '/resolve-edit', {text:value.draft,expectedVersion:value.version}); app.modal = null; render(); }
    if (action === 'save-edit') { app.state = await api('records/' + record().id, { text: $('#edit-record').value, expectedVersion: app.modal.expectedVersion }, 'PATCH'); app.modal = null; toast('New version saved. Earlier replies retain their source.'); render(); }
    if (action === 'copy-source') { const source=discussionSource();if(source.text===undefined)throw new Error('This source version is unavailable in this view.');await navigator.clipboard.writeText(source.text);toast(source.name+' copied.'); }
    if (action === 'artifact') { app.modal = { type: 'artifact', loading: true }; renderModal(); const result = await api('artifacts/' + control.dataset.id); app.modal = { type: 'artifact', ...result }; renderModal(); }
    if (action === 'copy-artifact') { await navigator.clipboard.writeText(app.modal.text); toast('File text copied.'); }
    if (action === 'reveal-artifact') { if (native) await nativeRequest('reveal', { artifactId: app.modal.id }); else toast('Local file: ' + app.modal.localPath); }
  } catch (failure) { if(actionOwner!==cardOwner())return;toast(failure.message);render(); }
});

document.addEventListener('dblclick',event=>{
  const body=event.target.closest?.('.record-body');if(!body||event.target.closest('a,button,input,textarea,[contenteditable],audio,video,.record-work,.voice-player'))return;
  const card=body.closest('[data-record]'),item=card&&findRecord(card.dataset.record);if(item){event.preventDefault();void inlineEditor.start(item,body.getBoundingClientRect().height);}
});

document.addEventListener('contextmenu',event=>{
 const card=event.target.closest?.('[data-record]');if(!card||event.target.closest('a,input,textarea,audio,video,.voice-player')||window.getSelection()?.toString())return;
 const anchor=card.querySelector('[data-action="record-menu"]');if(anchor){event.preventDefault();void openCardMenu(anchor,card.dataset.record);}
});

document.addEventListener('wheel',event=>{if(event.target.closest?.('.record-scroll'))app.returningQuickRead=false;},{passive:true});
document.addEventListener('scroll',event=>{if(!event.target.closest?.('.card-menu'))cardMenuRequest++;if(event.target?.classList?.contains('record-scroll')){rememberRecordScroll(event.target);scheduleRecordContinuation();scheduleAccountWork();}},true);

document.addEventListener('pointerdown',event=>{
  if(!event.target.closest?.('.discussion-actions'))for(const menu of document.querySelectorAll('.discussion-actions[open]'))menu.open=false;
  if(event.target.closest?.('.record-scroll')){app.returningQuickRead=false;rememberRecordScroll();}
  if(!event.target.closest?.('[data-action="record-menu"],.card-menu'))cardMenuRequest++;
  if(app.noteFilterOpen&&!event.target.closest?.('.note-filter'))closeNoteFilter();
  if(app.sidebarMoreOpen&&!event.target.closest?.('.sidebar-more'))closeSidebarMore();
  if(event.target.closest?.('[data-action="select-mention"]')){event.preventDefault();return;}
  if(app.mentionQuery&&!event.target.closest?.('.mention-picker,[data-action="choose-recipient"]')){app.mentionQuery=null;refreshMentionPicker();}
});
window.addEventListener('resize',()=>{cardMenuRequest++;closeSidebarMore();if(app.mentionQuery)refreshMentionPicker();requestAnimationFrame(()=>{restoreRecordScroll();scheduleRecordContinuation();});});
document.addEventListener('mousedown',event=>{if(event.button===0&&event.target.closest('[data-mac-note-search]'))event.preventDefault();});
document.addEventListener('paste',event=>{if(event.target.id==='reply'){app.mentionQuery=null;refreshMentionPicker();}});
function openLocalNotesSearch(target){
  if(!['local_archive','signed_in'].includes(app.state?.account?.status)||app.modal||target.closest('dialog,[role=dialog],[role=menu]'))return false;
  if(app.page!=='records'||target.closest('#reply,.discussion-pane'))return false;
  const focusSearch=()=>{if(usesHeaderSearch())openLocalSearch();else $('#search')?.focus();};
  if(app.quickNote)void changeWindow('expand').then(focusSearch).catch(error=>toast(error.message));else focusSearch();
  return true;
}
window.addEventListener('tormie-open-notes-search',()=>{
  if(!native)return;
  if(commonDesktop)void commonDesktop.focusSearch({shortcut:true}).catch(error=>toast(error.message));
  else if(!composing)openLocalNotesSearch(document.activeElement||document.body);
});
document.addEventListener('keydown', event => {
  if(event.target.closest?.('.record-scroll')&&['ArrowUp','ArrowDown','PageUp','PageDown','Home','End',' '].includes(event.key))app.returningQuickRead=false;
  if(event.key==='Escape')cardMenuRequest++;
  if(event.key==='Tab' && app.modal?.type?.startsWith('record-result')) {
    const modal=document.querySelector('.record-result-modal');
    const controls=[...(modal?.querySelectorAll('button:not(:disabled),a[href],input,textarea,select')||[])].filter(node=>node.getClientRects().length);
    const index=controls.indexOf(document.activeElement);
    if(controls.length){event.preventDefault();const next=index<0?(event.shiftKey?controls.length-1:0):(index+(event.shiftKey?-1:1)+controls.length)%controls.length;controls[next].focus();}
    return;
  }
  if (!event.target.isConnected || event.defaultPrevented) return;
  if (event.isComposing || composing || event.keyCode === 229) return;
  if(app.sidebarMoreOpen&&event.key==='Escape'){event.preventDefault();closeSidebarMore(true);return;}
  if(event.target.closest?.('.sidebar-more')&&['ArrowDown','ArrowUp','Home','End'].includes(event.key)){
    event.preventDefault();if(!app.sidebarMoreOpen){app.sidebarMoreOpen=true;app.sidebarMoreOwner=cardOwner();render();}
    const items=[...document.querySelectorAll('#sidebar-more-menu [role="menuitem"]')],current=items.indexOf(document.activeElement);
    const index=event.key==='Home'?0:event.key==='End'?items.length-1:current<0?(event.key==='ArrowUp'?items.length-1:0):(current+(event.key==='ArrowUp'?-1:1)+items.length)%items.length;
    items[index]?.focus({preventScroll:true});return;
  }
  if(app.sidebarMoreOpen&&event.key==='Tab')closeSidebarMore(true);
  if(app.noteFilterOpen&&event.key==='Escape'){event.preventDefault();closeNoteFilter(true);return;}
  if(event.target.closest?.('.note-filter')&&['ArrowDown','ArrowUp','Home','End'].includes(event.key)){
    event.preventDefault();const wasOpen=app.noteFilterOpen;if(!wasOpen){app.noteFilterOpen=true;render();}
    const options=[...document.querySelectorAll('#note-filter-menu [role="menuitemradio"]')],current=options.indexOf(document.activeElement);
    const index=event.key==='Home'?0:event.key==='End'?options.length-1:!wasOpen||current<0?(event.key==='ArrowUp'?options.length-1:0):(current+(event.key==='ArrowUp'?-1:1)+options.length)%options.length;
    options[index]?.focus({preventScroll:true});return;
  }
  if(app.noteFilterOpen&&event.key==='Tab')closeNoteFilter(true);
  if((event.metaKey||event.ctrlKey)&&event.key===','){event.preventDefault();openSettings();return;}
  if(app.mentionQuery&&(event.target.id==='reply'||captureEditor.contains(event.target)||event.target.id==='capture'||event.target.closest?.('.mention-picker'))) {
    if(event.key==='Escape'){event.preventDefault();app.mentionQuery=null;refreshMentionPicker();refreshRouting();return;}
    const candidates=mentionCandidates();
    if(['ArrowDown','ArrowUp'].includes(event.key)){event.preventDefault();app.mentionIndex=(app.mentionIndex+(event.key==='ArrowDown'?1:-1)+Math.max(candidates.length,1))%Math.max(candidates.length,1);refreshMentionPicker();return;}
    if(event.key==='Enter'&&!event.repeat&&!event.shiftKey&&!event.altKey&&!event.metaKey&&!event.ctrlKey&&candidates[app.mentionIndex]){event.preventDefault();chooseMention(candidates[app.mentionIndex].id,app.mentionQuery.composer);return;}
  }
  if(event.target.id==='reply'&&replyKeyboard.keyDown(event))return;
  const key=event.key.toLowerCase();
  if ((event.metaKey || event.ctrlKey) && key === 'k' || native && event.metaKey && key === 'f') {
    if(macKeyboard||commonDesktop||event.repeat||event.altKey||event.shiftKey||event.metaKey&&event.ctrlKey)return;
    if(openLocalNotesSearch(event.target))event.preventDefault();
    return;
  }
  if(event.key==='Escape'&&!app.modal){const menu=document.querySelector('.discussion-actions[open]');if(menu){event.preventDefault();menu.open=false;menu.querySelector('summary')?.focus();return;}}
  if (event.key === 'Escape' && app.modal) { event.preventDefault(); closeModal(); return; }
  if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
    event.preventDefault();
    if (event.target.id === 'capture') document.querySelector('[data-action="save-record"]')?.click();
  }
  if (event.key === 'Enter' && event.target.matches('[data-record],[data-run],[role=button]')) event.target.click();
  if (event.key === 'Tab' && app.modal) {
    const controls = [...document.querySelectorAll('.modal button:not(:disabled),.modal input:not(:disabled),.modal textarea:not(:disabled),.modal select:not(:disabled),.modal a[href],.modal summary,.modal [tabindex]:not([tabindex="-1"])')];
    const visible=controls.filter(node=>node.getClientRects().length);
    const index=visible.indexOf(document.activeElement);
    const next=index<0?(event.shiftKey?visible.length-1:0):(index+(event.shiftKey?-1:1)+visible.length)%visible.length;
    event.preventDefault();visible[next]?.focus();
  }
});

let voiceRecords;
function syncVoiceRecords(){
 if(!voiceRecords)voiceRecords=createVoiceRecords({getIdentity:()=>app.state?.account?.status==='signed_in'?{origin:app.state.account.origin,userId:app.state.account.userId,generation:app.state.account.generation,workspaceKey:app.state.workspaceKey}:null,request:(...args)=>accountWorkspace().voiceRequest(...args),capabilities:()=>app.state?.account?.capabilities||{},drafts:{forIdentity:bound=>accountWorkspace().voiceDrafts.forIdentity(bound),read:key=>accountWorkspace().voiceDrafts.read(key),save:(key,value)=>accountWorkspace().voiceDrafts.save(key,value),remove:key=>accountWorkspace().voiceDrafts.remove(key)},loadAudio:async asset=>'/api/account/assets/'+encodeURIComponent(asset.id)+'?workspace='+encodeURIComponent(app.state.workspaceKey)+'&epoch='+app.state.account.generation,onRecord:applyVoiceRecord});
 voiceRecords.sync(document.querySelector('#app'),displayedRecords());
}
function mediaMarkup(item) {
  if (!item.assets?.length) return '';
  const key = encodeURIComponent(app.state.workspaceKey);
  return item.assets.map(asset => {
    const attributes = ' data-asset="' + esc(asset.id) + '" data-owner="' + esc(app.state.workspaceKey) + '"';
    const type = asset.mime_type || asset.mimeType || ''; const url = '/api/account/assets/' + encodeURIComponent(asset.id) + '?workspace=' + key + '&epoch=' + app.state.account.generation;
    if(isLocal()){
      const image=/^image\/(png|jpeg|webp|gif)$/.test(type)?'<img loading="lazy" alt="" src="'+esc(url)+'">':'';
      return image+'<button class="original-file" data-action="local-download" data-url="'+esc(url)+'" data-name="'+esc(asset.filename)+'">'+icon('file',16)+esc(asset.filename)+'</button>';
    }
    if (type.startsWith('image/')) return '<img' + attributes + ' loading="lazy" decoding="async" src="' + (app.state.account.capabilities?.image_previews && supportsImagePreview(type) ? imagePreviewURL(url) : url) + '" alt="' + esc(asset.filename || 'Original image') + '">';
    if (type.startsWith('audio/')) return '';
    if (type.startsWith('video/')) return '<video' + attributes + ' controls preload="none" src="' + url + '"></video>';
    return '<a class="original-file" href="' + url + '" target="_blank" rel="noreferrer">' + icon('file',16) + esc(asset.filename || 'Original file') + '</a>';
  }).join('') + (item.derivedTranscript ? '<span class="small muted">Text derived from the original recording</span>' : '');
}
function emptyState(account, host = app.state?.host || {}) { return { account, host, workspaceKey: account.workspaceKey, agents: [], records: [], recordsTotal: 0, threads: [], runs: [] }; }
function resetWorkspace(account) {
  attachments=[];document.querySelector('dialog.local-transfer')?.remove();
  noteSearch?.close(false);
  disposeCommonDesktop();commonDesktopOwner=null;
  replyKeyboard.reset();inlineMediaBinding?.();inlineMediaBinding=null;inlineMediaOwner=null;app.mediaSaving=false;app.captureSaving=false;app.replySending=null;
  closeSidebarMore();
  cardCitations.reset();
  recordPageAttempt=null;recordPageFailure=null;cancelAnimationFrame(recordContinuationFrame);recordContinuationFrame=0;
  tagNavigation.reset();app.tagReturn=null;sidebarLayout.reset();discussionLayout.reset();captureLayout.reset();inlineEditor.reset();
  cardMenuRequest++;cardMenu.close();recordTrash.reset();
  voiceRecords?.dispose();voiceRecords=null;
  const priorShared=sharedWorkspaceHost;sharedWorkspaceHost=null;void priorShared?.dispose().catch(()=>{});
  updateComposerText('capture',captureEditor.read() ?? app.capture);
  captureEditor.dispose();
  if (app.state?.workspaceKey) {const capture=compositionSession?.key===app.state.workspaceKey&&compositionSession.element.id==='capture'?compositionSession.element.value:app.capture;draftOwners.set(app.state.workspaceKey,{capture,envelope:reconcileMentions(app.capture,capture,app.captureEnvelope),recipient:app.recipient});}
  composing=false; compositionSession=null; deferredRender=false;
  $('#app').replaceChildren(); $('#overlay').replaceChildren(); $('#toast').textContent='';
  app.capture = draftOwners.get(account.workspaceKey)?.capture || ''; app.reply = ''; app.search = ''; app.searchResult = null; app.olderRecords = []; app.olderOffset = 80; app.searchNext = null;
  app.captureEnvelope=draftOwners.get(account.workspaceKey)?.envelope||{recipient_agent_ids:[],mentions:[],dispatch_mode:'none'};app.replyEnvelope={recipient_agent_ids:[],mentions:[],dispatch_mode:'none'};app.mentionQuery=null;app.captureSend=null;app.replySend=null;app.insightDraft=null;app.insightLoading=false;app.insightSending=null;replyDrafts.clear();replyDraftWrites.clear();app.renderedThread=null;
  recordsRevision = undefined; lastRenderedState = undefined; viewRequest++; app.selectedItem = null; app.reviewMode = false; app.viewRefreshing = false;app.noteFilterOpen=false;app.noteFilterError=null;
  app.hideInspector = true; app.returningQuickRead=false;app.quickReadPosition=null; app.recordReadPosition = null; app.recordReadSuspended = false;
  unifiedSettings?.dispose();deviceCapabilities?.dispose();unifiedSettings=null;
  capabilitySequence++; capabilityDrafts.clear(); app.capabilityBusy=false; app.libraryView={tab:'skills',search:''};
  app.modal = null; app.setup = null; app.page = 'records'; app.selectedRecord = null; app.selectedThread = null; app.selectedAgent = null; app.busy = false; app.recipient = draftOwners.get(account.workspaceKey)?.recipient || 'none';
  app.state = emptyState(account); for (const pending of nativeRequests.values()) pending.resolve({cancelled:true}); nativeRequests.clear();
  window.webkit?.messageHandlers?.tormie?.postMessage({kind:'workspaceChanged',workspaceKey:account.workspaceKey,generation:account.generation,id:crypto.randomUUID()});
}
// Bulk loading is visible where the account already is, so a large library never
// looks finished while thousands of notes are still arriving.
function accountStatusLabel(account) {
  if (!account || account.status !== 'signed_in') return null;
  const {t}=localText(), loaded = Number(account.loaded || 0), total = Number(account.total || 0);
  if (account.syncStatus === 'loading' && total > 0) return t('prefs.loadingLoadedOfTotalNotes',{loaded:loaded.toLocaleString(),total:total.toLocaleString()});
  if (account.syncStatus === 'offline') return t('desktop.offlineSavedNotes');
  return '';
}
function applyAccountStatus() {
  const node = document.querySelector('#accountButton .account-row-status');
  const label = accountStatusLabel(app.state?.account);
  if (node && label !== null && node.textContent !== label) { node.textContent = label; node.title = label; }
}
function updateState(next) {
  if (app.state?.workspaceKey && (app.state.workspaceKey !== next.workspaceKey || app.state.account?.generation !== next.account?.generation)) resetWorkspace(next.account);
  const changed = recordsRevision !== next.recordsRevision;
  recordsRevision = next.recordsRevision; app.state = next;
  applyAccountStatus();
  imageOcr.scan();
  const visual = JSON.stringify({...next, account:{...next.account,lastSyncedAt:undefined}});
  if(changed)tagNavigation.dirty();
  if (changed && !tagNavigation.state.scope && (app.search || app.reviewMode || app.olderRecords?.length || app.selectedRecord)) void refreshView();
  if (visual !== lastRenderedState) { lastRenderedState = visual; render(); }
}
async function refreshView({forFilter=false,moreReview=false}={}) {
  if(tagNavigation.state.scope){await tagNavigation.load(false,true);return;}
  if(forFilter)app.noteFilterError=null;
  const request = ++viewRequest; const revision = app.state.recordsRevision; const query = app.search; const selectedId = app.selectedRecord; const review=app.reviewMode;
  const key = app.state.workspaceKey; const generation = app.state.account.generation;
  app.viewRefreshing = true;
  try {
    const result = await api('records/view', { query, review, searchLimit:Math.max(60,(app.searchResult?.length || 0)+(moreReview?60:0)), earlierLimit:app.olderRecords?.length || 0, selectedId });
    if (result.revision !== revision || request !== viewRequest || key !== app.state.workspaceKey || generation !== app.state.account.generation || revision !== app.state.recordsRevision || query !== app.search || review !== app.reviewMode) return;
    app.noteFilterError=null;app.searchResult = result.records; app.searchNext = result.nextOffset; app.olderRecords = result.earlier; app.olderOffset = 80 + result.earlier.length;
    if (selectedId === app.selectedRecord) { app.selectedItem = result.selected; if (!result.selected && !app.state.records.some(item=>item.id===selectedId)) { app.selectedRecord = null; if(app.page!=='chat')app.selectedThread = null; } }
  } catch (failure) { if (request === viewRequest) {if(forFilter)app.noteFilterError='Notes could not be loaded. Try again.';toast(failure.message);} }
  finally { if (request === viewRequest) { app.viewRefreshing = false; render(); } }
}
function connectEvents() {
  clearTimeout(eventRecovery);events?.close(); const key = app.state.workspaceKey; events = new EventSource('/api/events?workspace=' + encodeURIComponent(key) + '&epoch=' + app.state.account.generation);
  const source=events,epoch=app.state.account.generation;
  const recover=()=>{clearTimeout(eventRecovery);eventRecovery=setTimeout(async()=>{
    if(events!==source||app.state.workspaceKey!==key||app.state.account.generation!==epoch)return;
    try{const {account:next}=await api('account/status');if(events!==source||app.state.workspaceKey!==key||app.state.account.generation!==epoch)return;
      if(app.state.account.status==='restoring'&&next.status!=='restoring'){await adoptWorkspace(next);return;}
      if(next.workspaceKey!==key||next.generation!==epoch){source.close();resetWorkspace(next);workspaceGate=true;render();return;}
    }catch{ /* Keep the cached account and retry only the pending local restore. */ }
    if(events===source&&app.state.account.status==='restoring')recover();
  },500);};
  events.addEventListener('state', event => { const next = JSON.parse(event.data); if (next.workspaceKey === app.state.workspaceKey && next.account.generation === app.state.account.generation) updateState(next); });
  events.addEventListener('workspace_changed', event => { events.close(); const restoring = app.state.account.status === 'restoring'; const next = JSON.parse(event.data); if (restoring && next.account.status === 'signed_in') { void adoptWorkspace(next.account).catch(failure=>toast(failure.message)); return; } resetWorkspace(next.account); workspaceGate = true; render(); });
  events.onerror = () => { if (app.state.account.status === 'signed_in') $('#toast').textContent = 'The local connection is recovering. Saved records remain here.';recover(); };
  if(app.state.account.status==='restoring')recover();
}
async function adoptWorkspace(account) {
  events?.close();clearTimeout(eventRecovery);
  let opened=false;
  for(let attempt=0;attempt<4;attempt++){
    resetWorkspace(account);workspaceGate=false;
    try{app.state=await api('state');opened=true;break;}
    catch(failure){
      if(failure.status!==409)throw failure;
      const {account:latest}=await api('account/status');
      if(account.status!=='restoring'&&(account.status!=='signed_in'||latest.status!=='signed_in'||latest.userId!==account.userId||latest.origin!==account.origin)){
        resetWorkspace(latest);workspaceGate=true;connectEvents();render();return;
      }
      account=latest;
    }
  }
  if(!opened)throw new Error('The workspace is still opening. Reopen Tormie to retry.');
  if(app.state.account.status==='signed_in'&&!app.capture){try{const saved=await accountWorkspace().restoreWritingDraft();if(saved&&!app.capture){app.capture=saved.text||'';if(saved.envelope)app.captureEnvelope=saved.envelope;}}catch(error){toast(error.message);}}
  if(!app.capture&&app.state.reinstallDraft?.text){app.capture=app.state.reinstallDraft.text;app.captureEnvelope=app.state.reinstallDraft.envelope||app.captureEnvelope;}
  connectEvents();render();imageOcr.scan();
  const readyAccount=app.state.account;
  if(readyAccount.status==='signed_in'&&readyAccount.hasLocalNotes){
    const owner=cardOwner();
    void offerTransfer({api,current:()=>owner===cardOwner()&&!workspaceGate,account:readyAccount,toast,lang:presentation(capabilityIdentity()).lang}).catch(error=>{if(owner===cardOwner())toast(error.message);});
  }
  window.webkit?.messageHandlers?.tormie?.postMessage({kind:'installationWorkspaceReady',workspaceKey:readyAccount.workspaceKey,generation:readyAccount.generation,id:crypto.randomUUID()});
  if(app.search)void searchRecords();
}
async function searchRecords(more = false) {
  if(tagNavigation.state.scope){await tagNavigation.load(more);return;}
  const view = ++viewRequest; const revision = app.state.recordsRevision; app.viewRefreshing = false;
  const request = ++searchGeneration; const query = app.search; const key = app.state.workspaceKey;
  const offset = more ? (query ? app.searchNext || 0 : app.olderOffset || 80) : 0;
  if (!query && !more) { app.searchResult = null; render(); return; }
  const queryParams = new URLSearchParams({ q: query, offset: String(offset) });
  if (query) { queryParams.set('match', 'keywords'); queryParams.set('timezone', Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'); }
  const result = await api('records/page?' + queryParams);
  if (request !== searchGeneration || view !== viewRequest || revision !== app.state.recordsRevision || key !== app.state.workspaceKey || app.search !== query) return;
  if (result.revision !== app.state.recordsRevision) { void refreshView(); return; }
  if(result.nextOffset!==null&&(!Number.isInteger(result.nextOffset)||result.nextOffset<=offset))throw new Error('The next page could not be verified. Try again.');
  if (query) { app.searchResult = [...new Map([...(more?app.searchResult||[]:[]),...result.records].map(item=>[item.id,item])).values()]; app.searchNext = result.nextOffset; }
  else { app.olderRecords = [...(app.olderRecords || []), ...result.records]; app.olderOffset = result.nextOffset ?? app.state.recordsTotal; }
  render();
}
async function signInProvider(provider) {
  if (auth.busy || !native) return; const generation = ++authGeneration; auth.busy = true; auth.error = null;
  let attempt;
  try {
    const start = await api('account/oauth/start', {provider}); attempt = start.attempt; await adoptWorkspace(start.account);
    const expectedKey = app.state.workspaceKey; const expectedEpoch = app.state.account.generation;
    const result = await nativeRequest('oauth', start);
    if (generation !== authGeneration || expectedKey !== app.state.workspaceKey || expectedEpoch !== app.state.account.generation) return;
    if (!result?.code) { await api('account/oauth/cancel', {attempt}); auth.busy = false; const status = await api('account/status'); await adoptWorkspace(status.account); return; }
    const response = await api('account/oauth/exchange', {attempt,code:result.code}); if (generation === authGeneration) await adoptWorkspace(response.account);
  } catch (failure) { if (generation === authGeneration) auth.error = failure.message; }
  finally { if (generation === authGeneration) { auth.busy = false; render(); } }
}
render();
try { const bootstrap = await api('account/status'); await adoptWorkspace(bootstrap.account); }
catch (failure) { $('#app').innerHTML = '<div class="loading">' + esc(failure.message) + '</div>'; }

window.addEventListener('tormie-reminder-open',event=>{if(app.state?.account?.status==='signed_in')void openAccountWorkspace('records',{source:event.detail});});
