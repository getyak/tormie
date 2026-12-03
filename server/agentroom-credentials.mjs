import { fail, sha } from './store.mjs';
import { NOTE_PROPOSAL_SCOPE } from './external-note-actions.mjs';

export const AGENTROOM_SCOPE = 'agentroom:connector';
const effectiveScopes = ['agent:run', 'messages:read', 'messages:write', 'records:read', 'space:read', NOTE_PROPOSAL_SCOPE];
const createFields = new Set(['purpose', 'name', 'expires_in_days']);
const messageFields = new Set(['conversation_id', 'agent_id', 'text', 'sources', 'note_research', 'builtin_tools_only', 'allow_reaction']);
const noteRequest = /^\/note-action-requests\/(?:[a-f0-9-]{36}|by-key)$/u;
const run = /^\/runs\/[a-f0-9-]{36}$/u;

function denied() {
  fail(403, 'agentroom_scope_denied', 'This credential can only use its dedicated Tormie conversation and reviewed note requests.');
}

export class AgentRoomCredentials {
  constructor(store, agents) {
    this.store = store;
    this.agents = agents;
    store.db.exec(`CREATE TABLE IF NOT EXISTS agentroom_credentials (
      session_hash TEXT PRIMARY KEY REFERENCES sessions(hash) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id), conversation_id TEXT NOT NULL
    );`);
  }

  create(user, input) {
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    const days = input.expires_in_days ?? 30;
    if (Object.keys(input).some(key => !createFields.has(key)) || !name || name.length > 100 ||
      !Number.isInteger(days) || days < 1 || days > 30) {
      fail(400, 'invalid_agentroom_credential', 'Name the connector and choose an expiry of up to 30 days.');
    }
    return this.store.transaction(() => {
      const conversation = this.agents.contexts.topic(user, 'tormie', { title: 'AgentRoom' });
      const token = this.store.issueSession(user, { kind: 'api', name, days, scopes: [AGENTROOM_SCOPE] });
      this.store.db.prepare('INSERT INTO agentroom_credentials VALUES(?,?,?)').run(sha(token.token), user, conversation.id);
      return { ...token, conversation_id: conversation.id };
    });
  }

  binding(session) {
    if (session?.kind !== 'api' || !session.scopes.includes(AGENTROOM_SCOPE)) return null;
    const binding = this.store.db.prepare('SELECT conversation_id FROM agentroom_credentials WHERE session_hash=? AND user_id=?')
      .get(session.hash, session.user_id);
    if (!binding || session.scopes.length !== 1) denied();
    return binding;
  }

  authority(session, binding) {
    return binding ? { ...session, scopes: effectiveScopes } : session;
  }

  route(binding, request, path, url) {
    if (!binding) return;
    if (!request.headers.authorization?.startsWith('Bearer ') || request.headers['x-tormie-user-id'] === undefined) denied();
    const method = request.method;
    if (method === 'POST' && ['/agent/run', '/note-action-requests'].includes(path)) return;
    if (method === 'GET' && (['/auth/session', '/config', '/agentroom/profile'].includes(path) || run.test(path) || noteRequest.test(path))) return;
    if (method === 'GET' && path === '/messages' && url.searchParams.getAll('conversation_id').length === 1 &&
      url.searchParams.get('conversation_id') === binding.conversation_id) return;
    denied();
  }

  runInput(binding, input, request) {
    if (!binding) return;
    if (Object.keys(input).some(key => !messageFields.has(key)) || input.conversation_id !== binding.conversation_id ||
      input.agent_id !== 'tormie' || input.builtin_tools_only !== true || input.allow_reaction !== false ||
      (input.sources !== undefined && (!Array.isArray(input.sources) || input.sources.length)) ||
      ![undefined, 'read'].includes(request.headers['x-tormie-chat-tools'])) denied();
  }

  readRun(binding, row) {
    if (binding && row.conversation_id !== binding.conversation_id) denied();
  }
}


export function activeAgentRoomToolActor(store, user, hash, conversation) {
  return !!store.db.prepare(`SELECT 1 FROM agentroom_credentials c JOIN sessions s ON s.hash=c.session_hash AND s.user_id=c.user_id
    WHERE c.user_id=? AND c.session_hash=? AND c.conversation_id=? AND s.kind='api' AND s.scopes=? AND s.expires_at>?`)
    .get(user, hash, conversation, JSON.stringify([AGENTROOM_SCOPE]), new Date().toISOString());
}
