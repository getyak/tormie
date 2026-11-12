import {fail,sha} from './store.mjs';
import {cardToolDefinitions} from './card-tools.mjs';
import {agentToolDefinitions} from './agent-collaboration.mjs';

const object=value=>value&&typeof value==='object'&&!Array.isArray(value);
const readNames=new Set(['tormie_notes_search','tormie_notes_list','tormie_notes_read','tormie_notes_on_date','tormie_notes_terms','tormie_notes_related','tormie_groups_preview','tormie_context_build','tormie_eval']);
const canonical=value=>Array.isArray(value)?value.map(canonical):object(value)?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
const identity=ref=>`${ref.record_id}:${ref.version}:${ref.coordinate||'original_text'}`;
function references(value,result=[]){
 if(Array.isArray(value))for(const item of value)references(item,result);
 else if(object(value)){
  const ref=object(value.ref)?value.ref:value;
  if(typeof ref.record_id==='string'&&Number.isSafeInteger(ref.version))result.push({record_id:ref.record_id,version:ref.version,...(ref.source_hash?{source_hash:ref.source_hash}:{}),...(ref.coordinate?{coordinate:ref.coordinate}:{}),quote:typeof value.quote==='string'?value.quote:typeof value.text==='string'?value.text:typeof value.preview==='string'?value.preview:''});
  for(const [key,item]of Object.entries(value))if(key!=='ref'&&item&&typeof item==='object')references(item,result);
 }
 return result;
}

/** A task-bound read broker. The authenticated Mac transports requests; neither
 * its login nor any local file, MCP or Skill authority enters Agent input. */
export class RemoteAgentTools{
 constructor({store,remoteChat,cardTools,agentTools,runs}){
  Object.assign(this,{store,remoteChat,cardTools,agentTools,runs});
  store.db.exec(`CREATE TABLE IF NOT EXISTS remote_agent_tool_calls(
   user_id TEXT NOT NULL,task_id TEXT NOT NULL,call_id TEXT NOT NULL,name TEXT NOT NULL,
   input_hash TEXT NOT NULL,status TEXT NOT NULL,result TEXT,created_at TEXT NOT NULL,
   PRIMARY KEY(user_id,task_id,call_id));`);
 }
 freeze(user,agentID,sources=[]){return this.cardTools.snapshot(user,agentID,{sources});}
 task(user,id){
  const row=this.remoteChat.task(user,id),run=this.runs.owned(user,row.run_id),input=JSON.parse(run.input);
  if(row.status!=='running'||row.stop_requested||!['waiting_for_agent','running'].includes(run.status)||input.remote_chat!==true||input.agent_id!==row.agent_id||this.remoteChat.now()>row.deadline_at)fail(409,'remote_tool_task_closed','This conversation no longer accepts tool work.');
  this.remoteChat.valid(row);
  const grant=input.remote_tool_grant;
  if(!grant)fail(409,'remote_tool_grant_missing','This request predates scoped note access. Send a new message.');
  this.cardTools.currentPolicy(user,row.agent_id,grant);
  return {row,run,input,grant};
 }
 authorize(user,session,hostID,id,payload,fields){
  const host=this.remoteChat.hosts.host(user,session,hostID),context=this.task(user,id);
  if(context.row.host_id!==hostID||host.session_hash!==session)fail(403,'remote_tool_host_mismatch','This conversation belongs to another Mac binding.');
  if(!object(payload)||!context.row.lease_id||payload.lease_id!==context.row.lease_id)fail(409,'task_lease_mismatch','This conversation belongs to another execution lease.');
  if(Object.keys(payload).some(key=>!fields.includes(key)))fail(400,'invalid_remote_tool','Use the exact scoped tool request fields.');
  this.evidence(context);return context;
 }
 evidence(context){
  const {row,grant}=context,payload=JSON.parse(row.payload),refs=references([payload.sources,...(payload.history||[]).map(message=>message.sources||[])]),calls=this.store.db.prepare("SELECT result,name FROM remote_agent_tool_calls WHERE user_id=? AND task_id=? AND status='complete' ORDER BY created_at,rowid").all(row.user_id,row.id);
  for(const call of calls){const value=JSON.parse(call.result);if(readNames.has(call.name)){this.cardTools.validateEvidence(row.user_id,row.agent_id,grant,value);refs.push(...references(value));}}
  const unique=new Map();for(const ref of refs){const previous=unique.get(identity(ref));if(!previous||ref.quote.length>previous.quote.length)unique.set(identity(ref),ref);}
  if(unique.size>100)fail(413,'remote_evidence_limit','This turn reached its exact-source budget. Start a new bounded question.');
  for(const ref of unique.values()){
   const checked=this.store.validateSources(row.user_id,[ref])[0];if(ref.source_hash&&checked.source_hash!==ref.source_hash)fail(409,'source_hash_mismatch','The inspected source version changed.');
  }
  this.runs.requireAllowed(context.input,[...unique.values()],context.input.conversation_sources);
  return {refs:[...unique.values()],retrieved:calls.some(call=>readNames.has(call.name))};
 }
 discover(user,session,hostID,id,payload){
  const context=this.authorize(user,session,hostID,id,payload,['lease_id']),{row,grant}=context;
  const tools=[];
  for(const definition of cardToolDefinitions){if(!readNames.has(definition.name))continue;try{const policy=this.cardTools.toolPolicy(user,row.agent_id,definition.name,grant);tools.push({...definition,generation:policy.generation,schema_hash:policy.schema_hash});}catch(error){if(error.code!=='card_tool_denied')throw error;}}
  tools.push(agentToolDefinitions.find(item=>item.name==='tormie_agents_list'));
  const evidence=this.evidence(context);
  return {tools,protocol:'tormie_tool_round_v1',limits:{max_calls:12,max_rounds:6,reply_sources:20},grounding:{checked_sources:evidence.refs.length,retrieved:evidence.retrieved,needs_retrieval:evidence.refs.length===0&&!evidence.retrieved&&tools.some(tool=>readNames.has(tool.name)),no_evidence:evidence.refs.length===0,reply_omitted_sources:Math.max(0,evidence.refs.length-20)},unavailable_actions:[{name:'tormie_collection_save',reason:'Remote collection saves require an exact-action review which this conversation adapter does not provide.'},{name:'tormie_agent_delegate',reason:'Remote delegation requires explicit target/action approval; same-Mac delegation would also wait on its own execution slot.'}],evidence_refs:evidence.refs.slice(0,20).map(({quote,...ref})=>ref)};
 }
 async invoke(user,session,hostID,id,payload){
  let context=this.authorize(user,session,hostID,id,payload,['lease_id','call_id','name','arguments']);
  const {row,grant}=context;
  if(typeof payload.call_id!=='string'||!/^[A-Za-z0-9_-]{1,100}$/.test(payload.call_id)||typeof payload.name!=='string'||!object(payload.arguments)||Buffer.byteLength(JSON.stringify(payload.arguments))>24000)fail(400,'invalid_remote_tool','Use a bounded call identity, tool name and argument object.');
  if(!readNames.has(payload.name)&&payload.name!=='tormie_agents_list')fail(403,'remote_tool_denied','This remote conversation has no authority for that action.');
  const hash=sha(JSON.stringify(canonical({name:payload.name,arguments:payload.arguments}))),prior=this.store.db.prepare('SELECT * FROM remote_agent_tool_calls WHERE user_id=? AND task_id=? AND call_id=?').get(user,id,payload.call_id);
  if(prior){if(prior.input_hash!==hash)fail(409,'remote_tool_call_conflict','This call identity already belongs to different arguments.');if(prior.status!=='complete')fail(409,'remote_tool_call_uncertain','This call did not produce a reusable confirmed result.');return {result:JSON.parse(prior.result),evidence_refs:this.evidence(context).refs.slice(0,20).map(({quote,...ref})=>ref)};}
  if(this.store.db.prepare('SELECT count(*) n FROM remote_agent_tool_calls WHERE user_id=? AND task_id=?').get(user,id).n>=12)fail(429,'remote_tool_limit','This conversation reached its bounded tool-call limit.');
  if(payload.name==='tormie_agents_list'&&Object.keys(payload.arguments).length)fail(400,'invalid_remote_tool','Agent discovery takes no arguments.');
  const policy=payload.name==='tormie_agents_list'?null:this.cardTools.toolPolicy(user,row.agent_id,payload.name,grant);
  if(readNames.has(payload.name))this.runs.requireAllowed(context.input,this.cardTools.retainedSources(user,payload.arguments),context.input.conversation_sources);
  this.store.db.prepare("INSERT INTO remote_agent_tool_calls VALUES(?,?,?,?,?,'executing',NULL,?)").run(user,id,payload.call_id,payload.name,hash,new Date().toISOString());
  try{
   const result=payload.name==='tormie_agents_list'?{agents:this.agentTools.list(user,row.agent_id)}:await this.cardTools.invokeTool({user,agent:row.agent_id,name:payload.name,arguments:payload.arguments,frozen:grant,expected_generation:policy.generation,expected_schema_hash:policy.schema_hash,key:'remote:'+id+':'+payload.call_id,runId:row.run_id,approved:false});
   context=this.authorize(user,session,hostID,id,payload,['lease_id','call_id','name','arguments']);
   if(readNames.has(payload.name)){this.cardTools.validateEvidence(user,row.agent_id,grant,result);this.runs.requireAllowed(context.input,references(result),context.input.conversation_sources);}
   if(Buffer.byteLength(JSON.stringify(result))>24000)fail(413,'remote_tool_result_limit','This tool result exceeds the remote handoff budget. Narrow the request.');
   if(new Set([...this.evidence(context).refs,...references(result)].map(identity)).size>100)fail(413,'remote_evidence_limit','This turn reached its exact-source budget.');
   this.store.db.prepare("UPDATE remote_agent_tool_calls SET status='complete',result=? WHERE user_id=? AND task_id=? AND call_id=?").run(JSON.stringify(result),user,id,payload.call_id);
   return {result,evidence_refs:this.evidence(context).refs.slice(0,20).map(({quote,...ref})=>ref)};
  }catch(error){this.store.db.prepare("UPDATE remote_agent_tool_calls SET status='failed' WHERE user_id=? AND task_id=? AND call_id=? AND status='executing'").run(user,id,payload.call_id);throw error;}
 }
 finalSources(user,id){const context=this.task(user,id),evidence=this.evidence(context);if(!evidence.refs.length&&!evidence.retrieved&&context.grant.enabled&&context.grant.tools.some(name=>readNames.has(name)))fail(409,'remote_grounding_required','Retrieve relevant notes or confirm an empty result before returning this answer.');return evidence.refs.slice(0,20);}
 finalGrounding(user,id){const context=this.task(user,id),evidence=this.evidence(context),enabled=context.grant.enabled&&context.grant.tools.some(name=>readNames.has(name));return {state:evidence.refs.length?'verified_sources':evidence.retrieved?'empty':enabled?'required':'unavailable',checked_sources:evidence.refs.length,retrieved:evidence.retrieved,reply_omitted_sources:Math.max(0,evidence.refs.length-20)};}
}
