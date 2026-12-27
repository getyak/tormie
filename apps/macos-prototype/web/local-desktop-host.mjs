import {WorkspaceDrafts} from './workspace-drafts.mjs';
import {createMacCalendarReader,createMacDraftAdapter,createMacLocalNoteReader,createMacOriginalReader} from './host-adapters.mjs';
import {languageKey} from './interface-language.mjs';
import {localConnection} from './agent-readiness.mjs';
import {encodeFile} from './local-ui.mjs';
import {createMacSharing} from './sharing.mjs';
import {recordLink} from './record-link.mjs';

export function localRecordWork({threads,runs,agents},ids,shared=[]){
 const work=[];
 for(const thread of threads||[]){
  if(!ids.includes(thread.recordId))continue;
  const run=runs?.findLast(row=>row.threadId===thread.id);
  if(!run||run.remoteRunId&&shared.some(item=>item.run_id===run.remoteRunId))continue;
  const agent=agents.find(item=>item.id===thread.agentId);
  const reply=thread.messages?.findLast(message=>message.role==='assistant'&&message.runId===run.id);
  work.push({record_id:thread.recordId,version:thread.recordVersion,coordinate:thread.sourceLayer||'original_text',
   run_id:run.id,agent_id:agent?.id,agent_kind:agent?.kind,agent_name:agent?.name||'Agent',kind:'feedback',
   status:run.status==='completed'?'complete':run.status,text:run.text||reply?.text||'',scope:'local',thread_id:thread.id});
 }
 return work;
}

// Only the local archive is mounted here. This host has no shared-service
// transport, account session, remote delivery or background model work.
export function createLocalDesktopHost({getState,api,nativeRequest,footer,route,openCard,closeDiscussion,onError}){
 const {generation,workspaceKey}=getState().account;
 const identity={origin:'tormie-local://mac',userId:'local',generation,workspaceKey};
 const getIdentity=()=>{
  const account=getState()?.account;
  return account?.status==='local_archive'&&account.generation===generation&&account.workspaceKey===workspaceKey?identity:null;
 };
 function check(){
  if(!getIdentity())throw Object.assign(Error('The workspace changed. Reopen this note.'),{status:409});
 }
 const drafts=new WorkspaceDrafts({getIdentity,adapter:createMacDraftAdapter({getIdentity})});
 const page=createMacLocalNoteReader({getIdentity});
 // This store is authoritative. Only signed-in replicas can be stale.
 const readNotes=async scope=>({...await page(scope),cached:false});
 const readLocalOriginal=createMacOriginalReader({getIdentity});
 const sharing=createMacSharing({getIdentity,nativeRequest});
 const call=(path,body,method,signal)=>{
  check();
  return api(path,body,method,{expectedWorkspace:workspaceKey,expectedEpoch:generation,signal});
 };
 async function request(path,{method='GET',body,idempotencyKey,signal}={}){
  check();
  if(method==='GET'&&path==='/tags')return call('records/tags',undefined,'GET',signal);
  if(method==='GET'&&/^\/records\/trash(?:\?|$)/.test(path))return call(path.slice(1),undefined,'GET',signal);
  const match=path.match(/^\/records\/([a-f0-9-]{36})(\/restore)?$/i);
  if(match){
   const id=match[1];
   if(method==='POST'&&match[2])return call('records/'+id+'/restore',{...body,receipt:idempotencyKey},method,signal);
   if(!match[2]){
    if(method==='DELETE')return call('records/'+id,{expectedVersion:body.expected_version,receipt:idempotencyKey},method,signal);
    if(method==='PATCH')await call('records/'+id,{expectedVersion:body.expected_version,text:body.text},method,signal);
    if(method==='PATCH'||method==='GET')return readLocalOriginal({id,identity});
   }
  }
  throw Object.assign(Error('Sign in to use this account feature.'),{status:403});
 }
 async function captureSubmit({body,key,intent={},media=[]}){
  const localFiles=await Promise.all(media.map(({blob,filename,mime})=>encodeFile(new File([blob],filename,{type:mime||blob.type}))));
  const {record,recordId}=await call('records?receipt=local',{
   text:body.text,receipt:key,localFiles,tags:body.tags||[],
   ...(body.meta?.capture_context?{captureContext:body.meta.capture_context}:{}),
   reception:intent.reception||'none',agentIds:intent.recipient_agent_ids||[],
   ...(intent.reception==='rules'?{}:{recipient_agent_ids:intent.recipient_agent_ids||[],mentions:intent.mentions||[],dispatch_mode:intent.dispatch_mode||'none'}),
  },'POST');
  if(!recordId||record?.id!==recordId||record.text!==body.text||record.version!==1)throw Error('The original could not be confirmed. Retry the unchanged note.');
  return {record:{...record,captured_at:record.createdAt},scope:'device'};
 }
 const agents=()=>getState().agents.filter(agent=>agent.kind!=='tormie').map(agent=>({...agent,location:'mac',
  enabled:!!agent.enabled&&!!localConnection(agent,getState()).connected}));
 let language;
 function refreshLanguage(){
  check();
  const choice=getState().localLanguage||'system';
  if(choice===language)return;
  language=choice;
  try{localStorage.setItem(languageKey(identity),choice);}catch{}
  window.dispatchEvent(new Event('tormie-interface-change'));
  const row=document.querySelector('#app.common-desktop-root .local-account');
  if(row)row.outerHTML=footer();
 }
 refreshLanguage();
 const desktop={
  source:'macos',getIdentity,drafts,request,readNotes,readLocalOriginal,readLocalCalendar:createMacCalendarReader({getIdentity}),
  calendarRevision:()=>getState().recordsRevision,
  localArchive:{footer,route,openCard,closeDiscussion,cardAction:action=>!['later','reference','annotate','reminder','agenda'].includes(action)},
  captureDraftKeys:['mac-inline-record'],receivingRules:true,captureSubmit,
  capabilities:()=>({ai:false,record_trash:true,record_deletion:true}),
  assetURL:asset=>'/api/account/assets/'+encodeURIComponent(asset.id)+'?'+new URLSearchParams({workspace:workspaceKey,epoch:generation}),
  recordURL:recordLink,copyText:text=>navigator.clipboard.writeText(text),exportFile:sharing.exportFile,shareNote:sharing.shareNote,
  initialPins:Object.fromEntries(getState().records.filter(record=>record.pinned).map(record=>[record.id,true])),
  captureAgents:agents,localAgentShortcuts:()=>agents().filter(agent=>agent.enabled).map(({id,name,kind})=>({id,name,kind,local:true})),
  workForNotes:async ids=>{
   check();
   return {work:localRecordWork(getState(),ids)};
  },
  inspectLocalWork:work=>openCard('work',work),
  platformActions:nativeRequest?{openRecordWindow:async(record,floating)=>{
   check();
   const result=await nativeRequest('openRecordWindow',{recordID:record.id,version:record.version,floating});
   if(result?.error)throw Error(result.error);
  }}:undefined,onError,
 };
 return {desktopHost:()=>desktop,refreshLanguage,dispose:()=>sharing.dispose()};
}
