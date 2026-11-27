'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {join}=require('node:path');
const {workspace}=require('./helpers/workspace.cjs');

async function notes(t,{width=1440,height=860}={}){
 const fixture=await workspace(t,{count:4,viewport:{width,height}});
 const {page,context,records}=fixture, searches=[];
 records[0].text='Synthetic travel note #Trips/China';records[0].tags=['#Trips/China'];
 records[1].text='Synthetic travel note #Work';records[1].tags=['#Work'];
 records[2].text='Synthetic earlier travel #Trips/China';records[2].tags=['#Trips/China'];records[2].captured_at='2026-10-28T12:00:00Z';
 records[3].text='Synthetic unrelated note';
 await context.route('**/api/v1/config',route=>route.fulfill({json:{auth:{providers:{email:true}},capabilities:{desktop_application:true,shared_workspace:true,record_tags:true,ai:false}}}));
 await context.route('**/api/v1/conversation-agents',route=>route.fulfill({json:{agents:[]}}));
 await context.route('**/api/v1/record-work?*',route=>route.fulfill({json:{work:[]}}));
 await context.route('**/api/v1/records?*',route=>{
  const p=new URL(route.request().url()).searchParams,tag=p.get('tag'),from=p.get('captured_from'),before=p.get('captured_before'),query=(p.get('q')||'').toLowerCase();
  if(query)searches.push({query,tag,from,before,match:p.get('match')});
  const found=records.filter(note=>(!query||note.text.toLowerCase().includes(query))&&(!tag||note.tags.some(value=>value===tag||value.startsWith(tag+'/')))&&(!from||note.captured_at>=from)&&(!before||note.captured_at<before));
  return route.fulfill({json:{records:found,total:found.length,tag_scope:tag,capture_scope:{from,before},next_cursor:null}});
 });
 await page.reload();await page.locator('#saved-notes [data-record]').nth(3).waitFor();
 return {...fixture,searches};
}

for(const width of [1440,390])test(`title date, tag and keyword search scopes intersect at ${width}px`,async t=>{
 const {page,records,calls,searches}=await notes(t,{width});
 const trigger=page.getByRole('button',{name:'Tormie, filter notes',exact:true});
 const panel=page.getByRole('dialog',{name:'Filter notes',exact:true});
 const editor=page.getByRole('textbox',{name:'New record',exact:true});
 const search=page.getByRole('searchbox',{name:'Search Notes'});
 const cards=page.locator('#saved-notes [data-record]');
 await editor.fill('Synthetic retained draft.');await editor.evaluate(node=>window.keptFilterEditor=node);
 await search.fill('travel');await page.waitForFunction(()=>document.querySelectorAll('#saved-notes [data-record]').length===3);
 await cards.first().locator('[data-record-tag]').click();await page.waitForFunction(()=>document.querySelectorAll('#saved-notes [data-record]').length===2);
 await trigger.click();await panel.getByLabel('From',{exact:true}).fill('2026-10-30');await panel.getByLabel('Through',{exact:true}).fill('2026-10-30');
 await panel.getByRole('button',{name:'Apply',exact:true}).click();await page.waitForFunction(()=>document.querySelectorAll('#saved-notes [data-record]').length===1);
 assert.equal(await cards.first().getAttribute('data-record'),records[0].id);
 assert.match(await page.locator('[data-note-filter-status]').innerText(),/2026-10-30/);
 assert.equal(await editor.evaluate(node=>node===window.keptFilterEditor),true);
 // Existing Command-K and clear/cancel behavior must retain the date+tag scope.
 await page.keyboard.press('Meta+k');assert.equal(await search.evaluate(node=>node===document.activeElement),true);
 const responseFor=query=>page.waitForResponse(response=>{const url=new URL(response.url());return url.pathname.endsWith('/records')&&url.searchParams.get('q')===query&&url.searchParams.has('captured_from');});
 let response=responseFor('Synthetic');await search.fill('Synthetic');await response;
 response=page.waitForResponse(reply=>{const url=new URL(reply.url());return url.pathname.endsWith('/records')&&!url.searchParams.get('q')&&url.searchParams.has('captured_from');});
 if(width===1440)await page.getByRole('button',{name:'Clear search',exact:true}).click();else await search.press('Escape');
 await response;assert.equal(await search.inputValue(),'');assert.equal(await search.evaluate(node=>node===document.activeElement),true);
 assert.match(await page.locator('[data-note-filter-status]').innerText(),/2026-10-30/);
 response=responseFor('travel');await search.fill('travel');await response;
 await page.waitForFunction(()=>document.querySelectorAll('#saved-notes [data-record]').length===1);
 if(process.env.TORMIE_FILTER_SCREENSHOTS){
  await page.screenshot({path:join(process.env.TORMIE_FILTER_SCREENSHOTS,`filtered-${width}-${process.env.TORMIE_TEST_BROWSER||'chromium'}.png`)});
  await trigger.click();await page.screenshot({path:join(process.env.TORMIE_FILTER_SCREENSHOTS,`active-menu-${width}-${process.env.TORMIE_TEST_BROWSER||'chromium'}.png`)});await page.keyboard.press('Escape');
 }
 await trigger.click();await panel.getByRole('button',{name:'Clear tag filter',exact:true}).click();
 await panel.waitFor({state:'hidden'});assert.equal(await trigger.evaluate(node=>node===document.activeElement),true);
 await page.waitForFunction(()=>document.querySelectorAll('#saved-notes [data-record]').length===2);
 await trigger.click();await panel.getByRole('button',{name:'Clear dates',exact:true}).click();
 await page.waitForFunction(()=>document.querySelectorAll('#saved-notes [data-record]').length===3);
 assert.equal(await search.inputValue(),'travel');
 await search.press('Escape');await cards.nth(3).waitFor();
 assert.equal(await editor.evaluate(node=>node.value??node.textContent),'Synthetic retained draft.');
 assert.ok(searches.some(request=>request.query==='travel'&&request.tag==='#Trips/China'&&request.from&&request.before&&request.match==='keywords'));
 assert.equal(calls.some(call=>call.endpoint==='/messages'&&call.method==='POST'),false);
});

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
    assert.equal(await page.locator('[data-desktop-notes] .desktop-date-panel').count(),0);
    assert.equal(await page.locator('.desktop-save-context').isVisible(),false);
    await editor.fill('Synthetic retained writing draft.');
    await editor.evaluate(node=>window.keptFilterEditor=node);
    const order=await cards.evaluateAll(nodes=>nodes.map(node=>node.dataset.record));
    await trigger.press('ArrowDown');
    await panel.waitFor();
    assert.equal(await panel.getByRole('button',{name:'All notes',exact:true}).evaluate(node=>node===document.activeElement),true);
    assert.match(await panel.innerText(),/Newest first · Pinned notes first/);
    const box=await panel.boundingBox();
    assert.ok(box.x>=0&&box.x+box.width<=width&&box.y>=0&&box.y+box.height<=500);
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
    await editor.click();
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
    assert.equal(await page.locator('[data-desktop-notes] .desktop-date-panel').count(),0);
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
