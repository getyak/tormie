import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import { Fault, fail } from './store.mjs';
import { runDsh } from './dsh-runtime.mjs';

const digest = text => createHash('sha256').update(text).digest('hex');
const now = () => new Date().toISOString();
const deadline = 30_000;
const day = 24 * 60 * 60 * 1000;
const lifetime = 30 * day;
const dailyTaskLimit = 120;
const active = new Set(['TASK_STATE_SUBMITTED', 'TASK_STATE_WORKING']);
const poses = new Set(['idle', 'wave', 'rest', 'thinking']);
const skill = {
  id: 'notes.count', name: 'Count notes',
  description: 'Count all notes outside the Trash without reading note contents.',
  tags: ['notes', 'read-only', 'statistics'],
  examples: ['How many notes do I have?', '我有多少个笔记'],
};
const isObject = value => value && typeof value === 'object' && !Array.isArray(value);
const boundedText = (value, limit) => typeof value === 'string' && value.trim() && Buffer.byteLength(value) <= limit;
const inChinese = text => /\p{Script=Han}/u.test(text);
const copy = {
  en: {
    reading: 'Checking the Tormie workspace note count.',
    writing: 'The note count is verified. DeepSeek is writing the sourced answer.',
    failed: 'The note count answer could not be verified.',
    stopped: 'Task canceled.',
    unsupported: 'This Agent connection supports counting notes outside the Trash.',
    instruction: 'Write one short English sentence using digits.',
  },
  zh: {
    reading: '正在查询 Tormie 的账户笔记总数。',
    writing: '已核对笔记总数，DeepSeek 正在生成带来源的回答。',
    failed: '这次笔记统计的回答未能核验。',
    stopped: '任务已取消。',
    unsupported: '此 Agent 连接支持查询未放入废纸篓的笔记总数。',
    instruction: '用简体中文写一句话，并用阿拉伯数字。',
  },
};
const countQuestions = [
  /^(?:请问|请|帮我|告诉我)?\s*(?:我(?:的工作区|的账号)?\s*)?(?:一共|总共)?(?:有)?(?:多少|几个|几条|几篇)(?:个|条|篇)?(?:笔记|记录)[?？。]?$/u,
  /^(?:请问|请|帮我|告诉我)?\s*(?:我的|工作区的|账户里的)?(?:笔记|记录)(?:一共|总共|总数|数)?(?:有|是)?(?:多少|几个|几条|几篇)[?？。]?$/u,
  /^(?:please )?(?:how many notes (?:do I have|are (?:there |in my workspace)|are there in my workspace)|(?:count|show) (?:all |my |my active )?notes|(?:total |active )?note count)[?.!]?$/iu,
];

export const isA2APublicPath = path => path === '/.well-known/agent-card.json' || path === '/a2a' || path.startsWith('/a2a/');
const cardURL = origin => origin + '/.well-known/agent-card.json';
const grantView = (row, agent) => ({ id: row.id, agent_id: row.agent_id, agent_name: agent, name: row.name,
  created_at: row.created_at, expires_at: row.expires_at });

function sendJSON(response, status, value, content = 'application/a2a+json') {
  response.writeHead(status, { 'Content-Type': content, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
  response.end(JSON.stringify(value));
}
function problem(response, error) {
  const known = error instanceof Fault;
  const status = known ? error.status : 500;
  if (status === 401) response.setHeader('WWW-Authenticate', 'Bearer');
  sendJSON(response, status, {
    type: known ? 'https://a2a-protocol.org/errors/' + error.code : 'about:blank',
    title: known ? error.message : 'The A2A request could not be completed.',
    status, ...(error.code === 'version-not-supported' ? { supportedVersions: ['1.0'] } : {}),
  }, 'application/problem+json');
}
async function readJSON(request) {
  if (!/^application\/(?:a2a\+)?json\b/i.test(request.headers['content-type'] || ''))
    fail(415, 'invalid-request', 'Send an A2A JSON request.');
  const parts = [];
  let length = 0;
  for await (const part of request) {
    length += part.length;
    if (length > 48_000) fail(413, 'invalid-request', 'The A2A request exceeds its byte limit.');
    parts.push(part);
  }
  try {
    const value = JSON.parse(Buffer.concat(parts).toString('utf8'));
    if (isObject(value)) return value;
  } catch { /* Report an invalid object below. */ }
  fail(400, 'invalid-request', 'The A2A request must be a JSON object.');
}
function requestText(part) {
  if (!isObject(part) || !boundedText(part.text, 42_000) ||
      Object.keys(part).some(key => !['text', 'mediaType', 'metadata'].includes(key)))
    fail(400, 'invalid-request', 'Supply one plain-text part.');
  let text = part.text.trim();
  // AgentRoom's direct chat uses a JSON text envelope. Its attachments,
  // context and memory fields remain outside this statistics capability.
  if (text.startsWith('{')) {
    try { text = JSON.parse(text).request; }
    catch { fail(400, 'invalid-request', 'The message envelope is not valid JSON.'); }
  }
  if (!boundedText(text, 400)) fail(400, 'invalid-request', 'Supply a short note-count question.');
  return text.trim();
}

async function summarize({ config, fetchImpl, stats, language, signal, authorize }) {
  const instruction = copy[language].instruction;
  const context = [
    { role: 'system', content: 'Explain an already verified number of notes outside the Trash. ' +
      'Use only the number supplied. Keep it unchanged. Write plain text with no links, lists, markup or extra facts.' },
    { role: 'user', content: instruction + ' Verified note count: ' + stats.total + '.' },
  ];
  authorize();
  if (config.ai.dsh) {
    const result = await runDsh({ runtime: config.ai.dsh, context, model: config.ai.model, tools: [], authorize, signal,
      inputBudget: 4000, maxTokens: 300, maxRequests: 2,
      dispatch: (body, requestSignal) => fetchImpl('https://api.deepseek.com/anthropic/v1/messages', {
        method: 'POST', redirect: 'error', signal: requestSignal,
        headers: { 'x-api-key': config.ai.key, 'anthropic-version': '2023-06-01', 'Content-Type': 'application/json', Accept: 'text/event-stream' },
        body: JSON.stringify(body),
      }),
    });
    return result.text;
  }
  const provider = new URL(config.ai.base_url.replace(/\/$/, '') + '/chat/completions');
  const response = await fetchImpl(provider.href, { method: 'POST', redirect: 'error', signal,
    headers: { Authorization: 'Bearer ' + config.ai.key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: config.ai.model, messages: context, max_tokens: 300, stream: false }),
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new Error('Model request failed');
  }
  const reader = response.body.getReader();
  const pieces = [];
  let size = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.byteLength;
      if (size > 64_000) throw new Error('Model result exceeded its byte budget');
      pieces.push(next.value);
    }
  } finally { await reader.cancel().catch(() => {}); }
  const result = JSON.parse(Buffer.concat(pieces).toString('utf8'));
  return result.choices?.[0]?.message?.content;
}

export class A2AGateway {
  constructor({ store, agents, config, privacy, fetchImpl, readStats = user => store.shareStats(user) }) {
    Object.assign(this, { store, agents, config, privacy, fetchImpl, readStats });
    this.jobs = new Map();
    this.avatars = new Map();
    store.db.exec(`
      CREATE TABLE IF NOT EXISTS a2a_grants (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        agent_id TEXT NOT NULL, name TEXT NOT NULL, token_hash TEXT UNIQUE NOT NULL,
        created_at TEXT NOT NULL, expires_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS a2a_grants_user ON a2a_grants(user_id, expires_at);
      CREATE TABLE IF NOT EXISTS a2a_tasks (
        id TEXT PRIMARY KEY, grant_id TEXT NOT NULL REFERENCES a2a_grants(id) ON DELETE CASCADE,
        message_id TEXT NOT NULL, payload_hash TEXT NOT NULL, language TEXT NOT NULL,
        state TEXT NOT NULL, stage TEXT NOT NULL, updated_at TEXT NOT NULL, artifact TEXT,
        UNIQUE (grant_id, message_id)
      );
      CREATE INDEX IF NOT EXISTS a2a_tasks_state ON a2a_tasks(state);
      CREATE TABLE IF NOT EXISTS a2a_usage (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        window_at INTEGER NOT NULL, admitted INTEGER NOT NULL
      );
    `);
    store.db.prepare('DELETE FROM a2a_grants WHERE expires_at<=?').run(now());
    store.db.prepare("UPDATE a2a_tasks SET state='TASK_STATE_FAILED', stage='failed', updated_at=? WHERE state IN ('TASK_STATE_SUBMITTED','TASK_STATE_WORKING')").run(now());
  }

  grants(user, origin) {
    const rows = this.store.db.prepare('SELECT * FROM a2a_grants WHERE user_id=? AND expires_at>? ORDER BY created_at DESC').all(user, now());
    return { grants: rows.map(row => grantView(row, this.profile(row).name)), agent_card_url: cardURL(origin) };
  }

  issue(user, input, idempotencyKey, origin) {
    if (!isObject(input) || typeof input.agent_id !== 'string' ||
        (input.name !== undefined && !boundedText(input.name, 100)))
      fail(400, 'invalid_a2a_grant', 'Choose an Agent and a short name for this connection.');
    const agent = this.agents.serviceAgent(user, input.agent_id);
    const name = input.name?.trim() || 'AgentRoom';
    let token = null;
    const grant = this.store.receipt(user, 'a2a:authorize', idempotencyKey, { agent_id: agent.id, name }, () => {
      if (this.store.db.prepare('SELECT count(*) AS total FROM a2a_grants WHERE user_id=? AND expires_at>?').get(user, now()).total >= 24)
        fail(409, 'a2a_grant_limit', 'Revoke an unused Agent connection before creating another.');
      this.store.db.prepare('DELETE FROM a2a_grants WHERE user_id=? AND expires_at<=?').run(user, now());
      // A later replay receives the saved metadata; the secret exists only in
      // the first response and as a digest in the owning grant row.
      token = 'tma_' + randomBytes(32).toString('base64url');
      const row = { id: randomUUID(), user_id: user, agent_id: agent.id, name, created_at: now(),
        expires_at: new Date(Date.now() + lifetime).toISOString() };
      this.store.db.prepare('INSERT INTO a2a_grants VALUES(?,?,?,?,?,?,?)')
        .run(row.id, user, agent.id, name, digest(token), row.created_at, row.expires_at);
      return grantView(row, agent.name);
    });
    return { grant, token, agent_card_url: cardURL(origin) };
  }

  revoke(user, id) {
    const result = this.store.db.prepare('DELETE FROM a2a_grants WHERE id=? AND user_id=?').run(id, user);
    if (!result.changes) fail(404, 'not_found', 'Agent connection not found.');
    for (const job of this.jobs.values()) if (job.grantId === id) job.controller.abort();
    return { ok: true };
  }

  profile(grant) {
    return this.agents.readSpace(grant.user_id, grant.agent_id).profile;
  }

  card(origin, grant = null) {
    const profile = grant ? this.profile(grant) : null;
    return {
      name: profile?.name || 'Tormie',
      description: profile?.tagline || 'Connect an authorized Tormie Agent to your workspace.',
      iconUrl: origin + (profile ? '/a2a/avatar' : '/a2a/brand-avatar'),
      provider: { organization: 'Tormie', url: 'https://tormie.com' },
      version: '1.0.0', capabilities: { extendedAgentCard: true },
      supportedInterfaces: [{ url: origin + '/a2a', protocolBinding: 'HTTP+JSON', protocolVersion: '1.0' }],
      securitySchemes: { connection: { httpAuthSecurityScheme: { scheme: 'bearer' } } },
      securityRequirements: [{ schemes: { connection: { list: [] } } }],
      defaultInputModes: ['text/plain'], defaultOutputModes: ['text/plain', 'application/json'],
      skills: [skill],
    };
  }

  authorize(request) {
    const token = /^Bearer (tma_[A-Za-z0-9_-]{43})$/.exec(request.headers.authorization || '')?.[1];
    const grant = token && this.store.db.prepare('SELECT * FROM a2a_grants WHERE token_hash=? AND expires_at>?').get(digest(token), now());
    if (!grant) fail(401, 'unauthorized', 'Connect an authorized Tormie Agent.');
    this.privacy.assertOpen(grant.user_id);
    return grant;
  }

  async avatar(response, grant) {
    const configured = grant ? this.profile(grant).pose : 'idle';
    const pose = poses.has(configured) ? configured : 'idle';
    if (!this.avatars.has(pose)) {
      const bytes = await readFile(new URL('../design/assets/tormie/' + pose + '.png', import.meta.url));
      this.avatars.set(pose, await sharp(bytes).resize(128, 128, { fit: 'contain', background: '#ffffff00' }).png({ palette: true }).toBuffer());
    }
    if (grant) this.assertCurrent(grant);
    response.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
    response.end(this.avatars.get(pose));
  }

  assertCurrent(grant) {
    if (!this.store.db.prepare('SELECT 1 FROM a2a_grants WHERE id=? AND expires_at>?').get(grant.id, now()))
      fail(401, 'unauthorized', 'The Agent connection expired or was revoked.');
    this.privacy.assertOpen(grant.user_id);
  }

  snapshot(task) {
    const text = copy[task.language][task.stage];
    const status = { state: task.state, timestamp: task.updated_at,
      ...(text ? { message: { messageId: task.id + ':' + task.stage, contextId: task.id, taskId: task.id,
        role: 'ROLE_AGENT', parts: [{ text }] } } : {}) };
    return { id: task.id, contextId: task.id, status, ...(task.artifact ? { artifacts: [JSON.parse(task.artifact)] } : {}) };
  }

  owned(grant, id) {
    const task = this.store.db.prepare('SELECT * FROM a2a_tasks WHERE id=? AND grant_id=?').get(id, grant.id);
    if (!task) fail(404, 'task-not-found', 'Task not found.');
    return task;
  }

  update(id, state, stage, artifact = null) {
    this.store.db.prepare("UPDATE a2a_tasks SET state=?, stage=?, updated_at=?, artifact=? WHERE id=? AND state IN ('TASK_STATE_SUBMITTED','TASK_STATE_WORKING')")
      .run(state, stage, now(), artifact ? JSON.stringify(artifact) : null, id);
  }

  start(grant, input, origin) {
    const message = input.message;
    if (!isObject(message) || message.role !== 'ROLE_USER' || !boundedText(message.messageId, 160) ||
        !Array.isArray(message.parts) || message.parts.length !== 1 || message.taskId || message.contextId || input.tenant)
      fail(400, 'invalid-request', 'Send a new note-count task in one text part.');
    const text = requestText(message.parts[0]);
    const fingerprint = digest(text);
    const old = this.store.db.prepare('SELECT * FROM a2a_tasks WHERE grant_id=? AND message_id=?').get(grant.id, message.messageId);
    if (old) {
      if (old.payload_hash !== fingerprint) fail(409, 'idempotency-conflict', 'Message ID already used for another request.');
      return old.id;
    }
    this.privacy.require(grant.user_id, 'ai_processing');
    const id = randomUUID();
    const language = inChinese(text) ? 'zh' : 'en';
    const supported = countQuestions.some(pattern => pattern.test(text));
    this.store.transaction(() => {
      const stamp = Date.now();
      const usage = this.store.db.prepare('SELECT window_at,admitted FROM a2a_usage WHERE user_id=?').get(grant.user_id);
      const currentWindow = usage && usage.window_at > stamp - day;
      if (currentWindow && usage.admitted >= dailyTaskLimit)
        fail(429, 'rate-limit', 'This workspace has reached its daily Agent task limit.');
      const { total } = this.store.db.prepare(`
        SELECT count(*) AS total FROM a2a_tasks t JOIN a2a_grants g ON g.id=t.grant_id
        WHERE g.user_id=? AND t.state IN ('TASK_STATE_SUBMITTED','TASK_STATE_WORKING')
      `).get(grant.user_id);
      if (this.jobs.size >= 8 || total >= 2) fail(429, 'rate-limit', 'This Agent has too many active requests.');
      this.store.db.prepare(`
        INSERT INTO a2a_usage (user_id,window_at,admitted) VALUES (?,?,?)
        ON CONFLICT(user_id) DO UPDATE SET window_at=excluded.window_at, admitted=excluded.admitted
      `).run(grant.user_id, currentWindow ? usage.window_at : stamp, currentWindow ? usage.admitted + 1 : 1);
      this.store.db.prepare('INSERT INTO a2a_tasks (id,grant_id,message_id,payload_hash,language,state,stage,updated_at) VALUES(?,?,?,?,?,?,?,?)')
        .run(id, grant.id, message.messageId, fingerprint, language,
          supported ? 'TASK_STATE_SUBMITTED' : 'TASK_STATE_REJECTED', supported ? 'reading' : 'unsupported', now());
    });
    if (supported) {
      const controller = new AbortController();
      const job = { userId: grant.user_id, grantId: grant.id, controller, work: this.perform({ id, origin, grant, language, controller }) };
      this.jobs.set(id, job);
      job.work.finally(() => this.jobs.delete(id)).catch(() => {});
    }
    return id;
  }

  async perform({ id, origin, grant, language, controller }) {
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(deadline)]);
    const authorize = () => {
      signal.throwIfAborted();
      this.assertCurrent(grant);
      this.privacy.require(grant.user_id, 'ai_processing');
      if (!active.has(this.owned(grant, id).state)) throw new Error('The task is no longer active.');
    };
    try {
      authorize();
      this.update(id, 'TASK_STATE_WORKING', 'reading');
      const stats = await this.readStats(grant.user_id, { signal });
      authorize();
      if (!Number.isSafeInteger(stats?.total) || stats.total < 0 || !Number.isFinite(Date.parse(stats.as_of)))
        throw new Error('The note totals could not be verified.');
      this.update(id, 'TASK_STATE_WORKING', 'writing');
      const summary = await summarize({ config: this.config, fetchImpl: this.fetchImpl, stats, language, signal, authorize });
      authorize();
      if (!boundedText(summary, 600) || /[<>\[\]*`\r\n]|https?:/iu.test(summary)) throw new Error('Unsafe summary');
      const numbers = summary.match(/[0-9][\d,，]*/g) || [];
      if (numbers.length !== 1 || numbers[0].replace(/[,，]/g, '') !== String(stats.total)) throw new Error('Wrong note count');
      const source = new URL(stats.source_origin || origin);
      if (source.origin !== origin && source.protocol !== 'https:') throw new Error('Unverified statistics origin');
      const citation = { label: 'Tormie note statistics', url: source.origin + '/api/v1/records/share-stats' };
      const structured = { type: 'tormie.note-count', version: 1, count: stats.total, asOf: stats.as_of,
        scope: 'active_notes', citation };
      const plain = summary.trim() + '\n\n[' + citation.label + '](' + citation.url + ') · ' + stats.as_of;
      this.update(id, 'TASK_STATE_COMPLETED', 'done', { artifactId: id, name: 'Note statistics',
        parts: [{ text: plain }, { mediaType: 'application/json', data: structured }] });
    } catch {
      if (!controller.signal.aborted) this.update(id, 'TASK_STATE_FAILED', 'failed');
    }
  }

  async handle(request, response, url) {
    try {
      const { pathname, origin } = url;
      const method = request.method;
      if (pathname === '/.well-known/agent-card.json' && method === 'GET')
        return sendJSON(response, 200, this.card(origin), 'application/json');
      if (pathname === '/a2a/brand-avatar' && method === 'GET') return await this.avatar(response);
      const grant = this.authorize(request);
      const version = request.headers['a2a-version'] ?? url.searchParams.get('A2A-Version');
      if (version && version !== '1.0') fail(400, 'version-not-supported', 'Use A2A version 1.0.');
      if (pathname === '/a2a/extendedAgentCard' && method === 'GET') return sendJSON(response, 200, this.card(origin, grant));
      if (pathname === '/a2a/avatar' && method === 'GET') return await this.avatar(response, grant);
      if (pathname === '/a2a/message:send' && method === 'POST') {
        const input = await readJSON(request);
        this.assertCurrent(grant);
        const id = this.start(grant, input, origin);
        if (input.configuration?.returnImmediately !== true) await this.jobs.get(id)?.work;
        this.assertCurrent(grant);
        return sendJSON(response, 200, { task: this.snapshot(this.owned(grant, id)) });
      }
      const match = /^\/a2a\/tasks\/([0-9a-f-]{36})(:cancel)?$/i.exec(pathname);
      if (match && method === 'GET' && !match[2]) return sendJSON(response, 200, this.snapshot(this.owned(grant, match[1])));
      if (match && method === 'POST' && match[2]) {
        const task = this.owned(grant, match[1]);
        if (!active.has(task.state)) fail(409, 'task-not-cancelable', 'This task has already ended.');
        this.update(task.id, 'TASK_STATE_CANCELED', 'stopped');
        this.jobs.get(task.id)?.controller.abort();
        return sendJSON(response, 200, this.snapshot(this.owned(grant, task.id)));
      }
      fail(404, 'not-found', 'A2A operation not found.');
    } catch (error) {
      if (!response.headersSent) problem(response, error);
      else response.destroy();
    }
  }

  hasActive(user) {
    return [...this.jobs.values()].some(job => job.userId === user);
  }

  cancelUser(user) {
    for (const [id, job] of this.jobs) if (job.userId === user) {
      this.update(id, 'TASK_STATE_CANCELED', 'stopped');
      job.controller.abort();
    }
  }

  async close() {
    for (const job of this.jobs.values()) job.controller.abort();
    await Promise.allSettled([...this.jobs.values()].map(job => job.work));
  }
}
