import {createHash,randomUUID} from 'node:crypto';
import {encodeModelRequest,readEvents,requestModel} from './model-transport.mjs';
import {failure} from './run-failure.mjs';

function invalid() { throw failure('provider_protocol','Unsupported model content.'); }
function blocks(content) {
  return typeof content==='string' ? [{type:'text',text:content}] : content;
}
function text(content) {
  return blocks(content).map(b=>b.type==='text'?b.text:invalid()).join('\n');
}

// Use the same opaque routing hint across a user's chats with this agent.
// Never put IDs, turn-specific data or content in the value sent upstream.
export function promptCacheKey(owner,agent) {
  return createHash('sha256').update(JSON.stringify(['tormie.sol.v1',owner,agent])).digest('hex');
}

export function openAIRequest(body, route, cacheKey) {
  const messages=[];
  // Keep implicit conversation caching and add a reusable boundary after
  // the developer instructions. A new topic can miss the latest user turn
  // and still match its tool definitions and developer prefix.
  const cacheable=route.model==='gpt-6.2-sol' && /^[a-f0-9]{64}$/.test(cacheKey??'');
  if(body.system) {
    const developer=text(body.system);
    messages.push({role:'developer',content:cacheable && developer ?
      [{type:'input_text',text:developer,prompt_cache_breakpoint:{mode:'explicit'}}] : developer});
  }
  for(const {role,content} of body.messages) {
    const parts=[], calls=[];
    for(const b of blocks(content)) {
      switch(b.type) {
        case 'text': parts.push({type:role==='assistant'?'output_text':'input_text',text:b.text}); break;
        case 'image':
          if(role!=='user'||b.source.type!=='base64') invalid();
          parts.push({type:'input_image',detail:'auto',image_url:'data:'+b.source.media_type+';base64,'+b.source.data});
          break;
        case 'tool_use':
          if(role!=='assistant') invalid();
          calls.push({type:'function_call',call_id:b.id,name:b.name,arguments:JSON.stringify(b.input)});
          break;
        case 'tool_result':
          messages.push({type:'function_call_output',call_id:b.tool_use_id,output:(b.is_error?'Error: ':'')+text(b.content??'')});
          break;
        case 'thinking': case 'redacted_thinking': break;
        default: invalid();
      }
    }
    if(parts.length)messages.push({role,content:parts});
    messages.push(...calls);
  }
  const request={model:route.model,input:messages,store:false,stream:true,
    reasoning:{effort:route.reasoningEffort},max_output_tokens:Math.min(body.max_tokens || route.maxOutput,route.maxOutput)};
  if(cacheable) {
    request.prompt_cache_key=cacheKey;
    request.prompt_cache_options={mode:'implicit'};
  }
  if(body.tools?.length) {
    request.tools=body.tools.map(t=>({type:'function',name:t.name,description:t.description,parameters:t.input_schema,strict:false}));
    const choice=body.tool_choice;
    if(choice) request.tool_choice=choice.type==='tool'?{type:'function',name:choice.name}:choice.type==='any'?'required':choice.type;
    if(choice?.disable_parallel_tool_use) request.parallel_tool_calls=false;
  }
  return request;
}

// Responses counts cache reads inside input_tokens. Keep these counters
// separate from DSH's Anthropic usage, where reads are additive. Missing
// counts must not turn into misses, even across multiple provider turns.
function recordCache(metrics,usage) {
  if(!metrics)return;
  const input=usage.input_tokens, details=usage.input_tokens_details;
  const read=details?.cached_tokens, written=details?.cache_write_tokens;
  metrics.prompt_cache_requests=(metrics.prompt_cache_requests??0)+1;
  metrics.prompt_cache_reported_requests??=0;
  if(!Number.isSafeInteger(input)||input<0)return;
  if(Number.isSafeInteger(written)&&written>=0&&written<=input)
    metrics.prompt_cache_write_tokens=(metrics.prompt_cache_write_tokens??0)+written;
  if(!Number.isSafeInteger(read)||read<0||read>input)return;
  metrics.prompt_cache_reported_requests++;
  metrics.prompt_cache_measured_tokens=(metrics.prompt_cache_measured_tokens??0)+input;
  metrics.prompt_cache_hit_tokens=(metrics.prompt_cache_hit_tokens??0)+read;
  metrics.prompt_cache_miss_tokens=(metrics.prompt_cache_miss_tokens??0)+input-read;
  return read;
}

// DSH consumes Messages SSE. Forward text immediately, assemble fragmented calls
// before emitting them, and let DSH authorize and execute every tool as usual.
export async function openAIStream(route, options, status) {
  const body=JSON.parse(options.body);
  const controller=new AbortController();
  const signal=AbortSignal.any([controller.signal,options.signal]);
  const response=await requestModel({...options,protocol:'openai-responses',key:route.key,endpoint:route.endpoint,
    body:encodeModelRequest(openAIRequest(body,route,options.cacheKey)),signal},status);
  if(!response.ok) {
    const error=await response.json().catch(()=>null);
    const overflow=error?.error?.code==='context_length_exceeded'||response.status===413;
    return Response.json({type:'error',error:{type:'invalid_request_error',
      message:overflow?'maximum context length exceeded':'Invalid model request'}},{status:400});
  }
  const encoder=new TextEncoder();
  return new Response(new ReadableStream({
    cancel(){controller.abort();},
    async start(out){
      const send=(type,data={})=>out.enqueue(encoder.encode('event: '+type+'\ndata: '+JSON.stringify({type,...data})+'\n\n'));
      const usage={};
      let index=0,writing=false;
      send('message_start',{message:{id:randomUUID(),role:'assistant',type:'message',model:body.model,content:[],
        stop_reason:null,stop_sequence:null,usage:{input_tokens:0,output_tokens:0}}});
      let calls;
      await readEvents(response,signal,event=>{
        options.onProgress?.();
        if(event.type==='response.completed'){
          const result=event.response;
          if(result.status!=='completed'||!Array.isArray(result.output))invalid();
          Object.assign(usage,result.usage);
          const cached=recordCache(options.cacheMetrics,usage);
          if(cached!==undefined)options.onCacheRead?.(cached);
          calls=result.output.filter(item=>item.type==='function_call');
          return true;
        }
        if(event.type==='response.incomplete' && event.response?.incomplete_details?.reason==='max_output_tokens')
          throw failure('provider_output_limit','The model reached its output limit. The unfinished reply was saved.');
        if(['response.failed','response.incomplete','error'].includes(event.type))invalid();
        if(!['response.output_text.delta','response.refusal.delta'].includes(event.type))return;
        if(typeof event.delta!=='string')invalid();
        if(!writing)send('content_block_start',{index,content_block:{type:'text',text:''}});
        writing=true;
        send('content_block_delta',{index,delta:{type:'text_delta',text:event.delta}});
      },()=>!!calls);
      if(writing)send('content_block_stop',{index:index++});
      for(const call of calls){
        const {name,arguments:args,call_id:id}=call;
        if(!id||typeof args!=="string"||Buffer.byteLength(args)>12000||!body.tools?.some(t=>t.name===name))invalid();
        const parsed=JSON.parse(args);
        if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))invalid();
        send('content_block_start',{index,content_block:{type:'tool_use',id,name,input:{}}});
        send('content_block_delta',{index,delta:{type:'input_json_delta',partial_json:args}});
        send('content_block_stop',{index:index++});
      }
      if(!index)invalid();
      send('message_delta',{delta:{stop_reason:calls.length?'tool_use':'end_turn',stop_sequence:null},
        usage:{input_tokens:usage.input_tokens??0,output_tokens:usage.output_tokens??0}});
      send('message_stop');
      out.close();
    }
  }),{headers:{'content-type':'text/event-stream'}});
}
