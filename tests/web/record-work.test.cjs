'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { workspace } = require('./helpers/workspace.cjs');

test('result reading handles headings beside prose while leaving generated HTML inert', async () => {
  const { resultMarkup } = await import('../../apps/web/workspace-record-work.mjs');
  const html = resultMarkup('## A useful next step\nSynthetic body.\n\n- First item\n- Second item\n\n<script>unsafe()</script>');
  assert.match(html, /<h3>A useful next step<\/h3><p>Synthetic body\.<\/p>/);
  assert.match(html, /<ul><li>First item<\/li><li>Second item<\/li><\/ul>/);
  assert.ok(!html.includes('<script>'));
  assert.match(html, /&lt;script&gt;/);
});

async function withActivity(t, options) {
  const fixture = await workspace(t, { count: 3, ...options });
  const { page, context, records } = fixture;
  const reply = { id: randomUUID(), role: 'assistant', text: '# Synthetic review\n\nA response linked to the exact original.\n\n<script>window.unsafeResult=true</script>', sources: [{ record_id: records[0].id, version: 1, quote: records[0].text }], created_at: '2026-11-10T10:00:00Z' };
  const entry = { agent_name: 'Tormie', run: { id: randomUUID(), kind: 'feedback', agent_id: 'tormie', status: 'complete', updated_at: '2026-11-10T10:00:00Z' }, sources: reply.sources, message: reply };
  const activity = [entry];
  await context.route('**/api/v1/config', route => route.fulfill({ json: { auth: { mode: 'server', providers: { email: true } }, capabilities: { ai: true, record_activity: true, voice: true } } }));
  await context.route('**/api/v1/record-activity?*', route => route.fulfill({ json: { activity } }));
  await page.reload();
  await page.locator('[data-record-work] .record-work').first().waitFor();
  return { ...fixture, reply, entry, activity };
}

test('responses stay beside their source, expand without navigation and inspect the cited version', async t => {
  const { page, records } = await withActivity(t);
  const row = page.locator(`[data-record="${records[0].id}"]`);
  assert.equal(await page.locator(`[data-record="${records[1].id}"] .record-work`).count(), 0, 'ordinary records have no work status');
  // Native details exposes its summary as a disclosure, consistently locatable by text.
  await row.locator('summary').click();
  assert.equal(await row.locator('details').getAttribute('open'), '');
  assert.equal(await page.locator('#conversationPane').isVisible(), false);
  await row.getByRole('button', { name: 'Read response', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'A response to your note' });
  await dialog.waitFor();
  assert.equal(await dialog.getByRole('heading', { name: 'Synthetic review' }).count(), 1);
  assert.equal(await page.evaluate(() => window.unsafeResult), undefined);
  assert.equal(await dialog.locator('script').count(), 0);
  await dialog.getByRole('button', { name: /Original 1/ }).click();
  await page.getByRole('heading', { name: 'Original · version 1', exact: true }).waitFor();
  await page.locator('#dialogBody').getByText(records[0].text, { exact: true }).waitFor();
});

test('result expansion and reader share trusted inline source previews without prefetch', async t => {
  const { page, records, reply, entry } = await withActivity(t);
  const ref = { record_id: records[0].id, version: 1, coordinate: 'original_text', source_hash: 'synthetic-result-hash' };
  reply.sources = [ref]; entry.sources = [ref];
  reply.text = `# Synthetic sourced review\n\nA **visible observation** from [Card 1](#tormie-source/${ref.record_id}/1/original_text). [Unverified](#tormie-source/${records[1].id}/1/original_text)`;
  const reads = [];
  await page.route('**/api/v1/card-tools/call', route => { reads.push(route.request().postDataJSON()); return route.fulfill({ json: { result: { ref, text: 'Synthetic exact result evidence.', text_truncated: false } } }); });
  await page.reload(); const row = page.locator(`[data-record="${records[0].id}"]`); await row.locator('summary').click();
  assert.equal(await row.locator('a.card-citation').count(), 1); assert.equal(reads.length, 0);
  await row.locator('a.card-citation').focus();
  await page.getByRole('dialog', { name: 'Cited card', exact: true }).getByText('Synthetic exact result evidence.', { exact: true }).waitFor();
  await row.getByRole('button', { name: 'Read response', exact: true }).click();
  const reader = page.getByRole('dialog', { name: 'A response to your note', exact: true }); await reader.waitFor();
  assert.equal(await reader.locator('.record-result-body a.card-citation').count(), 1);
  assert.equal(await reader.locator('.record-result-body strong').textContent(), 'visible observation');
  await reader.locator('.record-result-body a.card-citation').focus();
  const preview = reader.getByRole('dialog', { name: 'Cited card', exact: true }); await preview.getByText('Synthetic exact result evidence.', { exact: true }).waitFor();
  assert.equal(reads.length, 2);
  assert.deepEqual(reads[1], { name: 'tormie_notes_read', arguments: { ...ref, offset: 0, length: 3000 }, scope: { kind: 'selected', refs: [{ record_id: ref.record_id, version: ref.version }] } });
  await preview.getByRole('button', { name: 'Open cited version', exact: true }).click();
  assert.equal(await reader.isVisible(), false); await page.getByRole('heading', { name: 'Original · version 1', exact: true }).waitFor();
});

test('pending and failed work survive reload and a retry freezes the visible source version', async t => {
  const { page, context, records, entry } = await withActivity(t);
  entry.run.status = 'running'; entry.message = null;
  await page.reload();
  await page.getByText('Preparing response…', { exact: true }).waitFor();
  entry.sources.push({...entry.sources[0],coordinate:'derived_transcript'});
  entry.run.status = 'failed'; entry.run.error = { message: 'Synthetic temporary failure.', retryable: true };
  await page.reload();
  const retry = page.getByRole('button', { name: 'Retry response', exact: true });
  await retry.waitFor();
  const retryCalls = [];
  await context.route('**/api/v1/records/*/feedback', route => {
    retryCalls.push({ body: route.request().postDataJSON(), key: route.request().headers()['idempotency-key'] });
    return route.fulfill({ json: { run: { id: randomUUID(), status: 'failed', kind: 'feedback', error: { message: 'Synthetic terminal failure.', retryable: false } } } });
  });
  await retry.click();
  await page.locator('[data-record-work]').getByText('Synthetic terminal failure.', { exact: true }).waitFor();
  assert.deepEqual(retryCalls[0].body, { expected_version: 1, include_transcript: true });
  assert.ok(retryCalls[0].key);
  records[0].version = 2;
  await page.reload();
  await page.getByText('Based on version 1', { exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Retry response', exact: true }).count(), 0);
});

test('review preparation preserves both drafts and frozen references without sending a message', async t => {
  const { page, calls, records } = await workspace(t, { count: 3 });
  const capture = 'Synthetic unsaved record draft.';
  await page.locator('#captureInput').fill(capture);
  await page.locator('#chatInput').evaluate(node => { node.value = 'Synthetic existing conversation draft.'; node.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.getByRole('button', { name: 'Review records', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Review your records' });
  await dialog.locator('input[type="checkbox"]').nth(0).check();
  await dialog.locator('input[type="checkbox"]').nth(1).check();
  await dialog.getByRole('button', { name: 'Prepare review', exact: true }).click();
  assert.equal(await dialog.isVisible(), false);
  assert.equal(await page.locator('#captureInput').inputValue(), capture);
  assert.match(await page.locator('#chatInput').inputValue(), /^Synthetic existing conversation draft\.\n\nReview these records\./);
  assert.equal(await page.locator('#contextTray .context-item').count(), 2);
  assert.equal(await page.locator('#contextTray').getByText('References · not sent', { exact: true }).count(), 1);
  assert.equal(calls.filter(call => call.method === 'POST').length, 0);
  assert.equal(await page.locator('#chatInput').evaluate(node => node === document.activeElement), true);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await page.locator('.message.user').waitFor();
  const sent = calls.find(call => call.endpoint === '/messages' && call.method === 'POST');
  assert.deepEqual(sent.body.sources.map(source => [source.record_id, source.version]), records.slice(0, 2).map(record => [record.id, 1]));
});

test('review selection is bounded and dismissing it restores the original control', async t => {
  const { page, calls } = await workspace(t, { count: 10, viewport: { width: 390, height: 844 } });
  const open = page.getByRole('button', { name: 'Review records', exact: true });
  await open.click();
  const dialog = page.getByRole('dialog', { name: 'Review your records' });
  for (let index = 0; index < 9; index++) await dialog.locator('input[type="checkbox"]').nth(index).check();
  assert.equal(await dialog.getByRole('button', { name: 'Prepare review', exact: true }).isDisabled(), true);
  await dialog.getByText('Choose up to 8 records.', { exact: true }).waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await open.evaluate(node => node === document.activeElement), true);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.equal(calls.filter(call => call.method === 'POST').length, 0);
});

test('narrow heading and review action stay separate with doubled interface text', async t => {
  const { page } = await workspace(t, { count: 2, viewport: { width: 390, height: 844 } });
  const overlap = await page.evaluate(() => {
    const sizes = [...document.querySelectorAll('*')].filter(node => node.getClientRects().length).map(node => [node, Number.parseFloat(getComputedStyle(node).fontSize)]);
    for (const [node, size] of sizes) node.style.fontSize = `${size * 2}px`;
    const range = document.createRange(); range.selectNodeContents(document.querySelector('.desktop-brand'));
    const text = range.getBoundingClientRect(), action = document.getElementById('reviewRecords').getBoundingClientRect();
    return text.right > action.left && text.left < action.right && text.bottom > action.top && text.top < action.bottom;
  });
  assert.equal(overlap, false, 'the title must not run underneath the review action');
});

test('old transcript results locate their conversation and preserve separate unsent drafts', async t => {
  const { page, context, entry, reply } = await withActivity(t);
  const primary = randomUUID(), secondary = randomUUID(), requests = [], sends = [];
  entry.run.conversation_id = secondary; reply.conversation_id = secondary;
  reply.sources[0].coordinate = 'derived_transcript';
  await context.route('**/api/v1/config', route => route.fulfill({ json: { auth: { mode: 'server', providers: { email: true } }, capabilities: { ai: true, record_activity: true, message_context: true } } }));
  await context.route('**/api/v1/messages?*', route => {
    const query = new URL(route.request().url()).searchParams;
    requests.push(Object.fromEntries(query));
    return route.fulfill({ json: { conversation_id: query.get('conversation_id') || primary, messages: query.get('around') === reply.id ? [reply] : [], next_cursor: null } });
  });
  await context.route('**/api/v1/messages', route => {
    const body = route.request().postDataJSON(); sends.push(body);
    return route.fulfill({ json: { message: { ...body, role: 'user' }, run: { id: randomUUID(), conversation_id: secondary, status: 'failed', error: { message: 'Synthetic provider disabled.', retryable: false } } } });
  });
  await page.reload();
  await page.locator('[data-record-work] summary').first().waitFor();
  await page.locator('#chatInput').evaluate(node => { node.value = 'Synthetic primary draft.'; node.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.locator('[data-record-work] summary').first().click();
  await page.getByRole('button', { name: 'Read response', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'A response to your note' });
  await dialog.getByRole('button', { name: /Transcript 1 · version 1 · derived from audio or video/ }).waitFor();
  assert.equal(await dialog.getByRole('button', { name: /Original 1/ }).count(), 0);
  await dialog.getByRole('button', { name: 'Open in conversation', exact: true }).click();
  await page.locator(`[data-message-id="${reply.id}"]`).waitFor();
  assert.ok(requests.some(query => query.around === reply.id && query.conversation_id === secondary));
  assert.equal(await page.locator('#chatInput').inputValue(), '');
  await page.locator('#chatInput').fill('Synthetic secondary draft.');
  await page.locator('[data-card-nav="conversation"]').click();
  assert.equal(await page.locator('#chatInput').inputValue(), 'Synthetic primary draft.');
  await page.locator('[data-card-nav="records"]').click();
  await page.locator('[data-record-work] summary').first().click();
  // The disclosure may have remained open through the view change.
  if (!(await page.getByRole('button', { name: 'Read response', exact: true }).isVisible())) await page.locator('[data-record-work] summary').first().click();
  await page.getByRole('button', { name: 'Read response', exact: true }).click();
  await dialog.getByRole('button', { name: 'Open in conversation', exact: true }).click();
  assert.equal(await page.locator('#chatInput').inputValue(), 'Synthetic secondary draft.');
  assert.equal(sends.length, 0);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await page.waitForFunction(() => document.getElementById('chatStatus').textContent.includes('Synthetic provider disabled.'));
  assert.equal(sends[0].conversation_id, secondary);
  assert.equal(sends[0].text, 'Synthetic secondary draft.');

  const captureReply = { id: randomUUID(), role: 'assistant', conversation_id: primary, text: 'Synthetic new capture feedback.', sources: [] };
  await context.route('**/api/v1/messages?*', route => {
    const query = new URL(route.request().url()).searchParams; requests.push(Object.fromEntries(query));
    return route.fulfill({ json: { conversation_id: query.get('conversation_id') || primary, messages: query.get('around') === captureReply.id ? [captureReply] : [], next_cursor: null } });
  });
  await context.route('**/api/v1/records/*/feedback', route => route.fulfill({ json: { run: { id: randomUUID(), kind: 'feedback', agent_id: 'tormie', conversation_id: primary, status: 'complete', message_id: captureReply.id } } }));
  await page.locator('[data-card-nav="records"]').click();
  await page.locator('#captureInput').fill('Synthetic record saved while another conversation is selected.');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.locator('#viewCaptureResponse').waitFor();
  await page.locator('#viewCaptureResponse').click();
  await page.locator(`[data-message-id="${captureReply.id}"]`).waitFor();
  assert.ok(requests.some(query => query.around === captureReply.id && !query.conversation_id));
  assert.equal(await page.locator('#chatInput').inputValue(), 'Synthetic primary draft.');
});
