'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { randomUUID } = require('node:crypto');
const { join } = require('node:path');
const sharp = require('sharp');
const { workspace } = require('./helpers/workspace.cjs');

async function researchTopic(context,user,messages){
  const conversation={id:randomUUID(),user_id:user.id,agent_id:'tormie',kind:'topic',context_revision:1,is_note_research:true};
  await context.route('**/api/v1/conversations',route=>{
    assert.equal(route.request().method(),'POST');
    assert.equal(route.request().postDataJSON().kind,'topic');
    return route.fulfill({json:{conversation}});
  });
  await context.route('**/api/v1/conversations/'+conversation.id+'/context',route=>route.fulfill({json:{context:{revision:1,sources:[]}}}));
  await context.route('**/api/v1/messages?*',route=>route.fulfill({json:{conversation,messages}}));
  return conversation.id;
}

for (const width of [1440, 390, 375]) {
  test(`Notes filtering preserves the editor, cards and Ask AI at ${width}px`, async t => {
    const { page, context, records, calls, user, messages } = await workspace(t, { count: 4, viewport: { width, height: 860 } });
    const { noteFilterTerms } = await import('../../apps/web/note-filter-terms.mjs');
    const topicID=await researchTopic(context,user,messages);
    const conversationID = randomUUID();
    records[0].text = '合成笔记：北京旅行 #Trips/China';
    records[0].tags = ['#Trips/China'];
    records[1].text = '合成笔记：北京旅行 #Work';
    records[1].tags = ['#Work'];
    records[2].text = '合成笔记：早些时候去了北京旅行 #Trips/China';
    records[2].tags = ['#Trips/China'];
    records[2].captured_at = '2026-10-28T12:00:00Z';
    records[3].text = 'Synthetic unrelated note';
    await context.route('**/api/v1/config', route => route.fulfill({ json: {
      auth: { providers: { email: true } },
      capabilities: { desktop_application: true, shared_workspace: true, ai: true, record_tags: true, conversation_context_management: true, focused_card_discussions: true, shared_agent_conversation: true, note_research_scope: true, scoped_note_research_sessions: true },
    } }));
    await context.route('**/api/v1/conversation-agents', route => route.fulfill({ json: { agents: [{ id: 'tormie', name: 'Tormie', location: 'cloud', status: 'online' }] } }));
    await context.route('**/api/v1/record-work?*', route => route.fulfill({ json: { work: [] } }));
    await context.route('**/api/v1/conversation', route => route.fulfill({ json: { conversation: { id: conversationID, is_primary: true } } }));
    await context.route('**/api/v1/conversations/' + conversationID + '/context', route => route.fulfill({ json: { context: { revision: 1, sources: [] } } }));
    await context.route('**/api/v1/records?*', route => {
      const params = new URL(route.request().url()).searchParams;
      const tag = params.get('tag'), from = params.get('captured_from'), before = params.get('captured_before');
      const terms = noteFilterTerms(params.get('q') || '');
      const found = records.filter(note => (!tag || note.tags.includes(tag)) && (!from || note.captured_at >= from) &&
        (!before || note.captured_at < before) && terms.every(term => note.text.toLowerCase().includes(term)));
      return route.fulfill({ json: { records: found, total: found.length, tag_scope: tag, capture_scope: {from,before}, next_cursor: null } });
    });
    await page.reload();
    await page.locator('[data-capture-rest]').click();
    const editor = page.getByRole('textbox', { name: 'New record', exact: true });
    const feed = page.getByRole('region', { name: 'Saved notes' });
    const find = page.getByRole('searchbox', { name: 'Search Notes' });
    const writing = page.getByRole('button', { name: 'Ask Tormie', exact: true });
    const cards = feed.locator('[data-record]');
    await cards.nth(3).waitFor();
    await writing.waitFor();
    await editor.fill('Synthetic draft still being written.');
    const editorBefore = await editor.boundingBox();
    await find.fill('帮我找一下关于北京旅行的笔记');
    await find.press('Enter');
    await page.waitForFunction(() => document.querySelectorAll('#saved-notes [data-record]').length === 3);
    await writing.waitFor({ state: 'hidden' });
    assert.deepEqual(await editor.boundingBox(), editorBefore);
    assert.equal(await editor.evaluate(node => node.value ?? node.textContent), 'Synthetic draft still being written.');
    const first = feed.locator('[data-record="' + records[0].id + '"]');
    await first.locator('[data-record-tag]').click();
    await page.waitForFunction(() => document.querySelectorAll('#saved-notes [data-record]').length === 2);
    const title = page.getByRole('button', { name: 'Notes, filter notes', exact: true });
    await title.click();
    const dates = page.getByRole('dialog', { name: 'Filter notes', exact: true });
    await dates.getByLabel('From').fill('2026-10-30');
    await dates.getByLabel('Through').fill('2026-10-30');
    await dates.getByRole('button', { name: 'Apply' }).click();
    await page.waitForFunction(() => document.querySelectorAll('#saved-notes [data-record]').length === 1);
    assert.equal(await first.isVisible(), true);
    await first.getByRole('button', { name: 'Note actions' }).click();
    await page.getByRole('menuitem', { name: 'Edit', exact: true }).waitFor();
    await page.keyboard.press('Escape');
    const firstQuestion = page.waitForRequest(request => request.method() === 'POST' && new URL(request.url()).pathname === '/api/v1/messages');
    await page.getByRole('button', { name: 'Ask AI', exact: true }).click();
    const assistant = page.getByRole('dialog', { name: 'Ask AI', exact: true });
    await assistant.waitFor();
    const prompt = assistant.getByRole('textbox', { name: 'Message', exact: true });
    await prompt.waitFor();
    const firstSent = (await firstQuestion).postDataJSON();
    assert.equal(firstSent.note_research, true);
    assert.equal(firstSent.conversation_id,topicID);
    assert.notEqual(topicID,conversationID);
    assert.equal(firstSent.note_research_session,true);
    assert.equal(firstSent.allow_reaction,false);
    assert.equal(await assistant.getByRole('combobox',{name:'Choose responder'}).count(),0);
    assert.match(firstSent.text, /北京旅行/);
    assert.deepEqual(firstSent.note_research_scope, {
      q: '帮我找一下关于北京旅行的笔记', tag: '#Trips/China',
      captured_from: '2026-10-29T16:00:00.000Z', captured_before: '2026-10-30T16:00:00.000Z', sort: 'newest',
    });
    if (width === 1440) {
      const [note, ai] = await Promise.all([editor.boundingBox(), assistant.boundingBox()]);
      assert.ok(ai.x >= note.x + note.width, 'Ask AI is to the right of Notes');
    }
    if (process.env.TORMIE_SEARCH_SCREENSHOTS) await page.screenshot({ path: join(process.env.TORMIE_SEARCH_SCREENSHOTS, `notes-ask-ai-${width}.png`) });
    await prompt.fill('Synthetic existing chat draft.');
    await prompt.press('Escape');
    await assistant.waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: 'Ask AI', exact: true }).click();
    await prompt.and(page.locator(':enabled')).waitFor();
    assert.equal(await prompt.inputValue(), 'Synthetic existing chat draft.');
    assert.equal(calls.filter(call=>call.method==='POST'&&call.endpoint==='/messages').length,1);
    await prompt.fill('What changed since then?');
    const posted = page.waitForRequest(request => request.method() === 'POST' && new URL(request.url()).pathname === '/api/v1/messages');
    await assistant.getByRole('button', {name:'Send',exact:true}).click();
    const sent = (await posted).postDataJSON();
    assert.equal(sent.note_research, true);
    assert.equal(sent.note_research_session,true);
    assert.equal(sent.conversation_id,topicID);
    assert.equal(sent.text,'What changed since then?');
    assert.deepEqual(sent.sources, []);
    assert.deepEqual(sent.note_research_scope, {
      q: '帮我找一下关于北京旅行的笔记', tag: '#Trips/China',
      captured_from: '2026-10-29T16:00:00.000Z', captured_before: '2026-10-30T16:00:00.000Z', sort: 'newest',
    });
    await page.waitForFunction(() => {
      const input = document.querySelector('dialog[aria-label="Ask AI"] textarea');
      return input && !input.matches(':disabled');
    });
    await prompt.press('Escape');
    await assistant.waitFor({ state: 'hidden' });
    await find.press('Escape');
    assert.equal(await find.inputValue(), '');
    await writing.waitFor();
    assert.equal(await editor.evaluate(node => node.value ?? node.textContent), 'Synthetic draft still being written.');
    await title.click();
    await dates.getByRole('button', { name: 'Clear tag filter', exact: true }).click();
    await dates.waitFor({ state: 'hidden' });
    assert.equal(await title.evaluate(node => node === document.activeElement), true);
    await title.click();
    await dates.getByRole('button', { name: 'Clear dates' }).click();
    await cards.nth(3).waitFor();
    if (process.env.TORMIE_SEARCH_SCREENSHOTS) await page.screenshot({ path: join(process.env.TORMIE_SEARCH_SCREENSHOTS, `notes-restored-${width}.png`) });
  });
}

test('Product 10 uses the ordinary note cards for text and media after applying all filters', async t => {
  const { page, context, records, calls } = await workspace(t, { count: 6 });
  const tag = '#Trips/Coast';
  const [written, voice, pictured, earlier, otherTag, otherText] = records;
  for (const record of records) record.tags = [tag];
  written.text = 'Synthetic coastal field notes ' + tag;
  voice.text = 'Synthetic coastal recording ' + tag;
  pictured.text = 'Synthetic coastal photograph ' + tag;
  earlier.text = 'Synthetic coastal visit from last week ' + tag;
  earlier.captured_at = '2026-10-28T12:00:00Z';
  otherTag.text = 'Synthetic coastal office note #Work'; otherTag.tags = ['#Work'];
  otherText.text = 'Synthetic mountain walk ' + tag;
  const recording = { id: randomUUID(), filename: 'Synthetic coast.wav', mime_type: 'audio/wav' };
  const photo = { id: randomUUID(), filename: 'Synthetic coast.png', mime_type: 'image/png' };
  voice.kind = 'audio'; voice.assets = [recording];
  pictured.kind = 'image'; pictured.assets = [photo];
  const wave = Buffer.alloc(44 + 16000 * 2 * 4);
  wave.write('RIFF'); wave.writeUInt32LE(wave.length - 8, 4); wave.write('WAVEfmt ', 8);
  wave.writeUInt32LE(16, 16); wave.writeUInt16LE(1, 20); wave.writeUInt16LE(1, 22);
  wave.writeUInt32LE(16000, 24); wave.writeUInt32LE(32000, 28); wave.writeUInt16LE(2, 32); wave.writeUInt16LE(16, 34);
  wave.write('data', 36); wave.writeUInt32LE(wave.length - 44, 40);
  for (let offset = 44, frame = 0; offset < wave.length; offset += 2, frame++) {
    wave.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 440 * frame / 16000) * 8000), offset);
  }
  const png = await sharp({ create: { width: 160, height: 120, channels: 3, background: '#608b80' } }).png().toBuffer();
  const audioReads = [];
  await context.route(url => url.pathname.endsWith('/assets/' + recording.id), route => {
    const range = route.request().headers().range || '';
    audioReads.push(range);
    const bounds = /^bytes=(\d+)-(\d*)$/.exec(range);
    if (!bounds) return route.fulfill({ body: wave, contentType: 'audio/wav', headers: { 'Accept-Ranges': 'bytes' } });
    const from = Number(bounds[1]), through = bounds[2] ? Math.min(Number(bounds[2]), wave.length - 1) : wave.length - 1;
    return route.fulfill({ status: 206, body: wave.subarray(from, through + 1), contentType: 'audio/wav', headers: {
      'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${from}-${through}/${wave.length}`,
    } });
  });
  await context.route('**/api/v1/assets/' + photo.id + '**', route => route.fulfill({ body: png, contentType: 'image/png' }));
  await context.route('**/api/v1/config', route => route.fulfill({ json: {
    auth: { providers: { email: true } }, capabilities: { desktop_application: true, shared_workspace: true, record_tags: true, image_previews: true },
  } }));
  const readingScopes = [];
  await context.route('**/api/v1/records?*', route => {
    const params = new URL(route.request().url()).searchParams;
    const scope = params.get('tag'), q = params.get('q') || '', from = params.get('captured_from'), before = params.get('captured_before');
    readingScopes.push({ scope, q, from, before });
    const found = records.filter(record => (!scope || record.tags.includes(scope)) && record.text.toLowerCase().includes(q.toLowerCase()) &&
      (!from || Date.parse(record.captured_at) >= Date.parse(from)) && (!before || Date.parse(record.captured_at) < Date.parse(before)));
    return route.fulfill({ json: { records: found, total: found.length, tag_scope: scope, capture_scope: { from, before }, next_cursor: null } });
  });
  await page.reload();
  const feed = page.getByRole('region', { name: 'Saved notes' });
  const cards = feed.locator('[data-record]');
  const card = record => feed.locator('[data-record="' + record.id + '"]');
  const renderedIDs = () => cards.evaluateAll(nodes => nodes.map(node => node.dataset.record));
  await cards.nth(5).waitFor();
  const unfiltered = await renderedIDs();
  const search = page.getByRole('searchbox', { name: 'Search Notes' });
  await search.fill('coastal'); await search.press('Enter');
  await card(otherText).waitFor({ state: 'detached' });
  await card(written).locator('[data-record-tag]').click();
  await card(otherTag).waitFor({ state: 'detached' });
  const title = page.getByRole('button', { name: 'Notes, filter notes', exact: true });
  const filters = page.getByRole('dialog', { name: 'Filter notes' });
  await title.click();
  await filters.getByLabel('From').fill('2026-10-30'); await filters.getByLabel('Through').fill('2026-10-30');
  const start = performance.now();
  await filters.getByRole('button', { name: 'Apply', exact: true }).click();
  await page.waitForFunction(ids => {
    const rendered = [...document.querySelectorAll('#saved-notes [data-record]')].map(node => node.dataset.record);
    return rendered.length === ids.length && ids.every((id, index) => rendered[index] === id);
  }, [written.id, voice.id, pictured.id]);
  t.diagnostic(`Filtered results rendered in ${Math.round(performance.now() - start)} ms with local fixture transport.`);
  assert.deepEqual(await renderedIDs(), [written.id, voice.id, pictured.id]);
  assert.ok(readingScopes.some(scope => scope.scope === tag && scope.q === 'coastal' && scope.from && scope.before));

  const revision = 'Synthetic coastal field notes revised ' + tag;
  await card(written).getByRole('button', { name: 'Note actions' }).click();
  await page.getByRole('menuitem', { name: 'Edit', exact: true }).click();
  await card(written).getByRole('textbox', { name: 'Edit note', exact: true }).fill(revision);
  await card(written).getByRole('button', { name: 'Save changes', exact: true }).click();
  await page.waitForFunction(({ id, text }) => document.querySelector('[data-record="' + id + '"] .record-body')?.textContent.includes(text),
    { id: written.id, text: 'coastal field notes revised' });
  assert.equal(calls.filter(call => call.method === 'PATCH' && call.endpoint === '/records/' + written.id).length, 1);
  await card(written).hover();
  await card(written).getByRole('button', { name: 'Share card', exact: true }).click();
  const share = page.getByRole('dialog', { name: 'Share', exact: true });
  await share.getByRole('button', { name: /^(Share|Download) image$/ }).waitFor();
  await page.waitForFunction(() => document.querySelector('.share-studio [data-share]:enabled'));
  await page.keyboard.press('Escape');
  await share.waitFor({ state: 'hidden' });
  const play = card(voice).getByRole('button', { name: 'Play original audio', exact: true });
  await play.click();
  try {
    await page.waitForFunction(id => Array.from(document.querySelectorAll('audio')).some(audio =>
      audio.closest('[data-record]')?.dataset.record === id && audio.currentTime > 0.15 && !audio.paused), voice.id);
  } catch (error) {
    const player = await card(voice).locator('audio').evaluate(audio => ({
      originalRequested: !!audio.src, browserError: audio.error?.code, readyState: audio.readyState, currentTime: audio.currentTime,
    }));
    t.diagnostic(JSON.stringify({ player, ranges: audioReads }));
    throw error;
  }
  assert.ok(audioReads.length > 0);
  await card(pictured).getByRole('group', { name: 'Note photo', exact: true }).getByRole('button').click();
  const viewer = page.getByRole('dialog', { name: 'Note photos', exact: true });
  const image = viewer.getByRole('img', { name: photo.filename, exact: true });
  await image.waitFor();
  await page.waitForFunction(name => Array.from(document.querySelectorAll('dialog[open] img')).some(img => img.alt === name && img.naturalWidth === 160), photo.filename);
  await viewer.getByRole('button', { name: 'Close photos', exact: true }).click();
  assert.deepEqual(await renderedIDs(), [written.id, voice.id, pictured.id]);
  await title.click(); await filters.getByRole('button', { name: 'All notes', exact: true }).click();
  if (await search.inputValue()) await search.press('Escape');
  await cards.nth(5).waitFor();
  assert.deepEqual(await renderedIDs(), unfiltered);
});

test('Product 11 keeps the current Notes range and reading position while analysis is in flight', async t => {
  const { page, context, records, messages, user } = await workspace(t, { count: 28 });
  const topicID=await researchTopic(context,user,messages);
  const tag = '#Coast', conversationID = randomUUID();
  for (const [index, note] of records.entries()) {
    note.text = `Synthetic coastal review ${index + 1}. ` + 'Keep the original field observation and its conditions readily available. '.repeat(4) + tag;
    note.tags = [tag];
  }
  records[0].captured_at = '2026-10-29T12:00:00Z';
  records[1].tags = ['#Work'];
  records[2].text = 'Synthetic mountain plan ' + tag;
  await context.route('**/api/v1/config', route => route.fulfill({ json: { auth: { providers: { email: true } }, capabilities: {
    desktop_application: true, shared_workspace: true, record_tags: true, ai: true, conversation_context_management: true,
    focused_card_discussions: true, shared_agent_conversation: true, note_research_scope: true, scoped_note_research_sessions: true, verbatim_note_research: true,
  } } }));
  await context.route('**/api/v1/conversation-agents', route => route.fulfill({ json: {
    agents: [{ id: 'tormie', name: 'Tormie', location: 'cloud', status: 'online' }],
  } }));
  await context.route('**/api/v1/record-work?*', route => route.fulfill({ json: { work: [] } }));
  await context.route('**/api/v1/conversation', route => route.fulfill({ json: { conversation: { id: conversationID, is_primary: true } } }));
  await context.route('**/api/v1/conversations/' + conversationID + '/context', route => route.fulfill({ json: { context: { revision: 1, sources: [] } } }));
  await context.route('**/api/v1/records?*', route => {
    const query = new URL(route.request().url()).searchParams;
    const from = query.get('captured_from'), before = query.get('captured_before'), scope = query.get('tag'), sort = query.get('sort') || 'newest';
    const found = records.filter(note => note.text.toLowerCase().includes(query.get('q') || '') && (!scope || note.tags.includes(scope)) &&
      (!from || note.captured_at >= from) && (!before || note.captured_at < before));
    found.sort((a, b) => sort === 'oldest' ? a.captured_at.localeCompare(b.captured_at) : b.captured_at.localeCompare(a.captured_at));
    return route.fulfill({ json: { records: found, total: found.length, tag_scope: scope, capture_scope: { from, before }, sort_scope: sort, next_cursor: null } });
  });
  let allowReply;
  const replyGate = new Promise(resolve => { allowReply = resolve; });
  t.after(allowReply);
  const answer = 'Synthetic analysis of the matching coastal notes.';
  await context.route('**/api/v1/messages', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    await replyGate;
    const original = { ...route.request().postDataJSON(), role: 'user', created_at: '2026-10-30T12:30:00Z' };
    const analysis = { id: randomUUID(), role: 'assistant', text: answer, created_at: '2026-10-30T12:30:01Z' };
    messages.push(original, analysis);
    return route.fulfill({ json: { message: original, run: { id: randomUUID(), status: 'complete', message_id: analysis.id } } });
  });
  await page.reload();
  const cards = page.locator('#saved-notes [data-record]');
  // The feed represents offscreen results with gaps. Check the logical
  // range as well as the cards that stay on screen while analysis runs.
  const waitForRange = (count, first) => page.waitForFunction(({ count, first }) => {
    const items = document.querySelectorAll('#saved-notes [data-note-card-list] > :is([data-record],[data-note-gap])');
    return (!first || items[0]?.dataset.record === first) && Array.from(items).reduce((total, item) =>
      total + (item.dataset.record ? 1 : Number(item.dataset.end) - Number(item.dataset.noteGap)), 0) === count;
  }, { count, first });
  await waitForRange(28);
  const search = page.getByRole('searchbox', { name: 'Search Notes' });
  await search.fill('coastal'); await search.press('Enter');
  await page.locator('[data-record="' + records[3].id + '"] [data-record-tag]').click();
  const title = page.getByRole('button', { name: 'Notes, filter notes', exact: true });
  const filters = page.getByRole('dialog', { name: 'Filter notes' });
  await title.click(); await filters.getByRole('combobox', { name: 'Note order' }).selectOption('oldest');
  await title.click(); await filters.getByLabel('From').fill('2026-10-30'); await filters.getByLabel('Through').fill('2026-10-30');
  await filters.getByRole('button', { name: 'Apply', exact: true }).click();
  await waitForRange(25, records.at(-1).id);
  const ids = await cards.evaluateAll(nodes => nodes.map(node => node.dataset.record));
  const started = page.waitForRequest(request => request.method() === 'POST' && new URL(request.url()).pathname === '/api/v1/messages');
  await page.getByRole('button', { name: 'Ask AI', exact: true }).click();
  const pane = page.getByRole('dialog', { name: 'Ask AI', exact: true });
  const prompt = pane.getByRole('textbox', { name: 'Message', exact: true });
  await prompt.waitFor();
  const sent = (await started).postDataJSON();
  assert.match(sent.text,/my notes.*coastal.*source/);
  assert.equal(sent.conversation_id,topicID);
  assert.equal(sent.note_research_session,true);
  assert.deepEqual(sent.note_research_scope, { q: 'coastal', tag, sort: 'oldest',
    captured_from: '2026-10-29T16:00:00.000Z', captured_before: '2026-10-30T16:00:00.000Z' });
  const scroller = page.locator('[data-desktop-feed]');
  const start = await scroller.evaluate(node => {
    const previous = node.scrollTop;
    node.scrollTop += 800;
    return previous;
  });
  await page.waitForFunction(previous => document.querySelector('[data-desktop-feed]').scrollTop > previous + 400, start);
  const readingCard = () => scroller.evaluate(node => {
    const top = node.getBoundingClientRect().top;
    return [...node.querySelectorAll('[data-record]')].find(card => card.getBoundingClientRect().bottom > top)?.dataset.record;
  });
  const anchor = await readingCard();
  assert.ok(anchor && anchor !== ids[0]);
  allowReply();
  await pane.getByText(answer, { exact: true }).waitFor();
  assert.equal(await readingCard(), anchor);
  await prompt.press('Escape');
  await pane.waitFor({ state: 'hidden' });
  assert.equal(await readingCard(), anchor);
  assert.equal(await search.inputValue(), 'coastal');
  assert.match(await page.locator('[data-note-filter-status]').textContent(), /#Coast.*2026-10-30.*Oldest first/s);
  assert.deepEqual(await cards.evaluateAll(nodes => nodes.map(node => node.dataset.record)), ids);
});

test('PRODUCT-17 Ask AI reports and cites all 120 matches while Notes has the first 20 cards', {timeout:45000}, async t=>{
 const {chromium}=require('playwright');
 const {mkdtemp,rm}=require('node:fs/promises');
 const {tmpdir}=require('node:os');
 const [{createPreviewServer,closePreviewServer},{createApplication},{configuration},{grantSyntheticProcessing}]=await Promise.all([
  import('../../scripts/serve.mjs'),import('../../server/http.mjs'),import('../../server/config.mjs'),import('../helpers/privacy.mjs')
 ]);
 const directory=await mkdtemp(join(tmpdir(),'product17-live-search-'));
 const config=configuration({TORMIE_DATA_DIR:directory,TORMIE_AI_PROVIDER:'none'});
 Object.assign(config.ai,{enabled:true,key:'synthetic-key',model:'synthetic',base_url:'https://provider.invalid/v1',timeout_ms:5000});
 const records=[],modelInputs=[];
 const facts={21:'The fallback keeps the old route.',60:'Start with twelve teams.',120:'Stop after five incidents.'};
 const app=createApplication({config,fetchImpl:async(_url,{body})=>{
  const model=JSON.parse(body);modelInputs.push(model);
  const context=JSON.stringify(model.messages);
  const found=records.filter(record=>context.includes(record.id)&&context.includes(record.text));
  const content=found.length===120?Object.entries(facts).map(([i,fact])=>fact+' [Card '+i+'](#tormie-source/'+
   records[Number(i)-1].id+'/1/original_text)').join('\n'):'Only the visible page reached the synthetic model.';
  return Response.json({choices:[{message:{content}}]});
 }});
 const server=createPreviewServer({application:app});
 let browser;
 t.after(async()=>{
  await browser?.close();server.closeAllConnections();
  await closePreviewServer(server,app);
  await rm(directory,{recursive:true,force:true});
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+server.address().port;
 const owner=app.store.createUser('product-17-browser@example.invalid','synthetic-password').id;
 grantSyntheticProcessing(app,owner);
 const guide=app.onboarding.get(owner);
 app.onboarding.save(owner,{expected_version:guide.version,status:'skipped',step:'finish'},randomUUID());
 for(let i=1;i<=120;i++)records.push(app.store.createRecord(owner,{
  text:(i%2?'agent':'AGNET')+' synthetic '+i+'. '+(facts[i]||'General progress.'),
  captured_at:new Date(Date.UTC(2026,10,20,0,121-i)).toISOString()
 },randomUUID()));
 browser=await chromium.launchPersistentContext(join(directory,'profile'),{viewport:{width:1360,height:900},serviceWorkers:'block'});
 await browser.addCookies([{name:'tormie_session',value:app.store.issueSession(owner).token,url:origin}]);
 await browser.route('**/api/v1/records?*',route=>{
  const url=new URL(route.request().url());
  if(url.searchParams.get('q')==='agent')url.searchParams.set('limit','20');
  return route.continue({url:url.href});
 });
 const page=await browser.newPage();
 page.setDefaultTimeout(8000);
 await page.goto(origin);
 const search=page.getByRole('searchbox',{name:'Search Notes'});
 const filtered=page.waitForResponse(response=>{
  const url=new URL(response.url());
  return url.pathname==='/api/v1/records'&&url.searchParams.get('q')==='agent'&&url.searchParams.get('limit')==='20'&&response.ok();
 });
 await search.fill('agent');await search.press('Enter');
 const cards=page.getByRole('region',{name:'Saved notes'}).locator('[data-record]');
 const shown=(await (await filtered).json()).records.map(note=>note.id);
 assert.equal(shown.length,20);
 await page.waitForFunction(ids=>{
  const nodes=[...document.querySelectorAll('#saved-notes [data-record]')];
  return nodes.length===ids.length&&nodes.every((node,index)=>node.dataset.record===ids[index]);
 },shown);
 const sent=page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname==='/api/v1/messages');
 await page.locator('[data-ask-options]').click();
 await page.locator('[data-ask-matches]').click();
 const pane=page.getByRole('dialog',{name:'Ask AI',exact:true});
 const response=await sent;
 assert.equal(response.status(),201,await response.text());
 const delivery=await response.json();
 const request=response.request().postDataJSON();
 assert.deepEqual(request.sources,[]);
 assert.equal(request.note_research_session,true);
 assert.notEqual(request.conversation_id,app.store.primaryConversation(owner).id);
 assert.match(request.text,/my notes.*agent.*source/);
 await pane.getByText('Analyzed 120 of 120 matching notes',{exact:true}).waitFor();
 assert.equal(modelInputs.length,1);
 assert.match(modelInputs[0].messages[0].content,/Notes research · v1/);
 assert.equal(await cards.count(),20);
 for(const [position,fact] of Object.entries(facts)){
  assert.ok((await pane.locator('[data-account-messages]').innerText()).includes(fact));
  const link=pane.getByRole('link',{name:'Card '+position,exact:true});
  const source=JSON.parse(await link.getAttribute('data-card-citation'));
  assert.equal(source.record_id,records[Number(position)-1].id);
  assert.equal(source.version,1);
 }
 const runRead=await page.request.get(origin+'/api/v1/runs/'+delivery.run.id,{headers:{'X-Tormie-User-ID':owner}});
 assert.equal(runRead.status(),200);
 assert.deepEqual((await runRead.json()).run.analysis_coverage,{matched_records:120,inspected_records:120,batches:1,complete:true});
});

test('Web capture shows recent locations before a remote response and can remove the selection', async t => {
  const {page,context,records}=await workspace(t,{count:1,viewport:{width:390,height:844}});
  records[0].meta={capture_context:{place_text:'上海书店'}};
  await context.route('**/api/v1/config',route=>route.fulfill({json:{
    auth:{providers:{email:true}},capabilities:{desktop_application:true,shared_workspace:true,note_places:true},
  }}));
  await context.route('**/api/v1/records?*',route=>route.fulfill({json:{records,total:1,next_cursor:null}}));
  let queries=0;
  await context.route('**/api/v1/places/search?*',route=>{queries++;return route.abort();});
  await page.reload();
  await page.locator('[data-record]').first().waitFor({timeout:8000});
  await page.locator('[data-capture-rest]').click();
  await page.getByRole('textbox',{name:'New record',exact:true}).fill('Synthetic location check');
  await page.locator('#captureForm').getByLabel('More tools',{exact:true}).click();
  await page.getByRole('button',{name:'Add location',exact:true}).click({timeout:5000});
  const panel=page.getByRole('dialog',{name:'Choose a place'});
  const input=panel.locator('input');
  await input.fill('上');
  const option=panel.getByRole('option',{name:'上海书店'});
  await option.waitFor({timeout:3000});
  assert.equal(queries,0);
  await input.fill('上海');
  await page.waitForEvent('requestfailed',{predicate:r=>r.url().includes('/places/search'),timeout:5000});
  assert.equal(await option.isVisible(),true);
  const rect=await panel.boundingBox();
  assert.ok(rect.x>=0 && rect.x+rect.width<=390 && rect.y+rect.height<=844);
  await option.click();
  await page.getByRole('button',{name:'Change location, 上海书店'}).waitFor({timeout:3000});
  await page.getByRole('button',{name:'Remove location'}).click();
  assert.equal(await page.locator('[data-capture-place]').first().isVisible(),false);
});

test('Ask Agent starts an isolated investigation in one click and keeps a follow-up draft', {timeout:45000}, async t=>{
 const {chromium}=require('playwright');
 const {mkdtemp,rm}=require('node:fs/promises');
 const {tmpdir}=require('node:os');
 const [{createPreviewServer,closePreviewServer},{createApplication},{configuration},{grantSyntheticProcessing}]=await Promise.all([
  import('../../scripts/serve.mjs'),import('../../server/http.mjs'),import('../../server/config.mjs'),import('../helpers/privacy.mjs')
 ]);
 const directory=await mkdtemp(join(tmpdir(),'ask-agent-search-'));
 const config=configuration({TORMIE_DATA_DIR:directory,TORMIE_AI_PROVIDER:'none',TORMIE_DEFAULT_TORMIE_NOTE_ACCESS:'true'});
 Object.assign(config.ai,{enabled:true,key:'synthetic-key',model:'synthetic',base_url:'https://provider.invalid/v1',timeout_ms:30000});

 let note,finish;
 const gate=new Promise(resolve=>{finish=resolve;});
 t.after(()=>finish());
 const app=createApplication({config,fetchImpl:async(_,init)=>{
  const messages=JSON.parse(init.body).messages;
  const seen=messages.filter(m=>m.role==='tool').map(m=>JSON.parse(m.content));
  const call=(name,args)=>Response.json({choices:[{finish_reason:'tool_calls',message:{content:null,tool_calls:[
   {id:randomUUID(),type:'function',function:{name,arguments:JSON.stringify(args)}}
  ]}}]});
  if(!seen.some(x=>x.result?.items?.some(item=>item.ref?.record_id===note.id)))return call('tormie_notes_search',{query:'收摊'});
  if(!seen.some(x=>x.tool==='tormie_notes_read'))return call('tormie_notes_read',{record_id:note.id,version:1});
  await gate;
  const content='你写过一位**修伞师傅**。每次收摊，他都把一把小红伞挂在门口，留给放学遇到雨的孩子。[市集手记](#tormie-source/'+note.id+'/1/original_text)';
  return Response.json({choices:[{finish_reason:'stop',message:{content}}]});
 }});
 const server=createPreviewServer({application:app});
 let browser;
 t.after(async()=>{
  await browser?.close();server.closeAllConnections();
  await closePreviewServer(server,app);
  await rm(directory,{recursive:true,force:true});
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+server.address().port;
 const owner=app.store.createUser('ask-agent@example.invalid','synthetic-password').id;
 grantSyntheticProcessing(app,owner);
 const guide=app.onboarding.get(owner);
 app.onboarding.save(owner,{expected_version:guide.version,status:'skipped',step:'finish'},randomUUID());
 note=app.store.createRecord(owner,{text:'市集手记\n修伞师傅每次收摊都把一把小红伞挂在门口，留给放学碰到雨的孩子。'},randomUUID());
 app.store.createRecord(owner,{text:'今天的观察\n沿河散步，看到卖花人把纸袋叠好。'},randomUUID());
 app.store.createRecord(owner,{text:'我观察过哪些人？\n上次散步时，路过了市集。'},randomUUID());
 browser=await chromium.launchPersistentContext(join(directory,'profile'),{viewport:{width:1230,height:820},serviceWorkers:'block'});
 await browser.addCookies([{name:'tormie_session',value:app.store.issueSession(owner).token,url:origin}]);

 const page=await browser.newPage(),sent=[],errors=[];
 page.on('pageerror',error=>errors.push(error.message));
 page.on('request',r=>{if(r.method()==='POST'&&new URL(r.url()).pathname==='/api/v1/messages')sent.push(r.postDataJSON());});
 page.setDefaultTimeout(8000);
 const shot=async name=>{if(process.env.ASK_SCREENSHOT)await page.screenshot({animations:'disabled',path:join(process.env.ASK_SCREENSHOT,name+'.png')});};
 try{
  await page.goto(origin);
  const query='我观察过哪些人？';
  const search=page.getByRole('searchbox',{name:'Search Notes'});
  const field=page.locator('.desktop-search-field');
  const ask=field.getByRole('button',{name:'Ask Agent',exact:true});
  await search.fill('   ');
  await search.press('Meta+Enter');
  assert.equal(await ask.isVisible(),false);
  await search.fill(query);
  assert.equal(await ask.getAttribute('aria-keyshortcuts'),'Meta+Enter Control+Enter');
  assert.equal(await ask.locator('kbd').isVisible(),true);
  await search.press('Enter');
  await search.dispatchEvent('compositionstart');
  await search.press('Meta+Enter');
  await search.dispatchEvent('compositionend');
  for(const init of [{repeat:true},{isComposing:true},{keyCode:229},{shiftKey:true},{altKey:true},{ctrlKey:true}]){
   await search.dispatchEvent('keydown',{key:'Enter',metaKey:true,...init});
  }
  await field.locator('[data-ask-options]').click();
  await page.locator('[data-ask-related]').waitFor();
  await page.keyboard.press('Escape');
  assert.equal(sent.length,0);
  for(const width of [320,375,390,1230]){
   await page.setViewportSize({width,height:820});
   await page.waitForFunction(w=>innerWidth===w&&document.querySelector('.desktop-search-field input').clientWidth>=48,width);
   // Measure both edges in the same frame after responsive layout settles.
   const edges=await field.evaluate(async el=>{
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    return [el.getBoundingClientRect().right,el.querySelector('[data-ask-options]').getBoundingClientRect().right];
   });
   assert.ok(edges[0]<=width&&edges[1]<=edges[0]);
  }
  await ask.click();
  const pane=page.getByRole('dialog',{name:'Ask Agent',exact:true});
  const track=pane.locator('[data-note-research]').first();
  await track.locator('summary').first().filter({hasText:'1 read'}).waitFor();
  assert.equal(sent.length,1);
  assert.equal(sent[0].text,query);
  assert.equal(sent[0].note_research_scope.mode,'question');
  assert.equal(sent[0].start_note_research,true);
  assert.notEqual(sent[0].conversation_id,app.store.primaryConversation(owner).id);
  await pane.getByText(query,{exact:true}).first().waitFor();
  const input=pane.locator('textarea[name=message]');
  assert.equal(await input.inputValue(),'');
  await shot('search');
  await track.locator('summary').first().click();
  await shot('trail');
  await input.fill('这是一条还没发的追问');
  await pane.getByRole('button',{name:'Back to Notes',exact:true}).click();
  await search.press('Control+Enter');
  await page.locator('dialog[aria-label="Ask Agent"][aria-busy=false]').waitFor();
  await pane.locator('[data-note-research][data-state=active]').first().waitFor();
  assert.equal(await pane.locator('.message.user').count(),1);
  assert.equal(sent.length,1);
  assert.equal(await input.inputValue(),'这是一条还没发的追问');
  finish();
  await pane.getByRole('link',{name:'市集手记',exact:true}).first().waitFor();
  await pane.locator('[data-note-research][data-state=complete]').first().waitFor();
  assert.equal(await pane.locator('.message.user').count(),1);
  await shot('answer');
  await pane.getByRole('button',{name:'Back to Notes',exact:true}).click();
  await ask.click();
  await pane.getByRole('link',{name:'市集手记',exact:true}).nth(1).waitFor();
  assert.equal(sent.length,2);
  assert.equal(sent[1].text,query);
  assert.equal(sent[0].conversation_id,sent[1].conversation_id);
  assert.equal(sent[1].start_note_research,undefined);
  assert.equal(await input.inputValue(),'这是一条还没发的追问');
  assert.deepEqual(errors,[]);
 }catch(e){
  finish();await shot('failure');
  console.error('Search diagnostics',errors,sent.length,await page.locator('dialog[open]').innerText({timeout:400}).catch(()=>''));throw e;
 }
});
