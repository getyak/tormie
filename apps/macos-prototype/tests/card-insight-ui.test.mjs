import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium, webkit} from 'playwright';
import {fixture} from './helpers/mac-surface.mjs';

async function openInsight(page,id) {
  const card=page.locator(`[data-record="${id}"]`);
  await card.hover();
  await card.getByRole('button',{name:'Discuss with AI',exact:true}).click();
}
const publish = (page, state) => page.evaluate(next => window.emitSyntheticState(next), state);
function admissions(page) {
  const requests = [];
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (request.method() === 'POST' && path.startsWith('/api/') && path !== '/api/records/view') requests.push({path, payload:request.postDataJSON()});
  });
  return requests;
}

for (const engine of [chromium, webkit]) {
  test(`${engine.name()}: an ordinary card opens a focused Insight draft with one recipient and no dispatch`, async t => {
    const {page, errors} = await fixture(t, engine);
    const requests = admissions(page);
    await openInsight(page,'ordinary');
    const reply = page.locator('#reply');
    assert.equal(await reply.isEnabled(), true);
    assert.equal(await reply.evaluate(node => node === document.activeElement), true);
    assert.equal(await reply.inputValue(), '');
    assert.equal(await reply.getAttribute('aria-label'), 'Reply to Pi');
    assert.equal(await page.locator('#reply-routing [data-action="remove-mention"]').count(), 1);
    assert.equal(await page.locator('.inspector .insight-start').isVisible(), true);
    assert.equal(await page.locator('#thread-select').count(), 0);
    assert.equal(await page.getByRole('dialog').count(), 0, 'opening Insight does not insert a recipient chooser');
    assert.equal(await page.locator('#discussion-source').getAttribute('title'), 'Original note · version 1');
    assert.ok((await page.locator('#discussion-source').innerText()).includes('An ordinary synthetic note.'));
    assert.deepEqual(requests, [], 'opening an ordinary card cannot admit model work');
    assert.deepEqual(errors, []);
  });

  test(`${engine.name()}: Insight reopens the exact version and text layer instead of later unrelated history`, async t => {
    const {page, state, errors} = await fixture(t, engine);
    const message = (id, text) => ({id, role:'assistant', text, at:'2026-11-13T01:00:00Z'});
    state.threads = [
      {id:'exact-original', recordId:'note', recordVersion:2, sourceLayer:'original_text', agentId:'one', agentRevision:1, originalText:'Synthetic current version.', messages:[message('original-answer', 'Synthetic exact original answer.')]},
      {id:'exact-transcript', recordId:'note', recordVersion:2, sourceLayer:'derived_transcript', agentId:'two', agentRevision:1, originalText:'Synthetic exact transcript.', messages:[message('transcript-answer', 'Synthetic exact transcript answer.')]},
      {id:'older-original', recordId:'note', recordVersion:1, sourceLayer:'original_text', agentId:'one', agentRevision:1, originalText:'Synthetic earlier original.', messages:[message('older-answer', 'Synthetic earlier answer.')]},
      {id:'unrelated-direct', direct:true, recordId:'note', recordVersion:2, sourceLayer:'original_text', agentId:'one', agentRevision:1, originalText:'Synthetic direct context.', messages:[message('direct-answer', 'Synthetic direct answer.')]},
    ];
    state.runs = [];
    await publish(page, state);
    const requests = admissions(page);
    await openInsight(page,'note');
    assert.equal(await page.locator('#thread-select').inputValue(), 'exact-original');
    assert.equal(await page.locator('#conversation .markdown').innerText(), 'Synthetic exact original answer.');
    assert.equal(await page.locator('#discussion-source').getAttribute('title'), 'Original note · version 2');
    await page.getByRole('button', {name:'Close record discussion', exact:true}).click();
    await openInsight(page,'note');
    assert.equal(await page.locator('#thread-select').inputValue(), 'exact-original');
    assert.equal(await page.locator('#conversation .message').count(), 1);
    state.records[0].meta = {text_layer:'derived_transcript'};
    state.records[0].text = 'Synthetic exact transcript.';
    state.recordsRevision = 'synthetic-transcript-layer';
    await publish(page, state);
    await page.getByRole('button', {name:'Close record discussion', exact:true}).click();
    await openInsight(page,'note');
    assert.equal(await page.locator('#thread-select').inputValue(), 'exact-transcript');
    assert.equal(await page.locator('#conversation .markdown').innerText(), 'Synthetic exact transcript answer.');
    assert.equal(await page.locator('#discussion-source').getAttribute('title'), 'Derived transcript · version 2');
    assert.ok((await page.locator('#discussion-source').innerText()).includes('Synthetic exact transcript.'));
    assert.deepEqual(requests, [], 'reopening either source layer cannot rerun it');
    assert.deepEqual(errors, []);
  });

  test(`${engine.name()}: older and different-layer conversations leave the current card in a separate unsent draft`, async t => {
    const {page, state, errors} = await fixture(t, engine);
    state.threads[1].sourceLayer = 'derived_transcript';
    state.runs = [];
    await publish(page, state);
    const requests = admissions(page);
    await openInsight(page,'note');
    assert.equal(await page.locator('.inspector .insight-start').isVisible(), true);
    assert.equal(await page.locator('#conversation .message').count(), 0);
    assert.equal(await page.locator('#discussion-source').getAttribute('title'), 'Original note · version 2');
    assert.ok((await page.locator('#discussion-source').innerText()).includes('Synthetic current version.'));
    await page.locator('#reply').fill('Synthetic draft for current A.');
    await openInsight(page,'ordinary');
    assert.equal(await page.locator('#reply').inputValue(), '');
    await page.locator('#reply').fill('Synthetic draft for B.');
    await openInsight(page,'note');
    assert.equal(await page.locator('#reply').inputValue(), 'Synthetic draft for current A.');
    assert.equal(await page.locator('#discussion-source').getAttribute('title'), 'Original note · version 2');
    await openInsight(page,'ordinary');
    assert.equal(await page.locator('#reply').inputValue(), 'Synthetic draft for B.');
    assert.deepEqual(requests, [], 'switching and editing provisional drafts cannot send either draft');
    assert.deepEqual(errors, []);
  });

  test(`${engine.name()}: only explicit Send admits an exact-card question and retries reuse the original receipt`, async t => {
    const {page, state, errors} = await fixture(t, engine);
    const requests = admissions(page), payloads = [];
    const firstLine = 'Synthetic human question about this saved note.';
    const secondLine = 'A second synthetic line.';
    const question = firstLine + '\n' + secondLine;
    await page.route('**/api/records/ordinary/invite', async route => {
      payloads.push(route.request().postDataJSON());
      if (payloads.length === 1) return route.fulfill({status:503, json:{error:'Synthetic admission unavailable.'}});
      const thread = {id:'admitted-insight', recordId:'ordinary', recordVersion:1, sourceLayer:'original_text', agentId:'one', agentRevision:1, originalText:'An ordinary synthetic note.', messages:[{id:'human-question', role:'user', text:question, at:'2026-11-13T01:00:00Z'}]};
      state.threads.push(thread);
      return route.fulfill({json:{state, threadId:thread.id}});
    });
    await openInsight(page,'ordinary');
    const reply = page.locator('#reply');
    await reply.fill(firstLine);
    await reply.press('Shift+Enter');
    await page.keyboard.insertText(secondLine);
    assert.equal(await reply.inputValue(), question, 'Shift+Enter inserts a line break without sending');
    await reply.dispatchEvent('keydown', {key:'Enter', isComposing:true, bubbles:true, cancelable:true});
    assert.deepEqual(requests, []);
    const send = page.getByRole('button', {name:'Send follow-up', exact:true});
    await Promise.all([page.waitForResponse(response => response.url().endsWith('/records/ordinary/invite') && response.status() === 503), reply.press('Enter')]);
    await page.getByText('Synthetic admission unavailable.', {exact:true}).waitFor();
    assert.equal(await page.locator('#reply').inputValue(), question, 'a rejected Send retains the human question');
    await Promise.all([page.waitForResponse(response => response.url().endsWith('/records/ordinary/invite') && response.ok()), send.click()]);
    await page.locator('#conversation .message').waitFor();
    assert.equal(payloads.length, 2);
    assert.equal(payloads[0].agentId, 'one');
    assert.equal(payloads[0].expectedVersion, 1);
    assert.equal(payloads[0].text, question);
    assert.match(payloads[0].receipt, /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i);
    assert.deepEqual(payloads[1], payloads[0], 'retrying the same human question must not admit duplicate work');
    assert.deepEqual(requests.map(request => request.path), ['/api/records/ordinary/invite', '/api/records/ordinary/invite']);
    assert.equal((await page.locator('#conversation .markdown').innerText()).replace(/\s+/g, ' '), firstLine + ' ' + secondLine);
    assert.equal(await page.locator('#reply').inputValue(), '');
    assert.deepEqual(errors, []);
  });
}
