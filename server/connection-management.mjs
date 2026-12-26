import {randomUUID} from 'node:crypto';
import {connectionReviewPage} from './connection-management-page.mjs';
import {fail,sha,validateID} from './store.mjs';
import {canonicalJSON} from './connection-catalog.mjs';
import {emailReviewDigest} from './gmail.mjs';

const object=value=>value&&typeof value==='object'&&!Array.isArray(value);
const stamp=()=>new Date().toISOString();
// Created only after a service-owned management call. It proves metadata, not
// a note citation, connection grant or successful external action.
export function connectionManagementReceipt(name,call_id,args,result){
 return {name,call_id,arguments:structuredClone(args),discovery_only:true,result_hash:sha(canonicalJSON(result)),...(result?.request?.id?{request_id:result.request.id}:{})};
}
import {connectionManagementDefinitions,connectionManagementNames} from '../packages/capabilities/connection-management.mjs';
export {connectionManagementDefinitions,connectionManagementNames};
const requestKey=value=>{if(typeof value!=='string'||!/^[\x21-\x7e]{1,200}$/.test(value))fail(400,'idempotency_key_required','Provide a stable request key.');return value;};
const fields=(input,allowed)=>{if(!object(input)||Object.keys(input).some(key=>!allowed.includes(key)))fail(400,'invalid_connection_request','Use the exact connection request fields.');};

/** Discovery and proposals carry no execution authority. Only an active
 * interactive owner may call the existing connection creation/call executor. */
export class ConnectionManagement{
 constructor({store,agents,connections,capabilities,config}){
  Object.assign(this,{store,agents,connections,capabilities,config});this.active=new Set();
  store.db.exec(`CREATE TABLE IF NOT EXISTS connection_setup_requests(
   id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),agent_id TEXT NOT NULL,
   kind TEXT NOT NULL,payload TEXT NOT NULL,requester_hash TEXT NOT NULL,requester_name TEXT NOT NULL,
   origin TEXT NOT NULL,status TEXT NOT NULL,revision INTEGER NOT NULL DEFAULT 0,
   connection_id TEXT,prepared_call_id TEXT,reviewer_hash TEXT,grant_input_hash TEXT,created_at TEXT NOT NULL,
   expires_at TEXT NOT NULL,request_key TEXT NOT NULL,input_hash TEXT NOT NULL,
   UNIQUE(user_id,requester_hash,request_key));`);
  if(!store.db.prepare('PRAGMA table_info(connection_setup_requests)').all().some(column=>column.name==='grant_input_hash'))store.db.exec('ALTER TABLE connection_setup_requests ADD COLUMN grant_input_hash TEXT');
  // Capability saving owns its own transaction. Recover a receipt committed
  // immediately before a process interruption, without granting anything again.
  store.db.exec("UPDATE connection_setup_requests SET status='complete',revision=revision+1 WHERE status='connection_created' AND grant_input_hash IS NOT NULL AND EXISTS(SELECT 1 FROM receipts WHERE receipts.user_id=connection_setup_requests.user_id AND receipts.route='capabilities:agent:'||connection_setup_requests.agent_id AND receipts.key='management-grant:'||connection_setup_requests.id)");
 }
 session(session,human=false){
  if(!session?.hash||!this.store.db.prepare('SELECT 1 FROM sessions WHERE hash=? AND user_id=? AND expires_at>?').get(session.hash,session.user_id,stamp()))fail(401,'session_expired','Sign in again.');
  if(human&&session.kind!=='session')fail(403,'session_required','The account owner must review this in a signed-in browser.');
 }
 requireScope(session,scope){this.session(session);if(session.kind==='api'&&!session.scopes.includes(scope))fail(403,'scope_denied','This token does not permit connection management.');}
 agent(user,id){const agent=this.agents.resolve(user,id);if(this.capabilities.resolve(user,id).mode==='none')fail(403,'tools_unavailable','This Agent is configured for conversation only.');return agent;}
 metadataEvidence(user,agent,sessionHash,manifest,receipts){
  if(!Array.isArray(receipts)||receipts.length>24)fail(409,'connection_metadata_changed','The connection metadata receipt is invalid.');
  const session=this.store.db.prepare('SELECT * FROM sessions WHERE user_id=? AND hash=?').get(user,sessionHash||'');this.session(session,true);
  this.agent(user,agent);if(manifest)this.capabilities.assertCurrent(user,agent,manifest);
  const calls=new Set();
  for(const receipt of receipts){
   fields(receipt,['name','call_id','arguments','discovery_only','result_hash','request_id']);
   if(!connectionManagementNames.has(receipt.name)||receipt.discovery_only!==true||typeof receipt.call_id!=='string'||!receipt.call_id||receipt.call_id.length>200||calls.has(receipt.call_id)||!object(receipt.arguments)||Buffer.byteLength(canonicalJSON(receipt.arguments))>32768||!/^[a-f0-9]{64}$/.test(receipt.result_hash||''))fail(409,'connection_metadata_changed','The connection metadata receipt is invalid.');
   calls.add(receipt.call_id);let current;
   if(receipt.name==='tormie_connections_catalog'){fields(receipt.arguments,[]);current=this.catalog();}
   else if(receipt.name==='tormie_connections_list')current=this.list(user,agent,receipt.arguments);
   else{
    const row=this.owned(user,receipt.request_id);if(row.agent_id!==agent)fail(409,'connection_metadata_changed','The connection request belongs to another Agent.');
    this.requester(row);current={request:this.view(row)};
   }
   if(sha(canonicalJSON(current))!==receipt.result_hash)fail(409,'connection_metadata_changed','The connection metadata changed before this reply completed.');
  }
  return receipts.length;
 }
 owned(user,id){const row=this.store.db.prepare('SELECT * FROM connection_setup_requests WHERE user_id=? AND id=?').get(user,validateID(id));if(!row)fail(404,'not_found','Connection request not found.');return row;}
 requester(row){if(!this.store.db.prepare('SELECT 1 FROM sessions WHERE user_id=? AND hash=? AND expires_at>?').get(row.user_id,row.requester_hash,stamp()))fail(409,'connection_request_revoked','The requesting session or API token ended. Submit a new request.');}
 catalog(){return {presets:this.connections.accountPresets(),custom:{supported:true,auth_types:['none','bearer','oauth'],requires_human_review:true}};}
 list(user,agent,input={}){
  fields(input,['query','connection_id','offset','limit']);const {query='',offset=0,limit=10}=input;
  if(typeof query!=='string'||query.length>200||!Number.isSafeInteger(offset)||offset<0||offset>10000||!Number.isSafeInteger(limit)||limit<1||limit>20)fail(400,'invalid_connection_query','Use a bounded tool query and page.');
  if(input.connection_id)validateID(input.connection_id);
  this.agent(user,agent);const manifest=this.capabilities.resolve(user,agent);
  const catalog=this.capabilities.catalog(user).filter(c=>(c.kind==='mcp'||c.kind==='gmail')&&(!input.connection_id||c.id===input.connection_id));
  const counts={};
  for(const c of catalog)counts[c.status]=(counts[c.status]||0)+1;
  const matches=catalog.flatMap(c=>c.tools.filter(t=>(c.name+' '+t.name+' '+(t.description||'')).toLowerCase().includes(query.toLowerCase())).map(t=>({c,t})));
  let size=0,consumed=0;const page=[];
  for(const {c,t} of matches.slice(offset,offset+limit)){
   const selected=manifest.connections.find(item=>item.id===c.id&&item.status==='connected')?.tools.some(tool=>tool.name===t.name&&tool.schemaHash===t.schemaHash)===true;
   const tool={name:t.name,description:String(t.description||'').slice(0,400),schema_hash:t.schemaHash,selected,requires_confirmation:!!t.requiresConfirmation,...(selected?{inputSchema:t.inputSchema}:{})};
   const bytes=Buffer.byteLength(JSON.stringify(tool));if(size+bytes>18000)break;size+=bytes;consumed++;page.push({connection_id:c.id,tool});
  }
  const connections=catalog.filter((c,index)=>page.some(t=>t.connection_id===c.id)||!query&&offset===0&&index<20).map(c=>({id:c.id,name:c.name,kind:c.kind,status:c.status,generation:c.generation,tool_count:c.tools.length,selected_count:manifest.connections.find(m=>m.id===c.id&&m.status==='connected')?.tools.length||0,tools:page.filter(t=>t.connection_id===c.id).map(t=>t.tool)}));
  return {agent_id:agent,connections,status_counts:counts,total_connections:catalog.length,total_tools:matches.length,next_offset:offset+consumed<matches.length?offset+consumed:null,discovery_only:true};
 }
 connection(row){return row.connection_id?this.capabilities.catalog(row.user_id).find(c=>c.id===row.connection_id):null;}
 setupPreset(payload){return payload.preset_id&&this.connections.accountPresets().find(preset=>preset.id===payload.preset_id);}
 view(row,{human=false}={}){
  const payload=JSON.parse(row.payload),connection=this.connection(row),preset=row.kind==='setup'?this.setupPreset(payload):null;
  let status=row.status;
  const active=!!this.store.db.prepare('SELECT 1 FROM sessions WHERE user_id=? AND hash=? AND expires_at>?').get(row.user_id,row.requester_hash,stamp());
  if(!active&&!['complete','declined'].includes(status))status='revoked';
  if(row.expires_at<=stamp()&&!['complete','declined','uncertain'].includes(status))status='expired';
  const call=row.prepared_call_id&&this.store.db.prepare('SELECT status,result FROM connection_calls WHERE id=? AND user_id=?').get(row.prepared_call_id,row.user_id);
  if(call)status=call.status==='prepared'?(!active?'revoked':row.expires_at<=stamp()?'expired':'awaiting_review'):call.status;
  const authType=payload.auth_type||preset?.auth_type||'none';
  const view={id:row.id,kind:row.kind,agent_id:row.agent_id,agent_name:this.agents.resolve(row.user_id,row.agent_id).name,service_name:connection?.name||(row.kind==='setup'?(payload.name||preset?.name||payload.preset_id):this.capabilities.catalog(row.user_id).find(c=>c.id===payload.connection_id)?.name),requested_by:row.requester_name,status,revision:row.revision,created_at:row.created_at,expires_at:row.expires_at,review_url:row.origin+'/api/v1/connection-requests/'+row.id+'/review',auth_type:authType,default_access:row.kind==='setup'&&row.agent_id==='tormie'&&!payload.connection_id&&this.connections.presetDefaultAccess?.(payload.preset_id)===true,proposal:row.kind==='setup'?payload:{connection_id:payload.connection_id,name:payload.name,arguments:payload.arguments},...(human&&row.kind==='setup'?{requires_credential:authType==='bearer'}:{}),...(connection?{connection:{id:connection.id,name:connection.name,status:connection.status,generation:connection.generation,tools:human?connection.tools:connection.tools.map(t=>({name:t.name,schema_hash:t.schemaHash}))}}:{})};
  if(human)view.agent_revision=this.capabilities.rawAgent(row.user_id,row.agent_id).revision;
  if(row.kind==='tool'&&human&&['awaiting_review','creating'].includes(status)){try{view.review=this.connections.reviewTool(row.user_id,row.agent_id,payload.connection_id,payload.name,payload.arguments);if(view.review)view.review_digest=emailReviewDigest(view.review);}catch{view.review_unavailable=true;}}
  // Confirmed results require an active requester and a still-current exact grant.
  if(call?.result&&active){try{this.assertCall(row,payload);view.result=JSON.parse(call.result);}catch{view.result_withheld=true;}}
  return view;
 }
 setupInput(input){
  fields(input,['agent_id','preset_id','name','url','auth_type']);
  if(input.preset_id!==undefined){if(typeof input.preset_id!=='string'||!this.connections.accountPresets().some(p=>p.id===input.preset_id)||input.url!==undefined||input.auth_type!==undefined)fail(400,'invalid_connection_request','Choose one supported preset.');return {preset_id:input.preset_id,...(input.name?{name:this.name(input.name)}:{})};}
  let url;try{url=new URL(input.url);}catch{fail(400,'invalid_connection_request','Provide a public HTTPS MCP endpoint.');}
  const test=this.config.connections?.test_network?.allow_loopback&&['127.0.0.1','localhost','[::1]'].includes(url.hostname);
  if(url.username||url.password||url.search||url.hash||url.protocol!=='https:'&&!(test&&url.protocol==='http:'))fail(400,'invalid_connection_request','Provide a public HTTPS endpoint without credentials or query parameters.');
  if(!['none','bearer','oauth'].includes(input.auth_type))fail(400,'invalid_connection_request','Choose a supported authentication type.');
  return {name:this.name(input.name),url:url.href,auth_type:input.auth_type};
 }
 name(value){if(typeof value!=='string'||!value.trim()||value.length>100||/[\x00-\x1f\x7f]/.test(value))fail(400,'invalid_connection_request','Provide a short connection name.');return value.trim();}
 policy(user,agent,input){
  const policy=this.connections.toolPolicy(user,agent,input.connection_id,input.name);
  if(!policy.enabled||!this.capabilities.allowsTool(user,agent,input.connection_id,input.name,policy.schema_hash))fail(403,'connection_approval_required','The person must first select this exact tool for this Agent.');
  return policy;
 }
 assertCall(row,payload){
  this.requester(row);this.agent(row.user_id,row.agent_id);const policy=this.policy(row.user_id,row.agent_id,payload);
  if(policy.generation!==payload.generation||policy.schema_hash!==payload.schema_hash||policy.grant_revision!==payload.grant_revision||this.capabilities.rawAgent(row.user_id,row.agent_id).revision!==payload.agent_revision)fail(409,'connection_tool_changed','The exact Agent grant or tool changed. Submit a new request.');
 }
 propose(session,input,{key,origin,kind='setup'}={}){
  this.session(session);requestKey(key);const user=session.user_id,agent=input.agent_id??'tormie';const identity=this.agent(user,agent);
  let payload;
  if(kind==='setup' && input.connection_id){
   fields(input,['agent_id','connection_id']);validateID(input.connection_id);
   const existing=this.capabilities.catalog(user).find(c=>c.id===input.connection_id&&c.location==='account'&&c.status==='connected');
   if(!existing)fail(409,'connection_not_ready','Reconnect this service before requesting access.');
   payload={connection_id:existing.id,name:existing.name};
  }else if(kind==='setup')payload=this.setupInput(input);
  else{
   fields(input,['agent_id','connection_id','name','arguments']);validateID(input.connection_id);
   if(typeof input.name!=='string'||!object(input.arguments)||Buffer.byteLength(JSON.stringify(input.arguments))>16000)fail(400,'invalid_connection_arguments','Provide bounded exact tool arguments.');
   const policy=this.policy(user,agent,input);this.connections.reviewTool(user,agent,input.connection_id,input.name,input.arguments);
   payload={connection_id:input.connection_id,name:input.name,arguments:input.arguments,generation:policy.generation,schema_hash:policy.schema_hash,grant_revision:policy.grant_revision,agent_revision:this.capabilities.rawAgent(user,agent).revision};
  }
  const inputHash=sha(canonicalJSON({kind,agent,input}));
  const prior=this.store.db.prepare('SELECT * FROM connection_setup_requests WHERE user_id=? AND requester_hash=? AND request_key=?').get(user,session.hash,key);
  if(prior){if(prior.input_hash!==inputHash)fail(409,'idempotency_mismatch','This key belongs to a different request.');return this.view(prior);}
  if(this.store.db.prepare("SELECT count(*) n FROM connection_setup_requests WHERE user_id=? AND status IN ('awaiting_review','creating','connection_created') AND expires_at>?").get(user,stamp()).n>=30)fail(429,'connection_request_limit','Review or decline existing connection requests first.');
  const id=randomUUID(),created=stamp(),expires=new Date(Date.now()+(kind==='tool'?600000:86400000)).toISOString();
  this.store.db.prepare("INSERT INTO connection_setup_requests(id,user_id,agent_id,kind,payload,requester_hash,requester_name,origin,status,connection_id,created_at,expires_at,request_key,input_hash) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run(id,user,agent,kind,JSON.stringify(payload),session.hash,session.kind==='api'?(session.name||'External Agent'):(identity.name||'Tormie'),origin,kind==='setup'&&payload.connection_id?'connection_created':'awaiting_review',kind==='setup'?payload.connection_id||null:null,created,expires,key,inputHash);
  return this.view(this.owned(user,id));
 }
 async invokeTool({user,agent='tormie',name,arguments:args,key,origin,session_hash}){
  this.agent(user,agent);const session=this.store.db.prepare('SELECT * FROM sessions WHERE user_id=? AND hash=?').get(user,session_hash||'');this.session(session);
  if(name==='tormie_connections_catalog'){fields(args,[]);return this.catalog();}
  if(name==='tormie_connections_list')return this.list(user,agent,args);
  if(name==='tormie_connection_propose')return {request:this.propose(session,{...args,agent_id:agent},{key,origin})};
  if(name==='tormie_connection_status'){fields(args,['id']);const row=this.owned(user,args.id);if(row.agent_id!==agent)fail(404,'not_found','Connection request not found for this Agent.');return {request:this.view(row)};}
  fail(404,'not_found','Connection management tool not found.');
 }
 async existing(path,input,session,origin,key,method='POST',check_context,setupAgent=null){
  let result;const request={headers:{origin,'idempotency-key':key}},response={};
  const handled=await this.connections.handle(request,response,{path,method,session,origin,setup_agent:setupAgent,url:new URL(path,origin),key:()=>key,data:async()=>input,check_context,json:(_response,_status,body)=>{result=body;}});
  if(!handled)fail(404,'not_found','Connection operation unavailable.');return result;
 }
 async decide(row,input,session,origin){
  row=this.owned(row.user_id,row.id);
  this.session(session,true);fields(input,['approved','expected_revision','credential','confirmation']);
  if(typeof input.approved!=='boolean')fail(400,'invalid_tool_decision','Choose approve or decline.');
  this.requester(row);
  if(['complete','declined'].includes(row.status)){if(input.approved!==(row.status==='complete'))fail(409,'tool_already_decided','This request already has a different decision.');return {request:this.view(row,{human:true})};}
  if(row.kind==='setup'&&row.status==='connection_created'&&input.approved)return {request:this.view(row,{human:true})};
  // A different service origin is not an expired request: say where the review actually lives.
  if(row.origin!==origin)fail(409,'connection_request_origin','Open the review link on the service that received this request.');
  if(row.expires_at<=stamp()||row.revision!==input.expected_revision)fail(409,'connection_request_changed','This request changed or expired. Reload its review.');
  if(!['awaiting_review','creating'].includes(row.status))fail(409,'connection_request_changed','This request is no longer awaiting a decision.');
  if(this.active.has(row.id))fail(409,'connection_request_busy','This request is being processed. Inspect its saved status.');
  if(!input.approved){if(row.prepared_call_id)this.store.db.prepare("UPDATE connection_calls SET status='cancelled' WHERE id=? AND user_id=? AND status='prepared'").run(row.prepared_call_id,row.user_id);this.store.db.prepare("UPDATE connection_setup_requests SET status='declined',revision=revision+1 WHERE id=?").run(row.id);return {request:this.view(this.owned(row.user_id,row.id),{human:true})};}
  this.active.add(row.id);
  try{
   const payload=JSON.parse(row.payload);
   const check=()=>{this.session(session,true);this.requester(row);};check();
   if(row.kind==='tool'){
    if(input.credential!==undefined)fail(400,'invalid_connection_request','Tool calls do not accept credentials.');
    this.assertCall(row,payload);
    let callID=row.prepared_call_id;
    if(!callID){const prepared=await this.existing(`/agents/${row.agent_id}/connections/${payload.connection_id}/calls`,{name:payload.name,arguments:payload.arguments},session,origin,'management:'+row.id);callID=prepared.call.id;this.store.db.prepare('UPDATE connection_setup_requests SET prepared_call_id=?,reviewer_hash=? WHERE id=?').run(callID,session.hash,row.id);}
    check();this.assertCall(row,payload);
    try{await this.existing(`/agents/${row.agent_id}/connections/${payload.connection_id}/calls/${callID}/decision`,{approved:true,...(input.confirmation?{confirmation:input.confirmation}:{})},session,origin,'management-decision:'+row.id,'POST',()=>{check();this.assertCall(row,payload);});}
    finally{const call=this.store.db.prepare('SELECT status FROM connection_calls WHERE id=?').get(callID);if(call?.status!=='prepared')this.store.db.prepare('UPDATE connection_setup_requests SET status=?,revision=revision+1 WHERE id=?').run(call?.status||'uncertain',row.id);}
    return {request:this.view(this.owned(row.user_id,row.id),{human:true})};
   }
   this.store.db.prepare("UPDATE connection_setup_requests SET status='creating' WHERE id=?").run(row.id);
   const preset=this.setupPreset(payload);
   const auth=payload.auth_type||preset?.auth_type;
   let connectionInput;
   if(payload.preset_id)connectionInput={preset_id:payload.preset_id,...(payload.name?{name:payload.name}:{})};
   else connectionInput={name:payload.name,url:payload.url,auth:{type:auth}};
   if(auth==='bearer'){
    if(typeof input.credential!=='string'||input.credential.length<16)fail(400,'invalid_connection_token','Enter the service token in the dedicated credential field.');
    connectionInput.auth={type:'bearer',token:input.credential};
   }else if(input.credential!==undefined)fail(400,'invalid_connection_request','This setup does not accept a token.');
   const result=await this.existing('/connections',connectionInput,session,origin,'management:'+row.id,'POST',undefined,row.agent_id);check();
   const granted=row.agent_id==='tormie'&&result.connection?.status==='connected'&&this.store.db.prepare('SELECT 1 FROM connection_grants WHERE connection_id=? AND user_id=? AND agent_id=?').get(result.connection.id,row.user_id,'tormie');
   this.store.db.prepare("UPDATE connection_setup_requests SET status=?,connection_id=?,reviewer_hash=?,revision=revision+1 WHERE id=?").run(granted?'complete':'connection_created',result.connection.id,session.hash,row.id);
   return {request:this.view(this.owned(row.user_id,row.id),{human:true}),...(result.authorization_url?{authorization_url:result.authorization_url}:{})};
  }finally{this.active.delete(row.id);}
 }
 grant(row,input,session,key){
  row=this.owned(row.user_id,row.id);
  this.session(session,true);this.requester(row);fields(input,['expected_revision','expected_generation','expected_agent_revision','tools','schema_hashes']);
  const grantHash=sha(canonicalJSON(input));
  if(row.status==='complete'&&row.grant_input_hash){if(row.grant_input_hash!==grantHash)fail(409,'idempotency_mismatch','This setup was completed with different tool choices.');return {request:this.view(row,{human:true})};}
  if(row.kind!=='setup'||row.status!=='connection_created'||row.revision!==input.expected_revision||row.expires_at<=stamp())fail(409,'connection_request_changed','Reload this connection review.');
  const connection=this.connection(row);
  if(connection?.status!=='connected'||connection.generation!==input.expected_generation)fail(409,'connection_tool_changed','The connection changed. Reload and review its tools.');
  if(!Array.isArray(input.tools)||!input.tools.length||new Set(input.tools).size!==input.tools.length||!object(input.schema_hashes)||Object.keys(input.schema_hashes).length!==input.tools.length||input.tools.some(name=>!connection.tools.some(tool=>tool.name===name&&tool.schemaHash===input.schema_hashes[name])))fail(409,'connection_tool_changed','Select exact current tool schemas.');
  const previous=this.capabilities.rawAgent(row.user_id,row.agent_id),setup=structuredClone(previous.setup);
  setup.connections=setup.connections.filter(c=>c.id!==connection.id);setup.connections.push({id:connection.id,tools:input.tools,autoApprovedTools:[],schemaHashes:input.schema_hashes});
  this.store.db.prepare('UPDATE connection_setup_requests SET grant_input_hash=? WHERE id=?').run(grantHash,row.id);
  this.capabilities.saveAgent(row.user_id,row.agent_id,{mode:'custom',expected_revision:input.expected_agent_revision,setup},'management-grant:'+row.id);
  this.store.db.prepare("UPDATE connection_setup_requests SET status='complete',revision=revision+1 WHERE id=?").run(row.id);
  return {request:this.view(this.owned(row.user_id,row.id),{human:true})};
 }
 async handle(request,response,context){
  const {path,method,session,origin,url,json,data,key}=context;
  if(path==='/connection-tools/catalog'&&method==='GET'){this.requireScope(session,'connections:read');json(response,200,this.catalog());return true;}
  if(path==='/connection-tools'&&method==='GET'){this.requireScope(session,'connections:read');const input=Object.fromEntries(['query','connection_id','offset','limit'].filter(key=>url.searchParams.has(key)).map(key=>[key,['offset','limit'].includes(key)?Number(url.searchParams.get(key)):url.searchParams.get(key)]));json(response,200,this.list(session.user_id,url.searchParams.get('agent_id')||'tormie',input));return true;}
  if(['/connection-requests','/connection-tool-requests'].includes(path)&&method==='POST'){
   this.requireScope(session,path==='/connection-requests'?'connections:write':'tools:run');if(path==='/connection-tool-requests')this.requireScope(session,'connections:read');
   const input=await data(request);this.session(session);const result=this.propose(session,input,{key:requestKey(key(request)),origin,kind:path==='/connection-requests'?'setup':'tool'});json(response,201,{request:result});return true;
  }
  const match=path.match(/^\/connection-requests\/([^/]+)(?:\/(decision|connect|grant))?$/);if(!match)return false;
  if(match[2])this.session(session,true);else this.requireScope(session,'connections:read');
  if(!['GET','HEAD'].includes(method)&&request.headers.origin&&request.headers.origin!==origin)fail(403,'origin_denied','Use the signed-in service.');
  const row=this.owned(session.user_id,match[1]);if(row.kind==='tool'&&session.kind==='api')this.requireScope(session,'tools:run');
  if(method==='GET'&&!match[2]){json(response,200,{request:this.view(row,{human:session.kind==='session'})});return true;}
  if(method!=='POST')return false;
  requestKey(key(request));
  if(match[2]==='decision'){json(response,200,await this.decide(row,await data(request),session,origin));return true;}
  if(match[2]==='grant'){json(response,200,this.grant(row,await data(request),session,key(request)));return true;}
  if(match[2]==='connect'){
   this.requester(row);const input=await data(request);fields(input,['expected_revision','expected_generation']);const connection=this.connection(row);
   if(row.kind!=='setup'||row.status!=='connection_created'||row.revision!==input.expected_revision||connection?.generation!==input.expected_generation||connection.status==='disconnected'||row.expires_at<=stamp())fail(409,'connection_request_changed','Reload this connection review.');
   const result=await this.existing('/connections/'+row.connection_id+'/connect',{},session,origin,'management-connect:'+row.id+':'+row.revision);
   this.session(session,true);this.store.db.prepare('UPDATE connection_setup_requests SET revision=revision+1 WHERE id=?').run(row.id);json(response,200,{request:this.view(this.owned(row.user_id,row.id),{human:true}),...(result.authorization_url?{authorization_url:result.authorization_url}:{})});return true;
  }
  return false;
 }
 reviewPage(response){return connectionReviewPage(response);}
}
