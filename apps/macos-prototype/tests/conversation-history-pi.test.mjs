import {localArchive} from './helpers/local-archive.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,copyFileSync,chmodSync,existsSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {LocalStore} from '../local-store.mjs';
import {readLocalConversationTool} from '../local-conversation-reader.mjs';

const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function fixture(t,{deleted=false}={}){
 const directory=mkdtempSync(join(tmpdir(),'pi-history-evidence-')),fake=join(directory,'pi');
 copyFileSync(new URL('./fake-pi.mjs',import.meta.url),fake);chmodSync(fake,0o700);
 if(deleted){const seed=new LocalStore(localArchive(join(directory,'data')));Object.assign(seed.data.records[0],{remoteDeleted:true,syncState:'conflict',pendingEdit:{text:'Retained draft',status:'conflict'}});seed.save();}
 const child=spawn(process.execPath,[new URL('../server.mjs',import.meta.url).pathname],{env:{...process.env,TORMIE_PROTO_DATA:localArchive(join(directory,'data')),TORMIE_PI_BIN:fake,TORMIE_FIXTURE_GATE:directory,PORT:'0'},stdio:['ignore','pipe','pipe']});
 const exit=once(child,'exit');t.after(async()=>{child.kill('SIGTERM');await exit;rmSync(directory,{recursive:true,force:true});});
 let output='';
 const origin=await new Promise((res,rej)=>{child.stdout.on('data',chunk=>{output+=chunk;const ready=output.split('\n').find(l=>l.startsWith('{"ready"'));if(ready)res(JSON.parse(ready).url);});child.once('exit',()=>rej(Error('App stopped')));});
 const cookie=(await fetch(origin)).headers.get('set-cookie').split(';')[0];
 const {account}=await (await fetch(origin+'/api/account/status',{headers:{cookie}})).json();
 const headers={cookie,Origin:origin,'X-Tormie-Prototype':'1','Content-Type':'application/json','X-Tormie-Workspace':account.workspaceKey,'X-Tormie-Epoch':String(account.generation)};
 const request=async(path,body,method=body?'POST':'GET')=>{const res=await fetch(origin+'/api/'+path,{method,headers,body:body?JSON.stringify(body):undefined});const value=await res.json();assert.ok(res.ok,JSON.stringify(value));return value;};
 const until=async pred=>{for(let i=0;i<220;i++){const s=await request('state');if(pred(s))return s;await pause(20);}throw Error('Fixture did not settle');};
 await until(s=>s.host.connected);
 const agent=(await request('agents',{name:'Synthetic reader'})).agentId;
 const grant=async connections=>{const a=(await request('state')).agents.find(a=>a.id===agent);await request('agents/'+agent+'/capabilities',{expectedRevision:a.revision,skills:[],connections},'PATCH');};
 const invite=async text=>{const {recordId}=await request('records',{text,reception:'none',receipt:crypto.randomUUID()});return (await request('records/'+recordId+'/invite',{agentId:agent,expectedVersion:1,receipt:crypto.randomUUID()})).runId;};
 const disk=()=>JSON.parse(readFileSync(join(directory,'data/workspace.json'),'utf8'));
 return {origin,headers,request,until,grant,invite,disk,directory,agent};
}
test('Pi event stream and durable thread never expose a provider reply after history grant revocation',{timeout:90000},async t=>{
 const f=await fixture(t);await f.grant([{id:'local-conversations',tools:['tormie_conversations_list'],autoApprovedTools:['tormie_conversations_list']}]);
 const controller=new AbortController();const stream=await fetch(f.origin+'/api/events',{headers:f.headers,signal:controller.signal});
 let events='';const reading=(async()=>{try{for await(const bytes of stream.body)events+=Buffer.from(bytes).toString();}catch(e){if(!controller.signal.aborted)throw e;}})();
 try{
  const id=await f.invite('HISTORY_STREAM_FIXTURE');
  await f.until(()=>existsSync(join(f.directory,'ready')));
  await f.grant([]);writeFileSync(join(f.directory,'release'),'1');
  const s=await f.until(s=>s.runs.find(r=>r.id===id)?.status==='failed');
  assert.doesNotMatch(JSON.stringify(s),/SYNTHETIC_PROVIDER_OUTPUT/);
  assert.doesNotMatch(JSON.stringify(f.disk()),/SYNTHETIC_PROVIDER_OUTPUT/);
 }finally{controller.abort();await reading;}
 assert.doesNotMatch(events,/SYNTHETIC_PROVIDER_OUTPUT/);
 const before=f.disk(),old=before.threads.find(t=>t.messages.some(m=>m.runId===before.runs.at(-1).id));
 const last=before.runs.at(-1),revision=before.agents.find(a=>a.id===old.agentId).revision;
 assert.ok(last.toolRequests.some(r=>r.status==='completed'&&r.connectionId==='local-conversations'));
 const promptFile=join(old.profile.workspace,'.fixture-full-prompts.log'),oldPrompts=readFileSync(promptFile,'utf8');
 await f.request('threads/'+old.id+'/fresh-context',{expectedGeneration:0,expectedRevision:revision});
 const reviewed=f.disk();
 assert.equal(readFileSync(promptFile,'utf8'),oldPrompts);
 assert.deepEqual(reviewed.runs,before.runs);
 assert.deepEqual(reviewed.threads.find(t=>t.id===old.id).messages,old.messages);
 const next=await f.request('threads/'+old.id+'/messages',{runtime_generation:1,text:'FRESH_CONTEXT_QUESTION',receipt:crypto.randomUUID()});
 await f.until(s=>s.runs.find(r=>r.id===next.runId)?.status==='completed');
 const after=f.disk(),fresh=after.runs.find(r=>r.id===next.runId),thread=after.threads.find(t=>t.id===old.id);
 assert.equal(fresh.threadId,old.id);assert.equal(fresh.runtimeGeneration,1);
 assert.deepEqual(after.runs.find(r=>r.id===last.id),last);assert.equal(thread.previousSessions[0].sessionFile,old.sessionFile);
 const prompt=JSON.parse(readFileSync(promptFile,'utf8').slice(oldPrompts.length).trim());
 assert.ok(prompt.includes(old.originalText));assert.ok(prompt.includes('FRESH_CONTEXT_QUESTION'));
 assert.doesNotMatch(prompt,/SYNTHETIC_PROVIDER_OUTPUT|tormie_conversations_list|list-[0-9a-f]{8}-/);

});
test('a real Pi read of a same-named workspace file is not evidence from the owned snapshot',{timeout:90000},async t=>{
 const f=await fixture(t);await f.grant([{id:'workspace-files',tools:['read'],autoApprovedTools:[]}]);
 for(const type of ['LOOKALIKE','EXACT']){
  const id=await f.invite('SNAPSHOT_READ_FIXTURE '+type);
  await f.until(s=>s.runs.find(r=>r.id===id)?.status==='completed');
  const data=f.disk(),run=data.runs.find(r=>r.id===id),thread=data.threads.find(th=>th.id===run.threadId);
  const rows=()=>readLocalConversationTool({data,directory:join(f.directory,'data')},'tormie_conversations_read',{conversation_id:thread.id}).messages;
  assert.equal(rows()[0].evidence_state,type==='EXACT'?'eligible':'ineligible');
  if(type==='EXACT'){
   const activity=run.activity.find(a=>a.label==='Reading context');assert.ok(activity.snapshot_read);
   delete activity.snapshot_read;assert.equal(rows()[0].evidence_state,'ineligible','basename-only legacy receipt has no verified path');
  }
 }
});
test('explicit fresh context keeps old session evidence and prepares the original for the next human Send', {timeout:90000},async t=>{
 const f=await fixture(t);
 const id=await f.invite('SNAPSHOT_READ_FIXTURE EXACT');
 await f.until(s=>s.runs.find(r=>r.id===id)?.status==='completed');
 const before=f.disk(),old=before.threads.find(th=>th.id===before.runs.find(r=>r.id===id).threadId);
 const revision=before.agents.find(a=>a.id===old.agentId).revision;
 const draft={generation:0,expectedRevision:0,text:'Unsent local question',envelope:{recipient_agent_ids:[old.agentId],mentions:[],dispatch_mode:'single'}};
 assert.equal((await f.request('threads/'+old.id+'/draft',draft)).revision,1);
 await assert.rejects(()=>f.request('threads/'+old.id+'/draft',{...draft,text:'Stale edit'}),/draft changed/);
 assert.equal(f.disk().threads.find(t=>t.id===old.id).replyDraft.text,draft.text);

 await f.request('threads/'+old.id+'/fresh-context',{expectedGeneration:0,expectedRevision:revision});
 const after=f.disk(),thread=after.threads.find(th=>th.id===old.id);
 assert.deepEqual(thread.messages,old.messages);assert.deepEqual(after.runs,before.runs);
 assert.equal(thread.runtimeGeneration,1);assert.equal(thread.sessionFile,null);
 assert.equal(thread.previousSessions[0].sessionFile,old.sessionFile);
 assert.equal(thread.previousSessions[0].sessionId,old.sessionId);
 const promptLog=join(old.profile.workspace,'.fixture-full-prompts.log'),beforeStale=readFileSync(promptLog,'utf8');
 await assert.rejects(()=>f.request('threads/'+thread.id+'/messages',{runtime_generation:0,record_version:old.recordVersion,text:'Stale editor words',receipt:crypto.randomUUID()}),/runtime changed/i);
 assert.deepEqual(f.disk().runs,before.runs);assert.deepEqual(f.disk().threads.find(t=>t.id===thread.id).messages,old.messages);
 assert.equal(readFileSync(promptLog,'utf8'),beforeStale);
 assert.equal(thread.replyDraft,undefined);
 assert.equal(thread.previousSessions[0].replyDraft.text,draft.text);
 const next=await f.request('threads/'+thread.id+'/messages',{runtime_generation:1,text:'Review only the owned source.',receipt:crypto.randomUUID()});
 await f.until(s=>s.runs.find(r=>r.id===next.runId)?.status==='completed');
 const prompt=JSON.parse(readFileSync(join(thread.profile.workspace,'.fixture-full-prompts.log'),'utf8').trim().split('\n').at(-1));
 assert.ok(prompt.includes(thread.originalText));assert.ok(prompt.includes('Review only the owned source.'));
 assert.ok(!prompt.includes(old.messages.at(-1).text));

});

test('neither Invite another nor Ask again admits a retained remotely deleted card',async t=>{
 const f=await fixture(t,{deleted:true});
 const state=await f.request('state'),note=state.records.find(r=>r.remoteDeleted);
 for(const action of ['invite','again'])await assert.rejects(()=>f.request('records/'+note.id+'/'+action,{agentId:f.agent,expectedVersion:note.version,text:'Check this source',receipt:crypto.randomUUID()}),/original is unavailable/i);
 const after=f.disk();assert.deepEqual(after.runs,[]);assert.deepEqual(after.threads,[]);assert.deepEqual(after.receipts,{});
 assert.equal(existsSync(join(after.agents.find(a=>a.id===f.agent).workspace,'.fixture-full-prompts.log')),false);
});

test('sparse local search resumes after bounded candidates and only computes their legacy aliases',()=>{
 let inspected=0,aliases=0;
 const messages=Array.from({length:8000},(_,index)=>({get id(){aliases++;return null;},role:'user',status:index===0?'complete':'failed',get text(){inspected++;return 'Synthetic match';}}));
 const store={directory:'/synthetic',data:{threads:[{id:'pi-thread',agentId:'pi',messages}],runs:[]}};
 let cursor=null,first=true,found=[];
 do{
  const before=inspected,previous=aliases;
  const page=readLocalConversationTool(store,'tormie_conversations_search',{query:'match',limit:1,...(cursor?{cursor}:{})});
  assert.ok(inspected-before<=140);assert.ok(aliases-previous<=128);
  if(first){assert.ok(page.next_cursor);assert.equal(page.matches.length,0);first=false;}
  found.push(...page.matches);cursor=page.next_cursor;
 }while(cursor);
 assert.equal(found.length,1);assert.match(found[0].message_id,/^local-/);
});

test('local history search matches all meaningful terms when no literal phrase exists',()=>{
 const store={directory:'/synthetic',data:{threads:[{id:'pi-thread',agentId:'pi',title:'季度复盘计划',messages:[
  {id:'m1',role:'user',status:'complete',text:'我们下周讨论预算方案和发布时间。'},
  {id:'m2',role:'user',status:'complete',text:'无关内容。'},
 ]}],runs:[]}};
 const page=readLocalConversationTool(store,'tormie_conversations_search',{query:'上次说的 预算 发布'});
 assert.ok(page.matches.some(row=>row.message_id==='m1'));
 assert.equal(page.matches.some(row=>row.message_id==='m2'),false);
 assert.ok(readLocalConversationTool(store,'tormie_conversations_search',{query:'季度 复盘'}).matches.some(row=>row.title_hash));
 assert.equal(readLocalConversationTool(store,'tormie_conversations_search',{query:'预算 咖啡'}).matches.length,0);
});

test('local history search falls back to shared local concepts and keeps stated anchors',()=>{
 const store={directory:'/synthetic',data:{threads:[{id:'pi-thread',agentId:'pi',title:'季度复盘计划',messages:[
  {id:'m1',role:'user',status:'complete',text:'我们下周讨论预算方案和发布时间。'},
  {id:'m2',role:'user',status:'complete',text:'无关内容。'},
 ]}],runs:[]}};
 const budgeting=readLocalConversationTool(store,'tormie_conversations_search',{query:'budgeting'});
 const budgetRow=budgeting.matches.find(row=>row.message_id==='m1');
 assert.ok(budgetRow);
 assert.equal(budgetRow.offset,0);
 assert.equal(budgeting.matches.some(row=>row.message_id==='m2'||row.title_hash),false);
 assert.equal(readLocalConversationTool(store,'tormie_conversations_search',{query:'budgeting coffee'}).matches.length,0);
 assert.ok(readLocalConversationTool(store,'tormie_conversations_search',{query:'lessons learned'}).matches.some(row=>row.title_hash));
});

test('local history search applies an ISO date range without a query and omits titles',()=>{
 const store={directory:'/synthetic',data:{threads:[{id:'pi-thread',agentId:'pi',title:'2026 plan',messages:[
  {id:'m1',role:'user',status:'complete',text:'Synthetic January planning',at:'2026-01-15T10:00:00Z'},
  {id:'m2',role:'user',status:'complete',text:'Synthetic February planning',at:'2026-02-15T10:00:00Z'},
 ]}],runs:[]}};
 const january=readLocalConversationTool(store,'tormie_conversations_search',{since:'2026-01-01T00:00:00Z',until:'2026-02-01T00:00:00Z'});
 assert.ok(january.matches.some(row=>row.message_id==='m1'));
 assert.equal(january.matches.some(row=>row.message_id==='m2'),false);
 assert.ok(january.matches.every(row=>!row.title_hash));
 assert.equal(readLocalConversationTool(store,'tormie_conversations_search',{query:'planning',since:'2026-02-01T00:00:00Z'}).matches.map(row=>row.message_id).join(','),'m2');
 assert.throws(()=>readLocalConversationTool(store,'tormie_conversations_search',{since:'2026-01-01'}),{code:'invalid_history_arguments'});
});
