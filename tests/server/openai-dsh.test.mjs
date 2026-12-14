import test from 'node:test';
import assert from 'node:assert/strict';
import {openAIRequest,openAIStream} from '../../server/openai-dsh.mjs';
import {chatModels} from '../../server/chat-models.mjs';

const route=chatModels({TORMIE_CHAT_SOL:'1',TORMIE_OPENAI_API_KEY:'synthetic'}, {dsh:{},model:'deepseek-flash'}).models[0];
const body={model:route.model,system:[{type:'text',text:'Synthetic'}],messages:[{role:'user',content:'x'.repeat(210000)}],
  tools:[{name:'lookup',input_schema:{type:'object'}}]};
test('Sol retains long context, images and paired tool receipts without hidden thinking',()=>{
  const result=openAIRequest({...body,messages:[...body.messages,
    {role:'assistant',content:[{type:'thinking',thinking:'internal'},{type:'tool_use',id:'call_1',name:'lookup',input:{id:2}}]},
    {role:'user',content:[{type:'tool_result',tool_use_id:'call_1',content:'ok'},{type:'image',source:{type:'base64',media_type:'image/png',data:'AAAA'}}]}]},route);
  assert.equal(result.input[1].content[0].text.length,210000);
  assert.equal(result.input[2].call_id,result.input[3].call_id);
  assert.equal(result.input[4].content[0].image_url,'data:image/png;base64,AAAA');
  assert.equal(result.store,false);
  assert.doesNotMatch(JSON.stringify(result),/internal|synthetic/);
});
function dispatch(response){
  return openAIStream(route,{body:JSON.stringify(body),signal:new AbortController().signal,fetchImpl:async()=>response},()=>{});
}
test('Sol streams complete tool calls with usage and refuses truncated streams',async()=>{
  const frames=[{type:'response.function_call_arguments.delta',delta:'{'},
    {type:'response.completed',response:{status:'completed',
      output:[{type:'function_call',call_id:'call_1',name:'lookup',arguments:'{}'}],
      usage:{input_tokens:58639,output_tokens:73}}}];
  const response=await dispatch(new Response(frames.map(c=>'data: '+JSON.stringify(c)+'\n\n').join('')+'data: [DONE]\n\n'));
  const output=await response.text();
  assert.match(output,/"partial_json":"{}"/);
  assert.match(output,/"input_tokens":58639/);
  assert.match(output,/"stop_reason":"tool_use"/);
  await assert.rejects((await dispatch(new Response('data: [DONE]\n\n'))).text());
});
test('Sol overflow requests DSH compaction and hides upstream details',async()=>{
  const result=await dispatch(Response.json({error:{code:'context_length_exceeded',message:'private'}},{status:400}));
  assert.equal(result.status,400);
  assert.equal((await result.json()).error.message,'maximum context length exceeded');
});

test('Sol forwards more than 32 calls and respects the requested generation budget',async()=>{
 const output=Array.from({length:40},(_,i)=>({type:'function_call',call_id:'c'+i,name:'lookup',arguments:JSON.stringify({i})}));
 const completed={type:'response.completed',response:{status:'completed',output,usage:{}}};
 const response=await dispatch(new Response('data: '+JSON.stringify(completed)+'\n\n'));
 const stream=await response.text();
 assert.equal((stream.match(/"type":"tool_use"/g)||[]).length,40);
 assert.equal(openAIRequest({...body,max_tokens:768},route).max_output_tokens,768);
 assert.equal(openAIRequest({...body,max_tokens:200000},route).max_output_tokens,128000);
});
