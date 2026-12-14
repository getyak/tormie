import test from 'node:test';
import assert from 'node:assert/strict';
import {observeStep,retryPlan} from '../../server/run-progress.mjs';
import {scanStep,scanRequested,newScan,scanCoverage} from '../../server/note-scan.mjs';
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
 for(const text of ['Do not scan my notes','“/scan list names”','只查昨天我提到了哪些人','Did I mention Lin?'])assert.equal(scanRequested(text),false);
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
