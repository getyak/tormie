import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../../server/store.mjs';
import { FeedbackService } from '../../server/feedback/service.mjs';

const config={project:'tormie',version:'synthetic-build',key:'synthetic-key',project_id:'00000000-0000-4000-8000-000000000001',team_id:'00000000-0000-4000-8000-000000000002',workspace_id:'00000000-0000-4000-8000-000000000003',threshold:1,human_subjects:[]};
const states=[{id:'backlog',name:'Backlog',type:'backlog'},{id:'todo',name:'Todo',type:'unstarted'},{id:'done',name:'Done',type:'completed'}];
function provider() {
 const state={issues:new Map(),comments:new Map(),favorites:[],calls:[],dropIssue:false,dropComment:false,foreign:false,retireReady:false};
 const names=['Feedback','Bug','Feature','AI Ready','Needs Human','Improvement'];
 state.fetch=async(url,options)=>{
  assert.equal(url,'https://api.linear.app/graphql');const {query,variables:v}=JSON.parse(options.body);state.calls.push({query,v});
  const send=data=>new Response(JSON.stringify({data}));
  if(query.includes('query FeedbackDestination'))return send({organization:{id:state.foreign?'other':config.workspace_id},project:{id:config.project_id,name:'Tormie',teams:{nodes:[{id:config.team_id}]}},team:{id:config.team_id,states:{nodes:states}}});
  if(query.includes('query FeedbackLabels'))return send({issueLabels:{nodes:names.map(name=>({id:name,name,team:null,retiredAt:name==='AI Ready'&&state.retireReady?'yesterday':null})),pageInfo:{hasNextPage:false}}});
  if(query.includes('query FeedbackIssue('))return send({issues:{nodes:[...state.issues.values()].filter(x=>x.title.startsWith(v.prefix))}});
  if(query.includes('query FeedbackIssueID'))return send({issues:{nodes:[...state.issues.values()].filter(x=>x.id===v.id)}});
  if(query.includes('mutation FeedbackCreate')){
   const i=v.input;assert.match(i.id,/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);assert.ok(!state.issues.has(i.id),'provider rejects duplicate creates');
   const issue={id:i.id,title:i.title,project:{id:i.projectId},team:{id:i.teamId},state:states.find(x=>x.id===i.stateId),labels:{nodes:i.labelIds.map(id=>({id,name:id}))}};state.issues.set(i.id,issue);
   if(state.dropIssue){state.dropIssue=false;throw new Error('Synthetic lost acknowledgement');}return send({issueCreate:{success:true,issue}});
  }
  if(query.includes('query FeedbackComment'))return send({comments:{nodes:state.comments.has(v.id)?[{id:v.id}]:[]}});
  if(query.includes('mutation FeedbackCommentCreate')){
   assert.ok(!state.comments.has(v.input.id),'provider rejects duplicate comments');state.comments.set(v.input.id,v.input);
   if(state.dropComment){state.dropComment=false;throw new Error('Synthetic lost acknowledgement');}return send({commentCreate:{success:true,comment:{id:v.input.id}}});
  }
  if(query.includes('mutation FeedbackUpdate')){const issue=state.issues.get(v.id);if(v.input.stateId)issue.state=states.find(x=>x.id===v.input.stateId);issue.labels.nodes=issue.labels.nodes.filter(x=>!v.input.removedLabelIds.includes(x.id));for(const id of v.input.addedLabelIds)if(!issue.labels.nodes.some(x=>x.id===id))issue.labels.nodes.push({id,name:id});return send({issueUpdate:{success:true}});}
  if(query.includes('query FeedbackFavorite'))return send({favorites:{nodes:state.favorites,pageInfo:{hasNextPage:false}}});
  if(query.includes('mutation FeedbackFavoriteCreate')){state.favorites.push({id:v.input.id,issue:{id:v.input.issueId}});return send({favoriteCreate:{success:true}});}
  throw new Error('Unexpected synthetic operation');
 };return state;
}
function fixture(t,overrides={}){
 const directory=mkdtempSync(join(tmpdir(),'tormie-feedback-delivery-'));let store=new Store(directory);const remote=provider();
 let service=new FeedbackService({store,config:{...config,...overrides},fetchImpl:remote.fetch});
 const actor=n=>store.createUser(`synthetic-${n}@example.invalid`,'synthetic-pass').id;
 t.after(()=>{store.close();rmSync(directory,{recursive:true,force:true});});
 return {remote,actor,get store(){return store;},get service(){return service;},restart(){store.close();store=new Store(directory);service=new FeedbackService({store,config:{...config,...overrides},fetchImpl:remote.fetch});},file:(user,subject='search-after-clear',kind='broken-behavior',key=crypto.randomUUID())=>service.handle(user,{action:'feedback_file',subject,kind,summary:'Search stops after clearing the query.',confirmed_summary:'Search stops after clearing the query.'},{key})};
}

test('concurrent reports share an issue, count distinct accepted reports and route at the configured threshold',async t=>{
 const f=fixture(t,{threshold:3});const users=[f.actor(1),f.actor(2),f.actor(3)];
 await Promise.all(users.map((u,index)=>f.file(u,'search-after-clear','broken-behavior',`initial-${index}`)));assert.equal(f.remote.issues.size,1);assert.equal(f.remote.comments.size,3);
 assert.deepEqual([...f.remote.comments.values()].map(x=>x.body.match(/n=(\d+)/)[1]),['1','2','3']);
 assert.ok([...f.remote.issues.values()][0].labels.nodes.some(x=>x.name==='AI Ready'));
 const again=await f.file(users[0],'search-after-clear','broken-behavior','initial-0');assert.equal(again.count,3);assert.equal(again.filed,true);assert.equal(f.remote.comments.size,3);
});

test('one confirmed report is AI Ready by the owner-selected default',async t=>{
 const f=fixture(t);await f.file(f.actor(1));assert.ok([...f.remote.issues.values()][0].labels.nodes.some(x=>x.name==='AI Ready'));
});

for(const stage of ['dropIssue','dropComment'])test(`${stage} recovery survives restart without duplicate resources or reopening a subsequently completed issue`,async t=>{
 const f=fixture(t);const user=f.actor(1);f.remote[stage]=true;
 await assert.rejects(()=>f.file(user,'search-after-clear','broken-behavior','same-key'),{code:'feedback_delivery_unavailable'});
 if(stage==='dropComment')[...f.remote.issues.values()][0].state=states[2];
 f.restart();await f.file(user,'search-after-clear','broken-behavior','same-key');
 assert.equal(f.remote.issues.size,1);assert.equal(f.remote.comments.size,1);if(stage==='dropComment')assert.equal([...f.remote.issues.values()][0].state.type,'completed');
});

test('only new completed bug reports reopen; features retain Done and append counts',async t=>{
 const f=fixture(t);const first=f.actor(1);await f.file(first,'search-after-clear','broken-behavior','original');let issue=[...f.remote.issues.values()][0];issue.state=states[2];await f.file(first,'search-after-clear','broken-behavior','new-regression');assert.equal(issue.state.type,'unstarted');
 await f.file(f.actor(3),'export-markdown','missing-capability');issue=[...f.remote.issues.values()][1];issue.state=states[2];await f.file(f.actor(4),'export-markdown','missing-capability');assert.equal(issue.state.type,'completed');assert.equal(f.remote.comments.size,4);
});

test('praise subjects append to one favorited completed log without work routing',async t=>{
 const f=fixture(t);await f.file(f.actor(1),'quiet-reading','positive-feedback');await f.file(f.actor(2),'clear-controls','positive-feedback');
 assert.equal(f.remote.issues.size,1);assert.equal(f.remote.comments.size,2);assert.equal(f.remote.favorites.length,1);const log=[...f.remote.issues.values()][0];assert.equal(log.state.type,'completed');assert.ok(!log.labels.nodes.some(x=>x.name==='AI Ready'));
});

test('manual judgment and retired AI Ready route to Needs Human',async t=>{
 const f=fixture(t,{human_subjects:['account-migration']});await f.file(f.actor(1),'account-migration');let issue=[...f.remote.issues.values()][0];assert.ok(issue.labels.nodes.some(x=>x.name==='Needs Human'));assert.ok(!issue.labels.nodes.some(x=>x.name==='AI Ready'));
 f.remote.retireReady=true;await f.file(f.actor(2),'search-after-clear');issue=[...f.remote.issues.values()][1];assert.ok(issue.labels.nodes.some(x=>x.name==='Needs Human'));
});

test('check pulls current state without mutation, context or reporter disclosure',async t=>{
 const f=fixture(t);const user=f.actor(1);const record=f.store.createRecord(user,{text:'SYNTHETIC PRIVATE SENTINEL'},'record');
 const draft=await f.service.handle(user,{action:'feedback_draft',kind:'broken-behavior',subject:'search-after-clear',summary:'Search stops after clearing the query.',context_ref:`tormie:record:${record.id}:v1`},{key:'draft'});
 await f.service.handle(user,{action:'feedback_file',draft_id:draft.draft.id,confirmed_summary:draft.draft.summary},{key:'file'});
 assert.ok(!JSON.stringify(f.remote.calls).includes('SYNTHETIC PRIVATE'));assert.ok(!JSON.stringify(f.remote.calls).includes(record.id));assert.ok(!JSON.stringify(f.remote.calls).includes(user));
 [...f.remote.issues.values()][0].state=states[2];const before=f.remote.calls.length;const result=await f.service.handle(user,{action:'feedback_check',subject:'search-after-clear'});
 assert.equal(result.status,'fixed');assert.equal(result.count,1);assert.ok(f.remote.calls.slice(before).every(x=>!x.query.includes('mutation')));assert.ok(!JSON.stringify(result).includes(draft.draft.summary));
});

test('foreign workspace is rejected before any Linear mutation',async t=>{
 const f=fixture(t);f.remote.foreign=true;await assert.rejects(()=>f.file(f.actor(1)),{code:'feedback_destination_mismatch'});assert.ok(f.remote.calls.every(x=>!x.query.includes('mutation')));
});

test('drafts and refs are owned, filing is rate-limited across both surfaces, and changed retry bodies conflict',async t=>{
 const f=fixture(t);const user=f.actor(1),other=f.actor(2);const d=await f.service.handle(user,{action:'feedback_draft',kind:'broken-behavior',subject:'search-after-clear',summary:'Search stops after clearing the query.'},{key:'draft'});
 await assert.rejects(()=>f.service.handle(other,{action:'feedback_file',draft_id:d.draft.id,confirmed_summary:d.draft.summary},{key:'steal'}),{code:'feedback_draft_not_found'});
 for(let i=0;i<5;i++)await f.file(user,`synthetic-topic-${i}`,'broken-behavior',`key-${i}`);
 await assert.rejects(()=>f.file(user,'sixth-topic'),{code:'feedback_rate_limited'});
 await assert.rejects(()=>f.file(user,'changed-topic','broken-behavior','key-0'),{code:'idempotency_mismatch'});
});

test('a permanently failing subject cannot block unrelated confirmed reports',async t=>{
 const f=fixture(t);const user=f.actor(1),other=f.actor(2);const original=f.remote.fetch;
 const broken=async(url,options)=>{const {query,variables}=JSON.parse(options.body);if(query.includes('FeedbackIssue(')&&variables.prefix==='[FB:broken-subject] ')return new Response(JSON.stringify({data:{issues:{nodes:[{id:'one'},{id:'two'}]}}}));return original(url,options);};
 f.service.linear.fetch=broken;await assert.rejects(()=>f.file(user,'broken-subject'),{code:'feedback_duplicate_subject'});
 const delivered=await f.file(other,'independent-subject');assert.equal(delivered.filed,true);assert.equal(delivered.count,1);assert.equal(f.remote.issues.size,1);
});

test('different work kinds retain one subject and escalate conflicting classification for human judgment',async t=>{
 const f=fixture(t),user=f.actor(1);await f.file(user,'export-markdown','missing-capability','first');
 await f.file(user,'export-markdown','missing-integration','variation');assert.equal(f.remote.issues.size,1);assert.equal(f.remote.comments.size,2);
 await f.file(user,'export-markdown','broken-behavior','conflict');const issue=[...f.remote.issues.values()][0];assert.equal(f.remote.issues.size,1);assert.equal(f.remote.comments.size,3);assert.ok(issue.labels.nodes.some(x=>x.name==='Needs Human'));assert.ok(!issue.labels.nodes.some(x=>x.name==='AI Ready'));
});

test('check distinguishes a pending new report from an earlier delivered report',async t=>{
 const f=fixture(t),user=f.actor(1);await f.file(user,'search-after-clear','broken-behavior','first');f.remote.dropComment=true;
 await assert.rejects(()=>f.file(user,'search-after-clear','broken-behavior','second'));
 const result=await f.service.handle(user,{action:'feedback_check',subject:'search-after-clear'});
 assert.equal(result.count,2);assert.equal(result.delivery,'pending');assert.equal(result.pending_count,1);assert.equal(result.filed_count,1);
});

test('eligible backlog feedback enters Todo for the existing Symphony queue while human judgment stays in Backlog',async t=>{
 const f=fixture(t,{human_subjects:['account-migration']});await f.file(f.actor(1));assert.equal([...f.remote.issues.values()][0].state.type,'unstarted');
 await f.file(f.actor(2),'account-migration');assert.equal([...f.remote.issues.values()][1].state.type,'backlog');
});

test('stable provider resource IDs satisfy Linear IssueCreateInput UUID v4 validation',async()=>{
 const {feedbackID}=await import('../../server/feedback/store.mjs');const id=feedbackID(config.project_id,'search-after-clear');
 assert.match(id,/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);assert.equal(id,feedbackID(config.project_id,'search-after-clear'));assert.notEqual(id,feedbackID(config.project_id,'other-subject'));
});
