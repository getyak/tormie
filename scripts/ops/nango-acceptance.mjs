import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { randomUUID, createHash } from 'node:crypto';
import { isAbsolute, join, resolve } from 'node:path';
import { parseArgs, parseEnv } from 'node:util';
import { pathToFileURL } from 'node:url';
import { createNangoBroker, nangoConfiguration } from '../../server/nango.mjs';
import { connectionNetwork } from '../../server/connections-network.mjs';

export const DEMO_MCP_URL = 'https://example-server.modelcontextprotocol.io/mcp';
const DEMO_ORIGIN = new URL(DEMO_MCP_URL).origin;
const DEMO_SOURCE = 'https://github.com/modelcontextprotocol/example-remote-server';
const failure = code => Object.assign(new Error('The synthetic Nango acceptance did not complete. See the metadata receipt.'), { code });

/**
 * Complete only the official MCP reference server's explicit mock identity flow.
 * A fresh browser context has no personal account cookies. Links, OAuth codes,
 * credentials, screenshots and browser console messages are never recorded.
 */
export async function completeDemoConsent(link, {
  artifactDirectory,
  connectOrigin,
  syntheticUser = 'synthetic-get537-acceptance',
  timeoutMs = 30000,
  onEvent = () => {},
} = {}) {
  if (!isAbsolute(artifactDirectory || '') || !/^[A-Za-z0-9_.:-]{1,200}$/u.test(syntheticUser)) throw failure('invalid_acceptance_configuration');
  let connect;
  try { connect = new URL(link); } catch { throw failure('invalid_connect_link'); }
  if (connect.origin !== connectOrigin || connect.username || connect.password) throw failure('invalid_connect_link');
  const { chromium } = await import('playwright');
  const profile = join(artifactDirectory, 'nango-demo-browser-' + randomUUID());
  await mkdir(profile, { recursive: true, mode: 0o700 });
  let context, page, phase = 'browser_launch';
  const events = [], emit = event => { events.push(event); onEvent(event); };
  try {
    context = await chromium.launchPersistentContext(profile, { headless: true, viewport: { width: 1100, height: 800 }, downloadsPath: profile, timeout: timeoutMs });
    await context.addInitScript(({ origin, user }) => { if (location.origin === origin) localStorage.setItem('mcpUserId', user); }, { origin: DEMO_ORIGIN, user: syntheticUser });
    page = context.pages()[0]; phase = 'connect_navigation';
    await page.goto(connect.href, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
    phase = 'connect_endpoint';
    const endpoint = page.locator('input[name="params.mcp_server_url"]');
    // Nango keeps already supplied integration defaults in collapsed fields.
    await endpoint.waitFor({ state: 'attached', timeout: timeoutMs });
    if (new URL(page.url()).origin !== connectOrigin || await endpoint.inputValue() !== DEMO_MCP_URL) throw failure('connect_endpoint_mismatch');
    emit({ stage: 'connect_ui_verified', connect_origin: connectOrigin, endpoint: DEMO_MCP_URL });
    phase = 'connect_popup';
    const popupPromise = context.waitForEvent('page', { timeout: timeoutMs });
    await page.getByRole('button', { name: 'Connect', exact: true }).click({ timeout: timeoutMs });
    const popup = await popupPromise;
    phase = 'demo_authorization';
    await popup.waitForURL(url => url.origin === DEMO_ORIGIN && /\/authorize$/u.test(url.pathname), { timeout: timeoutMs });
    await popup.getByRole('heading', { name: 'Authorization Required', exact: true }).waitFor({ timeout: timeoutMs });
    emit({ stage: 'demo_consent_visible', origin: DEMO_ORIGIN, source: DEMO_SOURCE, synthetic_identity: true });
    await popup.getByRole('link', { name: 'Continue to Authentication', exact: true }).click({ timeout: timeoutMs });
    phase = 'demo_identity';
    await popup.getByRole('heading', { name: 'Upstream Authentication', exact: true }).waitFor({ timeout: timeoutMs });
    if (new URL(popup.url()).origin !== DEMO_ORIGIN || await popup.locator('#userIdDisplay').innerText() !== syntheticUser) throw failure('demo_identity_mismatch');
    await popup.getByRole('button', { name: 'Complete Authentication', exact: true }).click({ timeout: timeoutMs });
    phase = 'connect_success';
    await page.getByRole('heading', { name: 'Success!', exact: true }).waitFor({ timeout: timeoutMs });
    emit({ stage: 'demo_oauth_completed', synthetic_identity: true, source: DEMO_SOURCE });
    return { synthetic: true, endpoint: DEMO_MCP_URL, oauth_consent: 'official_mock_identity_completed', events };
  } catch (error) {
    // Browser errors often include secret-bearing navigation URLs.
    emit({ stage: 'demo_browser_failure', phase, kind: error?.name || 'unknown', page_origin: page ? new URL(page.url()).origin : null, inputs: page ? await page.locator('input').evaluateAll(xs => xs.map(x => ({ type: x.type, name: x.name }))).catch(() => []) : [] });
    throw failure(error?.code?.endsWith('_mismatch') ? error.code : 'demo_browser_flow_failed');
  } finally {
    await context?.close().catch(() => {});
    await rm(profile, { recursive: true, force: true });
  }
}

/** Actual installed Nango, actual OAuth demo, actual SDK tool, task-only cleanup. */
export async function runNangoAcceptance({ config, artifactDirectory, onEvent = () => {} }) {
  if (!config || !isAbsolute(artifactDirectory || '')) throw failure('invalid_acceptance_configuration');
  await mkdir(artifactDirectory, { recursive: true, mode: 0o700 });
  const broker = createNangoBroker({ config });
  const receipt = { synthetic: true, target: DEMO_MCP_URL, source: DEMO_SOURCE, started_at: new Date().toISOString(), events: [] };
  const emit = event => { receipt.events.push(event); onEvent(event); };
  const initial = { user: 'synthetic-get537-' + randomUUID(), connection_id: randomUUID(), request_id: randomUUID(), generation: 0, url: DEMO_MCP_URL };
  let binding, remote, client, failed = false;
  try {
    binding = await broker.createSession(initial);
    emit({ stage: 'connect_session_created', user: binding.user, connection_id: binding.connection_id, generation: binding.generation, provider: binding.provider, endpoint: binding.url, broker_origin: config.base_url, expires_at: binding.expires_at });
    await completeDemoConsent(binding.link, { artifactDirectory, connectOrigin: config.connect_origin, syntheticUser: binding.user, onEvent: emit });
    remote = await broker.findConnection(binding);
    if (!remote) throw failure('nango_connection_missing');
    emit({ stage: 'full_binding_verified', connection_id: remote.connection_id, provider: remote.provider });
    const [{ Client }, { StreamableHTTPClientTransport }] = await Promise.all([import('@modelcontextprotocol/sdk/client/index.js'), import('@modelcontextprotocol/sdk/client/streamableHttp.js')]);
    const network = connectionNetwork({ timeout_ms: 20000 });
    client = new Client({ name: 'tormie-synthetic-nango-acceptance', version: '1' }, { capabilities: {} });
    let credentialUses = 0;
    const transport = new StreamableHTTPClientTransport(new URL(binding.url), {
      reconnectionOptions: { maxRetries: 0, initialReconnectionDelay: 1000, maxReconnectionDelay: 1000, reconnectionDelayGrowFactor: 1 },
      fetch: (url, init) => broker.authorizedFetch({ ...binding, remote }, url, init, network.fetch, { onCredential: () => { credentialUses++; } }),
    });
    await client.connect(transport, { timeout: 20000 });
    const listed = await client.listTools();
    if (!listed.tools.some(tool => tool.name === 'echo')) throw failure('expected_demo_tool_missing');
    emit({ stage: 'sdk_initialized_and_tools_listed', names: listed.tools.map(tool => tool.name) });
    const result = await client.callTool({ name: 'echo', arguments: { message: 'Synthetic GET-537 acceptance' } });
    if (result.isError || !result.content?.some(part => part.type === 'text' && part.text.includes('Synthetic GET-537 acceptance'))) throw failure('demo_echo_unconfirmed');
    emit({ stage: 'actual_tool_completed', tool: 'echo', synthetic_echo_verified: true, result_sha256: createHash('sha256').update(JSON.stringify(result)).digest('hex'), credential_read_count: credentialUses });
  } catch (error) { failed = true; emit({ stage: 'acceptance_failure', code: error?.code || error?.name || 'unknown' }); }
  finally {
    await client?.close().catch(() => {});
    if (binding) {
      try {
        const cleanup = await broker.cancelSession(binding);
        emit({ stage: 'connect_session_cleanup', ...cleanup });
        if (cleanup.outcome === 'pending') failed = true;
      } catch (error) { failed = true; emit({ stage: 'cleanup_pending', operation: 'cancel_session', code: error?.code || error?.name || 'unknown' }); }
      try {
        for (const connection of await broker.findConnectionsForCleanup(binding)) {
          const cleanup = await broker.deleteConnection(connection);
          emit({ stage: 'connection_cleanup', connection_id: connection.connection_id, ...cleanup });
          if (cleanup.outcome === 'pending') failed = true;
        }
        const remaining = await broker.findConnections(binding);
        emit({ stage: 'exact_binding_readback', remaining_connections: remaining.length });
        if (remaining.length) failed = true;
        if (remote && !remaining.length) {
          let targetCalls = 0, denied = false;
          try { await broker.authorizedFetch({ ...binding, remote }, binding.url, { method: 'POST', body: '{}' }, async () => { targetCalls++; throw failure('revoked_target_dispatched'); }); }
          catch { denied = true; }
          emit({ stage: 'revoked_connection_access', denied_before_target: denied && targetCalls === 0, provider_revocation: 'not_claimed' });
          if (!denied || targetCalls) failed = true;
        }
      } catch (error) { failed = true; emit({ stage: 'cleanup_pending', code: error?.code || error?.name || 'unknown' }); }
    }
    receipt.finished_at = new Date().toISOString(); receipt.status = failed ? 'failed_or_cleanup_pending' : 'passed';
    await writeFile(join(artifactDirectory, 'nango-live-acceptance.json'), JSON.stringify(receipt, null, 2), { mode: 0o600 });
  }
  return receipt;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { values } = parseArgs({ options: { 'config-file': { type: 'string' }, 'artifact-dir': { type: 'string' } } });
  try {
    const config = nangoConfiguration(parseEnv(await readFile(values['config-file'], 'utf8')));
    const receipt = await runNangoAcceptance({ config, artifactDirectory: values['artifact-dir'], onEvent: event => console.log(JSON.stringify(event)) });
    if (receipt.status !== 'passed') process.exitCode = 1;
  } catch (error) { console.log(JSON.stringify({ stage: 'acceptance_failure', code: error?.code || error?.name || 'unknown' })); process.exitCode = 1; }
}
