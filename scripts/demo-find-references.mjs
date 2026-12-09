#!/usr/bin/env node
// Local, reproducible walkthrough of "find references while writing".
//
//   node scripts/demo-find-references.mjs [--env .env] [--repo owner/name]
//                                         [--mcp https://host/mcp] [--skip-chat]
//
// It starts a real account service on loopback, uses two synthetic accounts and
// makes real calls to the public MCP service. Nothing is written outside a
// temporary data directory, and no credential is printed.
//
// The loopback origin is accepted only because this script sets
// NODE_TEST_CONTEXT, the same explicit local-test context the repository's own
// fixtures use. Production still requires an HTTPS service origin.
process.env.NODE_TEST_CONTEXT ||= 'demo-find-references';

import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createApplication } from '../server/http.mjs';
import { configuration } from '../server/config.mjs';

const args = process.argv.slice(2);
const option = (name, fallback) => { const index = args.indexOf('--' + name); return index >= 0 ? args[index + 1] : fallback; };
const envPath = resolve(option('env', '.env'));
const repository = option('repo', 'modelcontextprotocol/registry');
const mcpURL = option('mcp', 'https://mcp.deepwiki.com/mcp');
const skipChat = args.includes('--skip-chat');
const skipSkill = args.includes('--skip-skill');
const skillURL = option('skill', 'https://github.com/anthropics/skills/blob/main/skills/pdf/SKILL.md');
// A single-file Skill that declares no sibling dependency, so it can run.
const readySkillURL = option('ready-skill', 'https://github.com/anthropics/skills/blob/main/skills/doc-coauthoring/SKILL.md');
const draft = option('draft', 'We are writing about how an MCP registry publishes server metadata: what a publisher must provide, and how a client can verify it before it connects.');

const values = {};
if (existsSync(envPath)) for (const line of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
  const match = line.match(/^\s*(?:export\s+)?((?:DEEPSEEK|OPENROUTER|TORMIE_AI)[A-Z0-9_]*)\s*=\s*(.*?)\s*$/);
  if (match) values[match[1]] = match[2].replace(/^["']|["']$/g, '');
}
const directory = mkdtempSync(join(tmpdir(), 'tormie-find-references-'));
const config = configuration({ ...values, TORMIE_DATA_DIR: directory });
const app = createApplication({ config });
const server = createServer(app.handle);
await new Promise(done => server.listen(0, '127.0.0.1', done));
const origin = 'http://127.0.0.1:' + server.address().port;

const owner = app.store.createUser('demo-owner@example.invalid', 'demo-password');
const peer = app.store.createUser('demo-peer@example.invalid', 'demo-password');
for (const user of [owner, peer]) app.store.privacy.update(user.id, { ai_processing: true, voice_transcription: true, disclosure_version: app.store.privacy.disclosure().version });
const sessions = new Map([[owner.id, app.store.issueSession(owner.id).token], [peer.id, app.store.issueSession(peer.id).token]]);
let sequence = 0;
const request = async (method, path, body, who = owner, headers = {}) => {
  const response = await fetch(origin + '/api/v1' + path, {
    method,
    headers: { Authorization: 'Bearer ' + sessions.get(who.id), 'X-Tormie-User-ID': who.id, ...(body ? { 'Content-Type': 'application/json', 'Idempotency-Key': 'demo-' + (++sequence) } : {}), ...headers },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  return { status: response.status, data: await response.json().catch(() => null) };
};
const section = title => console.log('\n=== ' + title + ' ===');
const show = (label, value) => console.log(label + ': ' + (typeof value === 'string' ? value : JSON.stringify(value)));
const must = (result, expected) => { if (result.status !== expected) { console.error('Unexpected ' + result.status + ': ' + JSON.stringify(result.data)); throw new Error('The walkthrough stopped.'); } return result.data; };
const wait = ms => new Promise(done => setTimeout(done, ms));

let externalSource = null;
try {
  section('1. Add from link: the MCP address shows the tools it actually exposes');
  const preview = must(await request('POST', '/link-import/preview', { url: mcpURL }), 200).preview;
  show('kind', preview.kind);
  show('tools', preview.tools.map(tool => tool.name));

  section('2. Save the connection and grant one tool to this Agent');
  const created = must(await request('POST', '/connections', { name: 'DeepWiki', url: mcpURL, auth: { type: 'none' } }), 201).connection;
  show('connection', { id: created.id, name: created.name, status: created.status, tools: created.tools.map(tool => tool.name) });
  const library = must(await request('GET', '/capability-library'), 200).library;
  const tool = library.connections.find(connection => connection.id === created.id).tools.find(item => item.name === 'read_wiki_structure');
  const current = must(await request('GET', '/agents/tormie/capabilities'), 200);
  must(await request('PATCH', '/agents/tormie/capabilities', {
    expected_revision: current.revision, mode: 'custom',
    setup: { connections: [{ id: created.id, tools: ['read_wiki_structure'], autoApprovedTools: [], schemaHashes: { read_wiki_structure: tool.schemaHash } }], skills: [], links: [] }
  }), 200);
  show('granted', ['read_wiki_structure']);

  if (!skipChat) {
    section('3. Ask from the existing Chat and approve the call');
    const conversation = app.agents.sharedConversation(owner.id);
    const sent = must(await request('POST', '/messages', { text: 'Use the repository documentation tool to read the structure of ' + repository + ', then name its top-level sections.', conversation_id: conversation.id }, owner, { 'x-tormie-chat-tools': '1' }), 201);
    let run = sent.run;
    for (let attempt = 0; attempt < 90 && !['complete', 'failed', 'not_requested'].includes(run.status); attempt++) {
      await wait(2000);
      run = must(await request('GET', '/runs/' + run.id), 200).run;
      for (const pending of run.tool_requests.filter(item => item.status === 'awaiting_approval')) {
        show('approving', { tool: pending.tool, arguments: pending.arguments });
        run = must(await request('POST', '/runs/' + run.id + '/tools/' + pending.id + '/decision', { approved: true }), 200).run;
      }
    }
    show('run status', run.status);
    for (const item of run.tool_requests) show('chat receipt', { id: item.id, connection_id: item.connection_id, tool: item.tool, arguments: item.arguments, status: item.status });
    if (run.error) show('run error', run.error);
  }

  section('4. Find references for the current draft');
  const found = must(await request('POST', '/writing/references', { repository, draft }), 200);
  for (const lead of found.leads) show('lead', lead);
  show('sources', found.sources);
  show('receipts', found.receipts);
  if (!found.available) show('leads unavailable', found.reason);

  section('5. Open the receipt to see where the material came from');
  const receipt = found.receipts[0];
  const call = must(await request('GET', '/agents/tormie/connections/' + receipt.connection_id + '/calls/' + receipt.call_id), 200);
  show('call', call.call);
  show('result preview', JSON.stringify(call.result).slice(0, 400));

  section('6. Configuration boundaries');
  const reopened = must(await request('GET', '/agents/tormie/capabilities'), 200);
  show('restored selection', reopened.setup.connections.map(connection => ({ id: connection.id, tools: connection.tools })));
  const after = must(await request('GET', '/agents/tormie/capabilities'), 200);
  must(await request('PATCH', '/agents/tormie/capabilities', { expected_revision: after.revision, mode: 'custom', setup: { connections: [], skills: [], links: [] } }), 200);
  const revoked = await request('POST', '/writing/references', { repository, draft });
  show('after revocation', { status: revoked.status, code: revoked.data?.error?.code });
  const peerLibrary = must(await request('GET', '/capability-library', null, peer), 200).library;
  show('other account connections', peerLibrary.connections.filter(connection => connection.kind === 'mcp').length);
  const peerCall = await request('POST', '/writing/references', { repository, draft }, peer);
  show('other account call', { status: peerCall.status, code: peerCall.data?.error?.code });

  section('7. The same entry can read a separate read-only SQL source');
  const external = externalSource = mkdtempSync(join(tmpdir(), 'tormie-demo-sql-'));
  const file = join(external, 'references.sqlite');
  const handle = new DatabaseSync(file);
  handle.exec('CREATE TABLE project_references(project TEXT NOT NULL, title TEXT NOT NULL, url TEXT NOT NULL, note TEXT NOT NULL, updated_at TEXT NOT NULL)');
  const insert = handle.prepare('INSERT INTO project_references VALUES(?,?,?,?,?)');
  insert.run(repository, 'Synthetic publishing note', 'https://example.com/synthetic-publishing', 'SYNTHETIC-DEMO-ROW about what a publisher must provide.', new Date().toISOString());
  insert.run(repository, 'Synthetic validation note', 'https://example.com/synthetic-validation', 'SYNTHETIC-DEMO-ROW about verification before a client connects.', new Date().toISOString());
  handle.close();
  const source = must(await request('POST', '/sql-sources', { name: 'Synthetic references', path: file }), 201).source;
  const sqlLibrary = must(await request('GET', '/capability-library'), 200).library;
  const sqlTool = sqlLibrary.connections.find(item => item.id === source.id).tools.find(item => item.name === 'list_project_references');
  const before = must(await request('GET', '/agents/tormie/capabilities'), 200);
  const sqlSetup = { connections: [{ id: source.id, tools: ['list_project_references'], autoApprovedTools: [], schemaHashes: { list_project_references: sqlTool.schemaHash } }], skills: [], links: [] };
  must(await request('PATCH', '/agents/tormie/capabilities', { expected_revision: before.revision, mode: 'custom', setup: sqlSetup }), 200);
  const sqlFound = must(await request('POST', '/writing/references', { repository, draft }), 200);
  show('source kind', sqlFound.source_kind);
  show('rows used', sqlFound.sources);
  show('receipt', sqlFound.receipts);
  for (const lead of sqlFound.leads) show('lead', lead);

  if (!skipSkill) {
    section('8. Imported Skills take part in the same call');
    // One Skill that declares no sibling dependency runs; one that points at a
    // script is reported as withheld instead of being silently dropped.
    const selected = [];
    for (const url of [readySkillURL, skillURL]) {
      const preview = must(await request('POST', '/link-import/preview', { url }), 200).preview;
      show('skill preview', { name: preview.name, commit: preview.source.commit, content_hash: preview.source.content_hash, missing: preview.missing });
      const skill = must(await request('POST', '/skills/import', { url: preview.url, commit: preview.source.commit, content_hash: preview.source.content_hash }), 201).skill;
      show('imported', { id: skill.id, version: skill.version, provenance: skill.provenance });
      selected.push({ id: skill.id, version: skill.version });
    }
    const before = must(await request('GET', '/agents/tormie/capabilities'), 200);
    must(await request('PATCH', '/agents/tormie/capabilities', { expected_revision: before.revision, mode: 'custom', setup: { ...sqlSetup, skills: selected } }), 200);
    const withSkill = must(await request('POST', '/writing/references', { repository, draft }), 200);
    show('skills used', withSkill.skills);
    show('skills withheld', withSkill.skills_unavailable);
    show('receipt', withSkill.receipts);
  }

  console.log('\nWalkthrough complete.');
} finally {
  await new Promise(done => server.close(done));
  await app.close();
  rmSync(directory, { recursive: true, force: true });
  if (externalSource) rmSync(externalSource, { recursive: true, force: true });
}
