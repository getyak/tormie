import test from 'node:test';
import assert from 'node:assert/strict';
import {handleAccountAPI} from '../account-api.mjs';
const id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
function fixture(){const store={},calls=[];const account={epoch:7,store,session:{user:{id,email:'synthetic@example.test'}},current(epoch,s){return epoch===this.epoch&&s===this.store;},async signedInRequest(path,options,epoch){calls.push({path,options,epoch});return {synthetic:true};}};return {account,store,epoch:7,calls};}
test('Mac account feedback forwards only the confirmed form and its stable receipt',async()=>{
 const f=fixture(),body={action:'feedback_file',kind:'broken-behavior',subject:'search',summary:'Synthetic search issue.',confirmed_summary:'Synthetic search issue.'};
 const request={...f,path:'/feedback',method:'POST',body,headers:{'Idempotency-Key':'synthetic-review','X-Tormie-Chat-Tools':'1'}};
 await handleAccountAPI(request);
 assert.deepEqual(f.calls[0],{path:'feedback',options:{method:'POST',body,receipt:'synthetic-review',chatTools:false},epoch:7});
 for(const change of [{method:'GET'},{headers:{}},{body:{...body,action:'feedback_draft'}},{body:{...body,confirmed_summary:'Different'}},{body:{...body,context_ref:id}}]){
  await assert.rejects(handleAccountAPI({...request,...change}));
 }
 assert.equal(f.calls.length,1);
});

test('T-10 the Mac bridge carries original guards only on their intended routes',async()=>{
 const f=fixture(),body={text:'Synthetic',sources:[{record_id:id,version:1}]};
 const voice={'X-Tormie-Voice-Jobs':id},guard={'X-Tormie-Require-Unrestored':'1'};
 await handleAccountAPI({...f,path:'/messages',method:'POST',headers:voice,body});
 assert.equal(f.calls[0].options.voiceJobs,id);
 for(const action of ['transcription','feedback','timed-transcription','transcript']){
  await handleAccountAPI({...f,path:'/records/'+id+'/'+action,method:'POST',headers:guard,body:{expected_version:1}});
  assert.equal(f.calls.at(-1).options.requireUnrestored,true);
 }
 for(const [path,headers] of [['/messages',guard],['/messages',{'X-Tormie-Voice-Jobs':id+'\n'}],
    ['/records/'+id+'/feedback',voice],['/messages/message-only',voice]]){
  await assert.rejects(handleAccountAPI({...f,path,method:'POST',headers,body}));
 }
 assert.equal(f.calls.length,5);
});

test('allowlisted common account routes retain exact payload, receipt and pinned epoch',async()=>{
 const f=fixture(),body={text:'  Exact\n',sources:[{record_id:id,version:3,quote:'  Original\n'}],request_ai:false};
 assert.deepEqual(await handleAccountAPI({...f,path:'/messages',method:'POST',body,headers:{'idempotency-key':'fixed-request'}}),{synthetic:true});
 assert.deepEqual(f.calls[0],{path:'messages',options:{method:'POST',body,receipt:'fixed-request',chatTools:false},epoch:7});
 for(const path of ['/agents','/agents/tormie/space','/agents/tormie/tasks/'+id+'/runs','/records/'+id,'/onboarding','/auth/session','/config'])await handleAccountAPI({...f,path,method:'GET'});
});
test('shared conversation and explicit per-Agent note policy cross the pinned Mac bridge',async()=>{
 const f=fixture();await handleAccountAPI({...f,path:'/conversation-agents',method:'GET'});await handleAccountAPI({...f,path:'/conversation',method:'GET'});
 await handleAccountAPI({...f,path:'/agents/'+id+'/card-tools',method:'GET'});
 await handleAccountAPI({...f,path:'/agents/'+id+'/card-tools',method:'PATCH',body:{expected_generation:1,enabled:true,tools:['tormie_eval'],scope:{kind:'selected',refs:[]}},headers:{'idempotency-key':'synthetic-policy'}});
 assert.equal(f.calls[0].path,'conversation-agents');assert.equal(f.calls[1].path,'conversation');assert.equal(f.calls[3].options.receipt,'synthetic-policy');
 await assert.rejects(handleAccountAPI({...f,path:'/agents/'+id+'/card-tools',method:'POST',body:{}}));
});
test('writing tools and the exact receipt cross the pinned Mac bridge', async () => {
 const f=fixture(),receipt='/agents/tormie/connections/'+id+'/calls/'+id;
 for(const path of ['/link-import/preview','/skills/import','/writing/references']){
  await handleAccountAPI({...f,path,method:'POST',body:{}});
  await assert.rejects(handleAccountAPI({...f,path,method:'GET'}),{status:404});
 }
 await handleAccountAPI({...f,path:receipt,method:'GET'});
 await assert.rejects(handleAccountAPI({...f,path:receipt,method:'POST',body:{}}),{status:404});
 assert.deepEqual(f.calls.map(call=>call.path),['link-import/preview','skills/import','writing/references',receipt.slice(1)]);
});
test('Markdown workspace owner controls cross only the explicit native account routes', async () => {
 const f=fixture(),prefix='/agents/'+id+'/workspace';
 for(const [suffix,method] of [['','GET'],['','PATCH'],['/import/preview','POST'],['/import','POST'],['/export','GET'],
   ['/bootstrap','POST'],['/enroll','POST'],['/settings','PATCH'],['/restore','POST'],['/heartbeat/sample','POST'],
   ['/proposals/'+id+'/review','POST'],['/grants','POST'],['/grants/'+id,'DELETE']]){
  await handleAccountAPI({...f,path:prefix+suffix,method,...(method==='GET'||method==='DELETE'?{}:{body:{},headers:{'Idempotency-Key':'exact-request'}})});
 }
 assert.equal(f.calls.length,13);
 assert.equal(f.calls[10].options.receipt,'exact-request');
 await assert.rejects(handleAccountAPI({...f,path:prefix+'/context',method:'GET'}));
 await assert.rejects(handleAccountAPI({...f,path:prefix+'/proposals',method:'POST',body:{}}));
 await assert.rejects(handleAccountAPI({...f,path:prefix+'/grants',method:'POST',body:{token:'caller-supplied'}}));
 assert.equal(f.calls.length,13);
});
test('the verified Mac bridge returns only the one-time external workspace grant on issuance', async () => {
 const f=fixture(),prefix='/agents/'+id+'/workspace';
 const token='tmk_'+'A'.repeat(43);
 f.account.signedInRequest=async()=>({grant:{id},token});
 const issued=await handleAccountAPI({...f,path:prefix+'/grants',method:'POST',body:{name:'Synthetic recipient'}});
 assert.equal(issued.token,token);
 await assert.rejects(handleAccountAPI({...f,path:prefix+'/grants',method:'GET'}),{status:502});
 f.account.signedInRequest=async()=>({grant:{id},token:'tms_'+'B'.repeat(43)});
 await assert.rejects(handleAccountAPI({...f,path:prefix+'/grants',method:'POST',body:{name:'Synthetic recipient'}}),{status:502});
});
test('adapter rejects traversal, authority overrides, auth/token administration and invalid methods before dispatch',async()=>{
 const f=fixture();for(const path of ['https://evil.test/messages','//evil.test/messages','/records/../tokens','/records/%2e%2e/tokens','/tokens/../auth/refresh','/auth/refresh','/auth/exchange','/messages?owner='+id,'/messages?access_token=secret','/messages?limit=1&limit=2','/messages#x'])await assert.rejects(handleAccountAPI({...f,path,method:'GET'}));
 await assert.rejects(handleAccountAPI({...f,path:'/messages',method:'PUT',body:{}}));
 await assert.rejects(handleAccountAPI({...f,path:'/messages',method:'POST',body:{},headers:{authorization:'Bearer caller'}}));
 await assert.rejects(handleAccountAPI({...f,path:'/messages',method:'POST',body:{user_id:id}}));
 assert.equal(f.calls.length,0);
});
test('confirmed imports keep their receipt and stop when the signed-in account changes',async()=>{
 const f=fixture(),path='/records/import',body={records:[{text:'Synthetic note',meta:{source:'markdown',source_id:'a'.repeat(64)}}]};
 const request=()=>handleAccountAPI({...f,path,method:'POST',body,headers:{'Idempotency-Key':'same-batch'}});
 await request();
 assert.deepEqual(f.calls[0],{path:'records/import',options:{method:'POST',body,receipt:'same-batch',chatTools:false},epoch:7});
 await assert.rejects(handleAccountAPI({...f,path,method:'GET'}),{status:404});
 let started=0;
 f.account.signedInRequest=async()=>{started++;f.account.epoch++;return {imported:1};};
 await assert.rejects(request(),{status:409});
 await assert.rejects(request(),{status:409});
 assert.equal(started,1);
});
test('stale epoch/store and late account results are denied',async()=>{
 const f=fixture();await assert.rejects(handleAccountAPI({...f,epoch:6,path:'/messages',method:'GET'}));
 f.account.signedInRequest=async()=>{f.account.epoch++;return {text:'old result'};};
 await assert.rejects(handleAccountAPI({...f,path:'/messages',method:'GET'}));
});
test('binary originals keep bytes and safe headers and enforce explicit size bounds',async()=>{
 const f=fixture(),body=Buffer.from([0,255,10]);
 await handleAccountAPI({...f,path:'/assets',method:'POST',body,headers:{'content-type':'image/png','x-filename':encodeURIComponent('原图.png'),'x-content-sha256':'a'.repeat(64)}});
 assert.deepEqual(f.calls[0].options.body,body);assert.equal(f.calls[0].options.contentType,'image/png');assert.equal(f.calls[0].options.filename,encodeURIComponent('原图.png'));
 await handleAccountAPI({...f,path:'/assets/'+id,method:'GET'});assert.equal(f.calls[1].options.binary,true);
 await assert.rejects(handleAccountAPI({...f,path:'/assets',method:'POST',body:Buffer.alloc(32*1024*1024+1)}));
});
test('shared connection catalogue crosses the pinned account bridge only for reads',async()=>{
 const f=fixture();
 await handleAccountAPI({...f,path:'/connection-catalog',method:'GET'});
 await assert.rejects(handleAccountAPI({...f,path:'/connection-catalog',method:'POST',body:{}}));
 assert.equal(f.calls.length,1);
 assert.equal(f.calls[0].path,'connection-catalog');
 assert.equal(f.calls[0].epoch,7);
});
test('explicit Agent connection routes allow only scoped operations and owned-service authorization handoffs',async()=>{
 const f=fixture();f.account.origin='https://synthetic.tormie.test';
 for(const [path,method] of [['/agents/tormie/connection-presets','GET'],['/agents/'+id+'/connections','GET'],['/agents/tormie/connections','POST'],['/agents/tormie/connections/'+id,'DELETE'],['/agents/tormie/connections/'+id+'/policy','PUT'],['/agents/tormie/connections/'+id+'/connect','POST'],['/agents/tormie/connections/'+id+'/call','POST']])await handleAccountAPI({...f,path,method,body:method==='GET'?undefined:{}});
 const path='/agents/tormie/connections/'+id+'/connect',url=f.account.origin+'/api/v1/connections/oauth/start?state='+'a'.repeat(43);
 f.account.signedInRequest=async()=>({authorization_url:url});assert.equal((await handleAccountAPI({...f,path,method:'POST',body:{}})).authorization_url,url);
 for(const url of ['https://evil.test/start?token=x',f.account.origin+'/api/v1/connections/oauth/start?state='+'a'.repeat(43)+'&token=secret']){f.account.signedInRequest=async()=>({authorization_url:url});await assert.rejects(handleAccountAPI({...f,path,method:'POST',body:{}}));}
});
test('all query bytes are validated and valid embedded question marks forward canonically',async()=>{
 const f=fixture();for(const path of ['/records?q=a?x&owner=other&limit=1&limit=2','/records?q=a?x&limit=1&limit=2'])await assert.rejects(handleAccountAPI({...f,path,method:'GET'}));
 assert.equal(f.calls.length,0);await handleAccountAPI({...f,path:'/records?q=a?x&limit=1',method:'GET'});assert.equal(f.calls[0].path,'records?q=a%3Fx&limit=1');
});
test('raw transcription supports codec MIME and preserves bounded original audio bytes',async()=>{
 const f=fixture(),body=Buffer.from([0,1,255]);await handleAccountAPI({...f,path:'/voice/transcribe',method:'POST',body,headers:{'content-type':'audio/webm;codecs=opus','x-filename':'synthetic.webm'}});
 assert.deepEqual(f.calls[0].options.body,body);assert.equal(f.calls[0].options.contentType,'audio/webm');
 await handleAccountAPI({...f,path:'/voice/transcribe',method:'POST',body:{asset_id:id}});assert.deepEqual(f.calls[1].options.body,{asset_id:id});
});
test('link completion forces same-session identity metadata refresh',async()=>{
 const f=fixture();let verified=0;f.account.verifySession=async(epoch,force)=>{assert.equal(epoch,7);assert.equal(force,true);verified++;};f.account.signedInRequest=async()=>({user:{id,email:'synthetic@example.test',providers:['email','google']},session:{expires_at:new Date(Date.now()+86400000).toISOString()}});
 await handleAccountAPI({...f,path:'/auth/link/native/complete',method:'POST',body:{code:'a'.repeat(43)}});assert.equal(verified,1);
});
test('shared voice job admission and waveform views stay JSON and owner pinned',async()=>{
 const f=fixture();await handleAccountAPI({...f,path:'/records/'+id+'/transcription',method:'POST',body:{expected_version:3},headers:{'idempotency-key':'stable-job'}});
 await handleAccountAPI({...f,path:'/records/'+id+'/transcription',method:'GET'});
 await handleAccountAPI({...f,path:'/assets/'+id+'/waveform?start=10&end=30',method:'GET'});
 assert.equal(f.calls[0].options.receipt,'stable-job');assert.equal(f.calls[2].options.binary,undefined);
 for(const query of ['start=-1&end=20','start=20&end=10','start=0&end=Infinity'])await assert.rejects(handleAccountAPI({...f,path:'/assets/'+id+'/waveform?'+query,method:'GET'}));
});

test('Trash listing and exact-cycle restoration cross only the pinned account boundary',async()=>{const f=fixture();await handleAccountAPI({...f,path:'/records/trash?limit=60&cursor=opaque',method:'GET'});await handleAccountAPI({...f,path:'/records/'+id+'/restore',method:'POST',body:{expected_deleted_at:'2026-11-11T00:00:00.000Z'},headers:{'Idempotency-Key':'restore-cycle'}});assert.equal(f.calls[0].path,'records/trash?limit=60&cursor=opaque');assert.equal(f.calls[1].options.receipt,'restore-cycle');assert.equal(f.calls[1].options.body.expected_deleted_at,'2026-11-11T00:00:00.000Z');await assert.rejects(handleAccountAPI({...f,epoch:6,path:'/records/trash',method:'GET'}));});
test('native conversation workspace can inspect exact card context, archive and recover account work', async()=>{
 const f=fixture();
 for(const [path,method] of [
  ['/conversations?view=workspace&activity=attention&archived=false','GET'],
  ['/conversations?view=workspace&directory_scope=notes','GET'],
  ['/conversations/card-context?record_id='+id+'&version=1&coordinate=original_text&space_version=0','GET'],
  ['/conversations/'+id,'GET'],['/conversations/'+id,'PATCH'],['/conversations/'+id+'/context','PATCH'],
  ['/messages/'+id+'/inspection','GET'],['/messages/'+id+'/memory','GET'],['/record-work?record_ids='+id,'GET']
 ])await handleAccountAPI({...f,path,method});
 assert.equal(f.calls.length,9);
 assert.equal(f.calls[1].path,'conversations?view=workspace&directory_scope=notes');
 await assert.rejects(handleAccountAPI({...f,path:'/conversations?view=workspace&directory_scope=invalid',method:'GET'}));
});
test('unified setup supports exact Skill versions, bounded resource reads and explicit migration routes',async()=>{
 const f=fixture();
 for(const [path,method] of [['/skills/'+id+'?version=2','GET'],['/skills/'+id+'/read','POST'],['/capability-migrations','GET'],['/capability-migrations/skills','POST'],['/capability-migrations/links','POST']])await handleAccountAPI({...f,path,method,...(method==='POST'?{body:{}}:{})});
 assert.equal(f.calls.length,5);
 for(const path of ['/messages?version=2','/skills/'+id+'?version=0','/skills/'+id+'?version=1&version=2','/capability-migrations/commands'])await assert.rejects(handleAccountAPI({...f,path,method:'GET'}));
});

test('privacy inspection and explicit permission save cross the owner-pinned Mac bridge', async()=>{
 const f=fixture();await handleAccountAPI({...f,path:'/privacy',method:'GET'});
 const body={ai_processing:true,voice_transcription:false,disclosure_version:'synthetic-current-disclosure'};
 await handleAccountAPI({...f,path:'/privacy',method:'PUT',body});
 assert.equal(f.calls[0].path,'privacy');assert.equal(f.calls[0].options.method,'GET');assert.deepEqual(f.calls[1].options.body,body);
 assert.equal(f.calls.length,2,'reading does not implicitly enable either permission');
 await assert.rejects(handleAccountAPI({...f,epoch:6,path:'/privacy',method:'PUT',body}));
 await assert.rejects(handleAccountAPI({...f,path:'/privacy',method:'POST',body}));
 await assert.rejects(handleAccountAPI({...f,path:'/privacy',method:'DELETE'}));
});

test('image detail previews cross the native account bridge as bounded owned binary reads',async()=>{
 const f=fixture();
 for(const size of [480,960,1600])await handleAccountAPI({...f,path:'/assets/'+id+'/preview?size='+size,method:'GET'});
 assert.equal(f.calls.length,3);assert.ok(f.calls.every(call=>call.options.binary===true));
 assert.equal(f.calls[2].path,'assets/'+id+'/preview?size=1600');
 for(const path of ['/assets/'+id+'/preview?size=1','/assets/'+id+'/preview?size=480&size=960','/assets/'+id+'/preview?owner='+id,'/assets/'+id+'/preview?q=private'])await assert.rejects(handleAccountAPI({...f,path,method:'GET'}));
 assert.equal(f.calls.length,3);
});

test('pinned Mac account bridge forwards keyword and date filters only to records GET', async () => {
 const f=fixture();
 const params = new URLSearchParams({q:'北京旅行',match:'keywords',search_order:'exact_first',timezone:'Asia/Shanghai',captured_from:'2026-11-25T00:00:00.000Z',captured_before:'2026-11-26T00:00:00.000Z'});
 await handleAccountAPI({...f,path:'/records?'+params});
 assert.deepEqual([...new URLSearchParams(f.calls[0].path.split('?')[1])],[...params]);
 await assert.rejects(handleAccountAPI({...f,path:'/messages?'+params}),{status:400});
 await assert.rejects(handleAccountAPI({...f,path:'/messages?captured_from=2026-11-25T00%3A00%3A00Z'}),{status:400});
 await assert.rejects(handleAccountAPI({...f,path:'/records?'+params+'&captured_from=2026-11-24T00%3A00%3A00Z'}),{status:400});
 await assert.rejects(handleAccountAPI({...f,path:'/records?'+params+'&search_order=exact_first'}),{status:400});
 await assert.rejects(handleAccountAPI({...f,path:'/records?q=旅行&match=keywords&search_order=other'}),{status:400});
 await assert.rejects(handleAccountAPI({...f,path:'/records?search_order=exact_first',method:'POST'}),{status:400});
 assert.equal(f.calls.length,1);
});

test('account query fields belong to the exact route and method that consume them', async () => {
 const f=fixture();
 const discussion='/conversations/card-context?record_id='+id+'&version=1&coordinate=original_text&agent_id=tormie';
 await handleAccountAPI({...f,path:discussion+'&reuse_across_agents=true'});
 assert.equal(f.calls[0].path,discussion.slice(1)+'&reuse_across_agents=true');
 await handleAccountAPI({...f,path:'/messages?conversation_id='+id+'&around='+id+'&limit=50'});
 for(const [path,method] of [
  [discussion+'&reuse_across_agents=true&reuse_across_agents=false','GET'],
  ['/conversations?reuse_across_agents=true','GET'],
  ['/records?include_replies=true','POST'],
  ['/auth/session?limit=1','GET'],
  ['/records?agent_id=tormie','GET'],
 ])await assert.rejects(handleAccountAPI({...f,path,method}),{status:400});
 assert.equal(f.calls.length,2);
});

test('Library entities keep their first and subsequent pages through the Mac bridge', async () => {
 const f=fixture();
 const path='/library/entities/'+id;
 for(const query of ['limit=24','limit=24&cursor=next-page'])await handleAccountAPI({...f,path:path+'?'+query});
 assert.deepEqual(f.calls.map(call=>call.path),[path.slice(1)+'?limit=24',path.slice(1)+'?limit=24&cursor=next-page']);
});

test('the account bridge limits shared citation previews to one exact owned source', async () => {
 const f=fixture();
 const path='/card-tools/call', method='POST';
 const ref={record_id:id,version:2};
 const body={name:'tormie_notes_read',arguments:{...ref,coordinate:'original_text',offset:0,length:3000},scope:{kind:'selected',refs:[ref]}};
 await handleAccountAPI({...f,path,method,body});
 assert.deepEqual(f.calls[0].options.body,body);
 const laterPassage={...body,arguments:{...body.arguments,offset:3147}};
 await handleAccountAPI({...f,path,method,body:laterPassage});
 assert.deepEqual(f.calls[1].options.body,laterPassage);
 await assert.rejects(handleAccountAPI({...f,path,method,body:laterPassage,epoch:8}),{status:409});
 for(const rejected of [
  {...body,name:'tormie_collection_save',approved:true},
  {...body,scope:{kind:'library'}},
  {...body,scope:{kind:'selected',refs:[ref,{...ref,version:3}]}},
  {...body,scope:{kind:'selected',refs:[{...ref,version:3}]}},
  {...body,scope:{...body.scope,includeAttachments:true}},
  {...body,arguments:{...body.arguments,requests:[ref]}},
  {...body,arguments:{...body.arguments,length:3001}},
  {...body,arguments:{...body.arguments,offset:-1}},
  {...body,arguments:{...body.arguments,offset:1.5}},
  {...body,arguments:{...body.arguments,offset:1024*1024+1}},
 ])await assert.rejects(handleAccountAPI({...f,path,method,body:rejected}),{status:400});
 assert.equal(f.calls.length,2);
});

test('note update review and confirmation cross the pinned Mac account with a stable receipt', async () => {
  const f = fixture();
  const message = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const preview = '/messages/' + message + '/note-edit';
  const apply = '/records/' + id + '/note-edit';
  const body = { message_id: message, expected_version: 2 };
  await handleAccountAPI({ ...f, path: preview });
  await handleAccountAPI({ ...f, path: apply, method: 'POST', body, headers: { 'idempotency-key': 'note-edit:' + message } });
  assert.deepEqual(f.calls.map(call => ({ path: call.path, epoch: call.epoch, receipt: call.options.receipt, body: call.options.body })), [
    { path: preview.slice(1), epoch: 7, receipt: undefined, body: undefined },
    { path: apply.slice(1), epoch: 7, receipt: 'note-edit:' + message, body },
  ]);
  await assert.rejects(handleAccountAPI({ ...f, path: apply, method: 'PATCH', body }), { status: 404 });
  await assert.rejects(handleAccountAPI({ ...f, path: apply, method: 'POST', body, epoch: 8 }), { status: 409 });
});

test('memory history and item corrections stay pinned to the signed-in Mac account',async()=>{
 const f=fixture(),path='/agents/tormie/space/memory/'+id;
 await handleAccountAPI({...f,path:path+'?before=2',method:'GET'});
 const body={action:'correct',expected_version:2,expected_revision:'a'.repeat(64),text:'Synthetic correction'};
 await handleAccountAPI({...f,path,method:'PATCH',body,headers:{'idempotency-key':'memory-edit'}});
 assert.equal(f.calls[0].path,path.slice(1)+'?before=2');
 assert.deepEqual(f.calls[1],{path:path.slice(1),options:{method:'PATCH',body,receipt:'memory-edit',chatTools:false},epoch:7});
 await assert.rejects(handleAccountAPI({...f,path:path+'?before=-1',method:'GET'}));
 await assert.rejects(handleAccountAPI({...f,path,method:'PATCH',body:{...body,user_id:id}}));
 assert.equal(f.calls.length,2);
});

test('Library Pages bridge preserves revisions and rejects extra authority and unsupported actions', async () => {
 const f=fixture(),method='POST';
 const path='/library/pages/';
 const headers={'idempotency-key':'synthetic-pages'};
 const body={id,expected_revision:1,title:'Synthetic walk'};
 await handleAccountAPI({...f,method,path:path+'update',body,headers});
 assert.deepEqual(f.calls[0],{path:'library/pages/update',options:{method,body,receipt:'synthetic-pages',chatTools:false},epoch:7});
 await handleAccountAPI({...f,method,path:path+'read?full=1',body:{id}});
 await handleAccountAPI({...f,method,path:path+'state',body:{id,expected_revision:2,expected_state_revision:0,state_json:'{}'},headers});
 for(const endpoint of ['update?full=1','read?full=all','execute','publish']){
   await assert.rejects(handleAccountAPI({...f,method,path:path+endpoint,body}));
 }
 await assert.rejects(handleAccountAPI({...f,method,path:path+'create',body:{user_id:id}}));
 assert.equal(f.calls.length,3);
});

test('Mac no longer forwards legacy project board requests',async()=>{
 const f=fixture();
 for(const [method,path] of [['GET','/panels'],['POST','/panels'],['PUT','/panels/settings'],
  ['GET','/panels/'+id],['POST','/panels/'+id+'/items'],['PATCH','/panels/'+id+'/items/'+id]]){
  await assert.rejects(handleAccountAPI({...f,path,method}),{status:404});
 }
 assert.equal(f.calls.length,0);
});

test('conversation delta and reply receipts use read-only versioned routes',async()=>{
 const f=fixture();
 const read=path=>handleAccountAPI({...f,path});
 await read('/messages?conversation_id='+id+'&limit=50&timeline='+['x'.repeat(22),'y'.repeat(22)].join('.'));
 await read('/runs/'+id+'?receipt=1');
 await assert.rejects(read('/messages?timeline=bad'),{status:400});
 await assert.rejects(read('/runs/'+id+'?receipt=2'),{status:400});
 await assert.rejects(handleAccountAPI({...f,path:'/runs/'+id+'?receipt=1',method:'DELETE'}),{status:400});
 assert.equal(f.calls.length,2);
});

test('saved permission changes cross the Mac bridge with the current account and receipt',async()=>{
 const f=fixture(),path='/agent-permissions/'+id,body={revision:1,mode:'hour'};
 await handleAccountAPI({...f,path:'/agent-permissions',method:'GET'});
 await handleAccountAPI({...f,path,method:'PATCH',body,headers:{'Idempotency-Key':'policy-edit'}});
 await handleAccountAPI({...f,path,method:'DELETE'});
 assert.deepEqual(f.calls[1],{path:path.slice(1),options:{method:'PATCH',body,receipt:'policy-edit',chatTools:false},epoch:7});
 await assert.rejects(handleAccountAPI({...f,path,method:'POST',body}),{status:404});
 await assert.rejects(handleAccountAPI({...f,path,method:'PATCH',epoch:6,body}));
 assert.equal(f.calls.length,3);
});

test('Mac forwards transcript review decisions only through the signed-in POST route',async()=>{
 const f=fixture(),path='/records/'+id+'/transcript-review';
 const body={action:'apply',job_id:id,proposal_id:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'};
 await handleAccountAPI({...f,path,method:'POST',body,headers:{'idempotency-key':'synthetic-review'}});
 assert.deepEqual(f.calls[0],{path:path.slice(1),options:{method:'POST',body,receipt:'synthetic-review',chatTools:false},epoch:7});
 await assert.rejects(handleAccountAPI({...f,path,method:'GET'}),{status:404});
 assert.equal(f.calls.length,1);
});
test('account avatar reads and updates stay on the pinned Mac session',async()=>{
 const f=fixture(),path='/account/avatar',body={revision:2,photo:'',tone:'sage'};
 await handleAccountAPI({...f,path});
 await handleAccountAPI({...f,path,method:'PUT',body});
 assert.equal(f.calls[0].path,'account/avatar');
 assert.deepEqual(f.calls[1].options.body,body);
 await assert.rejects(handleAccountAPI({...f,path,epoch:6,method:'PUT',body}));
 await assert.rejects(handleAccountAPI({...f,path,method:'DELETE'}));
});
test('developer credentials and CLI approval cross the pinned Mac bridge with exact bounds', async () => {
  const f = fixture();
  await handleAccountAPI({ ...f, path: '/tokens?history=1', method: 'GET' });
  await handleAccountAPI({ ...f, path: '/tokens', method: 'POST', body: { name: 'Mac terminal · ' + id, scopes: ['knowledge:read'], expires_in_days: 90 } });
  await handleAccountAPI({ ...f, path: '/tokens', method: 'POST', body: { name: 'Mac assistant · ' + id, purpose: 'connector', expires_in_days: 30 } });
  await handleAccountAPI({ ...f, path: '/tokens', method: 'POST', body: { name: 'Legacy assistant · ' + id, purpose: 'agentroom', expires_in_days: 30 } });
  await handleAccountAPI({ ...f, path: '/tokens/1234567890abcdef12345678', method: 'DELETE' });
  await handleAccountAPI({ ...f, path: '/auth/cli/device/inspect', method: 'POST', body: { user_code: 'ABCD-EFGH' } });
  await handleAccountAPI({ ...f, path: '/auth/cli/device/approve', method: 'POST', body: { user_code: 'ABCD-EFGH' } });
  assert.equal(f.calls.length, 7);
  assert.equal(f.calls[0].path, 'tokens?history=1');
  assert.equal(f.calls[4].path, 'tokens/1234567890abcdef12345678');
  for (const bad of [
    { ...f, path: '/tokens?history=0', method: 'GET' },
    { ...f, path: '/tokens', method: 'POST', body: { name: 'Synthetic', scopes: ['records:write'], expires_in_days: 30 } },
    { ...f, path: '/tokens', method: 'POST', body: { name: 'Synthetic', purpose: 'connector', scopes: ['knowledge:read'], expires_in_days: 30 } },
    { ...f, path: '/tokens', method: 'POST', body: { name: 'Synthetic', purpose: 'connector', expires_in_days: 31 } },
    { ...f, path: '/tokens', method: 'POST', body: { name: 'Synthetic', purpose: 'agentroom', expires_in_days: 31 } },
    { ...f, path: '/tokens', method: 'POST', body: { name: 'Synthetic', scopes: ['knowledge:read'], expires_in_days: 91 } },
    { ...f, path: '/tokens', method: 'POST', body: { name: 'Synthetic', scopes: ['knowledge:read'], user_id: id, expires_in_days: 30 } },
    { ...f, path: '/tokens', method: 'POST', body: { name: ' ', scopes: ['knowledge:read'], expires_in_days: 30 } },
    { ...f, path: '/tokens/not-an-id', method: 'DELETE' },
    { ...f, path: '/tokens/' + id, method: 'PATCH', body: {} },
    { ...f, path: '/auth/cli/device/start', method: 'POST', body: { user_code: 'ABCD-EFGH' } },
    { ...f, path: '/auth/cli/device/inspect', method: 'POST', body: { user_code: 'bad' } },
    { ...f, path: '/auth/cli/device/inspect', method: 'POST', body: { user_code: 'ABCD-EFGH', extra: true } },
  ]) await assert.rejects(handleAccountAPI(bad));
  assert.equal(f.calls.length, 7);
});

test('Memory only returns a dedicated profile credential on explicit grant creation',async()=>{
 const f=fixture();
 const grant={id:'c'.repeat(24),token:'tmk_'+'a'.repeat(43),scopes:['profile:read'],expires_at:new Date().toISOString()};
 const path='/personal-memory';
 const issue=()=>handleAccountAPI({...f,path,method:'POST',body:{action:'grant'}});
 f.account.signedInRequest=async()=>grant;
 assert.deepEqual(await issue(),grant);
 await assert.rejects(handleAccountAPI({...f,path,method:'GET'}));
 await assert.rejects(handleAccountAPI({...f,path,method:'POST',body:{action:'save'}}));
 for(const change of [{token:'tms_'+'a'.repeat(43)},{scopes:['records:read']},{access_token:'unexpected'}]){
  f.account.signedInRequest=async()=>({...grant,...change});
  await assert.rejects(issue());
 }
});

test('conversation card decisions use only their named POST endpoints',async()=>{
 const f=fixture(),body={card_id:id},headers={'idempotency-key':'card-receipt'};
 for(const [prefix,actions] of [['personal-memory/cards',['save','undo','dismiss']],['library/collections/cards',['save','undo','dismiss','refresh']],['library/contacts',['undo']]]){
  for(const action of actions){
   const path='/'+prefix+'/'+action;
   await handleAccountAPI({...f,path,method:'POST',body,headers});
   assert.deepEqual(f.calls.at(-1),{path:path.slice(1),options:{method:'POST',body,receipt:'card-receipt',chatTools:false},epoch:7});
   await assert.rejects(handleAccountAPI({...f,path,method:'GET'}));
  }
  await assert.rejects(handleAccountAPI({...f,path:'/'+prefix+'/unknown',method:'POST',body,headers}));
 }
});

test('People can look up mentions and explicitly add a cited version from the Mac',async()=>{
 const f=fixture(),path='/library/contacts/notes',body={title:'Synthetic Lin'};
 await handleAccountAPI({...f,path,method:'POST',body});
 assert.equal(f.calls[0].path,'library/contacts/notes');
 const add={...f,path:path+'/add',method:'POST',body:{...body,record_id:id,version:1,quote:'Synthetic Lin'}};
 await assert.rejects(handleAccountAPI(add));
 await handleAccountAPI({...add,headers:{'idempotency-key':'add-mention'}});
 assert.equal(f.calls[1].options.receipt,'add-mention');
 await assert.rejects(handleAccountAPI({...f,path,method:'GET'}));
 await assert.rejects(handleAccountAPI({...f,path:path+'/other',method:'POST',body}));
 assert.equal(f.calls.length,2);
});
