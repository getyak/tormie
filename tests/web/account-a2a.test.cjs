'use strict';
const assert = require('node:assert/strict');
const {test} = require('node:test');
const {workspace} = require('./helpers/workspace.cjs');

const cardURL = 'https://synthetic.example.test/.well-known/agent-card.json';
const agentID = 'bb2d1889-705d-434e-86bf-85fcfbbdf25c';
const grant = {
  id: '9a8779aa-d46b-4221-927d-3382f594bd04',
  agent_id: agentID,
  agent_name: 'Synthetic cloud Agent',
  name: 'AgentRoom',
  created_at: '2026-11-29T00:00:00Z',
  expires_at: '2031-01-01T00:00:00Z'
};
const secret = 'synthetic-one-time-a2a-token';

async function setup(t, {available = true, uncertain = false, legacy = false, acknowledgement, suppliedCardURL = cardURL} = {}) {
  const {context, page, user} = await workspace(t, {count: 0});
  const requests = [], grants = [];
  await context.route('**/api/v1/config', route => route.fulfill({json: {
    auth: {providers: {email: true}},
    capabilities: {desktop_application: !legacy, shared_workspace: !legacy, a2a_gateway: available}
  }}));
  await context.route('**/api/v1/onboarding', route => route.fulfill({json: {onboarding: {status: 'complete'}}}));
  await context.route('**/api/v1/agents', route => route.fulfill({json: {agents: [
    {id: 'tormie', name: 'Tormie'},
    {id: agentID, name: grant.agent_name},
    {id: 'mac-agent', name: 'Synthetic local Agent', location: 'mac'}
  ]}}));
  await context.route('**/api/v1/records/share-stats', route => {
    assert.equal(route.request().headers()['x-tormie-user-id'], user.id);
    return route.fulfill({json: {total: 12}});
  });
  await context.route('**/api/v1/a2a/grants**', async route => {
    const request = route.request();
    assert.equal(request.headers()['x-tormie-user-id'], user.id);
    const method = request.method(), key = request.headers()['idempotency-key'];
    if (method === 'POST') {
      const body = request.postDataJSON();
      requests.push({method, key, body});
      const exists = grants.length > 0;
      if (!exists) grants.push(grant);
      if (uncertain && !exists) return route.abort('failed');
      if (acknowledgement) await acknowledgement;
      return route.fulfill({status: 201, json: {grant, token: exists ? null : secret, agent_card_url: suppliedCardURL}});
    }
    if (method === 'DELETE') {
      assert.equal(new URL(request.url()).pathname, '/api/v1/a2a/grants/' + grant.id);
      requests.push({method});
      grants.length = 0;
      return route.fulfill({json: {ok: true}});
    }
    requests.push({method});
    return route.fulfill({json: {grants, agent_card_url: suppliedCardURL}});
  });
  await page.goto(new URL(legacy ? '/' : '/?settings=developer', page.url()).href);
  if (legacy) {
    await page.locator('#accountButton').click();
    await page.getByRole('dialog', {name: 'Your account'}).getByRole('button', {name: 'Developer access', exact: true}).click();
  }
  if (available) await page.getByRole('region', {name: 'AgentRoom access'}).getByText(/12 active notes/).waitFor();
  return {context, page, requests, setCardURL(value) { suppliedCardURL = value; }};
}

test('Developer access issues a credential for one Agent and clears the displayed secret', async t => {
  const {context, page, requests} = await setup(t, {legacy: true});
  const panel = page.getByRole('region', {name: 'AgentRoom access'});
  const issue = panel.getByRole('button', {name: 'Create AgentRoom grant'});
  assert.equal(await issue.isDisabled(), true);
  assert.equal(await panel.getByText('AgentRoom can see the selected Agent’s display name, tagline, and avatar.', {exact: true}).isVisible(), true);
  assert.equal(await panel.getByRole('option', {name: 'Synthetic local Agent'}).count(), 0);
  assert.equal(await panel.getByLabel('Agent Card URL').inputValue(), cardURL);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await panel.getByRole('button', {name: 'Copy Agent Card URL', exact: true}).click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), cardURL);
  await panel.getByLabel('Tormie Agent', {exact: true}).selectOption(agentID);
  await issue.click();
  const token = panel.getByLabel('Bearer token', {exact: true});
  await token.waitFor();
  assert.equal(await token.inputValue(), secret);
  assert.equal(await token.getAttribute('value'), null);
  const [post] = requests.filter(value => value.method === 'POST');
  assert.match(post.key, /^[0-9a-f-]{36}$/);
  assert.deepEqual(post.body, {agent_id: agentID, name: 'AgentRoom'});

  await panel.getByRole('button', {name: 'Copy token', exact: true}).click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), secret);
  await token.evaluate(node => { window.retiredA2AToken = node; });
  const nav = page.getByRole('navigation', {name: 'Settings sections'});
  await nav.getByRole('button', {name: 'Account', exact: true}).click();
  await token.waitFor({state: 'detached'});
  assert.equal(await page.evaluate(value =>
    retiredA2AToken.value === '' &&
    !JSON.stringify(sessionStorage).includes(value) &&
    !JSON.stringify(localStorage).includes(value), secret), true);

  await nav.getByRole('button', {name: 'Developer access', exact: true}).click();
  assert.equal(await token.count(), 0);
  await panel.getByRole('button', {name: /^Revoke .*Synthetic cloud Agent/}).click();
  await page.getByRole('dialog', {name: 'Revoke this AgentRoom grant?'}).getByRole('button', {name: 'Revoke grant', exact: true}).click();
  await panel.getByText('No AgentRoom grants yet.', {exact: true}).waitFor();
  assert.equal(requests.filter(value => value.method === 'DELETE').length, 1);
});

test('a lost issuance acknowledgment retries only on request with the same identity', async t => {
  const {page, requests} = await setup(t, {uncertain: true});
  await page.setViewportSize({width: 390, height: 844});
  const panel = page.getByRole('region', {name: 'AgentRoom access'});
  assert.equal(await panel.evaluate(node => node.scrollWidth <= node.clientWidth), true);
  await panel.getByLabel('Tormie Agent', {exact: true}).selectOption(agentID);
  await panel.getByRole('button', {name: 'Create AgentRoom grant'}).click();
  const retry = panel.getByRole('button', {name: 'Retry grant creation'});
  await retry.waitFor();
  assert.equal(requests.filter(value => value.method === 'POST').length, 1);
  await retry.click();
  await panel.getByText(/revoke the grant and create a replacement/i).waitFor();
  assert.equal(await panel.getByLabel('Bearer token', {exact: true}).count(), 0);
  const posts = requests.filter(value => value.method === 'POST');
  assert.equal(posts.length, 2);
  assert.deepEqual(posts[0], posts[1]);
});

test('leaving Developer access fences a pending one-time token response', async t => {
  let acknowledge;
  const acknowledgement = new Promise(resolve => { acknowledge = resolve; });
  t.after(acknowledge);
  const {page} = await setup(t, {acknowledgement});
  const panel = page.getByRole('region', {name: 'AgentRoom access'});
  const nav = page.getByRole('navigation', {name: 'Settings sections'});
  await panel.getByLabel('Tormie Agent', {exact: true}).selectOption(agentID);
  await panel.getByRole('button', {name: 'Create AgentRoom grant'}).click();
  await panel.getByRole('button', {name: 'Creating grant…'}).waitFor();
  const response = page.waitForResponse(result => new URL(result.url()).pathname === '/api/v1/a2a/grants' && result.request().method() === 'POST');
  await nav.getByRole('button', {name: 'Account', exact: true}).click();
  acknowledge();
  await response;
  await nav.getByRole('button', {name: 'Developer access', exact: true}).click();
  await panel.getByRole('button', {name: /^Revoke .*Synthetic cloud Agent/}).waitFor();
  assert.equal(await panel.getByLabel('Bearer token', {exact: true}).count(), 0);
});

test('services without the A2A capability do not load AgentRoom grants', async t => {
  const {page, requests} = await setup(t, {available: false});
  await page.getByRole('heading', {name: 'Account', exact: true}).waitFor();
  assert.equal(await page.getByRole('region', {name: 'AgentRoom access'}).count(), 0);
  assert.deepEqual(requests, []);
});

test('local previews accept only exact loopback HTTP Agent Card addresses', async t => {
  const {page, requests, setCardURL} = await setup(t, {
    suppliedCardURL: 'http://127.0.0.1:18751/.well-known/agent-card.json'
  });
  const panel = page.getByRole('region', {name: 'AgentRoom access'});
  const url = panel.getByLabel('Agent Card URL');
  const issue = panel.getByRole('button', {name: 'Create AgentRoom grant'});
  const refresh = panel.getByRole('button', {name: 'Refresh', exact: true});
  await panel.getByLabel('Tormie Agent', {exact: true}).selectOption(agentID);
  assert.equal(await url.inputValue({timeout: 1000}), 'http://127.0.0.1:18751/.well-known/agent-card.json');
  assert.equal(await issue.isEnabled(), true);

  for (const unsafe of [
    'http://synthetic.example.test/.well-known/agent-card.json',
    'http://127.1:18751/.well-known/agent-card.json',
    'http://localhost.example.test/.well-known/agent-card.json',
    'http://owner@localhost:18751/.well-known/agent-card.json',
    'http://localhost:18751/.well-known/agent-card.json?',
    'http://localhost:18751/.well-known/agent-card.json#',
    'http://localhost:18751/other/../.well-known/agent-card.json',
    'https://synthetic.example.test/other/card.json'
  ]) {
    setCardURL(unsafe);
    await refresh.click();
    await panel.getByRole('status').filter({hasText: /AgentRoom access details are unavailable/}).waitFor();
    assert.equal(await url.count(), 0, unsafe);
    assert.equal(await issue.isDisabled(), true, unsafe);
  }

  const localCard = 'http://localhost:18751/.well-known/agent-card.json';
  setCardURL(localCard);
  await refresh.click();
  assert.equal(await url.inputValue(), localCard);
  await issue.click();
  assert.equal(await panel.getByLabel('Bearer token', {exact: true}).inputValue(), secret);
  assert.equal(requests.filter(request => request.method === 'POST').length, 1);
});
