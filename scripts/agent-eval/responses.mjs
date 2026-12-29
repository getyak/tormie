// A text-only bridge for the capture workers and the independent judge.
// The caller owns project and origin verification. No implicit network client.
const plain=result=>result.output.flatMap(x=>x.content??[]).map(x=>x.text??'').join('');

export function responsesAdapter({budget,variant,send,models={},cachePrior=false,feedbackTokens=1024,toolTokens=2048}){
  if(typeof send!=='function'||!/^[a-z][a-z0-9_-]*$/.test(variant))throw Error('Invalid evaluation transport');
  let halted=false;
  async function request(stage,payload,signal){
    if(halted)throw Error('Evaluation stopped');
    const body={...payload,model:models[stage]??'gpt-6.2-sol',store:false,stream:false,service_tier:'default',reasoning:{effort:'low'}};
    let id,result;
    try{
      signal?.throwIfAborted();
      id=budget.reserve(variant+'.'+stage,body);
      result=await send(body,{id,signal});
    }catch{
      halted=true;
      if(id)budget.finish(id,null,'unknown');
      throw Error(id?'Unconfirmed provider usage':'Request not reserved');
    }
    try{
      budget.finish(id,result?.usage,result?.usage?'settled':'unknown');
      if(!result?.usage||result.status!=='completed'||!Array.isArray(result.output))throw Error('Incomplete response');
      return result;
    }catch(error){halted=true;throw error;}
  }
  async function transport(body,signal){
    const tools=body.tools?.map(({function:fn})=>({type:'function',...fn,strict:false}));
    const stage=tools?.some(t=>t.name.startsWith('tormie_memory'))?'memory':
      tools?.some(t=>t.name.startsWith('tormie_library'))?'library':'feedback';
    const input=body.messages.flatMap(m=>{
      if(m.role==='tool')return [{type:'function_call_output',call_id:m.tool_call_id,output:m.content}];
      const calls=(m.tool_calls??[]).map(c=>({type:'function_call',call_id:c.id,...c.function}));
      return m.content||!calls.length?[{role:m.role,content:m.content},...calls]:calls;
    });
    // Only the prior observations can recur. Keep the newly captured source
    // and any retry output past this boundary, with the original role/order.
    if(cachePrior&&stage==='memory'&&input[1]?.role==='user'&&input[2]?.role==='user'&&
        typeof input[1].content==='string'&&Array.isArray(JSON.parse(input[1].content)?.previous)){
      input[1].content=[{type:'input_text',text:input[1].content,prompt_cache_breakpoint:{mode:'explicit'}}];
    }
    const result=await request(stage,{input,tools,max_output_tokens:stage==='feedback'?feedbackTokens:toolTokens},signal);
    const content=plain(result);
    const calls=result.output.filter(x=>x.type==='function_call').map(c=>({
      id:c.call_id,type:'function',function:{name:c.name,arguments:c.arguments}
    }));
    const usage={prompt_tokens:result.usage.input_tokens,completion_tokens:result.usage.output_tokens,
      total_tokens:result.usage.total_tokens};
    if(body.stream){
      if(calls.length)throw Error('Unexpected tool on feedback stream');
      const data=[{choices:[{delta:{content},finish_reason:null}]},{choices:[{delta:{},finish_reason:'stop'}],usage}];
      return new Response(data.map(x=>'data: '+JSON.stringify(x)+'\n\n').join('')+'data: [DONE]\n\n',
        {headers:{'content-type':'text/event-stream'}});
    }
    const message={role:'assistant',content,...(calls.length?{tool_calls:calls}:{})};
    return Response.json({choices:[{message,finish_reason:calls.length?'tool_calls':'stop'}],usage});
  }
  return {transport,stop:()=>halted,judge:async(stage,body)=>plain(await request(stage,body))};
}
