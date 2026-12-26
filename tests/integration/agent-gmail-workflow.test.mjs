import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {Store,sha} from '../../server/store.mjs';
import {AgentModule} from '../../server/agents.mjs';
import {createConnectionRoutes} from '../../server/connections.mjs';
import {RunService} from '../../server/runs.mjs';

const json=value=>new Response(JSON.stringify(value),{headers:{'Content-Type':'application/json'}});
const toolCall=(name,args)=>({content:null,tool_calls:[{id:randomUUID(),type:'function',function:{name,arguments:JSON.stringify(args)}}]});
const providerResponse=message=>json({choices:[{message,finish_reason:message.tool_calls?'tool_calls':'stop'}]});
async function until(read){for(let i=0;i<1000;i++){const value=read();if(value)return value;await new Promise(resolve=>setTimeout(resolve,5));}throw new Error('Synthetic Gmail workflow did not reach the expected state.');}

test('synthetic Gmail OAuth, exact note context, read/draft and separately confirmed cloud send complete together',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'tormie-gmail-workflow-')),store=new Store(directory),agents=new AgentModule(store);
 const owner=store.createUser('gmail-workflow@synthetic.invalid','synthetic-password').id,token=store.issueSession(owner).token;
 const noteText='Synthetic note: I am available on Friday at 10:00 and will bring the paper prototype.';
 const note=store.createRecord(owner,{text:noteText,meta:{synthetic:true}},'synthetic-workflow-note');
 const mailbox='synthetic-mailbox@example.test',mailText='Synthetic email: Can we meet on Friday? Please confirm what you will bring.';
 const body='Friday at 10:00 works for me. I will bring the paper prototype.';
 const compose={to:['synthetic-client@example.test'],bcc:['synthetic-audit@example.test'],subject:'Re: Synthetic meeting',body,thread_id:'synthetic-thread',in_reply_to:'<synthetic-parent@example.test>',references:'<synthetic-parent@example.test>'};
 const effects={reads:0,drafts:[],sends:[]};
 const scope=['gmail.readonly','gmail.compose','gmail.send'].map(x=>'https://www.googleapis.com/auth/'+x).join(' ');
 const fetchGoogle=async(value,init={})=>{
  const url=String(value);
  if(url==='https://oauth2.googleapis.com/token')return json({access_token:'synthetic-access',refresh_token:'synthetic-refresh',expires_in:3600,scope,token_type:'Bearer'});
  assert.equal(new Headers(init.headers).get('authorization'),'Bearer synthetic-access');
  if(url.endsWith('/profile'))return json({emailAddress:mailbox});
  if(url.includes('/messages?')){effects.reads++;return json({messages:[{id:'synthetic-message',threadId:'synthetic-thread'}]});}
  if(url.endsWith('/threads/synthetic-thread?format=full')){effects.reads++;return json({id:'synthetic-thread',messages:[{id:'synthetic-message',payload:{mimeType:'text/plain',headers:[{name:'From',value:compose.to[0]},{name:'Message-ID',value:compose.in_reply_to},{name:'Subject',value:compose.subject}],body:{data:Buffer.from(mailText).toString('base64url')}}}]});}
  if(url.endsWith('/drafts')){effects.drafts.push(JSON.parse(init.body));return json({id:'synthetic-draft',message:{id:'synthetic-draft-message',threadId:'synthetic-thread'}});}
  if(url.endsWith('/messages/send')){effects.sends.push(JSON.parse(init.body));return json({id:'synthetic-sent-message',threadId:'synthetic-thread'});}
  throw new Error('Unexpected synthetic Google endpoint');
 };
 const config={directory,gmail:{client_id:'synthetic-gmail-client',client_secret:'synthetic-gmail-client-secret'},connections:{test_network:{allow_loopback:true,lookup:async()=>[{address:'8.8.8.8',family:4}]}}};
 const connections=createConnectionRoutes({store,agents,config,fetchImpl:fetchGoogle});let origin,runs;
 const server=createServer(async(request,response)=>{
  try{
   const url=new URL(request.url,origin),credential=request.headers.authorization?.slice(7),session=credential?store.authenticate(credential):null;
   const handled=await connections.handle(request,response,{path:url.pathname.replace(/^\/api\/v1/,''),method:request.method,session,origin,url,json:(r,status,value)=>r.writeHead(status,{'Content-Type':'application/json'}).end(JSON.stringify(value)),data:async r=>{let raw='';for await(const chunk of r)raw+=chunk;return JSON.parse(raw||'{}');},key:r=>r.headers['idempotency-key']});
   if(!handled)response.writeHead(404).end();
  }catch(error){response.writeHead(error.status||500,{'Content-Type':'application/json'}).end(JSON.stringify({error:{code:error.code,message:error.message}}));}
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));origin='http://127.0.0.1:'+server.address().port;
 t.after(async()=>{await runs?.close();await connections.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));store.close();rmSync(directory,{recursive:true,force:true});});
 let sequence=0;
 const request=async(method,path,input)=>{const response=await fetch(origin+'/api/v1'+path,{method,redirect:'manual',headers:{Authorization:'Bearer '+token,...(input?{'Content-Type':'application/json','Idempotency-Key':'workflow-'+(++sequence)}:{})},...(input?{body:JSON.stringify(input)}:{})});return {status:response.status,body:await response.json()};};
 const added=await request('POST','/connections',{preset_id:'gmail',name:'Synthetic Gmail'});assert.equal(added.status,201,JSON.stringify(added.body));
 const start=await fetch(added.body.authorization_url,{redirect:'manual'});assert.equal(start.status,302);
 const google=new URL(start.headers.get('location'));assert.equal(google.hostname,'accounts.google.com');
 const callback=await fetch(origin+'/api/v1/connections/oauth/callback?state='+encodeURIComponent(google.searchParams.get('state'))+'&code=synthetic-code',{headers:{Cookie:start.headers.get('set-cookie').split(';')[0]}});
 assert.equal(callback.status,200);assert.match(await callback.text(),/Connection ready/);
 const library=(await request('GET','/connections')).body;const connection=library.connections[0];assert.equal(connection.account.email,mailbox);assert.deepEqual(connection.grants,[]);
 assert.equal((await request('PUT','/agents/tormie/connections/'+connection.id+'/policy',{enabled:true,tools:connection.tools.map(x=>x.name),auto_approved_tools:['gmail_search','gmail_read_thread'],expected_generation:connection.generation})).status,200);
 let step=0;const modelInputs=[];
 runs=new RunService({store,agents,connections,config:{...config,ai:{enabled:true,base_url:'https://synthetic-model.invalid/v1',key:'synthetic-model-key',model:'synthetic',input_budget:120000,output_tokens:128,timeout_ms:5000}},fetchImpl:async(_url,init)=>{
  const input=JSON.parse(init.body);modelInputs.push(input);assert.ok(JSON.stringify(input).includes(noteText),'the exact selected note enters model context');
  if(step++===0)return providerResponse(toolCall('search_tools',{query:'gmail',limit:5}));
  const find=description=>{const tool=input.tools.find(x=>x.function.description.includes(description));assert.ok(tool,description);return tool.function.name;};
  if(step===2)return providerResponse(toolCall(find('Search Gmail'),{query:'from:synthetic-client@example.test',limit:1}));
  if(step===3)return providerResponse(toolCall(find('Read bounded'),{thread_id:'synthetic-thread'}));
  assert.ok(JSON.stringify(input).includes(mailText),'quoted external email and selected note are both present');
  if(step===4)return providerResponse(toolCall(find('Create a plain-text Gmail draft'),compose));
  if(step===5)return providerResponse(toolCall(find('Send the exact reviewed'),compose));
  return providerResponse({content:'Synthetic reply saved as a Gmail draft, then sent only after your confirmation.'});
 }});
 const message=store.createMessage(owner,{text:'Use my selected note to reply to this synthetic email, save a draft and prepare sending.',sources:[{record_id:note.id,version:1}]},'synthetic-mail-request');
 const run=runs.insert(owner,{kind:'conversation',message_id:message.id,sources:message.sources,tools_authorized:true,tool_session_hash:sha(token),tool_origin:origin});runs.start();
 const draftRun=await until(()=>{const value=runs.get(owner,run.id);if(value.status==='failed')throw new Error(JSON.stringify(value.error));return value.status==='awaiting_approval'&&value;});
 const draft=draftRun.tool_requests.at(-1);
 assert.equal(draft.tool,'gmail_create_draft');
 assert.equal(effects.reads,2);assert.equal(effects.drafts.length,0);assert.equal(effects.sends.length,0);
 runs.decideTool(owner,run.id,draft.id,true,'synthetic-draft-confirmed',sha(token));
 const pending=await until(()=>{const value=runs.get(owner,run.id);if(value.status==='failed')throw new Error(JSON.stringify(value.error));return value.status==='awaiting_approval'&&value;});
 assert.equal(effects.reads,2);assert.equal(effects.drafts.length,1);assert.equal(effects.sends.length,0);
 const send=pending.tool_requests.at(-1);assert.equal(send.tool,'gmail_send_message');assert.equal(send.review.from,mailbox);assert.equal(send.review.body,body);assert.deepEqual(send.review.bcc,compose.bcc);
 const confirmation={type:'email_send',review_digest:send.review_digest};
 for(const proof of [undefined,{...confirmation,review_digest:'0'.repeat(64)}]){
  assert.throws(()=>runs.decideTool(owner,run.id,send.id,true,'synthetic-send-confirmed',sha(token),proof),/full email preview/i);
  assert.equal(effects.sends.length,0);
 }
 assert.match(send.review_digest,/^[a-f0-9]{64}$/);
 runs.decideTool(owner,run.id,send.id,true,'synthetic-send-confirmed',sha(token),confirmation);
 const completed=await until(()=>{const value=runs.get(owner,run.id);if(value.status==='failed')throw new Error(JSON.stringify(value.error));return value.status==='complete'&&value;});
 assert.equal(effects.sends.length,1);assert.equal(completed.tool_requests.at(-1).status,'complete');
 const sentMIME=Buffer.from(effects.sends[0].raw,'base64url').toString('utf8');assert.match(sentMIME,/From: synthetic-mailbox@example.test/);assert.match(sentMIME,/Bcc: synthetic-audit@example.test/);
 assert.equal(Buffer.from(sentMIME.split('\r\n\r\n')[1].replace(/\s/g,''),'base64').toString('utf8'),body);
 try{runs.decideTool(owner,run.id,send.id,true,'synthetic-repeated-decision',sha(token),confirmation);}catch{}assert.equal(effects.sends.length,1);
 assert.deepEqual({...store.db.prepare('SELECT text,version FROM records WHERE id=?').get(note.id)},{text:noteText,version:1});
 assert.ok(modelInputs.length>=6);assert.ok(!JSON.stringify(modelInputs).includes('synthetic-access'));assert.ok(!JSON.stringify(completed).includes('synthetic-refresh'));
});
