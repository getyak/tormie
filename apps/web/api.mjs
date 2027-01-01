import {activeTranslator} from './interface-language.mjs';
// Same-origin, cookie-authenticated API. Tokens and keys never enter browser storage.
export class APIError extends Error {
  constructor(message, status = 0, code = '', asset = null) { super(message); this.status = status; this.code = code; this.asset = canonicalAsset(asset); }
}

// Retain only public asset metadata from partial-success errors. Filesystem paths,
// credentials, content and arbitrary server fields must never enter recovery UI.
export function canonicalAsset(value) {
  if (!value || typeof value !== 'object' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value.id || '')) return null;
  const asset = { id: value.id, url: '/api/v1/assets/' + value.id };
  if (typeof value.filename === 'string') asset.filename = value.filename.slice(0, 512);
  if (typeof value.mime_type === 'string') asset.mime_type = value.mime_type.split(';')[0].slice(0, 120);
  if (Number.isSafeInteger(value.size_bytes) && value.size_bytes >= 0) asset.size_bytes = value.size_bytes;
  if (typeof value.sha256 === 'string' && /^[0-9a-f]{64}$/i.test(value.sha256)) asset.sha256 = value.sha256;
  if (typeof value.created_at === 'string' && Number.isFinite(Date.parse(value.created_at))) asset.created_at = value.created_at;
  return asset;
}

export class TormieAPI {
  constructor() { this.csrf = ''; this.timings = []; this.userID = null; this.binding = 0; }
  bindUser(userID = null) {
    if (userID !== null && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(userID)) throw new APIError(activeTranslator()('api.signInIntended'), 409, 'user_context_required');
    this.userID = userID; this.binding++; this.csrf = '';
  }
  async request(path, { method = 'GET', body, signal, headers = {}, idempotencyKey, expectedUserID, responseType } = {}) {
    const userID = this.userID, binding = this.binding;
    const publicRequest = ['/config', '/auth/session', '/auth/email/login', '/auth/email/register', '/auth/exchange'].includes(path.split('?')[0]);
    if (!publicRequest && !userID) throw new APIError(activeTranslator()('api.signInIntended'), 409, 'user_context_required');
    if (expectedUserID !== undefined && expectedUserID !== userID) throw new APIError(activeTranslator()('api.accountChanged'), 0, 'user_context_stale');
    const start = performance.now();
    const multipart = body instanceof FormData;
    const binary = body instanceof Blob;
    const options = { method, credentials: 'same-origin', cache: /^\/assets\/[0-9a-f-]+\/preview\?size=(480|960|1600)$/.test(path) ? 'no-cache' : 'no-store', signal,
      headers: { Accept: 'application/json', 'X-Tormie-Chat-Tools': '1', ...(body && !multipart ? { 'Content-Type': binary ? (body.type || 'application/octet-stream') : 'application/json' } : {}),
        ...(method !== 'GET' ? { 'Idempotency-Key': idempotencyKey || crypto.randomUUID(), ...(this.csrf ? { 'X-CSRF-Token': this.csrf } : {}) } : {}), ...headers } };
    if (path === '/auth/session') options.priority = 'high';
    if (path === '/config') options.priority = 'low';
    options.headers = new Headers(options.headers);
    if (method === 'POST' && path === '/messages') options.headers.set('X-Tormie-Answer-View', '1');
    if (method === 'POST' && path === '/messages') options.headers.set('X-Tormie-Contact-Cards', '1');
    if (method === 'POST' && path === '/messages') options.headers.set('X-Tormie-Reminder-Cards', '1');
    if (path === '/messages/message-only') options.headers.delete('X-Tormie-Chat-Tools');
    if (!publicRequest) options.headers.set('X-Tormie-User-ID', userID);
    if (body !== undefined) options.body = multipart || binary ? body : JSON.stringify(body);
    try {
      const response = await fetch('/api/v1' + path, options);
      if (path === '/auth/session' && response.status === 204) {
        const revision = options.headers.get('X-Tormie-If-Session');
        if (!revision || response.redirected || response.headers.get('X-Tormie-Session-Revision') !== revision)
          throw new APIError(activeTranslator()('api.sessionNotConfirmed'));
        return { confirmedRevision: revision };
      }
      const contentType = response.headers.get('content-type') || '';
      if(responseType==='events' && response.ok){
        if(binding!==this.binding || userID!==this.userID){
          await response.body?.cancel();
          throw new APIError(activeTranslator()('api.accountChanged'),0,'user_context_stale');
        }
        return response;
      }
      const result = responseType === 'blob' && response.ok ? await response.blob() : contentType.includes('json') ? await response.json() : {};
      if (binding !== this.binding || userID !== this.userID) throw new APIError(activeTranslator()('api.accountChanged'), 0, 'user_context_stale');
      if (!response.ok) {
        const error = new APIError(result.error?.message || result.message ||
          (response.status === 401 ? activeTranslator()('api.sessionEnded') : activeTranslator()('api.requestNotFinished')),
          response.status, result.error?.code || result.code, result.asset);
        error.retryable = result.error?.retryable;
        const retryAfter = response.headers.get('Retry-After');
        if (retryAfter) {
          const delay = /^\d+$/.test(retryAfter) ? Number(retryAfter) * 1000 : Date.parse(retryAfter) - Date.now();
          if (Number.isSafeInteger(delay) && delay > 0) error.retryAfterMs = delay;
        }
        throw error;
      }
      if (result.csrfToken) this.csrf = result.csrfToken;
      return result;
    } catch (error) {
      if (error.name === 'AbortError' || error instanceof APIError) throw error;
      throw new APIError(activeTranslator()('api.cannotReach'));
    } finally {
      // Only operation names and durations are retained; never record payloads or search terms.
      const operation = path.split('?')[0].replace(/\/[0-9a-f-]{20,}/gi, '/:id');
      this.timings.push({ operation, durationMs: Math.round(performance.now() - start) });
      this.timings = this.timings.slice(-30);
      performance.measure('tormie:request:' + operation, { start, end: performance.now() });
      if (performance.getEntriesByType('measure').length > 100) performance.clearMeasures();
    }
  }
}

// One-shot reads for the initial navigation only. Never reuse a session on retry.
export function beginDiscovery(resume) {
  const controller = new AbortController();
  const {signal} = controller;
  const deadline = setTimeout(() => controller.abort(), 20_000);
  const read = path => new TormieAPI().request(path,{signal});
  const session = resume?.revision ? (async () => {
    const value = await new TormieAPI().request('/auth/session', {
      signal, headers: {'X-Tormie-If-Session':resume.revision}
    });
    if (value.confirmedRevision !== resume.revision) return value;
    // A missing, corrupt or expired local copy needs a full live read.
    return (await resume.confirm()) ?? read('/auth/session');
  })() : read('/auth/session');
  // Returning workspaces have their capabilities in the verified response.
  // Don't compete with that request for the first network round trip.
  const config = resume?.revision ? session.then(() => read('/config')) : read('/config');
  // The module graph can arrive after either request has settled.
  void Promise.allSettled([session,config]).then(() => clearTimeout(deadline));
  const cancel = () => controller.abort();
  return {session,config,cancel,signal};
}

export const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
export const plainOriginal = record => {
  if (typeof record.text === 'string') return record.text;
  if (typeof record.content === 'string') return record.content;
  const parsed = new DOMParser().parseFromString(record.meta?.original_html || record.originalHTML || record.html || '', 'text/html');
  parsed.querySelectorAll('script,style,iframe,object').forEach(element => element.remove());
  parsed.querySelectorAll('br').forEach(element => element.replaceWith('\n'));
  parsed.querySelectorAll('p,div,li').forEach(element => element.append('\n'));
  return parsed.body.textContent || '';
};
export function safeMediaURL(value, userID) {
  if (typeof value !== 'string' || typeof userID !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(userID)) return null;
  try {
    const url = new URL(value, location.origin);
    if (url.origin !== location.origin || url.username || url.password || url.hash || !/^\/api\/v1\/assets\/[0-9a-f-]+$/i.test(url.pathname)) return null;
    const query = [...url.searchParams];
    if (query.length && (query.length !== 1 || query[0][0] !== 'owner' || query[0][1] !== userID)) return null;
    url.searchParams.set('owner', userID);
    return url.href;
  } catch { return null; }
}

// Call only with an already owner-bound original URL. Downloads keep that URL.
export function imagePreviewURL(value, size = 960) {
  if (![480, 960, 1600].includes(size)) return null;
  try {
    const url = new URL(value, location.origin);
    if (url.origin !== location.origin || url.username || url.password || url.hash || !/^\/api\/(?:v1|account)\/assets\/[0-9a-f-]{36}$/i.test(url.pathname)) return null;
    url.pathname += '/preview'; url.searchParams.set('size', String(size));
    return url.href;
  } catch { return null; }
}

export const supportsImagePreview = mime => /^image\/(jpeg|png|webp|gif|avif)$/i.test(String(mime || ""));
