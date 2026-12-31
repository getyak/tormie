import https from 'node:https';
import http from 'node:http';
import zlib from 'node:zlib';

export const defaultServiceOrigin = 'https://api.tormie.com';
export class ServiceError extends Error {
  constructor(status, code, message, {responseReceived = false, responseStatus = status} = {}) { super(message); this.status = status; this.code = code; this.responseReceived = responseReceived; this.responseStatus = responseReceived ? responseStatus : null; }
  get authenticationLost() { return this.status === 401 || ['user_context_mismatch', 'user_context_required'].includes(this.code); }
}

const knownCauses = {
  research_scope_changed:'Start a new Notes search for the changed filters.',
  invalid_note_research_scope:'Check your Notes search and filters, then try again.',
  invalid_note_research_session:'Open a new research conversation from Notes.',
  card_tool_denied:'Allow Tormie to search and read your notes in Agent settings.',
  ai_consent_required: 'AI processing is off. Review AI processing in Settings > Privacy & account before requesting a reply.',
  voice_consent_required: 'Audio transcription is off. Review audio transcription in Settings > Privacy & account.',
  privacy_request_expired: 'Processing permissions changed after this request. Review the message and send it again explicitly.',
  privacy_disclosure_changed: 'The processing disclosure changed. Review Settings > Privacy & account before allowing access.',
  context_revision_conflict: 'The conversation context changed. Review it before sending again.',
  card_context_changed: 'The source note changed. Review it before sending again.',
  space_version_conflict: 'The Agent settings changed. Review them before sending again.',
  version_conflict: 'This record changed on another device. Your edit is kept for review.',
  idempotency_mismatch: 'The original request identity was used for different content. Review the original conversation before sending again.',
  ai_unavailable: 'AI replies are unavailable on this service. Check the service configuration.',
};
const networkCodes = {ECONNRESET:'connection_lost',ECONNREFUSED:'connection_refused',ENOTFOUND:'host_unreachable',EAI_AGAIN:'host_unreachable',ETIMEDOUT:'connection_timeout'};
const ownValue = (values, key) => Object.hasOwn(values, key) ? values[key] : undefined;
export function requestFailure(error) {
  const status = Number.isInteger(error?.status) && error.status >= 400 && error.status <= 599 ? error.status : null;
  const code = ownValue(networkCodes,error?.code) || (typeof error?.code === 'string' && /^[a-z][a-z0-9_]{0,63}$/.test(error.code) ? error.code : 'request_unconfirmed');
  const rejected = error?.responseReceived === true && status !== null && status < 500 && status !== 408;
  const privacy = ['ai_consent_required','voice_consent_required','privacy_disclosure_changed'].includes(code);
  const network = {connection_lost:'The connection was interrupted.',connection_refused:'The connection to the service was refused.',host_unreachable:'The service address could not be reached.',connection_timeout:'The connection timed out.',invalid_response:'The service returned an unreadable response.',redirect_rejected:'The service unexpectedly redirected the request.'};
  const cause = ownValue(knownCauses,code) || ownValue(network,code) || (status === 401 ? 'Your session expired. Sign in again.' : status === 403 ? 'This action is not allowed for this account.' : status === 429 ? 'The service is busy or its request limit was reached.' : status ? `The service returned HTTP ${status}.` : 'The request was not confirmed.');
  return {kind:rejected?'rejected':'uncertain',status:error?.responseReceived === true ? (error.responseStatus ?? status) : null,code,recovery:privacy?'privacy':rejected?'review':'reconcile',message:rejected?cause:cause+' The request outcome is not confirmed. Check the original request before sending again.'};
}
export function serviceOrigin(value) {
  const url = new URL(value);
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/' || (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(url.hostname)))) throw new Error('The configured service origin is invalid.');
  return url.origin;
}

export function serviceRequest(origin,path,options={}){
  // Race a stalled socket only for these idempotent authorization checks.
  // The lease check uses POST but cannot dispatch tools. Never race /call.
  const privacy=path==='privacy'&&(options.method??'GET')==='GET'&&options.body===undefined;
  const lease=options.method==='POST'&&/^agent-hosts\/[0-9a-f-]+\/chats\/[0-9a-f-]+\/tools\/check$/.test(path)
    && typeof options.body?.lease_id==='string'&&typeof options.body?.runtime_id==='string'
    && Object.keys(options.body).length===2;
  if(!(privacy||lease)||!options.owner||!options.token)return requestOnce(origin,path,options);
  const stop=new AbortController();
  const signal=options.signal?AbortSignal.any([options.signal,stop.signal]):stop.signal;
  const read=fresh=>requestOnce(origin,path,{...options,signal},fresh);
  let timer,fallback;
  const freshRead=()=>fallback??=read(true);
  const backup=new Promise((resolve,reject)=>{
    timer=setTimeout(()=>freshRead().then(resolve,reject),lease?650:1250);
  });
  const first=read(false).catch(error=>{
    // A stale pooled socket can reset before the fallback timer fires.
    // Never retry a server decision, cancellation or tool dispatch.
    if(lease&&!signal.aborted&&!error.status&&error.code==='ECONNRESET')return freshRead();
    throw error;
  });
  return Promise.race([first,backup]).finally(()=>{clearTimeout(timer);stop.abort();});
}

function requestOnce(origin, path, { method = 'GET', body, token, owner, receipt, signal, binary = false, streaming = false, events = false, range, ifNoneMatch, chatTools = false, requireUnrestored = false, voiceJobs, filename, contentType, sha256, timeout } = {}, fresh=false) {
  if (!/^[a-z][a-z0-9_/-]*(?:\?[^#]*)?$/i.test(path)) return Promise.reject(new Error('Invalid service path.'));
  const url = new URL('/api/v1/' + path, serviceOrigin(origin));
  const raw = Buffer.isBuffer(body) || body instanceof Uint8Array;
  const bytes = body === undefined ? null : raw ? Buffer.from(body) : Buffer.from(JSON.stringify(body));
  if (bytes?.length > 32 * 1024 * 1024) return Promise.reject(new ServiceError(413, 'too_large', 'Choose an original file up to 32 MB.'));
  return new Promise((resolve, reject) => {
    const headers = { Accept: events ? 'text/event-stream' : binary ? '*/*' : 'application/json', 'X-Tormie-Client': 'macos' };
    // Compressed transfers cut large note pages by about four times on slow links.
    // Streamed originals keep their exact bytes and ranges, so they are never negotiated.
    if (!streaming) headers['Accept-Encoding'] = events ? 'gzip' : 'gzip, deflate, br';
    if (bytes) { headers['Content-Type'] = raw ? (contentType || 'application/octet-stream') : 'application/json'; headers['Content-Length'] = bytes.length; }
    if (raw && filename !== undefined) headers['X-Filename'] = filename;
    if (raw && sha256 !== undefined) headers['X-Content-SHA256'] = sha256;
    if (token) headers.Authorization = 'Bearer ' + token;
    if (owner) headers['X-Tormie-User-ID'] = owner;
    if (receipt) headers['Idempotency-Key'] = receipt;
    if (range) headers.Range = range;
    if (ifNoneMatch && /^\"[a-f0-9]{64}\"$/i.test(ifNoneMatch)) headers['If-None-Match'] = ifNoneMatch;
    if (chatTools === true && method === 'POST' && url.pathname.endsWith('/messages')) headers['X-Tormie-Answer-View'] = '1';
    if (chatTools === true && method === 'POST' && url.pathname.endsWith('/messages')) {
      headers['X-Tormie-Contact-Cards'] = '1';
      headers['X-Tormie-Reminder-Cards'] = '1';
    }
    if (chatTools === true) headers['X-Tormie-Chat-Tools'] = '1';
    if (requireUnrestored === true) headers['X-Tormie-Require-Unrestored'] = '1';
    if (voiceJobs) headers['X-Tormie-Voice-Jobs'] = voiceJobs;
    const transport = url.protocol === 'https:' ? https : http;
    const request = transport.request(url, { method, headers, signal, ...(fresh?{agent:false}:{}) }, response => {
      if(events && response.statusCode===200){
        if(!/^text\/event-stream(?:;|$)/i.test(response.headers['content-type']||'')){
          response.destroy();
          reject(new ServiceError(502,'invalid_response','Expected a reply stream.'));
          return;
        }
        response.on('error',()=>{});
        const encoding=String(response.headers['content-encoding']||'identity').trim().toLowerCase();
        if(encoding==='identity'){resolve({stream:response});return;}
        if(encoding!=='gzip'){
          response.destroy();
          reject(new ServiceError(502,'invalid_response','Unexpected reply encoding.'));
          return;
        }
        const stream=zlib.createGunzip();
        stream.on('error',()=>{});
        response.on('error',error=>stream.destroy(error));
        stream.once('close',()=>response.destroy());
        response.pipe(stream);
        resolve({stream});
        return;
      }
      if(binary&&streaming&&[200,206,...(ifNoneMatch?[304]:[])].includes(response.statusCode)){
        response.pause();response.on('error',()=>{});
        const safe=Object.fromEntries(['content-type','content-length','content-range','accept-ranges','etag'].filter(name=>response.headers[name]!==undefined).map(name=>[name,response.headers[name]]));
        resolve({stream:response,status:response.statusCode,type:response.headers['content-type']||'application/octet-stream',headers:safe});return;
      }
      const chunks = []; let length = 0; const limit = binary ? 32 * 1024 * 1024 : 16 * 1024 * 1024;
      const encoding = String(response.headers['content-encoding'] || '').trim().toLowerCase();
      let source = response;
      if (encoding && encoding !== 'identity' && response.statusCode !== 304) {
        source = encoding === 'gzip' || encoding === 'x-gzip' ? zlib.createGunzip()
          : encoding === 'deflate' ? zlib.createInflate()
          : encoding === 'br' ? zlib.createBrotliDecompress()
          : null;
        if (!source) { request.destroy(new ServiceError(502, 'invalid_response', 'The service returned an unreadable response.')); return; }
        response.on('error', error => { source.destroy(error); });
        response.pipe(source);
      }
      source.on('data', chunk => { length += chunk.length; if (length > limit) { request.destroy(new ServiceError(413, 'too_large', 'This response is too large to open here.')); return; } chunks.push(chunk); });
      source.on('end', () => {
        const data = Buffer.concat(chunks);
        if (response.statusCode >= 300 && response.statusCode < 400) { reject(new ServiceError(502, 'redirect_rejected', 'The service unexpectedly redirected this request.')); return; }
        if (response.statusCode < 200 || response.statusCode >= 300) {
          let code, asset; try { const parsed = JSON.parse(data.toString()); code = parsed.error?.code; if (path.split('?')[0] === 'voice/transcribe') asset = recoveryAsset(parsed.asset, owner); } catch { /* Never expose a provider response body. */ }
          code = typeof code === 'string' && /^[a-z][a-z0-9_]{0,63}$/.test(code) ? code : undefined;
          const message = ownValue(knownCauses,code) || (response.statusCode === 401 ? 'Your session expired. Sign in again.' : response.statusCode === 409 ? 'The account or record changed. Your local original is kept.' : response.statusCode === 403 ? 'This action is not available for this account.' : 'The service could not finish this request. Try again.');
          const error = new ServiceError(response.statusCode, code, message, {responseReceived:true});if(response.statusCode===416&&/^bytes \*\/\d+$/.test(response.headers['content-range']||''))error.contentRange=response.headers['content-range']; if (asset) error.asset = asset;
          reject(error); return;
        }
        if (binary) { resolve({ bytes: data, type: response.headers['content-type'] || 'application/octet-stream' }); return; }
        try { resolve(JSON.parse(data.toString('utf8'))); } catch { reject(new ServiceError(502, 'invalid_response', 'The service returned an unreadable response.')); }
      });
      source.on('error', error => reject(error instanceof ServiceError ? error : new ServiceError(502, 'invalid_response', 'The service returned an unreadable response.')));
      if (source === response) response.on('error', reject);
    });
    request.setTimeout(Number.isSafeInteger(timeout) && timeout > 0 ? timeout : binary ? 30000 : 15000, () => request.destroy(new ServiceError(503, 'connection_timeout', 'The connection is taking longer than expected. Your saved records remain here.')));
    request.on('error', reject); if (bytes) request.write(bytes); request.end();
  });
}

function recoveryAsset(asset, owner) {
  if (!asset || !owner || asset.user_id !== owner || typeof asset.id !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(asset.id) || !/^[a-f0-9]{64}$/.test(asset.sha256 || '') || typeof asset.filename !== 'string' || asset.filename.length > 512 || /[\r\n\0]/.test(asset.filename) || typeof asset.mime_type !== 'string' || !/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(asset.mime_type)) return undefined;
  const safe = { id: asset.id, user_id: owner, filename: asset.filename, mime_type: asset.mime_type, sha256: asset.sha256, url: '/api/v1/assets/' + asset.id };
  if (Number.isSafeInteger(asset.size_bytes) && asset.size_bytes >= 0) safe.size_bytes = asset.size_bytes;
  if (typeof asset.created_at === 'string' && Number.isFinite(Date.parse(asset.created_at))) safe.created_at = asset.created_at;
  return safe;
}
