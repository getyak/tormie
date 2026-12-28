import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

const binary = resolve(process.argv[2]);
const exec = promisify(execFile);
const directory = await mkdtemp(join(tmpdir(), 'tormie-rust-knowledge-'));
const account = 'b0f3e835-2584-4215-852e-3470ab2436fc';
const record = '3386f95c-1935-44a8-9681-e4448c49622d';
const asset = '5366e2d0-99ab-4515-8210-86198b5d8ea2';
const token = 'tmk_' + 'a'.repeat(43);
const publicToken = 'tmk_' + 'b'.repeat(43);
const original = Buffer.from('Synthetic attachment 😀');
const sha = createHash('sha256').update(original).digest('hex');
const ref = { record_id: record, version: 1, source_hash: 'd'.repeat(64), coordinate: 'original_text' };
const memory = { id: 'synthetic', title: 'ＡＢＣ', text: '😀合成记忆', sources: [{ ...ref, quote: 'Synthetic' }], enabled: true, source_available: true };
const calls = [];
const problems = [];
let pageScopes = ['pages:read', 'pages:write'];
let memoryScopes = ['space:read'];
let hasStats = true;
let content = original;
const server = createServer(async (req, res) => {
  const reply = (body, status = 200) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
  try {
    const body = req.method === 'POST' ? JSON.parse(await Array.fromAsync(req).then(parts => Buffer.concat(parts).toString())) : null;
    calls.push({ path: req.url, method: req.method, body });
    assert.equal(req.headers['x-tormie-user-id'], account);
    assert.ok([token, publicToken].map(value => 'Bearer ' + value).includes(req.headers.authorization));
    const beta = req.headers.authorization === 'Bearer ' + publicToken;
    const path = req.url.replace(/^\/api\/v1/, '');
    if (path === '/auth/session') return reply({ user: { id: account, email: 'synthetic@example.invalid' }, token: { kind: 'api', scopes: beta ? ['knowledge:read'] : ['records:read', ...memoryScopes, 'library:read', ...pageScopes] } });
    if (path === '/config') return reply({ capabilities: { card_tools: true, cli_knowledge_read: true, agent_space: true, shared_library: true, library_pages: true } });
    if (path === '/card-tools/call' || path === '/agents/tormie/card-tools/call') {
      if (beta) assert.deepEqual(Object.keys(body).sort(), ['arguments', 'name']);
      if (body.name === 'tormie_notes_stats' && !hasStats) return reply({ error: { code: 'invalid_card_tool' } }, 400);
      const result = body.name === 'tormie_notes_search' ? { items: [{ ref }], effective_mode: 'literal', coverage: { candidates: 1 }, semantic_available: false, next_cursor: null }
        : body.name === 'tormie_context_build' ? { derived: true, evidence: [{ ref }] }
          : { arguments: body.arguments };
      return reply({ result });
    }
    if (path === '/records?limit=1') return reply({ records: [{ text: 'Synthetic text never emitted' }], total: 3, next_cursor: 'more', server_time: '2026-11-27T00:00:00Z' });
    if (path === `/records/${record}`) return reply({ record: { version: 2, assets: [] }, versions: [{ version: 1, assets: [asset] }] });
    if (path === `/assets/${asset}`) return res.writeHead(200, { ETag: `"${sha}"`, 'Content-Length': content.length, 'Content-Type': 'application/octet-stream', 'Content-Disposition': "attachment; filename*=UTF-8''%E5%90%88%E6%88%90.bin" }).end(req.method === 'HEAD' ? undefined : content);
    if (path === '/agents/tormie/space') return reply({ space: { version: 3, memory: [memory, { ...memory, id: 'other' }, { ...memory, enabled: false }] } });
    if (path.startsWith('/library/entities/')) return reply({ entity: { id: record }, entries: [], next_cursor: null });
    if (path.startsWith('/library/pages/')) {
      assert.equal(req.method, 'POST');
      return reply({ path, body, key: req.headers['idempotency-key'] });
    }
    if (path === '/library/recall') return reply({ evidence: [], coverage: {}, known_gaps: [] });
    throw new Error(`Unexpected synthetic route ${path}`);
  } catch (error) {
    problems.push(String(error));
    reply({ error: { code: 'fixture_failed' } }, 500);
  }
});
try {
  await new Promise((ready, reject) => server.once('error', reject).listen(0, '127.0.0.1', ready));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const run = async (args, credential = token, stdin = '') => {
    const child = exec(binary, args, {
      timeout: 6000, env: { PATH: '/usr/bin:/bin', TORMIE_API_URL: origin, TORMIE_TOKEN: credential, TORMIE_EXPECTED_USER_ID: account },
    });
    child.child.stdin.end(stdin);
    return JSON.parse((await child).stdout);
  };
  const rejects = (args, code, credential) => assert.rejects(run(args, credential), error => JSON.parse(error.stderr).error.code === code);
  assert.ok((await run(['schema', 'read'])).input_schema.properties.requests);
  const expectedSearch = { query: '合成', filters: { tags: ['Synthetic'], captured_at: { gte: '2026-11-27T00:00:00Z' } } };
  assert.deepEqual((await run(['search', '--query', '合成', '--tag', 'Synthetic', '--since', '2026-11-27T00:00:00Z'])).items[0].ref, ref);
  assert.deepEqual(calls.at(-1).body.arguments, expectedSearch);
  assert.deepEqual((await run(['read', '--input', JSON.stringify({ requests: [{ ...ref, length: 5, metadata_only: true }] })])).arguments.requests[0], { ...ref, length: 5, metadata_only: true });
  assert.deepEqual((await run(['read', '--input-stdin'], token, JSON.stringify(ref))).arguments, ref);
  assert.equal((await run(['search', '--limit', '1'], publicToken)).items.length, 1);
  assert.deepEqual((await run(['read', '--input-stdin'], publicToken, JSON.stringify(ref))).arguments, ref);
  const beforeScopeDenial = calls.length;
  await rejects(['search', '--query', 'Synthetic', '--agent', 'tormie'], 'scope_denied', publicToken);
  memoryScopes = [];
  await rejects(['context', 'get', '--query', 'Synthetic', '--include-memory'], 'scope_denied');
  assert.ok(!calls.slice(beforeScopeDenial).some(({ method }) => method === 'POST'));
  await run(['context', 'get', '--query', 'Synthetic']);
  memoryScopes = ['space:read'];
  const beforeInvalid = calls.length;
  await rejects(['notes', 'browse', '--input', '{"filters":{"oops":true}}'], 'invalid_arguments');
  await rejects(['search', '--query', 'left', '--input', '{}'], 'invalid_arguments');
  await rejects(['read', '--input-stdin', '--token-stdin'], 'invalid_arguments');
  assert.equal(calls.length, beforeInvalid);
  await rejects(['stats'], 'scope_denied', publicToken);
  hasStats = false;
  const stats = await run(['stats']);
  assert.equal(stats.count, 3);
  assert.equal(stats.provenance.kind, 'service_total_compatibility');
  assert.equal(stats.known_gaps, undefined);
  await rejects(['stats', '--agent', 'tormie'], 'invalid_card_tool');
  await rejects(['stats', '--tag', 'Synthetic'], 'invalid_card_tool');
  const pack = await run(['context', '--query', '合成', '--agent', 'tormie', '--include-memory']);
  assert.equal(pack.search.recovery.input.agent, 'tormie');
  assert.ok(pack.search.recovery.argv.includes(origin));
  assert.deepEqual(pack.context.evidence[0].ref, ref);
  assert.equal(pack.memory.layer, 'curated_memory');
  const list = await run(['memory', 'search', '--query', 'abc', '--limit', '1']);
  assert.equal(list.total, 2);
  assert.equal(list.omitted_unavailable, 1);
  assert.equal(list.items[0].preview, memory.text);
  assert.equal(list.items[0].revision, createHash('sha256').update(JSON.stringify([memory.id, memory.title, memory.text, memory.sources])).digest('hex'));
  assert.equal((await run(['memory', 'search', '--query', 'abc', '--cursor', list.next_cursor])).items[0].id, 'other');
  assert.equal((await run(['memory', 'read', '--input', JSON.stringify({ ...list.items[0].read_args, length: 1 })])).next_offset, 1);
  await rejects(['memory', 'search', '--query', 'changed', '--cursor', list.next_cursor], 'cursor_stale');
  await run(['library', 'read', '--target', 'entity', '--id', record, '--cursor', 'a b']);
  assert.equal(new URL(calls.at(-1).path, origin).searchParams.get('cursor'), 'a b');
  const since = '2026-11-27T00:00:00+08:00';
  await run(['library', 'recall', '--question', '  Synthetic question  ', '--occurred-from', since]);
  assert.deepEqual(calls.at(-1).body, { question: 'Synthetic question', occurred_from: since });
  await run(['library', 'recall', '--question', 'Synthetic viewing', '--entry-types', '["film.watch"]', '--terms', '[" The Quiet Harbour "]']);
  assert.deepEqual(calls.at(-1).body, { question: 'Synthetic viewing', entry_types: ['film.watch'], terms: ['The Quiet Harbour'] });
  // Both entry points must send the same request. Supplying a Space action
  // never infers a revision, generates a write key, or widens a read grant.
  const target = ['--id', record, '--expected-revision', '2'];
  const edit = ['space', 'update', ...target, '--pinned', 'false', '--key', 'synthetic-2'];
  const body = { id: record, expected_revision: 2, pinned: false };
  const flags = await run(edit);
  assert.deepEqual(flags, { path: '/library/pages/update', body, key: 'synthetic-2' });
  assert.deepEqual(await run(['library', 'pages', '--input-stdin', 'update', '--key', 'synthetic-2'], token, JSON.stringify(body)), flags);
  assert.deepEqual((await run(['space', 'read', '--id', record, '--length', '0'])).body, { id: record, length: 0 });
  assert.deepEqual((await run(['space', 'list', '--query', ' Synthetic ', '--trash', '--limit', '3'])).body,
    { query: 'Synthetic', trash: true, limit: 3 });
  assert.deepEqual((await run(['space', 'history', '--id', record, '--offset', '1'])).body, { id: record, offset: 1 });
  assert.deepEqual((await run(['space', 'state', ...target, '--expected-state-revision', '0', '--state-json', '{}', '--key', 'synthetic-state'])).body,
    { id: record, expected_revision: 2, expected_state_revision: 0, state_json: '{}' });
  for (const action of ['delete', 'restore', 'rollback']) {
    const extra = action === 'rollback' ? ['--revision','1'] : [];
    assert.deepEqual((await run(['space', action, ...target, ...extra, '--key', 'synthetic-' + action])).body,
      { id: record, expected_revision: 2, ...(extra.length ? { revision: 1 } : {}) });
  }
  const input = { format: 'html', content: '<p>Synthetic</p>' };
  assert.deepEqual((await run(['space', 'create', '--title', 'Synthetic', '--key', 'synthetic-1', '--input-stdin'], token, JSON.stringify(input))).body,
    { ...input, title: 'Synthetic' });
  const beforeSpaceErrors = calls.length;
  await rejects([...edit, '--input', JSON.stringify({ pinned: true })], 'invalid_arguments');
  await rejects(['space', 'delete', '--id', record, '--key', 'synthetic-delete'], 'invalid_arguments');
  await rejects(['space', '--key', 'synthetic-second', ...edit.slice(1)], 'invalid_arguments');
  await rejects(['space', '--input', '{"limit":1}', 'list', '--input', '{"limit":2}'], 'invalid_arguments');
  await rejects(['space', '--input-stdin', 'list', '--input', '{}'], 'invalid_arguments');
  assert.equal(calls.length, beforeSpaceErrors);
  pageScopes = ['pages:read'];
  await rejects(edit, 'scope_denied');
  await rejects(['space', 'list'], 'scope_denied', publicToken);
  assert.ok(!calls.slice(beforeSpaceErrors).some(({ method }) => method === 'POST'));
  const exact = ['--id', record, '--version', '1'];
  assert.equal((await run(['attachments', 'list', ...exact])).attachments[0].filename, '合成.bin');
  const output = join(directory, 'original.bin');
  const download = ['attachments', 'download', ...exact, '--asset-id', asset, '--output'];
  assert.equal((await run([...download, output])).sha256, sha);
  assert.deepEqual(await readFile(output), original);
  const published = await stat(output);
  assert.equal(published.mode & 0o777, 0o600);
  await rejects([...download, output], 'attachment_output_exists');
  assert.equal((await stat(output)).ino, published.ino);
  content = Buffer.from(original).fill(42);
  await rejects([...download, join(directory, 'corrupt.bin')], 'attachment_integrity_failed');
  assert.deepEqual(await readdir(directory), ['original.bin']);
  assert.deepEqual(problems, []);
  console.log('Synthetic Rust knowledge smoke passed');
} finally {
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
  await rm(directory, { recursive: true, force: true });
}
