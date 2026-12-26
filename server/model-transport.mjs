import { ReactionToolError } from './reaction-tool.mjs';
import { RunFailure, failure } from './run-failure.mjs';

const MAX_WIRE_BYTES = 2 * 1024 * 1024;
export const MAX_REQUEST_BYTES = 48 * 1024 * 1024;
const deepSeekMessages = 'https://api.deepseek.com/anthropic/v1/messages';

export function encodeModelRequest(value) {
  const body = JSON.stringify(value);
  if (Buffer.byteLength(body) > MAX_REQUEST_BYTES)
    throw failure('vision_request_limit', 'Selected photos exceed the model request limit.');
  return body;
}

export async function requestModel({ fetchImpl, endpoint, key, body, idempotencyKey, signal, protocol, reaction }, onStatus) {
  const anthropic = protocol === 'anthropic';
  const headers = anthropic
    ? { 'x-api-key': key, 'anthropic-version': '2023-06-01', Accept: 'text/event-stream' }
    : { Authorization: `Bearer ${key}`, Accept: 'text/event-stream, application/json' };
  const response = await abortable(fetchImpl(anthropic ? deepSeekMessages : endpoint, {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
    body, redirect: 'error', signal
  }), signal);
  onStatus(response.status);
  if (response.ok || ((anthropic || protocol==='openai-responses') && [400,413].includes(response.status))) return response;
  const cleanup = response.body?.cancel().catch(() => {});
  if (anthropic) await cleanup;
  const retryable = response.status === 429 || response.status >= 500;
  if (reaction) throw failure('provider_unavailable', 'The model provider could not complete the reaction reply.', retryable);
  throw failure(response.status === 429 ? 'provider_rate_limit' : 'provider_unavailable',
    'The model provider could not complete the reply.', retryable);
}

export function usesEventStream(response) {
  return (response.headers.get('content-type') || '').includes('text/event-stream');
}

function abortable(promise, signal) {
  if (signal.aborted) return Promise.reject(failure('aborted', 'The run was interrupted.'));
  return new Promise((resolve, reject) => {
    const onAbort = () => { signal.removeEventListener('abort', onAbort); reject(failure('aborted', 'The run was interrupted.')); };
    signal.addEventListener('abort', onAbort, { once: true });
    Promise.resolve(promise).then(value => { signal.removeEventListener('abort', onAbort); resolve(value); }, error => { signal.removeEventListener('abort', onAbort); reject(error); });
  });
}

async function readCompletion(response, signal) {
  let body;
  try { body = await readBody(response, signal); }
  catch (error) {
    if (error instanceof RunFailure || signal.aborted) throw error;
    throw failure('provider_protocol', 'The model response could not be read safely.');
  }
  let value;
  try { value = JSON.parse(body); } catch { throw failure('provider_protocol', 'The model response could not be read safely.'); }
  if (value.error || !Array.isArray(value.choices) || !value.choices[0]?.message) throw failure('provider_protocol', 'The model response could not be read safely.');
  const choice = value.choices[0];
  if (choice.message.tool_calls != null && !Array.isArray(choice.message.tool_calls)) throw failure('provider_protocol', 'The model tool calls must be an array.');
  return { choice, tokenUsage: value.usage };
}

export async function readJson(response, signal, append, metrics, toolsAllowed = false) {
  const { choice, tokenUsage } = await readCompletion(response, signal);
  if (choice.message.function_call || (choice.message.tool_calls?.length && !toolsAllowed)) throw failure('provider_tools_unavailable', 'The reply requested a tool that is not available.');
  if(choice.message.tool_calls?.length){
    if(choice.finish_reason!=='tool_calls')throw failure('provider_incomplete','The model did not finish its tool request.');
    if(choice.message.content)append(choice.message.content);usage(metrics, tokenUsage);
    const calls=choice.message.tool_calls;
    if(typeof choice.message.reasoning_content==='string') {if(Buffer.byteLength(choice.message.reasoning_content)>512000)throw failure('provider_protocol','The model response could not be read safely.');calls.reasoning_content=choice.message.reasoning_content;}
    return calls;
  }
  if (choice.finish_reason && choice.finish_reason !== 'stop') throw failure('provider_incomplete', 'The model did not finish a complete reply.');
  append(choice.message.content);
  usage(metrics, tokenUsage);
}
function usage(metrics, usage) {
  if (!usage || typeof usage !== 'object') return;
  for (const key of ['prompt_tokens', 'completion_tokens', 'total_tokens', 'prompt_cache_hit_tokens', 'prompt_cache_miss_tokens']) if (Number.isSafeInteger(usage[key]) && usage[key] >= 0) metrics[key] = usage[key];
}
async function readBody(response, signal) {
  if (!response.body) throw failure('provider_protocol', 'The model response could not be read safely.');
  const reader = response.body.getReader(); const decoder = new TextDecoder('utf-8', { fatal: true });
  let body = ''; let bytes = 0;
  try {
    while (true) {
      const next = await abortable(reader.read(), signal);
      if (next.done) break;
      bytes += next.value.byteLength;
      if (bytes > MAX_WIRE_BYTES) throw failure('provider_output_limit', 'The model response exceeded the supported size.');
      body += decoder.decode(next.value, { stream: true });
    }
    return body + decoder.decode();
  } finally { reader.cancel().catch(() => {}); }
}
async function readCompletionStream(response, signal, metrics, receive, didFinish) {
  return readEvents(response,signal,value=>{
    if (value.error || !Array.isArray(value.choices)) throw failure('provider_protocol','Invalid completion.');
    usage(metrics,value.usage);
    if(value.choices[0])receive(value.choices[0]);
  },didFinish);
}
export async function readEvents(response,signal,onEvent,didFinish) {
  if (!response.body) throw failure('provider_protocol', 'The model response could not be read safely.');
  const reader = response.body.getReader(); const decoder = new TextDecoder('utf-8', { fatal: true });
  let pending = '', data = [], bytes = 0, done = false;
  const dispatch = () => {
    if (!data.length) return;
    const payload = data.join('\n'); data = [];
    if (payload === '[DONE]') { done = true; return; }
    if (done) throw failure('provider_protocol', 'The model stream contained data after completion.');
    let value;
    try { value = JSON.parse(payload); } catch { throw failure('provider_protocol', 'The model stream could not be read safely.'); }
    if(onEvent(value)===true)done=true;
  };
  const consume = line => {
    if (line === '') {dispatch();bytes=0;}
    else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
  };
  try {
    while (!done) {
      const next = await abortable(reader.read(), signal);
      if (next.done) break;
      pending += decoder.decode(next.value, { stream: true });
      let end;
      while ((end = pending.indexOf('\n')) >= 0) { const line = pending.slice(0, end).replace(/\r$/, ''); pending = pending.slice(end + 1);
        bytes+=Buffer.byteLength(line)+1;
        if(bytes>MAX_WIRE_BYTES)throw failure('provider_output_limit','A model event exceeded the supported size.');
        consume(line);
      }
      if(bytes+Buffer.byteLength(pending)>MAX_WIRE_BYTES)throw failure('provider_output_limit','A model event exceeded the supported size.');
    }
    pending += decoder.decode();
    if (pending) consume(pending.replace(/\r$/, ''));
    dispatch();
    if (!done || !didFinish()) throw failure('provider_protocol', 'The model stream ended before a complete reply.');
  } catch (error) {
    if (error instanceof RunFailure) throw error;
    if (signal.aborted) throw error;
    throw failure('provider_protocol', 'The model stream could not be read safely.');
  } finally { reader.cancel().catch(() => {}); }
}

export async function readSse(response, signal, append, metrics, toolsAllowed = false, maxToolCalls = 1) {
  let stopped = false;
  const calls = [];
  let finishedTools = false, reasoning = '';
  await readCompletionStream(response, signal, metrics, choice => {
    if (choice.delta?.function_call || (choice.delta?.tool_calls && !toolsAllowed)) throw failure('provider_tools_unavailable', 'The reply requested a tool that is not available.');
    if(choice.delta?.reasoning_content!==undefined&&choice.delta.reasoning_content!==null){
      if(typeof choice.delta.reasoning_content!=='string'||Buffer.byteLength(reasoning+choice.delta.reasoning_content)>512000)throw failure('provider_protocol','The model stream could not be read safely.');
      reasoning+=choice.delta.reasoning_content;
    }
    if(choice.delta?.tool_calls){
      if(stopped || !Array.isArray(choice.delta.tool_calls)) throw failure('provider_protocol','The tool stream is invalid.');
      for(const chunk of choice.delta.tool_calls){
        const index = chunk.index;
        if (!Number.isInteger(index) || index < 0 || index >= maxToolCalls)
          throw failure('tool_parallel_unsupported','Only bounded note searches can run together.');
        if (index > calls.length) throw failure('provider_protocol','The tool stream skipped a call index.');
        const call=calls[index] ||= {id:'',type:'function',function:{name:'',arguments:''}};
        for(const [key,value] of Object.entries(chunk.function || {})){ if(!['name','arguments'].includes(key)||typeof value!=='string')throw failure('provider_protocol','The tool stream is invalid.');call.function[key]+=value; }
        if(chunk.id){if(typeof chunk.id!=='string')throw failure('provider_protocol','The tool stream is invalid.');call.id+=chunk.id;}
        if(chunk.type && chunk.type!=='function')throw failure('provider_protocol','The tool stream is invalid.');
        if(Buffer.byteLength(JSON.stringify(call))>12000)throw failure('tool_arguments','The tool request exceeds its supported size.');
      }
    }
    if (choice.delta?.content !== undefined && choice.delta.content !== null) {
      if (stopped && choice.delta.content) throw failure('provider_protocol', 'The model stream contained content after completion.');
      append(choice.delta.content);
    }
    if (choice.finish_reason) {
      if (choice.finish_reason !== 'stop' && !(toolsAllowed && choice.finish_reason === 'tool_calls' && calls.length)) throw failure('provider_incomplete', 'The model did not finish a complete reply.');
      finishedTools=choice.finish_reason==='tool_calls';stopped = true;
    }
  }, () => stopped && (!calls.length || finishedTools));
  if (reasoning) calls.reasoning_content = reasoning;
  return calls;
}
export async function readReactionJson(response, signal, append, metrics, toolTurn = null) {
  const { choice, tokenUsage } = await readCompletion(response, signal);
  if (choice.message.function_call || (choice.message.tool_calls?.length && !toolTurn)) throw failure('provider_tools_unavailable', 'The reply requested a tool that is not available.');
  if (choice.message.tool_calls?.length) toolTurn.delta(choice.message.tool_calls);
  if (toolTurn) { toolTurn.finishReason=choice.finish_reason; if (choice.message.reasoning_content) toolTurn.reasoningDelta(choice.message.reasoning_content); }
  if (choice.finish_reason && choice.finish_reason !== 'stop' && !(toolTurn && choice.finish_reason === 'tool_calls')) throw failure('provider_incomplete', 'The model did not finish a complete reply.');
  append(choice.message.content ?? (toolTurn?.value ? "" : null));
  usage(metrics, tokenUsage);
}
export async function readReactionSse(response, signal, append, metrics, toolTurn = null) {
  let stopped = false;
  await readCompletionStream(response, signal, metrics, choice => {
    if (choice.delta?.function_call || (choice.delta?.tool_calls?.length && !toolTurn)) throw failure('provider_tools_unavailable', 'The reply requested a tool that is not available.');
    if (choice.delta?.tool_calls?.length) { if (stopped) throw new ReactionToolError(); toolTurn.delta(choice.delta.tool_calls); }
    if (toolTurn && choice.delta?.reasoning_content) toolTurn.reasoningDelta(choice.delta.reasoning_content);
    if (choice.delta?.content !== undefined && choice.delta.content !== null) {
      if (stopped && choice.delta.content) throw failure('provider_protocol', 'The model stream contained content after completion.');
      append(choice.delta.content);
    }
    if (choice.finish_reason) {
      if (toolTurn) toolTurn.finishReason=choice.finish_reason;
      if (choice.finish_reason !== 'stop' && !(toolTurn && choice.finish_reason === 'tool_calls')) throw failure('provider_incomplete', 'The model did not finish a complete reply.');
      stopped = true;
    }
  }, () => stopped);
}
