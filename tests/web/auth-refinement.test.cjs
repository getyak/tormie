'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { workspace } = require('./helpers/workspace.cjs');

// All requests below are route-backed synthetic fixtures. No provider is opened.
async function signIn(t, providers = { email: true, google: false, apple: false }, options = {}) {
  const fixture = await workspace(t, { signedIn: false, count: 0, ...options });
  await fixture.page.route('**/api/v1/config', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ auth: { mode: 'server', providers, ...(options.sharedSignIn ? { shared_sign_in: options.sharedSignIn } : {}) }, capabilities: {} }) }));
  await fixture.page.reload();
  await fixture.page.locator('.auth-card').waitFor();
  return fixture;
}

test('email is one primary action and unavailable providers do not occupy the sign-in screen', async t => {
  const { page } = await signIn(t);
  assert.equal(await page.locator('[data-provider]').count(), 0);
  assert.equal(await page.locator('.auth-card .solid-button').count(), 1);
  assert.equal(await page.locator('link[href="/design/workspace-auth.css"]').count(), 1);
  assert.equal(await page.locator('#authSubmit').innerText(), 'Sign in');
  assert.equal(await page.getByRole('button', { name: 'Create an account', exact: true }).isVisible(), true);
  assert.equal(await page.locator('a[href*=demo], #startup-demo').count(), 0);
  // Under load the finite welcome animation can finish before these controls are inspected.
  assert.ok(['once', 'none'].includes(await page.locator('.auth-card tormie-companion').getAttribute('motion')));
});

test('the browser tab title follows sign-in and workspace state', async t => {
  const { page } = await signIn(t);
  assert.equal(await page.title(), 'Tormie · Sign in');
  await page.getByLabel('Email', { exact: true }).fill('synthetic@example.test');
  await page.getByLabel('Password', { exact: true }).fill('synthetic-password');
  await page.locator('#authSubmit').click();
  await page.locator('#workspace').waitFor();
  assert.equal(await page.title(), 'Tormie · Records');
});

test('local Google and Apple entrances finish on the configured shared origin with an explicit destination', async t => {
  const origin = 'https://shared.tormie.test:18443';
  const { page } = await signIn(t, undefined, { sharedSignIn: { origin, available: true, providers: { google: true, apple: true } } });
  for (const provider of ['google', 'apple']) {
    if (provider === 'apple') await page.goBack();
    const button = page.getByRole('button', { name: 'Continue with ' + (provider === 'google' ? 'Google' : 'Apple'), exact: true });
    assert.equal(await button.isEnabled(), true);
    assert.equal(await button.getAttribute('aria-describedby'), 'sharedSignInScope');
    assert.match(await page.locator('#sharedSignInScope').innerText(), /shared workspace.*Email sign-in stays local/);
    await page.route(origin + '/api/v1/auth/' + provider + '/start', route => route.fulfill({ contentType: 'text/html', body: '<p>Synthetic shared sign-in entrance</p>' }));
    await button.click();
    await page.waitForURL(origin + '/api/v1/auth/' + provider + '/start');
    assert.equal(new URL(page.url()).search, '');
  }
});

test('unavailable discovery has an honest shared-workspace link, while unsafe and duplicate destinations stay absent', async t => {
  const origin = 'https://shared.tormie.test';
  const { page } = await signIn(t, undefined, { sharedSignIn: { origin, available: false, providers: { google: false, apple: false } } });
  assert.equal(await page.locator('[data-provider]').count(), 0);
  assert.equal(await page.getByRole('link', { name: 'Open shared workspace', exact: true }).getAttribute('href'), origin + '/');
  for (const [providers, sharedOrigin] of [
    [{ email: true, google: false, apple: false }, 'javascript:alert(1)'],
    [{ email: true, google: false, apple: false }, origin + '/?token=secret'],
    [{ email: true, google: true, apple: true }, origin],
  ]) {
    await page.route('**/api/v1/config', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ auth: { providers, shared_sign_in: { origin: sharedOrigin, available: true, providers: { google: true, apple: true } } } }) }));
    await page.reload();
    await page.locator('.auth-card').waitFor();
    assert.equal(await page.locator('[data-shared-provider]').count(), 0);
    assert.equal(await page.locator('#sharedSignInScope').count(), 0);
  }
});

test('configured providers lead and disabled email is not offered', async t => {
  const { page } = await signIn(t, { email: true, google: { enabled: true }, apple: false });
  assert.equal(await page.locator('[data-provider]').count(), 1);
  const google = page.getByRole('button', { name: 'Continue with Google', exact: true });
  assert.equal(await google.isEnabled(), true);
  assert.equal(await page.locator('#authForm').isVisible(), false);
  assert.equal(await page.locator('#emailToggle').isVisible(), true);
  await page.route('**/api/v1/auth/google/start', route => route.fulfill({ contentType: 'text/html', body: '<p>Synthetic provider entrance</p>' }));
  await google.click();
  await page.waitForURL('**/api/v1/auth/google/start');
  await page.goBack();
  await page.route('**/api/v1/config', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ auth: { providers: { email: false, apple: true } } }) }));
  await page.reload();
  await page.getByRole('button', { name: 'Continue with Apple', exact: true }).waitFor();
  assert.equal(await page.locator('#authForm').count(), 0);
  assert.equal(await page.locator('#switchAuth').count(), 0);
  assert.equal(await page.locator('#emailToggle').count(), 0);
  assert.equal(await page.locator('[data-provider="apple"] svg').count(), 1);
});

for (const width of [320, 778, 1440]) test(`provider-first sign-in at ${width}px preserves email input across keyboard toggles`, async t => {
  const { page } = await signIn(t, ['email', 'apple', 'google'], { viewport: { width, height: 640 } });
  const compact = width < 760;
  assert.equal(await page.locator('.auth-scene').isVisible(), !compact);
  assert.equal(await page.locator('.auth-card tormie-companion').isVisible(), compact);
  const toggle = page.getByRole('button', { name: 'Continue with email', exact: true });
  const google = page.getByRole('button', { name: 'Continue with Google', exact: true });
  const apple = page.getByRole('button', { name: 'Continue with Apple', exact: true });
  const [first, second, last] = await Promise.all([google, apple, toggle].map(control => control.boundingBox()));
  assert.ok(first.y + first.height <= second.y && second.y + second.height <= last.y);
  assert.equal(first.width, second.width);
  assert.ok(last.y + last.height <= 640);
  assert.equal(await page.locator('.auth-card [data-provider] svg[aria-hidden=true]').count(), 2);
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(await page.locator('#authEmail').isVisible(), false);
  await toggle.press('Enter');
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'authEmail');
  assert.ok(await page.locator('#authSubmit').evaluate(button => button.getBoundingClientRect().bottom <= innerHeight));
  assert.ok(await page.locator('[data-provider="google"] svg').evaluate(icon => getComputedStyle(icon).stroke === 'none'));
  await page.locator('#authEmail').fill('synthetic@example.test');
  await toggle.press('Space');
  assert.equal(await page.locator('#authEmail').isVisible(), false);
  await toggle.click();
  assert.equal(await page.locator('#authEmail').inputValue(), 'synthetic@example.test');
  assert.ok(await page.locator('.auth-screen').evaluate(node => node.scrollWidth <= node.clientWidth));
});

test('failed email sign-in preserves the mounted form and details with an announced recovery', async t => {
  const { page } = await signIn(t, { email: true, google: true, apple: false });
  await page.locator('#emailToggle').click();
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  await page.route('**/api/v1/auth/email/login', async route => {
    await pending;
    await route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: { code: 'invalid_credentials', message: 'The email or password did not match.' } }) });
  });
  await page.getByLabel('Email', { exact: true }).fill('synthetic@example.test');
  await page.getByLabel('Password', { exact: true }).fill('synthetic-password-only');
  await page.locator('#authForm').evaluate(node => { node.dataset.preserved = 'yes'; });
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('#authForm').getAttribute('aria-busy') === 'true');
  assert.equal(await page.locator('#authSubmit').isDisabled(), true);
  assert.equal(await page.locator('#switchAuth').isDisabled(), true);
  assert.equal(await page.locator('[data-provider]').isDisabled(), true);
  assert.equal(await page.locator('#emailToggle').isDisabled(), true);
  release();
  await page.getByRole('alert').filter({ hasText: 'The email or password did not match.' }).waitFor();
  await page.evaluate(() => Promise.allSettled(document.getAnimations().map(animation => animation.finished)));
  assert.equal(await page.locator('#authForm').getAttribute('data-preserved'), 'yes');
  assert.equal(await page.getByLabel('Email', { exact: true }).inputValue(), 'synthetic@example.test');
  assert.equal(await page.getByLabel('Password', { exact: true }).inputValue(), 'synthetic-password-only');
  assert.match(await page.locator('#authRecovery').innerText(), /try again/i);
  assert.equal(await page.locator('#authForm').getAttribute('aria-busy'), 'false');
  assert.equal(await page.locator('#authSubmit').isEnabled(), true);
  assert.match(await page.locator('#authPassword').getAttribute('aria-describedby'), /authError/);
  assert.equal(await page.locator('#authSubmit').evaluate(node => node === document.activeElement), true);
  await page.getByRole('button', { name: 'Create an account', exact: true }).click();
  assert.equal(await page.locator('#authPassword').getAttribute('autocomplete'), 'new-password');
  assert.equal(await page.getByLabel('Password', { exact: true }).inputValue(), 'synthetic-password-only');
});

test('composition Enter does not submit and ordinary Enter recovers using the same form', async t => {
  const { page } = await signIn(t);
  let submissions = 0;
  await page.route('**/api/v1/auth/email/login', route => {
    submissions++;
    return route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: { message: 'Synthetic sign-in rejection.' } }) });
  });
  await page.getByLabel('Email', { exact: true }).fill('synthetic@example.test');
  await page.getByLabel('Password', { exact: true }).fill('synthetic-password-only');
  await page.locator('#authPassword').dispatchEvent('compositionstart');
  await page.locator('#authPassword').press('Enter');
  assert.equal(submissions, 0);
  await page.locator('#authPassword').dispatchEvent('compositionend');
  await page.locator('#authPassword').press('Enter');
  await page.getByText('Synthetic sign-in rejection.', { exact: true }).waitFor();
  assert.equal(submissions, 1);
});

test('phone and reduced-motion sign-in keeps the next action visible and motion finite', async t => {
  const { page } = await signIn(t, { email: true, google: false, apple: false }, { viewport: { width: 320, height: 640 } });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.locator('#authSubmit').scrollIntoViewIfNeeded();
  assert.equal(await page.locator('#authSubmit').evaluate(node => { const rect = node.getBoundingClientRect(); return rect.top >= 0 && rect.bottom <= innerHeight; }), true);
  assert.equal(await page.locator('.auth-card tormie-companion img').evaluate(node => getComputedStyle(node).animationName), 'none');
  assert.equal(await page.locator('[motion="loop"]').count(), 0);
  await page.route('**/api/v1/auth/email/login', route => route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: { message: 'The email or password did not match. Please check the address and password before trying again.' } }) }));
  await page.getByLabel('Email', { exact: true }).fill('synthetic@example.test');
  await page.getByLabel('Password', { exact: true }).fill('synthetic-password-only');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.locator('#authError').waitFor();
  assert.equal(await page.locator('#authSubmit').evaluate(node => { const rect = node.getBoundingClientRect(); return rect.top >= 0 && rect.bottom <= innerHeight; }), true);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.locator('#authError').waitFor();
  await page.evaluate(() => Promise.allSettled(document.getAnimations().map(animation => animation.finished)));
  assert.equal(await page.locator('#authSubmit').evaluate(node => { const rect = node.getBoundingClientRect(); return rect.top >= 0 && rect.bottom <= innerHeight; }), true);
});

test('account linking retains explicit link intent and filters unconfigured choices', async t => {
  const { page, user } = await workspace(t, { count: 0 });
  await page.route('**/api/v1/config', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ auth: { providers: ['email', 'google'] }, capabilities: {} }) }));
  await page.reload();
  await page.getByRole('button', { name: 'Open account', exact: true }).click();
  await page.locator('#accountDetails summary').click();
  assert.equal(await page.locator('#accountDetails [data-provider]').count(), 1);
  await page.route('**/api/v1/auth/google/start?*', route => route.fulfill({ contentType: 'text/html', body: '<p>Synthetic explicit link entrance</p>' }));
  await page.getByRole('button', { name: 'Link Google', exact: true }).click();
  await page.waitForURL(url => url.pathname === '/api/v1/auth/google/start' && url.searchParams.get('link') === 'true' && url.searchParams.get('owner') === user.id);
});

test('registration confirmation is a status and returns to sign-in without clearing details', async t => {
  const { page } = await signIn(t);
  await page.route('**/api/v1/auth/email/register', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ confirmation_required: true }) }));
  await page.getByRole('button', { name: 'Create an account', exact: true }).click();
  await page.getByLabel('Email', { exact: true }).fill('synthetic@example.test');
  await page.getByLabel('Password', { exact: true }).fill('synthetic-password-only');
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await page.getByRole('status').filter({ hasText: 'Check your email to finish creating your account.' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Sign in', exact: true }).isEnabled(), true);
  assert.equal(await page.getByLabel('Email', { exact: true }).inputValue(), 'synthetic@example.test');
  assert.equal(await page.getByLabel('Password', { exact: true }).inputValue(), 'synthetic-password-only');
  assert.equal(await page.locator('#authPassword').getAttribute('autocomplete'), 'current-password');
});

test('registration accepts six characters and prevents shorter passwords from being sent', async t => {
  const { page, calls } = await signIn(t);
  await page.getByRole('button', { name: 'Create an account', exact: true }).click();
  await page.getByLabel('Email', { exact: true }).fill('six-character-synthetic@example.test');
  await page.getByLabel('Password', { exact: true }).pressSequentially('abc12');
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  assert.equal(calls.filter(call => call.endpoint === '/auth/email/register').length, 0);
  await page.getByLabel('Password', { exact: true }).pressSequentially('3');
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await page.locator('#captureForm').waitFor();
  const registered = calls.filter(call => call.endpoint === '/auth/email/register');
  assert.equal(registered.length, 1);
  assert.equal(registered[0].body.password, 'abc123');
});

test('registration explains the password rule before submission and resting fields remain distinct', async t => {
  const { page } = await signIn(t, undefined, { viewport: { width: 320, height: 640 } });
  assert.equal(await page.locator('#authPasswordHint').isVisible(), false);
  await page.getByRole('button', { name: 'Create an account', exact: true }).click();
  assert.equal(await page.locator('#authPasswordHint').isVisible(), true);
  assert.match(await page.locator('#authPasswordHint').innerText(), /at least 6 characters/i);
  assert.match(await page.locator('#authPassword').getAttribute('aria-describedby'), /authPasswordHint/);
  await page.mouse.move(0, 0);
  const restingContrast = await page.locator('#authEmail').evaluate(node => {
    const color = getComputedStyle(node).borderTopColor.match(/[\d.]+/g).slice(0, 3).map(Number);
    const linear = color.map(value => { const channel = value / 255; return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4; });
    return 1.05 / (linear[0] * .2126 + linear[1] * .7152 + linear[2] * .0722 + .05);
  });
  assert.equal(restingContrast >= 3, true);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.emulateMedia({ colorScheme: 'dark', forcedColors: 'active' });
  assert.equal(await page.locator('#authEmail').evaluate(node => {
    const style = getComputedStyle(node);
    return style.borderTopStyle === 'solid' && style.borderTopColor !== style.backgroundColor;
  }), true);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
});

test('field descriptions include only visible guidance for the current authentication mode', async t => {
  const { page, context } = await signIn(t);
  let cdp;
  const passwordDescription = async () => {
    const document = await cdp.send('DOM.getDocument');
    const element = await cdp.send('DOM.querySelector', { nodeId: document.root.nodeId, selector: '#authPassword' });
    const tree = await cdp.send('Accessibility.getPartialAXTree', { nodeId: element.nodeId, fetchRelatives: false });
    return tree.nodes[0].description?.value || '';
  };
  if (process.env.TORMIE_TEST_BROWSER !== 'webkit') {
    cdp = await context.newCDPSession(page);
    t.after(async () => { if (!page.isClosed()) await cdp.detach(); });
    assert.equal(await passwordDescription(), '');
  }
  assert.equal(await page.locator('#authEmail').getAttribute('aria-describedby'), null);
  assert.equal(await page.locator('#authPassword').getAttribute('aria-describedby'), null);
  await page.getByRole('button', { name: 'Create an account', exact: true }).click();
  assert.equal(await page.locator('#authPassword').getAttribute('aria-describedby'), 'authPasswordHint');
  if (cdp) assert.equal(await passwordDescription(), 'Use at least 6 characters.');
  await page.route('**/api/v1/auth/email/register', route => route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: { message: 'Synthetic registration validation error.' } }) }));
  await page.getByLabel('Email', { exact: true }).fill('synthetic@example.test');
  await page.getByLabel('Password', { exact: true }).fill('synthetic-password-only');
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('#authForm').getAttribute('aria-busy') === 'false');
  assert.equal(await page.locator('#authPassword').getAttribute('aria-describedby'), 'authPasswordHint authError authRecovery');
  assert.equal(await page.locator('#authEmail').getAttribute('aria-describedby'), 'authError authRecovery');
  if (cdp) assert.match(await passwordDescription(), /^Use at least 6 characters\. Synthetic registration validation error\./);
  await page.getByRole('button', { name: 'I already have an account', exact: true }).click();
  assert.equal(await page.locator('#authPassword').getAttribute('aria-describedby'), null);
  assert.equal(await page.locator('#authEmail').getAttribute('aria-describedby'), null);
  if (cdp) assert.equal(await passwordDescription(), '');
});

test('ordinary registration transport interruption has an honest sign-in recovery while explicit 4xx keeps registration', async t => {
  const { page } = await signIn(t);
  await page.route('**/api/v1/auth/email/register', route => route.abort('failed'), { times: 1 });
  await page.getByRole('button', { name: 'Create an account', exact: true }).click();
  await page.getByLabel('Email', { exact: true }).fill('synthetic@example.test');
  await page.getByLabel('Password', { exact: true }).fill('synthetic-password-only');
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('#authForm').getAttribute('aria-busy') === 'false');
  assert.match(await page.locator('#authError').textContent(), /creation was not confirmed/i);
  assert.match(await page.locator('#authRecovery').textContent(), /may have completed/i);
  assert.equal(await page.getByRole('button', { name: 'Sign in', exact: true }).isEnabled(), true);
  assert.equal(await page.getByLabel('Email', { exact: true }).inputValue(), 'synthetic@example.test');
  assert.equal(await page.getByLabel('Password', { exact: true }).inputValue(), 'synthetic-password-only');
  assert.equal(await page.locator('#authPassword').getAttribute('minlength'), '6');
  assert.equal(await page.locator('#authPasswordHint').isVisible(), false);
  assert.equal(await page.locator('#authPassword').getAttribute('aria-describedby'), 'authError authRecovery');
  await page.route('**/api/v1/auth/email/register', route => route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: { message: 'Synthetic registration validation error.' } }) }));
  await page.getByRole('button', { name: 'Create an account', exact: true }).click();
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('#authForm').getAttribute('aria-busy') === 'false');
  assert.equal(await page.locator('#authError').textContent(), 'Synthetic registration validation error.');
  assert.equal(await page.getByRole('button', { name: 'Create account', exact: true }).isEnabled(), true);
  assert.equal(await page.locator('#authPassword').getAttribute('minlength'), '6');
  assert.equal(await page.locator('#authPasswordHint').isVisible(), true);
});

test('a held email request times out, preserves details and can be retried without a late sign-in', async t => {
  const { page } = await signIn(t);
  await page.clock.install();
  let release, started;
  const pending = new Promise(resolve => { release = resolve; });
  const requestStarted = new Promise(resolve => { started = resolve; });
  t.after(() => release());
  await page.route('**/api/v1/auth/email/login', async route => {
    started(); await pending;
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ user: { id: 'synthetic-late-account', email: 'late@example.test' } }) }).catch(() => {});
  }, { times: 1 });
  await page.getByLabel('Email', { exact: true }).fill('synthetic@example.test');
  await page.getByLabel('Password', { exact: true }).fill('synthetic-password-only');
  assert.equal(await page.locator('#cancelAuth').isVisible(), false);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await requestStarted;
  assert.equal(await page.getByRole('button', { name: 'Cancel sign-in', exact: true }).isEnabled(), true);
  await page.clock.fastForward(20_001);
  await page.waitForFunction(() => document.querySelector('#authForm').getAttribute('aria-busy') === 'false');
  assert.match(await page.locator('#authError').textContent(), /not confirmed/i);
  assert.equal(await page.getByLabel('Email', { exact: true }).inputValue(), 'synthetic@example.test');
  assert.equal(await page.getByLabel('Password', { exact: true }).inputValue(), 'synthetic-password-only');
  assert.equal(await page.locator('#cancelAuth').isVisible(), false);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.locator('#recordList').waitFor();
  release();
  await page.getByRole('button', { name: 'Open account', exact: true }).click();
  assert.equal(await page.locator('#accountDialog').getByText('synthetic@example.test', { exact: true }).isVisible(), true);
  assert.equal(await page.getByText('late@example.test', { exact: true }).count(), 0);
});

test('registration cancel is honest and a transport that resolves late cannot replace a newer account attempt', async t => {
  const { page } = await signIn(t);
  // Deliberately ignore AbortSignal for this one synthetic response to exercise
  // the attempt guard independently from browser fetch cancellation.
  await page.evaluate(() => {
    const originalFetch = window.fetch;
    window.fetch = (url, options) => String(url).endsWith('/auth/email/register') ? new Promise(resolve => {
      window.finishSyntheticRegistration = () => resolve(Response.json({ user: { id: 'synthetic-old-account', email: 'old@example.test' } }));
    }) : originalFetch(url, options);
  });
  await page.getByRole('button', { name: 'Create an account', exact: true }).click();
  await page.getByLabel('Email', { exact: true }).fill('synthetic@example.test');
  await page.getByLabel('Password', { exact: true }).fill('synthetic-password-only');
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await page.getByRole('button', { name: 'Cancel account creation', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('#authForm').getAttribute('aria-busy') === 'false');
  assert.match(await page.locator('#authError').textContent(), /creation.*not confirmed/i);
  assert.match(await page.locator('#authRecovery').textContent(), /may.*created|may.*complete/i);
  assert.equal(await page.getByLabel('Password', { exact: true }).inputValue(), 'synthetic-password-only');
  assert.equal(await page.getByRole('button', { name: 'Sign in', exact: true }).isEnabled(), true);
  let release, started;
  const pending = new Promise(resolve => { release = resolve; });
  const requestStarted = new Promise(resolve => { started = resolve; });
  t.after(() => release());
  await page.route('**/api/v1/auth/email/login', async route => { started(); await pending; await route.fallback(); }, { times: 1 });
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await requestStarted;
  await page.evaluate(() => window.finishSyntheticRegistration());
  assert.equal(await page.locator('#authForm').getAttribute('aria-busy'), 'true');
  assert.equal(await page.locator('#recordList').count(), 0);
  release();
  await page.locator('#recordList').waitFor();
  await page.getByRole('button', { name: 'Open account', exact: true }).click();
  assert.equal(await page.locator('#accountDialog').getByText('synthetic@example.test', { exact: true }).isVisible(), true);
  assert.equal(await page.getByText('old@example.test', { exact: true }).count(), 0);
});

test('the HTML opening screen survives a held stylesheet and offers a safe retry', async t => {
  const { page, calls } = await signIn(t);
  await page.clock.install();
  let release, started;
  const pending = new Promise(resolve => { release = resolve; });
  const requested = new Promise(resolve => { started = resolve; });
  t.after(() => release());
  await page.route('**/design/workspace.css', async route => {
    started();
    await pending;
    await route.continue().catch(() => {});
  }, { times: 1 });
  const reload = page.reload({ waitUntil: 'commit' });
  await requested;
  const opening = page.getByText('Opening Tormie…', { exact: true });
  await opening.waitFor({ timeout: 2_000 });
  assert.equal(await page.locator('#authForm').isVisible(), false);
  await page.clock.fastForward(10_001);
  await page.getByText('This is taking longer than expected.', { exact: true }).waitFor();
  const retry = page.getByRole('link', { name: 'Retry', exact: true });
  assert.equal(await retry.isVisible(), false);
  await page.clock.fastForward(10_000);
  await retry.waitFor();
  assert.equal(await page.locator('#startup-screen').getByRole('status').innerText(), 'Tormie is still taking longer than expected. You can retry.');
  await reload;
  await retry.click();
  release();
  await page.locator('#authForm').waitFor();
  assert.equal(calls.filter(call => call.method === 'POST').length, 0);
});

test('a failed bootstrap script leaves an actionable first screen', async t => {
  const { page } = await signIn(t);
  await page.route('**/boot.js', route => route.abort(), { times: 1 });
  await page.reload();
  const screen = page.locator('#startup-screen');
  await screen.getByRole('status').filter({ hasText: /^Tormie could not load\. Try opening it again\.$/ }).waitFor();
  assert.equal(await screen.getByText('Opening Tormie…', { exact: true }).count(), 0);
  await page.getByRole('link', { name: 'Retry', exact: true }).click();
  await page.locator('#authForm').waitFor();
});

test('desktop Notes can retry a timed-out initial page without losing the draft', async t => {
  const { page, context, calls, records } = await workspace(t, { count: 1 });
  await page.clock.install();
  await context.route('**/api/v1/config', route => route.fulfill({ json: {
    auth: { providers: { email: true } }, capabilities: { desktop_application: true, shared_workspace: true },
  } }));
  let release, started;
  const pending = new Promise(resolve => { release = resolve; });
  const requested = new Promise(resolve => { started = resolve; });
  t.after(() => release());
  // The fallback workspace may read Notes before desktop initialization completes.
  await page.route(url => url.pathname === '/api/v1/records' && url.searchParams.get('sort') === 'newest', async route => {
    started(); await pending; await route.continue().catch(() => {});
  }, { times: 1 });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await requested;
  await page.clock.runFor(200);
  const feed = page.getByRole('region', { name: 'Saved notes' });
  await feed.getByText('Loading notes…', { exact: true }).waitFor();
  await page.locator('[data-capture-rest]').click();
  const draft = page.getByRole('textbox', { name: 'New record', exact: true });
  await draft.fill('Synthetic unsent startup draft');
  await page.clock.fastForward(20_001);
  await feed.getByText('Notes did not load in time.', { exact: false }).waitFor();
  assert.equal(await feed.getByText('A place for your first note.', { exact: true }).isVisible(), false);
  await feed.getByRole('button', { name: 'Try again', exact: true }).click();
  await feed.getByText(records[0].text, { exact: true }).waitFor();
  assert.equal(await draft.innerText(), 'Synthetic unsent startup draft');
  assert.equal(calls.filter(call => call.method === 'POST').length, 0);
});

for (const endpoint of ['config', 'auth/session']) test(`held ${endpoint} boot is bounded and a later retry ignores the old result`, async t => {
  const { page } = await signIn(t);
  await page.clock.install();
  let release, started;
  const pending = new Promise(resolve => { release = resolve; });
  const requestStarted = new Promise(resolve => { started = resolve; });
  t.after(() => release());
  await page.route('**/api/v1/' + endpoint, async route => {
    started(); await pending;
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify(endpoint === 'config' ? { auth: { providers: { email: false } } } : { user: { id: 'synthetic-late-session', email: 'late-session@example.test' } }) }).catch(() => {});
  }, { times: 1 });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await requestStarted;
  assert.equal(await page.getByRole('button', { name: 'Cancel opening Tormie', exact: true }).isEnabled(), true);
  await page.clock.fastForward(10_001);
  const liveStatus = page.getByRole('status').filter({ hasText: 'This is taking longer than expected.' });
  await liveStatus.waitFor();
  assert.equal(await liveStatus.evaluate(node => !!node.closest('[aria-busy=true]')), false);
  await page.clock.fastForward(10_000);
  await page.getByRole('button', { name: 'Try again', exact: true }).waitFor();
  assert.match(await page.getByRole('alert').textContent(), /not confirmed|did not respond/i);
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await page.locator('#authForm').waitFor();
  release();
  assert.equal(await page.locator('#authForm').isVisible(), true);
  assert.equal(await page.locator('#recordList').count(), 0);
});

test('pending boot can be canceled and its late session cannot replace a later signed-in account', async t => {
  const { page } = await signIn(t);
  await page.clock.install();
  await page.addInitScript(() => {
    const originalFetch = window.fetch;
    let held = false;
    window.fetch = (url, options) => String(url).endsWith('/auth/session') && !held ? (held = true, new Promise(resolve => {
      window.finishSyntheticBoot = () => {
        const response = Response.json({ user: { id: 'synthetic-old-session', email: 'old-session@example.test' } });
        const originalJSON = response.json.bind(response);
        response.json = async () => { const value = await originalJSON(); window.syntheticLateBootRead = true; return value; };
        resolve(response);
      };
    })) : originalFetch(url, options);
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => typeof window.finishSyntheticBoot === 'function');
  await page.getByRole('button', { name: 'Cancel opening Tormie', exact: true }).click();
  await page.getByRole('button', { name: 'Try again', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await page.locator('#authForm').waitFor();
  await page.getByLabel('Email', { exact: true }).fill('synthetic@example.test');
  await page.getByLabel('Password', { exact: true }).fill('synthetic-password-only');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.locator('#recordList').waitFor();
  await page.locator('#recordList').evaluate(node => { node.dataset.retained = 'newer-account'; });
  await page.evaluate(() => window.finishSyntheticBoot());
  await page.waitForFunction(() => window.syntheticLateBootRead);
  assert.equal(await page.locator('#recordList').getAttribute('data-retained'), 'newer-account');
  await page.getByRole('button', { name: 'Open account', exact: true }).click();
  assert.equal(await page.locator('#accountDialog').getByText('synthetic@example.test', { exact: true }).isVisible(), true);
  assert.equal(await page.getByText('old-session@example.test', { exact: true }).count(), 0);
  assert.equal(await page.locator('#retryBoot').count(), 0);
});

test('no configured entrance offers an honest retry without sample accounts', async t => {
  const { page } = await signIn(t, { email: false, google: false, apple: false });
  await page.getByRole('alert').filter({ hasText: 'Sign-in is not available on this service yet.' }).waitFor();
  assert.equal(await page.locator('#authForm, [data-provider]').count(), 0);
  assert.equal(await page.getByRole('button', { name: 'Try again', exact: true }).isEnabled(), true);
  assert.equal(await page.locator('a[href*=demo], #startup-demo').count(), 0);
  await page.route('**/api/v1/config', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ auth: { providers: { email: true } } }) }));
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await page.locator('#authForm').waitFor();
});

test('narrow touch dark sign-in keeps 44px targets, readable feedback and no light islands', async t => {
  const { page } = await signIn(t, undefined, { viewport: { width: 390, height: 844 }, hasTouch: true });
  await page.emulateMedia({ colorScheme: 'dark' });
  const contrast = (foreground, background) => {
    const channels = color => color.match(/[\d.]+/g).slice(0, 3).map(Number).map(value => {
      const channel = value / 255;
      return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4;
    });
    const luminance = color => channels(color).reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0);
    const values = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
    return (values[0] + .05) / (values[1] + .05);
  };
  const smallControls = selector => page.evaluate(selector => {
    const root = document.querySelector(selector);
    if (!root) return [{ label: 'missing root', width: 0, height: 0 }];
    return [...root.querySelectorAll('button, summary, input:not([type=checkbox]):not([type=radio]), select, a[href], [role=button]')]
      .filter(node => {
        if (node.disabled) return false;
        const rect = node.getBoundingClientRect();
        const style = getComputedStyle(node);
        return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden' && !node.closest('[hidden]');
      })
      .map(node => {
        const rect = node.getBoundingClientRect();
        return { label: (node.getAttribute('aria-label') || node.textContent || node.tagName).trim().slice(0, 24), width: Math.round(rect.width), height: Math.round(rect.height) };
      })
      .filter(item => item.width < 44 || item.height < 44);
  }, selector);
  const lightIslands = selector => page.evaluate(selector => {
    const root = document.querySelector(selector);
    if (!root) return [{ label: 'missing root' }];
    const parse = color => { const match = (color || '').match(/rgba?\(([^)]+)\)/); if (!match) return null; const parts = match[1].split(/[ ,/]+/).filter(Boolean).map(Number); return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 }; };
    return [root, ...root.querySelectorAll('*')].filter(node => {
      const rect = node.getBoundingClientRect();
      if (rect.width < 30 || rect.height < 18) return false;
      const style = getComputedStyle(node);
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0 || node.closest('[hidden]')) return false;
      const bg = parse(style.backgroundColor);
      if (!bg || bg.a < 0.5) return false;
      return 0.2126 * bg.r + 0.7152 * bg.g + 0.0722 * bg.b > 195;
    }).map(node => ({ tag: node.tagName.toLowerCase(), className: String(node.className), bg: getComputedStyle(node).backgroundColor }));
  }, selector);
  const settle = () => page.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => {}))));

  assert.deepEqual(await smallControls('.auth-screen'), [], 'initial sign-in controls are 44px on touch');
  await page.getByRole('button', { name: 'Create an account', exact: true }).click();
  assert.equal(await page.locator('#authPasswordHint').isVisible(), true);
  assert.deepEqual(await smallControls('.auth-screen'), [], 'register controls are 44px on touch');
  await page.hover('#switchAuth');
  await settle();
  const switching = await page.evaluate(() => { const style = getComputedStyle(document.querySelector('#switchAuth')); return { bg: style.backgroundColor, ink: style.color }; });
  assert.equal(switching.bg, 'rgb(38, 56, 46)', 'dark quiet-button hover keeps the dark action surface');
  assert.ok(contrast(switching.ink, switching.bg) > 4.5, 'dark quiet-button hover contrast');
  await page.mouse.move(0, 0);

  let release;
  const pending = new Promise(resolve => { release = resolve; });
  t.after(() => release());
  await page.route('**/api/v1/auth/email/register', async route => { await pending; await route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: { message: 'Synthetic delayed registration.' } }) }).catch(() => {}); });
  await page.getByLabel('Email', { exact: true }).fill('synthetic@example.test');
  await page.getByLabel('Password', { exact: true }).fill('synthetic-password-only');
  await page.locator('#authSubmit').click();
  await page.waitForFunction(() => document.querySelector('#authForm').getAttribute('aria-busy') === 'true');
  const cancel = await page.locator('#cancelAuth').boundingBox();
  assert.ok(cancel.width >= 44 && cancel.height >= 44, 'pending cancel target is 44px: ' + JSON.stringify(cancel));
  assert.deepEqual(await smallControls('.auth-screen'), [], 'pending controls are 44px on touch');
  await page.locator('#cancelAuth').click();
  await page.waitForFunction(() => document.querySelector('#authForm').getAttribute('aria-busy') === 'false');
  await page.unroute('**/api/v1/auth/email/register');
  release();

  await page.route('**/api/v1/auth/email/register', route => route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: { message: 'The email or password did not match.' } }) }));
  await page.getByRole('button', { name: 'Create an account', exact: true }).click();
  await page.locator('#authSubmit').click();
  await page.locator('#authFeedback[data-visible="true"]').waitFor();
  await page.waitForFunction(() => document.querySelector('#authForm').getAttribute('aria-busy') === 'false');
  await page.mouse.move(0, 0);
  await settle();
  const feedback = await page.evaluate(() => {
    const box = document.querySelector('#authFeedback > div');
    return { bg: getComputedStyle(box).backgroundColor, error: getComputedStyle(document.querySelector('#authError')).color, recovery: getComputedStyle(document.querySelector('#authRecovery')).color };
  });
  assert.equal(feedback.bg, 'rgb(58, 39, 37)', 'dark error feedback uses the dark error surface');
  assert.equal(feedback.error, 'rgb(239, 176, 168)');
  assert.equal(feedback.recovery, 'rgb(170, 182, 170)');
  assert.ok(contrast(feedback.error, feedback.bg) > 4.5, 'dark error message contrast');
  assert.ok(contrast(feedback.recovery, feedback.bg) > 4.5, 'dark recovery message contrast');
  assert.deepEqual(await lightIslands('.auth-screen'), [], 'dark sign-in has no light islands');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

  await page.setViewportSize({ width: 320, height: 640 });
  await page.waitForTimeout(150);
  assert.deepEqual(await smallControls('.auth-screen'), [], '320px sign-in controls are 44px on touch');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.locator('[data-web-support]').click();
  await page.locator('#accountDialog[open]').waitFor();
  await settle();
  assert.deepEqual(await smallControls('#accountDialog[open]'), [], 'touch help controls are 44px');
  const supportLinks = await page.locator('#accountDialog[open] .web-support-links a').evaluateAll(links => links.map(link => Math.round(link.getBoundingClientRect().height)));
  assert.deepEqual(supportLinks, [44, 44]);
  assert.deepEqual(await lightIslands('#accountDialog[open]'), [], 'dark help dialog has no light islands');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
});
