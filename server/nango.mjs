import { recoverRead, transientError } from '../packages/capabilities/connection-recovery.mjs';
import { Fault } from './store.mjs';
import { connectionNetwork } from './connections-network.mjs';

const MAX_BYTES = 1024 * 1024;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const identity = value => typeof value === 'string' && /^[A-Za-z0-9_.:-]{1,200}$/u.test(value);
const providerName = value => typeof value === 'string' && /^[A-Za-z0-9_.:-]{1,80}$/u.test(value);
const secret = value => typeof value === 'string' && value.length >= 8 && value.length <= 32768 && !/[\s\x00-\x1f\x7f]/u.test(value);
const fault = code => new Fault(code === 'nango_invalid_binding' ? 400 : code === 'nango_cancelled' ? 409 : code === 'nango_timeout' ? 504 : 502, code, {
  nango_configuration: 'The Nango server configuration is invalid.',
  nango_invalid_binding: 'The authorization connection binding could not be verified.',
  nango_invalid_response: 'The authorization service returned an unverified response.',
  nango_unavailable: 'The authorization service is unavailable. Review this request before trying again.',
  nango_timeout: 'The connection request timed out. Review its outcome before trying again.',
  nango_cancelled: 'The connection request was cancelled.',
  nango_response_too_large: 'The connection response exceeds the size limit.',
  nango_redirect_denied: 'The connection redirected this request. Use its final HTTPS endpoint.',
}[code]);
const invalidBinding = () => { throw fault('nango_invalid_binding'); };
const invalidResponse = () => { throw fault('nango_invalid_response'); };

function trustedOrigin(raw) {
  try {
    if (typeof raw !== 'string' || /[\s\x00-\x1f\x7f\\]/u.test(raw)) throw Error();
    const url = new URL(raw);
    if (url.username || url.password || url.search || url.hash || url.pathname !== '/') throw Error();
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) throw Error();
    return url.origin;
  } catch { throw fault('nango_configuration'); }
}

/** Only deployment configuration supplies Nango authority; this object is private. */
export function nangoConfiguration(values = process.env) {
  const key = values.TORMIE_NANGO_API_KEY?.trim();
  if (!key) return null;
  const provider = values.TORMIE_NANGO_PROVIDER?.trim() || 'tormie-mcp-generic';
  const environment = values.TORMIE_NANGO_ENVIRONMENT?.trim() || 'dev';
  if (!secret(key) || !providerName(provider) || !/^[A-Za-z0-9_-]{1,64}$/u.test(environment)) throw fault('nango_configuration');
  return { base_url: trustedOrigin(values.TORMIE_NANGO_BASE_URL?.trim() || 'https://api.nango.dev'), connect_origin: trustedOrigin(values.TORMIE_NANGO_CONNECT_ORIGIN?.trim() || 'https://connect.nango.dev'), key, provider, namespace: 'tormie', environment };
}

function deadline(signal, timeout) {
  const controller = new AbortController();
  const abort = () => controller.abort(fault('nango_cancelled'));
  if (signal?.aborted) abort(); else signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(() => controller.abort(fault('nango_timeout')), timeout);
  const pending = new Set();
  const failPending = () => { for (const reject of pending) reject(controller.signal.reason); pending.clear(); };
  controller.signal.addEventListener('abort', failPending, { once: true });
  return {
    signal: controller.signal, expires: Date.now()+timeout,
    async run(work) {
      if (controller.signal.aborted) throw controller.signal.reason;
      let rejectAbort;
      const interrupted = new Promise((_, reject) => { rejectAbort = reject; pending.add(reject); });
      try { return await Promise.race([interrupted, Promise.resolve().then(() => { if (controller.signal.aborted) throw controller.signal.reason; return work(); })]); }
      finally { pending.delete(rejectAbort); }
    },
    close() { clearTimeout(timer); signal?.removeEventListener('abort', abort); controller.signal.removeEventListener('abort', failPending); },
  };
}

const cancel = response => { void response?.body?.cancel().catch(() => {}); };
async function bytes(response, scope, limit) {
  if (!response.body?.getReader || Number(response.headers.get('content-length')) > limit) { cancel(response); throw fault('nango_response_too_large'); }
  const reader = response.body.getReader(), chunks = []; let received = 0;
  const abort = () => { void reader.cancel().catch(() => {}); };
  scope.signal.addEventListener('abort', abort, { once: true });
  try {
    for (;;) {
      const { done, value } = await scope.run(() => reader.read());
      if (done) break;
      received += value.byteLength;
      if (received > limit) { abort(); throw fault('nango_response_too_large'); }
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks);
  } finally { scope.signal.removeEventListener('abort', abort); try { reader.releaseLock(); } catch {} }
}

/**
 * Connect and metadata are compatible with the pinned Auth/Proxy API (0.71.12).
 * Session tokens and credential material are private, never model-facing data.
 */
export function createNangoBroker({ config, fetchImpl = fetch } = {}) {
  if (!config) return null;
  const settings = { ...config, base_url: trustedOrigin(config.base_url), connect_origin: trustedOrigin(config.connect_origin), environment: config.environment || 'dev' };
  if (!secret(settings.key) || !providerName(settings.provider) || settings.namespace !== 'tormie' || !/^[A-Za-z0-9_-]{1,64}$/u.test(settings.environment)) throw fault('nango_configuration');
  const timeout = Math.min(30000, Math.max(10, Number(config.timeout_ms) || 12000));
  const limit = Math.min(MAX_BYTES, Math.max(1, Number(config.max_response_bytes) || MAX_BYTES));
  const network = connectionNetwork();
  const authority = { broker_base_url: settings.base_url, environment: settings.environment };
  function assertAuthority(value) {
    if (!object(value) || value.broker_base_url !== authority.broker_base_url || value.environment !== authority.environment) invalidBinding();
  }

  function endpoint(raw) {
    try {
      if (typeof raw !== 'string' || raw.length > 255 || /[\s\x00-\x1f\x7f\\]/u.test(raw)) invalidBinding();
      const url = network.parse(raw, { endpoint: true });
      // Nango treats absolute or scheme-relative proxy paths as URL overrides.
      // Keep this bounded adapter to ordinary exact MCP endpoint paths.
      if (!/^\/[A-Za-z0-9/_~.-]*$/u.test(url.pathname) || url.pathname.startsWith('//') || url.pathname.includes('..')) invalidBinding();
      return url;
    } catch { invalidBinding(); }
  }
  function bound(input, creating = false) {
    if (!object(input)) invalidBinding();
    if (!creating || input.broker_base_url !== undefined || input.environment !== undefined) assertAuthority(input);
    const user = typeof input.user === 'string' ? input.user : input.user?.id;
    if (!identity(user) || !identity(input.connection_id) || !identity(input.request_id) || !Number.isSafeInteger(input.generation) || input.generation < 0 || (input.provider !== undefined && input.provider !== settings.provider)) invalidBinding();
    return { user, connection_id: input.connection_id, generation: input.generation, request_id: input.request_id, provider: settings.provider, url: endpoint(input.url).href, ...authority };
  }
  const tagsFor = binding => ({ product: settings.namespace, user_id: binding.user, connection_id: binding.connection_id, generation: String(binding.generation), connect_request_id: binding.request_id, provider: binding.provider, mcp_server_url: binding.url });
  function remoteIdentity(value) {
    assertAuthority(value);
    if (!object(value) || !identity(value.connection_id) || value.provider !== settings.provider) invalidBinding();
    return { connection_id: value.connection_id, provider: value.provider, ...authority };
  }
  function verifyRow(value, binding, remote, requireEndpoint = false, cleanup = false) {
    if (!object(value) || !identity(value.connection_id) || value.provider_config_key !== binding.provider || value.provider !== 'mcp-generic' || !object(value.tags)) invalidResponse();
    if (remote && (value.connection_id !== remote.connection_id || value.provider_config_key !== remote.provider)) invalidResponse();
    for (const [key, expected] of Object.entries(tagsFor(binding))) if (value.tags[key] !== expected) invalidResponse();
    if (value.errors !== undefined && (!Array.isArray(value.errors) || !cleanup && value.errors.length)) invalidResponse();
    if (requireEndpoint || value.connection_config !== undefined) {
      if (!object(value.connection_config) || value.connection_config.mcp_server_url !== binding.url) invalidResponse();
    }
    return { connection_id: value.connection_id, provider: value.provider_config_key, ...authority };
  }
  async function request(path, init, scope) {
    const send=()=>scope.run(() => fetchImpl(new URL(path, settings.base_url).href, { ...init, redirect: 'manual', signal: scope.signal }));
    try { return await (init.method==='GET' ? recoverRead(send,{signal:scope.signal,deadline:scope.expires}) : send()); }
    catch { if (scope.signal.aborted) throw scope.signal.reason; throw fault('nango_unavailable'); }
  }
  async function json(path, init, scope, status = 200) {
    const response = await request(path, init, scope);
    if (response.redirected || (response.status >= 300 && response.status < 400)) { cancel(response); invalidResponse(); }
    if (status !== null && response.status !== status) { cancel(response); throw fault('nango_unavailable'); }
    if (response.status === 204) return { response, data: null };
    let data;
    try { data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await bytes(response, scope, limit))); }
    catch (error) { if (scope.signal.aborted) throw scope.signal.reason; if (error?.code === 'nango_response_too_large') throw error; invalidResponse(); }
    return { response, data };
  }
  const authentication = () => ({ authorization: `Bearer ${settings.key}` });
  async function query(binding, remote, scope, multiple = false, cleanup = false) {
    const url = new URL('/connections', settings.base_url);
    if (remote) url.searchParams.set('connectionId', remote.connection_id);
    url.searchParams.set('integrationId', binding.provider);
    for (const [key, value] of Object.entries(tagsFor(binding))) url.searchParams.set(`tags[${key}]`, value);
    const maximum = multiple ? 100 : 1;
    url.searchParams.set('limit', String(maximum + 1));
    const { data } = await json(url.href, { method: 'GET', headers: authentication() }, scope);
    // Normal authorization has at most one result; cleanup may enumerate late
    // grants. Pagination or mixed tenant rows never prove authoritative absence.
    if (!object(data) || Object.keys(data).some(key => key !== 'connections') || !Array.isArray(data.connections) || data.connections.length > maximum) invalidResponse();
    const seen = new Set();
    return data.connections.map(value => {
      const result = verifyRow(value, binding, remote, false, cleanup);
      if (seen.has(result.connection_id)) invalidResponse();
      seen.add(result.connection_id); return result;
    });
  }
  function target(binding, value, init) {
    const remote = remoteIdentity(binding), approved = endpoint(binding.url);
    if (!(typeof value === 'string' || value instanceof URL) || String(value) !== approved.href) invalidBinding();
    if (init.method !== undefined && typeof init.method !== 'string') invalidBinding();
    const method = (init.method || 'GET').toUpperCase();
    if (!['POST', 'GET', 'DELETE'].includes(method) || (method !== 'POST' && init.body !== undefined && init.body !== null)) invalidBinding();
    return { remote, approved, method };
  }
  const protocolHeaders = new Set(['accept', 'content-type', 'mcp-session-id', 'mcp-protocol-version', 'last-event-id']);
  function headersFor(init, prefix = '') {
    const output = new Headers();
    try { for (const [key, value] of new Headers(init.headers)) if (protocolHeaders.has(key)) output.set(prefix + key, value); }
    catch { invalidBinding(); }
    return output;
  }
  function boundedResponse(response, scope, url) {
    if (response.redirected || (response.status >= 300 && response.status < 400)) { cancel(response); scope.close(); throw fault('nango_redirect_denied'); }
    if (Number(response.headers.get('content-length')) > limit) { cancel(response); scope.close(); throw fault('nango_response_too_large'); }
    const headers = new Headers();
    for (const [key, value] of response.headers) if (protocolHeaders.has(key) && !value.includes(settings.key)) headers.set(key, value);
    if (response.status >= 400 || !response.body || [204, 205, 304].includes(response.status)) {
      cancel(response); scope.close(); return new Response(null, { status: response.status, headers });
    }
    const reader = response.body.getReader(); let received = 0, finished = false, output;
    const finish = () => { if (finished) return; finished = true; scope.signal.removeEventListener('abort', abort); scope.close(); try { reader.releaseLock(); } catch {} };
    const stop = () => { void reader.cancel().catch(() => {}); };
    const abort = () => { if (finished) return; stop(); output.error(scope.signal.reason); finish(); };
    const body = new ReadableStream({
      start(controller) { output = controller; scope.signal.addEventListener('abort', abort, { once: true }); if (scope.signal.aborted) abort(); },
      async pull(controller) {
        try {
          const { done, value } = await scope.run(() => reader.read());
          if (finished) return;
          if (done) { controller.close(); finish(); return; }
          received += value.byteLength;
          if (received > limit) throw fault('nango_response_too_large');
          controller.enqueue(value);
        } catch (error) { if (!finished) { stop(); controller.error(scope.signal.aborted ? scope.signal.reason : error?.code?.startsWith('nango_') ? error : fault('nango_unavailable')); finish(); } }
      },
      cancel() { stop(); finish(); },
    });
    const result = new Response(body, { status: response.status, headers });
    Object.defineProperty(result, 'url', { value: url });
    return result;
  }

  return {
    async createSession(input) {
      const binding = bound(input, true), scope = deadline(input.signal, timeout);
      try {
        const body = { allowed_integrations: [binding.provider], integrations_config_defaults: { [binding.provider]: { connection_config: { mcp_server_url: binding.url } } }, tags: tagsFor(binding) };
        const { data } = await json('/connect/sessions', { method: 'POST', headers: { ...authentication(), 'content-type': 'application/json' }, body: JSON.stringify(body) }, scope, 201);
        const value = data?.data;
        if (!object(value) || !secret(value.token) || typeof value.connect_link !== 'string' || typeof value.expires_at !== 'string') invalidResponse();
        let link;
        try { link = new URL(value.connect_link); } catch { invalidResponse(); }
        if (link.origin !== settings.connect_origin || link.username || link.password || link.hash || /[\s\x00-\x1f\x7f\\]/u.test(value.connect_link)) invalidResponse();
        const expiry = Date.parse(value.expires_at), remaining = expiry - Date.now();
        if (!Number.isFinite(expiry) || remaining <= 0 || remaining > 60 * 60_000) invalidResponse();
        return { ...binding, token: value.token, link: link.href, expires_at: value.expires_at };
      } finally { scope.close(); }
    },
    async findConnection(input) {
      const binding = bound(input), scope = deadline(input.signal, timeout);
      try { return (await query(binding, input.remote ? remoteIdentity(input.remote) : null, scope))[0] || null; }
      finally { scope.close(); }
    },
    async findConnections(input) {
      const binding = bound(input), scope = deadline(input.signal, timeout);
      try { return await query(binding, input.remote ? remoteIdentity(input.remote) : null, scope, true); }
      finally { scope.close(); }
    },
    async findConnectionsForCleanup(input) {
      const binding = bound(input), scope = deadline(input.signal, timeout);
      // Broken provider authorization must not prevent deleting its credential.
      // Identity, endpoint and broker authority remain mandatory for cleanup.
      try { return await query(binding, input.remote ? remoteIdentity(input.remote) : null, scope, true, true); }
      finally { scope.close(); }
    },
    async cancelSession(input) {
      assertAuthority(input);
      const token = input.token;
      if (!secret(token)) invalidBinding();
      const scope = deadline(undefined, timeout);
      try {
        const { response, data } = await json('/connect/session', { method: 'DELETE', headers: { authorization: `Bearer ${token}` } }, scope, null);
        return { outcome: response.status === 204 ? 'confirmed' : response.status === 401 && data?.error?.code === 'unknown_connect_session_token' ? 'already_missing' : 'pending' };
      } catch { return { outcome: 'pending' }; } finally { scope.close(); }
    },
    async deleteConnection(input) {
      const remote = remoteIdentity(input), scope = deadline(undefined, timeout);
      const url = new URL('/connections/' + encodeURIComponent(remote.connection_id), settings.base_url);
      url.searchParams.set('provider_config_key', remote.provider);
      try {
        const { response, data } = await json(url.href, { method: 'DELETE', headers: authentication() }, scope, null);
        return { outcome: response.status === 200 && data?.success === true ? 'confirmed' : [400, 404].includes(response.status) && (data?.error?.code ?? data?.code) === 'unknown_connection' ? 'already_missing' : 'pending' };
      } catch { return { outcome: 'pending' }; } finally { scope.close(); }
    },
    /** Only use after verifying the Nango server's own upstream redirect policy. */
    async proxyFetch(binding, value, init = {}) {
      const { remote, approved, method } = target(binding, value, init), scope = deadline(init.signal, timeout);
      try {
        const headers = headersFor(init, 'nango-proxy-');
        for (const [key, value] of Object.entries({ ...authentication(), 'connection-id': remote.connection_id, 'provider-config-key': remote.provider, retries: '0', 'base-url-override': approved.origin, 'forward-headers-on-redirect': 'false' })) headers.set(key, value);
        const response = await request('/proxy' + approved.pathname, { method, headers, ...(method === 'POST' && init.body !== undefined ? { body: init.body } : {}) }, scope);
        return boundedResponse(response, scope, approved.href);
      } catch (error) { scope.close(); throw error; }
    },
    /**
     * Nango refreshes credentials, while Tormie's guarded fetch owns DNS and
     * redirect enforcement. The token is held only during this operation.
     * onCredential registers it with the invocation's existing output scrubber.
     */
    async authorizedFetch(input, value, init = {}, remoteFetch, { check, onCredential } = {}) {
      const binding = bound(input), remote = remoteIdentity(input.remote);
      const { approved, method } = target({ ...remote, url: binding.url }, value, init);
      if (typeof remoteFetch !== 'function') invalidBinding();
      const scope = deadline(init.signal, timeout);
      try {
        if (!(await query(binding, remote, scope)).length) throw fault('nango_unavailable');
        const url = new URL('/connections/' + encodeURIComponent(remote.connection_id), settings.base_url);
        url.searchParams.set('provider_config_key', remote.provider); url.searchParams.set('refresh_token', 'false'); url.searchParams.set('force_refresh', 'false');
        const { data } = await json(url.href, { method: 'GET', headers: authentication() }, scope);
        verifyRow(data, binding, remote, true);
        const token = data.credentials?.access_token, expiry = data.credentials?.expires_at;
        if (!secret(token) || (expiry !== undefined && (typeof expiry !== 'string' || !Number.isFinite(Date.parse(expiry)) || Date.parse(expiry) <= Date.now()))) invalidResponse();
        const headers = headersFor(init); headers.set('authorization', `Bearer ${token}`);
        onCredential?.(token);
        check?.();
        if (scope.signal.aborted) throw scope.signal.reason;
        let response;
        try { response = await scope.run(() => remoteFetch(approved, { method, headers, ...(method === 'POST' && init.body !== undefined ? { body: init.body } : {}), redirect: 'manual', signal: scope.signal })); }
        catch (error) { if (scope.signal.aborted) throw scope.signal.reason; if (error?.code === 'connection_redirect_denied') throw fault('nango_redirect_denied'); throw Object.assign(fault('nango_unavailable'),{transient:transientError(error)}); }
        return boundedResponse(response, scope, approved.href);
      } catch (error) { scope.close(); throw error; }
    },
  };
}
