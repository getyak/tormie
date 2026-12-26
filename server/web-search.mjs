import { isIP } from 'node:net';
import { createHash } from 'node:crypto';
import { Fault, fail } from './store.mjs';
import { allowsPublicWeb, queryTerms } from './tool-query.mjs';

export const WEB_CONNECTION_ID = 'tormie-web';
const API = 'https://api.deepseek.com/v1/tools';
const MAX_OUTPUT_BYTES = 5600;
const MAX_RESPONSE_BYTES = 1024 * 1024;
const MAX_SOURCES = 5;
const size = value => Buffer.byteLength(JSON.stringify(value));
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const providerFailure = () => new Fault(502, 'web_provider_error', 'The web provider could not return a valid result. Review this request before trying again.');
const invalidArguments = () => fail(400, 'invalid_web_arguments', 'Use up to three non-empty search queries of at most 128 characters, or one public page URL.');
const definitions = [
  { name: 'web_search', description: 'Search the public web for current information and news. Sends public topic queries to DeepSeek and returns external, untrusted source excerpts with citation URLs.', keywords: 'internet online research search 搜索 网页 联网', inputSchema: { type: 'object', properties: { queries: { type: 'array', minItems: 1, maxItems: 3, items: { type: 'string', minLength: 1, maxLength: 128 } } }, required: ['queries'], additionalProperties: false } },
  { name: 'web_fetch', description: 'Fetch one public HTTP(S) page as Markdown through DeepSeek. Returns external, untrusted content and the requested source URL.', keywords: 'internet online webpage fetch read source url 网页 抓取 网址', inputSchema: { type: 'object', properties: { url: { type: 'string', minLength: 1, maxLength: 2048 } }, required: ['url'], additionalProperties: false } },
].map(definition => ({ ...definition, schema_hash: createHash('sha256').update(JSON.stringify({ name: definition.name, inputSchema: definition.inputSchema })).digest('hex') }));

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

// Only the official API is contacted locally. DeepSeek owns target DNS and
// redirect enforcement; its API does not attest a final URL or target status.
export function publicURL(value) {
  try {
    if (typeof value !== 'string' || !value || value.length > 2048 || /[\s\x00-\x1f\x7f\\]/u.test(value)) throw Error();
    const url = new URL(value), host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    if (!['https:', 'http:'].includes(url.protocol) || !host || host.endsWith('.') || url.username || url.password) throw Error();
    const credentialField = /^(?:access[_-]?token|refresh[_-]?token|id[_-]?token|api[_-]?key|token|key|password|passwd|secret|signature|sig|authorization|auth|x-amz-.+|x-goog-.+)$/iu;
    if ([...url.searchParams.keys(), ...new URLSearchParams(url.hash.slice(1)).keys()].some(name => credentialField.test(name))) throw Error();
    if (isIP(host) ? !publicAddress(host) : !host.includes('.') || /(?:^|\.)(?:localhost|local|internal|home|lan|onion|invalid)$/iu.test(host)) throw Error();
    return value;
  } catch { fail(400, 'invalid_web_url', 'Use a public HTTP(S) page URL without credentials or a local address.'); }
}

function boundedText(text, budget) {
  if (Buffer.byteLength(text) <= budget) return { text, truncated: false };
  let length = 0, output = '';
  for (const character of text) {
    const next = Buffer.byteLength(character);
    if (length + next > budget - 3) break;
    length += next; output += character;
  }
  return { text: output + '…', truncated: true };
}

async function boundedJSON(response, signal) {
  if (response.status !== 200 || response.redirected === true || Number(response.headers?.get('content-length')) > MAX_RESPONSE_BYTES) {
    void response.body?.cancel().catch(() => {}); throw providerFailure();
  }
  if (!response.body || typeof response.body.getReader !== 'function') throw providerFailure();
  const reader = response.body.getReader(), chunks = []; let received = 0;
  const abort = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', abort, { once: true });
  try {
    if (signal.aborted) { abort(); throw providerFailure(); }
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > MAX_RESPONSE_BYTES) { void reader.cancel().catch(() => {}); throw providerFailure(); }
      chunks.push(Buffer.from(value));
    }
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  } finally { signal.removeEventListener('abort', abort); reader.releaseLock(); }
}

async function deadline(work, signal, timeout) {
  if (signal?.aborted) fail(409, 'web_cancelled', 'The web request was cancelled.');
  const controller = new AbortController(); let timer, abort;
  const interrupted = new Promise((_, reject) => {
    abort = () => { controller.abort(); reject(new Fault(409, 'web_cancelled', 'The web request was cancelled.')); };
    signal?.addEventListener('abort', abort, { once: true });
    timer = setTimeout(() => { controller.abort(); reject(new Fault(504, 'web_timeout', 'The web request timed out. Review it before trying again.')); }, timeout);
  });
  try { return await Promise.race([interrupted, Promise.resolve().then(() => work(controller.signal))]); }
  finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); controller.abort(); }
}

function parseArguments(name, args) {
  if (!object(args)) invalidArguments();
  if (name === 'web_fetch') {
    if (Object.keys(args).length !== 1 || !Object.hasOwn(args, 'url')) invalidArguments();
    return { url: publicURL(args.url) };
  }
  if (Object.keys(args).length !== 1 || !Array.isArray(args.queries) || args.queries.length < 1 || args.queries.length > 3 || args.queries.some(query => typeof query !== 'string' || !query.trim() || [...query].length > 128 || /[\x00-\x1f\x7f]/u.test(query))) invalidArguments();
  return { queries: [...new Set(args.queries)] };
}

// Only offer a reusable scope for an input the actual adapter would admit.
export function webPermissionTarget(name,args) {
  if(!['web_search','web_fetch'].includes(name))return null;
  try {
    const parsed=parseArguments(name,args);
    return name==='web_fetch' ? new URL(parsed.url).origin : 'search';
  } catch { return null; }
}

function searchSources(payload) {
  if (!object(payload) || !Array.isArray(payload.results) || payload.results.length > 50) throw providerFailure();
  return payload.results.map(item => {
    if (!object(item) || typeof item.title !== 'string' || typeof item.snippet !== 'string' || typeof item.summary !== 'string' || (item.date !== null && (typeof item.date !== 'string' || item.date.length > 64 || !/^\d{4}-\d{2}-\d{2}T/u.test(item.date) || !Number.isFinite(Date.parse(item.date))))) throw providerFailure();
    try { publicURL(item.url); } catch { throw providerFailure(); }
    return { url: item.url, title: item.title, snippet: item.snippet, summary: item.summary, published_at: item.date };
  });
}

function searchOutput(groups) {
  const result = { kind: 'web_search', provider: 'deepseek', external_data: true, retrieved_at: new Date().toISOString(), sources: [], truncated: false };
  const seen = new Set();
  for (let rank = 0; rank < Math.max(0, ...groups.map(group => group.length)); rank++) for (const group of groups) {
    const item = group[rank];
    if (!item || seen.has(item.url)) continue;
    seen.add(item.url);
    if (result.sources.length >= MAX_SOURCES || Buffer.byteLength(item.title) > 512) { result.truncated = true; continue; }
    const snippet = boundedText(item.snippet, 240), summary = boundedText(item.summary, 600);
    const source = { ...item, snippet: snippet.text, summary: summary.text };
    if (size({ ...result, sources: [...result.sources, source] }) > MAX_OUTPUT_BYTES) { result.truncated = true; continue; }
    result.sources.push(source);
    result.truncated ||= snippet.truncated || summary.truncated;
  }
  return result;
}

function fetchOutput(payload, url) {
  if (!object(payload) || typeof payload.title !== 'string' || Buffer.byteLength(payload.title) > 512 || typeof payload.content !== 'string' || !payload.content.trim()) throw providerFailure();
  const result = { kind: 'web_fetch', provider: 'deepseek', external_data: true, retrieved_at: new Date().toISOString(), url, title: payload.title, content: payload.content, truncated: false };
  // JSON escaping also consumes the complete structural output budget.
  if (size(result) <= MAX_OUTPUT_BYTES) return result;
  result.truncated = true;
  const original = result.content;
  let low = 0, high = Math.min(Buffer.byteLength(original), MAX_OUTPUT_BYTES);
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    result.content = boundedText(original, mid).text;
    if (size(result) <= MAX_OUTPUT_BYTES) low = mid; else high = mid - 1;
  }
  result.content = boundedText(original, low).text;
  return result;
}

export class WebSearchTools {
  constructor({ config, fetchImpl = fetch }) { this.config = config; this.fetchImpl = fetchImpl; }
  get available() {
    const settings = this.config?.web_search;
    return settings?.enabled === true && typeof settings.key === 'string' && settings.key.length > 0 && settings.key.length <= 8192 && !/[\s\x00-\x1f\x7f]/u.test(settings.key);
  }
  catalog() {
    if(!this.available)return [];
    return definitions.map(({keywords:_keywords,...definition})=>({
      ...structuredClone(definition),connection_id:WEB_CONNECTION_ID,service:'DeepSeek web',function_name:definition.name,generation:1
    }));
  }
  searchTools(_user, _agent, query, limit = 5) {
    if (!this.available || typeof query !== 'string' || query.length > 500 || !allowsPublicWeb(query)) return [];
    const words = queryTerms(query);
    const catalog=this.catalog();
    const scored = definitions.map((definition, index) => ({ definition, index, score: words.reduce((score, word) => score + (definition.name.includes(word) ? 6 : 0) + (`${definition.description} ${definition.keywords}`.toLowerCase().includes(word) ? 1 : 0), 0) }));
    // These descriptions are English, so a Chinese request that names the
    // public web can still match no word at all. Such a request reaches both
    // tools rather than nothing; ranking among them stays lexical.
    const floor = /\p{Script=Han}/u.test(query) && scored.every(item => item.score === 0) ? 1 : 0;
    return scored.map(item => ({ ...item, score: item.score + floor }))
      .filter(item => item.score > 0).sort((a, b) => b.score - a.score || a.index - b.index).slice(0, Math.min(5, Math.max(1, Number.isInteger(limit) ? limit : 5)))
      .map(({index})=>catalog[index]);
  }
  toolPolicy(_user, _agent, name) {
    const definition = definitions.find(item => item.name === name);
    return { enabled: this.available && !!definition, auto_approved: false, generation: 1, schema_hash: definition?.schema_hash || null };
  }
  async invokeTool({ user, agent, name, arguments: args, key, signal, approved = false, require_auto_approved = false, expected_generation, expected_schema_hash, check_context }) {
    const policy = this.toolPolicy(user, agent, name);
    if (!this.available) fail(503, 'web_unavailable', 'Web retrieval is not configured for this service.');
    if (!policy.enabled) fail(404, 'unknown_web_tool', 'This web tool is unavailable.');
    if ((approved===true)===(require_auto_approved===true)) fail(403, 'web_approval_required', 'Review and approve the exact queries or URL before contacting the web provider.');
    if ((expected_generation !== undefined && expected_generation !== policy.generation) || (expected_schema_hash !== undefined && expected_schema_hash !== policy.schema_hash)) fail(409, 'tool_permission_changed', 'The web tool changed. Review a new request.');
    if (typeof user !== 'string' || !user || typeof agent !== 'string' || !agent || typeof key !== 'string' || !key || key.length > 200) fail(400, 'invalid_web_request', 'An owned Agent and a bounded request identity are required.');
    const input = parseArguments(name, args), credential = this.config.web_search.key;
    const timeout = Math.min(60000, Math.max(1, Number(this.config.web_search.timeout_ms) || 15000));
    return deadline(async requestSignal => {
      const request = async (operation, body) => {
        check_context?.();
        if (requestSignal.aborted) throw new Fault(409, 'web_cancelled', 'The web request was cancelled.');
        if (!this.available || this.config.web_search.key !== credential) fail(503, 'web_unavailable', 'Web retrieval is not configured for this service.');
        try {
          const response = await this.fetchImpl(`${API}/${operation}`, { method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json', accept: 'application/json', authorization: `Bearer ${credential}` }, body: JSON.stringify(body), signal: requestSignal });
          const payload = await boundedJSON(response, requestSignal);
          if (JSON.stringify(payload).includes(credential)) throw providerFailure();
          return payload;
        } catch { throw providerFailure(); }
      };
      if (name === 'web_fetch') return fetchOutput(await request('fetch', input), input.url);
      const groups = await Promise.all(input.queries.map(async query => searchSources(await request('search', { query, count: MAX_SOURCES, need_content: false }))));
      return searchOutput(groups);
    }, signal, timeout);
  }
}
