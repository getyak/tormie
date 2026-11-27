import {test} from 'node:test';
import assert from 'node:assert/strict';
import {webkit} from 'playwright';
import {fixture} from './helpers/mac-surface.mjs';

test('Mac Notes opens search from its header and keeps the query while reading a transcript match', async t=>{
  const {page,state,errors}=await fixture(t,webkit,{signedIn:true,native:true});
  state.records[0].meta={transcript:{text:'晨间海边散步'}};
  await page.evaluate(value=>window.emitSyntheticState(value),state);
  const search=page.locator('.feed-heading, .mac-notes-heading').getByRole('button',{name:'Search notes',exact:true});
  await search.click();
  const panel=page.getByRole('region',{name:'Search notes',exact:true});
  const input=panel.getByRole('searchbox');
  assert.equal(await input.evaluate(element=>element===document.activeElement),true);
  await input.fill('海边');
  assert.equal(await panel.locator('mark').first().textContent(),'海边');
  await panel.getByRole('button',{name:/Synthetic current version/}).click();
  await panel.getByRole('region',{name:'Note',exact:true}).getByText('晨间海边散步',{exact:true}).waitFor();
  await panel.getByRole('button',{name:'Back to results'}).click();
  assert.equal(await input.inputValue(),'海边');
  await input.press('Escape');
  await search.click();
  await panel.getByText('Recently opened',{exact:true}).waitFor();
  assert.deepEqual(errors,[]);
});

test('Mac account Notes filter the feed and verify dates across cloud and device cache', async t=>{
  let cloudMode='current';
  const today='2026-11-10T12:00:00.000Z';
  const remote = {id:'cloud',version:1,kind:'image',text:'远处的山 · cloud',captured_at:today,tags:['#Trip/Hikes']};
  const {page,state,errors}=await fixture(t,webkit,{signedIn:true,native:true,desktop:true,
    searchPage:({route,params,state})=>{
      if(params.get('q')&&cloudMode==='offline')return route.fulfill({status:503,json:{error:{message:'Offline'}}});
      const records=params.get('q')?[remote]:state.records;
      const capture_scope={from:params.get('captured_from'),before:params.get('captured_before')};
      return route.fulfill({json:{records,tag_scope:params.get('tag')||null,next_cursor:null,
        ...(cloudMode==='current'?{capture_scope}:{})}});
    }});
  state.records[0].text='近处的山 · cached';
  state.records[0].createdAt=today;
  await page.evaluate(value=>window.emitSyntheticState(value),state);
  const feed=page.getByRole('region',{name:'Saved notes'});
  const capture=page.getByRole('textbox',{name:'New record',exact:true});
  await capture.fill('Synthetic Mac draft');
  const input=page.getByRole('searchbox',{name:'Search your records'});
  await input.fill('的山');
  await input.press('Enter');
  await feed.getByText(/cloud/).waitFor();
  assert.equal(await feed.getByText(/cached/).count(),0);
  cloudMode='older';
  await page.getByRole('button',{name:'Tormie, filter notes',exact:true}).click();
  await page.locator('.desktop-date-panel').getByLabel('From').fill('2026-11-10');
  await page.locator('.desktop-date-panel').getByRole('button',{name:'Apply'}).click();
  await feed.getByText(/cached/).waitFor();
  assert.equal(await feed.getByText(/cloud/).count(),0);
  await page.getByText('On this Mac · cached notes only',{exact:true}).waitFor();
  cloudMode='offline';
  await input.fill('近处');
  await input.press('Enter');
  await feed.getByText(/cached/).waitFor();
  cloudMode='current';
  await page.setViewportSize({width:390,height:580});
  await page.waitForFunction(()=>document.querySelector('.shell').dataset.sidebarMode==='drawer');
  assert.equal(await capture.evaluate(node=>node.value??node.textContent),'Synthetic Mac draft');
  await input.press('Escape');
  assert.equal(await input.inputValue(),'');
  assert.deepEqual(errors,[]);
});

test('Mac account search keeps an unsaved edit while its card leaves and returns to the feed', async t=>{
  const {page,errors,writes}=await fixture(t,webkit,{signedIn:true,native:true,desktop:true,
    searchPage:({route,params,state})=>route.fulfill({json:{records:state.records.filter(note=>
      note.text.toLowerCase().includes((params.get('q')||'').toLowerCase())),tag_scope:null,next_cursor:null}})});
  const feed=page.getByRole('region',{name:'Saved notes'});
  const card=feed.locator('[data-record="note"]');
  await card.locator('.record-body').dblclick();
  await card.getByRole('textbox',{name:'Edit note'}).fill('Synthetic retained Mac edit');
  await page.keyboard.press('Meta+k');
  const input=page.getByRole('searchbox',{name:'Search your records'});
  assert.equal(await input.evaluate(node=>node===document.activeElement),true);
  await input.fill('ordinary');
  await input.press('Enter');
  await feed.getByText('An ordinary synthetic note.',{exact:true}).waitFor();
  await card.waitFor({state:'detached'});
  await input.press('Escape');
  await card.waitFor();
  assert.equal(await card.getByRole('textbox',{name:'Edit note'}).inputValue(),'Synthetic retained Mac edit');
  assert.deepEqual(writes,[]);
  assert.deepEqual(errors,[]);
});

for (const desktop of [false]) {
  test(`Mac ${desktop?'account':'local'} search lets an open note edit continue and returns the selection on Escape`, async t=>{
    const {page,state,errors,writes}=await fixture(t,webkit,{signedIn:true,native:true,desktop});
    const card=page.locator('[data-record="note"]');
    await card.locator('.record-body').dblclick();
    const editor=card.getByRole('textbox',{name:'Edit note',exact:true});
    await editor.fill('Synthetic draft with a selection');
    await editor.evaluate(node=>{window.keptEdit=node;node.setSelectionRange(10,15,'backward');});
    await page.keyboard.press('Meta+k');
    const panel=page.getByRole('region',{name:'Search notes',exact:true});
    const input=panel.getByRole('searchbox');
    await input.waitFor();
    assert.equal(await panel.getByRole('combobox',{name:'Note type'}).isVisible(),false);
    assert.ok((await panel.boundingBox()).height<70,'An empty search starts as a single row');
    await input.fill('ordinary');
    await panel.getByRole('button',{name:/ordinary synthetic note/}).waitFor();
    if(!desktop){
      state.recordsRevision='quiet-search-refresh';
      state.records[1].text='An ordinary synthetic note refreshed.';
      await page.evaluate(next=>window.emitSyntheticState(next),state);
      await panel.getByRole('button',{name:/ordinary synthetic note refreshed/}).waitFor();
    }
    await input.press('Escape');
    await panel.waitFor({state:'detached'});
    assert.deepEqual(await editor.evaluate(n=>[n===document.activeElement,n===window.keptEdit,n.selectionStart,n.selectionEnd,n.selectionDirection]),[true,true,10,15,'backward']);
    await page.getByRole('button',{name:'Search notes',exact:true}).click();
    await input.waitFor();
    await editor.click();
    await page.keyboard.press('End');
    await page.keyboard.type(' continued');
    assert.match(await editor.inputValue(),/continued$/);
    assert.equal(await panel.isVisible(),true);
    assert.deepEqual(writes,[]);
    assert.deepEqual(errors,[]);
  });
}

test('Short Mac window leaves the editor usable with AI and search results open',async t=>{
  const {page,errors}=await fixture(t,webkit,{signedIn:true,native:true});
  await page.setViewportSize({width:650,height:500});
  await page.locator('#record-work-completed').click();
  const capture=page.getByRole('textbox',{name:'New record',exact:true});
  await capture.fill('Synthetic unsent capture');
  await page.getByRole('button',{name:'Search notes',exact:true}).click();
  const panel=page.getByRole('region',{name:'Search notes',exact:true});
  await panel.getByRole('searchbox').fill('synthetic');
  await panel.getByRole('button',{name:/ordinary synthetic note/}).waitFor();
  assert.equal(await capture.evaluate(node=>{
    const bounds=node.getBoundingClientRect();
    return node.contains(document.elementFromPoint(bounds.x+bounds.width/2,bounds.y+bounds.height/2));
  }),true);
  await capture.click();
  await page.keyboard.press('Meta+ArrowRight');
  await page.keyboard.type(' continues');
  assert.match(await capture.innerText(),/continues$/);
  assert.equal(await panel.isVisible(),true);
  assert.equal(await page.locator('.inspector').isVisible(),true);
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('tormie-window-state',{detail:{compact:true,pinned:false}})));
  await panel.waitFor({state:'detached'});
  assert.equal(await page.getByRole('button',{name:'Search notes',exact:true}).isVisible(),false);
  assert.equal(await page.locator('.inspector').isVisible(),false);
  assert.match(await capture.innerText(),/continues$/);
  assert.deepEqual(errors,[]);
});


test('Mac account title dates and inline keywords intersect through verified cache',async t=>{
 let older=false;
 const {page,state,errors}=await fixture(t,webkit,{signedIn:true,native:true,desktop:true,
  searchPage:({route,params,state})=>route.fulfill({json:{records:state.records,tag_scope:null,next_cursor:null,...(!older?{capture_scope:{from:params.get('captured_from'),before:params.get('captured_before')}}:{})}})});
 const {from,before,inside,outside}=await page.evaluate(()=>({
  from:new Date(2026,10,10).toISOString(),before:new Date(2026,10,11).toISOString(),
  inside:new Date(2026,10,10,12).toISOString(),outside:new Date(2026,10,9,12).toISOString(),
 }));
 state.records[0].capturedAt=inside;state.records[0].createdAt=outside;
 state.records[1].createdAt=outside;
 await page.evaluate(value=>window.emitSyntheticState(value),state);
 await page.route('**/api/records/page?**',route=>{
  const p=new URL(route.request().url()).searchParams,query=p.get('q')||'',from=p.get('captured_from'),before=p.get('captured_before');
  const records=state.records.filter(note=>{
   const captured=note.capturedAt||note.createdAt;
   return (!from||captured>=from)&&(!before||captured<before)&&note.text.toLowerCase().includes(query.toLowerCase());
  });
  return route.fulfill({json:{revision:state.recordsRevision,records,nextOffset:null,capture_scope:{from,before}}});
 });
 const capture=page.getByRole('textbox',{name:'New record',exact:true});await capture.fill('Synthetic retained Mac date draft.');
 await capture.evaluate(node=>window.keptDateCapture=node);
 const trigger=page.getByRole('button',{name:'Tormie, filter notes',exact:true});
 const menu=page.getByRole('dialog',{name:'Filter notes',exact:true});
 older=true;await trigger.click();await menu.getByLabel('From',{exact:true}).fill('2026-11-10');await menu.getByLabel('Through',{exact:true}).fill('2026-11-10');
 await menu.getByRole('button',{name:'Apply',exact:true}).click();
 await page.waitForFunction(()=>document.querySelectorAll('#saved-notes [data-record]').length===1);
 await page.getByText('On this Mac · cached notes only',{exact:true}).waitFor();
 assert.equal(await capture.evaluate(node=>node===window.keptDateCapture),true);
 await page.setViewportSize({width:600,height:500});await trigger.click();
 const box=await menu.boundingBox();assert.ok(box.x>=0&&box.x+box.width<=600&&box.y>=0&&box.y+box.height<=500);
 if(process.env.TORMIE_FILTER_SCREENSHOTS)await page.screenshot({path:process.env.TORMIE_FILTER_SCREENSHOTS+'/mac-date-menu-600.png'});
 await page.keyboard.press('Escape');
 assert.equal(await trigger.evaluate(node=>node===document.activeElement),true);
 const input=page.getByRole('searchbox',{name:'Search your records',exact:true});
 await page.keyboard.press('Meta+k');
 assert.equal(await input.evaluate(node=>node===document.activeElement),true);
 const cacheResponse=query=>page.waitForResponse(response=>{
  const {pathname,searchParams}=new URL(response.url());
  return pathname==='/api/records/page'&&(searchParams.get('q')||'')===query&&(!query||searchParams.get('match')==='keywords')&&
   searchParams.get('captured_from')===from&&searchParams.get('captured_before')===before;
 });
 let scoped=cacheResponse('current');await input.fill('current');await input.press('Enter');await scoped;
 await page.getByRole('button',{name:'Ask AI',exact:true}).waitFor();
 assert.equal(await page.locator('#saved-notes [data-record]').count(),1);
 scoped=cacheResponse('');await page.getByRole('button',{name:'Clear search',exact:true}).click();await scoped;
 assert.equal(await input.inputValue(),'');
 scoped=cacheResponse('current');await input.fill('current');await input.press('Enter');await scoped;
 scoped=cacheResponse('');await input.press('Escape');await scoped;
 assert.equal(await input.inputValue(),'');
 assert.match(await page.locator('[data-note-filter-status]').innerText(),/2026-11-10/);
 assert.equal(await page.locator('#saved-notes [data-record]').count(),1);
 await trigger.click();await menu.getByRole('button',{name:'Clear dates',exact:true}).click();
 await page.locator('#saved-notes [data-record]').nth(1).waitFor();
 assert.equal(await capture.evaluate(node=>node.value??node.textContent),'Synthetic retained Mac date draft.');
 assert.deepEqual(errors,[]);
});
