'use strict';
const assert = require('node:assert/strict');
const {test} = require('node:test');
const {workspace} = require('./helpers/workspace.cjs');

async function setup(t, {lost = false, signedIn = true, legacy = false} = {}) {
  const fixture = await workspace(t, {count: 0, signedIn});
  const {context, page, user} = fixture;
  const scopes = ['knowledge:read'];
  const expiry = '2031-01-01T00:00:00Z';
  const id = '1'.repeat(24);
  const secret = 'tmk_' + 's'.repeat(43);
  const tokens = [{id: '2'.repeat(24), name: 'Synthetic other client', scopes: ['records:read'], expires_at: expiry}];
  const issued = [];
  await context.route('**/api/v1/config', route => route.fulfill({json: {
    auth: {providers: {email: true}},
    capabilities: {desktop_application: !legacy, shared_workspace: !legacy, cli_knowledge_read: true}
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
  await page.getByText('No CLI credentials yet.', {exact: true}).waitFor();
  return {...fixture, issued, secret};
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
