import {AppleCredentials} from './apple-credentials.mjs';
import { createHash, createPrivateKey, randomBytes, timingSafeEqual } from 'node:crypto';
import { createRemoteJWKSet, customFetch, importPKCS8, jwtVerify, SignJWT } from 'jose';
import { Fault, fail, sha, validateID } from './store.mjs';

// Endpoints and verification policy are pinned to official provider metadata.
// Google: https://accounts.google.com/.well-known/openid-configuration
// Apple:  https://appleid.apple.com/.well-known/openid-configuration
const PROVIDERS = Object.freeze({
  google: { authorization: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token', jwks: 'https://www.googleapis.com/oauth2/v3/certs', issuer: ['https://accounts.google.com', 'accounts.google.com'], realm: 'https://accounts.google.com', scope: 'openid email', pkce: true },
  apple: { authorization: 'https://appleid.apple.com/auth/authorize', token: 'https://appleid.apple.com/auth/token', jwks: 'https://appleid.apple.com/auth/keys', issuer: 'https://appleid.apple.com', realm: 'https://appleid.apple.com', scope: 'email', pkce: false },
});
const NATIVE_RETURN = 'tormie://auth-callback';
const FLOW_MS = 10 * 60 * 1000;
const DIAGNOSTIC_CODES = new Set(['ERR_JOSE_ALG_NOT_ALLOWED', 'ERR_JOSE_GENERIC', 'ERR_JOSE_NOT_SUPPORTED', 'ERR_JWK_INVALID', 'ERR_JWKS_INVALID', 'ERR_JWKS_MULTIPLE_MATCHING_KEYS', 'ERR_JWKS_NO_MATCHING_KEY', 'ERR_JWKS_TIMEOUT', 'ERR_JWS_INVALID', 'ERR_JWS_SIGNATURE_VERIFICATION_FAILED', 'ERR_JWT_CLAIM_VALIDATION_FAILED', 'ERR_JWT_EXPIRED', 'ERR_JWT_INVALID']);
const DIAGNOSTIC_CLAIMS = new Set(['iss', 'aud', 'sub', 'iat', 'exp', 'nbf', 'nonce', 'typ']);
const DIAGNOSTIC_REASONS = new Set(['missing', 'invalid', 'check_failed', 'mismatch', 'unspecified']);
const bounded = (value, limit = 4096) => typeof value === 'string' && !!value.trim() && value.length <= limit && !/[\r\n\0]/.test(value);
const stateToken = value => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
const equal = (a, b) => typeof a === 'string' && typeof b === 'string' && Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b));
function originURL(value) {
  let url;
  try { url = new URL(value); } catch { fail(400, 'invalid_origin', 'Use the configured Tormie origin.'); }
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/' || (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))) fail(400, 'invalid_origin', 'Use the configured HTTPS Tormie origin.');
  return url.origin;
}

export class OAuthBroker {
  constructor({ store, config = {}, fetchImpl = fetch, diagnostic = metadata => console.error(JSON.stringify(metadata)) }) {
    this.store = store;
    this.config = config;
    this.fetch = fetchImpl;
    this.diagnostic = diagnostic;
    this.keysets = new Map();
    this.appleCredentials=new AppleCredentials(store);
  }
  retainApple(user,tokens,clientID){this.appleCredentials.retain(user,tokens,clientID);}
  async revokeApple(user){
    if(!this.store.db.prepare("SELECT 1 FROM identities WHERE user_id=? AND provider='apple'").get(user))return;
    const credential=this.appleCredentials.read(user);
    if(!this.isConfigured('apple')||credential.client_id!==this.config.apple.client_id)fail(503,'apple_revocation_unavailable','Apple authorization cannot be revoked on this service. Contact support before deleting your account.');
    try{
      const secret=await this.appleSecret(this.config.apple);
      const body=new URLSearchParams({client_id:credential.client_id,client_secret:secret,token:credential.token,token_type_hint:credential.type});
      const response=await this.fetch('https://appleid.apple.com/auth/revoke',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded',Accept:'application/json'},body:body.toString(),redirect:'error',signal:AbortSignal.timeout(10000)});
      if(response.status!==200){response.body?.cancel().catch(()=>{});throw new Error('Apple refused revocation');}
      response.body?.cancel().catch(()=>{});
    }catch{fail(502,'apple_revocation_failed','Apple authorization revocation was not confirmed. Your account has not been deleted. Try again later.');}
  }
  isConfigured(provider) {
    const descriptor = PROVIDERS[provider], value = this.config[provider];
    if (!descriptor || !value || !bounded(value.client_id, 512)) return false;
    if (provider === 'google') return bounded(value.client_secret);
    if (!bounded(value.team_id, 64) || !bounded(value.key_id, 64) || typeof value.private_key !== 'string' || value.private_key.length > 16000) return false;
    try {
      const key = createPrivateKey(value.private_key);
      return key.asymmetricKeyType === 'ec' && key.asymmetricKeyDetails?.namedCurve === 'prime256v1';
    } catch { return false; }
  }
  start(provider, { origin, linkUserId = null, linkSessionHash = null, client = 'web', nativeRedirect = null, noteReviewId = null } = {}) {
    if (!this.isConfigured(provider)) fail(503, 'oauth_not_configured', 'This sign-in provider is not configured. Use email or ask the service owner to finish provider setup.');
    origin = originURL(origin);
    if (!['web', 'native'].includes(client)) fail(400, 'invalid_oauth_client', 'Unknown sign-in client.');
    if ((client === 'native' && nativeRedirect !== NATIVE_RETURN) || (client === 'web' && nativeRedirect)) fail(400, 'invalid_return_location', 'The sign-in return location is not allowed.');
    if (noteReviewId !== null && (client !== 'web' || linkUserId || typeof noteReviewId !== 'string' ||
      !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/u.test(noteReviewId))) {
      fail(400, 'invalid_return_location', 'Sign in from the original Tormie note review.');
    }
    if (provider === 'apple' && !origin.startsWith('https:')) fail(400, 'apple_requires_https', 'Apple sign-in requires an HTTPS service origin.');
    if (linkUserId) this.store.publicUser(validateID(linkUserId));
    if (linkSessionHash !== null && (!linkUserId || typeof linkSessionHash !== 'string' || !/^[0-9a-f]{64}$/.test(linkSessionHash))) fail(400, 'invalid_link_session', 'Sign in again before linking this provider.');
    const state = randomBytes(32).toString('base64url');
    const verifier = randomBytes(48).toString('base64url');
    const nonce = randomBytes(32).toString('base64url');
    const redirectURI = origin + '/api/v1/auth/callback';
    const flow = { provider, origin, linkUserId, linkSessionHash, client, nativeRedirect, noteReviewId, verifier, nonce, redirectURI, clientId: this.config[provider].client_id };
    const expires = new Date(Date.now() + FLOW_MS).toISOString();
    this.store.db.prepare('DELETE FROM oauth_flows WHERE expires_at <= ?').run(new Date().toISOString());
    this.store.db.prepare('INSERT INTO oauth_flows(hash,data,expires_at) VALUES(?,?,?)').run(sha(state), JSON.stringify(flow), expires);
    const descriptor = PROVIDERS[provider];
    const url = new URL(descriptor.authorization);
    const params = { response_type: 'code', client_id: flow.clientId, redirect_uri: redirectURI, scope: descriptor.scope, state, nonce };
    if (descriptor.pkce) Object.assign(params, { code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256' });
    // Apple mandates form_post whenever an email/name scope is requested. Its
    // metadata does not advertise PKCE, so don't claim it protects this flow.
    if (provider === 'apple') params.response_mode = 'form_post';
    else params.prompt = 'select_account';
    url.search = new URLSearchParams(params).toString();
    return { url: url.href, state };
  }
  async callback({ code, state, origin, cookieState, error } = {}) {
    if (!stateToken(state) || !stateToken(cookieState) || !equal(state, cookieState)) fail(400, 'oauth_state_mismatch', 'Sign-in could not be verified. Start again from Tormie.');
    // Atomic delete makes a flow single-use even if two callbacks arrive together.
    const row = this.store.db.prepare('DELETE FROM oauth_flows WHERE hash=? RETURNING data,expires_at').get(sha(state));
    if (!row || Date.parse(row.expires_at) <= Date.now()) fail(400, 'oauth_expired', 'This sign-in request expired or was already used. Start again.');
    let flow;
    try { flow = JSON.parse(row.data); } catch { fail(400, 'oauth_invalid_flow', 'Sign-in could not be verified. Start again.'); }
    if (flow.origin !== originURL(origin) || flow.clientId !== this.config[flow.provider]?.client_id || !this.isConfigured(flow.provider)) fail(400, 'oauth_invalid_flow', 'Sign-in configuration changed. Start again.');
    if (error) fail(400, 'oauth_cancelled', 'Sign-in was not completed. Start again when ready.');
    if (!bounded(code, 8192)) fail(400, 'oauth_code_missing', 'The provider did not return a valid sign-in code. Start again.');
    const descriptor = PROVIDERS[flow.provider], credentials = this.config[flow.provider];
    let stage = 'secret_sign';
    try {
      const secret = flow.provider === 'apple' ? await this.appleSecret(credentials) : credentials.client_secret;
      const body = new URLSearchParams({ grant_type: 'authorization_code', client_id: flow.clientId, client_secret: secret, code, redirect_uri: flow.redirectURI });
      if (descriptor.pkce) body.set('code_verifier', flow.verifier);
      stage = 'token_fetch';
      const response = await this.fetch(descriptor.token, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body: body.toString(), redirect: 'error', signal: AbortSignal.timeout(10000) });
      if (!response.ok) fail(401, 'oauth_exchange_failed', 'The provider could not complete sign-in. Start again.');
      stage = 'token_read';
      if (Number(response.headers.get('content-length')) > 1024 * 1024) fail(401, 'oauth_token_invalid', 'The provider sign-in response could not be verified.');
      const raw = await response.text();
      if (Buffer.byteLength(raw) > 1024 * 1024) fail(401, 'oauth_token_invalid', 'The provider sign-in response could not be verified.');
      let tokens;
      try { tokens = JSON.parse(raw); } catch { fail(401, 'oauth_token_invalid', 'The provider sign-in response could not be verified.'); }
      if (!bounded(tokens.id_token, 32768)) fail(401, 'oauth_token_invalid', 'The provider sign-in response could not be verified.');
      stage = 'jwt_verify';
      const { payload } = await jwtVerify(tokens.id_token, this.jwks(flow.provider), { issuer: descriptor.issuer, audience: flow.clientId, algorithms: ['RS256'], requiredClaims: ['iss', 'aud', 'sub', 'iat', 'exp', 'nonce'], maxTokenAge: '10m', clockTolerance: 30 });
      if (!equal(payload.nonce, flow.nonce) || !bounded(payload.sub, 255) || payload.iat > Math.floor(Date.now() / 1000) + 30 || (payload.azp && payload.azp !== flow.clientId) || (Array.isArray(payload.aud) && payload.aud.length > 1 && payload.azp !== flow.clientId)) fail(401, 'oauth_token_invalid', 'The provider sign-in response could not be verified.');
      const verified = payload.email_verified === true || payload.email_verified === 'true';
      if (!verified || !bounded(payload.email, 254)) fail(401, 'oauth_unverified_email', 'A verified provider email is required. Use your existing account to link this provider.');
      if (flow.linkSessionHash) {
        stage = 'link_session_check';
        const session = this.store.db.prepare("SELECT hash FROM sessions WHERE hash=? AND user_id=? AND kind='session' AND expires_at>?").get(flow.linkSessionHash, flow.linkUserId, new Date().toISOString());
        if (!session) fail(401, 'link_session_expired', 'The account session ended before linking finished. Sign in and start again.');
      }
      // Only signed ID-token claims reach identity resolution. Apple revocation
      // credentials are retained encrypted only after successful account resolution.
      stage = 'identity_resolution';
      const user = this.store.resolveIdentity({ provider: flow.provider, subject: payload.sub, email: payload.email, email_verified: verified, realm: descriptor.realm }, flow.linkUserId);
      if(flow.provider==='apple')this.retainApple(user.id,tokens,flow.clientId);
      return { user, provider:flow.provider, client: flow.client, nativeRedirect: flow.nativeRedirect, ...(flow.noteReviewId ? { noteReviewId: flow.noteReviewId } : {}), ...(flow.linkSessionHash ? { linkSessionHash: flow.linkSessionHash } : {}) };
    } catch (cause) {
      // Preserve intentionally scoped conflicts while redacting fetch/JWT details,
      // response bodies, codes, client secrets and private-key parsing errors.
      if (cause instanceof Fault) throw cause;
      // Emit only fixed vocabulary: even exception properties can originate
      // with a provider. Never pass the exception, its message or payload on.
      try {
        const metadata = { event: 'oauth_verification_failed', provider: flow.provider === 'apple' ? 'apple' : flow.provider === 'google' ? 'google' : 'unknown', stage };
        const code = cause?.code, claim = cause?.claim, reason = cause?.reason;
        if (DIAGNOSTIC_CODES.has(code)) metadata.code = code;
        if (DIAGNOSTIC_CLAIMS.has(claim)) metadata.claim = claim;
        if (DIAGNOSTIC_REASONS.has(reason)) metadata.reason = reason;
        this.diagnostic(metadata);
      } catch { /* Diagnostics must never change the redacted public failure. */ }
      fail(401, 'oauth_verification_failed', 'The provider sign-in response could not be verified. Start again.');
    }
  }
  jwks(provider) {
    if (!this.keysets.has(provider)) {
      const pinned = PROVIDERS[provider].jwks;
      this.keysets.set(provider, createRemoteJWKSet(new URL(pinned), { cacheMaxAge: 60 * 60 * 1000, cooldownDuration: 30000, timeoutDuration: 10000,
        [customFetch]: (url, options) => {
          if (String(url) !== pinned) fail(401, 'oauth_jwks_invalid', 'Provider keys could not be verified.');
          return this.fetch(url, { ...options, redirect: 'error' });
        } }));
    }
    return this.keysets.get(provider);
  }
  async appleSecret(credentials) {
    const key = await importPKCS8(credentials.private_key, 'ES256');
    return new SignJWT({}).setProtectedHeader({ alg: 'ES256', kid: credentials.key_id }).setIssuer(credentials.team_id).setAudience('https://appleid.apple.com').setSubject(credentials.client_id).setIssuedAt().setExpirationTime('5m').sign(key);
  }
}
