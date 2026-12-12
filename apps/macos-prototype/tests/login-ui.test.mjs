import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium, webkit } from 'playwright';
import { fixture } from './helpers/mac-surface.mjs';

for (const engine of [chromium, webkit]) {
  test(`${engine.name()}: Mac sign-in keeps email open across a failed attempt`, async t => {
    const account = { status: 'signed_out', providers: { apple: true, google: true, email: true } };
    const { page, errors } = await fixture(t, engine, { native: true, account });
    await page.route('**/api/account/login', route => route.fulfill({ status: 401, json: { error: 'Try another password' } }));
    assert.equal(await page.locator('.auth-provider:enabled').count(), 2);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    assert.equal(await page.locator('.paper-flight').evaluate(el => getComputedStyle(el).animationName), 'none');
    await page.setViewportSize({ width: 960, height: 600 });
    await page.locator('summary').click();
    await page.locator('#auth-email').fill('synthetic@example.invalid');
    await page.locator('#auth-password').fill('synthetic');
    await page.locator('#sign-in-form [type=submit]').click();
    await page.getByRole('alert').waitFor();
    assert.equal(await page.locator('#auth-email').isVisible(), true);
    assert.equal(await page.locator('#auth-email').inputValue(), 'synthetic@example.invalid');
    assert.equal(await page.locator('#auth-password').inputValue(), '');
    await page.setViewportSize({ width: 380, height: 550 });
    await page.getByRole('button', { name: 'Create an account' }).click();
    await page.getByRole('button', { name: 'Create account', exact: true }).waitFor();
    await page.locator('summary').click();
    assert.equal(await page.locator('#auth-email').isVisible(), false);
    assert.deepEqual(errors, []);
  });
}
