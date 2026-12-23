import { createHash, randomUUID } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import WebSocket, { WebSocketServer } from 'ws';

// Official bilingual streaming protocol; no locale override or history:
// https://www.volcengine.com/docs/6561/1354869
const endpoint = 'wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_async';
const resources = new Set(['volc.seedasr.sauc.duration', 'volc.seedasr.sauc.concurrent']);
// Full replies include word timings for the whole recording. Keep that
// provider envelope separate from the much smaller text-only client frame.
const maximumProviderResponse = 4 * 1024 * 1024;
const maximumResponse = 64 * 1024;
// The client may hold this many 200 ms PCM frames while a slow or proxied
// connection starts. Advertised through the workspace configuration so a
// client talking to an older service keeps its smaller startup queue.
export const LIVE_LEAD_FRAMES = 45;
const fault = () => new Error('Live captions could not be verified.');
const credential = value => typeof value === 'string' && value.length > 0 && value.length <= 4096 && !/[\r\n\0]/.test(value);

export function liveConfigured(voice = {}) {
  return voice.provider === 'doubao' && credential(voice.doubao?.app_id) && credential(voice.doubao?.access_token) && resources.has(voice.doubao?.streaming_resource_id);
}
function packet(type, flags, serialization, bytes) {
  const size = Buffer.alloc(4); size.writeUInt32BE(bytes.length);
  return Buffer.concat([Buffer.from([0x11, (type << 4) | flags, serialization << 4, 0]), size, bytes]);
}
export function liveRequest(user) {
  return packet(1, 0, 1, Buffer.from(JSON.stringify({
    user: { uid: 'tormie-' + createHash('sha256').update(user).digest('hex').slice(0, 32) },
    audio: { format: 'pcm', codec: 'raw', rate: 16000, bits: 16, channel: 1 },
    request: { model_name: 'bigmodel', enable_lid: true, enable_itn: true, enable_punc: true, enable_ddc: true, enable_nonstream: true, show_utterances: true, result_type: 'full' },
  })));
}
export function audioPacket(bytes, final = false) { return packet(2, final ? 2 : 0, 0, bytes); }
export function readLiveResult(input) {
  const bytes = Buffer.from(input);
  if (bytes.length < 8 || bytes.length > maximumProviderResponse || bytes[0] !== 0x11) throw fault();
  const type = bytes[1] >> 4, flags = bytes[1] & 15, compression = bytes[2] & 15;
  if (type !== 9 || (bytes[2] >> 4) !== 1 || ![0, 1].includes(compression) || flags > 3) throw fault();
  const offset = 4 + ((flags & 1) ? 4 : 0);
  if (bytes.length < offset + 4 || bytes.readUInt32BE(offset) !== bytes.length - offset - 4) throw fault();
  try {
    const raw = bytes.subarray(offset + 4);
    const value = JSON.parse((compression ? gunzipSync(raw, { maxOutputLength: maximumProviderResponse }) : raw).toString('utf8'));
    const result = Array.isArray(value.result) ? value.result[0] : value.result;
    const text = result?.text ?? '';
    if (typeof text !== 'string' || Buffer.byteLength(text) > 48 * 1024) throw fault();
    return { text, final: (flags & 2) !== 0 };
  } catch { throw fault(); }
}

// The service owns credentials and the provider socket. The client streams only
// this recording's transient PCM; it cannot select an endpoint or add context.
export function createVoiceBridge({ voice, authenticate, acquire, Provider = WebSocket }) {
  const server = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: 12800 });
  const sessions = new Set();
  const sessionOwners = new Map();
  const replacements = new Map();
  const attempts = new Map();
  let closed = false;
  function reject(socket, status) {
    socket.end(`HTTP/1.1 ${status} Rejected\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  }
  function upgrade(request, socket, head) {
    try {
      const target=new URL(request.url,'http://caption.local');
      if (closed || target.pathname !== '/api/v1/voice/live') { reject(socket, 404); return; }
      const allowed=new Set(['owner','client','attempt']),seen=new Set();
      for(const [name] of target.searchParams){if(!allowed.has(name)||seen.has(name)){reject(socket,400);return;}seen.add(name);}
      const user = authenticate(request);
      if (!liveConfigured(voice)) { reject(socket, 503); return; }
      const clientID = request.headers['x-tormie-caption-client'] ?? target.searchParams.get('client');
      const key = typeof clientID === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(clientID) ? user + '|' + clientID.toLowerCase() : null;
      const sequence = Number(request.headers['x-tormie-caption-attempt'] ?? target.searchParams.get('attempt'));
      if (key && (!Number.isSafeInteger(sequence) || sequence < 1)) { reject(socket, 400); return; }
      const now = performance.now();
      for (const [id, value] of attempts) if (value.until < now && !replacements.has(id)) attempts.delete(id);
      if (key && sequence <= (attempts.get(key)?.sequence ?? 0)) { reject(socket, 409); return; }
      if (key && !attempts.has(key) && attempts.size >= 128) { reject(socket, 429); return; }
      if (sessions.size && !(key && replacements.has(key))) { reject(socket, 429); return; }
      server.handleUpgrade(request, socket, head, client => {
        if (key && sequence <= (attempts.get(key)?.sequence ?? 0)) { client.terminate(); return; }
        // Only the same authenticated owner AND capture-controller instance
        // may hand over. Another device/account cannot evict an active stream.
        if (key) replacements.get(key)?.();
        const release = acquire(user);
        if (!release) { client.terminate(); return; }
        if (key) attempts.set(key, { sequence, until: performance.now() + 60000 });
        connect(client, user, release, () => authenticate(request) === user, key);
      });
    } catch (error) { reject(socket, Number.isInteger(error.status) ? error.status : 401); }
  }
  function connect(client, user, release, valid, key) {
    let upstream, stopped = false, released = false, closeTimer, ready = false, finished = false, total = 0;
    const started = performance.now();
    let activity = started;
    const send = value => {
      if (client.readyState !== WebSocket.OPEN) return;
      if (client.bufferedAmount > maximumResponse) { end(); return; }
      client.send(JSON.stringify(value));
    };
    const cleanup = () => {
      if (released) return;
      released = true; clearTimeout(closeTimer); sessions.delete(end);sessionOwners.delete(end); release();
      if (key && replacements.get(key) === force) replacements.delete(key);
    };
    const end = (message = null, immediate = false) => {
      if (!stopped) {
        stopped = true; clearTimeout(timeout); clearInterval(watchdog);
        if (message) send({ type: 'error', message });
        upstream?.terminate();
      }
      if (immediate || client.readyState === WebSocket.CLOSED) { client.terminate(); cleanup(); return; }
      if (!closeTimer) {
        client.close();
        closeTimer = setTimeout(() => { client.terminate(); cleanup(); }, 500); closeTimer.unref();
      }
    };
    const force = () => end(null, true);
    const timeout = setTimeout(() => end('Live captions could not connect. Your recording is safe.'), 5000);
    const watchdog = setInterval(() => {
      const now = performance.now();
      try {
        if (!valid() || now - activity > 8000 || now - started > 600000) end('Live captions paused. Your recording is safe.');
      } catch { end(); }
    }, 2000);
    timeout.unref(); watchdog.unref(); sessions.add(end);sessionOwners.set(end,user);
    if (key) replacements.set(key, force);
    client.on('error', () => force()); client.on('close', () => force());
    client.on('message', (bytes, binary) => {
      try {
        if (!ready || finished) throw fault();
        if (!binary) {
          if (bytes.length > 128 || JSON.parse(bytes.toString()).type !== 'finish') throw fault();
          finished = true; upstream.send(audioPacket(Buffer.alloc(0), true)); return;
        }
        if (bytes.length < 2 || bytes.length > 12800 || bytes.length % 2) throw fault();
        activity = performance.now(); total += bytes.length;
        // A client may keep up to 9 s of opening speech while a slow or
        // proxied connection starts. Credit that bounded lead-in plus jitter,
        // never an unbounded upload of historical audio.
        if (total > 32000 * ((activity - started) / 1000 + 15) || total > 32000 * 600 || upstream.bufferedAmount > 512000) throw fault();
        upstream.send(audioPacket(bytes));
      } catch { end('Live captions paused. Your recording is safe.'); }
    });
    try {
      // Recheck the exact ID sent on the wire, including injected configurations.
      const resource = voice.doubao.streaming_resource_id;
      if (!resources.has(resource)) throw fault();
      upstream = new Provider(endpoint, { headers: {
        'X-Api-App-Key': voice.doubao.app_id, 'X-Api-Access-Key': voice.doubao.access_token,
        'X-Api-Resource-Id': resource, 'X-Api-Connect-Id': randomUUID(),
      }, perMessageDeflate: false, maxPayload: maximumProviderResponse, handshakeTimeout: 4000, followRedirects: false });
      upstream.on('open', () => {
        if (stopped) { upstream.terminate(); return; }
        upstream.send(liveRequest(user)); ready = true; clearTimeout(timeout);
        send({ type: 'ready', provider: 'doubao' });
      });
      upstream.on('message', bytes => {
        try {
          const result = readLiveResult(bytes);
          if (result.text) send({ type: 'caption', ...result, provider: 'doubao' });
          if (result.final) end();
        } catch { end('Live captions paused. Your recording is safe.'); }
      });
      upstream.on('unexpected-response', (_, response) => { response.resume(); end('Live captions are unavailable. Your recording is safe.'); });
      upstream.on('error', () => end('Live captions are unavailable. Your recording is safe.'));
      upstream.on('close', () => end());
    } catch { end('Live captions are unavailable. Your recording is safe.'); }
  }
  return { upgrade, stopUser(user){for(const [end,owner] of sessionOwners)if(owner===user)end(null,true);}, enabled: liveConfigured(voice), close() { closed = true; for (const end of [...sessions]) end(null, true); for (const client of server.clients) client.terminate(); server.close(); } };
}
