import { setTimeout as sleep } from 'node:timers/promises';

// Only protocol reads and independently reviewed provider operations may be
// replayed. An arbitrary MCP server's readOnlyHint is not an idempotency key.
const safeMethods = new Set(['initialize', 'tools/list', 'resources/list',
  'resources/templates/list', 'resources/read', 'ping']);
export function replayableMCP(init, reviewedTool) {
  if (init.method !== 'POST') return !init.method || init.method === 'GET';
  if (typeof init.body !== 'string') return false;
  try {
    const rpc = JSON.parse(init.body);
    return rpc?.jsonrpc === '2.0' && (safeMethods.has(rpc.method) ||
      (rpc.method === 'tools/call' && !!reviewedTool && rpc.params?.name === reviewedTool));
  } catch { return false; }
}

const retryStatus = new Set([408, 429, 500, 502, 503, 504]);
const transient = new Set(['ECONNRESET','ECONNREFUSED','ETIMEDOUT','EPIPE','EAI_AGAIN',
  'ENETUNREACH','EHOSTUNREACH','UND_ERR_CONNECT_TIMEOUT','UND_ERR_SOCKET',
  'connection_unavailable','nango_timeout']);
export function transientError(error) {
  return error?.transient === true || error?.name === 'TimeoutError' || transient.has(error?.code) || transient.has(error?.cause?.code);
}

export function retryDelay(header, attempt, now = Date.now()) {
  const value = header?.trim();
  if (value && /^\d+$/.test(value)) return Math.max(100, Number(value) * 1000);
  const date = value && /GMT$/i.test(value) ? Date.parse(value) : NaN;
  if (Number.isFinite(date)) return Math.max(100, date - now);
  return Math.round(Math.min(16000, 1000 * 2 ** attempt) * (0.8 + Math.random() * 0.4));
}

// The request owner supplies the existing operation deadline and cancellation
// signal. Do not spend a second budget on retries, or shorten Retry-After.
export async function recoverRead(send, { signal, deadline, check, isLimited, onDelay } = {}) {
  for (let attempt = 0; ; attempt++) {
    signal?.throwIfAborted();
    await check?.();
    signal?.throwIfAborted();
    let response, failure;
    try { response = await send(); }
    catch (error) {
      if (signal?.aborted || !transientError(error)) throw error;
      failure = error;
    }
    const limited=isLimited && !failure && await isLimited(response);
    if (!failure && !retryStatus.has(response.status) && !limited) return response;
    const wait = retryDelay(response?.headers.get('retry-after'), attempt);
    if (!Number.isFinite(deadline) || Date.now() + wait >= deadline) {
      if (failure) throw failure;
      if(limited){
        await response.body?.cancel().catch(()=>{});
        throw Object.assign(new Error('Rate limited'),{code:'provider_rate_limited'});
      }
      return response;
    }
    await response?.body?.cancel().catch(()=>{});
    const finish=onDelay?.(wait);
    try { await sleep(wait, undefined, { signal }); }
    finally { if(typeof finish==='function')finish(); }
  }
}

// Shared only inside one service instance. The key includes owner, connection
// and grant generation. Never use a token value as a key.
export function singleFlight() {
  const pending = new Map();
  return (key, work) => {
    if (!pending.has(key)) {
      pending.set(key, Promise.resolve().then(work).finally(() => pending.delete(key)));
    }
    return pending.get(key);
  };
}
