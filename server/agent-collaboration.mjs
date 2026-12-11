import {hostCapabilityCatalog,hostCapabilityDescriptors} from './host-capability-catalog.mjs';
import { randomUUID } from 'node:crypto';
import { fail, sha, validateID } from './store.mjs';
import { safeRemoteSettings } from './remote-agent-settings.mjs';

export const AGENT_CONNECTION_ID = 'tormie-agents';
const HOST_TTL = 45000;
const TASK_TTL = 300000;
const terminal = new Set(['complete', 'failed', 'cancelled', 'uncertain']);
const live = new Set(['queued', 'running', 'cancel_requested']);
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const bytes = value => Buffer.byteLength(JSON.stringify(value));
const canonical = value => Array.isArray(value) ? value.map(canonical) : object(value) ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
const digest = value => sha(JSON.stringify(canonical(value)));
const refSchema = { type: 'object', properties: { record_id: { type: 'string' }, version: { type: 'integer', minimum: 1 }, coordinate: { type: 'string', enum: ['original_text','derived_transcript'] }, source_hash: { type: 'string' }, quote: { type: 'string', maxLength: 16000 } }, required: ['record_id', 'version'], additionalProperties: false };
const definition = (name, description, properties = {}, required = []) => ({ name, description, inputSchema: { type: 'object', properties, required, additionalProperties: false } });
export const agentToolDefinitions = [
  definition('tormie_agents_list', 'List other Agents in this account and their current online, busy, paused or unavailable status. A Mac is online only after a recent authenticated heartbeat. This reads metadata and never delegates work.'),
  definition('tormie_agent_delegate', 'Delegate one bounded task to an explicit same-account Agent. Requires approval of the exact target, prompt and selected source versions. Accepted or queued is not completed. The parent waits for a confirmed outcome; the child cannot delegate again.', { target_id: { type: 'string', maxLength: 120 }, prompt: { type: 'string', maxLength: 8000 }, sources: { type: 'array', items: refSchema, maxItems: 20 } }, ['target_id', 'prompt', 'sources']),
  definition('tormie_agent_task_status', 'Read the actual status and bounded confirmed outcome of one delegation created by this Agent. Pending, stopped and uncertain outcomes are distinct.', { task_id: { type: 'string' } }, ['task_id']),
  definition('tormie_agent_task_cancel', 'Request cancellation of one delegation created by this Agent. Requires exact approval. Running local work is only cancelled after the Mac confirms it stopped.', { task_id: { type: 'string' } }, ['task_id'])
];
// "代理" also means a network proxy, so it counts as an Agent only next to
// an explicit hand-over and never before a server, port, setting, address or
// pool word.
const proxyNoun='代理(?!服务器|端口|设置|配置|地址|池|IP|ip)';
const agentDiscoveryIntents = [
  ['tormie_agent_task_status', /\b(?:task|delegation)\b.{0,24}\b(?:status|progress|result)\b|\b(?:status|progress|result)\b.{0,24}\b(?:task|delegation)\b|(?:任务|委派).{0,8}(?:状态|进度|结果|跑完了吗|做完了吗|完成了吗|好了吗|跑完没)|(?:状态|进度|结果).{0,8}(?:任务|委派)/u],
  ['tormie_agent_task_cancel', /\b(?:cancel|stop)\b.{0,24}\b(?:task|delegation)\b|(?:取消|停止|终止|停掉|停下|叫停).{0,8}(?:任务|委派)|(?:任务|委派).{0,8}(?:取消|停止|终止|停掉|停下|叫停|别跑|不要跑|停下来)|(?:别让|不要让).{0,8}(?:任务|委派)/u],
  ['tormie_agent_delegate', new RegExp(`\\bdelegate\\b|委派(?:给|到|任务)|(?:交给|交由).{0,8}(?:智能体|${proxyNoun})|(?:让|叫|派|请)[^，。？！]{0,10}(?:智能体|\\bagents?\\b)`,'u')],
  ['tormie_agents_list', new RegExp(`\\b(?:list|which|online|available)\\b.{0,24}\\bagents?\\b|\\bagents?\\b.{0,24}\\b(?:online|available)\\b|(?:哪些|列出|列表|在线|可用|所有|全部).{0,8}(?:智能体|${proxyNoun})|(?:智能体|${proxyNoun}).{0,8}(?:哪些|列表|在线|可用)`,'u')],
];

function text(value, maximum, label, empty = false) {
  if (typeof value !== 'string' || (!empty && !value.trim()) || Buffer.byteLength(value) > maximum || value.includes('\0')) fail(400, 'invalid_agent_arguments', `Use a bounded ${label}.`);
  return value;
}
function safeText(value) {
  return String(value).replace(/\btm[sk]_[A-Za-z0-9_-]{16,}/g, '[redacted credential]').replace(/\bBearer\s+[A-Za-z0-9._~+\/-]{12,}/gi, '[redacted credential]').replace(/\/(?:Users|home|Volumes|private|tmp|var)\/[^\s\n"'<>]+/g, '[local file]').replace(/[A-Za-z]:\\(?:[^\s\n"'<>]+\\)*[^\s\n"'<>]*/g, '[local file]');
}
function prefixBytes(value, maximum) {
  let result = '', used = 0;
  for (const character of value) { const length = Buffer.byteLength(character); if (used + length > maximum) break; result += character; used += length; }
  return result;
}
function modelTask(task) {
  const result = structuredClone(task);
  if (bytes({ delegation: result }) <= 5000) return result;
  for (const field of ['text', 'error']) {
    if (bytes({ delegation: result }) <= 5000 || !result.result?.[field]) continue;
    const characters = [...result.result[field]]; result.result[field] = ''; result.result.truncated = true;
    let low = 0, high = characters.length;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2); result.result[field] = characters.slice(0, middle).join('');
      if (bytes({ delegation: result }) <= 5000) low = middle; else high = middle - 1;
    }
    result.result[field] = characters.slice(0, low).join('');
  }
  // Artifact references remain available from full task inspection if a dense
  // metadata envelope alone exceeds the model's tool-result budget.
  while (bytes({ delegation: result }) > 5000 && result.result?.artifacts?.length) {
    result.result.artifacts.pop(); result.result.omitted_artifacts = (result.result.omitted_artifacts || 0) + 1;
  }
  return result;
}

/** Account-owned collaboration. Host transport borrows only the enrolling
 * interactive session; no credential is given to an Agent or task payload. */
export class AgentCollaboration {
  constructor({ store, agents, config = {}, runs = null, now = () => Date.now() }) {
    Object.assign(this, { store, agents, config, runs, now });
    store.db.exec(`CREATE TABLE IF NOT EXISTS collaboration_hosts (
      id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),session_hash TEXT NOT NULL,
      name TEXT NOT NULL,agents TEXT NOT NULL,last_seen_at INTEGER NOT NULL,revoked INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS agent_delegations (
      id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),agent_id TEXT NOT NULL,
      parent_run_id TEXT NOT NULL,session_hash TEXT NOT NULL,target_id TEXT NOT NULL,target TEXT NOT NULL,
      prompt TEXT NOT NULL,sources TEXT NOT NULL,status TEXT NOT NULL,child_run_id TEXT,lease_id TEXT,
      result TEXT,outcome_hash TEXT,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,deadline_at INTEGER NOT NULL,resumed INTEGER NOT NULL DEFAULT 0,
      stop_requested INTEGER NOT NULL DEFAULT 0,stop_acknowledged INTEGER NOT NULL DEFAULT 0);
      CREATE INDEX IF NOT EXISTS collaboration_tasks_owner ON agent_delegations(user_id,status);
      CREATE INDEX IF NOT EXISTS collaboration_tasks_parent ON agent_delegations(parent_run_id);`);
    const columns = new Set(store.db.prepare('PRAGMA table_info(agent_delegations)').all().map(item => item.name));
    if(!store.db.prepare('PRAGMA table_info(collaboration_hosts)').all().some(item=>item.name==='installation_id'))store.db.exec('ALTER TABLE collaboration_hosts ADD COLUMN installation_id TEXT');
    if(!store.db.prepare('PRAGMA table_info(collaboration_hosts)').all().some(item=>item.name==='capability_catalog'))store.db.exec('ALTER TABLE collaboration_hosts ADD COLUMN capability_catalog TEXT');
    for (const column of ['stop_requested', 'stop_acknowledged']) if (!columns.has(column)) store.db.exec(`ALTER TABLE agent_delegations ADD COLUMN ${column} INTEGER NOT NULL DEFAULT 0`);
    // An earlier build could already have resumed the parent while its Mac was
    // still executing. Restore only unacknowledged, unconfirmed claimed work.
    store.db.prepare("UPDATE agent_delegations SET stop_requested=1 WHERE status='uncertain' AND lease_id IS NOT NULL AND outcome_hash IS NULL AND stop_acknowledged=0 AND json_extract(target,'$.kind')='host'").run();
  }
  setRuns(runs) { this.runs = runs; }
  start() {
    if (this.timer) return;
    this.timer = setInterval(() => { try { this.reconcile(); } catch { /* Durable state is retried without logging task content. */ } }, 500);
    this.timer.unref();
  }
  close() { clearInterval(this.timer); this.timer = null; }
  stamp() { return new Date(this.now()).toISOString(); }
  session(user, hash) {
    if (typeof hash !== 'string' || !this.store.db.prepare("SELECT 1 FROM sessions WHERE user_id=? AND hash=? AND kind='session' AND expires_at>?").get(user, hash, this.stamp())) fail(401, 'agent_session_expired', 'Sign in again before using Agent collaboration.');
  }
  host(user, sessionHash, hostID, {allowRevoked=false}={}) {
    validateID(hostID);
    const row = this.store.db.prepare('SELECT * FROM collaboration_hosts WHERE id=? AND user_id=?').get(hostID, user);
    if (!row) fail(404, 'not_found', 'This Mac is not registered in this account.');
    this.session(user, sessionHash);
    if (row.session_hash !== sessionHash) fail(403, 'host_session_mismatch', 'This Mac belongs to another sign-in. Register a new Mac binding.');
    if (row.revoked && !allowRevoked) fail(403, 'host_revoked', 'This Mac binding was explicitly revoked. Stop its active work before reconnecting deliberately.');
    return row;
  }
  contacts(value) {
    if (!Array.isArray(value) || value.length > 12) fail(400, 'invalid_host_agents', 'Register at most twelve local Agents.');
    const seen = new Set();
    return value.map(item => {
      if (!object(item) || Object.keys(item).some(key => !['id', 'name', 'kind', 'revision', 'enabled', 'busy', 'ready','chat_ready','settings'].includes(key)) || item.kind!==undefined&&!['pi','codex','claude'].includes(item.kind) || !Number.isSafeInteger(item.revision) || item.revision < 1 || typeof item.enabled !== 'boolean' || typeof item.busy !== 'boolean' || item.ready !== undefined && typeof item.ready !== 'boolean' || item.chat_ready!==undefined&&typeof item.chat_ready!=='boolean') fail(400, 'invalid_host_agents', 'Local Agents need an exact identity, revision and availability.');
      validateID(item.id); if (seen.has(item.id)) fail(400, 'invalid_host_agents', 'Local Agent identities must be unique.'); seen.add(item.id);
      return { id: item.id, name: safeText(text(item.name, 120, 'Agent name')), ...(item.kind?{kind:item.kind}:{}), revision: item.revision, enabled: item.enabled, busy: item.busy, ready: item.ready !== false,chat_ready:item.chat_ready===undefined?item.ready!==false:item.chat_ready, ...(item.settings?{settings:safeRemoteSettings(item.settings)}:{}) };
    });
  }
  hostView(row) {
    let active = false; try { this.session(row.user_id, row.session_hash); active = true; } catch { /* Expired bindings are offline. */ }
    return { id: row.id, name: row.name, status: !row.revoked && active && this.now() - row.last_seen_at <= HOST_TTL ? 'online' : 'offline', last_seen_at: new Date(row.last_seen_at).toISOString(), agents: JSON.parse(row.agents) };
  }
  registerHost(user, sessionHash, input) {
    this.session(user, sessionHash);
    if (!object(input) || Object.keys(input).some(key => !['host_id', 'installation_id', 'name', 'agents','capability_catalog'].includes(key))) fail(400, 'invalid_host', 'Register an explicit Mac identity and its local Agents.');
    const installation=validateID(input.installation_id||input.host_id);
    validateID(input.host_id); const name = safeText(text(input.name, 120, 'Mac name')), contacts = this.contacts(input.agents);
    const previous = this.store.db.prepare('SELECT * FROM collaboration_hosts WHERE id=?').get(input.host_id);
    if (previous && previous.user_id !== user) fail(404, 'not_found', 'This Mac identity is unavailable.');
    if (previous?.revoked) fail(403, 'host_revoked', 'This Mac binding was explicitly revoked. Re-enable hosting deliberately before registering another binding.');
    if (previous && previous.session_hash !== sessionHash) fail(403, 'host_session_mismatch', 'Register a new Mac identity for this sign-in.');
    const catalog=input.capability_catalog===undefined?previous?.capability_catalog??null:JSON.stringify(hostCapabilityCatalog(input.capability_catalog,previous?.capability_catalog?JSON.parse(previous.capability_catalog):undefined));
    // A new sign-in replaces only this installation's transport lease. Contact
    // identity and conversation history remain stable within the same account.
    this.store.db.prepare('UPDATE collaboration_hosts SET revoked=1 WHERE user_id=? AND installation_id=? AND id<>?').run(user,installation,input.host_id);
    this.store.db.prepare('INSERT INTO collaboration_hosts(id,user_id,session_hash,name,agents,last_seen_at,revoked) VALUES(?,?,?,?,?,?,0) ON CONFLICT(id) DO UPDATE SET name=excluded.name,agents=excluded.agents,last_seen_at=excluded.last_seen_at,revoked=0').run(input.host_id, user, sessionHash, name, JSON.stringify(contacts), this.now());
    this.store.db.prepare('UPDATE collaboration_hosts SET installation_id=?,capability_catalog=? WHERE id=?').run(installation,catalog,input.host_id);
    return { host: this.hostView(this.host(user, sessionHash, input.host_id)) };
  }
  heartbeatHost(user, sessionHash, hostID, payload = {}) {
    const row = this.host(user, sessionHash, hostID);
    if (!object(payload) || Object.keys(payload).some(key => !['agents','capability_catalog'].includes(key))) fail(400, 'invalid_host', 'Use a bounded Mac heartbeat.');
    const contacts = payload.agents === undefined ? JSON.parse(row.agents) : this.contacts(payload.agents);
    const catalog=payload.capability_catalog===undefined?row.capability_catalog:JSON.stringify(hostCapabilityCatalog(payload.capability_catalog,row.capability_catalog?JSON.parse(row.capability_catalog):undefined));
    this.store.db.prepare('UPDATE collaboration_hosts SET agents=?,last_seen_at=?,capability_catalog=? WHERE id=? AND user_id=?').run(JSON.stringify(contacts),this.now(),catalog,hostID,user);
    this.reconcile();
    const cancel_task_ids = this.store.db.prepare("SELECT t.id FROM agent_delegations t JOIN collaboration_hosts h ON h.id=json_extract(t.target,'$.host_id') WHERE t.user_id=? AND COALESCE(h.installation_id,h.id)=? AND (t.status='cancel_requested' OR t.stop_requested=1)").all(user, this.installation(user,hostID)).map(item => item.id);
    return { host: this.hostView(this.host(user, sessionHash, hostID)), cancel_task_ids };
  }
  revokeHost(user, sessionHash, hostID) {
    this.host(user, sessionHash, hostID,{allowRevoked:true});
    this.store.db.prepare('UPDATE collaboration_hosts SET revoked=1 WHERE id=? AND user_id=?').run(hostID, user);
    this.reconcile(); return { ok: true };
  }
  list(user, originAgent = 'tormie') {
    const configured = !!(this.config.ai?.enabled && this.config.ai?.key && this.config.ai?.base_url && this.config.ai?.model);
    const cloud = this.agents.list(user).filter(item => item.id !== originAgent).map(item => {
      const busy = !!this.store.db.prepare("SELECT 1 FROM runs WHERE user_id=? AND json_extract(input,'$.agent_id')=? AND status IN ('pending','running','awaiting_approval','waiting_for_agent')").get(user, item.id);
      return { id: 'cloud:' + item.id, agent_id: item.id, name: item.name, location: 'account', revision: this.agents.snapshot(user, item.id).space_version, status: configured ? busy ? 'busy' : 'available' : 'unavailable' };
    });
    const local = this.store.db.prepare('SELECT * FROM collaboration_hosts WHERE user_id=? AND revoked=0 ORDER BY name,id').all(user).flatMap(row => {
      const host = this.hostView(row);
      return host.agents.map(item => {
        const id = `host:${row.id}:${item.id}`, busy = item.busy || this.remoteChat?.hasHostWork(user,row.id) || this.remoteSettings?.hasHostWork(user,row.id) || this.hostWork(user,row.id);
        const status=!item.enabled?'paused':host.status!=='online'?'offline':item.ready===false?'unavailable':busy?'busy':'online',chatReady=item.ready!==false&&item.chat_ready!==false;
        return { id, agent_id: item.id, name: item.name, kind:item.kind||'pi', location: 'mac', host_id: row.id, installation_id:row.installation_id||row.id, host_name: row.name, revision: item.revision, last_seen_at: host.last_seen_at, status,chat_ready:chatReady,chat_status:['online','busy'].includes(status)&&!chatReady?'unavailable':status,capabilities:{delegation:(item.kind||'pi')==='pi'&&item.ready!==false,remote_chat:chatReady} };
      });
    });
    return [...cloud, ...local];
  }
  hostCapabilities(user) {
    const installations=new Set(),result=[];
    for(const row of this.store.db.prepare('SELECT * FROM collaboration_hosts WHERE user_id=? ORDER BY revoked,last_seen_at DESC,rowid DESC').all(user)){
      const installation=row.installation_id||row.id;if(installations.has(installation))continue;installations.add(installation);
      if(!row.capability_catalog)continue;
      const host=this.hostView(row);
      result.push(...hostCapabilityDescriptors({user,installation,host,hostStatus:host.status,catalog:JSON.parse(row.capability_catalog)}));
    }
    return result;
  }
  listAgents(user, originAgent = 'tormie') { return this.list(user, originAgent).filter(item=>item.location!=='mac'||item.kind==='pi'); }
  installation(user,id){const row=this.store.db.prepare('SELECT installation_id FROM collaboration_hosts WHERE user_id=? AND id=?').get(user,id);return row?.installation_id||id;}
  hostWork(user,id){return !!this.store.db.prepare("SELECT 1 FROM agent_delegations t JOIN collaboration_hosts h ON h.id=json_extract(t.target,'$.host_id') WHERE t.user_id=? AND COALESCE(h.installation_id,h.id)=? AND (t.status IN ('queued','running','cancel_requested') OR t.stop_requested=1)").get(user,this.installation(user,id));}
  searchTools(user, agent, query, limit = 5) {
    this.agents.resolve(user, agent);
    const intent = String(query).trim().toLowerCase();
    const preferred = agentToolDefinitions.find(tool => tool.name === intent)?.name ??
      agentDiscoveryIntents.find(([, pattern]) => pattern.test(intent))?.[0];
    const words = /\bagents?\b/u.test(intent) ? intent.match(/[a-z0-9]{3,}/gu) ?? [] : [];
    return agentToolDefinitions.map(item => ({ item, preferred: item.name === preferred,
      score: words.filter(word => `${item.name} ${item.description}`.toLowerCase().includes(word)).length }))
      .filter(item => item.preferred || item.score).sort((a, b) => Number(b.preferred) - Number(a.preferred) || b.score - a.score)
      .slice(0, Math.max(1, Math.min(5, limit))).map(({ item }) => ({ ...item, function_name: item.name, connection_id: AGENT_CONNECTION_ID, service: 'Your Agents', generation: 1, schema_hash: digest(item.inputSchema) }));
  }
  toolPolicy(user, agent, name) {
    this.agents.resolve(user, agent); const item = agentToolDefinitions.find(tool => tool.name === name);
    if (!item) fail(404, 'unknown_agent_tool', 'This Agent tool is unavailable.');
    return { enabled: true, auto_approved: ['tormie_agents_list', 'tormie_agent_task_status'].includes(name), generation: 1, schema_hash: digest(item.inputSchema) };
  }
  ownedTask(user, id) {
    validateID(id); const row = this.store.db.prepare('SELECT * FROM agent_delegations WHERE id=? AND user_id=?').get(id, user);
    if (!row) fail(404, 'not_found', 'Delegation not found in this account.'); return row;
  }
  getTask(user, id) {
    const row = this.ownedTask(user, id);
    let status = row.status, result = row.result ? JSON.parse(row.result) : undefined;
    if (status === 'complete') {
      try { this.validateTask(row, { allowStoppedParent: true }); }
      catch { status = 'uncertain'; result = { status, error: 'This result is no longer reusable because its source or account authority changed.' }; }
    }
    return { id: row.id, target_id: row.target_id, status, created_at: row.created_at, updated_at: row.updated_at, deadline_at: new Date(row.deadline_at).toISOString(), ...(row.child_run_id ? { child_run_id: row.child_run_id } : {}), ...(result ? { result } : {}) };
  }
  parent(user, id, sessionHash) {
    validateID(id); this.session(user, sessionHash);
    const row = this.store.db.prepare('SELECT * FROM runs WHERE user_id=? AND id=?').get(user, id);
    if (!row) fail(404, 'not_found', 'The originating request is unavailable.');
    const input = JSON.parse(row.input);
    if (row.kind !== 'conversation') fail(403, 'delegation_depth_exceeded', 'A delegated Agent cannot delegate again.');
    if (input.tool_session_hash !== sessionHash || input.tools_authorized !== true) fail(403, 'delegation_session_mismatch', 'This request was not authorized for Agent tools by this sign-in.');
    return { row, input };
  }
  selectedSources(user, refs, input) {
    if (!Array.isArray(refs) || refs.length > 20) fail(400, 'invalid_agent_arguments', 'Select at most twenty exact source versions.');
    const result = refs.map(ref => {
      if (!object(ref) || Object.keys(ref).some(key => !['record_id', 'version', 'coordinate', 'source_hash', 'quote'].includes(key)) || !Number.isInteger(ref.version) || ref.version < 1) fail(400, 'delegation_source_denied', 'Delegate only exact sources from this request.');
      const admitted = (input.sources || []).find(source => source.record_id === ref.record_id && source.version === ref.version && (source.coordinate || 'original_text') === (ref.coordinate || 'original_text'));
      if (!admitted || ref.source_hash !== undefined && ref.source_hash !== admitted.source_hash || ref.quote !== undefined && (typeof ref.quote !== 'string' || !admitted.quote.includes(ref.quote))) fail(403, 'delegation_source_denied', 'This source or quote is outside the originating request.');
      return { record_id: admitted.record_id, version: admitted.version, source_hash: admitted.source_hash, quote: ref.quote ?? admitted.quote, coordinate: admitted.coordinate || 'original_text' };
    });
    if (bytes(result) > 24000) fail(413, 'delegation_source_budget', 'Use shorter selected source excerpts.');
    this.validateSources(user, result); return result;
  }
  validateSources(user, sources) {
    try {
      const current = this.store.validateSources(user, sources);
      if (current.some((ref, index) => ref.source_hash !== sources[index].source_hash || ref.version !== sources[index].version || ref.quote !== sources[index].quote)) throw new Error('changed');
    } catch { fail(409, 'delegation_source_unavailable', 'A delegated source version is no longer available.'); }
  }
  target(user, id, originAgent) {
    if (typeof id !== 'string') fail(400, 'invalid_agent_target', 'Select an exact Agent target.');
    if (id.startsWith('cloud:')) {
      const agent = this.agents.resolve(user, id.slice(6));
      if (agent.id === originAgent) fail(400, 'delegation_self_target', 'Choose another Agent for delegation.');
      if (!this.config.ai?.enabled || !this.config.ai?.key || !this.config.ai?.base_url || !this.config.ai?.model) fail(409, 'agent_unavailable', 'The account model is unavailable.');
      return { kind: 'cloud', agent_id: agent.id, revision: this.agents.snapshot(user, agent.id).space_version };
    }
    const match = /^host:([^:]+):([^:]+)$/.exec(id); if (!match) fail(400, 'invalid_agent_target', 'Select an exact cloud or Mac Agent target.');
    validateID(match[1]); validateID(match[2]);
    const host = this.store.db.prepare('SELECT * FROM collaboration_hosts WHERE user_id=? AND id=? AND revoked=0').get(user, match[1]);
    if (!host) fail(404, 'not_found', 'This Mac Agent is unavailable.');
    const contact = JSON.parse(host.agents).find(item => item.id === match[2]);
    if (!contact || !contact.enabled || contact.ready === false || this.hostView(host).status !== 'online') fail(409, 'agent_unavailable', 'This Mac Agent is offline, paused or unavailable.');
    if(this.remoteChat?.hasHostWork(user,host.id))fail(409,'host_busy','This Mac is finishing a direct conversation.');
    if(contact.kind&&contact.kind!=='pi')fail(409,'agent_unavailable','This local Agent supports direct shared conversations.');
    return { kind: 'host', host_id: host.id, agent_id: contact.id, revision: contact.revision };
  }
  async invokeTool({ user, agent = 'tormie', name, arguments: args = {}, key, runId, session_hash, approved = false, signal }) {
    this.session(user, session_hash); this.toolPolicy(user, agent, name); signal?.throwIfAborted();
    if (!object(args) || bytes(args) > 32768) fail(400, 'invalid_agent_arguments', 'Use bounded Agent tool arguments.');
    const allowed = name === 'tormie_agents_list' ? [] : name === 'tormie_agent_delegate' ? ['target_id', 'prompt', 'sources'] : ['task_id'];
    if (Object.keys(args).some(field => !allowed.includes(field))) fail(400, 'invalid_agent_arguments', 'Use only the supported Agent tool arguments.');
    if (name === 'tormie_agents_list') return { agents: this.listAgents(user, agent) };
    if (name === 'tormie_agent_task_status') {
      const task = this.ownedTask(user, args.task_id); if (task.agent_id !== agent) fail(404, 'not_found', 'Delegation not found for this Agent.');
      this.reconcile(); return { delegation: modelTask(this.getTask(user, task.id)) };
    }
    if (approved !== true) fail(403, 'agent_approval_required', 'Review this exact Agent action before allowing it.');
    if (name === 'tormie_agent_task_cancel') {
      const task = this.ownedTask(user, args.task_id); if (task.agent_id !== agent) fail(404, 'not_found', 'Delegation not found for this Agent.');
      const prior = this.store.lookupReceipt(user, 'agent-task:cancel', key, args);
      if (prior) return { delegation: modelTask(this.getTask(user, task.id)) };
      this.store.receipt(user, 'agent-task:cancel', key, args, () => { this.cancelTask(task, false); return { id: task.id }; });
      this.stopChild(this.ownedTask(user, task.id)); this.reconcile(); return { delegation: modelTask(this.getTask(user, task.id)) };
    }
    const parent = this.parent(user, runId, session_hash);
    if ((parent.input.agent_id || 'tormie') !== agent) fail(403, 'delegation_agent_mismatch', 'The originating request belongs to another Agent.');
    const receiptInput = { run_id: runId, agent_id: agent, ...args };
    const prior = this.store.lookupReceipt(user, 'agent-task:delegate', key, receiptInput);
    if (prior) return { delegation: modelTask(this.getTask(user, prior.id)), pending: !terminal.has(this.ownedTask(user, prior.id).status) };
    if (parent.row.status !== 'running') fail(409, 'delegation_parent_inactive', 'The originating request is no longer running.');
    text(args.prompt, 8000, 'delegation prompt'); const sources = this.selectedSources(user, args.sources, parent.input), target = this.target(user, args.target_id, agent);
    const accepted = this.store.receipt(user, 'agent-task:delegate', key, receiptInput, () => {
      if (this.store.db.prepare("SELECT count(*) n FROM agent_delegations WHERE user_id=? AND (status IN ('queued','running','cancel_requested') OR stop_requested=1)").get(user).n >= 4) fail(429, 'delegation_limit', 'Wait for an existing delegation before starting another.');
      const id = randomUUID(), stamp = this.stamp(); let child = null;
      if (target.kind === 'cloud') {
        if (!this.runs) fail(409, 'agent_unavailable', 'The account Agent runner is unavailable.');
        child = this.runs.insert(user, { kind: 'delegation', task_id: id, task_title: 'Delegated task', task_prompt: args.prompt, sources, agent_id: target.agent_id, include_space: true, space_sources_authorized: false });
      }
      const failed = child?.status === 'failed';
      this.store.db.prepare('INSERT INTO agent_delegations(id,user_id,agent_id,parent_run_id,session_hash,target_id,target,prompt,sources,status,child_run_id,result,created_at,updated_at,deadline_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id, user, agent, runId, session_hash, args.target_id, JSON.stringify(target), args.prompt, JSON.stringify(sources), failed ? 'failed' : child ? 'running' : 'queued', child?.id || null, failed ? JSON.stringify({ status: 'failed', error: 'The target Agent could not start this task.' }) : null, stamp, stamp, this.now() + TASK_TTL);
      return { id };
    });
    this.runs?.wake(); return { delegation: this.getTask(user, accepted.id), pending: true };
  }
  validateTask(row, { allowStoppedParent = false } = {}) {
    this.session(row.user_id, row.session_hash);
    const parent = this.store.db.prepare('SELECT * FROM runs WHERE user_id=? AND id=?').get(row.user_id, row.parent_run_id);
    if (!parent || (!allowStoppedParent && !['running', 'waiting_for_agent', 'pending'].includes(parent.status))) fail(409, 'delegation_parent_inactive', 'The originating request is no longer active.');
    const input = JSON.parse(parent.input);
    this.store.privacy?.requireRun(row.user_id,input);
    if (input.tool_session_hash !== row.session_hash || input.tools_authorized !== true) fail(403, 'delegation_session_mismatch', 'The originating request authority changed.');
    this.validateSources(row.user_id, JSON.parse(row.sources));
    const target = JSON.parse(row.target);
    if (target.kind === 'host') {
      const host = this.store.db.prepare('SELECT * FROM collaboration_hosts WHERE user_id=? AND id=? AND revoked=0').get(row.user_id, target.host_id);
      if (!host) fail(409, 'delegation_target_changed', 'The target Mac was disconnected.');
      this.session(row.user_id, host.session_hash);
      const contact = JSON.parse(host.agents).find(item => item.id === target.agent_id);
      if (!contact || !contact.enabled || contact.revision !== target.revision) fail(409, 'delegation_target_changed', 'The target Agent setup changed.');
    } else {
      this.agents.resolve(row.user_id, target.agent_id);
      if (this.agents.snapshot(row.user_id, target.agent_id).space_version !== target.revision) fail(409, 'delegation_target_changed', 'The target Agent setup changed.');
    }
    return parent;
  }
  claimTask(user, sessionHash, hostID) {
    this.host(user, sessionHash, hostID); this.reconcile();
    if(this.remoteChat?.hasHostWork(user,hostID)||this.remoteSettings?.hasHostWork(user,hostID)||this.store.db.prepare("SELECT 1 FROM agent_delegations t JOIN collaboration_hosts h ON h.id=json_extract(t.target,'$.host_id') WHERE t.user_id=? AND COALESCE(h.installation_id,h.id)=? AND (t.status IN ('running','cancel_requested') OR t.stop_requested=1)").get(user,this.installation(user,hostID)))return {task:null};
    const host = this.host(user, sessionHash, hostID);
    if (this.hostView(host).status !== 'online') fail(409, 'host_offline', 'Refresh this Mac connection before receiving work.');
    return this.store.transaction(() => {
      const rows = this.store.db.prepare("SELECT * FROM agent_delegations WHERE user_id=? AND json_extract(target,'$.host_id')=? AND status='queued' ORDER BY created_at,id").all(user, hostID);
      for (const row of rows) {
        const target = JSON.parse(row.target), contact = JSON.parse(host.agents).find(item => item.id === target.agent_id);
        if (!contact || contact.busy || contact.ready === false || this.store.db.prepare("SELECT 1 FROM agent_delegations WHERE user_id=? AND target_id=? AND (status IN ('running','cancel_requested') OR stop_requested=1)").get(user, row.target_id)) continue;
        this.validateTask(row); const lease = randomUUID();
        this.store.db.prepare("UPDATE agent_delegations SET status='running',lease_id=?,updated_at=? WHERE id=? AND status='queued'").run(lease, this.stamp(), row.id);
        return { task: { id: row.id, target_id: row.target_id, local_agent_id: target.agent_id, agent_revision: target.revision, prompt: row.prompt, sources: JSON.parse(row.sources), lease_id: lease, deadline_at: new Date(row.deadline_at).toISOString() } };
      }
      return { task: null };
    });
  }
  outcome(payload) {
    if (!object(payload) || Object.keys(payload).some(key => !['lease_id', 'status', 'text', 'error', 'artifacts'].includes(key)) || !['complete', 'failed', 'cancelled', 'uncertain'].includes(payload.status)) fail(400, 'invalid_agent_outcome', 'Return a confirmed, bounded Agent outcome.');
    const result = { status: payload.status };
    if (payload.status === 'complete') result.text = prefixBytes(safeText(text(payload.text, 16000, 'confirmed result')), 16000);
    if (payload.error !== undefined) result.error = safeText(text(payload.error, 1000, 'error', true));
    if (payload.artifacts !== undefined) {
      if (!Array.isArray(payload.artifacts) || payload.artifacts.length > 10) fail(400, 'invalid_agent_outcome', 'Return at most ten artifact references.');
      result.artifacts = payload.artifacts.map(item => {
        if (!object(item) || Object.keys(item).some(key => !['id', 'name', 'size', 'sha256'].includes(key)) || !Number.isSafeInteger(item.size) || item.size < 0 || typeof item.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(item.sha256) || typeof item.name !== 'string' || /[\\/\0]/.test(item.name) || Buffer.byteLength(item.name) > 160) fail(400, 'invalid_agent_outcome', 'Artifact references may contain only an ID, filename, size and hash.');
        return { id: validateID(item.id), name: safeText(item.name), size: item.size, sha256: item.sha256.toLowerCase() };
      });
    }
    return result;
  }
  completeTask(user, sessionHash, hostID, taskID, payload) {
    this.host(user, sessionHash, hostID); let row = this.ownedTask(user, taskID);const target = JSON.parse(row.target);
    if (target.kind !== 'host' || this.installation(user,target.host_id)!==this.installation(user,hostID)) fail(404, 'not_found', 'This task is not assigned to this Mac.');
    if(target.host_id!==hostID){this.reconcile();row=this.ownedTask(user,taskID);}
    if (!object(payload) || payload.lease_id !== row.lease_id || !row.lease_id) fail(409, 'task_lease_mismatch', 'This task belongs to another execution lease.');
    if (row.stop_requested || row.stop_acknowledged) {
      if (!terminal.has(payload.status)) fail(400, 'invalid_agent_outcome', 'A stop acknowledgement must confirm a terminal execution state.');
      if (!row.stop_acknowledged) {
        // A stopped execution does not restore revoked source/session authority.
        // Inspect only its terminal state; never parse or persist late text,
        // artifacts or errors from the invalidated execution.
        const status = terminal.has(row.status) ? row.status : payload.status === 'cancelled' ? 'cancelled' : 'uncertain';
        const result = terminal.has(row.status) ? row.result : JSON.stringify({ status, error: status === 'cancelled' ? 'The Mac confirmed cancellation.' : 'The Mac stopped after cancellation was requested. Inspect its local outcome before trying again.' });
        this.store.db.prepare('UPDATE agent_delegations SET stop_requested=0,stop_acknowledged=1,status=?,result=?,updated_at=? WHERE id=? AND user_id=?').run(status, result, this.stamp(), taskID, user);
        this.reconcile();
      }
      return this.getTask(user, taskID);
    }
    const result = this.outcome(payload), hash = digest(payload);
    if (row.outcome_hash) {
      if (row.outcome_hash !== hash) fail(409, 'task_outcome_conflict', 'This task already has a different confirmed outcome.');
      return this.getTask(user, taskID);
    }
    if (terminal.has(row.status)) fail(409, 'task_outcome_closed', 'This task no longer accepts an outcome.');
    if (this.now() > row.deadline_at) fail(409, 'task_outcome_expired', 'This task expired before its outcome was confirmed.');
    const parent = this.store.db.prepare('SELECT status FROM runs WHERE user_id=? AND id=?').get(user, row.parent_run_id);
    if (payload.status !== 'cancelled' || row.status !== 'cancel_requested') this.validateTask(row);
    else if (!parent || parent.status !== 'cancelled') this.validateTask(row, { allowStoppedParent: true });
    this.store.db.prepare('UPDATE agent_delegations SET status=?,result=?,outcome_hash=?,updated_at=? WHERE id=? AND user_id=?').run(payload.status, JSON.stringify(result), hash, this.stamp(), taskID, user);
    this.reconcile(); return this.getTask(user, taskID);
  }
  change(row, status, error) {
    const stop = row.lease_id && !row.outcome_hash && !row.stop_acknowledged && JSON.parse(row.target).kind === 'host' && ['uncertain', 'cancel_requested'].includes(status) ? 1 : 0;
    this.store.db.prepare('UPDATE agent_delegations SET status=?,result=?,stop_requested=MAX(stop_requested,?),updated_at=? WHERE id=? AND user_id=?').run(status, JSON.stringify({ status, error }), stop, this.stamp(), row.id, row.user_id);
  }
  cancelTask(row, parentGone) {
    if (terminal.has(row.status)) return;
    this.change(row, row.status === 'queued' ? 'cancelled' : 'cancel_requested', parentGone ? 'The originating request stopped.' : 'Cancellation was requested.');
  }
  stopChild(row) {
    if (row.child_run_id && row.status === 'cancel_requested') this.runs?.cancel(row.user_id, row.child_run_id);
  }
  resumeParent(row) {
    if (row.resumed || !terminal.has(row.status)) return false;
    return this.store.transaction(() => {
      const current = this.ownedTask(row.user_id, row.id);
      if (current.resumed) return false;
      const parent = this.store.db.prepare('SELECT * FROM runs WHERE user_id=? AND id=?').get(row.user_id, row.parent_run_id);
      if (!parent || parent.status !== 'waiting_for_agent') return false;
      const input = JSON.parse(parent.input), request = input.tool_state?.requests?.find(item => item.delegation_id === row.id && item.status === 'waiting_for_agent');
      if (!request) return false;
      try { this.session(row.user_id, row.session_hash); }
      catch {
        request.status = 'cancelled'; request.error = 'The sign-in authorizing this delegation expired.';
        this.store.db.prepare("UPDATE runs SET status='cancelled',lease=NULL,input=?,updated_at=? WHERE id=? AND status='waiting_for_agent'").run(JSON.stringify(input), this.stamp(), parent.id);
        this.store.db.prepare('UPDATE agent_delegations SET resumed=1 WHERE id=?').run(row.id); return false;
      }
      const result = modelTask(this.getTask(row.user_id, row.id));
      request.status = row.status === 'complete' ? 'complete' : 'failed';
      request.result = { delegation: result };
      if (row.status !== 'complete') request.error = result.result?.error || 'The delegated Agent did not complete this task.';
      input.tool_state.turns.push({ role: 'tool', tool_call_id: request.call_id, content: JSON.stringify({ external_data: true, service: 'Your Agents', tool: request.tool, status: request.status, result: request.result }) });
      input.tool_state.resume = true;
      this.store.db.prepare("UPDATE runs SET status='pending',lease=NULL,input=?,error=NULL,updated_at=? WHERE id=? AND user_id=? AND status='waiting_for_agent'").run(JSON.stringify(input), this.stamp(), parent.id, row.user_id);
      this.store.db.prepare('UPDATE agent_delegations SET resumed=1 WHERE id=?').run(row.id);
      this.store.event(row.user_id, 'run', parent.id, this.runs?.get(row.user_id, parent.id) || { id: parent.id, status: 'pending' }); return true;
    });
  }
  reconcile() {
    let resumed = false;
    const rows = this.store.db.prepare('SELECT * FROM agent_delegations WHERE resumed=0 ORDER BY created_at,id').all();
    for (let row of rows) {
      const parent = this.store.db.prepare('SELECT status FROM runs WHERE user_id=? AND id=?').get(row.user_id, row.parent_run_id);
      if (live.has(row.status)) {
        if (!parent || ['cancelled', 'failed', 'complete'].includes(parent.status)) { this.cancelTask(row, true); row = this.ownedTask(row.user_id, row.id); }
        let invalid;
        if (live.has(row.status)) {
          try { this.validateTask(row, { allowStoppedParent: row.status === 'cancel_requested' }); } catch (error) { invalid = error; }
          if (invalid || this.now() > row.deadline_at) {
            this.change(row, row.status === 'queued' ? 'failed' : 'uncertain', invalid ? 'The requesting sign-in, selected source or target setup is no longer valid.' : row.status === 'queued' ? 'The Mac did not receive this task before it expired.' : 'The Agent outcome was not confirmed before this task expired. Inspect it before trying again.');
            if (row.child_run_id) this.runs?.cancel(row.user_id, row.child_run_id);
          }
        }
        row = this.ownedTask(row.user_id, row.id); this.stopChild(row);
        if (row.child_run_id && live.has(row.status)) {
          const child = this.store.db.prepare('SELECT * FROM runs WHERE id=? AND user_id=?').get(row.child_run_id, row.user_id);
          if (!child) this.change(row, 'uncertain', 'The delegated run is unavailable.');
          else if (terminal.has(child.status)) {
            const result = child.status === 'complete' && child.partial_text?.trim() ? { status: 'complete', text: prefixBytes(safeText(child.partial_text), 16000) } : { status: child.status === 'cancelled' ? 'cancelled' : 'failed', error: 'The delegated account Agent did not complete this task.' };
            this.store.db.prepare('UPDATE agent_delegations SET status=?,result=?,updated_at=? WHERE id=?').run(result.status, JSON.stringify(result), this.stamp(), row.id);
          }
        }
      }
      row = this.ownedTask(row.user_id, row.id);
      if (terminal.has(row.status) && (!parent || ['cancelled', 'failed', 'complete'].includes(parent.status))) {
        this.store.db.prepare('UPDATE agent_delegations SET resumed=1 WHERE id=?').run(row.id);
        continue;
      }
      if (terminal.has(row.status) && row.status === 'complete') {
        try { this.validateTask(row); } catch { this.change(row, 'uncertain', 'The result could not be reused because its account authority, sources or target changed.'); row = this.ownedTask(row.user_id, row.id); }
      }
      resumed = this.resumeParent(row) || resumed;
    }
    if (resumed) this.runs?.wake(); return { resumed };
  }
}
