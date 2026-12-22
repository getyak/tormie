import test from 'node:test';
import assert from 'node:assert/strict';
import { configuration } from '../../server/config.mjs';
import { WebSearchTools, WEB_CONNECTION_ID } from '../../server/web-search.mjs';

const secret = 'sk-synthetic-private-provider-key';
const config = () => ({ web_search: { enabled: true, key: secret, timeout_ms: 1000 } });
const source = (id, extra = {}) => ({ rerank_score: 2.4, title: `Synthetic source ${id}`, url: `https://example.com/${id}`, snippet: `Display excerpt ${id}`, summary: `Model excerpt ${id}`, content: '', site_name: 'Example', site_icon: null, date: '2026-11-10T00:00:00+00:00', authority: 3, ...extra });
const json = (body, options = {}) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' }, ...options });
let sequence = 0;
const invoke = (tools, overrides = {}) => tools.invokeTool({ user: 'synthetic-owner', agent: 'tormie', name: 'web_search', arguments: { queries: ['synthetic current information'] }, key: `synthetic-request-${++sequence}`, approved: true, ...overrides });

test('official web tools default to review, respect operator opt-out and never reuse a custom endpoint key', async () => {
  assert.deepEqual(configuration({}).web_search, { enabled: false, key: '', timeout_ms: 15000 });
  const config = configuration({ TORMIE_WEB_SEARCH_ENABLED: 'true', DEEPSEEK_API_KEY: 'synthetic-deepseek-key', TORMIE_AI_PROVIDER: 'none' });
  assert.equal(config.web_search.enabled, true);
  assert.equal(config.web_search.key, 'synthetic-deepseek-key');
  const module = await import('../../server/web-search.mjs').catch(() => ({}));
  assert.equal(typeof module.WebSearchTools, 'function');
  assert.equal(new module.WebSearchTools({ config }).available, true);
  const defaults=configuration({DEEPSEEK_API_KEY:secret});
  assert.equal(new module.WebSearchTools({config:defaults}).available,true);
  assert.equal(defaults.web_search.review_by_default,true);
  for(const override of [{TORMIE_WEB_SEARCH_ENABLED:'0'},{TORMIE_WEB_SEARCH_ENABLED:'false'},{DEEPSEEK_BASE_URL:'https://custom.invalid'}])
    assert.equal(new module.WebSearchTools({config:configuration({DEEPSEEK_API_KEY:secret,...override})}).available,false);
  assert.equal(new module.WebSearchTools({ config: configuration({ TORMIE_WEB_SEARCH_ENABLED: '1' }) }).available, false);
});

test('discovery exposes bounded immutable descriptors without contacting a provider or exposing a key', () => {
  const tools = new WebSearchTools({ config: config(), fetchImpl: () => { throw Error('Discovery must stay local'); } });
  assert.equal(WEB_CONNECTION_ID, 'tormie-web');
  const found = tools.searchTools('owner', 'tormie', 'web search fetch', 5);
  assert.deepEqual(found.map(tool => tool.name), ['web_search', 'web_fetch']);
  for (const tool of found) {
    assert.equal(tool.connection_id, 'tormie-web');
    assert.equal(tool.function_name, tool.name);
    assert.equal(tool.generation, 1);
    assert.match(tool.schema_hash, /^[0-9a-f]{64}$/);
    assert.deepEqual(tools.toolPolicy('owner', 'tormie', tool.name), { enabled: true, auto_approved: false, generation: 1, schema_hash: tool.schema_hash });
    assert.equal(tool.inputSchema.additionalProperties, false);
  }
  assert.equal(found[0].inputSchema.properties.queries.maxItems, 3);
  found[0].inputSchema.properties.queries.maxItems = 900;
  assert.equal(tools.searchTools('owner', 'tormie', 'web search', 1)[0].inputSchema.properties.queries.maxItems, 3);
  assert.equal(JSON.stringify(found).includes(secret), false);
  assert.equal(tools.searchTools('owner', 'tormie', 'web', 1).length, 1);
  assert.deepEqual(tools.searchTools('owner', 'tormie', 'unrelated counter'), []);
  assert.equal(tools.toolPolicy('owner', 'tormie', 'unknown').enabled, false);
});

test('search calls only the official raw endpoint and preserves inspectable sources without forwarding the human prompt', async () => {
  const calls = [];
  const tools = new WebSearchTools({ config: config(), fetchImpl: async (url, options) => { calls.push({ url, options }); return json({ results: [source(1)] }); } });
  const result = await invoke(tools, { arguments: { queries: ['synthetic current information', 'synthetic current information'] }, originalQuestion: 'Private original note must stay local' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.deepseek.com/v1/tools/search');
  assert.deepEqual(JSON.parse(calls[0].options.body), { query: 'synthetic current information', count: 5, need_content: false });
  assert.equal(new Headers(calls[0].options.headers).get('authorization'), `Bearer ${secret}`);
  assert.equal(new Headers(calls[0].options.headers).get('cookie'), null);
  assert.equal(calls[0].options.redirect, 'error');
  assert.deepEqual(result.sources, [{ url: 'https://example.com/1', title: 'Synthetic source 1', snippet: 'Display excerpt 1', summary: 'Model excerpt 1', published_at: '2026-11-10T00:00:00+00:00' }]);
  assert.equal(result.kind, 'web_search');
  assert.equal(result.provider, 'deepseek');
  assert.equal(result.external_data, true);
  assert.equal(result.truncated, false);
  assert.ok(Number.isFinite(Date.parse(result.retrieved_at)));
});

test('multi-query search merges in query order, removes repeated URLs and obeys source and serialized output budgets', async () => {
  const tools = new WebSearchTools({ config: config(), fetchImpl: async (_url, options) => {
    const query = JSON.parse(options.body).query;
    return json({ results: query === 'one' ? [source(1), source(3), source(5), source(7)] : [source(2), source(1), source(4), source(6)] });
  } });
  const result = await invoke(tools, { arguments: { queries: ['one', 'two'] } });
  assert.deepEqual(result.sources.map(item => item.url), [1, 2, 3, 5, 4].map(id => `https://example.com/${id}`));
  assert.equal(result.truncated, true);
  const large = new WebSearchTools({ config: config(), fetchImpl: async () => json({ results: Array.from({ length: 20 }, (_, i) => source(i, { summary: '猫'.repeat(1000), snippet: '界'.repeat(300), title: 'Synthetic title ' + i })) }) });
  const bounded = await invoke(large);
  assert.ok(Buffer.byteLength(JSON.stringify(bounded)) <= 5600);
  assert.equal(bounded.truncated, true);
  assert.ok(bounded.sources.length > 0);
  assert.ok(bounded.sources.every(item => !item.summary.includes('\ufffd')));
  const longTitle = new WebSearchTools({ config: config(), fetchImpl: async () => json({ results: [source(1, { title: '猫'.repeat(200) }), source(2)] }) });
  const exact = await invoke(longTitle);
  assert.deepEqual(exact.sources.map(item => item.title), ['Synthetic source 2']);
  assert.equal(exact.truncated, true);
  const empty = new WebSearchTools({ config: config(), fetchImpl: async () => json({ results: [] }) });
  assert.deepEqual((await invoke(empty)).sources, []);
});

test('fetch returns requested provenance and bounded Markdown without claiming an unsupported final redirect URL', async () => {
  let sent;
  const requested = 'https://example.com/article?edition=2#section';
  const tools = new WebSearchTools({ config: config(), fetchImpl: async (url, options) => { sent = { url, body: JSON.parse(options.body) }; return json({ title: 'Exact synthetic title 猫', content: '# Synthetic\n\n' + '猫'.repeat(5000), final_url: 'https://different.example/page', status_code: 200 }); } });
  const result = await invoke(tools, { name: 'web_fetch', arguments: { url: requested } });
  assert.deepEqual(sent, { url: 'https://api.deepseek.com/v1/tools/fetch', body: { url: requested } });
  assert.equal(result.kind, 'web_fetch');
  assert.equal(result.url, requested);
  assert.equal(result.title, 'Exact synthetic title 猫');
  assert.equal(result.truncated, true);
  assert.equal(Object.hasOwn(result, 'final_url'), false);
  assert.equal(Object.hasOwn(result, 'status_code'), false);
  assert.ok(Buffer.byteLength(JSON.stringify(result)) <= 5600);
  assert.ok(!result.content.includes('\ufffd'));
});

test('missing exact approval, stale schemas, unavailable configuration and invalid arguments cannot dispatch', async () => {
  let calls = 0;
  const settings = config();
  const tools = new WebSearchTools({ config: settings, fetchImpl: async () => { calls++; return json({ results: [] }); } });
  await assert.rejects(invoke(tools, { approved: false }), error => error.code === 'web_approval_required');
  await assert.rejects(invoke(tools, { require_auto_approved: true }), error => error.code === 'web_approval_required');
  for (const overrides of [{ expected_generation: 2 }, { expected_schema_hash: 'changed' }]) await assert.rejects(invoke(tools, overrides), error => error.code === 'tool_permission_changed');
  for (const args of [{ queries: [] }, { queries: [' '] }, { queries: ['x'.repeat(129)] }, { queries: ['one', 'two', 'three', 'four'] }, { queries: [7] }, { query: 'wrong field' }, { queries: ['one'], endpoint: 'https://attacker.invalid' }]) await assert.rejects(invoke(tools, { arguments: args }), error => error.code === 'invalid_web_arguments');
  for (const overrides of [{ name: 'unknown' }, { key: '' }]) await assert.rejects(invoke(tools, overrides));
  settings.web_search.enabled = false;
  assert.deepEqual(tools.searchTools('owner', 'tormie', 'web'), []);
  await assert.rejects(invoke(tools), error => error.code === 'web_unavailable');
  settings.web_search.enabled = true;
  settings.web_search.key = '';
  await assert.rejects(invoke(tools), error => error.code === 'web_unavailable');
  assert.equal(calls, 0);
});

test('public URL validation rejects credentials, local address formats and non-HTTP protocols before dispatch', async () => {
  let calls = 0;
  const tools = new WebSearchTools({ config: config(), fetchImpl: async () => { calls++; return json({ title: 'Synthetic', content: 'Page' }); } });
  for (const url of ['file:///etc/passwd', 'ftp://example.com/a', 'https://user:password@example.com', 'https://example.com/?access_token=private', 'https://example.com/?X-Amz-Signature=private', 'https://example.com/#token=private', 'http://localhost/a', 'https://machine.local/a', 'https://service.internal/a', 'http://127.0.0.1', 'http://0x7f000001', 'http://2130706433', 'http://10.0.0.1', 'http://169.254.169.254/latest', 'http://100.64.0.1', 'http://192.168.1.1', 'http://172.16.0.1', 'http://[::1]', 'http://[::ffff:127.0.0.1]', 'http://[fc00::1]', 'http://[fe80::1]', 'https://example.com./a', 'http://intranet/a', 'https://example.com/' + 'a'.repeat(2048)]) {
    await assert.rejects(invoke(tools, { name: 'web_fetch', arguments: { url } }), error => error.code === 'invalid_web_url');
  }
  assert.equal(calls, 0);
  await invoke(tools, { name: 'web_fetch', arguments: { url: 'http://example.com/public' } });
  assert.equal(calls, 1);
});

test('web configuration cannot retarget a credential to an arbitrary API origin', async () => {
  const settings = config(); settings.web_search.base_url = 'https://attacker.invalid'; settings.ai = { base_url: 'https://another.invalid' };
  let endpoint;
  const tools = new WebSearchTools({ config: settings, fetchImpl: async url => { endpoint = url; return json({ results: [] }); } });
  await invoke(tools);
  assert.equal(endpoint, 'https://api.deepseek.com/v1/tools/search');
});

test('a failed search cancels sibling requests and does not retry or return partial sources', async () => {
  let aborted = false, calls = 0;
  const tools = new WebSearchTools({ config: config(), fetchImpl: async (_url, options) => {
    calls++;
    if (JSON.parse(options.body).query === 'fail') return json({ error: { message: secret } }, { status: 429 });
    return new Promise((_, reject) => options.signal.addEventListener('abort', () => { aborted = true; reject(Error('Synthetic abort')); }, { once: true }));
  } });
  await assert.rejects(invoke(tools, { arguments: { queries: ['fail', 'waiting'] } }), error => error.code === 'web_provider_error');
  assert.equal(calls, 2);
  assert.equal(aborted, true);
});

test('provider failures and malformed responses expose only static errors, never provider bodies or private input', async () => {
  const privateText = 'synthetic private search text';
  for (const response of [() => json({ error: { message: `${secret} ${privateText}` } }, { status: 401 }), () => json({ results: [source(1, { url: 'http://127.0.0.1/private' })] }), () => json({ results: [source(1, { title: 12 })] }), () => json({ results: [source(1, { date: 'not-a-date' })] }), () => json({ results: [source(1, { summary: secret })] }), () => json({ results: null }), () => new Response('secret broken JSON'), () => new Response('', { status: 302, headers: { location: 'https://attacker.invalid' } }), () => { throw Error(`${secret} ${privateText}`); }]) {
    const tools = new WebSearchTools({ config: config(), fetchImpl: async () => response() });
    await assert.rejects(invoke(tools, { arguments: { queries: [privateText] } }), error => {
      assert.equal(error.code, 'web_provider_error');
      assert.equal(JSON.stringify({ message: error.message, ...error }).includes(secret), false);
      assert.equal(error.message.includes(privateText), false);
      return true;
    });
  }
  for (const payload of [{ title: 12, content: 'Page' }, { title: 'Page', content: '' }, { title: 'Page', content: 12 }]) {
    const tools = new WebSearchTools({ config: config(), fetchImpl: async () => json(payload) });
    await assert.rejects(invoke(tools, { name: 'web_fetch', arguments: { url: 'https://example.com' } }), error => error.code === 'web_provider_error');
  }
});

test('bounded response reading rejects declared or streamed oversized provider bodies', async () => {
  for (const response of [() => new Response('short', { headers: { 'content-length': '2000000' } }), () => new Response(new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(1024 * 1024 + 1)); controller.close(); } }))]) {
    const tools = new WebSearchTools({ config: config(), fetchImpl: async () => response() });
    await assert.rejects(invoke(tools), error => error.code === 'web_provider_error');
  }
});

test('timeout and caller cancellation stop waiting even if a provider ignores its signal', async () => {
  const settings = config(); settings.web_search.timeout_ms = 15;
  const tools = new WebSearchTools({ config: settings, fetchImpl: () => new Promise(() => {}) });
  await assert.rejects(invoke(tools), error => error.code === 'web_timeout' && error.retryable === false);
  const controller = new AbortController();
  const pending = invoke(tools, { signal: controller.signal }); controller.abort();
  await assert.rejects(pending, error => error.code === 'web_cancelled');
  let calls = 0;
  const cancelled = new WebSearchTools({ config: config(), fetchImpl: async () => { calls++; return json({ results: [] }); } });
  await assert.rejects(invoke(cancelled, { signal: controller.signal }), error => error.code === 'web_cancelled');
  assert.equal(calls, 0);
});

test('timeout cancels an unfinished response stream rather than leaving its reader running', async () => {
  let cancelled = false;
  const settings = config(); settings.web_search.timeout_ms = 15;
  const tools = new WebSearchTools({ config: settings, fetchImpl: async () => new Response(new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode('{"results":[')); }, cancel() { cancelled = true; } })) });
  await assert.rejects(invoke(tools), error => error.code === 'web_timeout');
  assert.equal(cancelled, true);
});
