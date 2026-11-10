import { escapeHTML as esc } from './api.mjs';
import { workspaceIdentity, identityKey } from './workspace-drafts.mjs';

/** Passwords exist only in the submitted form/request. Provider authorization
 * and native completion are host-owned; this module never handles OAuth tokens. */
export function createAccountSettings({ root, request, getIdentity, drafts, linkProvider, onNavigate = () => {}, onClose, openExternal }) {
  let identity = null, disposed = false, revision = 0, config = null, session = null, onboarding = null, busy = false, message = '', mutation = null, storage = drafts;
  const options = () => ({ identity: structuredClone(identity), expectedUserID: identity?.userId, expectedOrigin: identity?.origin, expectedGeneration: identity?.generation });
  function valid(token = revision) {
    if (disposed || token !== revision) return false;
    if (!identity || identityKey(identity) !== identityKey(workspaceIdentity(getIdentity()))) { revision++; root.replaceChildren(); root.textContent = 'Account changed. Reopen Account.'; return false; }
    return true;
  }
  const monitor = setInterval(() => { if (identity && !disposed) valid(); }, 500);
  function status(text) { message = text; const node = root.querySelector('[data-settings-status]'); if (node) node.textContent = text; }
  async function call(path, extra = {}, token = revision) {
    if (!valid(token)) throw new Error('Account changed. Reopen Account.');
    const response = await request(path, { ...extra, ...options() });
    if (!valid(token)) throw new Error('Account changed. Reopen Account.');
    return response;
  }
  function bind(selector, event, operation) {
    root.querySelectorAll(selector).forEach(node => node.addEventListener(event, e => {
      const token = revision; if (!valid(token)) return;
      // Run immediately, before any paint, so form credentials are captured only
      // by the deliberate submit and never copied into retained UI state.
      try { Promise.resolve(operation(e, node, token)).catch(error => { if (valid(token)) status(error.message || 'The action was not confirmed. Try again.'); }); }
      catch (error) { if (valid(token)) status(error.message || 'The action was not confirmed. Try again.'); }
    }));
  }
  async function act(operation) {
    if (busy || !valid()) return;
    const token = revision; busy = true; render();
    try { await operation(token); }
    catch (error) { if (valid(token)) status(error.message || 'The action was not confirmed. Try again.'); }
    finally { if (valid(token)) { busy = false; render(); } }
  }
  function canLink() {
    const native = linkProvider?.native === true || linkProvider?.mode === 'native';
    return typeof linkProvider === 'function' && config?.auth?.[native ? 'native_identity_linking' : 'identity_linking'] === true;
  }
  function render() {
    if (!valid()) return;
    root.hidden = false; root.classList.add('account-settings');
    const user = session?.user, providers = user?.providers || [];
    root.innerHTML = `<header class="as-header"><h2>Account</h2><button type="button" data-close-settings>Close</button></header>${user ? `<section aria-label="Current account"><h3>${esc(user.email)}</h3><p>${user.email_verified === true ? 'Verified email' : 'Email verification not confirmed by this service'}</p><p class="as-meta">Account ID: ${esc(user.id)}</p><p>Sign-in methods: ${esc(providers.join(', ') || 'Not reported')}</p></section><section aria-label="Sign-in session"><h3>Sign-in session</h3><p>${session.session?.expires_at ? `Current service session expires ${esc(new Date(session.session.expires_at).toLocaleString())}.` : 'This service did not report an interactive-session expiry.'}</p><p class="as-meta">${session.session?.realm ? `Service: ${esc(session.session.realm)}.` : ''} Session duration and renewal are managed by the service.</p></section><section aria-label="Password"><h3>${providers.includes('email') ? 'Change password' : 'Add a password'}</h3><form data-password-form><label>New password<input name="password" type="password" autocomplete="new-password" minlength="6" maxlength="1024" aria-label="New password" required></label><label>Confirm password<input name="confirmation" type="password" autocomplete="new-password" minlength="6" maxlength="1024" aria-label="Confirm password" required></label><button type="submit" ${busy ? 'disabled' : ''}>Save password</button><p>Uses this account. Passwords are never saved in local drafts.</p></form></section><section aria-label="Linked sign-in methods"><h3>Linked sign-in methods</h3><p>Use the same verified email (${esc(user.email)}). A different email belongs to a separate account.</p>${['google', 'apple'].map(provider => providers.includes(provider) ? `<p>${provider === 'google' ? 'Google' : 'Apple'} linked</p>` : config?.auth?.providers?.[provider] ? `<button type="button" data-link-provider="${provider}" ${busy || !canLink() ? 'disabled' : ''}>Link ${provider === 'google' ? 'Google' : 'Apple'}</button>` : '').join('')}${canLink() ? '' : '<p>Linking is unavailable in this client or service configuration.</p>'}</section><section aria-label="Getting started"><h3>Getting started</h3><p>${onboarding ? `${esc(onboarding.status)} · ${esc(onboarding.step)} · progress version ${onboarding.version}` : 'Progress is unavailable.'}</p><p>Open the guide to save a first note and explore optional connections.</p><button type="button" data-guide-continue ${busy || !onboarding || onboarding.status !== 'active' ? 'disabled' : ''}>Continue getting started</button><button type="button" data-guide-restart ${busy || !onboarding ? 'disabled' : ''}>Restart getting started</button>${onboarding?.status === 'active' ? '<button type="button" data-guide-skip>Skip getting started</button>' : ''}</section>` : message ? '<p>Account settings could not be opened.</p>' : '<p>Loading your account…</p>'}<p role="status" data-settings-status>${esc(message)}</p>`;
    root.setAttribute('aria-busy', String(busy));
    if (busy) root.querySelectorAll('button:not([data-close-settings]),input').forEach(node => { node.disabled = true; });
    bind('[data-close-settings]', 'click', () => { root.querySelectorAll('input[type=password]').forEach(input => { input.value = ''; }); revision++; if(onClose)onClose();else root.hidden = true; });
    bind('[data-password-form]', 'submit', (event, form) => {
      event.preventDefault(); if (busy) return;
      const password = form.elements.password.value, confirmation = form.elements.confirmation.value;
      if (password !== confirmation) { status('The passwords do not match.'); return; }
      if (password.length < 6) { status('Use at least 6 characters for your password.'); return; }
      form.elements.password.value = ''; form.elements.confirmation.value = '';
      return act(async token => {
        const response = await call('/auth/email/password', { method: 'POST', body: { password }, idempotencyKey: crypto.randomUUID() }, token);
        if (!valid(token)) return;
        if (response.user?.id !== identity.userId) throw new Error('The password update was not confirmed for this account.');
        session = { ...session, user: response.user }; status('Password updated.');
      });
    });
    bind('[data-link-provider]', 'click', (_, node) => act(async token => {
      if (!canLink()) throw new Error('Sign-in linking is unavailable here.');
      const captured = options(), email = session.user.email;
      await linkProvider(node.dataset.linkProvider, { ...captured, email, isCurrent: () => valid(token) });
      if (!valid(token)) return;
      // Completion-only native and browser flows are verified by their host.
      // Read service identity again; never infer a successful link from opening.
      const updated = await call('/auth/session', {}, token);
      if (updated.user?.id !== identity.userId) throw new Error('The linked account identity was not confirmed.');
      session = updated; status('Sign-in methods refreshed from the service.');
    }));
    bind('[data-guide-continue]', 'click', () => { onNavigate('onboarding'); });
    bind('[data-guide-restart]', 'click', () => act(token => updateGuide({ restart: true }, token)));
    bind('[data-guide-skip]', 'click', () => act(token => updateGuide({ status: 'skipped', step: 'finish' }, token)));
  }
  async function updateGuide(input, token) {
    const body = { expected_version: onboarding.version, ...input }, signature = JSON.stringify(body);
    if (mutation?.signature !== signature) { mutation = { signature, key: crypto.randomUUID() }; await storage.save('account-settings-onboarding-request', mutation); }
    if (!valid(token)) return;
    try {
      const response = await call('/onboarding', { method: 'PUT', body, idempotencyKey: mutation.key }, token);
      onboarding = response.onboarding; await storage.remove('account-settings-onboarding-request'); if (!valid(token)) return;
      mutation = null; status(input.restart ? 'Getting-started guide restarted.' : 'Getting-started guide skipped.');
      if (input.restart) onNavigate('onboarding');
    } catch (error) {
      if (error.status === 409 && valid(token)) { const response = await call('/onboarding', {}, token); onboarding = response.onboarding; mutation = null; await storage.remove('account-settings-onboarding-request'); if (valid(token)) status('The guide changed on another device. Latest progress is shown; try again.'); }
      else throw error;
    }
  }
  async function open() {
    if (disposed) return;
    identity = workspaceIdentity(getIdentity()); revision++; const token = revision;
    if (!identity) { root.replaceChildren(); root.textContent = 'Sign in to open Account.'; return; }
    storage = drafts.forIdentity?.(identity) || drafts; busy = false; message = ''; session = null; config = null; onboarding = null; render();
    try {
      const [configuration, account, progress, retry] = await Promise.all([call('/config', {}, token), call('/auth/session', {}, token), call('/onboarding', {}, token), storage.read('account-settings-onboarding-request')]);
      if (!valid(token)) return;
      if (account.user?.id !== identity.userId || account.session?.realm && new URL(account.session.realm).origin !== identity.origin) throw new Error('The service returned a different account or origin. Sign in to the intended account.');
      config = configuration; session = account; onboarding = progress.onboarding; mutation = retry; render();
    } catch (error) { if (valid(token)) { message = error.message || 'Account settings could not be opened.'; render(); } }
  }
  return { open, refresh: open, dispose() { if (disposed) return; disposed = true; revision++; clearInterval(monitor); root.replaceChildren(); } };
}
