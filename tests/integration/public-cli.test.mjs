import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Readable} from 'node:stream';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {runCli} from '../../packages/public-cli/cli.mjs';
import {createKnowledgeClient, origin} from '../../packages/public-cli/knowledge.mjs';
import {configuration} from '../../server/config.mjs';
import {createApplication} from '../../server/http.mjs';

const entryDir = process.env.TORMIE_TEST_PACKED_CLI_DIR ?? fileURLToPath(new URL('../../packages/public-cli/', import.meta.url));
const noNetwork = () => assert.fail('Discovery and invalid configuration must stay offline');

test('discovery is offline and invalid arguments do not reach the API', async () => {
  const options = {env: {TORMIE_API_URL: 'https://example.invalid'}, fetchImpl: noNetwork};
  assert.match(await runCli(['--help'], options), /tormie setup/);
  assert.match(await runCli(['read', '--help'], options), /read_args/);
  assert.match(await runCli(['--version'], options), /npm beta/);
  assert.equal(JSON.parse(await runCli(['doctor', '--json'], options)).path.state, 'missing');
  assert.equal(JSON.parse(await runCli(['schema', 'read'], options)).input_schema.properties.requests.maxItems, 20);
  await assert.rejects(runCli(['auth', 'status'], options), {code: 'unsupported_origin'});
  await assert.rejects(runCli(['search', '--query', 'smaller', '--limit', '21'], options), {code: 'invalid_arguments'});
  await assert.rejects(runCli(['read', '--input-stdin'], {...options, stdin: Readable.from(['{"id":"legacy"}'])}), {code: 'invalid_arguments'});
  await assert.rejects(runCli(['read', '--input-stdin'], {...options, stdin: Readable.from(['{"requests":[]}'])}), {code: 'invalid_arguments'});
});

test('network access is pinned to the official origin, token kind, workspace and service capability', async () => {
  const id = '1ff6bcfe-0814-49f7-8b37-060cf32f9643';
  const env = {TORMIE_EXPECTED_USER_ID: id, TORMIE_TOKEN: 'tmk_' + 'x'.repeat(43)};
  const user = {id, email: 'synthetic@example.invalid'};
  const grant = {kind: 'api', scopes: ['knowledge:read']};
  const requestPaths = [];
  const clientFor = (session, capabilities = {}) => createKnowledgeClient(env, async (url, request) => {
    const target = new URL(url);
    assert.equal(target.origin, origin);
    assert.equal(request.headers['X-Tormie-User-ID'], id);
    assert.equal(request.redirect, 'error');
    requestPaths.push(target.pathname);
    return Response.json(target.pathname.endsWith('/session') ? session : {capabilities});
  });
  assert.throws(() => createKnowledgeClient({...env, TORMIE_TOKEN: 'tms_' + 'x'.repeat(43)}, noNetwork), {code: 'grant_required'});
  await assert.rejects(clientFor({user: {...user, id: 'different'}, token: grant}).status(), {code: 'workspace_mismatch'});
  await assert.rejects(clientFor({user, token: {...grant, scopes: ['records:read']}}).status(), {code: 'knowledge_grant_required'});
  await assert.rejects(clientFor({user, token: grant}).status(), {code: 'service_unsupported'});
  assert.deepEqual(requestPaths, ['/api/v1/auth/session', '/api/v1/auth/session', '/api/v1/auth/session', '/api/v1/config']);
});

function runBin(name, args, env, loader, input = '') {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', loader, join(entryDir, name), ...args], {env: {...env, PATH: process.env.PATH}, stdio: ['pipe', 'pipe', 'pipe']});
    let stdout = '', stderr = '';
    child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', code => resolve({code, stdout, stderr}));
    child.stdin.end(input);
  });
}

test('the CLI and a real stdio MCP client read a synthetic exact source and fail after revocation', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'tormie-public-cli-'));
  let providers = 0;
  const app = createApplication({config: configuration({TORMIE_DATA_DIR: dir}), fetchImpl: async () => {
    providers++;
    throw new Error('Provider dispatch is outside the CLI Beta.');
  }});
  const http = createServer(app.handle);
  await new Promise(resolve => http.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    http.closeAllConnections();
    await new Promise(resolve => http.close(resolve));
    await app.close();
    await rm(dir, {recursive: true, force: true});
    assert.equal(providers, 0);
  });

  const loader = join(dir, 'test-network.mjs');
  await writeFile(loader, `const fetchReal = globalThis.fetch;
globalThis.fetch = (url, options) => {
  const target = new URL(url);
  if (target.origin !== ${JSON.stringify(origin)}) throw new Error('Unexpected origin');
  return fetchReal('http://127.0.0.1:${http.address().port}' + target.pathname + target.search, options);
};\n`);

  const user = app.store.createUser('synthetic-public-cli@example.invalid', 'synthetic-password');
  const other = app.store.createUser('synthetic-public-cli-other@example.invalid', 'synthetic-password');
  const session = app.store.issueSession(user.id);
  const base = `http://127.0.0.1:${http.address().port}/api/v1`;
  const headers = {Authorization: `Bearer ${session.token}`, 'Content-Type': 'application/json', 'X-Tormie-User-ID': user.id};
  const issued = await fetch(base + '/tokens', {method: 'POST', headers, body: JSON.stringify({name: 'Synthetic public CLI', scopes: ['knowledge:read'], expires_in_days: 30})});
  assert.equal(issued.status, 201);
  const grant = await issued.json();
  const env = {TORMIE_TOKEN: grant.token, TORMIE_EXPECTED_USER_ID: user.id};
  const note = app.store.createRecord(user.id, {text: 'Synthetic smaller experiment 🧠', tags: ['Work']}, 'owned');
  const foreign = app.store.createRecord(other.id, {text: 'Synthetic smaller experiment private'}, 'foreign');

  const wrongWorkspace = await runBin('cli.mjs', ['auth', 'status'], {...env, TORMIE_EXPECTED_USER_ID: other.id}, loader);
  assert.equal(wrongWorkspace.code, 1);
  assert.equal(JSON.parse(wrongWorkspace.stderr).code, 'user_context_mismatch');
  assert.equal(wrongWorkspace.stdout, '');

  const lookup = await runBin('cli.mjs', ['search', '--query', 'smaller experiment'], env, loader);
  assert.equal(lookup.code, 0, lookup.stderr);
  assert.equal(lookup.stderr, '');
  const [item, ...rest] = JSON.parse(lookup.stdout).items;
  assert.equal(rest.length, 0);
  assert.equal(item.ref.record_id, note.id);
  const exact = await runBin('cli.mjs', ['read', '--input-stdin'], env, loader, JSON.stringify(item.read_args));
  assert.equal(exact.code, 0, exact.stderr);
  assert.equal(JSON.parse(exact.stdout).text, 'Synthetic smaller experiment 🧠');

  const transport = new StdioClientTransport({command: process.execPath, args: ['--import', loader, join(entryDir, 'mcp.mjs')], env, stderr: 'pipe'});
  const client = new Client({name: 'public-cli-test', version: '1.0.0'});
  try {
    await client.connect(transport);
    const tools = (await client.listTools()).tools;
    assert.deepEqual(tools.map(tool => tool.name).sort(), ['tormie_notes_read', 'tormie_notes_search', 'tormie_workspace_status']);
    const found = await client.callTool({name: 'tormie_notes_search', arguments: {query: 'smaller experiment'}});
    assert.equal(found.structuredContent.items[0].ref.record_id, note.id);
    const read = await client.callTool({name: 'tormie_notes_read', arguments: item.read_args});
    assert.equal(read.structuredContent.ref.version, note.version);
    assert.equal(read.structuredContent.text, 'Synthetic smaller experiment 🧠');
    const denied = await client.callTool({name: 'tormie_notes_read', arguments: {record_id: foreign.id, version: foreign.version}});
    assert.equal(denied.isError, true);

    const revoked = await fetch(base + '/tokens/' + grant.id, {method: 'DELETE', headers});
    assert.equal(revoked.status, 200);
    const unavailable = await client.callTool({name: 'tormie_notes_read', arguments: item.read_args});
    assert.equal(unavailable.isError, true);
    assert.equal(unavailable.structuredContent.code, 'grant_unavailable');
    const cliUnavailable = await runBin('cli.mjs', ['auth', 'status'], env, loader);
    assert.equal(cliUnavailable.code, 1);
    assert.equal(cliUnavailable.stdout, '');
    assert.equal(JSON.parse(cliUnavailable.stderr).code, 'grant_unavailable');
  } finally {
    await client.close();
  }
});
