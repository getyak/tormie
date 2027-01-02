import { requiresSingleApproval } from '../packages/capabilities/action-operation.mjs';
import { transientError } from '../packages/capabilities/connection-recovery.mjs';
import { connectionPresets, presetConfirmation } from './connection-catalog.mjs';
import { resourceOperation } from './dsh-mcp.mjs';
import { Fault } from './store.mjs';

const endpoints = new Map(connectionPresets().filter(p => p.url).map(p => [p.id, p.url]));

// Permission to run an operation says nothing about permission to repeat it.
// Resource methods are implemented by our bridge. Only an exact, registered
// service can supply a read contract for tools/call. Custom endpoints cannot
// acquire replay privileges by advertising a familiar name or annotations.
export function replayableRead(row, tool, args) {
  if (!tool) return false;
  if (resourceOperation(tool.name)) return true;
  // In MCP idempotentHint describes mutations only. It can never turn a
  // mutation into a replayable read. Retain stricter host review requirements.
  return row.account_library === 1 && !!row.url && endpoints.get(row.preset_id) === row.url &&
    tool.annotations?.readOnlyHint === true && !requiresSingleApproval(tool) &&
    !tool.requires_confirmation && !presetConfirmation(row,tool,args);
}

// Only host code can construct a receipt. Never forward a remote exception,
// arguments, headers or an OAuth response to a run or to the model.
export class ToolInterruption extends Fault {
  constructor({ phase, read, attempts, elapsed_ms, reason, http_status, retry_at, unavailable }) {
    const sent = attempts > 0;
    const uncertain = sent && !read;
    const reconnect = unavailable === 'authorization_required';
    const retryable = !uncertain && !unavailable;
    const message = uncertain
      ? 'The tool call may have reached the service. Inspect its external outcome before approving another call.'
      : reconnect ? 'The service requires authorization. The owner needs to reconnect it before it can be used.'
      : unavailable ? 'The connection is unavailable. No tool result was received.'
      : sent ? 'The read was interrupted. No result was received.'
      : 'The service connection was interrupted before the tool was sent.';
    // A provider's 401 does not invalidate the caller's Tormie session.
    // Keep the public connection fault stable and carry detail on the step.
    super(uncertain || unavailable ? 502 : 503,
      uncertain ? 'connection_call_uncertain' : unavailable ? 'connection_failed' : 'connection_temporarily_unavailable', message);
    this.unavailable = unavailable;
    this.receipt = {
      code: uncertain ? this.code : unavailable || this.code, message, phase, reason, attempts, elapsed_ms,
      outcome: uncertain ? 'unknown' : sent ? 'read_failed' : 'not_sent',
      retryable,
      ...(http_status ? { http_status } : {}),
      ...(retry_at && retryable ? { retry_at } : {}),
    };
  }
}

export class ToolAttempt {
  start = performance.now();
  attempts = 0;
  phase = 'initialize';
  constructor(read) { this.read = read; }
  dispatch() {
    this.phase = 'call';
    this.attempts++;
    this.status = undefined;
    this.retryAt = undefined;
  }
  response(response) {
    this.status = response.status;
    if (this.attempts) this.phase = 'response';
    const value = response.headers.get('retry-after')?.trim();
    const at = value && (/^\d+$/.test(value) ? Date.now() + Number(value) * 1000 : Date.parse(value));
    this.retryAt = Number.isSafeInteger(at) && at > Date.now() && at <= 8640000000000000 ? at : undefined;
    return response;
  }
  interrupted(error, timedOut = false, unavailable) {
    const reason = unavailable || (timedOut || error?.name === 'TimeoutError' ? 'timeout'
      : this.status === 429 ? 'rate_limit'
      : this.status >= 400 ? 'http'
      : transientError(error) ? 'network' : 'interrupted');
    return new ToolInterruption({
      phase: this.phase, read: this.read, attempts: this.attempts, unavailable,
      elapsed_ms: Math.round(performance.now() - this.start), reason,
      http_status: this.status >= 400 ? this.status : undefined,
      retry_at: this.retryAt,
    });
  }
}

// First-party HTTP adapters use their local catalog, never a remote hint.
// Their transport already owns backoff, authentication and write receipts.
export async function withReadRecovery(call, {read, fetchImpl = fetch, signal, availability}) {
  if (!read) return call(fetchImpl);
  const attempt = new ToolAttempt(true);
  let transient = false;
  try {
    return await call(async (url, init) => {
      if (init.method && init.method !== 'GET') return fetchImpl(url, init);
      attempt.dispatch();
      try {
        const response = attempt.response(await fetchImpl(url, init));
        transient = response.status === 408 || response.status === 429 || response.status >= 500;
        return response;
      } catch (error) {
        transient = transientError(error);
        throw error;
      }
    });
  } catch (error) {
    if (!signal?.aborted && error instanceof Fault && error.status === 401 &&
        availability?.() === 'authorization_required') throw attempt.interrupted(error, false, 'authorization_required');
    if (!signal?.aborted && transient && error instanceof Fault &&
        (error.status === 429 || error.status >= 500)) throw attempt.interrupted(error);
    throw error;
  }
}
