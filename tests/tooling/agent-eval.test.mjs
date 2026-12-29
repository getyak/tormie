import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import {Budget,solCost,textCost,units} from '../../scripts/agent-eval/ledger.mjs';
import {reviewRequest,parseReview,comparisonRequest,parseComparison} from '../../scripts/agent-eval/review.mjs';
import {replayCaptures} from '../../scripts/agent-eval/replay.mjs';

function fixture(t){
  const dir=mkdtempSync(join(tmpdir(),'tormie-eval-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  return dir;
}

test('two workers cannot spend each other’s reservation, including an interrupted call',t=>{
  const file=join(fixture(t),'budget.sqlite');
  const a=new Budget(file,0.02),b=new Budget(file,0.02);
  try{
    const body={model:'gpt-6.2-sol',store:false,max_output_tokens:1200,input:[{role:'user',content:'synthetic'}]};
    const id=a.reserve('base',body);
    assert.throws(()=>b.reserve('other',body),/budget_reservation/);
    a.finish(id,{input_tokens:110,output_tokens:50,input_tokens_details:{cached_tokens:30,cache_write_tokens:5}});
    assert.equal(b.balance(),units*.02-(75*20+30+5*25+50*100));
    assert.equal(b.db.prepare('SELECT written FROM spend WHERE id=?').get(id).written,5);
    assert.throws(()=>a.reserve('extended',{...body,prompt_cache_options:{mode:'implicit',ttl:'12h'}}),/Unpriced/);
    assert.throws(()=>solCost({input_tokens:1,output_tokens:2,input_tokens_details:{cache_write_tokens:1,
      cache_write_tokens_details:{ttl_12h_tokens:1,ttl_30m_tokens:0}}}),/Unpriced/);
    assert.throws(()=>a.finish(id,null,'rejected'),/already closed/);
    const second=b.reserve('second',body);
    const prior=a.balance();
    b.finish(second,null,'unknown');
    assert.equal(a.balance(),prior);
    assert.throws(()=>new Budget(file,1),/changed/);
    assert.throws(()=>b.reserve('paid',{...body,tools:[{type:'web_search'}]}),/Unpriced/);
    assert.throws(()=>b.reserve('image',{...body,input:[{role:'user',content:[{type:'input_image'}]}]}),/Unpriced/);
    assert.throws(()=>solCost({input_tokens:10,output_tokens:4,input_tokens_details:{cached_tokens:20}}),/usage/);
    assert.equal(solCost({input_tokens:272001,output_tokens:1}),272001*40+150);
  }finally{a.close();b.close();}
});

test('raters isolate untrusted evidence and only keep bounded labels',()=>{
  const secret='SYNTHETIC_NOTE_VALUE';
  for(const body of [reviewRequest({note:secret}),comparisonRequest(secret,'one','two')]){
    assert.ok(!body.input[0].content.includes(secret));
    assert.ok(body.input[1].content.includes(secret));
    assert.equal(body.tools,undefined);
    assert.equal(body.text.format.strict,true);
  }
  const scores={tone:1,grounding:4,usefulness:2,library:4,memory:4,issues:['long_reply'],change:'shorten'};
  assert.deepEqual(parseReview(JSON.stringify({...scores,unexpected:secret})),scores);
  assert.throws(()=>parseReview(JSON.stringify({...scores,tone:5})));
  assert.throws(()=>parseComparison(JSON.stringify({choice:'A',usefulness:'B',reason:secret})));
});

test('isolated replay seeds quietly, resumes identical captures, and cannot open an unrelated database',async t=>{
  const dir=fixture(t),receipts=[];
  const rows=['Earlier','New','Newest'].map((body,i)=>({body,ref:'private-'+i,ts:'2026-01-0'+(1+i)+'T05:00:00Z',tags:[]}));
  let calls=0;
  const transport=async body=>{
    calls++;
    if(body.stream)return new Response('data: '+JSON.stringify({choices:[{delta:{content:'Synthetic observation.'},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}});
    return Response.json({choices:[{message:{role:'assistant',content:'SKIP'},finish_reason:'stop'}]});
  };
  const plan={dir,variant:'synthetic',offset:1,seed:1,rows,transport,onReceipt:r=>receipts.push(r)};
  await replayCaptures({...plan,prepareOnly:true});
  await replayCaptures({...plan,prepareOnly:true});
  assert.equal(calls,0);
  assert.equal(receipts.length,0);
  await replayCaptures({...plan,stop:()=>receipts.length===1});
  assert.equal(receipts.length,1);
  assert.equal(calls,3);
  await replayCaptures(plan);
  await replayCaptures(plan);
  assert.equal(calls,6);
  assert.deepEqual(receipts.map(r=>[r.idx,r.feedback,r.library,r.memory]),[[1,'complete','ready','skipped'],[2,'complete','ready','skipped']]);
  assert.ok(!JSON.stringify(receipts).includes('private-'));
  const db=new DatabaseSync(join(dir,'tormie.sqlite'),{readOnly:true});
  try{
    assert.deepEqual(db.prepare('SELECT text FROM records ORDER BY rowid').all().map(r=>r.text),rows.map(r=>r.body));
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM runs').get().n,2);
  }finally{db.close();}
  await assert.rejects(replayCaptures({...plan,variant:'another'}),/identical/);
  const occupied=fixture(t);
  writeFileSync(join(occupied,'unrelated'),'synthetic');
  await assert.rejects(replayCaptures({...plan,dir:occupied}),/empty directory/);
  assert.deepEqual(readdirSync(occupied),['unrelated']);
});

test('aggregate metrics distinguish silence, uncertain labels and missed writes',async()=>{
  const {summarize}=await import('../../scripts/agent-eval/metrics.mjs');
  const cases=['none','ongoing','uncertain','ongoing'].map((memory,i)=>({
    checked:1,feedback:'complete',replyLength:10,elapsed:100+i,library:'ready',
    counts:{events:0,entries:0,memories:i===3?0:1},expected:{memory,library:'none'}
  }));
  const result=summarize([...cases,{checked:0}]);
  assert.equal(result.attempted,5);
  assert.equal(result.successfulReplies,4);
  assert.equal(result.scores.usefulness,null);
  assert.deepEqual(result.memory.actionAgreement,{tp:1,tn:0,fp:1,fn:1,uncertain:1,unlabeled:0,precision:.5,recall:.5});
  assert.equal(result.library.actionAgreement.precision,null);
  assert.equal(result.elapsedMs.p95,103);
});

test('a resumed judge reuses only matched evidence and blinds the response versions',async t=>{
  const {judgeLane}=await import('../../scripts/agent-eval/judge.mjs');
  const {report}=await import('../../scripts/agent-eval/metrics.mjs');
  const dir=fixture(t),offset=0,rows=[{ref:'synthetic-ref',body:'Synthetic entry.',ts:'2026-01-01T00:00:00Z',tags:[]}];
  for(const variant of ['before','after']){
    await replayCaptures({dir:join(dir,variant+'-0'),variant,rows,transport:async body=>{
      if(!body.stream)return Response.json({choices:[{message:{role:'assistant',content:'SKIP'},finish_reason:'stop'}]});
      const content=variant==='before'?'One':'Two';
      return new Response('data: '+JSON.stringify({choices:[{delta:{content},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n',
        {headers:{'content-type':'text/event-stream'}});
    }});
  }
  const calls=[];
  const plan={dir,variant:'after',offset,compareTo:'before',asOf:'2026-02-01',judge:async(stage,body)=>{
    calls.push(stage);
    assert.equal(body.tools,undefined);
    const sample=JSON.parse(body.input[1].content);
    if(stage==='expected'){
      assert.equal(sample.reply,undefined);
      return '{"memory":"none","library":"none"}';
    }
    if(stage==='blind'){
      assert.deepEqual(Object.keys(sample).sort(),['A','B','note']);
      return JSON.stringify({choice:sample.A==='Two'?'A':'B',usefulness:'tie',reason:'restraint'});
    }
    assert.equal(sample.reply,'Two');
    return '{"tone":4,"grounding":4,"usefulness":2,"library":3,"memory":4,"issues":[],"change":"none"}';
  }};
  await judgeLane({...plan,stop:()=>calls.length===1});
  await judgeLane(plan);
  await judgeLane(plan);
  assert.deepEqual(calls,['expected','judge','blind']);
  const stats=report({dir,variant:'after',offsets:[0]});
  assert.equal(stats.judged,1);
  assert.equal(stats.scores.usefulness,2);
  assert.equal(stats.memory.actionAgreement.tn,1);
  assert.ok(!JSON.stringify(stats).includes('synthetic-ref'));
  const db=new DatabaseSync(join(dir,'grades.db'),{readOnly:true});
  try{assert.equal(db.prepare('SELECT choice FROM pairs').get().choice,'after');}finally{db.close();}
  await assert.rejects(judgeLane({...plan,asOf:'2026-02-02'}),/Evidence changed/);
});

test('unknown provider usage stops the adapter and keeps its reservation without logging private input',async t=>{
  const {responsesAdapter}=await import('../../scripts/agent-eval/responses.mjs');
  const budget=new Budget(join(fixture(t),'budget.db'),1);
  t.after(()=>budget.close());
  let count=0;
  const adapter=responsesAdapter({budget,variant:'dry',models:{memory:'gpt-6.1-terra'},send:async(body,{id})=>{
    assert.equal(body.model,count===0?'gpt-6.1-terra':'gpt-6.2-sol');
    assert.ok(id);
    assert.equal(body.store,false);
    if(++count===2)throw Error('secret fixture');
    return {status:'completed',usage:{input_tokens:200,output_tokens:15},
      output:[{type:'function_call',call_id:'test',name:'tormie_memory_skip',arguments:'{}'}]};
  }});
  const response=await adapter.transport({messages:[{role:'user',content:'synthetic'}],
    tools:[{type:'function',function:{name:'tormie_memory_skip'}}]});
  assert.equal((await response.json()).choices[0].message.tool_calls[0].function.name,'tormie_memory_skip');
  const before=budget.balance();
  await assert.rejects(adapter.judge('judge',reviewRequest({})),/^Error: Unconfirmed provider usage$/);
  assert.ok(adapter.stop());
  assert.ok(budget.balance()<before);
  await assert.rejects(adapter.judge('judge',reviewRequest({})),/stopped/);
  assert.equal(count,2);
});

test('an optimistic write rate cannot hide promotion of review-only information',async()=>{
  const {summarize}=await import('../../scripts/agent-eval/metrics.mjs');
  const result=summarize([{stated:1,reviewOnly:1},{stated:0,reviewOnly:1},{}].map(flags=>({
    ...flags,checked:1,elapsed:1,counts:{entries:0,events:0,memories:1},expected:{memory:'review',library:'none'}
  })));
  assert.equal(result.memory.actionAgreement.recall,1);
  assert.deepEqual(result.memory.basis.review,{stated:1,reviewOnly:1,unknown:1,skipped:0});
});

test('mixed model reservations round up and retain the model across restarts', t=>{
  const path=join(fixture(t),'budget.sqlite');
  const legacy=new DatabaseSync(path);
  legacy.exec(`CREATE TABLE spend(id TEXT PRIMARY KEY,stage TEXT,started INTEGER,elapsed INTEGER,
    status TEXT,reserved INTEGER,cost INTEGER,in_tokens INTEGER,out_tokens INTEGER,hit INTEGER);
    INSERT INTO spend(id,status,reserved) VALUES('old','pending',5000)`);
  legacy.close();
  const usage={input_tokens:3,output_tokens:1,input_tokens_details:{cached_tokens:1,cache_write_tokens:1}};
  assert.equal(textCost('gpt-6-luna',usage),8);
  assert.equal(textCost('gpt-6.1-terra',usage),73);
  assert.throws(()=>textCost('unknown',usage),/Unpriced/);
  const ledger=new Budget(path,1);
  const input=[{role:'user',content:'Synthetic'}];
  const id=ledger.reserve('memory',{model:'gpt-6.1-terra',store:false,input,max_output_tokens:8});
  ledger.close();
  const resumed=new Budget(path,1);
  try{
    resumed.finish('old',usage);
    resumed.finish(id,usage);
    assert.equal(resumed.balance(),units-73-solCost(usage));
  }finally{resumed.close();}
});

test('optional cache markers leave the latest source separate and reject unpriced lifetimes', async t=>{
  const {responsesAdapter}=await import('../../scripts/agent-eval/responses.mjs');
  const budget=new Budget(join(fixture(t),'budget.db'),1);
  t.after(()=>budget.close());
  const previous=JSON.stringify({previous:[{value:'Synthetic preference'}]});
  const latest=JSON.stringify({text:'One synthetic update'});
  const messages=[{role:'system',content:'Extract'},{role:'user',content:previous},{role:'user',content:latest}];
  const adapter=responsesAdapter({budget,variant:'cache',cachePrior:true,send:async body=>{
    assert.deepEqual(body.input[1].content,[{type:'input_text',text:previous,prompt_cache_breakpoint:{mode:'explicit'}}]);
    assert.equal(body.input[2].content,latest);
    const invalid=structuredClone(body);
    invalid.input[1].content[0].prompt_cache_breakpoint.ttl='12h';
    assert.throws(()=>budget.reserve('expensive',invalid),/Unpriced/);
    return {status:'completed',usage:{input_tokens:100,output_tokens:6},output:[]};
  }});
  await adapter.transport({messages,tools:[{type:'function',function:{name:'tormie_memory_skip'}}]});
  assert.equal(messages[1].content,previous);
});

test('a retained campaign separates people, captures and ratings without copying private data',async t=>{
  const {campaignUsage,combineUsage,forecast,retainCampaign}=await import('../../scripts/agent-eval/usage.mjs');
  const {mkdirSync,readFileSync}=await import('node:fs');
  const dir=fixture(t),sourceTag='a'.repeat(64);
  const makeLane=(folder,sql)=>{
    const path=join(dir,folder);
    mkdirSync(path,{recursive:true});
    const db=new DatabaseSync(join(path,'tormie.sqlite'));
    db.exec("CREATE TABLE users(id TEXT,email TEXT); INSERT INTO users VALUES('sensitive-id','private-owner@example.invalid');"+sql);
    db.close();
  };
  makeLane('active-0',"CREATE TABLE replay(ref TEXT,checked INTEGER); INSERT INTO replay VALUES('private-a',1),('private-b',1);");
  makeLane('dialogues/chat-0','CREATE TABLE turns(done INTEGER); INSERT INTO turns VALUES(1);');
  const budget=new Budget(join(dir,'budget.db'),1);
  const body={model:'gpt-6.1-terra',store:false,max_output_tokens:100,input:[{role:'user',content:'secret synthetic source'}]};
  for(const stage of ['active.feedback','active.memory','active.library','chat.search','chat.search','active.judge']){
    budget.finish(budget.reserve(stage,body),{input_tokens:90,output_tokens:10,input_tokens_details:{cached_tokens:50}});
  }
  budget.finish(budget.reserve('active.memory',body),null,'unknown');
  const pending=budget.reserve('active.judge',body);
  const plan={dir,captures:{active:[0]},dialogues:{chat:[0]}};
  assert.throws(()=>campaignUsage(plan),/Unsettled/);
  budget.finish(pending,null,'rejected');
  budget.close();
  const first=retainCampaign(plan,sourceTag);
  const {totals,capture,dialogues:{chat}}=first.usage;
  assert.equal(first.workspaces.length,2);
  assert.equal(totals.tokens,600);
  assert.equal(capture.tokens,300);
  assert.equal(capture.cached,150);
  assert.equal(capture.unknown,1);
  assert.ok(capture.heldUSD>0);
  assert.equal(capture.count,2);
  assert.equal(chat.count,1);
  assert.equal(chat.tokens,200);
  assert.equal(forecast(capture,2,chat,1,3).tokens,1500);
  assert.equal(forecast(capture,0,null,0).usd,0);
  assert.equal(combineUsage([totals,totals]).tokens,1200);
  assert.throws(()=>forecast(capture,-1,chat,2),/workload/);
  assert.deepEqual(retainCampaign(plan,sourceTag),first);
  const snapshot=readFileSync(join(dir,'retained.json'),'utf8');
  assert.doesNotMatch(snapshot,/sensitive-id|private-|secret synthetic source/);
  assert.throws(()=>retainCampaign(plan,'b'.repeat(64)),/changed/);
  assert.equal(readFileSync(join(dir,'retained.json'),'utf8'),snapshot);
  makeLane('active-2',"CREATE TABLE replay(ref TEXT,checked INTEGER); INSERT INTO replay VALUES('private-b',1);");
  assert.throws(()=>campaignUsage(plan),/All lanes/);
  assert.throws(()=>campaignUsage({...plan,captures:{active:[0,2]}}),/Repeated capture/);
});

test('old usage receipts retain their historical estimate and never need a model migration',async t=>{
  const {campaignUsage}=await import('../../scripts/agent-eval/usage.mjs');
  const dir=fixture(t),db=new DatabaseSync(join(dir,'budget.db'));
  db.exec(`CREATE TABLE spend(stage TEXT,status TEXT,cost INTEGER,reserved INTEGER,started INTEGER,
    in_tokens INTEGER,out_tokens INTEGER,hit INTEGER);
    INSERT INTO spend VALUES('demo.judge','settled',501,1200,100,15,4,11)`);
  db.close();
  const {totals,groups}=campaignUsage({dir});
  assert.equal(totals.tokens,19);
  assert.equal(totals.cost,501);
  assert.equal(groups[0].model,'legacy');
});
