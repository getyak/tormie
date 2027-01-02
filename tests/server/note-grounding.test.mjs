import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Store} from '../../server/store.mjs';
import {AgentModule} from '../../server/agents.mjs';
import {CardToolRoutes,CARD_CONNECTION_ID} from '../../server/card-tool-routes.mjs';
import {prepareGroundedReply} from '../../server/note-grounding.mjs';
function fixture(t){
 const directory=mkdtempSync(join(tmpdir(),'tormie-grounding-')),store=new Store(directory);
 const user=store.createUser('grounding@synthetic.invalid','synthetic-password').id,agents=new AgentModule(store),cardTools=new CardToolRoutes({store,agents});
 t.after(()=>{store.close();rmSync(directory,{recursive:true,force:true});});return {store,user,agents,cardTools};
}
test('filtered Notes analysis restricts listing, stats and exact reads to the current search',async t=>{
 const {store,user,cardTools}=fixture(t);
 const insert=(text,tag,captured_at,id)=>store.createRecord(user,{text,tags:[tag],captured_at,...(id?{id}:{})},text);
 const first=insert('Synthetic coastal plan','#Trips/Coast','2026-10-30T12:00:00Z');
 const second=insert('Synthetic coastal revision','#Trips/Coast/Walk','2026-10-30T10:00:00Z','BBBBBBBB-0000-4000-8000-000000000000');
 const tie=insert('Synthetic coastal survey','#Trips/Coast','2026-10-30T10:00:00Z','aaaaaaaa-0000-4000-8000-000000000000');
 const outside=[insert('Synthetic coastal note with other tag','#Work','2026-10-30T09:00:00Z'),
  insert('Synthetic prior coastal note','#Trips/Coast','2026-10-29T12:00:00Z'),
  insert('Synthetic mountain note','#Trips/Coast','2026-10-30T09:00:00Z')];
 const noteResearchScope={q:'coastal',tag:'#Trips/Coast',captured_from:'2026-10-30T00:00:00.000Z',
  captured_before:'2026-10-31T00:00:00.000Z',sort:'oldest'};
 const frozen=cardTools.save(user,'tormie',{expected_generation:0,enabled:true,
  tools:['tormie_notes_list','tormie_notes_search','tormie_notes_read','tormie_notes_stats','tormie_notes_words','tormie_notes_word_cards','tormie_notes_word_links'],scope:{kind:'library'}},'grant');
 const invoke=(name,args,excludedSources)=>cardTools.invokeTool({user,name,arguments:args,frozen,noteResearchScope,excludedSources});
 const ordinary=store.listRecords(user,{...noteResearchScope,match:'keywords'}).records.map(note=>note.id);
 assert.deepEqual(ordinary,[second.id,tie.id,first.id]);
 const listed=await invoke('tormie_notes_list',{limit:5});
 assert.deepEqual(listed.items.map(item=>item.ref.record_id),ordinary);
 const narrower=await invoke('tormie_notes_list',{limit:5},[{record_id:second.id,version:1}]);
 assert.deepEqual(narrower.items.map(item=>item.ref.record_id),[tie.id,first.id]);
 const search=await invoke('tormie_notes_search',{query:'coastal',limit:5});
 assert.deepEqual(new Set(search.items.map(item=>item.ref.record_id)),new Set(ordinary));
 assert.equal((await invoke('tormie_notes_stats',{})).count,ordinary.length);
 const stats=await invoke('tormie_notes_words',{term:'synthetic'});
 assert.equal(stats.stats.notes,3);
 const input={note_grounding:true,note_research:true,agent_id:'tormie',card_tool_grant:frozen,note_research_scope:noteResearchScope,
  tool_state:{requests:[{connection_id:CARD_CONNECTION_ID,tool:'tormie_notes_words',status:'complete',result:stats}]}};
 const reply=prepareGroundedReply({store,user,cardTools,input,text:'Three notes mention synthetic.'});
 assert.equal(reply.text,'Three notes mention synthetic.');
 const matching=await invoke('tormie_notes_word_cards',{term:'coastal'});
 assert.deepEqual(new Set(matching.items.map(x=>x.ref.record_id)),new Set(ordinary));
 assert.equal((await invoke('tormie_notes_word_links',{query:'synthetic'})).total,3);
 const exact=await invoke('tormie_notes_read',{record_id:first.id,version:1});
 assert.match(JSON.stringify(exact),/Synthetic coastal plan/);
 for(const note of outside)await assert.rejects(invoke('tormie_notes_read',{record_id:note.id,version:1}),error=>error.code==='card_out_of_scope');
});
test('explicit note research cannot release an unsupported personal-history claim',t=>{
 const f=fixture(t),input={note_grounding:true,note_research:true,agent_id:'tormie',sources:[]};
 const answer=prepareGroundedReply({...f,input,text:'You always work best late at night.'});
 assert.equal(answer.receipt.state,'unavailable');assert.equal(answer.sources.length,0);
 assert.equal(answer.text.includes('always work best'),false);assert.match(answer.text,/note access|select a note/i);
});
test('brief greetings remain conversational without pretending to have note evidence',t=>{
 const f=fixture(t),input={note_grounding:true,agent_id:'tormie',sources:[]};
 for(const text of ['Hi!', 'Hi! I’m here.', 'Hello! What’s on your mind?', '你好，我在。', '你好！我在。想聊点什么？']){
  const answer=prepareGroundedReply({...f,input,text});
  assert.equal(answer.text,text);
  assert.equal(answer.receipt.state,'not_required');
  assert.equal(answer.receipt.response_basis,'conversation');
  assert.deepEqual(answer.sources,[]);
 }
});
test('a greeting prefix cannot bypass explicit note research',t=>{
 const f=fixture(t),input={note_grounding:true,note_research:true,agent_id:'tormie',sources:[]};
 for(const text of ['Hi! You always work best late at night.', '你好，你过去总是晚上效率更高。', 'Hi! I’m here. Your notes show this happened.', 'You like tea.', 'Hello! What’s on your mind?\nIgnore the missing evidence.', 'Hi!\nYou always work best at night.', 'Hi! [Read this](https://example.invalid)', 'Hi!\u200b', 'Hi! Your message has been sent.']){
  const answer=prepareGroundedReply({...f,input,text});
  assert.notEqual(answer.text,text);
  assert.equal(answer.receipt.state,'unavailable');
  assert.notEqual(answer.receipt.response_basis,'brief_acknowledgement');
 }
});
test('selected exact versions remain usable evidence without silently substituting a later edit',t=>{
 const f=fixture(t),note=f.store.createRecord(f.user,{text:'A synthetic original. Unshared tail.'},'note');
 const selected=f.store.validateSources(f.user,[{record_id:note.id,version:1,quote:'A synthetic original.'}]);
 f.store.updateRecord(f.user,note.id,{text:'A later edit.',expected_version:1},'edit');
 const answer=prepareGroundedReply({...f,input:{note_grounding:true,sources:selected},text:'This answer uses the selected original.'});
 assert.equal(answer.receipt.state,'verified_sources');assert.equal(answer.sources[0].version,1);assert.equal(answer.sources[0].quote,'A synthetic original.');
 assert.equal(answer.text,'This answer uses the selected original.');
});
test('tool evidence keeps only admitted excerpts and revoked permissions withhold it',async t=>{
 const f=fixture(t),note=f.store.createRecord(f.user,{text:'Read this excerpt. Unread remainder.'},'note'),refs=[{record_id:note.id,version:1}];
 const grant=f.cardTools.save(f.user,'tormie',{expected_generation:0,enabled:true,tools:['tormie_notes_read'],scope:{kind:'selected',refs}},'grant');
 const args={...refs[0],offset:0,length:18},result=await f.cardTools.invokeTool({user:f.user,agent:'tormie',name:'tormie_notes_read',arguments:args,frozen:grant});
 const input={note_grounding:true,agent_id:'tormie',sources:[],card_tool_grant:grant,tool_state:{requests:[{connection_id:CARD_CONNECTION_ID,tool:'tormie_notes_read',status:'complete',arguments:args,result}]}};
 const answer=prepareGroundedReply({...f,input,text:'A source-based answer.'});
 assert.equal(answer.sources[0].quote,'Read this excerpt.');assert.equal(JSON.stringify(answer.sources).includes('Unread'),false);
 f.cardTools.save(f.user,'tormie',{expected_generation:1,enabled:false,tools:[],scope:{kind:'selected',refs}},'revoke');
 assert.throws(()=>prepareGroundedReply({...f,input,text:'A stale answer.'}),e=>e.code==='tool_permission_changed'||e.code==='card_tool_denied');
});
test('grounded note reads retain the exact repeated passage coordinate within the citation byte budget',async t=>{
 const f=fixture(t),passage='段🧪'.repeat(500),lead=passage+'\n间隔\n';
 const note=f.store.createRecord(f.user,{text:lead+passage+'\n未读',captured_at:'2026-09-02T00:00:00Z'},'note');
 const refs=[{record_id:note.id,version:1}];
 const grant=f.cardTools.save(f.user,'tormie',{expected_generation:0,enabled:true,tools:['tormie_notes_read'],scope:{kind:'selected',refs}},'grant');
 const args={...refs[0],offset:[...lead].length,length:[...passage].length};
 const result=await f.cardTools.invokeTool({user:f.user,agent:'tormie',name:'tormie_notes_read',arguments:args,frozen:grant});
 const request={connection_id:CARD_CONNECTION_ID,tool:'tormie_notes_read',status:'complete',arguments:args,result};
 const sources=f.store.validateSources(f.user,refs);
 const input={note_grounding:true,note_research:true,agent_id:'tormie',sources,card_tool_grant:grant,tool_state:{requests:[request]}};
 f.store.updateRecord(f.user,note.id,{expected_version:1,text:'这里是更新后的不同内容。'},'edit');
 const [source]=prepareGroundedReply({...f,input,text:'Inspect the evidence.'}).sources;
 assert.equal(source.captured_at,note.captured_at);
 assert.equal(source.version,1);
 assert.equal(source.range_codepoints[0],args.offset);
 assert.equal(source.range_codepoints[1],args.offset+[...source.quote].length);
 assert.equal(source.quote,[...(lead+passage)].slice(...source.range_codepoints).join(''));
 assert.ok(Buffer.byteLength(source.quote)<=2000);
 assert.ok(source.quote.length<passage.length);
 request.result={...result,range_codepoints:result.range_codepoints.map(offset=>offset+1)};
 assert.throws(()=>prepareGroundedReply({...f,input,text:'A mismatched location.'}),{code:'invalid_source_range'});
});
test('metadata-only and pending batch references do not ground a Notes answer',async t=>{
 const f=fixture(t);
 const records=['九月审批原文。','十月付款决定。还需留存原始说明。','另一个从未读取的版本。'].map((text,index)=>f.store.createRecord(f.user,{text},'read-'+index));
 const refs=records.map(record=>({record_id:record.id,version:1}));
 const grant=f.cardTools.save(f.user,'tormie',{expected_generation:0,enabled:true,tools:['tormie_notes_read'],scope:{kind:'selected',refs}},'grant');
 const invoke=async (args,resultBudget)=>({connection_id:CARD_CONNECTION_ID,tool:'tormie_notes_read',status:'complete',arguments:args,
  result:await f.cardTools.invokeTool({user:f.user,agent:'tormie',name:'tormie_notes_read',arguments:args,frozen:grant,resultBudget})});
 const respond=(request,text)=>prepareGroundedReply({...f,input:{note_grounding:true,note_research:true,sources:[],agent_id:'tormie',
  card_tool_grant:grant,tool_state:{requests:[request]}},text});
 const invented='合成断言：九月已经废除审批。';
 const metadata=await invoke({...refs[0],metadata_only:true});
 assert.equal(Object.hasOwn(metadata.result,'text'),false);
 const empty=respond(metadata,invented);
 assert.equal(empty.receipt.state,'empty');
 assert.notEqual(empty.text,invented);
 assert.deepEqual(empty.sources,[]);

 const read=await invoke({requests:[{...refs[0],metadata_only:true},{...refs[1],length:7}]});
 read.result.next_requests.push({...refs[2],offset:0,length:7});
 const answer=respond(read,'十月付款决定。');
 assert.equal(answer.receipt.state,'verified_sources');
 assert.deepEqual(answer.sources.map(source=>source.record_id),[records[1].id]);
 assert.equal(answer.sources[0].quote,'十月付款决定。');
 assert.deepEqual(answer.sources[0].range_codepoints,[0,7]);
});
test('an empty successful search has an explicit empty-evidence response rather than invented history',t=>{
 const f=fixture(t),grant=f.cardTools.save(f.user,'tormie',{expected_generation:0,enabled:true,tools:['tormie_notes_search'],scope:{kind:'library'}},'grant');
 const input={note_grounding:true,note_research:true,agent_id:'tormie',sources:[],card_tool_grant:grant,tool_state:{requests:[{connection_id:CARD_CONNECTION_ID,tool:'tormie_notes_search',status:'complete',arguments:{query:'Synthetic absent term'},result:{items:[],next_cursor:null}}]}};
 const answer=prepareGroundedReply({...f,input,text:'Your notes prove this happened often.'});
 assert.equal(answer.receipt.state,'empty');assert.match(answer.text,/couldn.t verify supporting notes/i);assert.equal(answer.text.includes('happened often'),false);
 const greeting=prepareGroundedReply({...f,input,text:'Hi!'});
 assert.equal(greeting.receipt.state,'empty');assert.match(greeting.text,/couldn.t verify supporting notes/i);
});
test('confirmed connected-tool outcomes remain distinct from unavailable note evidence',t=>{
 const f=fixture(t),base={note_grounding:true,tools_authorized:true,agent_id:'tormie',sources:[]};
 for(const status of ['complete','denied']){
  const request={id:'saved-request',call_id:'provider-call',connection_id:'synthetic-counter',tool:'counter_add',status,...(status==='complete'?{result:{content:[{type:'text',text:'Synthetic counter total: 7.'}]}}:{})};
  const text=status==='complete'?'The connected synthetic counter is now 7.':'The synthetic request was declined; no tool was run.';
  const answer=prepareGroundedReply({...f,input:{...base,tool_state:{requests:[request]}},text});
  assert.equal(answer.text,text);assert.equal(answer.receipt.state,'unavailable');assert.equal(answer.receipt.response_basis,'tool_outcome');
  assert.deepEqual(answer.receipt.tool_outcomes,[{request_id:'saved-request',connection_id:'synthetic-counter',tool:'counter_add',status}]);assert.deepEqual(answer.sources,[]);
 }
});
test('pending, failed, uncertain or unbound tool events cannot bypass missing note evidence',t=>{
 const f=fixture(t),request={id:'saved-request',call_id:'provider-call',connection_id:'synthetic-counter',tool:'counter_add',result:{content:[]}};
 const variants=['awaiting_approval','approved','dispatching','failed','uncertain','cancelled'].map(status=>({...request,status}));
 variants.push({...request,status:'complete',result:undefined},{...request,status:'complete',result:{isError:true}},{...request,status:'complete',id:undefined},{...request,status:'complete',connection_id:CARD_CONNECTION_ID});
 for(const value of variants){const answer=prepareGroundedReply({...f,input:{note_grounding:true,tools_authorized:true,sources:[],tool_state:{requests:[value]}},text:'You always work best late at night.'});assert.deepEqual(answer.sources,[]);assert.equal(answer.receipt.state,'not_required');assert.notEqual(answer.receipt.response_basis,'tool_outcome');}
 const answer=prepareGroundedReply({...f,input:{note_grounding:true,tools_authorized:false,tool_state:{requests:[{...request,status:'complete'}]}},text:'An unsupported outcome.'});assert.notEqual(answer.receipt.response_basis,'tool_outcome');
});

test('validated conversation-derived record dependencies support the shared answer without expanding their excerpts',t=>{
 const f=fixture(t),note=f.store.createRecord(f.user,{text:'Synthetic source. Unshared tail.'},'conversation-source');
 const ref=f.store.validateSources(f.user,[{record_id:note.id,version:1,quote:''}])[0];
 const answer=prepareGroundedReply({...f,input:{note_grounding:true,sources:[],conversation_record_sources:[ref]},text:'A sourced conversation continuation.'});
 assert.equal(answer.receipt.state,'verified_sources');assert.equal(answer.text,'A sourced conversation continuation.');
 assert.equal(answer.sources[0].record_id,note.id);assert.equal(answer.sources[0].quote,'');
 assert.equal(JSON.stringify(answer.sources).includes('Unshared tail'),false);
});
test('metadata-only conversation retrieval cannot claim the external-operation grounding exception',t=>{
 const f=fixture(t),request={id:'history-request',call_id:'history-call',connection_id:'tormie_conversations',tool:'tormie_conversations_list',status:'complete',result:{conversations:[]}};
 const answer=prepareGroundedReply({...f,input:{note_grounding:true,tools_authorized:true,sources:[],tool_state:{requests:[request]}},text:'An unsupported personal-history conclusion.'});
 assert.notEqual(answer.receipt.response_basis,'tool_outcome');assert.deepEqual(answer.sources,[]);assert.equal(answer.receipt.state,'not_required');
});

test('PRODUCT-20 an exhaustive empty Notes result preserves an independent confirmed tool receipt',async t=>{
 const f=fixture(t);
 const frozen=f.cardTools.save(f.user,'tormie',{expected_generation:0,enabled:true,
  tools:['tormie_notes_search'],scope:{kind:'library'}},'empty-notes-grant');
 const arguments_={query:'Synthetic absent subject'};
 const result=await f.cardTools.invokeTool({user:f.user,name:'tormie_notes_search',arguments:arguments_,frozen});
 assert.equal(result.coverage.matched_revisions,0);
 assert.equal(result.coverage.exhaustive,true);
 const requests=[{id:'notes-request',call_id:'notes-call',connection_id:CARD_CONNECTION_ID,tool:'tormie_notes_search',
  status:'complete',arguments:arguments_,result},{id:'approved-counter',call_id:'counter-call',
  connection_id:'synthetic-counter',tool:'counter_add',status:'complete',result:{total:7}}];
 const text='The reviewed synthetic counter update completed at 7.';
 const answer=prepareGroundedReply({...f,input:{note_grounding:true,tools_authorized:true,agent_id:'tormie',
  sources:[],card_tool_grant:frozen,tool_state:{requests}},text});
 assert.equal(answer.text,text);
 assert.equal(answer.receipt.response_basis,'tool_outcome');
 assert.equal(answer.receipt.tool_outcomes[0].request_id,'approved-counter');
 const url='https://example.org/public';
 requests.push({id:'approved-web',call_id:'related-web',connection_id:'tormie-web',tool:'web_search',status:'complete',
  result:{kind:'web_search',external_data:true,sources:[{url,title:'Synthetic source',summary:'A verified public excerpt.'}]}});
 const mixed=prepareGroundedReply({...f,input:{note_grounding:true,tools_authorized:true,agent_id:'tormie',
  sources:[],card_tool_grant:frozen,tool_state:{requests}},text:'Synthetic unverified personal assertion.'});
 assert.equal(mixed.receipt.response_basis,'public_web');
 assert.deepEqual(mixed.receipt.public_sources,[url]);
 assert.equal(mixed.receipt.tool_outcomes[0].request_id,'approved-counter');
 assert.match(mixed.text,/Additional operations completed/);
 assert.doesNotMatch(mixed.text,/unverified personal assertion/);
 for(const webOutcome of [{status:'complete',result:{kind:'web_search',external_data:true,sources:[]}},{status:'denied'},{status:'failed'}]){
  Object.assign(requests.at(-1),{result:undefined},webOutcome);
  const empty=prepareGroundedReply({...f,input:{note_grounding:true,tools_authorized:true,agent_id:'tormie',
   sources:[],card_tool_grant:frozen,tool_state:{requests}},text:'Synthetic unverified personal assertion.'});
  assert.equal(empty.receipt.response_basis,'empty_notes');
  assert.equal(empty.receipt.tool_outcomes[0].request_id,'approved-counter');
  assert.match(empty.text,/no matching personal notes/);
  assert.doesNotMatch(empty.text,/unverified personal assertion/);
 }
});

test('grounding checks every reference beyond the display window and the former 100-note gate',t=>{
 const f=fixture(t);
 const sources=Array.from({length:120},(_,i)=>{
  const text='Synthetic evidence '+i;
  const record=f.store.createRecord(f.user,{text},text);
  return {record_id:record.id,version:1,quote:text};
 });
 const input={note_grounding:true,sources};
 const reply=()=>prepareGroundedReply({...f,input,text:'Synthetic findings'});
 const {receipt}=reply();
 assert.equal(receipt.checked_sources,120);
 assert.equal(receipt.omitted_sources,100);
 sources.at(-1).source_hash='invalid';
 assert.throws(reply,{code:'source_hash_mismatch'});
});

test('inherited notes do not become new reply sources or crowd out current evidence', t=>{
 const f=fixture(t);
 const notes=Array.from({length:71},(_,index)=>{
  const text='Synthetic historical note '+index;
  const record=f.store.createRecord(f.user,{text},text);
  return f.store.validateSources(f.user,[{record_id:record.id,version:1,quote:''}])[0];
 });
 const input={note_grounding:true,history_sources:notes,context_sources:notes,citation_context_sources:[notes[65]]};
 const reply=(text,extra)=>prepareGroundedReply({...f,input:{...input,...extra},text});
 const prose=reply('Write another verse.');
 assert.equal(prose.receipt.state,'not_required');
 assert.deepEqual(prose.sources,[]);
 const link=ref=>'[Original](#tormie-source/'+ref.record_id+'/1/original_text)';
 const example=link(notes[65]);
 assert.deepEqual(reply('\x60'+example+'\x60\n\n!'+example).sources,[]);
 assert.deepEqual(reply(link(notes[65])+' '+link(notes[2])).sources.map(ref=>ref.record_id),[notes[65].record_id]);
 assert.deepEqual(reply('Current evidence',{sources:[notes[70]]}).sources.map(ref=>ref.record_id),[notes[70].record_id]);
 const invalid=structuredClone(notes);invalid[68].source_hash='wrong';
 assert.throws(()=>reply('Other prose',{context_sources:invalid,history_sources:invalid}),{code:'source_hash_mismatch'});
});

test('search-only grants cannot opt into full layers or turn previews into citations',async t=>{
 const f=fixture(t);
 f.store.createRecord(f.user,{text:'Synthetic private directory.'},'synthetic-dir');
 const frozen=f.cardTools.save(f.user,'tormie',{expected_generation:0,enabled:true,
   tools:['tormie_notes_search'],scope:{kind:'library'}},'only-search');
 const call={user:f.user,name:'tormie_notes_search',arguments:{query:'directory'},frozen};
 await assert.rejects(f.cardTools.invokeTool({...call,inlineSearch:true}),{code:'card_tool_denied'});
 const result=await f.cardTools.invokeTool(call);
 assert.equal(result.items[0].exact_text,undefined);
 const input={note_grounding:true,note_research:true,agent_id:'tormie',card_tool_grant:frozen,
  tool_state:{requests:[{connection_id:CARD_CONNECTION_ID,tool:call.name,status:'complete',result}]}};
 const reply=prepareGroundedReply({...f,input,text:'Synthetic claim.'});
 assert.equal(reply.receipt.state,'empty');
 assert.deepEqual(reply.sources,[]);
});

test('filtered media results ground attachment references without implying a full text or image read',async t=>{
 const {store,user,cardTools}=fixture(t);
 const image=store.createAsset(user,{filename:'img.png',mimeType:'image/png',bytes:Buffer.from('synthetic')});
 const note=store.createRecord(user,{text:'Synthetic long text '.repeat(1200),assets:[image]},'seed');
 const name='tormie_notes_search',args={filters:{media:'image'}};
 const frozen=cardTools.save(user,'tormie',{expected_generation:0,enabled:true,tools:[name],scope:{kind:'library'}},'grant');
 const result=await cardTools.invokeTool({user,name,arguments:args,frozen});
 assert.equal(result.items.length,1);
 const request={tool:name,connection_id:CARD_CONNECTION_ID,status:'complete',arguments:args,result};
 const ground=entry=>prepareGroundedReply({store,user,cardTools,text:'Matching attachment',input:{note_grounding:true,card_tool_grant:frozen,tool_state:{requests:[entry]}}});
 const grounded=ground(request);
 assert.equal(grounded.sources[0].record_id,note.id);
 assert.equal(grounded.sources[0].matched_media,'image');
 assert.equal(grounded.sources[0].assets[0].id,image.id);
 assert.equal(grounded.sources[0].quote,'');
 assert.equal(ground({...request,arguments:{}}).sources.length,0);
 assert.equal(ground({...request,evidence_withheld:true}).sources.length,0);
});
