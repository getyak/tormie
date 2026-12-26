import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import QRCode from 'qrcode';
import { fail, sha } from './store.mjs';

// A personal server has exactly one outstanding invitation. A restart retires it.
// Nothing in the database can be used to test guesses for a live six-digit code.
export function phonePairing(store, origin, { pin, now = Date.now } = {}) {
  const secret = randomBytes(32);
  const digest = value => createHmac('sha256', secret).update(value).digest();
  const deny = () => fail(400, 'invalid_phone_code', 'Get a new code on your server.');
  let active, timer;
  const reset = () => { clearTimeout(timer); active = undefined; };
  function current() {
    if (active && (now() >= active.deadline || !store.db.prepare(
      "SELECT 1 FROM sessions WHERE hash=? AND user_id=? AND kind='session' AND expires_at>?"
    ).get(active.issuer, active.owner, new Date(now()).toISOString()))) reset();
    return active;
  }
  return {
    async issue(session) {
      const code = String(randomInt(1_000_000)).padStart(6, '0');
      const id = randomBytes(16).toString('hex');
      const deadline = now() + 120_000;
      reset();
      active = { id, owner: session.user_id, issuer: session.hash, deadline, verifier: digest(code), remaining: 5 };
      timer = setTimeout(reset, 120_000).unref();
      const payload = { type: 'tormie-phone-v1', server: origin, code, ...(pin ? { pin } : {}) };
      const image = await QRCode.toDataURL(JSON.stringify(payload), {
        width: 640, margin: 4, errorCorrectionLevel: 'M', color: { dark: '#142c25', light: '#ffffff' }
      });
      if (current()?.id !== id) deny();
      return { id, ...payload, image, expires_at: new Date(deadline).toISOString() };
    },
    status(session, id) {
      const c = current();
      if (!c || c.id !== id || c.issuer !== session.hash) return { state: 'expired' };
      return { state: c.result ? 'connected' : 'waiting' };
    },
    redeem(input, device, assertOpen) {
      const c = current();
      if (!c || typeof input?.proof !== 'string' || !/^[a-f0-9]{64}$/.test(input.proof)
          || typeof input.code !== 'string' || !/^\d{6}$/.test(input.code)) deny();
      const receipt = digest(input.proof + input.code);
      if (c.result) {
        if (!timingSafeEqual(c.receipt, receipt)) deny();
        store.authenticate(c.result.token);
        return c.result;
      }
      if (!timingSafeEqual(c.verifier, digest(input.code))) {
        if (--c.remaining === 0) reset();
        deny();
      }
      assertOpen(c.owner);
      // No await between checking the verifier, consuming it and minting one device.
      c.result = store.transaction(() => store.issueSession(c.owner, { device }));
      c.receipt = receipt;
      delete c.verifier;
      return c.result;
    },
    cancel(input) {
      const c = current();
      if (c?.result && typeof input?.proof === 'string' && typeof input.code === 'string'
          && timingSafeEqual(c.receipt, digest(input.proof + input.code))) {
        const hash = sha(c.result.token);
        store.transaction(() => {
          store.sessionDevices.end(hash);
          store.db.prepare('DELETE FROM sessions WHERE hash=? AND user_id=?').run(hash, c.owner);
        });
        reset();
      }
      return { ok: true };
    },
    close: reset
  };
}
