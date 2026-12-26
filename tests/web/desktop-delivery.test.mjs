import test from 'node:test';
import assert from 'node:assert/strict';
import {WorkspaceDrafts} from '../../apps/web/workspace-drafts.mjs';
import {WorkspaceDelivery} from '../../apps/web/workspace-delivery.mjs';

test('a slow conversation preserves its order without holding a different conversation or Notes', async t => {
 const identity = { origin: 'https://synthetic.example.invalid', userId: crypto.randomUUID(), generation: 1 };
 const firstConversation = crypto.randomUUID(), secondConversation = crypto.randomUUID();
 let queue;
 const drafts = new WorkspaceDrafts({ getIdentity: () => identity, adapter: {
  read: async () => structuredClone(queue),
  save: async (_, value) => { queue = structuredClone(value); },
 } });
 const started = Promise.withResolvers(), held = Promise.withResolvers();
 const calls = [];
 const delivery = WorkspaceDelivery({ drafts, getIdentity: () => identity, request: async (path, {body}) => {
  calls.push(body.text);
  if (body.text === 'First in A') { started.resolve(); await held.promise; }
  if (path === '/records') return { record: {...body, user_id: identity.userId, version: 1} };
  return { message: {...body, user_id: identity.userId} };
 } });
 t.after(() => { held.resolve(); delivery.dispose(); });
 const enqueue = (text, conversation_id) => delivery.enqueueMessage({body:{text, conversation_id}});
 const first = await enqueue('First in A', firstConversation);
 const sending = delivery.flushMessages(first.id);
 await started.promise;
 await enqueue('Second in A', firstConversation);
 const independent = await enqueue('First in B', secondConversation);
 const note = await delivery.enqueueRecord({body:{text:'Note'}});
 const draining = delivery.flush();
 try {
  await delivery.flushMessages(independent.id);
  assert.deepEqual(calls, ['First in A', 'Note', 'First in B']);
 } finally { held.resolve(); }
 await Promise.all([sending, draining]);
 assert.deepEqual(calls, ['First in A', 'Note', 'First in B', 'Second in A']);
 assert.ok(note.id);
 assert.deepEqual(await delivery.list(), []);
});

test('offline questions on consecutive revisions are delivered in card order with their own evidence', async t => {
 const identity={origin:'https://synthetic.example.invalid',userId:crypto.randomUUID(),generation:1};
 const record_id=crypto.randomUUID(),conversation_id=crypto.randomUUID(),calls=[];
 let queue;
 const drafts=new WorkspaceDrafts({getIdentity:()=>identity,adapter:{
  read:async()=>structuredClone(queue),save:async(_,value)=>{queue=structuredClone(value);}
 }});
 const delivery=WorkspaceDelivery({drafts,getIdentity:()=>identity,request:async(path,{body})=>{
  calls.push(body.card_context.version);
  return {message:{...body,user_id:identity.userId,conversation_id,sources:[body.card_context]}};
 }});
 t.after(()=>delivery.dispose());
 const enqueue=version=>delivery.enqueueMessage({body:{text:'Question '+version,card_context:{record_id,version,coordinate:'original_text'}}});
 await enqueue(1);
 const second=await enqueue(2);
 await delivery.flushMessages(second.id);
 assert.deepEqual(calls,[1,2]);
 assert.deepEqual(await delivery.list(),[]);
});

test('delivery checks and claims the next durable original in one queue read', async t => {
 const identity = { origin: 'https://synthetic.example.invalid', userId: crypto.randomUUID(), generation: 1 };
 let queue, reads = 0, readsBeforeClaim, measuring = false;
 const drafts = new WorkspaceDrafts({ getIdentity: () => identity, adapter: {
  read: async () => { if (measuring) reads++; return structuredClone(queue ?? null); },
  save: async (_, value) => {
   if (measuring && readsBeforeClaim === undefined && value.items.some(item => item.status === 'sending')) readsBeforeClaim = reads;
   queue = structuredClone(value);
  },
 } });
 const sent = [];
 const delivery = WorkspaceDelivery({ drafts, getIdentity: () => identity, request: async (path, { body, idempotencyKey }) => {
  assert.equal(path, '/records');
  assert.equal(queue.items.find(item => item.id === body.id).status, 'sending');
  sent.push([body.text, idempotencyKey]);
  return { record: { ...body, user_id: identity.userId, version: 1 } };
 } });
 t.after(() => delivery.dispose());
 const first = await delivery.enqueueRecord({ body: { text: 'Synthetic first.' } });
 const second = await delivery.enqueueRecord({ body: { text: 'Synthetic second.' } });
 measuring = true;
 await delivery.flush();
 assert.equal(readsBeforeClaim, 2);
 assert.deepEqual(sent, [['Synthetic first.', first.key], ['Synthetic second.', second.key]]);
 assert.deepEqual(await delivery.list(), []);
});

test('a projected durable draft read leaves the attachment bytes available for a later full read', async () => {
 const identity = { origin: 'https://synthetic.example.invalid', userId: crypto.randomUUID(), generation: 1 };
 const original = new Blob(['Synthetic retained bytes.'], { type: 'text/plain' });
 const drafts = new WorkspaceDrafts({ getIdentity: () => identity, adapter: {
  read: async () => ({ title: 'Synthetic title', media: [original] }),
 } });
 let materialized = 0;
 const arrayBuffer = original.arrayBuffer.bind(original);
 original.arrayBuffer = async () => { materialized++; return arrayBuffer(); };
 const title = await drafts.read('synthetic-draft', { project: value => value.title });
 assert.equal(title, 'Synthetic title');
 assert.equal(materialized, 0);
 const full = await drafts.read('synthetic-draft');
 assert.equal(await full.media[0].text(), 'Synthetic retained bytes.');
 assert.equal(materialized, 1);
});

test('a draft can checkpoint an owned immutable blob without reading its bytes twice', async () => {
 const identity = { origin: 'https://synthetic.example.invalid', userId: crypto.randomUUID(), generation: 1 };
 let value = { blob: new Blob(['Synthetic immutable bytes.']) };
 const drafts = new WorkspaceDrafts({ getIdentity: () => identity, adapter: {
  read: async () => value, save: async (_, snapshot) => { value = snapshot; },
 } });
 const initialBlob = value.blob;
 const first = await drafts.read('synthetic-attachment');
 assert.notEqual(first.blob, initialBlob);
 const materialize = first.blob.arrayBuffer.bind(first.blob);
 let copied = 0;
 first.blob.arrayBuffer = async () => { copied++; return materialize(); };
 await drafts.save('synthetic-attachment', { ...first, receipt: 'synthetic-checkpoint' });
 assert.equal(copied, 0);
 assert.equal(await value.blob.text(), 'Synthetic immutable bytes.');
 assert.equal(value.receipt, 'synthetic-checkpoint');
});

test('a late transcript poll from an old account keeps the active poll and a permanent error stops it', async t => {
 const create = () => {
  const owner = { origin: 'https://synthetic.example.invalid', userId: crypto.randomUUID(), generation: 1 };
  const id = crypto.randomUUID(), job = crypto.randomUUID(), asset = crypto.randomUUID();
  const followupIntent = { record_id: id, job_id: job, expected_version: 1, asset_ids: [asset] };
  const item = { owner, id, kind: 'record', sequence: 1, status: 'queued', stage: 'transcription_wait', body: {}, media: [], deliveryBody: { id }, receipt: { record: { id } }, followupIntent };
  const receipt = { record: { id, version: 1, user_id: owner.userId }, job: { id: job, record_id: id, expected_version: 1, asset_ids: [asset], status: 'queued' } };
  return { owner, item, receipt };
 };
 const first = create(), second = create();
 let identity = first.owner, unavailable = false, firstReads = 0;
 const queues = new Map([first, second].map(entry => [entry.owner.userId, { version: 1, sequence: 1, items: [entry.item] }]));
 let entered, release;
 const blocked = new Promise(resolve => { entered = resolve; });
 const gate = new Promise(resolve => { release = resolve; });
 const drafts = new WorkspaceDrafts({ getIdentity: () => identity, adapter: {
  read: async key => {
   const owner = JSON.parse(key)[2], value = structuredClone(queues.get(owner));
   if (owner === first.owner.userId && ++firstReads === 5) { entered(); await gate; }
   return value;
  },
  save: async (key, value) => { queues.set(JSON.parse(key)[2], structuredClone(value)); },
 } });
 const timers = new Map(), set = globalThis.setTimeout, clear = globalThis.clearTimeout;
 let timerID = 0;
 t.mock.method(globalThis, 'setTimeout', (fn, delay, ...args) => {
  if (delay !== 1500) return set(fn, delay, ...args);
  const id = ++timerID; timers.set(id, fn); return id;
 });
 t.mock.method(globalThis, 'clearTimeout', timer => { if (typeof timer === 'number') timers.delete(timer); else clear(timer); });
 const delivery = WorkspaceDelivery({ drafts, getIdentity: () => identity, request: async (_, { expectedUserID }) => {
  if (unavailable) throw Object.assign(new Error('Synthetic permanent failure'), { status: 404, code: 'not_found' });
  return expectedUserID === first.owner.userId ? first.receipt : second.receipt;
 } });
 t.after(() => { release(); delivery.dispose(); });
 const firstFlush = delivery.flush();
 await blocked;
 identity = second.owner;
 await delivery.flush();
 const active = [...timers.keys()];
 assert.equal(active.length, 1);
 release(); await firstFlush;
 assert.deepEqual([...timers.keys()], active);
 unavailable = true;
 await delivery.flush();
 assert.equal(timers.size, 0);
 assert.equal((await delivery.list())[0].error.permanent, true);
});

for(const scenario of ['handoff','shared-card'])test(`offline delivery retains the exact ${scenario} intent`,async t=>{
 const identity={origin:'https://synthetic.example.invalid',userId:crypto.randomUUID(),generation:1},values=new Map();
 const drafts=new WorkspaceDrafts({getIdentity:()=>identity,adapter:{read:async key=>structuredClone(values.get(key)||null),save:async(key,value)=>values.set(key,structuredClone(value)),remove:async key=>values.delete(key)}});
 const conversation=crypto.randomUUID(),agent=crypto.randomUUID(),target=crypto.randomUUID();
 const anchor={record_id:crypto.randomUUID(),version:1,coordinate:'original_text'};
 const body={text:'Continue with this evidence.',agent_id:agent,
  ...(scenario==='handoff'?{conversation_id:conversation,reply_to_message_id:target,card_handoff:true}:
   {card_context:{...anchor,reuse_across_agents:true}})};
 let supported=false,dispatches=0;
 const delivery=WorkspaceDelivery({drafts,getIdentity:()=>identity,supportsTypedReplies:()=>true,request:async(path,{body:sent}={})=>{
  if(path==='/config')return {capabilities:{typed_replies:true,card_handoff:supported}};
  assert.equal(path,'/messages');dispatches++;
  assert.deepEqual(scenario==='handoff'?sent.card_handoff:sent.card_context,scenario==='handoff'?true:body.card_context);
  return {message:{...sent,conversation_id:conversation,user_id:identity.userId},
   conversation:{id:conversation,user_id:identity.userId,agent_id:'tormie',kind:scenario==='handoff'?'main':'card',anchor},
   run:{id:crypto.randomUUID(),conversation_id:conversation,agent_id:agent}};
 }});
 t.after(()=>delivery.dispose());
 const item=await delivery.enqueueMessage({body});
 if(scenario==='handoff'){
  await delivery.flush();
  assert.equal(dispatches,0);
  assert.equal((await delivery.list())[0].body.card_handoff,true);
  supported=true;
  await delivery.retry(item.id);
 }
 await delivery.flush();
 assert.equal(dispatches,1);
 assert.deepEqual(await delivery.list(),[]);
});

for(const dedicated of [true,false])test('a scoped Notes draft waits for the service capability and retries with the same scope, dedicated='+dedicated,async t=>{
 const identity={origin:'https://synthetic.example.invalid',userId:crypto.randomUUID(),generation:1};
 let queue,supported=false;
 const drafts=new WorkspaceDrafts({getIdentity:()=>identity,adapter:{read:async()=>structuredClone(queue),save:async(_,value)=>{queue=structuredClone(value);}}});
 const sent=[];
 const delivery=WorkspaceDelivery({drafts,getIdentity:()=>identity,request:async(path,{body,idempotencyKey}={})=>{
  if(path==='/config')return {capabilities:{note_research_scope:dedicated||supported,scoped_note_research_sessions:supported}};
  assert.equal(path,'/messages');sent.push({body,idempotencyKey});
  return {message:{...body,user_id:identity.userId}};
 }});
 t.after(()=>delivery.dispose());
 const scope={q:'coastal assessment',tag:'#Coast',captured_from:'2026-10-30T00:00:00.000Z',sort:'oldest'};
 const item=await delivery.enqueueMessage({body:{text:'Summarize those notes.',conversation_id:crypto.randomUUID(),
  agent_id:'tormie',request_ai:true,note_research:true,note_research_scope:scope,...(dedicated?{note_research_session:true}:{})}});
 await delivery.flush();
 assert.deepEqual(sent,[]);
 assert.deepEqual((await delivery.list())[0].body.note_research_scope,scope);
 supported=true;
 await delivery.retry(item.id);
 await delivery.flush();
 assert.equal(sent.length,1);
 assert.deepEqual(sent[0].body.note_research_scope,scope);
 assert.equal(sent[0].body.note_research_session,dedicated||undefined);
 assert.equal(sent[0].idempotencyKey,item.key);
 assert.deepEqual(await delivery.list(),[]);
});

test('PRODUCT-14 queued saved card evidence waits for support and preserves its exact request',async t=>{
 const identity={origin:'https://synthetic.example.invalid',userId:crypto.randomUUID(),generation:1};
 let queue;
 const capabilities={};
 const drafts=new WorkspaceDrafts({getIdentity:()=>identity,adapter:{read:async()=>structuredClone(queue),
  save:async(_,value)=>{queue=structuredClone(value);}}});
 const sent=[];
 const delivery=WorkspaceDelivery({drafts,getIdentity:()=>identity,request:async(path,{body,idempotencyKey}={})=>{
  if(path==='/config')return {capabilities};
  assert.equal(path,'/messages');sent.push({body,idempotencyKey});
  return {message:{...body,user_id:identity.userId}};
 }});
 t.after(()=>delivery.dispose());
 const item=await delivery.enqueueMessage({body:{text:'Review this saved note.',conversation_id:crypto.randomUUID(),
  agent_id:'tormie',request_ai:true,analyze_card_images:true,include_card_text_layers:true}});
 const frozen=(await delivery.list()).find(value=>value.id===item.id).body;
 await delivery.flush();
 assert.deepEqual(sent,[]);
 capabilities.card_vision=true;
 await delivery.retry(item.id);await delivery.flush();
 assert.deepEqual(sent,[]);
 capabilities.card_text_layers=true;
 await delivery.retry(item.id);await delivery.flush();
 assert.equal(sent.length,1);
 assert.equal(sent[0].idempotencyKey,item.key);
 assert.deepEqual(sent[0].body,frozen);
 assert.deepEqual(await delivery.list(),[]);
});

test('selected feedback keeps post-ASR version and independent receipts through restart',async t=>{
 const identity={origin:'https://synthetic.example.invalid',userId:crypto.randomUUID(),generation:1},values=new Map(),calls=[],agents=[crypto.randomUUID(),crypto.randomUUID()];
 const drafts=new WorkspaceDrafts({getIdentity:()=>identity,adapter:{read:async key=>structuredClone(values.get(key)||null),save:async(key,value)=>values.set(key,structuredClone(value)),remove:async key=>values.delete(key)}});
 let record,asset,job,complete=false,lose=true;
 const request=async(path,options={})=>{
  if(path==='/assets')return {asset:asset={id:crypto.randomUUID(),mime_type:'audio/wav',size_bytes:options.body.size,sha256:options.headers['X-Content-SHA256']}};
  if(path==='/records')return {record:record={...options.body,user_id:identity.userId,version:1}};
  if(path.endsWith('/transcription')){job||={id:crypto.randomUUID(),record_id:record.id,expected_version:1,asset_ids:[asset.id]};return {record:{...record,version:complete?2:1},job:{...job,status:complete?'complete':'processing'}};}
  assert.ok(path.endsWith('/feedback'));calls.push({body:options.body,key:options.idempotencyKey});if(options.body.agent_id===agents[1]&&lose){lose=false;throw Error('Synthetic lost acknowledgement');}return {run:{id:crypto.randomUUID()}};
 };
 let delivery=WorkspaceDelivery({drafts,request,getIdentity:()=>identity});t.after(()=>delivery.dispose());
 await delivery.enqueueRecord({body:{text:'Synthetic caption'},media:[{blob:new Blob(['original audio'],{type:'audio/wav'}),filename:'Synthetic.wav',transcriptionRequested:true}],askFeedback:true,feedbackAgents:agents});
 await delivery.flush();assert.equal((await delivery.list())[0].stage,'transcription_wait');complete=true;await delivery.flush();
 assert.deepEqual((await delivery.list())[0].feedbackDone,[agents[0]]);delivery.dispose();delivery=WorkspaceDelivery({drafts,request,getIdentity:()=>identity});await delivery.flush();
 assert.equal((await delivery.list()).length,0);assert.equal(calls.length,3);
 assert.deepEqual(calls.map(call=>call.body),[agents[0],agents[1],agents[1]].map(agent_id=>({
  agent_id,expected_version:2,include_transcript:true,trigger:'note.created',
 })));
 assert.deepEqual(calls[1],calls[2]);assert.notEqual(calls[0].key,calls[1].key);
});

test('automatic voice transcription keeps live previews local and sends a typed reply against the original revision', async t => {
 const identity={origin:'https://synthetic.example.invalid',userId:crypto.randomUUID(),generation:1};
 let queue, saved;
 const drafts=new WorkspaceDrafts({getIdentity:()=>identity,adapter:{
  read:async()=>structuredClone(queue),
  save:async(_,value)=>{queue=structuredClone(value);},
 }});
 const calls=[],events=[];
 const delivery=WorkspaceDelivery({drafts,getIdentity:()=>identity,onChange:event=>events.push(event),request:async(path,{body,headers})=>{
  calls.push({path,body});
  if(path==='/assets')return {asset:{id:crypto.randomUUID(),filename:'original.wav',mime_type:body.type,size_bytes:body.size,sha256:headers['X-Content-SHA256']}};
  if(path==='/records'){
   saved={...body,version:1,user_id:identity.userId,updated_at:'2026-12-25T05:15:27.004Z'};
   return {record:saved};
  }
  if(path.endsWith('/feedback'))return {run:{id:crypto.randomUUID()}};
  if(path==='/privacy')return {user_id:identity.userId,voice_transcription:true};
  if(path.endsWith('/transcription'))return {record:saved,job:{id:crypto.randomUUID()}};
  throw new Error('Unexpected fixture request '+path);
 }});
 t.after(()=>delivery.dispose());
 const {id}=await delivery.enqueueRecord({body:{text:'Typed original.'},askFeedback:true,
  media:[{filename:'original.wav',blob:new Blob(['Synthetic audio.'],{type:'audio/wav'}),
   transcriptionRequested:true,automaticTranscription:true,transcriptionConsentPending:true,liveCaption:'Live words.'}],
 });
 await delivery.flush();
 assert.deepEqual(calls.map(call=>call.path),['/assets','/records','/records/'+id+'/feedback','/privacy','/records/'+id+'/transcription']);
 assert.equal(saved.text,'Typed original.');
 assert.equal(JSON.stringify(calls).includes('Live words.'),false);
 assert.equal(calls[2].body.include_transcript,undefined);
 assert.equal(calls[2].body.expected_version,1);
 assert.equal(calls[2].body.expected_updated_at,saved.updated_at);
 assert.equal(calls[4].body.expected_updated_at,saved.updated_at);
 assert.equal(events.find(event=>event.type==='saved').item.voicePreview,'Live words.');
 assert.deepEqual(await delivery.list(),[]);
});

test('offline Main keeps the same identity across retries and checks consent before sending any words',async t=>{
 const identity={origin:'https://synthetic.invalid',userId:crypto.randomUUID(),generation:1};
 let queue,mode='offline';
 const drafts=new WorkspaceDrafts({getIdentity:()=>identity,adapter:{
  read:async()=>structuredClone(queue), save:async(_,value)=>{queue=structuredClone(value);},
 }});
 const posts=[];
 const create=()=>WorkspaceDelivery({drafts,getIdentity:()=>identity,request:async(path,{body,idempotencyKey})=>{
  if(path==='/privacy'){
   assert.equal(body,undefined);
   if(mode==='offline')throw Object.assign(new Error('Offline'),{status:503});
   return {user_id:identity.userId,ai_processing:mode==='allowed'};
  }
  assert.equal(path,'/messages');
  posts.push([body.id,idempotencyKey]);
  return {message:{...body,user_id:identity.userId,role:'user',status:'complete'}};
 }});
 let delivery=create();
 t.after(()=>delivery.dispose());
 const enqueue=()=>delivery.enqueueMessage({backgroundText:true,verifyBeforeDelivery:true,automaticRetry:true,
  body:{conversation_id:crypto.randomUUID(),agent_id:'tormie',context_revision:1,request_ai:true,text:'Synthetic question'}});
 const item=await enqueue();
 for(let i=0;i<4;i++){
  queue.items[0].retryAt=Date.now()-1;
  await delivery.flushMessages(item.id);
  assert.equal(queue.items[0].status,'queued');
  assert.equal(queue.items[0].resumeOnConnect,true);
  assert.equal(queue.items[0].retryCount,i+1);
 }
 delivery.dispose();
 delivery=create();mode='allowed';
 queue.items[0].retryAt=Date.now()-1;
 await delivery.flush();
 assert.deepEqual(posts,[[item.id,item.key]]);
 assert.deepEqual(await delivery.list(),[]);
 mode='revoked';
 const denied=await enqueue();
 await delivery.flushMessages(denied.id);
 mode='allowed';
 await delivery.flush();
 assert.equal(posts.length,1);
 assert.equal(queue.items[0].error.code,'ai_consent_required');
});

test('a foreground permission read races only storage, cannot send words or authorize a retry',async t=>{
 const identity={origin:'https://synthetic.example.invalid',userId:crypto.randomUUID(),generation:1};
 let queue,reads=0;
 const drafts=new WorkspaceDrafts({getIdentity:()=>identity,adapter:{
   read:async()=>structuredClone(queue),save:async(_,value)=>{queue=structuredClone(value);}
 }});
 const gate=Promise.withResolvers(),posts=[];
 const delivery=WorkspaceDelivery({drafts,getIdentity:()=>identity,request:async(path,{body})=>{
   if(path==='/privacy'){
     assert.equal(body,undefined);
     if(++reads===1)await gate.promise;
     return {user_id:identity.userId,ai_processing:reads===1};
   }
   posts.push(body.id);
   return {message:{...body,user_id:identity.userId,role:'user',status:'complete'}};
 }});
 t.after(()=>delivery.dispose());
 const id=crypto.randomUUID(),key=crypto.randomUUID();
 const ticket=delivery.checkMessagePermission(id,key);
 const enqueue=id=>delivery.enqueueMessage({key,backgroundText:true,verifyBeforeDelivery:true,automaticRetry:true,
    body:{id,conversation_id:crypto.randomUUID(),agent_id:'tormie',context_revision:1,request_ai:true,text:'Synthetic'}});
 await enqueue(id);
 assert.equal(reads,1);
 const busy=delivery.flushMessages(id,ticket);
 assert.deepEqual(posts,[]);
 gate.resolve();
 await busy;
 assert.deepEqual(posts,[id]);
 const next=await enqueue(crypto.randomUUID());
 await delivery.flushMessages(next.id,ticket);
 assert.equal(reads,2);
 assert.deepEqual(posts,[id]);
});

test('a background drain racing a foreground message leaves its consent read and receipt to Chat',async t=>{
 const identity={origin:'https://synthetic.example.invalid',userId:crypto.randomUUID(),generation:4};
 let queue;
 const drafts=new WorkspaceDrafts({getIdentity:()=>identity,adapter:{
   read:async()=>structuredClone(queue),save:async(_,value)=>{queue=structuredClone(value);}
 }});
 const reads=[],posts=[],saved=[];
 function create(name){
   const delivery=WorkspaceDelivery({drafts,getIdentity:()=>identity,onChange:event=>{
     if(event.type==='saved')saved.push(name);
   },request:async(path,{body})=>{
     if(path==='/privacy'){reads.push(name);return {user_id:identity.userId,ai_processing:true};}
     posts.push(name);
     return {message:{...body,user_id:identity.userId,role:'user',status:'complete'}};
   }});
   t.after(()=>delivery.dispose());
   return delivery;
 }
 const chat=create('chat'),other=create('host');
 const conversation_id=crypto.randomUUID();
 async function stage(){
   const id=crypto.randomUUID(),key=crypto.randomUUID(),ticket=chat.checkMessagePermission(id,key);
   await chat.enqueueMessage({key,backgroundText:true,verifyBeforeDelivery:true,automaticRetry:true,
     body:{id,conversation_id,agent_id:'tormie',context_revision:1,request_ai:true,text:'Synthetic'}});
   return {id,ticket};
 }
 const {id,ticket}=await stage();
 await other.flush();
 assert.deepEqual(reads,['chat']);
 assert.deepEqual(posts,[]);
 await chat.flushMessages(id,ticket);
 assert.deepEqual(posts,['chat']);
 assert.deepEqual(saved,['chat']);
 await stage();
 chat.dispose();
 await other.flush();
 assert.deepEqual(reads,['chat','chat','host']);
 assert.deepEqual(posts,['chat','host']);
 assert.equal((await other.list()).length,0);
});

test('Ask Agent rechecks capabilities after a failed admission and preserves the topic key locally',async t=>{
 const identity={origin:'https://synthetic.example.invalid',userId:crypto.randomUUID(),generation:1};
 const values=new Map();
 const drafts=new WorkspaceDrafts({getIdentity:()=>identity,adapter:{
  read:async key=>structuredClone(values.get(key)),save:async(key,value)=>values.set(key,structuredClone(value))}});
 const topic=crypto.randomUUID(),id=crypto.randomUUID(),key=crypto.randomUUID(),researchKey='notes-agent:sample';
 let configs=0,sent=0;
 const delivery=WorkspaceDelivery({drafts,getIdentity:()=>identity,request:async(path,options)=>{
  if(path==='/config')return {capabilities:{agent_search_start:++configs>1,agent_note_search:true,
    scoped_note_research_sessions:true,note_research_scope:true}};
  assert.equal(path,'/messages');
  assert.equal(options.body.conversation_id,topic);
  assert.equal(options.idempotencyKey,key);
  assert.ok(!options.body.researchKey);
  sent++;
  return {conversation:{id:topic,user_id:identity.userId,kind:'topic',agent_id:'tormie'},
   message:{id,conversation_id:topic,user_id:identity.userId,agent_id:'tormie'}};
 }});
 t.after(()=>delivery.dispose());
 const ticket=delivery.checkSearchSupport(id,key);
 assert.equal(configs,1);
 await delivery.enqueueMessage({key,researchKey,draftScope:'topic:'+topic,body:{id,conversation_id:topic,text:'who',
  note_research:true,note_research_scope:{mode:'question',q:'who'},note_research_session:true,start_note_research:true,
  request_ai:true,agent_id:'tormie'}});
 await delivery.flushMessages(id,ticket);
 assert.equal(sent,0);
 assert.equal(configs,1);
 assert.equal((await delivery.list())[0].error.code,'note_research_session_unsupported');
 await delivery.retry(id);
 await delivery.flushMessages(id);
 assert.equal(sent,1);
 assert.equal(configs,2);
 assert.equal((await drafts.read(researchKey)).conversationID,topic);
 assert.deepEqual(await delivery.list(),[]);
});

test('T-10 losing the exact voice job keeps the whole mixed draft local without blocking another chat', async t => {
 for(const state of ['missing','not-found','different','cancelled','needs_review','newer']){
  const identity={origin:'https://synthetic.example.invalid',userId:crypto.randomUUID(),generation:1};
  const conversation=crypto.randomUUID(),assetID=crypto.randomUUID(),jobID=crypto.randomUUID();
  const stamp='2026-12-25T05:12:43.002Z', messages=[];
  let queue,recordID,admission;
  const drafts=new WorkspaceDrafts({getIdentity:()=>identity,adapter:{read:async()=>structuredClone(queue),save:async(_,value)=>{queue=structuredClone(value);}}});
  const delivery=WorkspaceDelivery({drafts,getIdentity:()=>identity,request:async(path,{method='GET',body})=>{
   if(path==='/assets'){
    const sha256=Buffer.from(await crypto.subtle.digest('SHA-256',await body.arrayBuffer())).toString('hex');
    return {asset:{id:assetID,filename:'voice.webm',mime_type:body.type,size_bytes:body.size,sha256,url:'/api/v1/assets/'+assetID}};
   }
   if(path==='/records'){recordID=body.id;return {record:{id:body.id,version:1,updated_at:stamp,user_id:identity.userId}};}
   if(path==='/records/'+recordID+'/transcription'){
    const record={id:recordID,version:1,user_id:identity.userId,updated_at:stamp};
    const job={id:jobID,record_id:recordID,asset_id:assetID,asset_ids:[assetID],expected_version:1,status:'processing'};
    if(method==='POST'){admission=body;return {record,job};}
    if(state==='not-found')throw Object.assign(Error('Unlinked'),{status:404});
    if(state==='different')job.id=crypto.randomUUID();
    if(state==='newer')record.version++;
    if(['cancelled','needs_review'].includes(state))job.status=state;
    return {record,job:state==='missing'?null:job};
   }
   if(path==='/messages'){
    messages.push(body.text);
    return {message:{...body,user_id:identity.userId,role:'user'},run:null};
   }
   throw Error('Unexpected request');
  }});
  t.after(()=>delivery.dispose());
  const attachment={id:crypto.randomUUID(),filename:'voice.webm',mime:'audio/webm',blob:new Blob(['synthetic voice'],{type:'audio/webm'}),transcriptionRequested:true,automaticTranscription:true,duration:2};
  const original=await delivery.enqueueMessage({body:{id:crypto.randomUUID(),text:'Keep locally',conversation_id:conversation,request_ai:true},media:[attachment]});
  await delivery.flushMessages(original.id);
  assert.deepEqual(messages,[],state);
  assert.deepEqual(admission,{expected_version:1,expected_updated_at:stamp,asset_id:assetID});
  const [preserved]=await delivery.list();
  assert.equal(preserved.error?.code,'voice_source_changed');
  assert.equal(preserved.error?.permanent,true);
  assert.equal(preserved.media[0].voiceJobID,jobID);
  assert.equal(preserved.body.text,'Keep locally');
  const other=await delivery.enqueueMessage({body:{text:'Independent',conversation_id:crypto.randomUUID()}});
  await delivery.flushMessages(other.id);
  assert.deepEqual(messages,['Independent'],state);
  assert.equal((await delivery.list()).length,1);
 }
});

test('a voice message waits for its record transcription and sends the derived transcript source', async t => {
 const identity={origin:'https://synthetic.example.invalid',userId:crypto.randomUUID(),generation:1};
 const conversation=crypto.randomUUID(),assetID=crypto.randomUUID(),jobID=crypto.randomUUID();
 let queue,complete=false,messages=0,admissions=0,polls=0,recordID=null,sentBody=null,jobHeader,legacyGuard;
 const drafts=new WorkspaceDrafts({getIdentity:()=>identity,adapter:{read:async()=>structuredClone(queue),save:async(_,value)=>{queue=structuredClone(value);}}});
 const sha=async blob=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer()))].map(n=>n.toString(16).padStart(2,'0')).join('');
 const delivery=WorkspaceDelivery({drafts,getIdentity:()=>identity,request:async(path,{method='GET',body,headers}={})=>{
  if(path==='/assets'){
   assert.equal(method,'POST');
   return {asset:{id:assetID,filename:'voice-1.webm',mime_type:body.type,size_bytes:body.size,sha256:await sha(body),url:'/api/v1/assets/'+assetID}};
  }
  if(path==='/records'){
   recordID=body.id;
   return {record:{id:body.id,version:1,text:body.text||'',meta:body.meta||{},user_id:identity.userId}};
  }
  if(path==='/records/'+recordID+'/transcription'){
   if(method==='POST'){
    admissions++;
    legacyGuard=headers?.['X-Tormie-Require-Unrestored'];
    return {record:{id:recordID,version:1,text:'',meta:{},user_id:identity.userId},
     job:{id:jobID,record_id:recordID,expected_version:1,asset_id:assetID,asset_ids:[assetID],status:'processing'}};
   }
   polls++;
   return complete
    ? {record:{id:recordID,version:2,text:'Spoken words.',meta:{text_layer:'derived_transcript',transcript:{provider:'doubao',derived:true,original_asset_id:assetID}},user_id:identity.userId},
       job:{id:jobID,record_id:recordID,expected_version:1,asset_id:assetID,asset_ids:[assetID],status:'complete'}}
    : {record:{id:recordID,version:1,text:'',meta:{},user_id:identity.userId},
       job:{id:jobID,record_id:recordID,expected_version:1,asset_id:assetID,asset_ids:[assetID],status:'processing'}};
  }
  if(path==='/messages'){
   messages++;sentBody=structuredClone(body);jobHeader=headers?.['X-Tormie-Voice-Jobs'];
   return {message:{...body,id:body.id,user_id:identity.userId,role:'user',conversation_id:conversation},run:null};
  }
  throw new Error('Unexpected synthetic request: '+path);
 }});
 t.after(()=>delivery.dispose());
 const attachment={id:crypto.randomUUID(),filename:'voice-1.webm',mime:'audio/webm',blob:new Blob(['synthetic voice bytes'],{type:'audio/webm'}),transcriptionRequested:true,automaticTranscription:true,duration:2.4};
 const queued=await delivery.enqueueMessage({body:{id:crypto.randomUUID(),text:'',conversation_id:conversation,request_ai:true,allow_reaction:true},media:[attachment]});
 await delivery.flushMessages(queued.id);
 assert.equal(messages,0);
 assert.equal(admissions,1);
 const waiting=(await delivery.list())[0];
 assert.equal(waiting.stage,'voice_wait');
 assert.equal(waiting.status,'queued');
 assert.equal(waiting.media[0].voiceJobID,jobID);
 assert.equal(waiting.deliveryBody,undefined);
 complete=true;
 await delivery.flush();
 assert.equal(messages,1);
 assert.ok(polls>=2);
 assert.equal(jobHeader,jobID);
 assert.equal(legacyGuard,'1');
 assert.deepEqual(sentBody.sources,[{record_id:recordID,version:2,quote:'Spoken words.',purpose:'attachment',coordinate:'derived_transcript'}]);
 assert.equal(sentBody.request_ai,true);
 assert.equal(sentBody.allow_reaction,true);
 assert.deepEqual(await delivery.list(),[]);
});

test('a failed voice transcription still sends the original audio without asking the model to answer', async t => {
 const identity={origin:'https://synthetic.example.invalid',userId:crypto.randomUUID(),generation:1};
 const conversation=crypto.randomUUID(),assetID=crypto.randomUUID(),jobID=crypto.randomUUID();
 let queue,recordID=null,sentBody=null;
 const drafts=new WorkspaceDrafts({getIdentity:()=>identity,adapter:{read:async()=>structuredClone(queue),save:async(_,value)=>{queue=structuredClone(value);}}});
 const sha=async blob=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer()))].map(n=>n.toString(16).padStart(2,'0')).join('');
 const delivery=WorkspaceDelivery({drafts,getIdentity:()=>identity,request:async(path,{method='GET',body}={})=>{
  if(path==='/assets')return {asset:{id:assetID,filename:'voice-2.webm',mime_type:body.type,size_bytes:body.size,sha256:await sha(body),url:'/api/v1/assets/'+assetID}};
  if(path==='/records'){recordID=body.id;return {record:{id:body.id,version:1,text:'',meta:body.meta||{},user_id:identity.userId}};}
  if(path==='/records/'+recordID+'/transcription'){
   if(method==='POST')return {record:{id:recordID,version:1,text:'',meta:{},user_id:identity.userId},job:{id:jobID,record_id:recordID,expected_version:1,asset_id:assetID,asset_ids:[assetID],status:'queued'}};
   return {record:{id:recordID,version:1,text:'',meta:{},user_id:identity.userId},job:{id:jobID,record_id:recordID,expected_version:1,asset_id:assetID,asset_ids:[assetID],status:'failed',error:{code:'transcription_failed'}}};
  }
  if(path==='/messages'){sentBody=structuredClone(body);return {message:{...body,id:body.id,user_id:identity.userId,role:'user',conversation_id:conversation},run:null};}
  throw new Error('Unexpected synthetic request: '+path);
 }});
 t.after(()=>delivery.dispose());
 const attachment={id:crypto.randomUUID(),filename:'voice-2.webm',mime:'audio/webm',blob:new Blob(['synthetic untranscribed voice'],{type:'audio/webm'}),transcriptionRequested:true,automaticTranscription:true};
 const queued=await delivery.enqueueMessage({body:{id:crypto.randomUUID(),text:'',conversation_id:conversation,request_ai:true,allow_reaction:true,dsh_interactive:true,accept_while_replying:true},media:[attachment]});
 await delivery.flush();
 assert.equal(sentBody.request_ai,false);
 assert.equal(sentBody.allow_reaction,false);
 assert.equal(sentBody.dsh_interactive,undefined);
 assert.equal(sentBody.accept_while_replying,undefined);
 assert.deepEqual(sentBody.sources,[{record_id:recordID,version:1,quote:'',purpose:'attachment',coordinate:'original_text'}]);
 assert.deepEqual(await delivery.list(),[]);
});

test('a finished live transcript becomes the derived text layer when the audio record is created', async t => {
 const identity={origin:'https://synthetic.example.invalid',userId:crypto.randomUUID(),generation:1};
 const conversation=crypto.randomUUID(),assetID=crypto.randomUUID();
 let queue,recordBody=null,sentBody=null,transcriptions=0,recordID=null;
 const drafts=new WorkspaceDrafts({getIdentity:()=>identity,adapter:{read:async()=>structuredClone(queue),save:async(_,value)=>{queue=structuredClone(value);}}});
 const sha=async blob=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer()))].map(n=>n.toString(16).padStart(2,'0')).join('');
 const delivery=WorkspaceDelivery({drafts,getIdentity:()=>identity,request:async(path,{body}={})=>{
  if(path==='/assets')return {asset:{id:assetID,filename:'voice-3.webm',mime_type:body.type,size_bytes:body.size,sha256:await sha(body),url:'/api/v1/assets/'+assetID}};
  if(path==='/records'){recordBody=structuredClone(body);recordID=body.id;return {record:{id:body.id,version:1,text:body.text,meta:body.meta,user_id:identity.userId,updated_at:'2026-12-25T05:12:43.002Z'}};}
  if(path.includes('/transcription'))transcriptions++;
  if(path==='/messages'){sentBody=structuredClone(body);return {message:{...body,id:body.id,user_id:identity.userId,role:'user',conversation_id:conversation},run:null};}
  throw new Error('Unexpected synthetic request: '+path);
 }});
 t.after(()=>delivery.dispose());
 const attachment={id:crypto.randomUUID(),filename:'voice-3.webm',mime:'audio/webm',blob:new Blob(['synthetic live voice'],{type:'audio/webm'}),transcript:{text:'Already spoken.',provider:'doubao',derived:true,stream:true},transcriptionRequested:false};
 const queued=await delivery.enqueueMessage({body:{id:crypto.randomUUID(),text:'',conversation_id:conversation,request_ai:true},media:[attachment]});
 await delivery.flush();
 assert.equal(transcriptions,0);
 assert.equal(recordBody.text,'Already spoken.');
 assert.equal(recordBody.meta.text_layer,'derived_transcript');
 assert.deepEqual(sentBody.sources,[{record_id:recordID,version:1,quote:'Already spoken.',purpose:'attachment',coordinate:'derived_transcript',expected_updated_at:'2026-12-25T05:12:43.002Z'}]);
 assert.equal(sentBody.request_ai,true);
});

