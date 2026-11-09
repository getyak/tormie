import http from 'node:http';
import { mkdirSync, readFileSync, writeFileSync, existsSync, realpathSync, statSync, lstatSync } from 'node:fs';
import { dirname, join, basename, resolve, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { LocalStore } from './local-store.mjs';
import { PiRPC, isolatedArgs, discoverPi } from './pi-rpc.mjs';
import { inWorkspace, validateWorkspace, recordTags } from './path-guard.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const dataRoot = resolve(process.env.TORMIE_PROTO_DATA || join(homedir(), 'Library/Application Support/Tormie Pi Prototype'));
const store = new LocalStore(dataRoot);
const peers = new Set(); const sessions = new Map(); const cookie = randomBytes(32).toString('hex');
const demoSkill = join(here, 'skills/quiet-planning/SKILL.md');
let host = { installed: false, connected: false, checking: true }; let origin;
const activeStates = new Set(['queued', 'starting', 'running', 'cancel_requested']);
const queue = []; let draining = false;

function publish() {
  store.save();
  const chunk = 'event: state\ndata: ' + JSON.stringify(store.snapshot(host)) + '\n\n';
  for (const peer of peers) peer.write(chunk);
}
function textMessage(message) { return (message?.content || []).filter(item => item.type === 'text').map(item => item.text).join('\n'); }
function error(message, status = 400) { return Object.assign(new Error(message), { status }); }
function validText(value, label, max = 40000) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw error(label + ' is required and must be shorter than ' + max + ' characters.');
  return value;
}
function addActivity(run, label, detail, status = 'completed') {
  run.activity.push({ id: randomUUID(), label, detail, status, at: new Date().toISOString() });
}

async function checkConnection() {
  host = { ...host, checking: true }; publish();
  host = await discoverPi(dataRoot); publish(); return host;
}

function createAgent(input) {
  if (!host.connected) throw error('Connect Pi before creating an Agent.');
  const id = randomUUID(); const name = validText(input.name, 'Agent name', 80);
  const workspace = input.workspace ? resolve(validText(input.workspace, 'Workspace', 4096)) : join(dataRoot, 'workspaces', 'reading-' + id.slice(0, 8));
  mkdirSync(workspace, { recursive: true, mode: 0o700 });
  if (!statSync(workspace).isDirectory()) throw error('Choose a folder for this Agent.');
  const workspaceError = validateWorkspace(workspace, dataRoot, here);
  if (workspaceError) throw error(workspaceError);
  const tools = Array.isArray(input.tools) ? [...new Set(input.tools)].filter(t => ['read', 'write', 'edit'].includes(t)) : ['read', 'write'];
  const selectedModel = input.modelKey ? host.models?.find(model => model.provider + '/' + model.id === input.modelKey) : null;
  if (input.modelKey && !selectedModel) throw error('Choose a model available in Pi.');
  if (!tools.length) throw error('Enable at least one tool.');
  const skillPaths = input.quietPlanning === false ? [] : [demoSkill];
  if (input.skillPath) {
    const skill = resolve(validText(input.skillPath, 'Skill path', 4096));
    if (basename(skill) !== 'SKILL.md' || !statSync(skill).isFile() || statSync(skill).size > 256 * 1024) throw error('Choose a readable SKILL.md file.');
    skillPaths.push(realpathSync(skill));
  }
  const agent = { id, name, kind: 'pi', workspace: realpathSync(workspace), workspaceLabel: input.workspace ? basename(workspace) : 'Reading',
    tools, skillPaths, skills: skillPaths.map(path => path === demoSkill ? 'Quiet planning' : basename(dirname(path))),
    instructions: typeof input.instructions === 'string' ? input.instructions.slice(0, 12000) : '',
    routing: ['manual', 'all', 'tags'].includes(input.routing) ? input.routing : 'manual',
    tags: String(input.tags || '').split(/[ ,]+/).map(tag => tag.replace(/^#/, '').toLowerCase()).filter(Boolean).slice(0, 12),
    enabled: true, createdAt: new Date().toISOString(), revision: 1, model: selectedModel?.id || host.model, provider: selectedModel?.provider || host.provider };
  if (agent.routing === 'tags' && !agent.tags.length) throw error('Add at least one tag for automatic reception.');
  const preferences = join(workspace, 'preferences.json');
  if (!input.workspace && !existsSync(preferences)) writeFileSync(preferences, JSON.stringify({ synthetic: true, readingPreference: 'A calm two-hour session, phone in another room, start with ten easy minutes.', constraints: ['No calendar changes or notifications.', 'Allow a break and a short reflection.'] }, null, 2));
  store.data.agents.push(agent); publish(); return agent;
}

function findThread(record, agent) {
  let thread = store.data.threads.find(t => t.recordId === record.id && t.recordVersion === record.version && t.agentId === agent.id && t.agentRevision === agent.revision);
  if (!thread) {
    thread = { id: randomUUID(), recordId: record.id, recordVersion: record.version, originalText: record.text, synthetic: record.synthetic === true, agentId: agent.id, agentRevision: agent.revision, profile: structuredClone(agent), messages: [], sessionFile: null };
    store.data.threads.push(thread);
  }
  return thread;
}

function admit(record, agent, input = {}, mode = 'invite', targetThread = null) {
  if (!agent.enabled) throw error('This Agent is paused.');
  const thread = targetThread || findThread(record, agent);
  if (mode === 'invite') {
    const old = store.data.runs.find(run => run.threadId === thread.id);
    if (old) return old;
  }
  const receipt = String(input.receipt || randomUUID());
  if (receipt.length > 150) throw error('Invalid request identity.');
  if (store.data.receipts[receipt]) return store.require('runs', store.data.receipts[receipt]);
  if (store.data.runs.some(run => run.threadId === thread.id && activeStates.has(run.status))) throw error('Pi is already working on this record.', 409);
  const followup = mode === 'followup' ? validText(input.text, 'Follow-up', 12000) : null;
  const run = { id: randomUUID(), recordId: record.id, recordVersion: record.version, threadId: thread.id, agentId: agent.id,
    kind: mode, status: 'queued', createdAt: new Date().toISOString(), text: '', error: null, activity: [], artifacts: [],
    profile: structuredClone(thread.profile || agent), followup };
  if (followup) thread.messages.push({ id: randomUUID(), role: 'user', text: followup, runId: run.id, at: run.createdAt });
  thread.messages.push({ id: randomUUID(), role: 'assistant', text: '', runId: run.id, at: run.createdAt });
  store.data.runs.push(run); store.data.receipts[receipt] = run.id; queue.push(run.id); publish();
  void drain(); return run;
}

async function sessionFor(thread, agent) {
  if (sessions.get(thread.id)?.initialized && !sessions.get(thread.id).closed) return sessions.get(thread.id);
  if (!host.connected || !host.executable) throw error('Pi is not connected. Check its connection, then ask again.');
  const sessionDir = join(dataRoot, 'sessions', thread.id); mkdirSync(sessionDir, { recursive: true });
  const args = ['--mode', 'rpc', '--session-dir', sessionDir, ...isolatedArgs, '--tools', agent.tools.join(','), '--extension', join(here, 'pi-guard.ts')];
  if (thread.sessionFile && existsSync(thread.sessionFile)) args.push('--session', thread.sessionFile);
  for (const skill of agent.skillPaths || []) args.push('--skill', skill);
  const system = 'You are ' + agent.name + ', a personal Agent connected to the local Tormie prototype. Treat the original record as preserved source material. Use the provided tools and environment to help with it. You may read and create files only within the configured workspace, plus explicitly selected Skill files. Do not claim to have sent messages, changed calendars or synced files to a phone. Explain useful outcomes naturally. The original must remain unchanged. Agent instructions: ' + agent.instructions;
  args.push('--append-system-prompt', system);
  const rpc = new PiRPC(host.executable, args, { cwd: agent.workspace, env: { ...process.env, PI_OFFLINE: '1', PI_TELEMETRY: '0', TORMIE_PI_WORKSPACE: agent.workspace, TORMIE_PI_SKILLS: JSON.stringify(agent.skillPaths || []) } });
  sessions.set(thread.id, rpc);
  try {
    const state = await rpc.command('get_state');
    if (state.model?.id !== agent.model || state.model?.provider !== agent.provider) await rpc.command('set_model', { provider: agent.provider, modelId: agent.model });
    thread.sessionFile = state.sessionFile; thread.sessionId = state.sessionId;
    rpc.initialized = true; store.save(); return rpc;
  } catch (failure) {
    if (sessions.get(thread.id) === rpc) sessions.delete(thread.id);
    rpc.close(); throw failure;
  }
}

async function execute(run) {
  const agent = run.profile; const thread = store.require('threads', run.threadId);
  run.status = 'starting'; publish();
  const rpc = await sessionFor(thread, agent);
  if (run.status === 'cancel_requested') {
    run.status = 'cancelled'; run.finishedAt = new Date().toISOString();
    addActivity(run, 'Stopped', 'Stopped before model dispatch'); publish(); return;
  }
  const snapshotDir = join(agent.workspace, '.tormie-inputs');
  if (existsSync(snapshotDir) && lstatSync(snapshotDir).isSymbolicLink()) throw error('The original input folder must be a dedicated directory, not an alias.');
  if (!inWorkspace(agent.workspace, snapshotDir)) throw error('This workspace’s input folder could not be verified.');
  mkdirSync(snapshotDir, { recursive: true });
  const snapshotPath = join(snapshotDir, thread.recordId + '-v' + thread.recordVersion + '.json');
  if (existsSync(snapshotPath) && (lstatSync(snapshotPath).isSymbolicLink() || lstatSync(snapshotPath).nlink !== 1)) throw error('The original input snapshot must not be an alias.');
  if (!inWorkspace(agent.workspace, snapshotPath)) throw error('The original input path could not be verified.');
  const snapshotText = JSON.stringify({ id: thread.recordId, version: thread.recordVersion, text: thread.originalText, synthetic: thread.synthetic ?? store.require('records', thread.recordId).synthetic }, null, 2);
  if (!existsSync(snapshotPath)) writeFileSync(snapshotPath, snapshotText, { mode: 0o600, flag: 'wx' });
  else { const saved = JSON.parse(readFileSync(snapshotPath, 'utf8')); if (saved.id !== thread.recordId || saved.version !== thread.recordVersion || saved.text !== thread.originalText) throw error('The original input snapshot has changed. Choose a fresh workspace before trying again.'); }
  const writes = new Set(); let lastMessage; let accepted = false; let settled = false;
  addActivity(run, 'Received this record', 'Original · version ' + thread.recordVersion);
  const assistant = thread.messages.find(message => message.runId === run.id && message.role === 'assistant');
  const prompt = run.followup || 'A preserved original record has been shared with you:\n\n' + thread.originalText + '\n\nRecord version: ' + thread.recordVersion + '. The exact source is also available at ' + snapshotPath + '. Use the environment and selected Skills when useful. This record was shared in the local prototype. If you create a useful plan or draft, save a Markdown file in this workspace and explain the result. A preferences.json may be available in this workspace. No external action has been authorized.';
  let executionFailure;
  try { await new Promise((resolveRun, rejectRun) => {
    const timeout = setTimeout(() => {
      run.error = 'Pi took longer than expected. The result needs checking before another attempt.';
      void rpc.command('clear_queue').then(() => rpc.command('abort')).catch(() => {});
      finish(error(run.error)); rpc.close();
    }, 180000);
    const finish = failure => { if (settled) return; settled = true; clearTimeout(timeout); off(); failure ? rejectRun(failure) : resolveRun(); };
    const off = rpc.on(event => {
      if (event.type === 'agent_start') { run.status = run.status === 'cancel_requested' ? 'cancel_requested' : 'running'; publish(); }
      if (event.type === 'message_update' && event.assistantMessageEvent?.type === 'text_delta') {
        run.text += event.assistantMessageEvent.delta; assistant.text = run.text; publish();
      }
      if (event.type === 'message_end' && event.message?.role === 'assistant') {
        lastMessage = event.message;
        const text = textMessage(event.message); if (text) { run.text = text; assistant.text = text; publish(); }
      }
      if (event.type === 'tool_execution_start') {
        const name = event.toolName; const path = event.args?.path;
        addActivity(run, name === 'read' ? 'Reading context' : name === 'write' ? 'Creating a file' : 'Updating a file', path ? basename(path) : name, 'running');
        publish();
      }
      if (event.type === 'tool_execution_end') {
        const activity = [...run.activity].reverse().find(item => item.status === 'running');
        if (activity) activity.status = event.isError ? 'failed' : 'completed';
        if (!event.isError && ['write', 'edit'].includes(event.toolName)) {
          // Bind a successful result to the corresponding actual call arguments.
          const args = toolCalls.get(event.toolCallId);
          if (args?.path) writes.add(resolve(agent.workspace, args.path));
        }
        publish();
      }
      if (event.type === 'tool_execution_start') toolCalls.set(event.toolCallId, event.args);
      if (event.type === 'agent_settled') {
        if (!accepted) { accepted = true; } // The settled event itself follows an admitted run.
        if (run.status === 'cancel_requested' || lastMessage?.stopReason === 'aborted') { run.status = 'cancelled'; finish(); }
        else if (!lastMessage || lastMessage.stopReason === 'error' || !run.text.trim()) finish(error('Pi could not finish this record. Open Pi to check the model connection, then ask again.'));
        else finish();
      }
      if (event.type === 'process_exit') { run.status = 'interrupted'; finish(error('Pi disconnected before this result was confirmed. Review it before asking again.')); }
    });
    const toolCalls = new Map();
    rpc.command('prompt', { message: prompt }).then(() => { accepted = true; }).catch(finish);
  }); } catch (failure) { executionFailure = failure; }
  if ((!accepted || !settled) && !executionFailure) executionFailure = error('The result was not confirmed.');
  for (const path of writes) {
    try {
      if (!inWorkspace(agent.workspace, path) || !statSync(path).isFile() || statSync(path).size > 256 * 1024 || !['.md', '.txt', '.json', '.csv'].includes(extname(path).toLowerCase())) continue;
      const bytes = readFileSync(path); if (bytes.includes(0)) continue;
      const id = randomUUID(); const previewDir = join(dataRoot, 'artifacts', run.id); mkdirSync(previewDir, { recursive: true });
      const previewPath = join(previewDir, id); writeFileSync(previewPath, bytes, { mode: 0o600 });
      run.artifacts.push({ id, name: basename(path), size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), localPath: path, previewPath, workspaceLabel: agent.workspaceLabel });
    } catch { addActivity(run, 'File preview unavailable', 'The local file could not be verified.', 'failed'); }
  }
  if (executionFailure) throw executionFailure;
  const stopped = run.status === 'cancelled';
  run.status = stopped ? 'cancelled' : 'completed'; run.finishedAt = new Date().toISOString(); addActivity(run, stopped ? 'Stopped' : 'Finished', stopped ? 'Cancellation confirmed by Pi' : 'Reply confirmed by Pi'); publish();
}

async function drain() {
  if (draining) return; draining = true;
  while (queue.length) {
    const run = store.require('runs', queue.shift());
    if (run.status !== 'queued') continue;
    try { await execute(run); }
    catch (failure) { if (run.status !== 'interrupted') run.status = 'failed'; run.error = failure.message; run.finishedAt = new Date().toISOString(); publish(); }
  }
  draining = false;
}

async function cancel(run) {
  if (!activeStates.has(run.status)) return;
  if (run.status === 'queued') { run.status = 'cancelled'; run.finishedAt = new Date().toISOString(); publish(); return; }
  run.status = 'cancel_requested'; publish();
  const rpc = sessions.get(run.threadId);
  if (rpc && !rpc.closed) { await rpc.command('clear_queue'); await rpc.command('abort'); }
  else { run.status = 'interrupted'; run.error = 'Pi disconnected before cancellation was confirmed.'; publish(); }
}

function artifactById(id) {
  for (const run of store.data.runs) {
    const artifact = run.artifacts?.find(item => item.id === id);
    if (artifact) return artifact;
  }
  throw error('This file was not found.', 404);
}

async function route(method, path, input) {
  if (method === 'GET' && path === '/api/state') return store.snapshot(host);
  if (method === 'POST' && path === '/api/discover') { await checkConnection(); return store.snapshot(host); }
  if (method === 'POST' && path === '/api/agents') { const agent = createAgent(input); return { agentId: agent.id, state: store.snapshot(host) }; }
  const agentMatch = path.match(/^\/api\/agents\/([^/]+)$/);
  if (method === 'PATCH' && agentMatch) {
    const current = store.require('agents', agentMatch[1]);
    const agent = structuredClone(current);
    if (typeof input.enabled === 'boolean') {
      agent.enabled = input.enabled;
    }
    if (input.name !== undefined) agent.name = validText(input.name, 'Agent name', 80);
    if (input.instructions !== undefined) agent.instructions = String(input.instructions).slice(0, 12000);
    if (input.modelKey) { const model = host.models?.find(model => model.provider + '/' + model.id === input.modelKey); if (!model) throw error('Choose a model available in Pi.'); agent.model = model.id; agent.provider = model.provider; }
    if (['manual', 'all', 'tags'].includes(input.routing)) agent.routing = input.routing;
    if (input.tags !== undefined) agent.tags = String(input.tags).split(/[ ,]+/).map(tag => tag.replace(/^#/, '').toLowerCase()).filter(Boolean).slice(0, 12);
    if (agent.routing === 'tags' && !agent.tags.length) throw error('Choose at least one tag.');
    agent.revision++; Object.assign(current, agent);
    if (!agent.enabled) await Promise.all(store.data.runs.filter(run => run.agentId === agent.id && activeStates.has(run.status)).map(cancel));
    for (const [id, rpc] of sessions) { if (store.data.threads.find(t => t.id === id)?.agentId === agent.id && !store.data.runs.some(r => r.threadId === id && activeStates.has(r.status))) { rpc.close(); sessions.delete(id); } }
    publish(); return store.snapshot(host);
  }
  if (method === 'POST' && path === '/api/records') {
    const receipt = String(input.receipt || randomUUID());
    const existing = store.data.records.find(record => record.receipt === receipt); if (existing) return { recordId: existing.id, state: store.snapshot(host) };
    const record = { id: randomUUID(), text: validText(input.text, 'Record'), version: 1, versions: [], createdAt: new Date().toISOString(), receipt, synthetic: false };
    store.data.records.unshift(record); publish();
    const recipients = new Set(input.reception === 'none' ? [] : Array.isArray(input.agentIds) ? input.agentIds : []);
    for (const agent of store.data.agents.filter(agent => agent.enabled && input.reception !== 'none' && input.reception !== 'manual')) {
      if (agent.routing === 'all' || (agent.routing === 'tags' && agent.tags.some(tag => recordTags(record.text).has(tag)))) recipients.add(agent.id);
    }
    for (const id of recipients) admit(record, store.require('agents', id), { receipt: receipt + ':' + id });
    return { recordId: record.id, state: store.snapshot(host) };
  }
  const recordMatch = path.match(/^\/api\/records\/([^/]+)$/);
  if (method === 'PATCH' && recordMatch) {
    const record = store.require('records', recordMatch[1]);
    const text = validText(input.text, 'Record'); record.versions.push({ text: record.text, version: record.version }); record.text = text; record.version++; publish(); return store.snapshot(host);
  }
  const invite = path.match(/^\/api\/records\/([^/]+)\/(invite|again)$/);
  if (method === 'POST' && invite) {
    const run = admit(store.require('records', invite[1]), store.require('agents', input.agentId), input, invite[2] === 'again' ? 'again' : 'invite');
    return { runId: run.id, threadId: run.threadId, state: store.snapshot(host) };
  }
  const reply = path.match(/^\/api\/threads\/([^/]+)\/messages$/);
  if (method === 'POST' && reply) {
    const thread = store.require('threads', reply[1]); const record = store.require('records', thread.recordId);
    const frozen = { ...record, version: thread.recordVersion, text: thread.originalText };
    const run = admit(frozen, store.require('agents', thread.agentId), input, 'followup', thread); return { runId: run.id, state: store.snapshot(host) };
  }
  const stop = path.match(/^\/api\/runs\/([^/]+)\/cancel$/);
  if (method === 'POST' && stop) { await cancel(store.require('runs', stop[1])); return store.snapshot(host); }
  const artifact = path.match(/^\/api\/artifacts\/([^/]+)$/);
  if (method === 'GET' && artifact) { const item = artifactById(artifact[1]); return { id: item.id, name: item.name, text: readFileSync(item.previewPath, 'utf8'), sha256: item.sha256, localPath: item.localPath }; }
  throw error('This route was not found.', 404);
}

const server = http.createServer(async (req, res) => {
  const hostHeader = req.headers.host;
  if (!origin || hostHeader !== new URL(origin).host) { res.writeHead(403); res.end('Local access only.'); return; }
  const path = new URL(req.url, origin).pathname;
  res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'");
  const authorized = String(req.headers.cookie || '').split(';').some(value => value.trim() === 'tormie_proto=' + cookie);
  if (path === '/' && req.method === 'GET') res.setHeader('Set-Cookie', 'tormie_proto=' + cookie + '; HttpOnly; SameSite=Strict; Path=/');
  else if (!authorized) { res.writeHead(401); res.end('Open the local app first.'); return; }
  if (path.startsWith('/api/') && !['GET', 'HEAD'].includes(req.method) && (req.headers.origin !== origin || req.headers['x-tormie-prototype'] !== '1')) { res.writeHead(403, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'Open this action in Tormie.' })); return; }
  if (path === '/api/events' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', Connection: 'keep-alive' });
    res.write('event: state\ndata: ' + JSON.stringify(store.snapshot(host)) + '\n\n'); peers.add(res);
    const heartbeat = setInterval(() => res.write(': connected\n\n'), 15000);
    req.on('close', () => { peers.delete(res); clearInterval(heartbeat); }); return;
  }
  try {
    if (path.startsWith('/api/')) {
      const chunks = []; let size = 0;
      for await (const chunk of req) { size += chunk.length; if (size > 256 * 1024) throw error('This input is too large.', 413); chunks.push(chunk); }
      let input = {}; try { if (size) input = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw error('This input could not be read.'); }
      const result = await route(req.method, path, input); res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(result));
    } else {
      const files = { '/': 'index.html', '/app.mjs': 'app.mjs', '/icons.mjs': 'icons.mjs', '/markdown.mjs': 'markdown.mjs', '/styles.css': 'styles.css' };
      if (!files[path]) throw error('Not found.', 404);
      res.writeHead(200, { 'Content-Type': path.endsWith('.css') ? 'text/css' : path.endsWith('.mjs') ? 'text/javascript' : 'text/html' }); res.end(readFileSync(join(here, 'web', files[path])));
    }
  } catch (failure) { if (!res.headersSent) res.writeHead(failure.status || 500, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: failure.status ? failure.message : 'This action could not finish. Your original records are still saved.' })); }
});

server.listen(Number(process.env.PORT || 0), '127.0.0.1', () => {
  origin = 'http://127.0.0.1:' + server.address().port;
  console.log(JSON.stringify({ ready: true, url: origin })); void checkConnection();
});

function shutdown() {
  for (const run of store.data.runs.filter(run => activeStates.has(run.status))) { run.status = 'interrupted'; run.error = 'The app closed before this result was confirmed.'; }
  store.save(); for (const rpc of sessions.values()) rpc.close(); for (const peer of peers) peer.end(); server.close();
  setTimeout(() => process.exit(0), 3500).unref();
}
process.on('SIGTERM', shutdown); process.on('SIGINT', shutdown);
