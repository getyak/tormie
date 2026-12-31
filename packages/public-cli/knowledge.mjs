import {z} from 'zod';
import {ApiError, TormieClient} from '../cli/client.mjs';
import {cardToolDefinitions} from '../knowledge/card-schema.mjs';

export const origin = 'https://api.tormie.com';
export const developerUrl = 'https://app.tormie.com/?settings=developer';
export const scope = 'knowledge:read';
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const tokenFormat = /^tmk_[A-Za-z0-9_-]{43}$/;
const actions = {search: 'tormie_notes_search', read: 'tormie_notes_read'};

export class PreviewError extends Error {
  constructor(code, nextAction, exitCode = 1) {
    super(nextAction);
    this.code = code;
    this.exitCode = exitCode;
  }
}

export const invalid = message => new PreviewError('invalid_arguments', message, 2);

function definition(command) {
  return cardToolDefinitions.find(tool => tool.name === actions[command]);
}

export function describe(command) {
  const {name, description, inputSchema} = definition(command);
  return {command, name, description, input_schema: inputSchema, required_scope: scope};
}

export function inputSchema(command) {
  const converted = z.fromJSONSchema(definition(command).inputSchema);
  if (command !== 'read') return converted;

  return converted.refine(input => {
    if (input.requests === undefined) return uuid.test(input.record_id ?? '') && input.version !== undefined;
    return input.requests.length > 0 && input.requests.every(ref => uuid.test(ref.record_id)) &&
      ['record_id', 'version', 'source_hash', 'coordinate', 'offset', 'length'].every(key => input[key] === undefined);
  }, 'Supply an exact record ID and version, or a nonempty batch of exact references.');
}

const guidance = {
  connection_failed: 'Check your network connection to api.tormie.com and try again.',
  source_identity_mismatch: 'Search again and use the exact source reference returned by Tormie.',
  not_found: 'Run search again and select a currently available source.',
  record_not_found: 'Run search again and select a currently available source.',
  user_context_mismatch: 'Check the approved workspace UUID in your secret configuration.',
  user_context_required: 'Set TORMIE_EXPECTED_USER_ID to the approved workspace UUID.',
  scope_denied: 'Check the client grant in Tormie Web Settings → Developer access.',
  memory_revision_changed: 'List or search Memory again and inspect its new revision.',
  memory_unavailable: 'Discover eligible Memory for this Agent again before reading it.',
  cursor_stale: 'Repeat the same discovery without a cursor.',
  version_conflict: 'Read the current version and review the intended change before writing.',
  stale_page: 'Read the current page before reviewing another change.',
  stale_state: 'Read the current page state before reviewing another change.',
  workspace_conflict: 'Reopen the authorized workspace file and check the new revision.',
  invalid_card_arguments: 'Check the syntax with tormie schema search or tormie schema read.',
};

export function errorOutput(error) {
  if (error instanceof PreviewError) return {code: error.code, next_action: error.message};
  if (error instanceof ApiError) {
    if (error.status === 401) return {code: 'grant_unavailable', next_action: 'Check the token expiry or revocation in Tormie Web Settings → Developer access.'};
    if (error.status === 404) return {code: error.code, next_action: guidance.not_found};
    if (error.status === 429) return {code: 'rate_limited', next_action: 'Wait before retrying the request.'};
    if (Object.hasOwn(guidance, error.code)) return {code: error.code, next_action: guidance[error.code]};
  }
  return {code: 'request_failed', next_action: 'Run tormie doctor or check whether Tormie is available.'};
}

export function pinnedClient(env, fetchImpl) {
  if (env.TORMIE_API_URL !== undefined && env.TORMIE_API_URL !== origin) {
    throw new PreviewError('unsupported_origin', 'Remove TORMIE_API_URL or set it to https://api.tormie.com.');
  }
  if (!tokenFormat.test(env.TORMIE_TOKEN ?? '')) {
    throw new PreviewError('grant_required', 'Run tormie setup and configure a Developer access token in your host secret store.');
  }
  if (!uuid.test(env.TORMIE_EXPECTED_USER_ID ?? '')) {
    throw new PreviewError('workspace_required', 'Set TORMIE_EXPECTED_USER_ID to the approved workspace UUID from Developer access.');
  }
  const expectedUserId = env.TORMIE_EXPECTED_USER_ID.toLowerCase();
  return new TormieClient({baseUrl: origin, token: env.TORMIE_TOKEN, expectedUserId, fetchImpl});
}

export async function verifiedSession(client) {
  const session = await client.session();
  if (!session?.user) throw new PreviewError('grant_unavailable', 'Check the token expiry or revocation in Developer access.');
  if (session.user.id !== client.expectedUserId) throw new PreviewError('workspace_mismatch', 'Check the approved workspace UUID in your secret configuration.');
  return session;
}

export function createKnowledgeClient(env = process.env, fetchImpl = fetch) {
  const client = pinnedClient(env, fetchImpl);

  async function status() {
    const session = await verifiedSession(client);
    const grant = session.token;
    if (grant?.kind !== 'api' || grant.scopes?.length !== 1 || grant.scopes[0] !== scope) {
      throw new PreviewError('knowledge_grant_required', 'Create a dedicated knowledge-read token in Developer access.');
    }
    const config = await client.config();
    if (config?.capabilities?.cli_knowledge_read !== true) {
      throw new PreviewError('service_unsupported', 'This Tormie service does not offer the CLI Beta grant yet.');
    }
    return {
      authenticated: true,
      origin,
      account: {id: session.user.id, email: session.user.email},
      scopes: [scope],
      expires_at: grant.expires_at,
      capabilities: {cli_knowledge_read: true},
    };
  }

  async function read(command, input) {
    if (command === 'search' && input && typeof input === 'object' && !Array.isArray(input)) {
      let zone = 'UTC';
      try {
        const candidate = Intl.DateTimeFormat().resolvedOptions().timeZone;
        if (typeof candidate === 'string' && candidate.length <= 100 && !/^[+-]/.test(candidate)) zone = candidate;
      } catch { /* keep UTC fallback */ }
      if (input.filters === undefined) input = {...input, filters: {timezone: zone}};
      else if (input.filters && typeof input.filters === 'object' && !Array.isArray(input.filters) && input.filters.timezone === undefined)
        input = {...input, filters: {...input.filters, timezone: zone}};
    }
    const {result} = await client.request('/card-tools/call', {method: 'POST', body: {name: actions[command], arguments: input}});
    if (!result || typeof result !== 'object' || Array.isArray(result) || Buffer.byteLength(JSON.stringify(result)) > 10_000) {
      throw new PreviewError('invalid_result', 'Tormie did not return a bounded source result. Run tormie auth status and try again.');
    }
    return result;
  }

  return {status, read};
}
