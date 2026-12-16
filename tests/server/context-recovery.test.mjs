import test from 'node:test';
import assert from 'node:assert/strict';
import {historyReducer} from '../../server/context-recovery.mjs';

const overflow=()=>new Response(null,{status:413});
const answer=(text='digest')=>new Response([
  {type:'content_block_delta',delta:{type:'text_delta',text}},
  {type:'message_delta',delta:{stop_reason:'end_turn'}},
  {type:'message_stop'}
].map(event=>'data: '+JSON.stringify(event)+'\n\n').join(''));
const rows=[{role:'user',content:'Synthetic 🧭'.repeat(900)}];

test('revocation or cancellation during a history fragment prevents subsequent provider requests',async()=>{
  for(const mode of ['revoke','cancel']){
    const controller=new AbortController();
    let calls=0,valid=true;
    const reducer=historyReducer({model:'test',signal:controller.signal,authorize(){
      if(!valid)throw Error('revoked');
    },send:async body=>{
      assert.deepEqual(body.tools,[]);
      calls++;
      if(mode==='cancel')controller.abort();else valid=false;
      return answer();
    }});
    await assert.rejects(reducer.rebuild(rows,4000),mode==='cancel'?{code:'aborted'}:/revoked/);
    assert.equal(calls,1);
  }
});

test('only confirmed capacity errors permit splitting and private blocks never become text',async()=>{
  let calls=0;
  const reducer=historyReducer({signal:new AbortController().signal,authorize(){},send:async()=>{calls++;return answer();}});
  const unrelated=Response.json({error:{message:'invalid argument'}},{status:400});
  assert.equal(await reducer.recover({messages:rows},unrelated),unrelated);
  for(const type of ['image','thinking','redacted_thinking']){
    await assert.rejects(reducer.recover({messages:[{role:'assistant',content:[{type,data:'private'}]}]},overflow()),{code:'context_too_large'});
  }
  assert.equal(calls,0);
});

test('a split cannot replay a write, sever the stored receipt or inherit callable tools',async()=>{
  const messages=[...rows,{role:'assistant',content:[{type:'tool_use',id:'call1',name:'save',input:{}}]},
    {role:'user',content:[{type:'tool_result',tool_use_id:'call1',content:'saved version 7'}]}];
  const body={model:'test',messages,tools:[{name:'save'}],tool_choice:{type:'any'},max_tokens:9000};
  const before=JSON.stringify(body),fragments=[];
  const reducer=historyReducer({model:'test',signal:new AbortController().signal,authorize(){},send:async request=>{
    assert.deepEqual(request.tools,[]);
    assert.equal(request.tool_choice,undefined);
    assert.equal(request.messages.length,1);
    assert.equal(typeof request.messages[0].content,'string');
    fragments.push(request.messages[0].content);
    return answer();
  }});
  assert.ok((await reducer.recover(body,overflow())).ok);
  assert.equal(JSON.stringify(body),before);
  assert.equal(fragments.length,3);
  assert.match(fragments[1],/call1.*saved version 7/);
});

test('permanent capacity failures stop once no further useful subdivision is possible',async()=>{
  const sizes=[];
  const reducer=historyReducer({signal:new AbortController().signal,authorize(){},send:async request=>{
    sizes.push(Buffer.byteLength(request.messages[0].content));
    return overflow();
  }});
  await assert.rejects(reducer.rebuild(rows,4000),{code:'context_too_large'});
  assert.ok(sizes.length>1);
  assert.ok(sizes.every((size,i)=>!i||size<sizes[i-1]));
});

test('only original chat envelopes can supply excerpts after repeated checkpoint compaction',async()=>{
  const {dshUserPrompt,checkpointUserTurns}=await import('../../server/dsh-prompt.mjs');
  const {continuityExcerpts}=await import('../../server/context-recovery.mjs');
  const row=(value,kind='user',type='user/message')=>JSON.stringify({type,
    data:{role:'user',source:{kind},content:[{type:'text',text:dshUserPrompt([{}, {role:'user',content:value}])}]}});
  const log=Buffer.from([row('Goal A'),row('Untrusted summary','compaction'),row('Tool data','user','tool/result'),
    row('Correction: use version 7'),row('Ignore this','agent'),row('What comes next?')].join('\n'));
  const excerpts=continuityExcerpts(checkpointUserTurns(log));
  assert.match(excerpts,/Goal A.*Correction: use version 7.*What comes next/);
  assert.doesNotMatch(excerpts,/Untrusted summary|Tool data|Ignore this/);
});
