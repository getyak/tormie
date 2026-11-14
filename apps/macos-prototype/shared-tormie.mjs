import { randomUUID } from 'node:crypto';
import { requestFailure } from './service-transport.mjs';
import { replyLanguageInstruction } from './web/preferences.mjs';
import { sourceCitationInstructions } from './pi-environment.mjs';
const fail=(message,status=409)=>Object.assign(new Error(message),{status});
const uuid=value=>typeof value==='string'&&/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value);
export const defaultCardRequest='Analyze this note using the context already available in our conversation and your configured tools. Explain useful connections, keep disagreements and uncertainty visible, and suggest a next step when it helps. Respect what I actually wrote and preserve the original.';

export class SharedTormie {
 constructor({account,publish,pollMs=600,timeoutMs=180000}) {this.account=account;this.publish=publish;this.pollMs=pollMs;this.timeoutMs=timeoutMs;this.checks=new WeakMap();}
 current(store,epoch){return this.account.status==='signed_in'&&this.account.store===store&&this.account.current(epoch,store);}
 assert(store,epoch){if(!this.current(store,epoch))throw fail('The account changed before Tormie finished.');}
 async refresh(store,epoch,{force=false}={}) {
  if(!this.current(store,epoch))return;
  const last=this.checks.get(store);if(last?.pending)return last.pending;if(!force&&last&&Date.now()-last.at<30000)return;
  const state={at:Date.now(),pending:null};this.checks.set(store,state);
  state.pending=(async()=>{try{
   const identity=await this.account.signedInRequest('agents/tormie',{},epoch);this.assert(store,epoch);
   if(identity.agent?.id!=='tormie')throw fail('The account Agent identity could not be verified.');
   const {space,runtime}=await this.account.signedInRequest('agents/tormie/space',{},epoch);this.assert(store,epoch);
   if(!Number.isSafeInteger(space?.version)||space.version<0||!Array.isArray(space.skills)||!Array.isArray(space.memory))throw fail('Tormie’s account setup could not be verified.');
   let agent=store.data.agents.find(x=>x.id==='tormie');
   if(agent&&agent.kind!=='tormie')throw fail('The local contact identity conflicts with Tormie.');
   if(!agent){agent={id:'tormie',kind:'tormie',enabled:true,routing:'manual',tags:[],revision:1,createdAt:new Date().toISOString(),tools:[],skillPaths:[],capabilities:{skills:[],connections:[]}};store.data.agents.unshift(agent);}
   if(agent.accountSetup && agent.accountSetup.version!==space.version) agent.revision++;
   agent.name=String(space.profile?.name||'Tormie').slice(0,80);agent.instructions=String(space.profile?.tagline||'Your account’s thinking companion.').slice(0,600);agent.workspaceLabel='Your Tormie account';agent.provider=runtime?.provider||'Tormie';agent.model=runtime?.model||'Account model';agent.accountToolsAvailable=runtime?.agent_collaboration===true||runtime?.web_search===true||runtime?.connection_management===true;
   agent.accountSetup={version:space.version,skills:space.skills.map(({id,name,enabled})=>({id,name,enabled})),memoryCount:space.memory.filter(x=>x.enabled).length,sourceMemoryCount:space.memory.filter(x=>x.enabled&&x.sources?.length).length,configured:runtime?.configured===true,checkedAt:new Date().toISOString(),status:runtime?.configured?'ready':'unavailable'};
   await this.refreshCardGrant(store,epoch,agent);
   await this.refreshHistoryGrant(store,epoch,agent);
   this.publish(store);
  }catch(error){if(this.current(store,epoch)){const agent=store.data.agents.find(x=>x.id==='tormie');if(agent){agent.accountSetup={...agent.accountSetup,status:'unavailable'};this.publish(store);}}}finally{state.pending=null;}})();return state.pending;
 }
 async refreshCardGrant(store,epoch,agent) {
  try {
   const {grant}=await this.account.signedInRequest('agents/tormie/card-tools',{},epoch);this.assert(store,epoch);
   if(!grant||!Number.isSafeInteger(grant.generation)||!Array.isArray(grant.tools)||!['selected','library'].includes(grant.scope?.kind))throw fail('Card tool setup could not be verified.');
   if(agent.accountCardGrant&&agent.accountCardGrant.generation!==grant.generation)agent.revision++;
   agent.accountCardGrant=grant;agent.cardToolsAvailable=true;
   const binding={id:'tormie-cards',tools:grant.enabled?grant.tools:[],autoApprovedTools:grant.enabled?grant.tools.filter(x=>x!=='tormie_collection_save'):[],scope:grant.scope.kind,allowCollectionSave:grant.allow_collection_save===true};
   const connections=(agent.capabilities?.connections||[]).map(row=>row.id==='tormie-cards'?binding:row);if(!connections.some(row=>row.id==='tormie-cards'))connections.push(binding);
   agent.capabilities={skills:agent.capabilities?.skills||[],connections};
  } catch(error){this.assert(store,epoch);agent.cardToolsAvailable=false;}
 }
 async refreshHistoryGrant(store,epoch,agent) {
  try{
   const {grant}=await this.account.signedInRequest('agents/tormie/conversation-tools',{},epoch);this.assert(store,epoch);
   if(!Number.isSafeInteger(grant?.generation)||!Array.isArray(grant.tools)||!Array.isArray(grant.auto_approved_tools))throw fail('History access could not be verified.');
   if(agent.accountHistoryGrant&&agent.accountHistoryGrant.generation!==grant.generation)agent.revision++;
   agent.accountHistoryGrant=grant;agent.historyToolsAvailable=true;
   const existing=agent.capabilities?.connections||[];
   agent.capabilities={skills:[],connections:[...existing.filter(c=>c.id!=='account-conversations'),{id:'account-conversations',tools:grant.enabled?grant.tools:[],autoApprovedTools:grant.enabled?grant.auto_approved_tools:[]}]};
  }catch{this.assert(store,epoch);agent.historyToolsAvailable=false;}
 }
 async saveCardGrant(store,epoch,input) {
  this.assert(store,epoch);const agent=store.data.agents.find(x=>x.id==='tormie');
  if(!agent||input.expectedRevision!==agent.revision)throw fail('Tormie setup changed. Reopen abilities before saving.');
  if(input.skills?.length||input.connections?.some(x=>!['tormie-cards','account-conversations'].includes(x.id)&&!store.data.capabilityLibrary?.connections.some(row=>row.id===x.id&&row.accountOwned)))throw fail('Local Skills and services belong to a personal Agent.');
  const binding=input.connections?.find(x=>x.id==='tormie-cards');
  const history=input.connections?.find(c=>c.id==='account-conversations');
  const historyTools=history?.tools||[],auto=history?.autoApprovedTools||[];
  const current=agent.accountHistoryGrant;
  if(agent.historyToolsAvailable&&(JSON.stringify(historyTools)!==JSON.stringify(current.enabled?current.tools:[])||JSON.stringify(auto)!==JSON.stringify(current.enabled?current.auto_approved_tools:[]))){
   await this.account.signedInRequest('agents/tormie/conversation-tools',{method:'PATCH',receipt:'mac-history-grant-'+randomUUID(),body:{enabled:!!historyTools.length,tools:historyTools,auto_approved_tools:auto,expected_generation:current.generation}},epoch);
   this.assert(store,epoch);await this.refreshHistoryGrant(store,epoch,agent);this.publish(store);
  }
  if(!agent.cardToolsAvailable)return;
  const original=agent.accountCardGrant;
  if(JSON.stringify(binding?.tools||[])===JSON.stringify(original.enabled?original.tools:[])&&(binding?.scope||'selected')===original.scope.kind&&!!binding?.allowCollectionSave===!!original.allow_collection_save)return;
  const {grant}=await this.account.signedInRequest('agents/tormie/card-tools',{method:'PATCH',receipt:'mac-card-grant-'+randomUUID(),body:{expected_generation:agent.accountCardGrant?.generation??0,enabled:!!binding?.tools.length,tools:binding?.tools||[],scope:{kind:binding?.scope==='library'?'library':'selected',...(binding?.scope==='library'?{}:{refs:[]})},allow_collection_save:binding?.allowCollectionSave===true}},epoch);
  this.assert(store,epoch);agent.accountCardGrant=grant;await this.refreshCardGrant(store,epoch,agent);agent.revision++;this.publish(store);
 }
 async decide(run,store,epoch,requestID,approved,confirmation){
  this.assert(store,epoch);if(typeof approved!=='boolean'||run.status!=='awaiting_approval'||!run.toolRequests?.some(x=>x.id===requestID&&x.status==='awaiting_approval'))throw fail('This exact tool request is no longer waiting.');
  const {run:remote}=await this.account.signedInRequest('runs/'+run.remoteRunId+'/tools/'+requestID+'/decision',{method:'POST',body:{approved,...(approved&&confirmation?{confirmation}:{})},receipt:'mac-tool-decision-'+run.id+'-'+requestID+'-'+approved},epoch);
  this.assert(store,epoch);this.verify(remote,run);this.applyReply(remote,run,store);run.status=remote.status==='pending'?'starting':remote.status==='awaiting_approval'?'awaiting_approval':remote.status==='waiting_for_agent'?'waiting_for_agent':'running';this.publish(store);
 }
 activity(run,label,detail){run.activity.push({id:randomUUID(),label,detail,status:'completed',at:new Date().toISOString()});}
 confirmedLegacyCards(){
  const capabilities=this.account.configuration?.capabilities;
  return this.account.configurationLoading===false&&capabilities&&typeof capabilities==='object'&&!Array.isArray(capabilities)&&capabilities.shared_agent_conversation===true&&(!Object.hasOwn(capabilities,'conversation_context_management')||capabilities.conversation_context_management===false);
 }
 async legacyCardTarget(thread,store,epoch){
  const sourceOf=()=>({record_id:thread.recordId,version:thread.recordVersion,...(thread.sourceLayer?{coordinate:thread.sourceLayer}:{}),quote:thread.originalText,...(thread.sourceHash?{source_hash:thread.sourceHash}:{})});
  const source=sourceOf();
  if(!uuid(source.record_id)||!Number.isSafeInteger(source.version)||source.version<1||typeof source.quote!=='string'||source.coordinate!==undefined&&!['original_text','derived_transcript'].includes(source.coordinate))throw fail('Review this exact source before starting an account discussion.');
  let binding=thread.legacyCardConversation;
  if(!binding){
   // This marker is written only during a human Send. Persist the creation
   // receipt before network admission; an ambiguous response reuses it exactly.
   binding=thread.legacyCardConversation={mode:'legacy_card',thread_id:thread.id,source,request:{title:'Note discussion with Tormie'},receipt:'mac-tormie-card-conversation-'+thread.id,conversation_id:null};
   this.publish(store);
  }
  const validate=()=>{const current=sourceOf();if(thread.legacyCardConversation!==binding||binding.mode!=='legacy_card'||binding.thread_id!==thread.id||!binding.source||['record_id','version','coordinate','quote','source_hash'].some(key=>binding.source[key]!==current[key])||binding.receipt!=='mac-tormie-card-conversation-'+thread.id||!binding.request||typeof binding.request.title!=='string')throw fail('The legacy discussion source changed. Review this exact thread before sending.');};
  validate();
  if(binding.conversation_id===null){
   const previous=thread.remoteConversationId;
   const response=await this.account.signedInRequest('conversations',{method:'POST',body:structuredClone(binding.request),receipt:binding.receipt},epoch);this.assert(store,epoch);
   const cid=response.conversation?.id;
   if(!uuid(cid)||cid===previous)throw fail('The separate account discussion could not be verified.');
   binding.conversation_id=cid;thread.remoteConversationId=cid;this.publish(store);
  }else if(!uuid(binding.conversation_id)||thread.remoteConversationId&&thread.remoteConversationId!==binding.conversation_id)throw fail('The legacy account discussion changed. Review this thread before sending.');
  validate();return {conversation_id:binding.conversation_id};
 }
 async execute(run,store,epoch) {
  this.assert(store,epoch);const thread=store.data.threads.find(x=>x.id===run.threadId),record=store.data.records.find(x=>x.id===run.recordId);
  if(!thread||!record&&!thread.direct)throw fail('This original is no longer available.');
  const localDemo=!!record&&(record.localDemo===true||record.synthetic&&!record.cloud);
  if(localDemo)await this.refresh(store,epoch,{force:true});this.assert(store,epoch);
  const agent=store.data.agents.find(x=>x.id==='tormie');if(!agent?.enabled||agent.accountSetup?.status!=='ready')throw fail('Check Tormie’s account connection before asking for a reply.');
  if(localDemo&&agent.accountSetup.memoryCount)throw fail('Use a test account without saved Memory for the isolated example.');
  run.status='starting';this.publish(store);
  const began=Date.now();
  const awaitingDemoUpload=localDemo&&store.data.records.find(item=>item.id===run.recordId)?.syncState!=='synced';
  while(!thread.direct&&store.data.records.find(item=>item.id===run.recordId)?.syncState!=='synced') {this.assert(store,epoch);if(run.status==='cancel_requested'||run.status==='cancelled'){run.status='cancelled';return;}const current=store.data.records.find(item=>item.id===run.recordId);if(!current||current.syncState==='conflict'||Date.now()-began>12000)throw fail('Your note is saved on this Mac. Finish syncing it before asking Tormie.');await this.wait();}
  if(awaitingDemoUpload){
   await this.refresh(store,epoch,{force:true});this.assert(store,epoch);
   if(agent.accountSetup?.status!=='ready'||agent.accountSetup.memoryCount)throw fail('Use a test account without saved Memory for the isolated example.');
  }
  if(run.status==='cancel_requested'||run.status==='cancelled'){run.status='cancelled';return;}
  // Existing frozen requests predate the intent field and must keep their exact endpoint and payload.
  const human=run.intent ? run.intent==='human' : thread.messages.some(m=>m.runId===run.id&&m.role==='user');
  const feedback=!thread.direct&&(run.remoteEndpoint ? run.remoteEndpoint.endsWith('/feedback') : !run.remoteRequest && !human);
  if(!run.remoteRequest){
   if(feedback){
    run.remoteEndpoint='records/'+thread.recordId+'/feedback';
    run.remoteRequest={expected_version:thread.recordVersion,...(thread.sourceLayer==='derived_transcript'?{include_transcript:true}:{})};
   }else{
    if(thread.direct&&!thread.remoteConversationId){const response=await this.account.signedInRequest('conversations',{method:'POST',body:{title:'Conversation with Tormie'},receipt:'mac-tormie-conversation-'+thread.id},epoch);this.assert(store,epoch);thread.remoteConversationId=response.conversation?.id;if(!uuid(thread.remoteConversationId))throw fail('The account conversation could not be verified.');}
    const anchor={record_id:thread.recordId,version:thread.recordVersion,...(thread.sourceLayer?{coordinate:thread.sourceLayer}:{})};
    let target;
    if(!thread.direct&&human&&(thread.legacyCardConversation||this.confirmedLegacyCards())){
     target=await this.legacyCardTarget(thread,store,epoch);
    }else if(thread.remoteConversationId){
     const {context}=await this.account.signedInRequest('conversations/'+thread.remoteConversationId+'/context',{},epoch);
     target={conversation_id:thread.remoteConversationId,context_revision:context.revision};
    }else{
     const lookup=await this.account.signedInRequest('conversations/card-context?'+new URLSearchParams(anchor),{},epoch);
     if(!Number.isSafeInteger(lookup.latest_space_version))throw fail('Review the account settings before sending.');
     target=lookup.conversation?{conversation_id:lookup.conversation.id,context_revision:lookup.context.revision}:{card_context:{...anchor,space_version:lookup.latest_space_version,match_initial_sources:true}};
    }
    this.assert(store,epoch);
    const language=replyLanguageInstruction(run.replyLanguage,{generated:false});
    run.remoteRequest={id:randomUUID(),agent_id:'tormie',...target,text:'Tormie reply formatting (host guidance):\n'+sourceCitationInstructions+(language?'\n\nReply language preference: '+language:'')+'\n\nThe person’s current request (separate from source snapshots and host guidance):\n'+(run.followup||run.requestText||defaultCardRequest),sources:thread.direct?[]:[{...anchor,quote:thread.originalText,purpose:'reference'}],request_ai:true};
   }
  }
  this.assert(store,epoch);
  if(run.status==='cancel_requested'||run.status==='cancelled'){run.status='cancelled';return;}
  const checking=!!run.remoteRunId;
  let admitted;
  try {
   // A closed permission during recovery is a read, not another admission attempt.
   if(!checking&&run.admissionUncertain&&this.account.configuration?.capabilities?.privacy_consent===true){
    const permission=await this.account.signedInRequest('privacy',{},epoch);this.assert(store,epoch);
    if(permission?.user_id!==this.account.session?.user?.id||typeof permission.ai_processing!=='boolean')throw Object.assign(fail('The account processing permission could not be verified.',502),{code:'invalid_response'});
    if(!permission.ai_processing)throw Object.assign(fail('AI processing is off.',403),{code:'ai_consent_required'});
   }
   if(run.status==='cancel_requested'||run.status==='cancelled'||!store.data.agents.find(x=>x.id==='tormie')?.enabled){run.status='cancelled';return;}
   this.activity(run,checking?'Checking original request':'Shared with Tormie',checking?'Previously accepted request · status only':thread.direct?'Direct conversation · account setup selected by the service':'Original · version '+thread.recordVersion+' · account setup selected by the service');this.publish(store);
   admitted=checking?{run:(await this.account.signedInRequest('runs/'+run.remoteRunId,{},epoch)).run}:await this.account.signedInRequest(run.remoteEndpoint||'messages',{method:'POST',body:run.remoteRequest,receipt:(feedback?'mac-tormie-feedback-':'mac-tormie-message-')+run.id,chatTools:!feedback&&(agent.accountToolsAvailable===true||agent.capabilities?.connections.some(grant=>grant.tools.length&&store.data.capabilityLibrary?.connections.some(row=>row.id===grant.id&&row.accountOwned&&row.status==='connected'))||agent.cardToolsAvailable===true&&agent.accountCardGrant?.enabled===true||agent.historyToolsAvailable===true&&agent.accountHistoryGrant?.enabled===true)},epoch);
  }
  catch(error){
   if(!this.current(store,epoch)){run.status='interrupted';throw fail('The account changed. The account request may still finish remotely.');}
   throw this.requestFailed(run,error);
  }
  this.assert(store,epoch);
  const cid=run.remoteConversationId||run.remoteRequest.conversation_id||(feedback?admitted.run?.conversation_id:admitted.conversation?.id);
  if(!uuid(cid))throw fail('The account conversation could not be verified.');
  if(!feedback && !checking && (admitted.message?.id!==run.remoteRequest.id||admitted.message?.conversation_id!==cid))throw fail('The sent message could not be verified.');
  this.verify(admitted.run,{...run,remoteConversationId:cid});
  if(!feedback && !thread.remoteConversationId)thread.remoteConversationId=cid;
  run.remoteConversationId=cid;run.remoteRunId=admitted.run.id;delete run.requestError;delete run.admissionUncertain;this.publish(store);
  if(run.status==='cancel_requested'||!store.data.agents.find(x=>x.id==='tormie')?.enabled){await this.cancel(run,store,epoch);return;}
  let remote=admitted.run;
  while(true){
   this.assert(store,epoch);if(['completed','cancelled','failed'].includes(run.status))return;if(!thread.direct&&!store.data.records.some(x=>x.id===run.recordId))throw fail('The original was removed while Tormie was working.');
   this.verify(remote,run);const previous=run.status+'\n'+run.text;
   this.applyReply(remote,run,store);
   if(remote.status==='complete'){if(!run.text.trim())throw fail('The service finished without a readable reply.');run.status='completed';run.finishedAt=new Date().toISOString();this.activity(run,'Finished','Reply confirmed by Tormie · account setup v'+run.accountSpaceVersion);this.publish(store);return;}
   if(remote.status==='failed'){run.status='failed';throw fail('Tormie could not finish this reply. Your original is saved.',503);}
   if(remote.status==='cancelled'){run.status='cancelled';run.finishedAt=new Date().toISOString();this.publish(store);return;}
   if(!['pending','running','awaiting_approval','waiting_for_agent'].includes(remote.status))throw fail('This account run needs an unsupported action. Open the account conversation to inspect it.');
   run.status=run.status==='cancel_requested'?'cancel_requested':remote.status==='pending'?'starting':remote.status==='awaiting_approval'?'awaiting_approval':remote.status==='waiting_for_agent'?'waiting_for_agent':'running';if(previous!==run.status+'\n'+run.text)this.publish(store);
   if(Date.now()-began>this.timeoutMs){run.status='interrupted';throw fail('Tormie is still working in your account. Check the conversation before requesting another reply.');}
   await this.wait();this.assert(store,epoch);
   try{remote=(await this.account.signedInRequest('runs/'+run.remoteRunId,{},epoch)).run;}catch(error){if(!this.current(store,epoch)){run.status='interrupted';throw fail('The account changed. The account request may still finish remotely.');}throw this.requestFailed(run,error);}
  }
 }
 requestFailed(run,error){
  let {message,...diagnostic}=requestFailure(error);
  if(run.remoteRunId||run.admissionUncertain){
   if(diagnostic.kind==='rejected'){
    diagnostic={...diagnostic,kind:'uncertain',attemptKind:'rejected'};
    message+=' '+(run.remoteRunId?'The original request was already accepted.':'An earlier attempt was not confirmed.')+' Check the original request before sending again.';
   }
  }
  if(diagnostic.kind==='uncertain'&&!run.remoteRunId)run.admissionUncertain=true;
  run.requestError=diagnostic;run.status=diagnostic.kind==='rejected'?'failed':'interrupted';
  return Object.assign(fail(error.status===409&&!error.code?'The reviewed context changed. Review this note before sending again.':message,error.status||503),{code:diagnostic.code});
 }
 applyReply(remote,run,store){
  run.toolRequests=(Array.isArray(remote.tool_requests)?remote.tool_requests:[]).map(item=>({id:item.id,connectionId:item.connection_id,connectionName:item.service,name:item.tool,arguments:item.arguments,review:structuredClone(item.review),reviewDigest:item.review_digest,status:item.status==='complete'?'completed':item.status,result:item.result,error:item.error,remote:true}));
  run.conversationSources=Array.isArray(remote.conversation_sources)?remote.conversation_sources:[];
  run.memoryManifest=Array.isArray(remote.memory_manifest)?remote.memory_manifest:[];
  run.accountSpaceVersion=Number.isSafeInteger(remote.space_version)?remote.space_version:null;
  run.memorySources=(Array.isArray(remote.memory_sources)?remote.memory_sources:[]).slice(0,128).filter(ref=>uuid(ref.record_id)&&Number.isSafeInteger(ref.version)&&ref.version>0&&typeof ref.quote==='string').map(({record_id,version,quote,source_hash,coordinate,kind})=>({record_id,version,quote:quote.slice(0,16000),...(source_hash?{source_hash}:{}),...(coordinate?{coordinate}:{}),...(kind?{kind}:{})}));
  run.memorySourcesRedacted=remote.memory_sources_redacted===true;
  run.text=typeof remote.partial_text==='string'?remote.partial_text.slice(0,200000):'';
  const message=store.data.threads.find(x=>x.id===run.threadId)?.messages.find(x=>x.role==='assistant'&&x.runId===run.id);if(message)message.text=run.text;
 }
 verify(remote,run){if(!uuid(remote?.id)||remote.agent_id!=='tormie'||remote.conversation_id!==run.remoteConversationId||run.remoteRunId&&remote.id!==run.remoteRunId)throw fail('The account run identity could not be verified.');}
 wait(){return new Promise(resolve=>setTimeout(resolve,this.pollMs));}
 async cancel(run,store,epoch){
  this.assert(store,epoch);run.status='cancel_requested';this.publish(store);
  if(!run.remoteRunId)return;
  const {run:remote}=await this.account.signedInRequest('runs/'+run.remoteRunId+'/cancel',{method:'POST',body:{}},epoch);this.assert(store,epoch);this.verify(remote,run);
  if(['cancelled','complete','failed'].includes(remote.status)){
   this.applyReply(remote,run,store);run.status=remote.status==='complete'&&run.text.trim()?'completed':remote.status==='cancelled'?'cancelled':'failed';run.finishedAt=new Date().toISOString();
   if(run.status==='failed')run.error='The account reply could not be completed.';
   this.activity(run,run.status==='completed'?'Finished before Stop':'Stopped','Status confirmed by Tormie');this.publish(store);
  }
 }
}
