import { ApiError } from './client.mjs';

export const MCP_READ_SCOPES = ['records:read', 'messages:read', 'feedback:read', 'agent-workspace:read'];
export const MCP_SCOPES = [...MCP_READ_SCOPES, 'space:read', 'feedback:write', 'records:write', 'library:read', 'library:write', 'pages:read', 'pages:write', 'collections:write', 'messages:write', 'agent:run', 'connections:read', 'connections:write', 'tools:run', 'agent-workspace:propose', 'notes:propose'];
const MAX_CAPABILITIES = 128;

export function verifyWorkspace(session, { expectedUserId, expectedEmail } = {}) {
  if (!session?.user?.id) throw new ApiError(401, 'unauthenticated');
  if ((expectedUserId && session.user.id !== expectedUserId) ||
      (expectedEmail && session.user.email?.trim().toLowerCase() !== expectedEmail.trim().toLowerCase())) {
    throw new ApiError(409, 'workspace_mismatch');
  }
  return session;
}

// Project only identity metadata and documented configuration, never record text,
// provider credentials, sign-in URLs or arbitrary configuration objects.
export async function workspaceStatus(client, { requestedScopes, expectedUserId = client.expectedUserId, expectedEmail } = {}) {
  const session = verifyWorkspace(await client.session(), { expectedUserId, expectedEmail });
  const config = await client.config();
  const api = session.token?.kind === 'api';
  const granted = api ? [...new Set((session.token.scopes ?? []).filter(scope => typeof scope === 'string' &&
    (/^[a-z_]+:(read|write|run)$/.test(scope) || ['agent-workspace:read', 'agent-workspace:propose', 'notes:propose'].includes(scope))))].slice(0, 32) : [];
  const effective = requestedScopes ? granted.filter(scope => requestedScopes.includes(scope)) : granted;
  const capabilityEntries = Object.entries(config.capabilities ?? {})
    .filter(([name, value]) => /^[a-z_][a-z0-9_]{0,47}$/.test(name) && typeof value === 'boolean');
  const capabilities = Object.fromEntries(capabilityEntries.slice(0, MAX_CAPABILITIES));
  return {
    authenticated: true,
    account: { id: session.user.id, email: session.user.email },
    authentication: { kind: api ? 'api' : 'session', expires_at: session.token?.expires_at ?? session.session?.expires_at },
    product: config.product === 'Tormie' ? 'Tormie' : 'unknown',
    api_version: config.api_version === '1' ? '1' : 'unknown',
    effective_scopes: api ? effective : null,
    scope_policy: api ? (requestedScopes ? 'token_grant_and_local_allowlist' : 'token_grant') : 'interactive_session',
    capabilities,
    capabilities_truncated: capabilityEntries.length > MAX_CAPABILITIES,
    observed_at: new Date().toISOString(),
    interface_priority: ['api_mcp_cli', 'accessibility_dom', 'vision'],
    execution: { route: 'api', requires_foreground: false },
    writes: { require_idempotency_key: true, retry: 'same_input_and_key', verify: 'read_saved_id_and_version', ai_requires_explicit_request: true },
  };
}
