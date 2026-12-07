import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { exportJWK, exportPKCS8, generateKeyPair, jwtVerify, SignJWT } from 'jose';
import { OAuthBroker } from '../../server/oauth.mjs';
import { Store, sha } from '../../server/store.mjs';

// Generated keys and intercepted endpoints test protocol verification only.
// These tests never contact Google or Apple or prove a configured provider login.
const origin = 'https://synthetic.tormie.test';
const google = { client_id: 'synthetic-google-client', client_secret: 'synthetic-client-secret' };
const applePair = await generateKeyPair('ES256', { extractable: true });
const signingPair = await generateKeyPair('RS256', { extractable: true });
const publicJWK = { ...await exportJWK(signingPair.publicKey), kid: 'synthetic-key', use: 'sig', alg: 'RS256' };
const apple = { client_id: 'test.synthetic.tormie', team_id: 'SYNTEAM001', key_id: 'SYNKEY0001', private_key: await exportPKCS8(applePair.privateKey) };

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'tormie-oauth-synthetic-'));
  const store = new Store(directory);
  t.after(async () => { store.close(); await rm(directory, { recursive: true, force: true }); });
  const calls = [], diagnostics = [];
  let token, endpointError, tokenGate;
  const fetchImpl = async (url, options) => {
    calls.push({ url: String(url), options });
    if (String(url).endsWith('/token')) { if (tokenGate) { tokenGate.arrive(); await tokenGate.wait; } return endpointError ? new Response(JSON.stringify({ error_description: endpointError }), { status: 400 }) : Response.json({ id_token: token, access_token: 'never-stored-synthetic' }); }
    if (String(url) === 'https://www.googleapis.com/oauth2/v3/certs' || String(url) === 'https://appleid.apple.com/auth/keys') return Response.json({ keys: [publicJWK] });
    throw new Error('Unpinned synthetic endpoint');
  };
  const broker = new OAuthBroker({ store, config: { google, apple }, fetchImpl, diagnostic: event => diagnostics.push(event) });
  const setup = {
    broker, store, calls, diagnostics,
    endpointError(value) { endpointError = value; },
    delayToken() {
      let arrive, release;
      const arrived = new Promise(resolve => { arrive = resolve; }), wait = new Promise(resolve => { release = resolve; });
      tokenGate = { arrive, wait }; return { arrived, release };
    },
    async sign(flow, changes = {}, key = signingPair.privateKey) {
      const params = new URL(flow.url).searchParams;
      const provider = new URL(flow.url).hostname === 'appleid.apple.com' ? 'apple' : 'google';
      const payload = { iss: provider === 'apple' ? 'https://appleid.apple.com' : 'https://accounts.google.com', aud: provider === 'apple' ? apple.client_id : google.client_id, sub: 'synthetic-subject', email: provider === 'apple' ? 'synthetic@privaterelay.appleid.com' : 'synthetic@example.test', email_verified: provider === 'apple' ? 'true' : true, nonce: params.get('nonce'), iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 300, ...changes };
      token = await new SignJWT(payload).setProtectedHeader({ alg: 'RS256', kid: 'synthetic-key' }).sign(key);
      return token;
    },
    callback(flow, overrides = {}) { return broker.callback({ code: 'synthetic-authorization-code', state: flow.state, cookieState: flow.state, origin, ...overrides }); },
  };
  return setup;
}

test('Google flow pins endpoints, stores only hashed state and uses S256 + nonce', async t => {
  const f = await fixture(t);
  const flow = f.broker.start('google', { origin });
  const url = new URL(flow.url), params = url.searchParams;
  assert.equal(url.origin + url.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.equal(params.get('redirect_uri'), origin + '/api/v1/auth/callback');
  assert.equal(params.get('scope'), 'openid email');
  assert.equal(params.get('code_challenge_method'), 'S256');
  const row = f.store.db.prepare('SELECT * FROM oauth_flows').get();
  assert.equal(row.hash, sha(flow.state));
  assert.ok(!row.data.includes(flow.state));
  const persisted = JSON.parse(row.data);
  assert.equal(createHash('sha256').update(persisted.verifier).digest('base64url'), params.get('code_challenge'));
  assert.equal(persisted.nonce, params.get('nonce'));
  assert.ok(Date.parse(row.expires_at) <= Date.now() + 600000);
  await f.sign(flow);
  const result = await f.callback(flow);
  assert.match(result.user.id, /^[0-9a-f-]{36}$/);
  assert.equal(result.client, 'web');
  const tokenCall = f.calls.find(call => call.url === 'https://oauth2.googleapis.com/token');
  const body = new URLSearchParams(tokenCall.options.body);
  assert.equal(body.get('code_verifier'), persisted.verifier);
  assert.equal(body.get('client_secret'), google.client_secret);
  assert.equal(tokenCall.options.redirect, 'error');
  assert.equal(f.store.db.prepare('SELECT count(*) AS n FROM oauth_flows').get().n, 0);
  const count = f.calls.length;
  await assert.rejects(f.callback(flow), { code: 'oauth_expired' });
  assert.equal(f.calls.length, count);
});

test('state cookie, expiry, origin and allowlisted native return are enforced', async t => {
  const f = await fixture(t);
  let flow = f.broker.start('google', { origin });
  await f.sign(flow);
  await assert.rejects(f.callback(flow, { cookieState: 'a'.repeat(43) }), { code: 'oauth_state_mismatch' });
  assert.equal(f.calls.length, 0);
  await f.callback(flow);
  flow = f.broker.start('google', { origin });
  await assert.rejects(f.callback(flow, { origin: 'https://other.synthetic.test' }), { code: 'oauth_invalid_flow' });
  flow = f.broker.start('google', { origin });
  f.store.db.prepare('UPDATE oauth_flows SET expires_at=? WHERE hash=?').run('2020-01-01T00:00:00Z', sha(flow.state));
  await assert.rejects(f.callback(flow), { code: 'oauth_expired' });
  assert.throws(() => f.broker.start('google', { origin, client: 'native', nativeRedirect: 'https://attacker.invalid' }), { code: 'invalid_return_location' });
  assert.throws(() => f.broker.start('google', { origin: 'https://valid.test/attacker' }), { code: 'invalid_origin' });
  assert.throws(() => f.broker.start('google', { origin: 'http://remote.example.test' }), { code: 'invalid_origin' });
  flow = f.broker.start('google', { origin, client: 'native', nativeRedirect: 'tormie://auth-callback' });
  await f.sign(flow, { sub: 'synthetic-native-subject', email: 'native@example.test' });
  const result = await f.callback(flow);
  assert.equal(result.nativeRedirect, 'tormie://auth-callback');
  assert.equal(result.client, 'native');
  assert.equal(Object.hasOwn(result, 'access_token'), false);
});

test('signed token claims reject wrong nonce, issuer, audience, azp, expiry and email verification', async t => {
  const f = await fixture(t);
  const variants = [
    { nonce: 'wrong-synthetic-nonce' }, { nonce: undefined }, { iss: 'https://attacker.invalid' }, { aud: 'other-client' },
    { aud: [google.client_id, 'other-client'] }, { azp: 'other-client' }, { exp: Math.floor(Date.now() / 1000) - 300 },
    { email_verified: false }, { email_verified: 'false' }, { iat: Math.floor(Date.now() / 1000) + 300 },
  ];
  for (const variant of variants) {
    const flow = f.broker.start('google', { origin }); await f.sign(flow, variant);
    await assert.rejects(f.callback(flow), error => error.status === 401 && !error.message.includes('attacker'));
  }
  assert.equal(f.store.db.prepare('SELECT count(*) AS n FROM users').get().n, 0);
});

test('a forged signature is rejected and raw provider failures never reach errors', async t => {
  const f = await fixture(t);
  const forged = await generateKeyPair('RS256');
  let flow = f.broker.start('google', { origin }); await f.sign(flow, {}, forged.privateKey);
  await assert.rejects(f.callback(flow), { code: 'oauth_verification_failed' });
  flow = f.broker.start('google', { origin });
  f.endpointError('SYNTHETIC_PRIVATE_PROVIDER_FAILURE_AND_SECRET');
  await assert.rejects(f.callback(flow), error => error.code === 'oauth_exchange_failed' && !error.message.includes('SYNTHETIC_PRIVATE'));
  flow = f.broker.start('google', { origin });
  await assert.rejects(f.callback(flow, { error: 'SYNTHETIC_PRIVATE_ERROR' }), error => error.code === 'oauth_cancelled' && !error.message.includes('SYNTHETIC_PRIVATE'));
});

test('failed JWT verification reports only safe diagnostic metadata while public errors stay redacted', async t => {
  const f = await fixture(t);
  const flow = f.broker.start('apple', { origin });
  await f.sign(flow, { nonce: undefined, email: 'SYNTHETIC_PRIVATE_EMAIL@example.test' });
  await assert.rejects(f.callback(flow), error => error.code === 'oauth_verification_failed' && !JSON.stringify(error).includes('SYNTHETIC_PRIVATE'));
  assert.deepEqual(f.diagnostics, [{ event: 'oauth_verification_failed', provider: 'apple', stage: 'jwt_verify', code: 'ERR_JWT_CLAIM_VALIDATION_FAILED', claim: 'nonce', reason: 'missing' }]);
});

test('diagnostics discard attacker-controlled error fields and cannot replace the redacted public error', async t => {
  const f = await fixture(t);
  f.broker.fetch = async () => { throw Object.assign(new Error('SYNTHETIC_PRIVATE_MESSAGE'), { code: 'SYNTHETIC_PRIVATE_CODE', claim: 'SYNTHETIC_PRIVATE_CLAIM', reason: 'SYNTHETIC_PRIVATE_REASON', payload: { secret: 'SYNTHETIC_PRIVATE_PAYLOAD' } }); };
  let flow = f.broker.start('google', { origin });
  await assert.rejects(f.callback(flow), { code: 'oauth_verification_failed' });
  assert.deepEqual(f.diagnostics, [{ event: 'oauth_verification_failed', provider: 'google', stage: 'token_fetch' }]);
  f.broker.diagnostic = () => { throw new Error('SYNTHETIC_PRIVATE_DIAGNOSTIC_FAILURE'); };
  flow = f.broker.start('google', { origin });
  await assert.rejects(f.callback(flow), { code: 'oauth_verification_failed' });
});

test('expected provider failures remain scoped without extra diagnostics', async t => {
  const f = await fixture(t);
  f.endpointError('SYNTHETIC_PRIVATE_PROVIDER_FAILURE');
  const flow = f.broker.start('apple', { origin });
  await assert.rejects(f.callback(flow), { code: 'oauth_exchange_failed' });
  assert.deepEqual(f.diagnostics, []);
});

test('explicit provider linking preserves the existing UUID and never trusts an unverified email match', async t => {
  const f = await fixture(t);
  const account = f.store.createUser('synthetic@example.test', 'synthetic-strong-password');
  let flow = f.broker.start('google', { origin }); await f.sign(flow);
  await assert.rejects(f.callback(flow), { code: 'explicit_link_required' });
  flow = f.broker.start('google', { origin, linkUserId: account.id }); await f.sign(flow);
  const linked = await f.callback(flow);
  assert.equal(linked.user.id, account.id);
  assert.ok(linked.user.providers.includes('google'));
  flow = f.broker.start('google', { origin }); await f.sign(flow);
  assert.equal((await f.callback(flow)).user.id, account.id);
  assert.equal(f.store.db.prepare('SELECT count(*) AS n FROM users').get().n, 1);
});

test('Apple uses form_post, verifies RS256, signs its ES256 client secret and links the same email', async t => {
  const f = await fixture(t);
  const account = f.store.createUser('synthetic-owner@example.test', 'synthetic-strong-password');
  const flow = f.broker.start('apple', { origin, linkUserId: account.id });
  const params = new URL(flow.url).searchParams;
  assert.equal(params.get('response_mode'), 'form_post');
  assert.equal(params.get('scope'), 'email');
  assert.equal(params.has('code_challenge'), false, 'Apple metadata does not advertise PKCE');
  await f.sign(flow, { email: account.email });
  const linked = await f.callback(flow);
  assert.equal(linked.user.id, account.id);
  assert.ok(linked.user.providers.includes('apple'));
  const call = f.calls.find(item => item.url === 'https://appleid.apple.com/auth/token');
  const body = new URLSearchParams(call.options.body);
  const clientSecret = body.get('client_secret');
  const { payload, protectedHeader } = await jwtVerify(clientSecret, applePair.publicKey, { algorithms: ['ES256'], issuer: apple.team_id, audience: 'https://appleid.apple.com', subject: apple.client_id });
  assert.equal(protectedHeader.kid, apple.key_id);
  assert.ok(payload.exp - payload.iat <= 300);
  assert.equal(body.has('code_verifier'), false);
  assert.throws(() => f.broker.start('apple', { origin: 'http://localhost:4173' }), { code: 'apple_requires_https' });
});

test('Apple private-relay email cannot link to a different email and signs in to an independent account', async t => {
  const f = await fixture(t);
  const account = f.store.createUser('synthetic-owner@example.test', 'synthetic-strong-password');
  let flow = f.broker.start('apple', { origin, linkUserId: account.id });
  await f.sign(flow);
  await assert.rejects(f.callback(flow), { status: 409, code: 'identity_email_mismatch' });
  assert.equal(f.store.db.prepare('SELECT count(*) AS n FROM identities').get().n, 0);
  assert.equal(f.store.db.prepare('SELECT count(*) AS n FROM users').get().n, 1);
  flow = f.broker.start('apple', { origin });
  await f.sign(flow);
  const independent = await f.callback(flow);
  assert.notEqual(independent.user.id, account.id);
  assert.equal(independent.user.email, 'synthetic@privaterelay.appleid.com');
  assert.deepEqual(f.store.publicUser(account.id).providers, ['email']);
});

test('signed provider callbacks reject historical cross-email subject bindings', async t => {
  const f = await fixture(t);
  const account = f.store.createUser('synthetic-owner@example.test', 'synthetic-strong-password');
  f.store.db.prepare('INSERT INTO identities VALUES(?,?,?,?,?)').run('google', 'synthetic-subject', 'https://accounts.google.com', account.id, 'synthetic@example.test');
  for (const linkUserId of [null, account.id]) {
    const flow = f.broker.start('google', { origin, linkUserId });
    await f.sign(flow);
    await assert.rejects(f.callback(flow), { status: 409, code: 'identity_email_mismatch' });
  }
  assert.equal(f.store.db.prepare('SELECT count(*) AS n FROM users').get().n, 1);
  assert.equal(f.store.db.prepare('SELECT user_id FROM identities').get().user_id, account.id);
});

test('unconfigured providers fail closed before saving a flow', async t => {
  const f = await fixture(t);
  const broker = new OAuthBroker({ store: f.store, config: { google: { client_id: 'synthetic' }, apple: { ...apple, private_key: 'invalid-synthetic-key' } } });
  assert.equal(broker.isConfigured('google'), false);
  assert.equal(broker.isConfigured('apple'), false);
  assert.throws(() => broker.start('google', { origin }), { status: 503, code: 'oauth_not_configured' });
  assert.equal(f.store.db.prepare('SELECT count(*) AS n FROM oauth_flows').get().n, 0);
});

test('logout during token exchange prevents a late identity link', async t => {
  const f = await fixture(t);
  const account = f.store.createUser('synthetic-owner@example.test', 'synthetic-strong-password');
  const session = f.store.issueSession(account.id);
  const flow = f.broker.start('google', { origin, linkUserId: account.id, linkSessionHash: sha(session.token) });
  await f.sign(flow);
  const gate = f.delayToken();
  const completion = f.callback(flow);
  await gate.arrived;
  f.store.revoke(session.token);
  gate.release();
  await assert.rejects(completion, { status: 401, code: 'link_session_expired' });
  assert.equal(f.store.db.prepare('SELECT count(*) AS n FROM identities WHERE user_id=?').get(account.id).n, 0);
});

test('native linked OAuth callback retains the initiating interactive session binding for completion-only redemption',async t=>{
 const f=await fixture(t),account=f.store.createUser('synthetic@example.test','synthetic-password'),token=f.store.issueSession(account.id).token;
 const flow=f.broker.start('google',{origin,linkUserId:account.id,linkSessionHash:sha(token),client:'native',nativeRedirect:'tormie://auth-callback'});await f.sign(flow);
 const result=await f.callback(flow);assert.equal(result.linkSessionHash,sha(token));assert.equal(result.user.id,account.id);assert.equal(result.access_token,undefined);
});

test('a note review preserves a bounded same-origin destination through the verified OAuth flow', async t => {
  const f = await fixture(t);
  const noteReviewId = '67eb675c-d0f7-4fc4-b35f-e95b2973c23a';
  assert.throws(() => f.broker.start('google', { origin, noteReviewId: 'https://untrusted.invalid' }), { code: 'invalid_return_location' });
  assert.throws(() => f.broker.start('google', { origin, client: 'native', nativeRedirect: 'tormie://auth-callback', noteReviewId }), { code: 'invalid_return_location' });
  const flow = f.broker.start('google', { origin, noteReviewId });
  assert.equal(new URL(flow.url).searchParams.has('review_note'), false);
  await f.sign(flow);
  const authenticated = await f.callback(flow);
  assert.equal(authenticated.noteReviewId, noteReviewId);
  assert.equal(authenticated.client, 'web');
});
