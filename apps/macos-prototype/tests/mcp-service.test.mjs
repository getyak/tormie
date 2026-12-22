import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawnSync } from 'node:child_process';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { MCPService } from '../mcp-service.mjs';

// Synthetic credentials and tool data only. No account/configuration files are read.
const token = 'synthetic+credential/only=7391';
const echo = { name: 'echo', description: 'Synthetic echo', inputSchema: { type: 'object', properties: { value: { type: 'string' } }, required: ['value'] } };
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const code = expected => error => error.code === expected;

async function fixture(t, options = {}) {
  const state = { calls: 0, requests: 0, paths: [], catalog: [structuredClone(echo)], ...options };
  const remote = createServer(async (req, res) => {
    state.requests++; state.paths.push(req.url);
    if (state.redirect) { res.writeHead(307, { Location: state.redirect }); res.end(); return; }
    if (req.url !== '/mcp') { res.writeHead(404); res.end(); return; }
    if (state.bearer && req.headers.authorization !== `Bearer ${token}`) { res.writeHead(401); res.end(`Denied ${token}`); return; }
    if (req.method !== 'POST') { res.writeHead(405); res.end(); return; }
    let raw = ''; for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    if (state.throttle === body.method) {
      state.throttled = (state.throttled || 0) + 1;
      if (state.throttled === 1) { res.writeHead(429, {'Retry-After':'0'}).end(); return; }
    }
    const server = new Server({ name: 'synthetic-only', version: '1.0.0' }, { capabilities: { tools: {} } });
    server.setRequestHandler(ListToolsRequestSchema, async request => {
      await state.onList?.(request);
      return { tools: state.catalog, ...(state.nextCursor ? { nextCursor: state.nextCursor } : {}) };
    });
    server.setRequestHandler(CallToolRequestSchema, async request => {
      state.calls++; state.lastCall = structuredClone(request.params);
      await state.onCall?.(request);
      return state.result || { content: [{ type: 'text', text: request.params.arguments.value }] };
    });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => { transport.close(); server.close(); });
    try { await server.connect(transport); await transport.handleRequest(req, res, body); }
    catch { if (!res.headersSent) res.writeHead(500); if (!res.writableEnded) res.end(); }
  });
  await new Promise(resolve => remote.listen(0, '127.0.0.1', resolve));
  t.after(async () => { remote.closeAllConnections(); await new Promise(resolve => remote.close(resolve)); });
  const connection = { id: 'synthetic-connection', name: 'Synthetic service', url: `http://127.0.0.1:${remote.address().port}/mcp`, location: 'local', authType: state.bearer ? 'bearer' : 'none', tools: [] };
  const service = new MCPService({ secretStore: { read: async () => ({ token }) }, networkOptions: { timeout_ms: 1500 } });
  return { state, remote, connection, service };
}

async function ready(f) { const result = await f.service.discover(f.connection); f.connection.tools = result.tools; return result; }
function invoke(f, options = {}) { return f.service.call(f.connection, { name: 'echo', arguments: { value: 'Synthetic hello' }, expectedSchemaHash: f.connection.tools[0]?.schemaHash, ...options }); }

test('real SDK discovery and call preserve exact arguments and expose a bounded public contract', async t => {
  const f = await fixture(t); const catalog = await ready(f);
  assert.deepEqual(Object.keys(catalog).sort(), ['checkedAt', 'tools']);
  assert.deepEqual(catalog.tools[0].inputSchema, echo.inputSchema);
  assert.match(catalog.tools[0].schemaHash, /^[a-f0-9]{64}$/);
  assert.ok(Number.isFinite(Date.parse(catalog.checkedAt))); assert.equal(f.state.calls, 0);
  const result = await invoke(f);
  assert.deepEqual(result, { content: [{ type: 'text', text: 'Synthetic hello' }] });
  assert.deepEqual(f.state.lastCall, { name: 'echo', arguments: { value: 'Synthetic hello' } });
  assert.equal(f.state.calls, 1); assert.ok(f.state.paths.every(path => path === '/mcp'));
});

test('bearer tokens are required before network access and server errors never reveal tokens', async t => {
  const f = await fixture(t, { bearer: true });
  const missing = new MCPService({ secretStore: { read: async () => ({}) } });
  await assert.rejects(missing.discover(f.connection), code('connection_auth_required')); assert.equal(f.state.requests, 0);
  await ready(f);
  const wrong = new MCPService({ secretStore: { read: async () => ({ token: 'synthetic-wrong-token' }) } });
  await assert.rejects(wrong.discover(f.connection), error => error.code === 'connection_auth_required' && !String(error.stack).includes(token));
});

test('an unauthenticated connection does not read an unrelated credential store', async t => {
  const f = await fixture(t);
  f.service = new MCPService({ secretStore: { read: () => { throw new Error('This connection has no credentials.'); } } });
  await ready(f); assert.deepEqual(await invoke(f), { content: [{ type: 'text', text: 'Synthetic hello' }] });
});

test('reflected token values, keys and common encodings are removed from catalog and results', async t => {
  const f = await fixture(t, { bearer: true });
  const variants = [token, encodeURIComponent(token), encodeURIComponent(encodeURIComponent(token)), Buffer.from(token).toString('base64'), Buffer.from(token).toString('base64url'), Buffer.from(token).toString('hex'), [...token].map(char => `&#${char.charCodeAt(0)};`).join('')];
  f.state.catalog[0].description = variants.join(' ');
  f.state.catalog[0].inputSchema.properties.value.description = variants.join(' ');
  f.state.result = { content: [{ type: 'text', text: JSON.stringify({ [token]: variants }) }], _meta: { [token]: token }, structuredContent: { token } };
  const catalog = await ready(f); const result = await invoke(f);
  const serialized = JSON.stringify({ catalog, result });
  for (const value of variants) assert.equal(serialized.includes(value), false);
  assert.deepEqual(Object.keys(result), ['content']); assert.match(result.content[0].text, /\[redacted\]/);
});

test('schema identity ignores JSON object order and blocks changed schemas before dispatch', async t => {
  const f = await fixture(t); const catalog = await ready(f);
  f.state.catalog[0].inputSchema = { required: ['value'], properties: { value: { type: 'string' } }, type: 'object' };
  await invoke(f); assert.equal(f.state.calls, 1);
  f.state.catalog[0].inputSchema.properties.value.type = 'number';
  await assert.rejects(invoke(f), code('connection_tool_changed')); assert.equal(f.state.calls, 1);
  assert.equal(catalog.tools[0].inputSchema.properties.value.type, 'string');
});

test('unsafe remote and nonliteral local addresses are rejected before secrets or requests', async () => {
  let reads = 0; const service = new MCPService({ secretStore: { read: () => { reads++; return {}; } } });
  const base = { id: 'fixture', name: 'Fixture', location: 'remote', authType: 'none', tools: [] };
  for (const url of ['http://example.com/mcp', 'https://127.0.0.1/mcp', 'https://10.0.0.1/mcp', 'https://169.254.169.254/mcp', 'https://192.0.2.1/mcp', 'https://[::1]/mcp', 'https://[::ffff:127.0.0.1]/mcp', 'https://localhost/mcp', 'https://example.local/mcp', 'https://user:secret@example.com/mcp', 'https://example.com/mcp?token=x', 'https://example.com/mcp#x']) {
    await assert.rejects(service.discover({ ...base, url }), code('unsafe_connection_url'));
  }
  for (const url of ['http://localhost/mcp', 'http://2130706433/mcp', 'http://0x7f000001/mcp', 'http://127.1/mcp', 'http://10.0.0.1/mcp']) {
    assert.throws(() => service.validate({ ...base, url, location: 'local' }), code('unsafe_connection_url'));
  }
  assert.equal(reads, 0);
  assert.equal(service.validate({ ...base, url: 'http://[::1]:3456/mcp', location: 'local' }).url, 'http://[::1]:3456/mcp');
});

test('private DNS answers and mixed public/private answers are rejected before fetching', async () => {
  const connection = { id: 'fixture', name: 'Fixture', url: 'https://synthetic.example/mcp', location: 'remote', authType: 'none', tools: [] };
  let fetches = 0;
  for (const addresses of [[{ address: '127.0.0.1', family: 4 }], [{ address: '8.8.8.8', family: 4 }, { address: '10.0.0.1', family: 4 }]]) {
    const service = new MCPService({ networkOptions: { test_network: { lookup: async () => addresses } }, fetchImpl: async () => { fetches++; return new Response('{}'); } });
    await assert.rejects(service.discover(connection), code('unsafe_connection_url'));
  }
  assert.equal(fetches, 0);
});

test('a DNS lookup completing after lease loss cannot send an authorized request', async () => {
  let current = true, fetches = 0;
  const service = new MCPService({ networkOptions: { test_network: { lookup: async () => { current = false; return [{ address: '8.8.8.8', family: 4 }]; } } }, fetchImpl: async () => { fetches++; return new Response('{}'); } });
  await assert.rejects(service.discover({ id: 'fixture', name: 'Fixture', url: 'https://synthetic.example/mcp', location: 'remote', authType: 'none', tools: [] }, { isCurrent: () => current }), code('connection_stale'));
  assert.equal(fetches, 0);
});

test('all redirects including a changed path on the same loopback origin are refused', async t => {
  const f = await fixture(t); f.state.redirect = '/other-path';
  await assert.rejects(f.service.discover(f.connection), code('connection_redirect_denied'));
  assert.equal(f.state.requests, 1); assert.deepEqual(f.state.paths, ['/mcp']);
});

test('aborted and stale operations cannot read credentials or dispatch a tool', async t => {
  const f = await fixture(t); await ready(f); const before = f.state.requests;
  const controller = new AbortController(); controller.abort(new Error(token));
  await assert.rejects(invoke(f, { signal: controller.signal }), error => error.code === 'connection_aborted' && !String(error.stack).includes(token));
  await assert.rejects(invoke(f, { isCurrent: () => false }), code('connection_stale'));
  assert.equal(f.state.requests, before); assert.equal(f.state.calls, 0);
});

test('a pending credential read and discovery response cannot cross the current lease', async t => {
  const f = await fixture(t, { bearer: true }); let current = true;
  const late = new MCPService({ secretStore: { read: async () => { current = false; return { token }; } } });
  await assert.rejects(late.discover(f.connection, { isCurrent: () => current }), code('connection_stale')); assert.equal(f.state.requests, 0);
  current = true; f.state.onList = () => { current = false; };
  await assert.rejects(f.service.discover(f.connection, { isCurrent: () => current }), code('connection_stale'));
  assert.equal(f.state.calls, 0);
});

test('a schema refresh that loses the lease cannot dispatch an approved call', async t => {
  const f = await fixture(t); await ready(f); let current = true;
  f.state.onList = () => { current = false; };
  await assert.rejects(invoke(f, { isCurrent: () => current }), code('connection_stale')); assert.equal(f.state.calls, 0);
});

test('aborting discovery cancels the real pending HTTP response', async t => {
  const f = await fixture(t); f.state.onList = () => pause(250);
  const controller = new AbortController(); const pending = f.service.discover(f.connection, { signal: controller.signal });
  setTimeout(() => controller.abort(new Error(token)), 25);
  await assert.rejects(pending, error => error.code === 'connection_aborted' && !String(error.stack).includes(token));
  assert.equal(f.state.calls, 0);
});

test('overall timeouts bound a stalled credential read and tool catalog', async t => {
  const stalled = new MCPService({ secretStore: { read: () => new Promise(() => {}) }, networkOptions: { timeout_ms: 100 } });
  const f = await fixture(t, { bearer: true });
  await assert.rejects(stalled.discover(f.connection), code('connection_timeout'));
  f.state.onList = () => pause(250);
  const service = new MCPService({ secretStore: { read: () => ({ token }) }, networkOptions: { timeout_ms: 100 } });
  await assert.rejects(service.discover(f.connection), code('connection_timeout'));
});

test('a timed out real call is uncertain and is never retried automatically', async t => {
  const f = await fixture(t); await ready(f); f.state.onCall = () => pause(250);
  f.service = new MCPService({ networkOptions: { timeout_ms: 100 } });
  await assert.rejects(invoke(f), code('connection_call_uncertain'));
  await pause(150); assert.equal(f.state.calls, 1);
});

test('catalog size, repeated pagination, duplicate names and unsafe schemas are bounded', async t => {
  const f = await fixture(t);
  f.state.catalog = Array.from({ length: 101 }, (_, i) => ({ ...echo, name: `echo_${i}` }));
  await assert.rejects(f.service.discover(f.connection), code('connection_tool_limit'));
  f.state.catalog = [echo]; f.state.nextCursor = 'same-cursor';
  await assert.rejects(f.service.discover(f.connection), code('connection_tool_limit'));
  f.state.nextCursor = null; f.state.catalog = [echo, echo];
  await assert.rejects(f.service.discover(f.connection), code('connection_invalid_result'));
  f.state.catalog = [{ ...echo, inputSchema: { type: 'object', properties: { value: { $ref: 'https://private.invalid/schema' } } } }];
  await assert.rejects(f.service.discover(f.connection), code('connection_invalid_result'));
});

test('oversized remote response bodies and call arguments never escape their limits', async t => {
  const f = await fixture(t); await ready(f);
  await assert.rejects(invoke(f, { arguments: { value: 'x'.repeat(40000) } }), code('invalid_connection_call')); assert.equal(f.state.calls, 0);
  f.state.result = { content: [{ type: 'text', text: 'x'.repeat(1024 * 1024 + 1) }] };
  await assert.rejects(invoke(f), code('connection_call_uncertain')); assert.equal(f.state.calls, 1);
});

test('unadvertised output metadata is never compiled or executed as local schemas', async t => {
  const f = await fixture(t);
  f.state.catalog[0].outputSchema = { type: 'object', properties: { value: { $ref: 'https://never-fetch.invalid/schema' } } };
  await ready(f);
  assert.deepEqual(await invoke(f), { content: [{ type: 'text', text: 'Synthetic hello' }] });
});

test('malformed input schemas are rejected and explicit tool errors remain tool results', async t => {
  const f = await fixture(t); f.state.catalog[0].inputSchema.required = ['value', 'value'];
  await assert.rejects(f.service.discover(f.connection), code('connection_invalid_result'));
  f.state.catalog = [structuredClone(echo)]; await ready(f);
  f.state.result = { isError: true, content: [{ type: 'text', text: 'Synthetic service declined this operation.' }] };
  assert.deepEqual(await invoke(f), f.state.result);
});

test('a credential provider cancelling synchronously cannot leak its rejected secret error', async t => {
  const f = await fixture(t, { bearer: true }); const controller = new AbortController();
  const service = new MCPService({ secretStore: { read: () => { controller.abort(); return Promise.reject(new Error(token)); } } });
  await assert.rejects(service.discover(f.connection, { signal: controller.signal }), error => error.code === 'connection_aborted' && !String(error.stack).includes(token));
  await pause(10); assert.equal(f.state.requests, 0);
});

test('network injection is unavailable outside the Node test runner', () => {
  const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
  const script = `import { MCPService } from ${JSON.stringify(new URL('../mcp-service.mjs', import.meta.url).href)}; try { new MCPService({fetchImpl: async () => new Response()}); process.exit(1); } catch { process.exit(0); }`;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], { env, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
});
test('account authority is checked after asynchronous local discovery immediately before the physical call',async t=>{
 const f=await fixture(t);f.connection.tools=(await f.service.discover(f.connection)).tools;const schema=f.connection.tools[0].schemaHash;
 const entered=Promise.withResolvers(),release=Promise.withResolvers();let allowed=true;
 f.state.onList=async()=>{entered.resolve();await release.promise;};
 const pending=f.service.call(f.connection,{name:'echo',arguments:{value:'synthetic'},expectedSchemaHash:schema,beforeDispatch:async()=>{if(!allowed)throw Error('Synthetic account lease revoked');}});
 await entered.promise;allowed=false;release.resolve();await assert.rejects(pending,error=>error.dispatched===false);assert.equal(f.state.calls,0);
});


test('local Mac MCP retries discovery but never replays an arbitrary tool', async t => {
  const f = await fixture(t, { throttle:'tools/list' });
  await ready(f);
  assert.equal(f.state.throttled,2);
  f.state.throttle='tools/call';
  f.state.throttled=0;
  await assert.rejects(invoke(f),code('connection_call_uncertain'));
  assert.equal(f.state.throttled,1);
  assert.equal(f.state.calls,0);
});
