import { createHash, randomUUID } from 'node:crypto';

export class ApiError extends Error {
  constructor(status, code) {
    // Never reflect a server body, credential, source text or arbitrary URL.
    super(`Tormie request failed (${status}; ${code}).`);
    this.status = status;
    this.code = code;
  }
}
export function stableKey(namespace, value) {
  return `${namespace}:${createHash('sha256').update(JSON.stringify(value)).digest('hex')}`;
}
export function apiOrigin(value = process.env.TORMIE_API_URL ?? 'http://127.0.0.1:4173') {
  const url = new URL(value);
  if (url.username || url.password || url.search || url.hash || !['http:', 'https:'].includes(url.protocol)) throw new Error('Use an API origin without credentials or query parameters.');
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) throw new Error('A remote API requires HTTPS.');
  if (!['', '/', '/api/v1', '/api/v1/'].includes(url.pathname)) throw new Error('Use the API origin or its /api/v1 base path.');
  return url.origin;
}
export class TormieClient {
  constructor({ baseUrl, token = process.env.TORMIE_TOKEN, fetchImpl = fetch, timeoutMs = 60_000, expectedUserId } = {}) {
    this.origin = apiOrigin(baseUrl);
    this.token = token;
    this.fetch = fetchImpl;
    this.timeoutMs = timeoutMs;
    this.expectedUserId = expectedUserId;
  }
  async request(path, { method = 'GET', body, binary, headers = {}, key } = {}) {
    if (!path.startsWith('/') || path.startsWith('//') || path.split('?')[0].split('/').some(segment => ['.', '..'].includes(decodeURIComponent(segment)))) throw new Error('Invalid API path.');
    if (key !== undefined && (typeof key !== 'string' || !/^[\x21-\x7e]{1,200}$/.test(key))) throw new ApiError(400, 'invalid_idempotency_key');
    const actualHeaders = { Accept: 'application/json', ...headers };
    if (this.expectedUserId) actualHeaders['X-Tormie-User-ID'] = this.expectedUserId;
    if (this.token) actualHeaders.Authorization = `Bearer ${this.token}`;
    if (body !== undefined) actualHeaders['Content-Type'] = 'application/json';
    if (method !== 'GET' && method !== 'HEAD') actualHeaders['Idempotency-Key'] = key ?? randomUUID();
    let response;
    try {
      response = await this.fetch(`${this.origin}/api/v1${path}`, {
        method, headers: actualHeaders, body: binary ?? (body === undefined ? undefined : JSON.stringify(body)),
        ...(binary ? { duplex: 'half' } : {}), redirect: 'error', signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      throw new ApiError(0, 'connection_failed');
    }
    let data;
    try { data = await response.json(); } catch { throw new ApiError(response.status, 'invalid_response'); }
    if (!response.ok) {
      const code = /^[a-z0-9_]{1,80}$/.test(data?.error?.code ?? '') ? data.error.code : 'request_failed';
      throw new ApiError(response.status, code);
    }
    return data;
  }
  feedback(input, key, { sourceReadAllowed = false } = {}) { return this.request('/feedback', { method: 'POST', body: input, key, headers: { 'X-Tormie-Surface': 'mcp', 'X-Tormie-Feedback-Source-Read': sourceReadAllowed ? 'yes' : 'no' } }); }
  config() { return this.request('/config'); }
  connectionCatalog() { return this.request('/connection-tools/catalog'); }
  connections(agent='tormie',input={}) { return this.request('/connection-tools?'+query({agent_id:agent,...input})); }
  proposeConnection(input,key) { return this.request('/connection-requests',{method:'POST',body:input,key}); }
  connectionRequest(id) { return this.request('/connection-requests/'+encodeURIComponent(id)); }
  proposeTool(input,key) { return this.request('/connection-tool-requests',{method:'POST',body:input,key}); }
  session() { return this.request('/auth/session'); }
  agentWorkspaceContext(agent) { return this.request(`/agents/${encodeURIComponent(agent)}/workspace/context`); }
  agentWorkspaceFiles(agent, input = {}) { return this.request(`/agents/${encodeURIComponent(agent)}/workspace/files?${query(input)}`); }
  agentWorkspaceProposals(agent) { return this.request(`/agents/${encodeURIComponent(agent)}/workspace/proposals`); }
  proposeWorkspaceChange(agent, input, key) {
    return this.request(`/agents/${encodeURIComponent(agent)}/workspace/proposals`, { method: 'POST', body: input, key });
  }
  login(email, password) { return this.request('/auth/email/login', { method: 'POST', body: { email, password, client: 'cli' } }); }
  notes({ q, limit = 60, cursor } = {}) { return this.request(`/records?${query({ q, limit, cursor })}`); }
  note(id) { return this.request(`/records/${encodeURIComponent(id)}`); }
  proposeNote(input, key) { return this.request('/note-action-requests', { method: 'POST', body: input, key }); }
  noteRequest(id) { return this.request('/note-action-requests/' + encodeURIComponent(id)); }
  noteVersion(id, version) { return this.request(`/records/${encodeURIComponent(id)}/versions/${encodeURIComponent(version)}`); }
  cardTools(agent = 'tormie') { return this.request(`/agents/${encodeURIComponent(agent)}/card-tools`); }
  setCardTools(agent, input, key) { return this.request(`/agents/${encodeURIComponent(agent)}/card-tools`, { method: 'PATCH', body: input, key }); }
  callCardTool(name, args = {}, { scope, key, approved = false, agent } = {}) { return this.request(agent ? `/agents/${encodeURIComponent(agent)}/card-tools/call` : '/card-tools/call', { method: 'POST', body: { name, arguments: args, ...(scope === undefined ? {} : { scope }), ...(approved ? { approved: true } : {}) }, key }); }
  createNote(input, key) { return this.request('/records', { method: 'POST', body: { ...input, meta: { schema_version: 1, source: 'cli', ...input.meta } }, key }); }
  updateNote(id, input, key) { return this.request(`/records/${encodeURIComponent(id)}`, { method: 'PATCH', body: input, key }); }
  callConversationTool(name,args={},scopeCeiling) { return this.request('/conversation-tools/call',{method:'POST',body:{name,arguments:args,...(scopeCeiling?{scope_ceiling:scopeCeiling}:{})}}); }
  conversations() { return this.request('/conversations'); }
  createConversation(title, key) { return this.request('/conversations', { method: 'POST', body: { ...(title ? { title } : {}) }, key }); }
  messages({ conversation_id, limit = 60, cursor, scope_ceiling, view } = {}) { return this.request(`/messages?${query({ conversation_id, limit, cursor, scope_ceiling, view })}`); }
  setMessageReaction(id, emoji, key) { return this.request(`/messages/${id}/reaction`, {method:'PUT', body:{emoji}, key}); }
  createMessage(input, key) { return this.request('/messages', { method: 'POST', body: { request_ai: false, ...input }, key }); }
  agentRun(input, key) { return this.request('/agent/run', { method: 'POST', body: input, key }); }
  run(id) { return this.request(`/runs/${encodeURIComponent(id)}`); }
  sync({ cursor = '0', limit = 100 } = {}) { return this.request(`/sync?${query({ cursor, limit })}`); }
}
function query(object) {
  return new URLSearchParams(Object.entries(object).filter(([, value]) => value !== undefined && value !== null).map(([key, value]) => [key, String(value)])).toString();
}
