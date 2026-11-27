'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { randomUUID } = require('node:crypto');
const { join } = require('node:path');
const { workspace } = require('./helpers/workspace.cjs');

for (const width of [1440, 390]) {
  test(`Notes filtering preserves the editor, cards and Ask AI at ${width}px`, async t => {
    const { page, context, records, calls } = await workspace(t, { count: 4, viewport: { width, height: 860 } });
    const { noteFilterTerms } = await import('../../apps/web/note-filter-terms.mjs');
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
      capabilities: { desktop_application: true, shared_workspace: true, ai: true, record_tags: true, conversation_context_management: true, focused_card_discussions: true, shared_agent_conversation: true },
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
    const editor = page.getByRole('textbox', { name: 'New record', exact: true });
    const feed = page.getByRole('region', { name: 'Saved notes' });
    const find = page.getByRole('searchbox', { name: 'Search Notes' });
    const cards = feed.locator('[data-record]');
    await cards.nth(3).waitFor();
    await editor.fill('Synthetic draft still being written.');
    const editorBefore = await editor.boundingBox();
    await find.fill('帮我找一下关于北京旅行的笔记');
    await find.press('Enter');
    await page.waitForFunction(() => document.querySelectorAll('#saved-notes [data-record]').length === 3);
    assert.deepEqual(await editor.boundingBox(), editorBefore);
    assert.equal(await editor.evaluate(node => node.value ?? node.textContent), 'Synthetic draft still being written.');
    const first = feed.locator('[data-record="' + records[0].id + '"]');
    await first.locator('[data-record-tag]').click();
    await page.waitForFunction(() => document.querySelectorAll('#saved-notes [data-record]').length === 2);
    await page.getByRole('button', { name: 'Tormie, filter notes', exact: true }).click();
    const dates = page.locator('.desktop-date-panel');
    await dates.getByLabel('From').fill('2026-10-30');
    await dates.getByLabel('Through').fill('2026-10-30');
    await dates.getByRole('button', { name: 'Apply' }).click();
    await page.waitForFunction(() => document.querySelectorAll('#saved-notes [data-record]').length === 1);
    assert.equal(await first.isVisible(), true);
    if (process.env.TORMIE_SEARCH_SCREENSHOTS) {
      const engine=process.env.TORMIE_TEST_BROWSER||'chromium';
      await page.screenshot({path:join(process.env.TORMIE_SEARCH_SCREENSHOTS,`notes-filtered-${width}-${engine}.png`)});
      await page.getByRole('button',{name:'Tormie, filter notes',exact:true}).click();
      await page.screenshot({path:join(process.env.TORMIE_SEARCH_SCREENSHOTS,`notes-active-menu-${width}-${engine}.png`)});
      await page.keyboard.press('Escape');
    }
    await first.getByRole('button', { name: 'Note actions' }).click();
    await page.getByRole('menuitem', { name: 'Edit', exact: true }).waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Ask AI', exact: true }).click();
    const assistant = page.getByRole('dialog', { name: 'Ask AI', exact: true });
    await assistant.waitFor();
    const prompt = assistant.getByRole('textbox', { name: 'Message', exact: true });
    await prompt.waitFor();
    await page.waitForFunction(() => [...document.querySelectorAll('dialog[aria-label="Ask AI"] textarea')].some(node => node.value.includes('北京旅行')));
    assert.equal(calls.some(call => call.endpoint === '/messages' && call.method === 'POST'), false);
    if (width === 1440) {
      const [note, ai] = await Promise.all([editor.boundingBox(), assistant.boundingBox()]);
      assert.ok(ai.x >= note.x + note.width, 'Ask AI is to the right of Notes');
    }
    if (process.env.TORMIE_SEARCH_SCREENSHOTS) await page.screenshot({ path: join(process.env.TORMIE_SEARCH_SCREENSHOTS, `notes-ask-ai-${width}.png`) });
    await prompt.fill('Synthetic existing chat draft.');
    await prompt.press('Meta+k');
    assert.equal(await find.evaluate(node => node === document.activeElement), false, 'Notes must not steal the Ask AI shortcut');
    assert.equal(await prompt.inputValue(), 'Synthetic existing chat draft.');
    await prompt.press('Escape');
    await assistant.waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: 'Ask AI', exact: true }).click();
    await assistant.getByRole('button', { name: 'Use search as question' }).waitFor();
    assert.equal(await prompt.inputValue(), 'Synthetic existing chat draft.');
    await prompt.press('Escape');
    await assistant.waitFor({ state: 'hidden' });
    await find.press('Escape');
    assert.equal(await find.inputValue(), '');
    assert.equal(await editor.evaluate(node => node.value ?? node.textContent), 'Synthetic draft still being written.');
    await page.getByRole('button', { name: 'Tormie, filter notes', exact: true }).click();
    await page.getByRole('button', { name: 'Clear tag filter' }).click();
    assert.equal(await page.getByRole('dialog',{name:'Filter notes',exact:true}).isVisible(),false);
    assert.equal(await page.getByRole('button',{name:'Tormie, filter notes',exact:true}).evaluate(node=>node===document.activeElement),true);
    await page.getByRole('button', { name: 'Tormie, filter notes', exact: true }).click();
    await dates.getByRole('button', { name: 'Clear dates' }).click();
    await cards.nth(3).waitFor();
    if (process.env.TORMIE_SEARCH_SCREENSHOTS) await page.screenshot({ path: join(process.env.TORMIE_SEARCH_SCREENSHOTS, `notes-restored-${width}.png`) });
  });
}

for (const width of [600, 390]) {
  test(`title filters fit a ${width}px window and retain keyboard focus and draft`, async t => {
    const {page,context,records,calls}=await workspace(t,{count:3,viewport:{width,height:500}});
    records[1].captured_at='2026-10-29T12:00:00Z';
    await context.route('**/api/v1/config',route=>route.fulfill({json:{auth:{providers:{email:true}},capabilities:{desktop_application:true,shared_workspace:true,record_tags:true,ai:false}}}));
    await context.route('**/api/v1/conversation-agents',route=>route.fulfill({json:{agents:[]}}));
    await context.route('**/api/v1/record-work?*',route=>route.fulfill({json:{work:[]}}));
    await context.route('**/api/v1/records?*',route=>{
      const params=new URL(route.request().url()).searchParams;
      const from=params.get('captured_from'),before=params.get('captured_before');
      const found=records.filter(note=>(!from||note.captured_at>=from)&&(!before||note.captured_at<before));
      return route.fulfill({json:{records:found,tag_scope:null,capture_scope:{from,before},next_cursor:null}});
    });
    await page.reload();
    const editor=page.getByRole('textbox',{name:'New record',exact:true});
    const trigger=page.getByRole('button',{name:'Tormie, filter notes',exact:true});
    const panel=page.getByRole('dialog',{name:'Filter notes',exact:true});
    const cards=page.locator('#saved-notes [data-record]');
    await cards.nth(2).waitFor();
    assert.match(await page.title(),/^Tormie/);
    assert.equal(await page.locator('.desktop-date-filter').count(),0);
    assert.equal(await page.locator('.desktop-filter-bar').isVisible(),false);
    assert.equal(await page.locator('.desktop-save-context').isVisible(),false);
    await editor.fill('Synthetic retained writing draft.');
    await editor.evaluate(node=>window.keptFilterEditor=node);
    const order=await cards.evaluateAll(nodes=>nodes.map(node=>node.dataset.record));
    await trigger.press('ArrowDown');
    await panel.waitFor();
    assert.equal(await panel.getByRole('button',{name:'All notes',exact:true}).evaluate(node=>node===document.activeElement),true);
    assert.equal(await panel.getByRole('combobox',{name:'Note order'}).inputValue(),'newest');
    assert.match(await panel.innerText(),/Pinned notes first/);
    const box=await panel.boundingBox();
    assert.ok(box.x>=0&&box.x+box.width<=width&&box.y>=0&&box.y+box.height<=500);
    await page.keyboard.press('Tab');
    assert.equal(await panel.getByRole('combobox',{name:'Note order'}).evaluate(node=>node===document.activeElement),true);
    await page.keyboard.press('Tab');
    assert.equal(await panel.getByLabel('From',{exact:true}).evaluate(node=>node===document.activeElement),true);
    await page.keyboard.press('Escape');
    await panel.waitFor({state:'hidden'});
    assert.equal(await trigger.evaluate(node=>node===document.activeElement),true);
    await trigger.press('Space');
    await panel.waitFor();
    const search=page.getByRole('searchbox',{name:'Search Notes'});
    await search.focus();
    await panel.waitFor({state:'hidden'});
    await trigger.click();
    assert.equal(await panel.getByRole('button',{name:'All notes',exact:true}).evaluate(node=>node===document.activeElement),true);
    await page.keyboard.press('Escape');
    await panel.waitFor({state:'hidden'});
    await trigger.click();
    await page.mouse.click(width-4,496);
    await panel.waitFor({state:'hidden'});
    await trigger.click();
    await cards.first().getByRole('button',{name:'Note actions',exact:true}).click();
    await panel.waitFor({state:'hidden'});
    await page.getByRole('menuitem',{name:'Edit',exact:true}).waitFor();
    await page.keyboard.press('Escape');
    assert.deepEqual(await cards.evaluateAll(nodes=>nodes.map(node=>node.dataset.record)),order);
    await trigger.click();
    await panel.getByLabel('From',{exact:true}).fill('2026-10-31');
    await panel.getByLabel('Through',{exact:true}).fill('2026-10-30');
    await panel.getByRole('button',{name:'Apply',exact:true}).click();
    await panel.getByText('Choose an end date on or after the start date.',{exact:true}).waitFor();
    assert.equal(calls.some(call=>call.query.captured_from),false);
    await panel.getByLabel('From',{exact:true}).fill('2026-10-30');
    await panel.getByRole('button',{name:'Apply',exact:true}).click();
    await page.waitForFunction(()=>document.querySelectorAll('#saved-notes [data-record]').length===2);
    assert.equal(await panel.isVisible(),false);
    assert.equal(await trigger.evaluate(node=>node===document.activeElement),true);
    assert.match(await page.locator('[data-note-filter-status]').innerText(),/2026-10-30/);
    assert.equal(await page.locator('.desktop-filter-bar').isVisible(),false);
    assert.equal(await editor.evaluate(node=>node===window.keptFilterEditor),true);
    assert.equal(await editor.evaluate(node=>node.value??node.textContent),'Synthetic retained writing draft.');
    await search.fill('Synthetic');await search.press('Enter');
    await trigger.click();
    await panel.getByRole('button',{name:'All notes',exact:true}).click();
    await cards.nth(2).waitFor();
    assert.equal(await search.inputValue(),'Synthetic');
    assert.equal(await page.locator('[data-note-filter-status]').isVisible(),false);
    assert.equal(await editor.evaluate(node=>node===window.keptFilterEditor),true);
    assert.equal(calls.some(call=>call.method==='POST'&&call.endpoint==='/messages'),false);
  });
}
