import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createApplication } from '../../server/http.mjs';
import { configuration } from '../../server/config.mjs';
import { TormieClient } from '../../packages/cli/client.mjs';
import { createTormieMcp } from '../../packages/mcp/index.mjs';
import { MCP_SCOPES } from '../../packages/cli/workspace.mjs';

async function advertised(t, scopes) {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-mcp-workspace-'));
  const app = createApplication({ config: configuration({ TORMIE_DATA_DIR: directory, TORMIE_AI_PROVIDER: 'none' }) });
  const http = createServer(app.handle);
  await new Promise(resolve => http.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await new Promise(resolve => http.close(resolve)); await app.close(); rmSync(directory, { recursive: true, force: true }); });
  const user = app.store.createUser('synthetic-workspace-credential@example.invalid', 'synthetic-password');
  const token = app.store.issueSession(user.id, { kind: 'api', scopes });
  const server = await createTormieMcp({ client: new TormieClient({ baseUrl: `http://127.0.0.1:${http.address().port}`, token: token.token }), requestedScopes: MCP_SCOPES });
  const client = new Client({ name: 'synthetic-workspace-credential', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await server.close(); });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  const names = (await client.listTools()).tools.map(tool => tool.name);
  const status = (await client.callTool({ name: 'tormie_workspace_status', arguments: {} })).structuredContent.data;
  return { names, status };
}

test('a workspace grant advertises only workspace tools', async t => {
  const { names, status } = await advertised(t, ['agent-workspace:read', 'agent-workspace:propose']);
  assert.ok(names.includes('tormie_agent_workspace_context'));
  assert.ok(names.every(name => name === 'tormie_workspace_status' || name.startsWith('tormie_agent_workspace_')));
  assert.equal(status.workspace_only_credential, true);
  assert.deepEqual([...status.effective_scopes].sort(), ['agent-workspace:propose', 'agent-workspace:read']);
});

test('a token that mixes data and workspace scopes follows the service boundary', async t => {
  const { names, status } = await advertised(t, ['records:read', 'messages:read', 'agent-workspace:read']);
  assert.ok(!names.includes('tormie_notes_list'));
  assert.ok(!names.includes('tormie_messages_list'));
  assert.ok(names.includes('tormie_agent_workspace_context'));
  assert.equal(status.workspace_only_credential, true);
});

test('a data token keeps its data tools and reports no workspace restriction', async t => {
  const { names, status } = await advertised(t, ['records:read', 'messages:read']);
  assert.ok(names.includes('tormie_notes_list'));
  assert.ok(names.includes('tormie_messages_list'));
  assert.ok(!names.some(name => name.startsWith('tormie_agent_workspace_')));
  assert.equal(status.workspace_only_credential, false);
});
