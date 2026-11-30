const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { workspace } = require('./helpers/workspace.cjs');
const { chooseView } = require('./helpers/ui.cjs');

test('assistant-ui host chat uses Enter to send and Shift Enter for a newline without IME or repeat sends', async t => {
  const f = await workspace(t), { page } = f;
  await chooseView(page, 'chat');
  const input = page.locator('#chatInput');
  await input.fill('Synthetic first line'); await input.press('Shift+Enter'); await input.press('x');
  assert.equal(await input.inputValue(), 'Synthetic first line\nx');
  await input.evaluate(n => {
    n.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true }));
    n.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    n.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true }));
    n.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    n.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  });
  await page.waitForTimeout(60);
  assert.equal(f.calls.filter(c => c.endpoint === '/messages' && c.method === 'POST').length, 0);
  assert.equal(await input.inputValue(), 'Synthetic first line\nx');
  await page.waitForTimeout(60); await input.press('Enter');
  await page.waitForFunction(() => document.querySelector('.message.user'));
  const sent = f.calls.filter(c => c.endpoint === '/messages' && c.method === 'POST');
  assert.equal(sent.length, 1); assert.equal(sent[0].body.text, 'Synthetic first line\nx');
});

test('assistant-ui renders safe rich replies, copies exact text and prepares an unsent reply', async t => {
  const f = await workspace(t), { page } = f;
  const text = 'A **small plan**\n\n- Read the original\n- Keep an open evening\n\n```js\nconst quiet = true;\n```\n\n<script>window.unsafe = true</script>\n[unsafe](javascript:alert(1))';
  f.messages.push({ id: randomUUID(), role: 'assistant', text });
  await page.reload(); await page.locator('.card-workspace').waitFor(); await chooseView(page, 'chat');
  await page.locator('.aui-markdown strong').getByText('small plan').waitFor();
  assert.equal(await page.locator('.aui-markdown li').count(), 2);
  assert.equal(await page.evaluate(() => window.unsafe), undefined);
  assert.equal(await page.locator('.aui-markdown a[href^="javascript:"]').count(), 0);
  await f.context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.getByRole('button', { name: 'Copy message', exact: true }).click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), text);
  await page.locator('#chatInput').fill('My next thought');
  await page.getByRole('button', { name: 'Reply to this message', exact: true }).click();
  const draft = await page.locator('#chatInput').inputValue();
  assert.ok(draft.includes('My next thought')); assert.ok(draft.includes('> A **small plan**'));
  assert.equal(f.calls.filter(c => c.endpoint === '/messages' && c.method === 'POST').length, 0);
});

test('partial replies reconcile to one saved message without taking the draft', async t => {
  const f = await workspace(t), { page } = f;
  const runID = randomUUID(), replyID = randomUUID();
  let run = { id: runID, status: 'running', partial_text: 'A reply arriving', tool_requests: [] };
  await page.route('**/api/v1/messages*', route => route.fulfill({ json: { messages: f.messages, runs: [run] } }));
  await page.reload(); await page.locator('.card-workspace').waitFor(); await chooseView(page, 'chat');
  await page.getByText('A reply arriving', { exact: true }).waitFor();
  await page.locator('#chatInput').fill('Keep my draft');
  f.messages.push({ id: replyID, role: 'assistant', text: 'A reply arriving in full.' });
  run = { ...run, status: 'complete', message_id: replyID, partial_text: 'A reply arriving in full.' };
  await page.getByText('A reply arriving in full.', { exact: true }).waitFor();
  assert.equal(await page.locator('.message.assistant').count(), 1);
  assert.equal(await page.locator('#chatInput').inputValue(), 'Keep my draft');
});

test('attachments stay unsent until Send, preserve originals and precede the referring message', async t => {
  const f = await workspace(t), { page } = f;
  await chooseView(page, 'chat');
  await page.locator('#chatInput').fill('Keep this typed draft');
  await page.locator('#chatAttachmentInput').setInputFiles({ name: 'synthetic-original.txt', mimeType: 'text/plain', buffer: Buffer.from('Synthetic exact original bytes.') });
  await page.getByText('synthetic-original.txt', { exact: true }).waitFor();
  assert.equal(f.calls.filter(c => c.method === 'POST').length, 0);
  await page.getByRole('button', { name: 'Remove synthetic-original.txt', exact: true }).click();
  assert.equal(await page.locator('#chatInput').inputValue(), 'Keep this typed draft');
  await page.locator('#chatInput').fill('');
  await page.locator('#chatAttachmentInput').setInputFiles({ name: 'synthetic-original.txt', mimeType: 'text/plain', buffer: Buffer.from('Synthetic exact original bytes.') });
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await page.locator('.message.user').waitFor();
  const message = f.calls.find(c => c.endpoint === '/messages' && c.method === 'POST');
  assert.ok(message); assert.equal(message.body.text, ''); assert.equal(message.body.sources[0].purpose, 'attachment');
  const original = f.records.find(record => record.id === message.body.sources[0].record_id);
  assert.ok(original); assert.equal(original.text, ''); assert.equal(original.assets.length, 1);
  assert.equal(f.uploadBytes.get(original.assets[0].id).toString(), 'Synthetic exact original bytes.');
  const writes = f.calls.filter(c => c.method === 'POST');
  assert.ok(writes.findIndex(c => c.endpoint === '/records') < writes.findIndex(c => c.endpoint === '/messages'));
  assert.equal(writes.some(c => c.endpoint.endsWith('/feedback') || c.endpoint === '/voice/transcribe'), false);
});

test('an ambiguous approval retries the same choice and key; uncertain tool results cannot rerun', async t => {
  const f = await workspace(t), { page } = f;
  const runID = randomUUID(), requestID = randomUUID(), decisions = [];
  let run = { id: runID, status: 'awaiting_approval', tool_requests: [{ id: requestID, service: 'Synthetic calendar', tool: 'create_event', status: 'pending', arguments: { title: 'A quiet evening', when: '2026-11-12T18:00' } }] };
  await page.route('**/api/v1/config', route => route.fulfill({ json: { auth: { providers: { email: true } }, capabilities: { ai: true, sync: true, chat_tools: true } } }));
  await page.route('**/api/v1/messages*', route => route.fulfill({ json: { messages: f.messages, runs: [run] } }));
  await page.route('**/api/v1/runs/**', route => {
    if (route.request().method() !== 'POST') return route.fulfill({ json: { run } });
    decisions.push({ body: route.request().postDataJSON(), key: route.request().headers()['idempotency-key'] });
    if (decisions.length === 1) return route.abort('failed');
    run = { ...run, status: 'failed', tool_requests: run.tool_requests.map(item => ({ ...item, status: 'uncertain', error: { message: 'The service did not confirm the outcome.' } })) };
    return route.fulfill({ json: { run } });
  });
  await page.reload(); await page.locator('.card-workspace').waitFor(); await chooseView(page, 'chat');
  await page.getByRole('button', { name: 'Allow once', exact: true }).click();
  const retry = page.getByRole('button', { name: 'Retry Allow once', exact: true }); await retry.waitFor();
  assert.equal(await page.getByRole('button', { name: 'Decline', exact: true }).isDisabled(), false);
  await retry.click();
  await page.getByText('Outcome unconfirmed · check the external service before trying again', { exact: true }).waitFor();
  assert.deepEqual(decisions[0], decisions[1]); assert.deepEqual(decisions[0].body, { approved: true });
  assert.equal(await page.locator('[data-chat-tool] button').count(), 0);
});

test('long replies preserve the reading position; mobile cards and reduced motion remain usable', async t => {
  const f = await workspace(t), { page } = f;
  f.messages.push({ id: randomUUID(), role: 'assistant', text: Array.from({ length: 40 }, (_, i) => `Paragraph ${i + 1}. A synthetic note to return to later.`).join('\n\n') });
  let run = { id: randomUUID(), status: 'running', partial_text: 'New words', tool_requests: [] };
  await page.route('**/api/v1/messages*', route => route.fulfill({ json: { messages: f.messages, runs: [run] } }));
  await page.reload(); await page.locator('.card-workspace').waitFor(); await chooseView(page, 'chat');
  await page.getByText('New words', { exact: true }).waitFor();
  await page.locator('#messageScroller').evaluate(node => { node.scrollTop = 100; node.dispatchEvent(new Event('scroll')); });
  await page.waitForTimeout(100);
  run = { ...run, partial_text: 'New words continuing below the fold.' };
  await page.getByText('New words continuing below the fold.', { exact: true }).waitFor({ state: 'attached' });
  assert.ok(Math.abs(await page.locator('#messageScroller').evaluate(node => node.scrollTop) - 100) < 5);
  await page.getByRole('button', { name: 'Latest', exact: true }).click();
  await page.waitForFunction(() => { const node = document.querySelector('#messageScroller'); return node.scrollHeight - node.scrollTop - node.clientHeight < 75; });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await page.screenshot({ path: '.local/web-tests/assistant-ui-phone.png' });
});

test('an earlier message page does not replay the latest completed run as an unsourced reply', async t => {
  const f = await workspace(t), { page } = f;
  const historical = { id: randomUUID(), role: 'assistant', text: 'Synthetic earlier reply with its own source.' };
  const run = { id: randomUUID(), status: 'complete', message_id: randomUUID(), partial_text: 'Synthetic latest reply from a different page.', tool_requests: [] };
  await page.route('**/api/v1/messages*', route => route.fulfill({ json: { messages: [historical], runs: [run], next_cursor: 'synthetic-earlier-page' } }));
  await page.reload(); await page.locator('.card-workspace').waitFor(); await chooseView(page, 'chat');
  await page.getByText(historical.text, { exact: true }).waitFor();
  assert.equal(await page.getByText(run.partial_text, { exact: true }).count(), 0);
  assert.equal(await page.locator('.message.assistant').count(), 1);
});

test('React rich replies render many trusted inline cards and lazily preview their saved versions', async t => {
  const f = await workspace(t), { page } = f;
  const ref = { record_id: f.records[0].id, version: 1, coordinate: 'original_text', source_hash: 'synthetic-v1-hash' };
  const reads = [];
  f.messages.push({ id: randomUUID(), role: 'assistant', text: 'A **sourced observation**.\n\n' + Array.from({ length: 24 }, (_, i) => `[Card ${i + 1}](#tormie-source/${ref.record_id}/1/original_text)`).join(' · ') + ` [Unverified](#tormie-source/${f.records[1].id}/1/original_text)`, sources: [ref] });
  const run = { id: randomUUID(), status: 'complete', message_id: f.messages[0].id, tool_requests: [] };
  await page.route('**/api/v1/messages*', route => route.fulfill({ json: { messages: f.messages, runs: [run] } }));
  await page.route('**/api/v1/card-tools/call', route => { const body = route.request().postDataJSON(); reads.push(body); return route.fulfill({ json: { result: { ref, text: 'Synthetic immutable saved text.', text_truncated: false } } }); });
  await page.reload(); await page.locator('.card-workspace').waitFor(); await chooseView(page, 'chat');
  const links = page.locator('.aui-markdown a.card-citation'); await links.first().waitFor(); assert.equal(await links.count(), 24);
  assert.equal(await page.locator('.aui-markdown strong').textContent(), 'sourced observation');
  assert.equal(await page.locator('.aui-markdown a.card-citation[target]').count(), 0);
  assert.equal(await page.locator('.aui-markdown a[href*="' + f.records[1].id + '"]').count(), 0);
  assert.equal(reads.length, 0);
  await page.locator('#chatInput').fill('Synthetic next draft'); await links.first().focus();
  const preview = page.getByRole('dialog', { name: 'Cited card', exact: true });
  await preview.getByText('Synthetic immutable saved text.', { exact: true }).waitFor();
  assert.deepEqual(reads, [{ name: 'tormie_notes_read', arguments: { ...ref, offset: 0, length: 3000 }, scope: { kind: 'selected', refs: [{ record_id: ref.record_id, version: ref.version }] } }]);
  if (process.env.TORMIE_UI_EVIDENCE_DIR) await page.screenshot({ path: require('node:path').join(process.env.TORMIE_UI_EVIDENCE_DIR, 'web-inline-card-citation.png'), animations: 'disabled' });
  await preview.getByRole('button', { name: 'Open cited version', exact: true }).click();
  await page.getByRole('heading', { name: 'Original · version 1', exact: true }).waitFor();
  assert.equal(await page.locator('#chatInput').inputValue(), 'Synthetic next draft');
  assert.equal(f.calls.filter(c => c.endpoint === '/messages' && c.method === 'POST').length, 0);
});

test('streaming React citations use completed inspected receipts without admitting search candidates', async t => {
  const f = await workspace(t), { page } = f;
  const ref = { record_id: f.records[0].id, version: 1, coordinate: 'original_text', source_hash: 'synthetic-read-hash' };
  const run = { id: randomUUID(), status: 'running', partial_text: `An **arriving insight** from [Read card](#tormie-source/${ref.record_id}/1/original_text), with [Candidate](#tormie-source/${f.records[1].id}/1/original_text).`, tool_requests: [
    { id: randomUUID(), connection_id: 'tormie-cards', service: 'Tormie cards', tool: 'tormie_notes_read', status: 'complete', arguments: ref, result: { ref, text: 'Synthetic inspected text' } },
    { id: randomUUID(), connection_id: 'tormie-cards', service: 'Tormie cards', tool: 'tormie_notes_search', status: 'complete', arguments: {}, result: { items: [{ ref: { record_id: f.records[1].id, version: 1 }, preview: 'Synthetic search candidate' }] } }
  ] };
  await page.route('**/api/v1/messages*', route => route.fulfill({ json: { messages: [], runs: [run] } }));
  await page.reload(); await page.locator('.card-workspace').waitFor(); await chooseView(page, 'chat');
  await page.locator('.aui-markdown strong').getByText('arriving insight', { exact: true }).waitFor();
  assert.equal(await page.locator('.aui-markdown a.card-citation').count(), 1);
  assert.equal(await page.locator('.aui-markdown a[href*="' + f.records[1].id + '"]').count(), 0);
  assert.equal(f.calls.filter(c => c.endpoint === '/card-tools/call').length, 0);
});

test('React replies honor an authoritative citation catalog while retaining their Sources disclosure', async t => {
  const f = await workspace(t), { page } = f;
  const ref = { record_id: f.records[0].id, version: 1, coordinate: 'original_text', source_hash: 'synthetic-candidate' };
  f.messages.push({ id: randomUUID(), role: 'assistant', text: `[Candidate only](#tormie-source/${ref.record_id}/1/original_text)`, sources: [ref], citation_sources: [] });
  const run = { id: randomUUID(), status: 'complete', message_id: f.messages[0].id, tool_requests: [{ id: randomUUID(), connection_id: 'tormie_cards', service: 'Tormie cards', tool: 'tormie_notes_read', status: 'complete', arguments: ref, result: { ref, text: 'Inspected but omitted from the authoritative saved catalog.' } }] };
  await page.route('**/api/v1/messages*', route => route.fulfill({ json: { messages: f.messages, runs: [run] } }));
  await page.reload(); await page.locator('.card-workspace').waitFor(); await chooseView(page, 'chat');
  await page.locator('.aui-markdown .card-citation-unavailable').getByText('Candidate only', { exact: true }).waitFor();
  assert.equal(await page.locator('.aui-markdown a.card-citation').count(), 0);
  await page.getByRole('button', { name: '1 source', exact: true }).click(); assert.equal(await page.getByRole('dialog', { name: 'Sources', exact: true }).locator('[data-source-record]').count(), 1);
  assert.equal(f.calls.filter(c => c.endpoint === '/card-tools/call' || c.endpoint === '/messages' && c.method === 'POST').length, 0);
});

test('React source previews reopen the saved transcript layer and return focus to the message', async t => {
  const f = await workspace(t), { page } = f;
  const record = f.records[0];
  const source = { record_id: record.id, version: 2, coordinate: 'derived_transcript', quote: 'Synthetic historical speech.' };
  f.messages.push({ id: randomUUID(), role: 'assistant', text: 'Synthetic summary.', sources: [source] });
  await page.route('**/api/v1/records/' + record.id, route => route.fulfill({ json: {
    record: { ...record, version: 3, text: 'Synthetic latest caption.' },
    versions: [{ version: 2, snapshot: { ...record, version: 2, kind: 'audio', text: 'Synthetic historical written caption.',
      meta: { transcript: { text: source.quote, derived: true } } } }],
  } }));
  await page.reload(); await page.locator('.card-workspace').waitFor(); await chooseView(page, 'chat');
  const trigger = page.getByRole('button', { name: '1 source', exact: true });
  await trigger.click();
  await page.getByRole('dialog', { name: 'Sources', exact: true }).getByRole('button', { name: 'Derived transcript · version 2' }).click();
  await page.getByRole('heading', { name: 'Derived transcript · version 2', exact: true }).waitFor();
  assert.equal(await page.locator('#dialogBody .original-content').first().textContent(), source.quote);
  assert.doesNotMatch(await page.locator('#dialogBody').innerText(), /written caption|latest caption/);
  await page.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await page.locator('#accountDialog').waitFor({ state: 'hidden' });
  await page.waitForFunction(() => document.querySelector('[data-source-preview]') === document.activeElement);
});
