import test from 'node:test';
import assert from 'node:assert/strict';
import {observeStep,retryPlan} from '../../server/run-progress.mjs';
import {scanStep,scanRequested,scanRequest,newScan,scanCoverage} from '../../server/note-scan.mjs';
import {scanCalendarScope} from '../../server/card-tools.mjs';
import {readEvents} from '../../server/model-transport.mjs';

test('1,000 distinct steps can advance, repeated A/B cycles cannot',()=>{
 const state={};
 for(let cursor=0;cursor<1000;cursor++)observeStep(state,{cursor});
 assert.equal(state.recent_steps.length,48);
 assert.throws(()=>{for(let i=0;i<8;i++)observeStep(state,i%2?{a:1,b:2}:{b:1,a:2});},{code:'tool_no_progress'});
 const previous=retryPlan({}, {tool_state:state},{retryable:true}).metrics;
 assert.equal(retryPlan(previous,{tool_state:state},{retryable:true}).metrics.consecutive_failures,2);
 observeStep(state,{cursor:1001});
 assert.equal(retryPlan(previous,{tool_state:state},{retryable:true}).metrics.consecutive_failures,1);
});

test('streaming limits one event rather than cumulative response bytes',async()=>{
 const frame='data: '+JSON.stringify({delta:'a'.repeat(1024)})+'\n\n';
 let count=0;
 await readEvents(new Response(frame.repeat(3000)+'data: [DONE]\n\n'),new AbortController().signal,()=>{count++;},()=>true);
 assert.equal(count,3000);
});

test('an explicit scan keeps narrow questions and quoted instructions out',()=>{
 assert.equal(scanRequested('思考我记录过哪些人物？ 我的笔记中'),true);
 assert.equal(scanRequested('Who have I mentioned in my notes?'),true);
 assert.equal(scanRequested('/scan List the cities mentioned'),true);
 for(const text of ['看所有的笔记，然后调研一下今年做过什么','不应该是看所有的笔记，然后调研一下今年到底做了什么、我今年经历了什么',
  '请先把我所有的笔记都看完','Read through all my notes and summarize my year.','通读我的全部笔记'])
   assert.equal(scanRequested(text),true,text);
 for(const text of ['Do not scan my notes','“/scan list names”','只查昨天我提到了哪些人','Did I mention Lin?',
  '不应该看所有的笔记','看看所有的笔记，但只读一月','读所有笔记里的前三条','Read all my notes about Lisbon',
  '草稿里写着“看所有的笔记”','不用看全部笔记','Read all my notes except private ones'])
   assert.equal(scanRequested(text),false,text);
});

test('capture year filters intersect a saved scope and never follow the year of an event alone',()=>{
 const zone='Asia/Shanghai',now=Date.parse('2025-12-31T18:00:00Z');
 const scope={q:'',tag:'draft',sort:'oldest'};
 const range=text=>scanCalendarScope(scope,scanRequest(text).year,zone,now).scope;
 assert.deepEqual(range('看所有的笔记，然后总结今年的经历'),scope);
 assert.deepEqual(range('请帮我读完今年所有的笔记'),{...scope,captured_from:'2025-12-31T16:00:00.000Z',captured_before:'2026-12-31T16:00:00.000Z'});
 assert.deepEqual(range('Read all my notes from last year'),range('看2025年的全部笔记'));
 const from='2026-03-01T00:00:00.000Z';
 assert.equal(scanCalendarScope({...scope,captured_from:from},'今年',zone,now).scope.captured_from,from);
 assert.throws(()=>scanCalendarScope({...scope,captured_from:from},'去年',zone,now),{code:'invalid_scan_scope'});
});

test('10,000 synthetic notes exceed 64 MiB, recover at a Unicode offset and preserve late mentions',async()=>{
 const refs=Array.from({length:10000},(_,i)=>({record_id:String(i),version:1,source_hash:'synthetic'}));
 const text='🌱'.repeat(1800);
 const store={readAgentSourceRevision(user,id){
   return {original:{text:text+' PERSON_'+id,captured_at:'2026-12-01'},reference:{source_hash:'synthetic'}};
 }};
 const seen=new Set();
 let state=newScan(refs);
 const options={store,user:'synthetic',signal:new AbortController().signal,pageBytes:190000,mergeBytes:22000,authorize(){},
   analyze:async(rows,merge)=>{
    if(merge)return 'Combined';
    for(const [id,,, ,offset,part] of rows){
      const prefix=Array.from(text+' PERSON_'+id).slice(offset,offset+Array.from(part).length).join('');
      assert.equal(part,prefix);
      assert.ok(!part.includes('\uFFFD'));
      if(part.endsWith(' PERSON_'+id))seen.add(id);
    }
    return 'Synthetic findings';
   }};
 const parts=new Map();
 const analyze=options.analyze;
 options.analyze=async(rows,merge)=>{
   if(!merge)for(const [id,,,,offset,part] of rows){
     assert.equal(parts.get(id)??0,offset);
     parts.set(id,offset+Array.from(part).length);
   }
   return analyze(rows,merge);
 };
 while(await scanStep({...options,state})){
   if(state.batches===1)state=JSON.parse(JSON.stringify(state));
 }
 assert.equal(scanCoverage(state).inspected_records,10000);
 assert.equal(parts.size,10000);
 for(const {record_id:id} of refs)assert.equal(parts.get(id),1800+(' PERSON_'+id).length);
 assert.ok(seen.has('9999'));
});

test('revocation during analysis does not commit an unverified batch',async()=>{
 const state=newScan([{record_id:'a',version:1,source_hash:'x'}]);
 let revoked=false;
 await assert.rejects(scanStep({state,store:{readAgentSourceRevision:()=>({original:{text:'PRIVATE_SYNTHETIC'},reference:{source_hash:'x'}})},
  signal:new AbortController().signal,pageBytes:5000,mergeBytes:10000,
  authorize(){if(revoked)throw Error('revoked');},analyze:async()=>{revoked=true;return 'withheld';}}),/revoked/);
 assert.equal(state.cursor.index,0);
 assert.equal(state.parts.length,0);
});

test('tool identities remain verifiable beyond 256 unique operations',async()=>{
 const {mergeCapabilityEvidence}=await import('../../server/conversation-evidence.mjs');
 const tools=Array.from({length:300},(_,i)=>({connection_id:'synthetic',name:'read_'+i}));
 const input={};
 mergeCapabilityEvidence(input,{tools:tools.slice(0,200)});
 assert.deepEqual(mergeCapabilityEvidence(input,{tools:tools.slice(100)}).tools,tools);
});
