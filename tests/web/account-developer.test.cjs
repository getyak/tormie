'use strict';
const assert = require('node:assert/strict');
const {test} = require('node:test');
const {workspace} = require('./helpers/workspace.cjs');

function contrast(foreground, background) {
  const channels = color => color.match(/[\d.]+/g).slice(0, 3).map(Number).map(value => {
    const channel = value / 255;
    return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4;
  });
  const luminance = color => channels(color).reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0);
  const values = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (values[0] + .05) / (values[1] + .05);
}

async function setup(t, {lost = false, signedIn = true, legacy = false, device, deviceOnly = false, agentroom = false, history = false, legacyPurpose = false, viewport = {width: 1440, height: 960}, hasTouch = false} = {}) {
  const fixture = await workspace(t, {count: 0, signedIn, viewport, hasTouch});
  const {context, page, user} = fixture;
  const expiry = '2031-01-01T00:00:00Z';
  const id = '1'.repeat(24);
  const secret = 'tmk_' + 's'.repeat(43);
  const tokens = [{id: '2'.repeat(24), name: 'Synthetic other client', scopes: ['records:read', ...(agentroom ? ['agent-workspace:read'] : [])], expires_at: expiry}];
  const revoked = [];
  if (history) {
    const now = Date.now();
    const expires = new Date(now + 30 * 86400_000).toISOString();
    tokens[0].name = 'Tormie CLI';
    tokens[0].created_at = new Date(now - 3600_000).toISOString();
    tokens[0].expires_at = new Date(now + 5 * 86400_000).toISOString();
    tokens.push({id, name: 'Tormie CLI Chat 12345678-1234-4321-8765-123456789abc',
      scopes: ['records:read', 'space:read', 'messages:read', 'messages:write', 'agent:run'],
      created_at: new Date(now - 240_000).toISOString(), last_used_at: new Date(now).toISOString(), expires_at: expires});
    tokens.push({id: '3'.repeat(24), name: 'Synthetic archive', scopes: ['knowledge:read'], expires_at: '2024-08-01T10:30:00Z'});
    revoked.push({id: '4'.repeat(24), name: 'Synthetic laptop', scopes: ['records:read'], expires_at: expiry, revoked_at: '2026-12-13T09:00:00Z'});
  }
  const issued = [];
  await context.route('**/api/v1/config', route => route.fulfill({json: {
    auth: {providers: {email: true}},
    capabilities: {desktop_application: !legacy, shared_workspace: !legacy, cli_knowledge_read: !deviceOnly, cli_device_login: !!device, external_note_actions: agentroom, connector_credentials_v1: agentroom && !legacyPurpose}
  }}));
  await context.route('**/api/v1/onboarding', route => route.fulfill({json: {onboarding: {status: 'complete'}}}));
  await context.route('**/api/v1/conversation-agents', route => route.fulfill({json: {agents: []}}));
  await context.route('**/api/v1/tokens**', async route => {
    const request = route.request();
    assert.equal(request.headers()['x-tormie-user-id'], user.id);
    if (request.method() === 'DELETE') {
      assert.equal(new URL(request.url()).pathname, '/api/v1/tokens/' + id);
      const [removed] = tokens.splice(tokens.findIndex(item => item.id === id), 1);
      revoked.push({...removed, revoked_at: new Date().toISOString()});
      return lost ? route.abort('failed') : route.fulfill({json: {ok: true}});
    }
    if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/renew')) {
      const renewed = {...tokens[0], id: '5'.repeat(24), expires_at: expiry};
      tokens.push(renewed);
      return lost ? route.fulfill({status: 500, json: {error: {message: 'Synthetic failure'}}}) : route.fulfill({status: 201, json: {...renewed, token: secret}});
    }
    if (request.method() === 'POST') {
      const body = request.postDataJSON();
      issued.push(body);
      const issuedScopes = body.purpose === 'connector' || body.purpose === 'agentroom' ? ['agentroom:connector'] : body.scopes;
      const expires_at = body.never_expires ? null : expiry;
      tokens.push({id, name: body.name, scopes: issuedScopes, expires_at, created_at: new Date(Date.now()-91*86400_000).toISOString()});
      return lost ? route.abort('failed') : route.fulfill({json: {token: secret, id, scopes: issuedScopes, expires_at}, status: 201});
    }
    assert.equal(new URL(request.url()).searchParams.get('history'), '1');
    return route.fulfill({json: history ? {tokens, revoked} : {tokens}});
  });
  const deviceCalls = [];
  if (device) await context.route('**/api/v1/auth/cli/device/**', async route => {
    const request = route.request();
    assert.equal(request.headers()['x-tormie-user-id'], user.id);
    assert.equal(request.method(), 'POST');
    const action = new URL(request.url()).pathname.split('/').at(-1);
    const body = request.postDataJSON();
    deviceCalls.push({action, body});
    return device(route, {action, body, expiry, tokens});
  });
  await page.goto(new URL(legacy ? '/' : '/?settings=developer', page.url()).href);
  if (!signedIn) {
    await page.getByLabel('Email', {exact: true}).fill(user.email);
    await page.getByLabel('Password', {exact: true}).fill('synthetic-password');
    await page.getByRole('button', {name: 'Sign in', exact: true}).click();
  }
  if (legacy) {
    await page.locator('#accountButton').click();
    await page.getByRole('dialog', {name: 'Your account'}).getByRole('button', {name: 'Developer access', exact: true}).click();
  }
  await page.getByRole('heading', {name: 'Developer access', exact: true}).waitFor();
  await page.locator('.as-grants [data-grant-row]').first().waitFor();
  return {...fixture, issued, secret, deviceCalls};
}

test('developer deep link signs in, issues a workspace-bound grant and clears its one-time token', async t => {
  const {page, user, issued, secret} = await setup(t, {signedIn: false});
  const dialog = page.getByRole('dialog', {name: 'Settings', exact: true});
  await dialog.getByText(user.email, {exact: true}).waitFor();
  await dialog.getByText(user.id, {exact: true}).waitFor();
  await dialog.getByText('Synthetic other client', {exact: true}).click();
  await dialog.getByText(/records:read/).waitFor();
  assert.equal(await dialog.getByRole('button', {name: 'Create an API credential', exact: true}).count(), 0);
  await dialog.getByRole('button', {name: 'New credential', exact: true}).click();
  const create = page.getByRole('dialog', {name: 'New credential', exact: true});
  await create.getByLabel('Credential name', {exact: true}).fill('Synthetic terminal');
  assert.equal(await create.getByRole('radio', {name: /Read notes/}).isChecked(), true);
  await create.getByLabel('Expires after', {exact: true}).selectOption('90');
  await create.getByRole('button', {name: 'Create credential', exact: true}).click();
  await create.waitFor({state: 'detached'});
  const token = dialog.getByLabel('Token', {exact: true});
  await token.waitFor();
  assert.equal(await token.inputValue(), secret);
  assert.equal(await token.getAttribute('value'), null);
  assert.equal(issued.length, 1);
  assert.match(issued[0].name, /^Synthetic terminal · [a-f0-9-]{36}$/);
  assert.deepEqual(issued[0].scopes, ['knowledge:read']);
  assert.equal(issued[0].expires_in_days, 90);
  await token.evaluate(node => { window.retiredToken = node; });
  await dialog.getByRole('button', {name: 'Done', exact: true}).click();
  await token.waitFor({state: 'detached'});
  assert.equal(await page.evaluate(secretValue => retiredToken.value === '' && !JSON.stringify(sessionStorage).includes(secretValue) && !JSON.stringify(localStorage).includes(secretValue), secret), true);
  await dialog.getByRole('button', {name: /^Revoke Synthetic terminal/}).click();
  await page.getByRole('dialog', {name: 'Revoke this credential?'}).getByRole('button', {name: 'Revoke credential', exact: true}).click();
  await dialog.getByText('Credential revoked.', {exact: true}).waitFor();
  assert.equal(await dialog.getByRole('button', {name: /^Revoke Synthetic terminal/}).count(), 0);
});

test('Developer access separates chat, read-only and historical grants on wide and narrow screens', async t => {
  const {page} = await setup(t, {history: true, device: () => assert.fail('No code was submitted')});
  const active = page.locator('.as-grants > .as-grant-list');
  const history = page.locator('.as-grant-history');
  await page.getByText('tormie auth connect --access chat', {exact: true}).waitFor();
  assert.equal(await active.locator('[data-grant-row]').count(), 2);
  await active.getByText('Read notes only', {exact: true}).waitFor();
  const chat = active.locator('[data-grant-row]').first();
  await chat.getByText('Chat with the Agent · Read notes and Space').waitFor();
  await chat.getByText('Tormie CLI Chat', {exact: true}).click();
  await chat.getByText('agent:run', {exact: true}).waitFor();
  assert.equal(await chat.locator('dl time').count(), 2);
  await page.getByRole('button', {name: 'Refresh', exact: true}).click();
  await chat.getByText('Last used',{exact:true}).waitFor();
  for (const width of [1200, 390]) {
    await page.setViewportSize({width, height: 844});
    assert.equal(await page.locator('.as-panel').evaluate(el => el.scrollWidth <= el.clientWidth), true);
  }
  await history.locator(':scope > summary').click();
  await history.locator('.as-grant-date').filter({hasText: /^Expired /}).waitFor();
  await history.getByText(/^Revoked /).waitFor();
  assert.equal(await history.getByRole('button').count(), 0);
  await chat.getByRole('button', {name: /^Revoke Tormie CLI Chat/}).click();
  const modal = page.getByRole('dialog', {name: 'Revoke this credential?'});
  await modal.getByText(/111111/).waitFor();
  await modal.getByRole('button', {name: 'Revoke credential', exact: true}).click();
  await page.getByText('Credential revoked.', {exact: true}).waitFor();
  await history.getByText('Tormie CLI Chat', {exact: true}).waitFor();
  assert.equal(await active.locator('[data-grant-row]').count(), 1);
  assert.equal(await history.locator('[data-grant-row]').count(), 3);
});

test('the compatibility account dialog has a Developer access entrance', async t => {
  const {page} = await setup(t, {legacy: true});
  await page.getByRole('dialog', {name: 'Settings', exact: true}).getByRole('heading', {name: 'Developer access', exact: true}).waitFor();
});

test('an uncertain issuance can be reconciled after reload and never retries automatically', async t => {
  const {page, issued} = await setup(t, {lost: true});
  const newCredential = page.getByRole('button', {name: 'New credential', exact: true});
  await newCredential.click();
  const form = page.getByRole('dialog', {name: 'New credential', exact: true});
  await form.getByLabel('Credential name', {exact: true}).fill('Synthetic uncertain host');
  await form.getByRole('button', {name: 'Create credential', exact: true}).click();
  await form.waitFor({state: 'detached'});
  await page.getByText('Creation was not confirmed.', {exact: true}).waitFor();
  await page.getByRole('button', {name: /^Revoke Synthetic uncertain host/}).waitFor();
  assert.equal(await newCredential.isDisabled(), true);
  await page.reload();
  await page.getByText('The credential was created, but its token can no longer be shown.', {exact: false}).waitFor();
  assert.equal(await newCredential.isDisabled(), true);
  assert.equal(issued.length, 1);
  await page.getByRole('button', {name: /^Revoke Synthetic uncertain host/}).click();
  await page.getByRole('dialog', {name: 'Revoke this credential?'}).getByRole('button', {name: 'Revoke credential', exact: true}).click();
  await page.getByText('Credential revoked.', {exact: true}).waitFor();
  assert.equal(await newCredential.isEnabled(), true);
  assert.equal(await page.getByLabel('Token', {exact: true}).count(), 0);
  assert.equal(issued.length, 1);
});

test('CLI writes require reviewing the current workspace and explicitly approving once', async t => {
  let finishApproval;
  const pendingApproval = new Promise(resolve => { finishApproval = resolve; });
  t.after(finishApproval);
  const code = 'ABCD-EFGH';
  const {page, user, deviceCalls} = await setup(t, {device: async (route, {action, expiry, tokens}) => {
    if (action === 'inspect') return route.fulfill({json: {access: 'write', scopes: ['records:read', 'records:write'], expires_at: expiry}});
    await pendingApproval;
    tokens.push({id: '5'.repeat(24), name: 'Tormie CLI', scopes: ['records:write', 'records:read'], expires_at: expiry});
    return route.fulfill({json: {approved: true}});
  }});
  const settings = page.getByRole('dialog', {name: 'Settings', exact: true});
  const cli = page.getByRole('region', {name: 'CLI sign-in', exact: true});
  const input = cli.getByLabel('Verification code', {exact: true});
  await settings.getByText(user.email, {exact: true}).waitFor();
  await settings.getByText(user.id, {exact: true}).waitFor();
  await input.fill(' abcd efgh ');
  await input.evaluate(node => { window.retiredCliCode = node; });
  await cli.getByRole('button', {name: 'Review access'}).click();
  await cli.getByText(/create, update, and delete notes/i).waitFor();
  await cli.getByText('records:write', {exact: true}).waitFor();
  await cli.getByText(/code expires/i).waitFor();
  assert.deepEqual(deviceCalls, [{action: 'inspect', body: {user_code: code}}]);
  assert.equal(await page.evaluate(() => retiredCliCode.value), '');

  await cli.getByRole('button', {name: 'Approve CLI sign-in'}).click();
  const submitting = cli.getByRole('button', {name: 'Approving…', exact: true});
  await submitting.waitFor();
  assert.equal(await submitting.isDisabled(), true);
  await submitting.evaluate(node => node.form.dispatchEvent(new Event('submit', {bubbles: true, cancelable: true})));
  finishApproval();
  await cli.getByRole('status').filter({hasText: 'CLI sign-in approved. Return to your terminal.'}).waitFor();
  assert.deepEqual(deviceCalls, ['inspect', 'approve'].map(action => ({action, body: {user_code: code}})));
  assert.equal(await cli.getByLabel('Token', {exact: true}).count(), 0);
  assert.equal(await page.evaluate(value => !JSON.stringify(sessionStorage).includes(value) && !JSON.stringify(localStorage).includes(value), code), true);
  await page.getByText('Read, create, edit and delete notes', {exact: true}).waitFor();
  await cli.getByRole('button', {name: 'Connect another terminal'}).click();
  assert.equal(await input.inputValue(), '');
});

test('device-only services expose read-only review and clear it when leaving Developer access', async t => {
  const {page, deviceCalls} = await setup(t, {legacy: true, deviceOnly: true, device: (route, {expiry}) =>
    route.fulfill({json: {access: 'read', scopes: ['records:read'], expires_at: expiry}})});
  const cli = page.getByRole('region', {name: 'CLI sign-in', exact: true});
  await cli.getByLabel('Verification code').fill('WXYZ-2345');
  await cli.getByRole('button', {name: 'Review access'}).click();
  await cli.getByText('Read-only access', {exact: true}).waitFor();
  assert.equal(await page.getByRole('button', {name: 'New credential'}).count(), 0);
  assert.equal(await cli.getByText(/create, update, and delete notes/i).count(), 0);
  const nav = page.getByRole('navigation', {name: 'Settings sections'});
  await nav.getByRole('button', {name: 'Account', exact: true}).click();
  await nav.getByRole('button', {name: 'Developer access', exact: true}).click();
  assert.equal(await cli.getByLabel('Verification code').inputValue(), '');
  assert.equal(await cli.getByRole('button', {name: 'Approve CLI sign-in'}).count(), 0);
  assert.deepEqual(deviceCalls.map(call => call.action), ['inspect']);
});

test('CLI verification gives actionable expiry, session and network recovery', async t => {
  const {page, deviceCalls} = await setup(t, {device: (route, {body}) => {
    if (body.user_code === 'ABCD-EFGH') return route.fulfill({status: 404, json: {error: {code: 'cli_device_unavailable'}}});
    if (body.user_code === 'WXYZ-2345') return route.fulfill({status: 409, json: {error: {code: 'cli_device_account_mismatch'}}});
    return route.abort('failed');
  }});
  const cli = page.getByRole('region', {name: 'CLI sign-in', exact: true});
  const input = cli.getByLabel('Verification code');
  for (const [code, message] of [
    ['ABCD-EFGH', /expired.*tormie auth login/i],
    ['WXYZ-2345', /different account.*workspace selected in your terminal/i],
    ['JKLM-NPQR', /connection.*try again/i]
  ]) {
    await input.fill(code);
    await cli.getByRole('button', {name: 'Review access'}).click();
    await cli.getByRole('status').filter({hasText: message}).waitFor();
  }
  assert.deepEqual(deviceCalls.map(call => call.action), ['inspect', 'inspect', 'inspect']);
  assert.equal(await cli.getByRole('button', {name: 'Approve CLI sign-in'}).count(), 0);
});

test('a changed browser workspace retires its pending CLI approval', async t => {
  const {page, deviceCalls} = await setup(t, {device: (route, {action, expiry}) => {
    if (action === 'inspect') return route.fulfill({json: {access: 'read', scopes: ['records:read'], expires_at: expiry}});
    return route.fulfill({status: 409, json: {error: {code: 'user_context_mismatch'}}});
  }});
  const cli = page.getByRole('region', {name: 'CLI sign-in', exact: true});
  await cli.getByLabel('Verification code').fill('WXYZ-2345');
  await cli.getByRole('button', {name: 'Review access'}).click();
  await cli.getByRole('button', {name: 'Approve CLI sign-in'}).click();
  await page.locator('#authForm').waitFor();
  await cli.waitFor({state: 'detached'});
  assert.deepEqual(deviceCalls.map(call => call.action), ['inspect', 'approve']);
  assert.equal(await page.getByText('CLI sign-in approved. Return to your terminal.').count(), 0);
});


test('New credential issues an assistant connector review grant without granting direct record writes', async t => {
  const { page, issued, secret } = await setup(t, { agentroom: true });
  await page.getByRole('button', { name: 'New credential', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'New credential', exact: true });
  await form.getByLabel('Credential name', { exact: true }).fill('Synthetic AgentRoom');
  const connector = form.getByRole('radio', { name: /Connect an assistant/ });
  await connector.check();
  assert.equal(await form.locator('#as-developer-days option[value="90"]').evaluate(option => option.disabled), true);
  await form.getByLabel('Expires after', { exact: true }).selectOption('7');
  await form.getByRole('button', { name: 'Create credential', exact: true }).click();
  const token = page.getByLabel('Token', { exact: true });
  await token.waitFor();
  assert.equal(await token.inputValue(), secret);
  assert.equal(issued[0].purpose, 'connector');
  assert.equal(Object.hasOwn(issued[0], 'scopes'), false);
  assert.equal(issued[0].expires_in_days, 7);
  assert.equal(await page.getByRole('button', { name: 'Create AgentRoom credential', exact: true }).count(), 0);
});

test('New credential falls back to the legacy agentroom purpose on a service without the new capability', async t => {
  const { page, issued, secret } = await setup(t, { agentroom: true, legacyPurpose: true });
  await page.getByRole('button', { name: 'New credential', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'New credential', exact: true });
  await form.getByLabel('Credential name', { exact: true }).fill('Synthetic older host');
  await form.getByRole('radio', { name: /Connect an assistant/ }).check();
  await form.getByRole('button', { name: 'Create credential', exact: true }).click();
  const token = page.getByLabel('Token', { exact: true });
  await token.waitFor();
  assert.equal(await token.inputValue(), secret);
  assert.equal(issued.length, 1);
  assert.equal(issued[0].purpose, 'agentroom');
  assert.equal(Object.hasOwn(issued[0], 'scopes'), false);
});

test('Mac settings panel mounts Developer access with the same credential dialog', async t => {
  const { page, user } = await workspace(t, { count: 0 });
  const result = await page.evaluate(async ({ user }) => {
    const { createAccountSettings } = await import('/account-settings.mjs');
    const root = document.createElement('div');
    root.id = 'mac-settings-probe';
    document.body.append(root);
    const issued = [];
    const secret = 'tmk_' + 's'.repeat(43);
    const id = '1'.repeat(24);
    const expiry = '2031-01-01T00:00:00Z';
    const identity = { userId: user.id, origin: location.origin, generation: null, workspaceKey: null };
    const drafts = { read: async () => undefined, save: async () => {}, remove: async () => {} };
    drafts.forIdentity = () => drafts;
    const request = async (path, options = {}) => {
      if (path === '/config') return { auth: { providers: { email: true } }, capabilities: { ai: true, voice: true, sync: true, cli_knowledge_read: true, cli_device_login: true, external_note_actions: true } };
      if (path === '/auth/session') return { user, session: { expires_at: expiry } };
      if (path === '/onboarding') return { onboarding: { status: 'complete' } };
      if (path === '/tokens?history=1') return { tokens: [] };
      if (path === '/tokens' && options.method === 'POST') {
        issued.push(options.body);
        return { token: secret, id, scopes: ['knowledge:read'], expires_at: expiry, created_at: new Date().toISOString() };
      }
      throw new Error('Unexpected request: ' + path);
    };
    const settings = createAccountSettings({ root, request, getIdentity: () => identity, drafts, source: 'macos' });
    await settings.open({ section: 'developer' });
    for (let attempt = 0; attempt < 50 && root.querySelector('[data-developer-create-open]')?.disabled; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    const sections = [...root.querySelectorAll('[data-settings-section]')].map(node => [node.dataset.settingsSection, node.textContent.trim()]);
    const heading = root.querySelector('h2')?.textContent.trim();
    root.querySelector('[data-developer-create-open]').click();
    const dialog = root.querySelector('[data-developer-create-dialog]');
    const name = dialog.querySelector('#as-developer-name');
    name.value = 'Mac terminal';
    name.dispatchEvent(new Event('input', { bubbles: true }));
    dialog.querySelector('[data-developer-form]').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    for (let attempt = 0; attempt < 50 && !root.querySelector('[data-developer-token]'); attempt++) {
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    const token = root.querySelector('[data-developer-token]');
    return { sections, heading, modal: root.querySelector('[data-developer-create-dialog]')?.open ?? false, token: token?.value, issued, bodyText: root.textContent };
  }, { user });
  assert.deepEqual(result.sections.find(([id]) => id === 'developer'), ['developer', 'Developer access']);
  assert.equal(result.heading, 'Developer access');
  assert.equal(result.modal, false);
  assert.equal(result.token, 'tmk_' + 's'.repeat(43));
  assert.equal(result.issued.length, 1);
  assert.match(result.issued[0].name, /^Mac terminal · [a-f0-9-]{36}$/);
  assert.deepEqual(result.issued[0].scopes, ['knowledge:read']);
  assert.equal(result.issued[0].expires_in_days, 90);
  assert.equal(result.bodyText.includes('Save this token now'), true);
  assert.equal(result.bodyText.includes('Create AgentRoom credential'), false);
});


test('permanent knowledge credentials require acknowledgment and show unused state', async t => {
  const {page,issued}=await setup(t);
  await page.getByRole('button',{name:'New credential',exact:true}).click();
  const form=page.getByRole('dialog',{name:'New credential',exact:true});
  await form.getByLabel('Credential name',{exact:true}).fill('Synthetic permanent');
  await form.getByLabel('Expires after',{exact:true}).selectOption('never');
  assert.equal(await form.getByRole('button',{name:'Create credential',exact:true}).isDisabled(),true);
  await form.getByLabel('I understand the risk').check();
  await form.getByRole('button',{name:'Create credential',exact:true}).click();
  assert.equal(issued[0].never_expires,true);
  assert.equal(issued[0].acknowledge_never_expires,true);
  await page.getByRole('button',{name:'Done',exact:true}).click();
  await page.getByRole('button',{name:'Refresh',exact:true}).click();
  await page.locator('.as-grants').getByText('Never expires',{exact:true}).waitFor();
  await page.getByText('Unused for a long time — consider revoking',{exact:true}).waitFor();
});


test('renewing a credential shows its replacement secret once', async t => {
  const {page,secret}=await setup(t,{history:true});
  await page.locator('[data-grant-row="'+'2'.repeat(24)+'"] details').click();
  await page.locator('[data-developer-renew="'+'2'.repeat(24)+'"]').click();
  const field=page.locator('[data-developer-token]');
  await field.waitFor();
  assert.equal(await field.inputValue(),secret);
  assert.equal(await field.count(),1);
  await page.getByRole('button',{name:'Done',exact:true}).click();
  assert.equal(await field.count(),0);
});

test('failed renewal reports an error without showing a secret', async t => {
  const {page}=await setup(t,{history:true,lost:true});
  await page.locator('[data-grant-row="'+'2'.repeat(24)+'"] details').click();
  await page.locator('[data-developer-renew="'+'2'.repeat(24)+'"]').click();
  await page.getByText('Could not renew the credential. Check the credential list before trying again.').waitFor();
  assert.equal(await page.locator('[data-developer-token]').count(),0);
});

test('developer access keeps workspace and CLI guidance readable in dark appearance', async t => {
  const {page} = await setup(t, {device: () => assert.fail('No code was submitted')});
  await page.emulateMedia({colorScheme: 'dark'});
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.account-settings')).backgroundColor === 'rgb(32, 40, 33)');
  const colors = await page.evaluate(() => {
    const color = selector => getComputedStyle(document.querySelector(selector)).color;
    return {
      paper: getComputedStyle(document.querySelector('.account-settings')).backgroundColor,
      email: color('.as-grant-workspace strong'),
      label: color('.as-grant-workspace span'),
      id: color('.as-grant-workspace code'),
      command: color('.as-grant-guide code'),
      scope: color('.as-grant-guide span'),
    };
  });
  assert.equal(colors.paper, 'rgb(32, 40, 33)');
  assert.ok(contrast(colors.email, colors.paper) > 10, 'workspace email contrast');
  for (const name of ['label', 'id', 'command', 'scope']) assert.ok(contrast(colors[name], colors.paper) > 4.5, name + ' contrast in dark appearance');
  const placeholder = await page.evaluate(() => {
    const input = document.querySelector('#as-cli-code');
    const style = getComputedStyle(input, '::placeholder');
    return { color: style.color, background: getComputedStyle(input).backgroundColor, opacity: style.opacity };
  });
  assert.equal(placeholder.opacity, '1');
  assert.ok(contrast(placeholder.color, placeholder.background) > 4.5, 'verification code placeholder contrast');
});
test('New credential dialog keeps 44px touch controls on phones and tablets', async t => {
  for (const width of [390, 820]) {
    const { page } = await setup(t, { agentroom: true, viewport: { width, height: 1180 }, hasTouch: true });
    await page.getByRole('button', { name: 'New credential', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'New credential', exact: true });
    await dialog.waitFor();
    const small = await dialog.evaluate(root => [...root.querySelectorAll('button, summary, input:not([type=checkbox]):not([type=radio]):not([role=switch]), select, textarea')].filter(node => {
      const rect = node.getBoundingClientRect(), style = getComputedStyle(node);
      return !node.disabled && rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
    }).map(node => {
      const rect = node.getBoundingClientRect();
      return { label: (node.getAttribute('aria-label') || node.textContent || node.tagName).trim().replace(/\s+/g, ' ').slice(0, 26), width: Math.round(rect.width), height: Math.round(rect.height) };
    }).filter(item => item.width < 44 || item.height < 44));
    assert.deepEqual(small, [], 'New credential controls are 44px at ' + width);
    const close = await dialog.locator('.as-dialog-close').boundingBox();
    assert.ok(close && close.width >= 44 && close.height >= 44, 'New credential close is 44px at ' + width + ': ' + JSON.stringify(close));
    assert.equal(await dialog.evaluate(node => node.scrollWidth > node.clientWidth + 1), false, 'New credential dialog has no horizontal overflow at ' + width);
  }
});
