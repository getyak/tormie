'use strict';
const assert = require('node:assert/strict');
const {test} = require('node:test');
const {workspace} = require('./helpers/workspace.cjs');

async function setup(t, {lost = false, signedIn = true, legacy = false, device, deviceOnly = false, agentroom = false} = {}) {
  const fixture = await workspace(t, {count: 0, signedIn});
  const {context, page, user} = fixture;
  const scopes = agentroom ? ['agent:run','messages:read','messages:write','records:read','space:read','notes:propose'] : ['knowledge:read'];
  const expiry = '2031-01-01T00:00:00Z';
  const id = '1'.repeat(24);
  const secret = 'tmk_' + 's'.repeat(43);
  const tokens = [{id: '2'.repeat(24), name: 'Synthetic other client', scopes: ['records:read', ...(agentroom ? ['agent-workspace:read'] : [])], expires_at: expiry}];
  const issued = [];
  await context.route('**/api/v1/config', route => route.fulfill({json: {
    auth: {providers: {email: true}},
    capabilities: {desktop_application: !legacy, shared_workspace: !legacy, cli_knowledge_read: !deviceOnly, cli_device_login: !!device, external_note_actions: agentroom}
  }}));
  await context.route('**/api/v1/onboarding', route => route.fulfill({json: {onboarding: {status: 'complete'}}}));
  await context.route('**/api/v1/conversation-agents', route => route.fulfill({json: {agents: []}}));
  await context.route('**/api/v1/tokens**', async route => {
    const request = route.request();
    assert.equal(request.headers()['x-tormie-user-id'], user.id);
    if (request.method() === 'DELETE') {
      assert.equal(new URL(request.url()).pathname, '/api/v1/tokens/' + id);
      tokens.splice(tokens.findIndex(item => item.id === id), 1);
      return lost ? route.abort('failed') : route.fulfill({json: {ok: true}});
    }
    if (request.method() === 'POST') {
      const body = request.postDataJSON();
      issued.push(body);
      tokens.push({id, name: body.name, scopes, expires_at: expiry});
      return lost ? route.abort('failed') : route.fulfill({json: {token: secret, id, scopes, expires_at: expiry}, status: 201});
    }
    return route.fulfill({json: {tokens}});
  });
  const deviceCalls = [];
  if (device) await context.route('**/api/v1/auth/cli/device/**', async route => {
    const request = route.request();
    assert.equal(request.headers()['x-tormie-user-id'], user.id);
    assert.equal(request.method(), 'POST');
    const action = new URL(request.url()).pathname.split('/').at(-1);
    const body = request.postDataJSON();
    deviceCalls.push({action, body});
    return device(route, {action, body, expiry});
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
  if (!deviceOnly) await page.getByText('No CLI credentials yet.', {exact: true}).waitFor();
  return {...fixture, issued, secret, deviceCalls};
}

test('developer deep link signs in, issues a workspace-bound grant and clears its one-time token', async t => {
  const {page, user, issued, secret} = await setup(t, {signedIn: false});
  const dialog = page.getByRole('dialog', {name: 'Settings', exact: true});
  await dialog.getByText(user.email, {exact: true}).waitFor();
  await dialog.getByText(user.id, {exact: true}).waitFor();
  await dialog.getByText('Other API credentials (1)', {exact: true}).click();
  await dialog.getByText(/records:read/).waitFor();
  await dialog.getByLabel('Credential name', {exact: true}).fill('Synthetic terminal');
  await dialog.getByRole('button', {name: 'Create read-only credential'}).click();
  const token = dialog.getByLabel('Token', {exact: true});
  await token.waitFor();
  assert.equal(await token.inputValue(), secret);
  assert.equal(await token.getAttribute('value'), null);
  assert.equal(issued.length, 1);
  assert.match(issued[0].name, /^Synthetic terminal · [a-f0-9-]{36}$/);
  assert.deepEqual(issued[0].scopes, ['knowledge:read']);
  assert.equal(issued[0].expires_in_days, 30);
  await token.evaluate(node => { window.retiredToken = node; });
  await dialog.getByRole('button', {name: 'Done', exact: true}).click();
  await token.waitFor({state: 'detached'});
  assert.equal(await page.evaluate(secretValue => retiredToken.value === '' && !JSON.stringify(sessionStorage).includes(secretValue) && !JSON.stringify(localStorage).includes(secretValue), secret), true);
  await dialog.getByRole('button', {name: /^Revoke Synthetic terminal/}).click();
  await page.getByRole('dialog', {name: 'Revoke this credential?'}).getByRole('button', {name: 'Revoke credential', exact: true}).click();
  await dialog.getByText('Credential revoked.', {exact: true}).waitFor();
  assert.equal(await dialog.getByRole('button', {name: /^Revoke Synthetic terminal/}).count(), 0);
});

test('the compatibility account dialog has a Developer access entrance', async t => {
  const {page} = await setup(t, {legacy: true});
  await page.getByRole('dialog', {name: 'Settings', exact: true}).getByRole('heading', {name: 'Developer access', exact: true}).waitFor();
});

test('an uncertain issuance can be reconciled after reload and never retries automatically', async t => {
  const {page, issued} = await setup(t, {lost: true});
  const create = page.getByRole('button', {name: 'Create read-only credential'});
  await page.getByLabel('Credential name').fill('Synthetic uncertain host');
  await create.click();
  await page.getByText('Creation was not confirmed.', {exact: true}).waitFor();
  await page.getByRole('button', {name: /^Revoke Synthetic uncertain host/}).waitFor();
  assert.equal(await create.isDisabled(), true);
  await page.reload();
  await page.getByText('The credential was created, but its token can no longer be shown.', {exact: false}).waitFor();
  assert.equal(await create.isDisabled(), true);
  assert.equal(issued.length, 1);
  await page.getByRole('button', {name: /^Revoke Synthetic uncertain host/}).click();
  await page.getByRole('dialog', {name: 'Revoke this credential?'}).getByRole('button', {name: 'Revoke credential', exact: true}).click();
  await page.getByText('Credential revoked.', {exact: true}).waitFor();
  assert.equal(await create.isEnabled(), true);
  assert.equal(await page.getByLabel('Token', {exact: true}).count(), 0);
  assert.equal(issued.length, 1);
});

test('CLI writes require reviewing the current workspace and explicitly approving once', async t => {
  let finishApproval;
  const pendingApproval = new Promise(resolve => { finishApproval = resolve; });
  t.after(finishApproval);
  const code = 'ABCD-EFGH';
  const {page, user, deviceCalls} = await setup(t, {device: async (route, {action, expiry}) => {
    if (action === 'inspect') return route.fulfill({json: {access: 'write', scopes: ['records:read', 'records:write'], expires_at: expiry}});
    await pendingApproval;
    return route.fulfill({json: {approved: true}});
  }});
  const cli = page.getByRole('region', {name: 'CLI sign-in', exact: true});
  const input = cli.getByLabel('Verification code', {exact: true});
  await cli.getByText(user.email, {exact: true}).waitFor();
  await cli.getByText(user.id, {exact: true}).waitFor();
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
});

test('device-only services expose read-only review and clear it when leaving Developer access', async t => {
  const {page, deviceCalls} = await setup(t, {legacy: true, deviceOnly: true, device: (route, {expiry}) =>
    route.fulfill({json: {access: 'read', scopes: ['records:read'], expires_at: expiry}})});
  const cli = page.getByRole('region', {name: 'CLI sign-in', exact: true});
  await cli.getByLabel('Verification code').fill('WXYZ-2345');
  await cli.getByRole('button', {name: 'Review access'}).click();
  await cli.getByText('Read-only access', {exact: true}).waitFor();
  assert.equal(await page.getByRole('button', {name: 'Create read-only credential'}).count(), 0);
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
    ['ABCD-EFGH', /expired.*tormie-native auth login/i],
    ['WXYZ-2345', /sign in to the workspace/i],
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


test('Developer access issues an AgentRoom review credential without granting direct record writes', async t => {
  const { page, issued, secret } = await setup(t, { agentroom: true });
  await page.getByLabel('Credential name', { exact: true }).fill('Synthetic AgentRoom');
  await page.getByRole('button', { name: 'Create AgentRoom credential', exact: true }).click();
  const token = page.getByLabel('Token', { exact: true });
  await token.waitFor();
  assert.equal(await token.inputValue(), secret);
  assert.equal(issued[0].purpose, 'agentroom');
  assert.equal(Object.hasOwn(issued[0], 'scopes'), false);
  assert.equal(issued[0].expires_in_days, 30);
});
