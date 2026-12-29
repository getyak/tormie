import { randomBytes, timingSafeEqual } from 'node:crypto';
import { emailAddress, fail, sha } from './store.mjs';

const CHALLENGE_TTL = 10 * 60_000;
const MAX_CHALLENGES = 1024;
const POLL_INTERVAL_SECONDS = 2;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const TOKEN_HASH = /^[0-9a-f]{64}$/;
const DEVICE_CODE = /^[A-Za-z0-9_-]{43}$/;
const API_TOKEN = /^tmk_[A-Za-z0-9_-]{43}$/;

const unavailable = () => fail(404, 'cli_device_unavailable', 'This CLI sign-in request is unavailable. Start a new login.');
const scopesFor = access => access === 'write' ? ['records:read', 'records:write'] : ['records:read'];
const pairCode = () => Array.from(randomBytes(8), byte => ALPHABET[byte & 31]).join('');
const normalizeCode = value => {
  if (typeof value !== 'string' || !/^[A-HJ-NP-Z2-9 -]{8,24}$/i.test(value.trim())) unavailable();
  const code = value.trim().replace(/[ -]/g, '').toUpperCase();
  if (code.length !== 8) unavailable();
  return code;
};

export class CliDeviceLogin {
  #devices = new Map();
  #codes = new Map();
  #commitments = new Set();

  constructor(store) {
    this.store = store;
  }

  start({ access, token_hash: tokenHash, expected_email: expectedEmail }) {
    if (!['read', 'write'].includes(access) || typeof tokenHash !== 'string' || tokenHash.length !== 64 || !TOKEN_HASH.test(tokenHash)) {
      fail(400, 'cli_device_invalid_request', 'Choose read or write access and supply a valid CLI token commitment.');
    }
    if (expectedEmail !== undefined) expectedEmail = emailAddress(typeof expectedEmail === 'string' ? expectedEmail.trim() : expectedEmail);
    const now = Date.now();
    for (const [deviceHash, flow] of this.#devices) {
      if (flow.expires > now) continue;
      this.#devices.delete(deviceHash);
      this.#codes.delete(flow.codeHash);
      this.#commitments.delete(flow.tokenHash);
    }
    if (this.#devices.size >= MAX_CHALLENGES) fail(429, 'rate_limited', 'Too many CLI sign-in requests. Try again shortly.', true);
    if (this.#commitments.has(tokenHash) || this.store.db.prepare('SELECT 1 FROM sessions WHERE hash=?').get(tokenHash)) {
      fail(409, 'cli_device_duplicate', 'Start a new CLI sign-in with a new token commitment.');
    }

    let code, codeHash;
    do {
      code = pairCode();
      codeHash = sha(code);
    } while (this.#codes.has(codeHash));
    const deviceCode = randomBytes(32).toString('base64url');
    const expires = now + CHALLENGE_TTL;
    const flow = { access, tokenHash, expectedEmail, codeHash, expires };
    this.#devices.set(sha(deviceCode), flow);
    this.#codes.set(codeHash, flow);
    this.#commitments.add(tokenHash);
    return {
      device_code: deviceCode,
      user_code: code.slice(0, 4) + '-' + code.slice(4),
      expires_at: new Date(expires).toISOString(),
      interval_seconds: POLL_INTERVAL_SECONDS,
    };
  }

  #verifyUserCode(session, userCode) {
    const flow = this.#codes.get(sha(normalizeCode(userCode)));
    if (!flow || flow.expires <= Date.now() || flow.user || flow.cancelled) unavailable();
    if (flow.expectedEmail !== undefined && flow.expectedEmail !== session.user.email) {
      fail(409, 'cli_device_account_mismatch', 'Sign in to the account selected in the CLI.');
    }
    return flow;
  }

  inspect(session, { user_code: userCode }) {
    const flow = this.#verifyUserCode(session, userCode);
    return { access: flow.access, scopes: scopesFor(flow.access), expires_at: new Date(flow.expires).toISOString() };
  }

  approve(session, { user_code: userCode }) {
    const flow = this.#verifyUserCode(session, userCode);
    flow.user = { id: session.user_id, email: session.user.email };
    delete flow.expectedEmail;
    return { approved: true };
  }

  #verifyDevice({ device_code: deviceCode, token }) {
    if (typeof deviceCode !== 'string' || deviceCode.length !== 43 || !DEVICE_CODE.test(deviceCode) ||
        typeof token !== 'string' || token.length !== 47 || !API_TOKEN.test(token)) unavailable();
    const flow = this.#devices.get(sha(deviceCode));
    if (!flow || flow.expires <= Date.now() ||
        !timingSafeEqual(Buffer.from(flow.tokenHash, 'hex'), Buffer.from(sha(token), 'hex'))) unavailable();
    return flow;
  }

  poll(input) {
    const flow = this.#verifyDevice(input);
    if (flow.cancelled) unavailable();
    if (!flow.user) return { status: 'pending' };
    if (flow.receipt) {
      let session;
      try {
        session = this.store.authenticate(input.token);
      } catch (error) {
        if (error.status !== 401) throw error;
        unavailable();
      }
      if (session.kind !== 'api' || session.user_id !== flow.user.id || session.user.email !== flow.user.email ||
          session.expires_at !== flow.receipt.expires_at || session.scopes.length !== flow.receipt.scopes.length ||
          flow.receipt.scopes.some(scope => !session.scopes.includes(scope))) unavailable();
      this.store.privacy.assertOpen(flow.user.id);
      return flow.receipt;
    }
    this.store.privacy.assertOpen(flow.user.id);
    if (this.store.publicUser(flow.user.id).email !== flow.user.email) unavailable();
    // Issuance and receipt publication are synchronous. Concurrent polls cannot
    // issue twice, and a spent verification code can never change the account.
    const { scopes, expires_at } = this.store.issueSession(flow.user.id, {
      kind: 'api', scopes: scopesFor(flow.access), days: 30, name: 'Tormie CLI', apiTokenHash: flow.tokenHash,
    });
    this.store.db.prepare('INSERT INTO cli_device_grants(hash) VALUES(?)').run(flow.tokenHash);
    flow.receipt = { status: 'approved', user: flow.user, scopes, expires_at };
    return flow.receipt;
  }

  cancel(input) {
    const flow = this.#verifyDevice(input);
    if (flow.receipt) fail(409, 'cli_device_already_issued', 'The CLI token was already issued. Revoke that token to sign out.');
    flow.cancelled = true;
    delete flow.user;
    delete flow.expectedEmail;
    return { cancelled: true };
  }
}
