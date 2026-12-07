import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';

const idPattern = /^[A-Za-z0-9_-]{1,100}$/u;
const uuidPattern = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/iu;
const hash = value => createHash('sha256').update(value).digest('hex');
const proposalKey = id => 'a2a-note:' + hash(id);
const readSkill = {
  id: 'tormie_recent_notes', name: 'Review notes', description: 'Summarize authorized Tormie notes and cite their original versions.',
  tags: ['notes', 'read-only'], examples: ['What did I write down recently?'],
};
const writeSkill = {
  id: 'tormie_note_actions', name: 'Propose a note save', description: 'Prepare new text or an exact-version replacement for the owner to review in Tormie.',
  tags: ['notes', 'approval'], examples: ['/tormie create\nText to save', '/tormie update <record ID> <version>\nReplacement text'],
};

export class A2AError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
  }
}

export function parseNoteCommand(text) {
  if (!/^\/tormie(?:\s|$)/u.test(text)) return null;
  const split = text.indexOf('\n');
  const command = split === -1 ? text : text.slice(0, split).trimEnd();
  const body = split === -1 ? '' : text.slice(split + 1);
  if (!body.trim() || Buffer.byteLength(body) > 16 * 1024) throw new A2AError(400, 'invalid_note_text');
  if (command === '/tormie create') return { action: 'create', text: body };
  const update = /^\/tormie update ([a-f0-9-]+) ([1-9]\d*)$/u.exec(command);
  const version = Number(update?.[2]);
  if (update && uuidPattern.test(update[1]) && Number.isSafeInteger(version)) {
    return { action: 'update', record_id: update[1], expected_version: version, text: body };
  }
  throw new A2AError(400, 'invalid_note_command');
}

async function readMessage(request) {
  if (!/^application\/json(?:;|$)/u.test(request.headers['content-type'] || '')) throw new A2AError(415, 'json_required');
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 256_000) throw new A2AError(413, 'message_too_large');
    chunks.push(chunk);
  }
  let message;
  try { ({ message } = JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
  catch { throw new A2AError(400, 'invalid_message'); }
  const raw = message?.parts?.length === 1 ? message.parts[0]?.text : null;
  if (message?.role !== 'ROLE_USER' || typeof message.messageId !== 'string' || !idPattern.test(message.messageId) || typeof raw !== 'string') {
    throw new A2AError(400, 'invalid_message');
  }
  let text = raw;
  if (raw.trimStart().startsWith('{')) {
    try { text = JSON.parse(raw).request; }
    catch { throw new A2AError(400, 'invalid_message'); }
  }
  if (typeof text !== 'string' || !text.trim()) throw new A2AError(400, 'invalid_message');
  const command = parseNoteCommand(text);
  if (!command && text.length > 3_000) throw new A2AError(400, 'invalid_question');
  return { id: message.messageId, text, command };
}

function json(response, status, value) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  response.end(JSON.stringify(value));
}

const textPart = text => ({ text });
const dataPart = data => ({ data, mediaType: 'application/json' });

function task(id, state, { display, result } = {}) {
  const status = { state: 'TASK_STATE_' + state, timestamp: new Date().toISOString() };
  if (display) status.message = { role: 'ROLE_AGENT', messageId: randomUUID(), taskId: id, contextId: id, parts: display };
  return { id, contextId: id, status, ...(result ? { artifacts: [{ artifactId: id, name: 'Tormie', parts: result }] } : {}) };
}

function citedText(message, appOrigin) {
  const references = Array.isArray(message.citation_sources) ? message.citation_sources : (message.sources ?? []);
  const keys = new Set(references.map(source => [source?.record_id, source?.version, source?.coordinate || 'original_text'].join('/')));
  return message.text.replace(/\[([^\]\n]+)\]\(#tormie-source\/([a-f\d-]+)\/([1-9]\d*)\/(original_text|derived_transcript)\)/giu,
    (_match, label, id, version, coordinate) => keys.has([id, version, coordinate].join('/')) && uuidPattern.test(id)
      ? `[${label}](${appOrigin}/?record=${id}&version=${version})` : label);
}

function noteTask(taskId, proposal, request, origin, appOrigin) {
  if (request?.id !== proposal.remote_id || request.action !== proposal.action) throw new A2AError(502, 'invalid_note_request');
  if (request.status === 'awaiting_review') {
    const reviewUrl = origin + '/api/v1/note-action-requests/' + request.id + '/review';
    if (request.review_url !== reviewUrl) throw new A2AError(502, 'invalid_review_url');
    return task(taskId, 'INPUT_REQUIRED', { display: [
      textPart('请在 Tormie 审阅并确认笔记。'), dataPart({ type: 'tormie.note-review', version: 1, action: proposal.action, requestId: request.id, url: reviewUrl }),
    ] });
  }
  if (request.status === 'saved') {
    const { record_id: id, version } = request.result || {};
    if (!uuidPattern.test(id) || !Number.isSafeInteger(version) || version !== proposal.expected_version + 1 ||
      (proposal.action === 'update' && id !== proposal.record_id)) throw new A2AError(502, 'invalid_note_receipt');
    const url = appOrigin + '/?record=' + id + '&version=' + version;
    return task(taskId, 'COMPLETED', { result: [
      textPart('已保存到 Tormie。'), dataPart({ type: 'tormie.note-saved', version: 1, action: proposal.action, requestId: request.id, recordId: id, recordVersion: version, url }),
    ] });
  }
  if (['declined', 'expired', 'revoked'].includes(request.status)) {
    return task(taskId, 'REJECTED', { display: [textPart('本次笔记请求已结束。')] });
  }
  throw new A2AError(502, 'invalid_note_status');
}

const needsNotes = text => /(?:笔记|最近记录|记录了|日志|\bnotes?\b|\bjournal\b)/iu.test(text)
  && !/(?:不用|不要|无需|别).{0,12}(?:查看|读取|查找|搜索|检索).{0,12}(?:笔记|记录)|(?:do not|don't).{0,24}(?:search|read|access).{0,18}notes/iu.test(text);

export function createTormieA2A({ origin, appOrigin, reviewOrigin = origin, localToken, conversationId, canPropose, api, database, profile }) {
  database.exec(`CREATE TABLE IF NOT EXISTS a2a_tasks (
    id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, action TEXT NOT NULL, remote_id TEXT,
    record_id TEXT, expected_version INTEGER NOT NULL, terminal_error TEXT
  ) STRICT`);
  const secret = Buffer.from(hash('Bearer ' + localToken), 'hex');
  const read = database.prepare('SELECT * FROM a2a_tasks WHERE id=?');
  const save = database.prepare('INSERT INTO a2a_tasks(id,fingerprint,action,remote_id,record_id,expected_version) VALUES(?,?,?,?,?,?)');
  const saveRemote = database.prepare('UPDATE a2a_tasks SET remote_id=? WHERE id=? AND remote_id IS NULL');
  const saveTerminal = database.prepare('UPDATE a2a_tasks SET terminal_error=? WHERE id=?');
  function terminal(id, code) {
    if (code === 'grant_unavailable') return task(id, 'FAILED', { display: [textPart('Tormie 授权已失效，无法核查这次笔记的保存结果。')] });
    return task(id, 'REJECTED', { display: [textPart('Tormie 未受理这次笔记请求。请检查原文版本或授权。')] });
  }
  const inflight = new Map();

  function card(extended, info = {}) {
    return {
      name: info.name || 'Tormie', description: info.tagline || readSkill.description,
      version: '1.0.0', provider: { organization: 'Tormie', url: 'https://tormie.com/' },
      supportedInterfaces: [{ url: origin + '/a2a', protocolBinding: 'HTTP+JSON', protocolVersion: '1.0' }],
      capabilities: { streaming: false, pushNotifications: false, extendedAgentCard: true },
      securitySchemes: { bearer: { httpAuthSecurityScheme: { scheme: 'Bearer' } } },
      securityRequirements: [{ schemes: { bearer: { list: [] } } }],
      defaultInputModes: ['text/plain'], defaultOutputModes: ['text/plain', 'application/json'],
      skills: extended && canPropose ? [readSkill, writeSkill] : [readSkill],
      ...(info.runtime ? { agentInfo: info.runtime } : {}),
    };
  }

  async function admit({ id, text, command }) {
    const fingerprint = hash(text);
    const stored = read.get(id);
    const active = inflight.get(id);
    if ((stored ?? active)?.fingerprint && (stored ?? active).fingerprint !== fingerprint) throw new A2AError(409, 'message_id_conflict');
    if (stored?.remote_id || stored?.terminal_error) return;
    if (active) return active.promise;
    const promise = (async () => {
      if (command) {
        if (!stored) save.run(id, fingerprint, command.action, null, command.record_id || null, command.expected_version || 0);
        if (!canPropose) {
          saveTerminal.run('grant_unavailable', id);
          return;
        }
        try {
          const { request } = await api('/note-action-requests', { body: command, key: proposalKey(id) });
          if (!uuidPattern.test(request?.id) || request.action !== command.action) throw new A2AError(502, 'invalid_note_request');
          saveRemote.run(request.id, id);
        } catch (error) {
          if (!(error instanceof A2AError)) throw error;
          if (error.status === 401 || error.status === 403) saveTerminal.run('grant_unavailable', id);
          else if ([400, 404, 409, 410, 413, 422, 429].includes(error.status)) saveTerminal.run('proposal_rejected', id);
          else throw error;
        }
        return;
      }
      const research = needsNotes(text);
      const { run } = await api('/agent/run', { key: 'a2a-chat:' + hash(id), readTools: research, body: {
        text: text.trim(), conversation_id: conversationId, agent_id: 'tormie', sources: [], note_research: research,
        builtin_tools_only: true, allow_reaction: false,
      } });
      if (!uuidPattern.test(run?.id)) throw new A2AError(502, 'invalid_tormie_run');
      save.run(id, fingerprint, 'chat', run.id, null, 0);
    })();
    inflight.set(id, { fingerprint, promise });
    try { await promise; } finally { inflight.delete(id); }
  }

  async function readTask(id, saved) {
    if (saved.action !== 'chat') {
      if (saved.terminal_error) return terminal(id, saved.terminal_error);
      const path = saved.remote_id ? '/note-action-requests/' + saved.remote_id
        : '/note-action-requests/by-key?key=' + encodeURIComponent(proposalKey(id));
      let request;
      try { ({ request } = await api(path)); }
      catch (error) {
        if (!(error instanceof A2AError) || ![401, 403].includes(error.status)) throw error;
        saveTerminal.run('grant_unavailable', id);
        return terminal(id, 'grant_unavailable');
      }
      if (!saved.remote_id) {
        if (!uuidPattern.test(request?.id) || request.action !== saved.action) throw new A2AError(502, 'invalid_note_request');
        saveRemote.run(request.id, id);
        saved = read.get(id);
      }
      return noteTask(id, saved, request, reviewOrigin, appOrigin);
    }
    const { run } = await api('/runs/' + saved.remote_id);
    if (run?.id !== saved.remote_id || run.conversation_id !== conversationId || run.agent_id !== 'tormie') throw new A2AError(502, 'invalid_tormie_run');
    if (run.status === 'pending') return task(id, 'SUBMITTED');
    if (run.status === 'running') return task(id, 'WORKING');
    if (run.status === 'cancelled') return task(id, 'CANCELED');
    if (run.status === 'awaiting_approval' || run.status === 'waiting_for_agent') return task(id, 'INPUT_REQUIRED');
    if (run.status !== 'complete' || !uuidPattern.test(run.message_id)) return task(id, 'FAILED');
    const { messages } = await api('/messages?conversation_id=' + conversationId + '&around=' + run.message_id + '&limit=3');
    const message = messages?.find(item => item.id === run.message_id && item.role === 'assistant');
    if (message?.evidence_withheld || typeof message?.text !== 'string' || !message.text.trim()) return task(id, 'FAILED');
    return task(id, 'COMPLETED', { result: [textPart(citedText(message, appOrigin))] });
  }

  return async (request, response) => {
    try {
      if (request.headers.origin) throw new A2AError(403, 'invalid_origin');
      if (request.method === 'GET' && request.url === '/.well-known/agent-card.json') return json(response, 200, card(false));
      const received = Buffer.from(hash(request.headers.authorization || ''), 'hex');
      if (!timingSafeEqual(secret, received)) throw new A2AError(401, 'authentication_required');
      if (request.method === 'GET' && request.url === '/a2a/extendedAgentCard') return json(response, 200, card(true, await profile?.()));
      if (request.method === 'POST' && request.url === '/a2a/message:send') {
        const message = await readMessage(request);
        await admit(message);
        return json(response, 200, { task: task(message.id, 'SUBMITTED') });
      }
      const id = /^\/a2a\/tasks\/([A-Za-z0-9_-]{1,100})$/u.exec(request.url)?.[1];
      const saved = request.method === 'GET' && id ? read.get(id) : null;
      if (!saved) throw new A2AError(404, 'task_not_found');
      return json(response, 200, await readTask(id, saved));
    } catch (error) {
      const status = error instanceof A2AError ? error.status : 502;
      const code = error instanceof A2AError ? error.message : 'tormie_unreachable';
      if (!response.headersSent && !response.destroyed) json(response, status, { error: { code: status, message: code } });
    }
  };
}
