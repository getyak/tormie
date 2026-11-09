import https from 'node:https';
import http from 'node:http';

export const defaultServiceOrigin = 'https://smile-m4-minimac-mini.tail25e61f.ts.net:18443';
export class ServiceError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
  get authenticationLost() { return this.status === 401 || ['user_context_mismatch', 'user_context_required'].includes(this.code); }
}
export function serviceOrigin(value) {
  const url = new URL(value);
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/' || (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(url.hostname)))) throw new Error('The configured service origin is invalid.');
  return url.origin;
}

export function serviceRequest(origin, path, { method = 'GET', body, token, owner, receipt, signal, binary = false, range, chatTools = false } = {}) {
  if (!/^[a-z][a-z0-9_/-]*(?:\?[^#]*)?$/i.test(path)) return Promise.reject(new Error('Invalid service path.'));
  const url = new URL('/api/v1/' + path, origin); const bytes = body === undefined ? null : Buffer.from(JSON.stringify(body));
  return new Promise((resolve, reject) => {
    const headers = { Accept: binary ? '*/*' : 'application/json' };
    if (bytes) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = bytes.length; }
    if (token) headers.Authorization = 'Bearer ' + token;
    if (owner) headers['X-Tormie-User-ID'] = owner;
    if (receipt) headers['Idempotency-Key'] = receipt;
    if (range) headers.Range = range;
    if (chatTools === true) headers['X-Tormie-Chat-Tools'] = '1';
    const transport = url.protocol === 'https:' ? https : http;
    const request = transport.request(url, { method, headers, signal }, response => {
      const chunks = []; let length = 0; const limit = binary ? 32 * 1024 * 1024 : 16 * 1024 * 1024;
      response.on('data', chunk => { length += chunk.length; if (length > limit) { request.destroy(new ServiceError(413, 'too_large', 'This response is too large to open here.')); return; } chunks.push(chunk); });
      response.on('end', () => {
        const data = Buffer.concat(chunks);
        if (response.statusCode >= 300 && response.statusCode < 400) { reject(new ServiceError(502, 'redirect_rejected', 'The service unexpectedly redirected this request.')); return; }
        if (response.statusCode < 200 || response.statusCode >= 300) {
          let code; try { code = JSON.parse(data.toString()).error?.code; } catch { /* Never expose a provider response body. */ }
          const message = response.statusCode === 401 ? 'Your session expired. Sign in again.' : code === 'version_conflict' ? 'This record changed on another device. Your edit is kept for review.' : response.statusCode === 409 ? 'The account or record changed. Your local original is kept.' : response.statusCode === 403 ? 'This action is not available for this account.' : 'The service could not finish this request. Try again.';
          reject(new ServiceError(response.statusCode, code, message)); return;
        }
        if (binary) { resolve({ bytes: data, type: response.headers['content-type'] || 'application/octet-stream' }); return; }
        try { resolve(JSON.parse(data.toString('utf8'))); } catch { reject(new ServiceError(502, 'invalid_response', 'The service returned an unreadable response.')); }
      });
      response.on('error', reject);
    });
    request.setTimeout(binary ? 30000 : 15000, () => request.destroy(new ServiceError(503, 'connection_timeout', 'The connection is taking longer than expected. Your saved records remain here.')));
    request.on('error', reject); if (bytes) request.write(bytes); request.end();
  });
}
