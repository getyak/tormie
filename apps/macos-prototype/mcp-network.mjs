import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { Readable } from 'node:stream';

const messages = {
  invalid_connection: ['Enter a service name, endpoint, location and supported authentication.', 400],
  unsafe_connection_url: ['Choose a public HTTPS endpoint or an explicit literal loopback endpoint.', 400],
  connection_auth_required: ['A valid bearer credential is required. Check this connection.', 401],
  connection_unavailable: ['The service could not be reached or did not provide a valid MCP response.', 502],
  connection_aborted: ['The connection operation was cancelled.', 409],
  connection_stale: ['This connection operation is no longer current.', 409],
  connection_timeout: ['The connection operation exceeded its time limit.', 504],
  connection_redirect_denied: ['The service redirected the request. Enter its final endpoint.', 502],
  connection_response_too_large: ['The service response exceeds the connection limit.', 502],
  connection_tool_limit: ['The service tool catalog exceeds the connection limit.', 502],
  connection_invalid_result: ['The service did not provide a usable bounded tool catalog or result.', 502],
  connection_tool_changed: ['The selected tool changed. Check the connection and review its tools again.', 409],
  invalid_connection_call: ['Choose an exact discovered tool and bounded JSON object arguments.', 400],
  connection_call_uncertain: ['The tool call may have reached the service. Inspect its outcome before trying again.', 502]
};

export class MCPServiceError extends Error {
  constructor(code) {
    const [message, status] = messages[code] || messages.connection_unavailable;
    super(message); this.name = 'MCPServiceError'; this.code = code in messages ? code : 'connection_unavailable'; this.status = status;
  }
}
export const mcpError = code => new MCPServiceError(code);

export function waitForMCP(value, signal) {
  const pending = Promise.resolve(value);
  // The operation itself can synchronously cancel its caller before returning
  // a rejected promise. Always consume that rejection, including after abort.
  if (signal.aborted) { pending.catch(() => {}); return Promise.reject(signal.reason); }
  return new Promise((resolve, reject) => {
    const aborted = () => { signal.removeEventListener('abort', aborted); reject(signal.reason); };
    signal.addEventListener('abort', aborted, { once: true });
    pending.then(result => { signal.removeEventListener('abort', aborted); resolve(result); }, error => { signal.removeEventListener('abort', aborted); reject(error); });
  });
}

const loopback = address => address === '::1' || (isIP(address) === 4 && address.split('.')[0] === '127');
function publicAddress(address) {
  if (isIP(address) === 4) {
    const [a, b, c] = address.split('.').map(Number);
    return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && (b === 0 || b === 168 || (b === 88 && c === 99))) || (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) || (a === 203 && b === 0 && c === 113));
  }
  if (isIP(address) === 6) {
    const parts = new URL(`https://[${address}]/`).hostname.slice(1, -1).split(':');
    const first = parseInt(parts[0], 16), second = parseInt(parts[1] || '0', 16);
    return first >= 0x2000 && first <= 0x3fff && first !== 0x2002 && !(first === 0x2001 && (second < 0x200 || second === 0xdb8)) && !(first === 0x3fff && second < 0x1000);
  }
  return false;
}

/** Independent of the shared server. DNS is checked and pinned at each request;
 * local selection permits only the exact selected endpoint, including its path.
 * No fetch override, alternative DNS or private remote target is available in a
 * packaged app. Tests can inject those boundaries only under node --test. */
export function mcpNetwork(options = {}, fetchImpl) {
  const testing = !!process.env.NODE_TEST_CONTEXT;
  if ((options.test_network || fetchImpl !== undefined) && !testing) throw mcpError('invalid_connection');
  if (fetchImpl !== undefined && typeof fetchImpl !== 'function') throw mcpError('invalid_connection');
  const testNetwork = testing ? options.test_network : null;
  const timeout = Math.min(30000, Math.max(100, Number(options.timeout_ms) || 10000));
  const maxBody = 1024 * 1024;
  function parse(connection) {
    let url;
    if (!connection || typeof connection.url !== 'string' || connection.url.length > 2048 || /[\s\x00-\x1f\x7f\\]/.test(connection.url)) throw mcpError('unsafe_connection_url');
    try { url = new URL(connection.url); } catch { throw mcpError('unsafe_connection_url'); }
    const hostname = url.hostname.replace(/^\[|\]$/g, '');
    if (!['local', 'remote'].includes(connection.location) || url.username || url.password || url.search || url.hash || connection.url.includes('?') || connection.url.includes('#') || !hostname || hostname.endsWith('.')) throw mcpError('unsafe_connection_url');
    if (connection.location === 'local') {
      // WHATWG normalizes integer, octal and abbreviated IPv4 addresses. Require
      // the entered host itself to be the explicit canonical loopback literal.
      const authority = connection.url.match(/^https?:\/\/([^/?#]+)/i)?.[1];
      const enteredHost = authority?.startsWith('[') ? authority.slice(0, authority.indexOf(']') + 1) : authority?.split(':')[0];
      if (!['http:', 'https:'].includes(url.protocol) || !loopback(hostname) || enteredHost !== url.hostname) throw mcpError('unsafe_connection_url');
    } else {
      if (url.protocol !== 'https:' || (isIP(hostname) && !publicAddress(hostname)) || (!isIP(hostname) && (!hostname.includes('.') || /\.(localhost|local|internal|home|lan)$/i.test(hostname)))) throw mcpError('unsafe_connection_url');
    }
    return url;
  }
  async function validate(connection, value, signal, check) {
    check(); const endpoint = parse(connection); let url;
    try { url = new URL(value); } catch { throw mcpError('unsafe_connection_url'); }
    if (url.href !== endpoint.href) throw mcpError('unsafe_connection_url');
    const hostname = url.hostname.replace(/^\[|\]$/g, '');
    const addresses = isIP(hostname) ? [{ address: hostname, family: isIP(hostname) }] : await waitForMCP((testNetwork?.lookup || dnsLookup)(hostname, { all: true, verbatim: true }), signal);
    check();
    if (!Array.isArray(addresses) || !addresses.length || addresses.length > 32 || addresses.some(row => !row || !isIP(row.address) || row.family !== isIP(row.address) || !(connection.location === 'local' ? loopback(row.address) : publicAddress(row.address) || (testNetwork?.allow_loopback && loopback(row.address))))) throw mcpError('unsafe_connection_url');
    return { url, addresses };
  }
  async function fetchSafe(connection, value, init, { signal, check, beforeDispatch = () => {} }) {
    const { url, addresses } = await validate(connection, value, signal, check);
    const requestSignal = init.signal ? AbortSignal.any([signal, init.signal]) : signal;
    const headers = new Headers(init.headers);
    for (const name of ['cookie', 'host', 'proxy-authorization', 'proxy-connection']) headers.delete(name);
    if (typeof init.body === 'string' && Buffer.byteLength(init.body) > 65536) throw mcpError('invalid_connection_call');
    check(); beforeDispatch();
    const response = fetchImpl ? await waitForMCP(fetchImpl(url, { ...init, headers, redirect: 'manual', signal: requestSignal, credentials: 'omit' }), requestSignal) : await new Promise((resolve, reject) => {
      const request = (url.protocol === 'https:' ? httpsRequest : httpRequest)(url, {
        method: init.method || 'GET', headers: Object.fromEntries(headers), signal: requestSignal, agent: false,
        lookup: (_hostname, lookupOptions, callback) => {
          if (typeof lookupOptions === 'function') { callback = lookupOptions; lookupOptions = {}; }
          const chosen = addresses[0]; callback(null, lookupOptions?.all ? addresses : chosen.address, chosen.family);
        }
      }, incoming => {
        try {
          if (!Number.isInteger(incoming.statusCode) || incoming.statusCode < 200 || incoming.statusCode > 599) throw mcpError('connection_unavailable');
          const responseHeaders = new Headers();
          for (const [key, value] of Object.entries(incoming.headers)) if (value !== undefined) responseHeaders.set(key, Array.isArray(value) ? value.join(', ') : value);
          const bodyless = [204, 205, 304].includes(incoming.statusCode) || init.method === 'HEAD';
          const result = new Response(bodyless ? null : Readable.toWeb(incoming), { status: incoming.statusCode, headers: responseHeaders });
          Object.defineProperty(result, 'url', { value: url.href });
          if (bodyless) incoming.resume(); resolve(result);
        } catch (error) { incoming.destroy(); reject(error); }
      });
      request.on('error', reject);
      if (init.body !== undefined && init.body !== null) request.write(init.body);
      request.end();
    });
    check();
    if (response.redirected || (response.url && response.url !== url.href) || response.status >= 300 && response.status < 400) { await response.body?.cancel(); throw mcpError('connection_redirect_denied'); }
    if ([401, 403].includes(response.status)) { await response.body?.cancel(); throw mcpError('connection_auth_required'); }
    if (Number(response.headers.get('content-length')) > maxBody) { await response.body?.cancel(); throw mcpError('connection_response_too_large'); }
    if (!response.body) return response;
    let received = 0;
    const body = response.body.pipeThrough(new TransformStream({ transform(chunk, controller) {
      check(); received += chunk.byteLength;
      if (received > maxBody) throw mcpError('connection_response_too_large');
      controller.enqueue(chunk);
    } }));
    const bounded = new Response(body, { status: response.status, headers: response.headers });
    Object.defineProperty(bounded, 'url', { value: url.href });
    return bounded;
  }
  return { parse, fetch: fetchSafe, timeout };
}
