import {fitHistory} from '../packages/capabilities/context-history.mjs';
import {quotedWritingDraft} from './context.mjs';
import {compactSources} from './conversation-evidence.mjs';
import {messageCitationSources,projectCitationSources} from './citation-sources.mjs';
import {unique} from '../packages/conversation-tools/contract.mjs';
import {replyExcerpt} from '../apps/web/reply-excerpt.mjs';
import {randomUUID} from 'node:crypto';
import {fail,validateID,sha} from './store.mjs';
import {RunWorkspaceTools} from './run-workspace-tools.mjs';
import {workspacePath} from './agent-workspace.mjs';

// The Mac wire contract is 20 rows / 32 KB. Never split a citation or
// change an exact quote. An excerpt can be re-read through granted history tools.
function packHistory(history,input){
 const fixed=history.filter(row=>row.kind);
 const prior=history.filter(row=>!row.kind);
 const fits=rows=>Buffer.byteLength(JSON.stringify([...rows,...fixed]))<=32000;
 const kept=fitHistory(prior,fits,20-fixed.length,({role,text,message_id,agent_id,agent_name})=>
   ({role,text,message_id,agent_id,agent_name,excerpt:true}));
 if(kept!==prior){
  input.history_compacted=true;
  input.history_omitted=(input.history_omitted||0)+prior.length-kept.length;
  history.splice(0,history.length,...kept,...fixed);
 }
 input.history_retained=kept.length;
 input.citation_context_sources=compactSources(history.flatMap(message=>message.citation_sources||[]));
}
const live=new Set(['queued','running','suspended']);
const excerpt=({record_id,version,quote,source_hash,coordinate})=>({record_id,version,quote,source_hash,coordinate});
const workspaceActions=new Map([
 ['tormie_agent_workspace_files_list','list'],['tormie_agent_workspace_file_read','read'],['tormie_agent_workspace_change_propose','propose']
]);
/** Human-sent remote conversations. No provider credential or local tool grant
 * crosses this ledger. A claimed execution is never automatically replayed. */
export class RemoteAgentChat {
 constructor({store,agents,hosts,runs,capabilities,now=()=>Date.now()}) {
  Object.assign(this,{store,agents,hosts,runs,capabilities,now});
  if(runs)runs.remoteChat=this;
  store.db.exec(`CREATE TABLE IF NOT EXISTS remote_chat_tasks (
   id TEXT PRIMARY KEY,user_id TEXT NOT NULL,session_hash TEXT NOT NULL,
   host_id TEXT NOT NULL,local_agent_id TEXT NOT NULL,revision INTEGER NOT NULL,
   agent_id TEXT NOT NULL,run_id TEXT NOT NULL UNIQUE,payload TEXT NOT NULL,
   status TEXT NOT NULL,lease_id TEXT,result_hash TEXT,stop_requested INTEGER NOT NULL DEFAULT 0,
   deadline_at INTEGER NOT NULL,created_at TEXT NOT NULL);
   CREATE INDEX IF NOT EXISTS remote_chat_host ON remote_chat_tasks(user_id,host_id,status);`);
 }
 stamp(){return new Date(this.now()).toISOString();}
 start(){if(!this.timer){this.timer=setInterval(()=>{try{this.reconcile();}catch{}},1000);this.timer.unref();}}
 close(){clearInterval(this.timer);this.timer=null;}
 binding(user,id){return typeof id==='string'?this.store.db.prepare('SELECT * FROM remote_agent_contacts WHERE user_id=? AND id=?').get(user,id):null;}
 list(user){
  const contacts=this.hosts.list(user).filter(item=>item.location==='mac');
  for(const item of contacts){
   this.store.db.prepare(`INSERT INTO remote_agent_contacts(id,user_id,installation_id,host_id,local_agent_id,name,kind) VALUES(?,?,?,?,?,?,?)
    ON CONFLICT(user_id,installation_id,local_agent_id) DO UPDATE SET name=excluded.name,host_id=excluded.host_id,kind=excluded.kind`).run(randomUUID(),user,item.installation_id||item.host_id,item.host_id,item.agent_id,item.name,item.kind);
  }
  return this.store.db.prepare('SELECT * FROM remote_agent_contacts WHERE user_id=? ORDER BY rowid').all(user).map(binding=>{
   const contact=contacts.find(item=>item.host_id===binding.host_id&&item.agent_id===binding.local_agent_id);
   const busy=this.hasHostWork(user,binding.host_id),status=contact?.chat_status||contact?.status||'offline';
   return {id:binding.id,name:contact?.name||binding.name,location:'mac',...(binding.kind?{kind:binding.kind}:{}),host_name:contact?.host_name||'Mac',status:status==='online'&&busy?'busy':status,last_seen_at:contact?.last_seen_at||null,...(contact?{chat_ready:contact.chat_ready,capabilities:contact.capabilities}:{})};
  });
 }
 hasHostWork(user,host){return !!this.store.db.prepare("SELECT 1 FROM remote_chat_tasks t JOIN collaboration_hosts h ON h.id=t.host_id WHERE t.user_id=? AND COALESCE(h.installation_id,h.id)=? AND (t.status IN ('queued','running') OR t.stop_requested=1)").get(user,this.hosts.installation(user,host));}
 contact(user,binding){const contact=this.hosts.list(user).find(item=>item.location==='mac'&&item.host_id===binding.host_id&&item.agent_id===binding.local_agent_id);return contact?{...contact,status:contact.chat_status||contact.status}:undefined;}
 send(user,session,input,origin,{defaultToPrimary=false,acceptWhileReplying=false,noteResearchScope}={}){
  this.store.privacy?.require(user,'ai_processing');
  this.hosts.session(user,session);
  const binding=this.binding(user,input.agent_id);if(!binding)fail(404,'not_found','Agent not found.');
  const contact=this.contact(user,binding);
  const activeChat=this.hasHostWork(user,binding.host_id);
  if(contact?.status==='unavailable'&&contact.chat_ready===false)fail(409,'remote_chat_unavailable','This Mac Agent is unavailable for shared Chat with its current setup. Review it on the Mac.');
  if(contact?.status!=='online' && !(acceptWhileReplying && activeChat && contact?.status==='busy'))fail(409,contact?.status==='busy'?'host_busy':'host_offline',contact?.status==='busy'?'This Mac Agent is busy. Try again when it finishes.':'Open Tormie on your Mac to send this message.');
  if((!acceptWhileReplying && activeChat)||this.hosts.hostWork(user,binding.host_id)||this.hosts.remoteSettings?.hasHostWork(user,binding.host_id))fail(409,'host_busy','This Mac is finishing another request.');
  if(acceptWhileReplying && this.store.db.prepare("SELECT count(*) AS count FROM remote_chat_tasks WHERE user_id=? AND status IN ('queued','running','suspended')").get(user).count >= (this.runs.config?.ai?.max_pending_per_user || 16))
   fail(429,'remote_chat_backlog_full','The Mac has too many active requests. Retry this message when some finish.',true);
  if(input.analyze_images===true)fail(400,'remote_text_only','Mac conversations currently accept text and quoted references.');
  if(typeof input.text!=='string'||Buffer.byteLength(input.text)>8000)fail(400,'invalid_message','Keep this Mac message within 8,000 bytes.');
  if(!Array.isArray(input.sources||[])||(input.sources||[]).some(ref=>!ref||typeof ref.quote!=='string'||ref.purpose==='attachment'))fail(400,'remote_quote_required','Select an explicit text quote for this Mac Agent.');
  const contexts=this.agents.contexts;
  const {conversation:owned,discussion_resolution}=Object.hasOwn(input,'card_context')
   ?contexts.resolveCard(user,input.agent_id,input.card_context,'card',input.text.trim().split('\n')[0].slice(0,80)||'Card discussion',input.sources)
   :{conversation:contexts.get(user,(defaultToPrimary||input.conversation_id
    ?this.agents.messageConversation(user,input.agent_id,input.conversation_id)
    :this.agents.conversation(user,input.agent_id)).id)};
  const state=contexts.state(user,owned.id);
  if(Object.hasOwn(input,'context_revision'))contexts.checkRevision(input.context_revision,state.revision);
  const sources=this.store.validateSources(user,contexts.sendSources(user,owned,input.sources||[])).map(ref=>{
   if(typeof ref.quote!=='string'||Buffer.byteLength(ref.quote)>16000)fail(400,'remote_quote_required','Select a bounded text quote for this Mac Agent.');
   return excerpt(ref);
  });
  if(sources.length>20||Buffer.byteLength(JSON.stringify(sources))>32000)fail(400,'invalid_sources','Select fewer quoted sources.');
  const conversation=owned;
  if(!acceptWhileReplying)this.agents.assertConversationIdle(user,conversation.id);
  const admitted={agent_id:input.agent_id,memory_manifest:[],workspace_history_authorized:true,...(this.capabilities?{capability_manifest:this.capabilities.resolve(user,input.agent_id)}:{}),context_revision:state.revision,context_anchor:state.anchor,selected_sources:state.sources,excluded_sources:state.excluded_sources,excluded_conversations:state.excluded_conversations,
   conversation_tool_grant:this.runs.conversationTools.snapshot(user,input.agent_id),daily_feedback_filter:conversation.is_primary===1};
  const pages=this.runs.library?.pages;
  if(!noteResearchScope&&admitted.capability_manifest?.mode!=='none'&&pages){
   const grant=pages.grant(user,input.agent_id);
   if(grant.mode!=='off')Object.assign(admitted,{page_access:grant.mode,page_generation:grant.generation});
  }
  const history=noteResearchScope?[]:this.history(user,conversation.id,null,admitted);
  if(noteResearchScope)Object.assign(admitted,{note_research:true,note_research_scope:noteResearchScope});
  const reply=input.reply_to_message_id?this.runs.conversationTools.evidence.reply(user,conversation.id,input.reply_to_message_id,undefined,admitted):null;
  if(input.reply_space_id){
   if(!reply||!pages?.allows(user,admitted,'read'))fail(403,'pages_denied','Enable read access for this Agent in Spaces.');
   const selected=pages.attachments(user,reply.target_id).find(item=>item.id===input.reply_space_id&&!item.deleted);
   if(!selected)fail(409,'space_unavailable','The selected Space is unavailable.');
   reply.evidence.reply_space_id=admitted.reply_space_id=selected.id;
  }
  if(reply){admitted.reply_to_message_id=reply.target_id;this.appendQuote(user,admitted,history,reply);}
  const message=this.store.insertMessage(user,{...input,conversation_id:conversation.id,sources},'user',reply);
  const id=randomUUID(),runID=randomUUID(),stamp=this.stamp();
  const payload={transport:'chat',conversation_mode:owned.is_primary?'main':state.anchor?'card':'conversation',
   ...(state.anchor?{anchor:state.anchor}:{}),prompt:message.text.trim()?message.text:'The user explicitly sent these exact note references. Respond to the selected versions.',sources,history};
  const admittedSources=[...sources,...history.flatMap(message=>message.sources||[])];
  const messageSequence=Number(this.store.db.prepare('SELECT rowid AS seq FROM messages WHERE id=? AND user_id=?').get(message.id,user).seq);
  const frozenTools=this.tools?.freeze(user,input.agent_id,admittedSources);
  const runInput={...admitted,...(input.writing_draft?{writing_draft:input.writing_draft}:{}),...(this.store.privacy?{privacy_disclosure_version:this.store.privacy.disclosure().version}:{}),capability_provenance_version:1,message_id:message.id,message_sequence:messageSequence,agent_id:input.agent_id,agent_name:contact.name||binding.name,remote_chat:true,...(acceptWhileReplying?{continuous_chat:true}:{}),remote_retry_safe:true,remote_task_id:id,sources,tool_session_hash:session,...(origin?{tool_origin:origin}:{}),...(frozenTools?{remote_tool_grant:frozenTools,...(frozenTools.capability_manifest?{capability_manifest:frozenTools.capability_manifest}:{})}:{})};
  const workspaceSelection=noteResearchScope?null:this.runs.freezeWorkspace(user,input.agent_id,owned,state,{purpose:'remote_chat',mac:true,journal:true});
  if(workspaceSelection)Object.assign(runInput,{workspace_selection:workspaceSelection,space_sources_authorized:true,workspace_source_ceiling:sources.map(excerpt)});
  this.store.db.prepare("INSERT INTO runs(id,user_id,conversation_id,kind,input,status,created_at,updated_at) VALUES(?,?,?,'conversation',?,'waiting_for_agent',?,?)").run(runID,user,conversation.id,JSON.stringify(runInput),stamp,stamp);
  this.store.db.prepare("INSERT INTO remote_chat_tasks(id,user_id,session_hash,host_id,local_agent_id,revision,agent_id,run_id,payload,status,deadline_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,'queued',?,?)").run(id,user,session,binding.host_id,binding.local_agent_id,contact.revision,input.agent_id,runID,JSON.stringify(payload),this.now()+300000,stamp);
  const run=this.runs.get(user,runID);this.store.event(user,'run',runID,run);return {conversation:owned,message,run,...(discussion_resolution?{discussion_resolution}:{})};
 }
 appendQuote(user,input,history,reply){
  const quoted=this.runs.conversationTools.evidence.message(user,reply.target_id);
  const saved=this.store.message(this.store.db.prepare('SELECT * FROM messages WHERE user_id=? AND id=?').get(user,quoted.id));
  const citation_sources=projectCitationSources({sources:reply.evidence.sources,input:{sources:messageCitationSources(saved)}})||[];
  history.push({role:quoted.role,text:replyExcerpt(quoted.text),kind:'referenced_message',message_id:quoted.id,sources:reply.evidence.sources.map(ref=>({...ref,quote:''})),citation_sources});
  packHistory(history,input);
  input.citation_context_sources=compactSources([...(input.citation_context_sources||[]),...citation_sources]);
  this.inherit(input,reply.evidence);
 }
 inherit(input,evidence){
  if(evidence.capability_evidence?.sources?.length){input.capability_evidence||={skills:[],tools:[],sources:[]};input.capability_evidence.sources=unique([...(input.capability_evidence.sources||[]),...evidence.capability_evidence.sources]);}
  input.context_sources=compactSources([...(input.context_sources||[]),...evidence.sources]);
  input.history_sources=compactSources([...(input.history_sources||[]),...evidence.sources]);
  input.memory_manifest=unique([...(input.memory_manifest||[]),...evidence.memory]);
  input.conversation_sources=unique([...(input.conversation_sources||[]),...evidence.history]);
  input.context_requires_space=!!input.context_requires_space||evidence.requiresSpace;
 }
 history(user,conversationID,run=null,admission=null){
  let messages;
  const input=run?JSON.parse(run.input):admission||{...this.agents.contexts.state(user,conversationID)};
  if(run){
   const scope=this.runs.historyScope(run,input);
   messages=this.store.db.prepare(scope.sql+'SELECT * FROM eligible WHERE id!=? ORDER BY causal_sequence DESC,role_rank DESC,sequence DESC LIMIT 20').all(...scope.args,input.message_id).reverse().map(row=>this.store.message(row));
  }else messages=this.store.listMessages(user,{conversation_id:conversationID,limit:20}).messages;
  const history=messages.flatMap(message=>{
   const evidence=this.runs.eligibleHistory({user_id:user,conversation_id:conversationID},input,message);
   if(!evidence)return [];
   const {role,text,agent_id,agent_name}=message,sources=compactSources([...(message.sources||[]),...evidence.sources]).map(ref=>({...ref,quote:(message.sources||[]).find(item=>item.record_id===ref.record_id&&item.version===ref.version&&item.coordinate===ref.coordinate)?.quote||''}));
   this.inherit(input,evidence);
   const quotes=[];
   for(const ref of sources){
    if(typeof ref.quote!=='string'||Buffer.byteLength(ref.quote)>16000)continue;
    try{quotes.push(excerpt(this.store.validateSources(user,[ref])[0]));}catch{/* A removed historical source grants no new context. */}
   }
   const citation_sources=projectCitationSources({sources:quotes,input:{sources:messageCitationSources(message)}})||[];
   return [{role,text,message_id:message.id,...(quotes.length?{sources:quotes}:{}),citation_sources,...(role==='assistant'?{agent_id:agent_id||null,agent_name:agent_name||'Assistant'}:{})}];
  });
  delete input.history_compacted;
  delete input.history_omitted;
  packHistory(history,input);
  if(run)this.store.db.prepare('UPDATE runs SET input=? WHERE user_id=? AND id=?').run(JSON.stringify(input),user,run.id);
  return history;
 }
 task(user,id){validateID(id);const row=this.store.db.prepare('SELECT * FROM remote_chat_tasks WHERE user_id=? AND id=?').get(user,id);if(!row)fail(404,'not_found','Mac chat request not found.');return row;}
 workspaceInvocation(user, session, hostID, input) {
  if(!this.workspace)fail(404,'workspace_unavailable','Agent workspaces are unavailable on this service.');
  if(Object.keys(input).some(key=>!['local_agent_id','agent_revision','chat_id','delegation_id','lease_id','revision'].includes(key))||
     input.chat_id&&input.delegation_id||!!input.lease_id!==!!(input.chat_id||input.delegation_id))
   fail(400,'invalid_workspace_invocation','Choose one verified Mac invocation.');
  const host=this.hosts.host(user,session,hostID), localID=validateID(input.local_agent_id);
  const local=JSON.parse(host.agents).find(item=>item.id===localID&&item.enabled&&item.revision===input.agent_revision);
  if(!local||this.hosts.hostView(host).status!=='online')fail(409,'remote_agent_changed','Refresh the enrolled Mac Agent before using workspace context.');
  this.list(user);
  const binding=this.store.db.prepare('SELECT * FROM remote_agent_contacts WHERE user_id=? AND host_id=? AND local_agent_id=?').get(user,hostID,localID);
  if(!binding)fail(404,'not_found','This Mac Agent is unavailable.');
  const current=this.workspace.current(user,binding.id,{paths:[],metadataOnly:true});
  if(!current)return null;
  this.store.privacy?.require(user,'ai_processing');
  let run, request={agent_id:binding.id,workspace_source_ceiling:[],space_sources_authorized:false};
  if(input.chat_id){
   const task=this.task(user,input.chat_id);
   if(task.host_id!==hostID||task.local_agent_id!==localID||task.agent_id!==binding.id||task.revision!==local.revision||task.stop_requested||
      !['running','suspended'].includes(task.status)||task.lease_id!==input.lease_id||this.now()>task.deadline_at)
    fail(403,'workspace_invocation_denied','This workspace context belongs to a different or expired execution.');
   this.valid(task);
   run=this.runs.owned(user,task.run_id);request=JSON.parse(run.input);
   if(!request.workspace_selection)return null;
  }else if(input.delegation_id){
   const task=this.hosts.ownedTask(user,validateID(input.delegation_id)),target=JSON.parse(task.target);
   if(target.host_id!==hostID||target.agent_id!==localID||target.revision!==local.revision||task.stop_requested||
      task.status!=='running'||task.lease_id!==input.lease_id||this.now()>task.deadline_at)
    fail(403,'workspace_invocation_denied','This workspace context belongs to a different or expired execution.');
   this.hosts.validateTask(task);
   const ceiling=JSON.parse(task.sources);
   request.workspace_source_ceiling=ceiling;
   request.space_sources_authorized=ceiling.length>0;
  }
  if(!request.workspace_selection){
   const revision=input.revision??current.revision;
   if(!Number.isSafeInteger(revision)||revision<1||revision>current.revision)
    fail(400,'invalid_workspace_revision','Choose the verified invocation revision.');
   request.workspace_selection={revision,purpose:input.delegation_id?'delegation':'mac_chat'};
  }
  return {binding,current,run,request};
 }
 workspaceForHost(user, session, hostID, input) {
  const invocation=this.workspaceInvocation(user,session,hostID,input);
  if(!invocation)return {enrolled:false};
  const {binding,current,run,request}=invocation;
  const workspace=this.runs.invocationWorkspace(user,request,6000);
  if(run&&workspace){
   request.workspace_manifest=workspace.manifest;request.workspace_admitted_budget=6000;
   if(workspace.identity?.name)request.agent_name=workspace.identity.name;
   request.context_requires_space=Boolean(workspace.instructions||workspace.data)||request.context_requires_space;
   request.space_references=compactSources([...(request.space_references||[]),...(workspace.manifest.source_refs||[])]);
   this.store.db.prepare('UPDATE runs SET input=? WHERE user_id=? AND id=?').run(JSON.stringify(request),user,run.id);
  }
  const manifest=request.capability_manifest??this.capabilities?.resolve(user,binding.id);
  return {enrolled:true,tools_available:!input.delegation_id&&manifest?.mode!=='none',allow_offline:input.chat_id||input.delegation_id?false:current.settings?.allow_offline===true,
   workspace:workspace&&{instructions:workspace.instructions,data:workspace.data,manifest:workspace.manifest,identity:workspace.identity}};
 }
 workspaceToolForHost(user,session,hostID,input){
  const {local_run_id,name,arguments:parameters,expected_proof,...invocationInput}=input;
  const localRun=validateID(local_run_id),action=workspaceActions.get(name);
  if(!action||!parameters||typeof parameters!=='object'||Array.isArray(parameters)||Object.hasOwn(parameters,'action')||
     expected_proof!==undefined&&(action==='propose'||typeof expected_proof!=='string'||!/^[0-9a-f]{64}$/u.test(expected_proof)))
   fail(400,'invalid_workspace_arguments','Choose a scoped workspace tool and bounded arguments.');
  // Delegated Mac tasks retain their original explicitly selected source scope.
  if(invocationInput.delegation_id)fail(403,'workspace_tools_unavailable','Workspace tools are unavailable for this delegated Mac run.');
  const invocation=this.workspaceInvocation(user,session,hostID,invocationInput);
  if(!invocation)fail(403,'workspace_tools_unavailable','The Mac Agent workspace is unavailable.');
  const {binding,run,request}=invocation;
  const {revision}=request.workspace_selection;
  if(invocationInput.revision!==revision)fail(409,'workspace_invocation_changed','Restart with the workspace selected for this run.');
  request.workspace_tools_authorized=true;
  request.capability_manifest??=this.capabilities?.resolve(user,binding.id);
  if(request.capability_manifest)this.capabilities?.assertCurrent(user,binding.id,request.capability_manifest);
  const row=run??{user_id:user,id:localRun};
  const broker=new RunWorkspaceTools(this.runs,row,request,undefined,{actorId:'mac:'+binding.id});
  const args={...parameters,action};
  if(expected_proof!==undefined)return {proof:broker.proof(broker.inspect(args,expected_proof))};
  const reads=request.workspace_tool_reads??=[];
  const previous=action!=='propose'&&reads.find(item=>JSON.stringify(item.arguments)===JSON.stringify(args));
  const result=previous?broker.inspect(args,previous.proof):broker.invoke(args);
  const proof=action==='propose'?undefined:broker.proof(result);
  if(run&&proof&&!previous){
   reads.push({arguments:args,proof,source_refs:result.source_refs||[]});
   request.context_requires_space=true;
   request.space_references=compactSources([...(request.space_references||[]),...(result.source_refs||[])]);
   this.store.db.prepare('UPDATE runs SET input=? WHERE user_id=? AND id=?').run(JSON.stringify(request),user,run.id);
  }
  return {result,...(proof?{proof}:{})};
 }
 authorizeWorkspaceProposal(user,agent,proposal){
  const binding=this.binding(user,agent);
  const host=binding&&this.store.db.prepare(`SELECT h.agents FROM collaboration_hosts h JOIN sessions s ON s.hash=h.session_hash
    AND s.user_id=h.user_id AND s.kind='session' WHERE h.user_id=? AND h.id=? AND h.revoked=0 AND s.expires_at>?`)
    .get(user,binding.host_id,this.stamp());
  if(proposal.actor!=='mac:'+agent||!Array.isArray(proposal.changes)||proposal.changes.some(change=>workspacePath(change?.path)==='BOOTSTRAP.md')||
     !host||!JSON.parse(host.agents).some(contact=>contact.id===binding.local_agent_id&&contact.enabled)||
     !this.workspace?.current(user,agent,{paths:[],metadataOnly:true})||this.capabilities?.resolve(user,agent)?.mode==='none')
   fail(409,'workspace_proposal_origin_unavailable','The Mac Agent proposal origin is unavailable.');
 }
 valid(row,{review=false}={}){
  this.hosts.session(row.user_id,row.session_hash);
  const contact=this.contact(row.user_id,{host_id:row.host_id,local_agent_id:row.local_agent_id});
  if(review){
   const host=this.store.db.prepare('SELECT * FROM collaboration_hosts WHERE user_id=? AND id=? AND revoked=0').get(row.user_id,row.host_id);
   if(!host||!JSON.parse(host.agents).some(a=>a.id===row.local_agent_id&&a.enabled&&a.revision===row.revision))fail(409,'remote_agent_changed','The original Mac Agent changed.');
   this.hosts.session(row.user_id,host.session_hash);
  }
  if(!contact||(!review&&!['online','busy'].includes(contact.status))||contact.revision!==row.revision)fail(409,'remote_agent_changed','This Mac Agent is offline or its setup changed.');
  const payload=JSON.parse(row.payload),run=this.runs.owned(row.user_id,row.run_id);
  this.store.privacy?.requireRun(row.user_id,JSON.parse(run.input));
  this.runs.sources(run,JSON.parse(run.input));
  this.store.validateSources(row.user_id,payload.sources);
  for(const message of payload.history)this.store.validateSources(row.user_id,message.sources||[]);
 }
 retry(user,previous,input){
  const original=this.task(user,input.remote_task_id);
  if(original.run_id!==previous.id||original.lease_id||!['failed','cancelled'].includes(original.status))
   fail(409,'run_retry_unavailable','The original Mac request may have already started.');
  const contact=this.contact(user,original);
  if(contact?.status!=='online'||contact.revision!==original.revision)
   fail(409,'remote_agent_changed','Open the same Agent on its Mac to retry this reply.');
  if(this.hasHostWork(user,original.host_id)||this.hosts.hostWork(user,original.host_id)||this.hosts.remoteSettings?.hasHostWork(user,original.host_id))
   fail(409,'host_busy','This Mac is finishing another request.');
  this.valid(original);
  const id=randomUUID(),runID=randomUUID(),stamp=this.stamp();
  const frozen={...input,remote_task_id:id,retry_of:previous.id};
  this.store.db.prepare("INSERT INTO runs(id,user_id,conversation_id,kind,input,status,created_at,updated_at) VALUES(?,?,?,'conversation',?,'waiting_for_agent',?,?)")
   .run(runID,user,previous.conversation_id,JSON.stringify(frozen),stamp,stamp);
  this.store.db.prepare("INSERT INTO remote_chat_tasks(id,user_id,session_hash,host_id,local_agent_id,revision,agent_id,run_id,payload,status,deadline_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,'queued',?,?)")
   .run(id,user,original.session_hash,original.host_id,original.local_agent_id,original.revision,original.agent_id,runID,original.payload,this.now()+300000,stamp);
  const result=this.runs.get(user,runID);this.store.event(user,'run',runID,result);return result;
 }
 failTask(row,uncertain,message){
  this.store.db.prepare('UPDATE remote_chat_tasks SET status=?,stop_requested=? WHERE id=?').run(uncertain?'uncertain':'failed',uncertain?1:0,row.id);
  this.tools?.closeTask(row.user_id,row.id);
  const error={code:uncertain?'remote_outcome_uncertain':'remote_agent_unavailable',message,retryable:!uncertain};
  this.store.db.prepare("UPDATE runs SET status='failed',error=?,updated_at=? WHERE id=? AND status IN ('waiting_for_agent','awaiting_approval','running')").run(JSON.stringify(error),this.stamp(),row.run_id);
  this.store.event(row.user_id,'run',row.run_id,this.runs.get(row.user_id,row.run_id));
 }
 reconcile(){
  let released=false;
  this.store.transaction(()=>{
   for(const row of this.store.db.prepare("SELECT * FROM remote_chat_tasks WHERE status IN ('queued','running','suspended')").all()){
    const run=this.runs.owned(row.user_id,row.run_id);
    if(run.status==='cancelled'){
     this.tools?.closeTask(row.user_id,row.id);
     this.store.db.prepare("UPDATE remote_chat_tasks SET status='cancelled',stop_requested=? WHERE id=?").run(row.lease_id?1:0,row.id);released=true;continue;
    }
    if(row.status==='suspended'){
     const call=this.tools?.pending(row.user_id,row.id);
     try{
      if(!call||this.now()>=call.approval_deadline)throw Error('expired');
      this.tools.task(row.user_id,row.id,{review:true});
     }catch{
      this.failTask(row,false,'This review expired or access changed. Nothing was dispatched. Review the action again.');released=true;
     }
     continue;
    }
    try{if(this.now()>row.deadline_at)throw Error('expired');this.valid(row);}
    catch{this.failTask(row,!!row.lease_id,row.lease_id?'The Mac reply could not be confirmed. Inspect its local outcome before asking again.':'The Mac became unavailable before this message could run.');released=true;}
   }
  });
  if(released)this.runs.wake();
 }
 cancelIDs(user,host){return this.store.db.prepare('SELECT t.id FROM remote_chat_tasks t JOIN collaboration_hosts h ON h.id=t.host_id WHERE t.user_id=? AND COALESCE(h.installation_id,h.id)=? AND t.stop_requested=1').all(user,this.hosts.installation(user,host)).map(row=>row.id);}
 claim(user,session,host){
  this.hosts.host(user,session,host);this.reconcile();
  if(this.hosts.remoteSettings?.hasHostWork(user,host))return {task:null};
  return this.store.transaction(()=>{
   if(this.hosts.hostWork(user,host))return {task:null};
   if(this.store.db.prepare("SELECT 1 FROM remote_chat_tasks t JOIN collaboration_hosts h ON h.id=t.host_id WHERE t.user_id=? AND COALESCE(h.installation_id,h.id)=? AND (t.status='running' OR t.stop_requested=1)").get(user,this.hosts.installation(user,host)))return {task:null};
   const row=this.store.db.prepare("SELECT t.* FROM remote_chat_tasks t JOIN runs r ON r.id=t.run_id WHERE t.user_id=? AND t.host_id=? AND t.status='queued' ORDER BY r.rowid LIMIT 1").get(user,host);
   if(!row)return {task:null};this.valid(row);
   const run=this.runs.owned(user,row.run_id);
   if(this.store.db.prepare("SELECT 1 FROM runs WHERE user_id=? AND conversation_id=? AND id!=? AND (status IN ('running','awaiting_approval') OR (status IN ('pending','waiting_for_agent') AND rowid<(SELECT rowid FROM runs WHERE id=?))) LIMIT 1").get(user,run.conversation_id,run.id,run.id))return {task:null};
   const input=JSON.parse(run.input);
   if(!input.note_research_scope&&Number.isSafeInteger(input.message_sequence)&&(input.continuous_chat||this.agents.isSharedConversation(user,run.conversation_id))){
    const history=this.history(user,run.conversation_id,run);
    if(input.reply_to_message_id){
     const admitted=JSON.parse(this.runs.owned(user,run.id).input);
     const reply=this.runs.conversationTools.evidence.reply(user,run.conversation_id,input.reply_to_message_id,undefined,admitted);
     this.appendQuote(user,admitted,history,reply);
     this.store.db.prepare('UPDATE runs SET input=? WHERE id=? AND user_id=?').run(JSON.stringify(admitted),run.id,user);
    }
    row.payload=JSON.stringify({...JSON.parse(row.payload),history});
    this.store.db.prepare('UPDATE remote_chat_tasks SET payload=? WHERE id=? AND user_id=?').run(row.payload,row.id,user);
   }
   const lease=randomUUID();
   this.store.db.prepare("UPDATE remote_chat_tasks SET status='running',lease_id=? WHERE id=? AND status='queued'").run(lease,row.id);
   this.store.db.prepare("UPDATE runs SET input=json_set(input,'$.remote_retry_safe',json('false')) WHERE user_id=? AND id=?").run(user,run.id);
   const frozen=JSON.parse(this.runs.owned(user,row.run_id).input);
   const payload=JSON.parse(row.payload);
   if(frozen.writing_draft){
    const excerpt=quotedWritingDraft(frozen.writing_draft,6000);
    payload.history.push({role:'user',kind:'writing_draft',text:excerpt});
    packHistory(payload.history,frozen);
    this.store.db.prepare('UPDATE runs SET input=? WHERE id=? AND user_id=?').run(JSON.stringify(frozen),run.id,user);
   }
   return {task:{id:row.id,...(frozen.remote_tool_grant?{agent_id:row.agent_id,review_recovery:true}:{}),...(frozen.workspace_selection?{workspace_required:true}:{}),local_agent_id:row.local_agent_id,agent_revision:row.revision,lease_id:lease,deadline_at:row.deadline_at,...payload,conversation_id:run.conversation_id}};
  });
 }
 renew(user,host,leases){
  if(!Array.isArray(leases))return;
  const now=this.now();
  const renew=this.store.db.prepare(`UPDATE remote_chat_tasks SET deadline_at=?
    WHERE id=? AND user_id=? AND host_id=? AND lease_id=? AND stop_requested=0
    AND status IN ('running','suspended') AND deadline_at>=?`);
  for(const lease of leases){
    if(typeof lease?.id==='string' && typeof lease.lease_id==='string')
      renew.run(now+300000,lease.id,user,host,lease.lease_id,now);
  }
 }
 complete(user,session,host,id,payload,reviewRuntime){
  this.hosts.host(user,session,host);const row=this.task(user,id);
  if(this.hosts.installation(user,row.host_id)!==this.hosts.installation(user,host))fail(404,'not_found','This request belongs to another Mac.');
  if(!row.lease_id||row.lease_id!==payload?.lease_id)fail(409,'task_lease_mismatch','This request belongs to another execution lease.');
  if(reviewRuntime!==undefined&&(!reviewRuntime||reviewRuntime!==row.runtime_id||row.host_id!==host))
   fail(409,'remote_runtime_mismatch','This review belongs to a different Mac runtime.');
  const result=this.hosts.outcome(payload),hash=sha(JSON.stringify(result));
  if(row.result_hash){if(row.result_hash!==hash)fail(409,'task_outcome_conflict','A different outcome was already confirmed.');return {id,status:row.status};}
  this.reconcile();const current=this.task(user,id);
  const receipt=this.store.transaction(()=>{
   if(!live.has(current.status)){
    this.store.db.prepare('UPDATE remote_chat_tasks SET stop_requested=0,result_hash=? WHERE id=?').run(hash,id);return {id,status:current.status};
   }
   const run=this.runs.owned(user,row.run_id);
   const frozen=JSON.parse(run.input);
   if(reviewRuntime&&['failed','uncertain'].includes(result.status)){
    // Keep an undispatched proposal separate from the terminated model.
    // Re-reading this result polls only the original call, even after restart.
    if(current.status==='suspended'){
     try{
      const review=this.tools.recovery(current,reviewRuntime);
      if(review){
       const call=this.tools.pending(user,id);
       if(!frozen.remote_review_id){
        frozen.remote_review_id=call.approval_id;
        this.store.db.prepare('UPDATE runs SET input=? WHERE user_id=? AND id=?').run(JSON.stringify(frozen),user,run.id);
       }
       if(frozen.remote_review_id===call.approval_id)return review;
      }
     }catch(error){
      if(![403,409,410].includes(error.status))throw error;
      result.status='failed';result.error='Access changed before this action was dispatched. Review it again.';
     }
    }else{
     const request=frozen.tool_state?.requests?.find(item=>item.id===frozen.remote_review_id);
     const saved=request&&this.store.db.prepare('SELECT * FROM remote_agent_tool_calls WHERE user_id=? AND task_id=? AND approval_id=?').get(user,id,request.id);
     if(saved?.status==='complete'&&request.status==='complete'&&!request.evidence_withheld&&saved.decision){
       result.status='complete';
       result.text='The action completed. The Agent stopped before it could finish its reply. See the confirmed result below.';
     }else if(saved?.status==='denied')result.status='cancelled';
     else if(!frozen.remote_review_id){
      // A standalone Space write commits before the model composes its reply.
      // Deliver the saved card only for a confirmed final write. Never infer
      // the outcome of a later tool or an interrupted external dispatch.
      const last=frozen.tool_state?.requests?.at(-1);
      if(last?.connection_id==='library-spaces'&&last.status==='complete'&&
        ['tormie_page_create','tormie_page_update','tormie_page_restore','tormie_page_rollback'].includes(last.tool)){
       const final=this.store.db.prepare('SELECT * FROM remote_agent_tool_calls WHERE user_id=? AND task_id=? ORDER BY rowid DESC LIMIT 1').get(user,id);
       if(final?.approval_id===last.id&&final.status==='complete'&&final.name===last.tool&&
          this.runs.library?.pages?.allows(user,frozen,last.tool.slice('tormie_page_'.length))){
        result.status='complete';
        result.text='The Space was saved. The Agent stopped before finishing its reply. Check the saved version below.';
       }
      }
     }
    }
   }
   const missingWorkspace=result.status==='complete'&&frozen.workspace_selection&&!frozen.workspace_manifest;
   const confirmedStatus=missingWorkspace?'failed':result.status;
   if(confirmedStatus==='complete'){
    let sources=JSON.parse(row.payload).sources,reply=result.text;
    if(this.tools&&frozen.remote_tool_grant){
      sources=this.tools.finalSources(user,id);const grounding=this.tools.finalGrounding(user,id);frozen.note_grounding_receipt=grounding;
      if(frozen.note_research&&!sources.length&&!grounding.external_results&&!grounding.metadata_results&&!grounding.setup_metadata&&!grounding.tool_errors&&!grounding.history_results&&grounding.state!=='conversation_only')reply=grounding.state==='empty'?"I couldn't find supporting notes for this question. Try another date or wording, or select a note.":'No notes were available for this search.';
    }
    this.store.insertAssistantResult(user, {
      conversation_id: run.conversation_id, text: reply, sources, agent_id: row.agent_id, agent_name: frozen.agent_name || 'Assistant'
    }, messageID => {
      this.store.db.prepare("UPDATE runs SET status='complete',message_id=?,partial_text=?,input=?,updated_at=? WHERE id=?")
        .run(messageID, reply, JSON.stringify(frozen), this.stamp(), run.id);
      this.runs.library?.pages?.attach(user,messageID,frozen.tool_state?.page_actions);
      this.runs.appendWorkspaceJournal(run, frozen, messageID, reply, sources);
      if (frozen.workspace_journal_status) this.store.db.prepare('UPDATE runs SET input=? WHERE id=? AND user_id=?').run(JSON.stringify(frozen), run.id, user);
    });
   }else{
    this.tools?.closeTask(user,id);
    const status=confirmedStatus==='cancelled'?'cancelled':'failed';
    const error=status==='failed'?JSON.stringify({code:missingWorkspace?'workspace_context_required':confirmedStatus==='uncertain'?'remote_outcome_uncertain':'remote_agent_failed',
      message:missingWorkspace?'Update Tormie on this Mac before using the Agent workspace.':result.error||'The Mac Agent could not finish this reply.',retryable:false}):null;
    this.store.db.prepare('UPDATE runs SET status=?,error=?,updated_at=? WHERE id=?').run(status,error,this.stamp(),run.id);
   }
   this.store.db.prepare('UPDATE remote_chat_tasks SET status=?,result_hash=?,stop_requested=0 WHERE id=?').run(confirmedStatus,hash,id);
   this.store.event(user,'run',run.id,this.runs.get(user,run.id));return {id,status:confirmedStatus};
  });
  this.runs.wake();
  return receipt;
 }
}
