import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beginChatRead, readCachedChat, rememberChatContext, rememberChatRead, rememberChatReceipt } from '../chat-read-cache.mjs';

const path = id => '/messages?conversation_id='+id+'&limit=50';
function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(),'tormie-chat-cache-'));
  t.after(() => rmSync(directory,{recursive:true,force:true}));
  const owner = {id:randomUUID(),origin:'https://synthetic.invalid'};
  const store = {directory,data:{owner}}, id = randomUUID();
  const message = text => ({id:randomUUID(),user_id:owner.id,conversation_id:id,role:'user',status:'complete',text});
  rememberChatRead(store,'/conversation',{conversation:{id,user_id:owner.id,is_primary:true}});
  rememberChatRead(store,path(id),{messages:[message('Original')],runs:[{approval:'never replay'}]});
  return {store,id,owner,message};
}

test('Main survives restart with the newest receipt and no replayable tool decisions',t=>{
  const {store,id,message,owner}=fixture(t);
  const context='/conversations/'+id+'/context';
  beginChatRead(store,context)({context:{revision:4}});
  rememberChatContext(store,'privacy',{user_id:owner.id,ai_processing:true});
  const stale=beginChatRead(store,path(id));
  const sent=message('Queued locally');
  rememberChatReceipt(store,sent,{message:sent});
  rememberChatReceipt(store,sent,{message:sent});
  stale({messages:[]});
  const restarted={...store};
  const main=readCachedChat(restarted,'/conversation');
  assert.equal(main.revision,4);
  assert.equal(main.previousAI,true);
  assert.deepEqual(main.latest.messages.map(m=>m.text),['Original','Queued locally']);
  assert.equal(main.latest.runs,undefined);
  const late=beginChatRead(restarted,path(id));
  beginChatRead(restarted,context)(null,403);
  late({messages:[sent]});
  assert.equal(readCachedChat({...store},'/conversation'),null);
  assert.equal(readCachedChat({...store},path(id)),null);
});

test('a live owner or service change cannot reuse the previous conversation or an in-flight response',t=>{
  const {store,id,owner,message}=fixture(t);
  const late=beginChatRead(store,path(id));
  rememberChatRead(store,path(id),{messages:[{...message('Wrong owner'),user_id:randomUUID()}]});
  rememberChatReceipt(store,message('Wrong ID'),{message:message('Wrong ID')});
  store.data.owner={...owner,id:randomUUID()};
  assert.equal(readCachedChat(store,'/conversation'),null);
  store.data.owner={...owner,origin:'https://other.invalid'};
  assert.equal(readCachedChat(store,path(id)),null);
  store.data.owner=owner;
  late({messages:[]});
  assert.deepEqual(readCachedChat(store,path(id)).messages.map(m=>m.text),['Original']);
});

test('only complete recent messages fit the byte budget and secondary chats never evict Main',t=>{
  const {store,id,message}=fixture(t);
  const messages=Array.from({length:49},()=>message('x'.repeat(45000)));
  messages.push(message('Newest'));
  rememberChatRead(store,path(id),{messages});
  for(let i=0;i<10;i++)rememberChatRead(store,path(randomUUID()),{messages:[]});
  const latest=readCachedChat({...store},'/conversation').latest;
  assert.ok(latest.messages.length>1 && latest.messages.length<50);
  assert.equal(latest.messages.at(-1).text,'Newest');
  assert.equal(latest.messages[0].text.length,45000);
  assert.equal(readCachedChat(store,path(id)+'&cursor=unrelated'),null);
});

test('reply receipts survive restart, stale reads, duplicate polls and incremental reactions',t=>{
  const {store,id,message}=fixture(t);
  const q={...message('Question'),sync_tag:'q'.repeat(22)};
  const a={...message('Committed'),role:'assistant',trigger_message_id:q.id,sync_tag:'a'.repeat(22)};
  const run={id:randomUUID(),conversation_id:id,message_id:a.id,trigger_message_id:q.id,status:'complete'};
  const poll=()=>beginChatRead(store,'/runs/'+run.id+'?receipt=1');
  rememberChatRead(store,path(id),{messages:[q]});
  const stale=beginChatRead(store,path(id)+'&timeline='+q.sync_tag);
  poll()({message:a,run});poll()({message:a,run});
  stale({messages:[]});
  const latest=()=>readCachedChat({...store},'/conversation').latest.messages;
  assert.deepEqual(latest().map(m=>m.text),['Question','Committed']);
  const updated={...a,sync_tag:'b'.repeat(22),reaction_version:1};
  beginChatRead(store,path(id)+'&timeline='+[q.sync_tag,a.sync_tag].join('.'))({
    conversation_id:id,timeline:{messages:[q.sync_tag,updated.sync_tag]},messages:[updated]
  });
  poll()({message:a,run});
  assert.deepEqual(latest(),[q,updated]);
  for (const bad of [{user_id:randomUUID()},{conversation_id:randomUUID()},{role:'user'},{trigger_message_id:randomUUID()},{id:randomUUID()}])
    poll()({message:{...a,...bad,reaction_version:3},run});
  assert.deepEqual(latest(),[q,updated]);
  const revoked=poll();
  beginChatRead(store,path(id)+'&timeline=0')(null,403);
  revoked({message:a,run});
  assert.equal(readCachedChat({...store},'/conversation'),null);
});

test('mailbox keeps interactive views and terminal runs, reconciles by tag, and drops live decisions',t=>{
  const {store,id,message}=fixture(t);
  const q={...message('Show me the year'),sync_tag:'q'.repeat(22)};
  const a={...message('Here'),role:'assistant',trigger_message_id:q.id,sync_tag:'a'.repeat(22),
    answer_view:{title:'2026',type:'timeline'},citation_sources:[{record_id:randomUUID(),version:1}]};
  const run={id:randomUUID(),conversation_id:id,status:'complete',message_id:a.id,trigger_message_id:q.id,
    sync_tag:'r'.repeat(22),tool_requests:[{id:randomUUID(),status:'complete',result:{records:2}}]};
  const live={id:randomUUID(),conversation_id:id,status:'running',sync_tag:'l'.repeat(22)};
  const approval={...run,id:randomUUID(),sync_tag:'p'.repeat(22),
    tool_requests:[{id:randomUUID(),status:'awaiting_approval'}]};
  rememberChatRead(store,path(id),{conversation_id:id,messages:[q,a],runs:[run,live,approval]});
  const restarted=readCachedChat({...store},'/conversation').latest;
  assert.deepEqual(restarted.messages,[q,a]);
  assert.deepEqual(restarted.runs,[run]);
  rememberChatRead(store,path(id),{conversation_id:id,
    timeline:{messages:[q.sync_tag,a.sync_tag],runs:[run.sync_tag]},messages:[],runs:[]});
  assert.deepEqual(readCachedChat({...store},'/conversation').latest.messages,[q,a]);
  assert.deepEqual(readCachedChat({...store},'/conversation').latest.runs,[run]);
  const visibleChanged={...a,sync_tag:'b'.repeat(22)};
  delete visibleChanged.answer_view;
  rememberChatRead(store,path(id),{conversation_id:id,
    timeline:{messages:[q.sync_tag,visibleChanged.sync_tag],runs:[run.sync_tag]},messages:[visibleChanged],runs:[]});
  const reconciled=readCachedChat({...store},'/conversation').latest;
  assert.deepEqual(reconciled.messages,[q,visibleChanged]);
  assert.equal(reconciled.messages[1].answer_view,undefined);
  assert.deepEqual(reconciled.runs,[run]);
});

test('mailbox keeps only the newest 20 terminal runs',t=>{
  const {store,id}=fixture(t);
  const runs=Array.from({length:25},(_,i)=>({id:randomUUID(),conversation_id:id,status:'complete',
    sync_tag:('r'+String(i).padStart(2,'0')).padEnd(22,'x')}));
  rememberChatRead(store,path(id),{messages:[],runs});
  const cached=readCachedChat({...store},path(id)).runs;
  assert.equal(cached.length,20);
  assert.deepEqual(cached.map(run=>run.id),runs.slice(0,20).map(run=>run.id));
});

test('Mac run push only caches a confirmed receipt and drops a switched workspace',async t=>{
 const {handleAccountAPI}=await import('../account-api.mjs');
 const {Readable}=await import('node:stream');
 const {store,id,owner,message}=fixture(t);
 const runID=randomUUID(),prompt=message('Synthetic prompt');
 rememberChatReceipt(store,prompt,{message:prompt});
 const result={...message('Confirmed'),role:'assistant',trigger_message_id:prompt.id};
 const run={id:runID,conversation_id:id,status:'running',trigger_message_id:prompt.id,partial_text:'Partial'};
 const frames=[{run},{run:{...run,status:'complete',message_id:result.id},message:result}];
 const account={store,session:{user:owner},epoch:1,current(epoch,target){return target===store&&this.epoch===epoch;},
   async signedInRequest(path,options){assert.equal(options.events,true);return {stream:Readable.from(frames.map(x=>Buffer.from('data: '+JSON.stringify(x)+'\n\n')))};}};
 const call=onEvent=>handleAccountAPI({account,store,path:'/runs/'+runID+'/events',epoch:1,onEvent});
 await assert.rejects(call(()=>account.epoch++),{status:409});
 const texts=()=>readCachedChat({...store},path(id)).messages.map(m=>m.text);
 assert.deepEqual(texts(),['Original','Synthetic prompt']);
 account.epoch=1;
 await call(()=>{});await call(()=>{});
 assert.deepEqual(texts(),['Original','Synthetic prompt','Confirmed']);
});

test('card sessions restore only the matching version and owner and forget revoked history',t=>{
  const {store,owner,message}=fixture(t);
  const anchor={record_id:randomUUID(),version:3,coordinate:'original_text'};
  const lookup='/conversations/card-context?'+new URLSearchParams({...anchor,agent_id:'tormie'});
  const empty={anchor,conversation:null,latest_space_version:1,latest_configuration_key:'synthetic'};
  rememberChatRead(store,lookup,empty);
  assert.equal(readCachedChat({...store},lookup).latest_configuration_key,'synthetic');
  const id=randomUUID();
  const row={id,user_id:owner.id,agent_id:'tormie',kind:'card',anchor};
  const data={...empty,conversation:row,context:{anchor,revision:2}};
  rememberChatRead(store,lookup,data);
  rememberChatRead(store,path(id),{messages:[{...message('Card'),conversation_id:id,answer_view:{private:true}}]});
  // Other small discussions should not consume the entire recent-page budget.
  for(let i=0;i<12;i++){
    const other=randomUUID();
    rememberChatRead(store,path(other),{messages:[{...message('Other'),conversation_id:other}]});
  }
  const restored=readCachedChat({...store},lookup);
  assert.equal(restored.latest.messages[0].text,'Card');
  assert.deepEqual(restored.latest.messages[0].answer_view,{private:true});
  assert.equal(readCachedChat(store,lookup.replace('version=3','version=2')),null);
  assert.equal(readCachedChat({...store,data:{owner:{...owner,id:randomUUID()}}},lookup),null);
  const stale=beginChatRead(store,path(id));
  beginChatRead(store,lookup)(null,403);
  stale({messages:[{...message('Late'),conversation_id:id}]});
  assert.equal(readCachedChat({...store},lookup),null);
  assert.equal(readCachedChat({...store},path(id)),null);
  assert.equal(readCachedChat(store,'/conversation').latest.messages[0].text,'Original');
  rememberChatRead(store,lookup,{...data,conversation:{...row,user_id:randomUUID()}});
  assert.equal(readCachedChat(store,lookup),null);
});
