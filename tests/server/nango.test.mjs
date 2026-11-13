import test from 'node:test';
import assert from 'node:assert/strict';
import { createNangoBroker, nangoConfiguration } from '../../server/nango.mjs';

const config = { base_url: 'https://nango.example.test', connect_origin: 'https://connect.nango.example.test', key: 'synthetic-service-secret', provider: 'tormie-mcp-generic', namespace: 'tormie', environment: 'dev' };
const authority = { broker_base_url: 'https://nango.example.test', environment: 'dev' };
const frozen = { user: 'synthetic-user', connection_id: 'synthetic-local', generation: 2, request_id: 'synthetic-request', provider: config.provider, url: 'https://mcp.example.test/v1/mcp', ...authority };
const tags = { product: 'tormie', user_id: 'synthetic-user', connection_id: 'synthetic-local', generation: '2', connect_request_id: 'synthetic-request', provider: config.provider, mcp_server_url: frozen.url };
const row = (patch = {}) => ({ id: 1, connection_id: 'synthetic-remote', provider_config_key: config.provider, provider: 'mcp-generic', tags, errors: [], created: '2026-11-14T00:00:00.000Z', metadata: null, ...patch });
const session = (patch = {}) => ({ data: { token: 'synthetic-connect-token', connect_link: config.connect_origin + '/?session_token=synthetic-connect-token', expires_at: new Date(Date.now() + 30 * 60_000).toISOString(), ...patch } });
const broker = (fetchImpl, extra = {}) => createNangoBroker({ config: { ...config, ...extra }, fetchImpl });
const rejects = (work, code) => assert.rejects(work, error => error.code === code && !JSON.stringify(error).includes('DO_NOT_LEAK') && !error.message.includes('DO_NOT_LEAK'));

test('Connect retains its exact broker origin and environment for subsequent operations', async () => {
  const result = await broker(async () => Response.json(session(), { status: 201 })).createSession(frozen);
  assert.equal(result.broker_base_url, 'https://nango.example.test');
  assert.equal(result.environment, 'dev');
});

test('Changed broker authority refuses stored authorization, credentials and cleanup before any request', async () => {
  const authority = { broker_base_url: 'https://nango.example.test', environment: 'dev' };
  const binding = { ...frozen, ...authority, token: 'synthetic-connect-token', remote: { connection_id: 'synthetic-remote', provider: config.provider, ...authority } };
  for (const changed of [{ base_url: 'https://other-nango.example.test' }, { environment: 'prod' }]) {
    let requests = 0, effects = 0;
    const b = broker(async value => {
      requests++;
      if (new URL(value).pathname === '/connect/session') return new Response(null, { status: 204 });
      if (new URL(value).pathname === '/connections') return Response.json({ connections: [row()] });
      return Response.json(credentialRow());
    }, changed);
    await rejects(() => b.findConnection(binding), 'nango_invalid_binding');
    await rejects(() => b.findConnections(binding), 'nango_invalid_binding');
    await rejects(() => b.authorizedFetch(binding, frozen.url, { method: 'POST' }, async () => { effects++; return Response.json({}); }), 'nango_invalid_binding');
    await rejects(() => b.proxyFetch({ ...binding.remote, url: frozen.url }, frozen.url, { method: 'POST' }), 'nango_invalid_binding');
    await rejects(() => b.deleteConnection(binding.remote), 'nango_invalid_binding');
    await rejects(() => b.cancelSession(binding), 'nango_invalid_binding');
    assert.equal(requests, 0);
    assert.equal(effects, 0);
  }
});

test('Public connection deletion does not send dashboard-only environment query parameters', async () => {
  const b = broker(async value => {
    const url = new URL(value);
    if ([...url.searchParams.keys()].some(key => key !== 'provider_config_key')) return Response.json({ error: { code: 'invalid_query_params' } }, { status: 400 });
    return Response.json({ success: true });
  });
  assert.deepEqual(await b.deleteConnection({ connection_id: 'synthetic-remote', provider: config.provider, broker_base_url: config.base_url, environment: config.environment }), { outcome: 'confirmed' });
});

test('Legacy references without frozen broker authority cannot inspect or delete credentials', async () => {
  let requests = 0;
  const b = broker(async () => { requests++; return Response.json({ connections: [] }); });
  const { broker_base_url: _base, environment: _environment, ...legacy } = frozen;
  await rejects(() => b.findConnection(legacy), 'nango_invalid_binding');
  await rejects(() => b.findConnections(legacy), 'nango_invalid_binding');
  await rejects(() => b.deleteConnection({ connection_id: 'synthetic-remote', provider: config.provider }), 'nango_invalid_binding');
  await rejects(() => b.cancelSession('synthetic-connect-token'), 'nango_invalid_binding');
  assert.equal(requests, 0);
});

test('cleanup accepts exact-bound auth-error rows without authorizing or inspecting their credentials',async()=>{
 let requests=0,effects=0;
 const b=broker(async value=>{requests++;assert.equal(new URL(value).pathname,'/connections');return Response.json({connections:[row({errors:[{type:'auth',log_id:'synthetic-error'}]})]});});
 assert.deepEqual(await b.findConnectionsForCleanup(frozen),[{connection_id:'synthetic-remote',provider:config.provider,...authority}]);
 await rejects(()=>b.findConnection(frozen),'nango_invalid_response');
 await rejects(()=>b.authorizedFetch({...frozen,remote:{connection_id:'synthetic-remote',provider:config.provider,...authority}},frozen.url,{method:'POST'},async()=>{effects++;return Response.json({});}),'nango_invalid_response');
 assert.equal(requests,3);assert.equal(effects,0);
 const foreign=broker(async()=>Response.json({connections:[row({tags:{...tags,user_id:'another-user'},errors:[{type:'auth'}]})]}));
 await rejects(()=>foreign.findConnectionsForCleanup(frozen),'nango_invalid_response');
 const changed=broker(async()=>assert.fail('changed authority reached broker'),{environment:'prod'});
 await rejects(()=>changed.findConnectionsForCleanup(frozen),'nango_invalid_binding');
});

test('Nango remains unavailable without its server key and validates explicit trusted origins', () => {
  assert.equal(nangoConfiguration({}), null);
  assert.equal(createNangoBroker({ config: null }), null);
  assert.deepEqual(nangoConfiguration({ TORMIE_NANGO_API_KEY: ' synthetic ', TORMIE_NANGO_BASE_URL: config.base_url + '/', TORMIE_NANGO_CONNECT_ORIGIN: config.connect_origin }), { ...config, key: 'synthetic' });
  for (const value of ['http://remote.example', 'https://user:secret@nango.example', 'https://nango.example/api', 'https://nango.example?key=x', 'https://nango.example/#x', 'http://127.0.0.2:4303', 'http://localhost.example:4303']) {
    assert.throws(() => nangoConfiguration({ TORMIE_NANGO_API_KEY: 'synthetic', TORMIE_NANGO_BASE_URL: value }), { code: 'nango_configuration' });
    assert.throws(() => nangoConfiguration({ TORMIE_NANGO_API_KEY: 'synthetic', TORMIE_NANGO_CONNECT_ORIGIN: value }), { code: 'nango_configuration' });
  }
  for (const value of ['http://127.0.0.1:4303', 'http://localhost:4303', 'http://[::1]:4303']) assert.equal(nangoConfiguration({ TORMIE_NANGO_API_KEY: 'synthetic', TORMIE_NANGO_BASE_URL: value }).base_url, value);
});

test('Connection deletion uses only an explicitly validated Nango environment', async () => {
  assert.equal(nangoConfiguration({ TORMIE_NANGO_API_KEY: 'synthetic', TORMIE_NANGO_ENVIRONMENT: 'production' }).environment, 'production');
  for (const environment of ['bad&env=other', '../other', 'bad\nother']) assert.throws(() => nangoConfiguration({ TORMIE_NANGO_API_KEY: 'synthetic', TORMIE_NANGO_ENVIRONMENT: environment }), { code: 'nango_configuration' });
  const b = broker(async value => { assert.equal(new URL(value).searchParams.has('env'), false); return Response.json({ success: true }); }, { environment: 'production' });
  assert.deepEqual(await b.deleteConnection({ ...proxyBinding, environment: 'production' }), { outcome: 'confirmed' });
});

test('Connect freezes one integration, endpoint, account, generation and request in server-owned tags', async () => {
  const b = broker(async (url, init) => {
    assert.equal(String(url), config.base_url + '/connect/sessions');
    assert.equal(init.method, 'POST'); assert.equal(init.redirect, 'manual');
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer synthetic-service-secret');
    assert.deepEqual(JSON.parse(init.body), { allowed_integrations: ['tormie-mcp-generic'], integrations_config_defaults: { 'tormie-mcp-generic': { connection_config: { mcp_server_url: 'https://mcp.example.test/v1/mcp' } } }, tags });
    return Response.json(session(), { status: 201 });
  });
  const result = await b.createSession({ ...frozen, user: { id: frozen.user } });
  assert.deepEqual(result, { ...frozen, token: 'synthetic-connect-token', link: config.connect_origin + '/?session_token=synthetic-connect-token', expires_at: result.expires_at });
  assert.equal(JSON.stringify(result).includes(config.key), false);
});

test('Connect refuses invalid bindings before contacting Nango', async () => {
  const b = broker(async () => assert.fail('invalid binding reached Nango'));
  for (const patch of [{ user: '' }, { connection_id: '../other' }, { request_id: 'bad\nrequest' }, { generation: -1 }, { generation: 1.5 }, { provider: 'other' }, { url: 'https://mcp.example.test/mcp?secret=DO_NOT_LEAK' }, { url: 'http://127.0.0.1/mcp' }, { url: 'https://mcp.example.test/https://other.example/mcp' }]) await rejects(() => b.createSession({ ...frozen, ...patch }), 'nango_invalid_binding');
});

test('Connect preserves the initial zero generation without widening its frozen tags', async () => {
  const b = broker(async (_url, init) => { assert.equal(JSON.parse(init.body).tags.generation, '0'); return Response.json(session(), { status: 201 }); });
  assert.equal((await b.createSession({ ...frozen, generation: 0 })).generation, 0);
});

test('Connect never trusts off-origin, credentialed or expired provider links', async () => {
  for (const patch of [{ connect_link: 'https://evil.example/?session_token=DO_NOT_LEAK' }, { connect_link: 'https://user:DO_NOT_LEAK@connect.nango.example.test/' }, { connect_link: 'http://connect.nango.example.test/' }, { connect_link: config.connect_origin + '/#DO_NOT_LEAK' }, { expires_at: 'yesterday' }, { expires_at: new Date(Date.now() - 1).toISOString() }, { expires_at: new Date(Date.now() + 24 * 60 * 60_000).toISOString() }, { token: '' }]) await rejects(() => broker(async () => Response.json(session(patch), { status: 201 })).createSession(frozen), 'nango_invalid_response');
});

test('Connect errors exclude upstream bodies and thrown credential strings', async () => {
  await rejects(() => broker(async () => Response.json({ error: 'DO_NOT_LEAK' }, { status: 403 })).createSession(frozen), 'nango_unavailable');
  await rejects(() => broker(async () => { throw Error('DO_NOT_LEAK'); }).createSession(frozen), 'nango_unavailable');
});

test('Connection lookup uses exact tag filters and returns only verified credential-free identity', async () => {
  const b = broker(async (value, init) => {
    const url = new URL(value);
    assert.equal(url.origin + url.pathname, config.base_url + '/connections');
    assert.equal(url.searchParams.get('integrationId'), config.provider); assert.equal(url.searchParams.get('limit'), '2');
    for (const [key, value] of Object.entries(tags)) assert.equal(url.searchParams.get(`tags[${key}]`), value);
    assert.equal(init.method, 'GET'); assert.equal(init.redirect, 'manual');
    return Response.json({ connections: [row({ credentials: { access_token: 'DO_NOT_LEAK' }, metadata: { secret: 'DO_NOT_LEAK' } })] });
  });
  assert.deepEqual(await b.findConnection(frozen), { connection_id: 'synthetic-remote', provider: 'tormie-mcp-generic', ...authority });
  assert.equal(await broker(async () => Response.json({ connections: [] })).findConnection(frozen), null);
});

test('Connection lookup rejects every changed tenant, request, generation, product, provider or endpoint', async () => {
  for (const name of Object.keys(tags)) await rejects(() => broker(async () => Response.json({ connections: [row({ tags: { ...tags, [name]: 'other' } })] })).findConnection(frozen), 'nango_invalid_response');
  for (const patch of [{ provider_config_key: 'other' }, { connection_id: '../other' }, { tags: [] }, { errors: [{ type: 'auth', log_id: 'DO_NOT_LEAK' }] }, { connection_config: { mcp_server_url: 'https://other.example/mcp' } }]) await rejects(() => broker(async () => Response.json({ connections: [row(patch)] })).findConnection(frozen), 'nango_invalid_response');
});

test('Connection lookup cannot mistake malformed, mixed-tenant or paginated results for absence', async () => {
  for (const payload of [{ data: [] }, { connections: null }, { connections: [null] }, { connections: [row(), row({ tags: { ...tags, user_id: 'other' } })] }, { connections: [row(), row()] }, { connections: [], next_cursor: 'more' }, { connections: [], nextCursor: 'more' }, { connections: [], pagination: { cursor: 'more' } }]) await rejects(() => broker(async () => Response.json(payload)).findConnection(frozen), 'nango_invalid_response');
  await rejects(() => broker(async () => Response.json({ connections: [] }, { status: 401 })).findConnection(frozen), 'nango_unavailable');
});

test('Cleanup enumerates all exact late grants while authorization still refuses multiple matches', async () => {
  const payload = { connections: [row(), row({ connection_id: 'synthetic-late' })] };
  const b = broker(async value => { assert.equal(new URL(value).searchParams.get('limit'), '101'); return Response.json(payload); });
  assert.deepEqual(await b.findConnections(frozen), [{ connection_id: 'synthetic-remote', provider: config.provider, ...authority }, { connection_id: 'synthetic-late', provider: config.provider, ...authority }]);
  await rejects(() => broker(async () => Response.json(payload)).findConnection(frozen), 'nango_invalid_response');
  for (const connections of [[row(), row()], [row(), row({ tags: { ...tags, user_id: 'other' } })], Array.from({ length: 101 }, (_, i) => row({ connection_id: `synthetic-${i}` }))]) await rejects(() => broker(async () => Response.json({ connections })).findConnections(frozen), 'nango_invalid_response');
});

test('Cancellation before scheduled dispatch cannot send a late proxy request', async () => {
  const controller = new AbortController(); let calls = 0;
  const pending = broker(async () => { calls++; return Response.json({}); }).proxyFetch(proxyBinding, frozen.url, { method: 'POST', signal: controller.signal });
  controller.abort(); await rejects(() => pending, 'nango_cancelled'); assert.equal(calls, 0);
});

test('Session cleanup uses its own token and distinguishes verified missing sessions from ambiguous failures', async () => {
  const b = broker(async (url, init) => {
    assert.equal(String(url), config.base_url + '/connect/session'); assert.equal(init.method, 'DELETE');
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer synthetic-connect-token');
    assert.equal(init.body, undefined); return new Response(null, { status: 204 });
  });
  const binding = { ...authority, token: 'synthetic-connect-token' };
  assert.deepEqual(await b.cancelSession(binding), { outcome: 'confirmed' });
  assert.deepEqual(await broker(async () => Response.json({ error: { code: 'unknown_connect_session_token' } }, { status: 401 })).cancelSession(binding), { outcome: 'already_missing' });
  for (const status of [200, 202, 400, 403, 404, 500]) assert.deepEqual(await broker(async () => Response.json({ error: 'DO_NOT_LEAK' }, { status })).cancelSession(binding), { outcome: 'pending' });
});

test('Connection cleanup freezes provider, id and environment and requires a confirmed deletion receipt', async () => {
  const b = broker(async (value, init) => {
    assert.equal(String(value), config.base_url + '/connections/synthetic-remote?provider_config_key=tormie-mcp-generic');
    assert.equal(init.method, 'DELETE'); return Response.json({ success: true });
  });
  const identity = { connection_id: 'synthetic-remote', provider: config.provider, ...authority };
  assert.deepEqual(await b.deleteConnection(identity), { outcome: 'confirmed' });
  assert.deepEqual(await broker(async () => Response.json({ error: { code: 'unknown_connection' } }, { status: 400 })).deleteConnection(identity), { outcome: 'already_missing' });
  for (const [status, payload] of [[202, { success: true }], [200, { success: false }], [400, { error: 'DO_NOT_LEAK' }], [404, { code: 'unrelated' }], [403, {}]]) assert.deepEqual(await broker(async () => Response.json(payload, { status })).deleteConnection(identity), { outcome: 'pending' });
  await rejects(() => broker(async () => assert.fail('foreign provider deleted')).deleteConnection({ ...identity, provider: 'other' }), 'nango_invalid_binding');
});

const proxyBinding = { connection_id: 'synthetic-remote', provider: config.provider, url: frozen.url, ...authority };
test('Proxy sends one exact MCP request through Nango with no retry and only protocol headers', async () => {
  const b = broker(async (value, init) => {
    assert.equal(String(value), config.base_url + '/proxy/v1/mcp'); assert.equal(init.redirect, 'manual'); assert.equal(init.method, 'POST');
    const headers = new Headers(init.headers);
    assert.deepEqual(Object.fromEntries(headers), { authorization: 'Bearer synthetic-service-secret', 'base-url-override': 'https://mcp.example.test', 'connection-id': 'synthetic-remote', 'forward-headers-on-redirect': 'false', 'nango-proxy-accept': 'application/json, text/event-stream', 'nango-proxy-content-type': 'application/json', 'nango-proxy-mcp-protocol-version': '2025-11-25', 'nango-proxy-mcp-session-id': 'synthetic-session', 'provider-config-key': 'tormie-mcp-generic', retries: '0' });
    assert.equal(init.body, '{"jsonrpc":"2.0","id":1,"method":"tools/list"}');
    return Response.json({ jsonrpc: '2.0', id: 1, result: { tools: [] } }, { headers: { 'mcp-session-id': 'synthetic-session', 'set-cookie': 'DO_NOT_LEAK', authorization: 'DO_NOT_LEAK' } });
  });
  const response = await b.proxyFetch(proxyBinding, frozen.url, { method: 'POST', headers: { accept: 'application/json, text/event-stream', 'content-type': 'application/json', 'mcp-session-id': 'synthetic-session', 'mcp-protocol-version': '2025-11-25', cookie: 'DO_NOT_LEAK', authorization: 'DO_NOT_LEAK', 'nango-proxy-authorization': 'DO_NOT_LEAK', retries: '99', host: 'other' }, body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' });
  assert.deepEqual(await response.json(), { jsonrpc: '2.0', id: 1, result: { tools: [] } });
  assert.equal(response.headers.get('mcp-session-id'), 'synthetic-session'); assert.equal(response.headers.has('set-cookie'), false); assert.equal(response.headers.has('authorization'), false);
});

test('Proxy rejects target changes, unsafe paths, unexpected methods and foreign providers before dispatch', async () => {
  const b = broker(async () => assert.fail('unsafe proxy request dispatched'));
  for (const target of ['https://other.example/mcp', frozen.url + '/other', frozen.url + '?token=DO_NOT_LEAK', 'https://mcp.example.test:444/v1/mcp', 'https://mcp.example.test//evil.example/mcp']) await rejects(() => b.proxyFetch(proxyBinding, target, { method: 'POST' }), 'nango_invalid_binding');
  for (const patch of [{ provider: 'other' }, { connection_id: '../other' }, { url: 'https://mcp.example.test/https://evil.example/mcp' }, { url: 'http://127.0.0.1/mcp' }]) await rejects(() => b.proxyFetch({ ...proxyBinding, ...patch }, frozen.url), 'nango_invalid_binding');
  for (const method of ['PUT', 'PATCH', 'CONNECT', 'HEAD']) await rejects(() => b.proxyFetch(proxyBinding, frozen.url, { method }), 'nango_invalid_binding');
});

test('Malformed caller transport headers cannot escape as credential-bearing exception messages', async () => {
  await rejects(() => broker(async () => assert.fail('invalid headers dispatched')).proxyFetch(proxyBinding, frozen.url, { headers: { cookie: 'DO_NOT_LEAK\nsecret' } }), 'nango_invalid_binding');
  await rejects(() => broker(async () => assert.fail('invalid method dispatched')).proxyFetch(proxyBinding, frozen.url, { method: {} }), 'nango_invalid_binding');
});

test('Proxy supports SDK GET/DELETE without inventing a body and preserves bodyless responses', async () => {
  for (const method of ['GET', 'DELETE']) {
    const b = broker(async (_url, init) => { assert.equal(init.method, method); assert.equal(init.body, undefined); return new Response(null, { status: 204 }); });
    const result = await b.proxyFetch(proxyBinding, new URL(frozen.url), { method }); assert.equal(result.status, 204); assert.equal(await result.text(), '');
  }
});

test('Proxy rejects observed redirects and strips error response bodies without retrying a dispatched action', async () => {
  let calls = 0;
  const b = broker(async () => { calls++; return new Response('DO_NOT_LEAK', { status: 307, headers: { location: 'https://other.example' } }); });
  await rejects(() => b.proxyFetch(proxyBinding, frozen.url, { method: 'POST' }), 'nango_redirect_denied'); assert.equal(calls, 1);
  const error = await broker(async () => Response.json({ secret: 'DO_NOT_LEAK' }, { status: 401 })).proxyFetch(proxyBinding, frozen.url, { method: 'POST' });
  assert.equal(error.status, 401); assert.equal(await error.text(), '');
  await rejects(() => broker(async () => { throw Error('DO_NOT_LEAK'); }).proxyFetch(proxyBinding, frozen.url, { method: 'POST' }), 'nango_unavailable');
});

test('Proxy bounds raw response bytes during streaming and cancels excess input', async () => {
  let cancelled = false;
  const b = broker(async () => new Response(new ReadableStream({ start(controller) { controller.enqueue(Buffer.alloc(40, 97)); }, cancel() { cancelled = true; } })), { max_response_bytes: 32 });
  const result = await b.proxyFetch(proxyBinding, frozen.url, { method: 'POST' });
  await rejects(() => result.text(), 'nango_response_too_large'); assert.equal(cancelled, true);
});

test('Nango deadlines cover an uncooperative fetch and stalled body reads', async () => {
  await rejects(() => broker(() => new Promise(() => {}), { timeout_ms: 20 }).createSession(frozen), 'nango_timeout');
  let cancelled = false;
  await rejects(() => broker(async () => new Response(new ReadableStream({ cancel() { cancelled = true; } }), { status: 201 }), { timeout_ms: 20 }).createSession(frozen), 'nango_timeout');
  assert.equal(cancelled, true);
  const result = await broker(async () => new Response(new ReadableStream({})), { timeout_ms: 20 }).proxyFetch(proxyBinding, frozen.url, { method: 'GET' });
  await rejects(() => result.text(), 'nango_timeout');
});

test('Caller cancellation prevents dispatch and tears down active proxy streams', async () => {
  const before = new AbortController(); before.abort();
  await rejects(() => broker(async () => assert.fail('cancelled request dispatched')).proxyFetch(proxyBinding, frozen.url, { signal: before.signal }), 'nango_cancelled');
  let cancelled = false; const active = new AbortController();
  const result = await broker(async () => new Response(new ReadableStream({ cancel() { cancelled = true; } }))).proxyFetch(proxyBinding, frozen.url, { signal: active.signal });
  active.abort(); await rejects(() => result.text(), 'nango_cancelled'); assert.equal(cancelled, true);
});

const authorizedBinding = { ...frozen, remote: { connection_id: 'synthetic-remote', provider: config.provider, ...authority } };
const credentialRow = (patch = {}) => row({ connection_config: { mcp_server_url: frozen.url }, credentials: { type: 'MCP_OAUTH2_GENERIC', access_token: 'synthetic-access-secret', expires_at: new Date(Date.now() + 60_000).toISOString() }, ...patch });
test('Authorized transport verifies metadata first and uses refreshed credentials only for the frozen guarded target', async () => {
  let step = 0, inspected = null;
  const b = broker(async (value, init) => {
    const url = new URL(value); step++;
    if (step === 1) { assert.equal(url.pathname, '/connections'); assert.equal(url.searchParams.get('connectionId'), 'synthetic-remote'); return Response.json({ connections: [row()] }); }
    assert.equal(step, 2); assert.equal(String(value), config.base_url + '/connections/synthetic-remote?provider_config_key=tormie-mcp-generic&refresh_token=false&force_refresh=false');
    assert.equal(init.signal.aborted, false); return Response.json(credentialRow());
  });
  const response = await b.authorizedFetch(authorizedBinding, frozen.url, { method: 'POST', headers: { authorization: 'DO_NOT_LEAK', cookie: 'DO_NOT_LEAK', 'content-type': 'application/json', 'mcp-session-id': 'session' }, body: '{}' }, async (url, init) => {
    assert.equal(step, 2); assert.equal(String(url), frozen.url); assert.equal(inspected, 'synthetic-access-secret');
    assert.deepEqual(Object.fromEntries(new Headers(init.headers)), { authorization: 'Bearer synthetic-access-secret', 'content-type': 'application/json', 'mcp-session-id': 'session' });
    assert.equal(init.redirect, 'manual'); return Response.json({ result: 'synthetic result' });
  }, { check() { assert.equal(step, 2); }, onCredential(value) { inspected = value; } });
  assert.deepEqual(await response.json(), { result: 'synthetic result' });
});

test('Authorized transport rejects credential identity changes before exposing tokens or sending a target request', async () => {
  for (const patch of [{ connection_id: 'other' }, { provider_config_key: 'other' }, { tags: { ...tags, user_id: 'other' } }, { connection_config: { mcp_server_url: 'https://other.example/mcp' } }, { credentials: { access_token: 'bad\r\nDO_NOT_LEAK' } }, { credentials: { access_token: 'DO_NOT_LEAK', expires_at: '2020-01-01T00:00:00Z' } }]) {
    let step = 0;
    const b = broker(async () => ++step === 1 ? Response.json({ connections: [row()] }) : Response.json(credentialRow(patch)));
    await rejects(() => b.authorizedFetch(authorizedBinding, frozen.url, { method: 'POST' }, async () => assert.fail('mismatched credential reached target'), { onCredential() { assert.fail('unverified credential exposed'); } }), 'nango_invalid_response');
  }
});

test('Authorized transport refuses wrong metadata before credential read and stops on refresh failure', async () => {
  let requests = 0;
  const wrong = broker(async () => { requests++; return Response.json({ connections: [row({ tags: { ...tags, product: 'talent-signal' } })] }); });
  await rejects(() => wrong.authorizedFetch(authorizedBinding, frozen.url, { method: 'POST' }, async () => assert.fail('wrong metadata reached target')), 'nango_invalid_response');
  assert.equal(requests, 1);
  requests = 0;
  const refresh = broker(async () => ++requests === 1 ? Response.json({ connections: [row()] }) : Response.json({ error: { code: 'refresh_failed', message: 'DO_NOT_LEAK' } }, { status: 424 }));
  await rejects(() => refresh.authorizedFetch(authorizedBinding, frozen.url, { method: 'POST' }, async () => assert.fail('failed refresh reached target')), 'nango_unavailable');
  assert.equal(requests, 2);
});

test('Authorized transport checks revocation after credential read and does not retry a target 401', async () => {
  let requests = 0;
  const b = broker(async () => ++requests % 2 === 1 ? Response.json({ connections: [row()] }) : Response.json(credentialRow()));
  await assert.rejects(() => b.authorizedFetch(authorizedBinding, frozen.url, { method: 'POST' }, async () => assert.fail('revoked request reached target'), { check() { throw Object.assign(Error('Revoked'), { code: 'connection_revoked' }); } }), { code: 'connection_revoked' });
  let effects = 0;
  const response = await b.authorizedFetch(authorizedBinding, frozen.url, { method: 'POST' }, async () => { effects++; return new Response('DO_NOT_LEAK', { status: 401 }); });
  assert.equal(response.status, 401); assert.equal(effects, 1); assert.equal(requests, 4);
});

test('Authorized transport shares cancellation across broker legs and prevents a post-read late dispatch', async () => {
  const controller = new AbortController(); let calls = 0, firstSignal;
  const b = broker(async (_url, init) => {
    calls++;
    if (calls === 1) { firstSignal = init.signal; return Response.json({ connections: [row()] }); }
    assert.equal(init.signal, firstSignal); return Response.json(credentialRow());
  });
  await rejects(() => b.authorizedFetch(authorizedBinding, frozen.url, { method: 'POST', signal: controller.signal }, async () => assert.fail('cancelled operation dispatched'), { check() { controller.abort(); } }), 'nango_cancelled');
  assert.equal(calls, 2);
});
