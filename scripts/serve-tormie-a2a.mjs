import { createServer } from 'node:http';
import { open } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { A2AError, createTormieA2A } from '../packages/a2a/agentroom.mjs';

function exactOrigin(value) {
  const url = new URL(value);
  if (url.origin !== value || (url.protocol !== 'https:' &&
    (url.protocol !== 'http:' || !['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)))) {
    throw new Error('Configure an HTTPS or loopback origin without a path.');
  }
  return url.origin;
}

async function readSettings(path) {
  const file = await open(path, 'r');
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.uid !== process.getuid() || (stat.mode & 0o077) || stat.size > 8192) {
      throw new Error('The settings must be an owner-only regular file.');
    }
    return JSON.parse(await file.readFile({ encoding: 'utf8' }));
  } finally { await file.close(); }
}

async function start() {
  if (process.argv.length !== 3) throw new Error('Pass the absolute path of a private A2A settings file.');
  const settings = await readSettings(process.argv[2]);
  const upstream = exactOrigin(settings.api_origin);
  const origin = exactOrigin(settings.gateway_origin);
  const appOrigin = exactOrigin(settings.app_origin);
  const port = settings.listen_port;
  const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/iu;
  if (!uuid.test(settings.user_id) || (settings.conversation_id !== undefined && !uuid.test(settings.conversation_id)) || !/^tmk_[\w-]{43}$/u.test(settings.api_token)
    || !/^[\w-]{43,128}$/u.test(settings.connector_token) || !Number.isSafeInteger(port) || port < 1 || port > 65535
    || typeof settings.database !== 'string' || !settings.database.startsWith('/')) {
    throw new Error('The connector settings have invalid identifiers or credentials.');
  }

  async function api(route, { body, key, readTools } = {}) {
    const result = await fetch(upstream + '/api/v1' + route, {
      method: body === undefined ? 'GET' : 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000),
      headers: {
        Accept: 'application/json', Authorization: 'Bearer ' + settings.api_token, 'X-Tormie-User-ID': settings.user_id,
        ...(key ? { 'Idempotency-Key': key } : {}), ...(readTools ? { 'X-Tormie-Chat-Tools': 'read' } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const data = await result.json().catch(() => null);
    if (result.ok && data) return data;
    const code = data?.error?.code;
    throw new A2AError(result.ok ? 502 : result.status,
      typeof code === 'string' && /^[a-z0-9_]{1,80}$/u.test(code) ? code : 'tormie_api_error');
  }

  const [auth, { capabilities }] = await Promise.all([api('/auth/session'), api('/config')]);
  const scopes = auth.token?.scopes ?? [];
  const scopedConnector = scopes.length === 1 && scopes[0] === 'agentroom:connector';
  const manualReadScopes = ['agent:run', 'messages:read', 'messages:write', 'records:read', 'space:read'];
  if (auth.user?.id !== settings.user_id || (!scopedConnector && !manualReadScopes.every(scope => scopes.includes(scope)))) {
    throw new Error('The Tormie token does not match the intended account and read capabilities.');
  }

  const boundConversation = auth.token?.conversation_id;
  const conversationId = scopedConnector ? boundConversation : settings.conversation_id;
  if (!uuid.test(conversationId) || (boundConversation && settings.conversation_id && settings.conversation_id !== boundConversation)) {
    throw new Error('The credential and settings must name the same Tormie conversation.');
  }

  process.umask(0o077);
  const database = new DatabaseSync(settings.database);
  try {
    database.exec('CREATE TABLE IF NOT EXISTS a2a_owner (singleton INTEGER PRIMARY KEY CHECK(singleton=1), user_id TEXT NOT NULL) STRICT');
    database.prepare('INSERT OR IGNORE INTO a2a_owner VALUES(1,?)').run(settings.user_id);
    if (database.prepare('SELECT user_id FROM a2a_owner WHERE singleton=1').get()?.user_id !== settings.user_id) {
      throw new Error('The A2A task database belongs to a different workspace.');
    }
    const handler = createTormieA2A({
      origin, appOrigin, reviewOrigin: appOrigin, localToken: settings.connector_token, conversationId,
      canPropose: capabilities?.external_note_actions === true && (scopedConnector || scopes.includes('notes:propose')),
      api, database,
      profile: async () => {
        if (boundConversation) {
          const { name, tagline, runtime } = await api('/agentroom/profile');
          return { name, tagline, ...(runtime?.configured ? { runtime: { provider: runtime.provider, model: runtime.model } } : {}) };
        }
        const { space, runtime } = await api('/agents/tormie/space');
        return { name: space.profile?.name, tagline: space.profile?.tagline,
          ...(runtime?.configured ? { runtime: { provider: runtime.provider, model: runtime.model } } : {}) };
      },
    });
    const server = createServer({ requestTimeout: 20_000, headersTimeout: 10_000, maxHeaderSize: 8192 }, handler);
    server.on('error', () => { console.error('Tormie A2A could not listen on the configured loopback port.'); database.close(); process.exitCode = 1; });
    server.listen(port, '127.0.0.1', () => console.log('Tormie A2A connector ready on loopback.'));
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close(() => database.close()));
  } catch (error) {
    database.close();
    throw error;
  }
}

start().catch(() => {
  console.error('Tormie A2A startup failed. Check the private settings, account grant, and task directory.');
  process.exitCode = 1;
});
