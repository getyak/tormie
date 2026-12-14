'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {join}=require('node:path');
const {workspace}=require('./helpers/workspace.cjs');

async function notes(t,{width=1440,height=860}={}){
 const fixture=await workspace(t,{count:4,viewport:{width,height}});
 const {page,context,records}=fixture;
 records[0].text='Synthetic travel note #Trips/China';records[0].tags=['#Trips/China'];
 records[1].text='Synthetic travel note #Work';records[1].tags=['#Work'];
 records[2].text='Synthetic earlier travel #Trips/China';records[2].tags=['#Trips/China'];records[2].captured_at='2026-10-28T12:00:00Z';
 records[3].text='Synthetic unrelated note';
 await context.route('**/api/v1/config',route=>route.fulfill({json:{auth:{providers:{email:true}},capabilities:{desktop_application:true,shared_workspace:true,record_tags:true,ai:false}}}));
 await context.route('**/api/v1/conversation-agents',route=>route.fulfill({json:{agents:[]}}));
 await context.route('**/api/v1/record-work?*',route=>route.fulfill({json:{work:[]}}));
 const reads=[];
 await context.route('**/api/v1/records?*',route=>{
  const p=new URL(route.request().url()).searchParams,tag=p.get('tag'),from=p.get('captured_from'),before=p.get('captured_before'),query=(p.get('q')||'').toLowerCase();
  reads.push(Object.fromEntries(p));
  const found=records.filter(note=>(!query||note.text.toLowerCase().includes(query))&&(!tag||note.tags.some(value=>value===tag||value.startsWith(tag+'/')))&&(!from||note.captured_at>=from)&&(!before||note.captured_at<before));
  return route.fulfill({json:{records:found,total:found.length,tag_scope:tag,capture_scope:{from,before},next_cursor:null}});
 });
 await page.reload();await page.locator('#saved-notes [data-record]').nth(3).waitFor();
 return {...fixture,reads};
}

for(const width of [1440,390])test(`title date, tag and keyword search scopes intersect at ${width}px`,async t=>{
 const {page,records,calls,reads}=await notes(t,{width});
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
 await panel.waitFor({state:'hidden'});
 await page.keyboard.press('Meta+k');
 await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Search Notes');
 const responseFor=query=>page.waitForResponse(response=>{const url=new URL(response.url());return url.pathname.endsWith('/records')&&url.searchParams.get('q')===query&&url.searchParams.has('captured_from');});
 let response=responseFor('Synthetic');await search.fill('Synthetic');await response;
 response=page.waitForResponse(reply=>{const url=new URL(reply.url());return url.pathname.endsWith('/records')&&!url.searchParams.get('q')&&url.searchParams.has('captured_from');});
 if(width===1440)await page.getByRole('button',{name:'Clear search',exact:true}).click();else await search.press('Escape');
 await response;assert.equal(await search.inputValue(),'');
 assert.equal(await search.evaluate(node=>node===document.activeElement),width===1440);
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
 assert.ok(reads.some(call=>call.q==='travel'&&call.match==='keywords'&&call.tag===records[0].tags[0]&&call.captured_from&&call.captured_before));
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

test('a delayed capture undo snapshot keeps title-menu focus and retains undo history',async t=>{
 const {page}=await notes(t,{width:1440,height:600});
 const editor=page.getByRole('textbox',{name:'New record',exact:true}),title=page.getByRole('button',{name:'Tormie, filter notes',exact:true}),panel=page.getByRole('dialog',{name:'Filter notes',exact:true});
 const draft='Synthetic retained undo draft';
 await editor.fill(draft);await editor.evaluate(node=>window.undoDraftEditor=node);
 await title.click();
 // Vditor records its undo snapshot after 800ms. Keep the menu open through
 // that callback: restoring the blurred editor Range steals focus in WebKit.
 await page.waitForTimeout(1100);
 assert.equal(await panel.isVisible(),true);
 assert.equal(await panel.getByRole('button',{name:'All notes',exact:true}).evaluate(node=>node===document.activeElement),true);
 await panel.getByLabel('From',{exact:true}).fill('2026-10-30');
 await panel.getByLabel('Through',{exact:true}).fill('2026-10-30');
 const datePage=page.waitForResponse(response=>{
  const url=new URL(response.url());
  return url.pathname.endsWith('/records')&&url.searchParams.has('captured_from')&&url.searchParams.has('captured_before');
 });
 await panel.getByRole('button',{name:'Apply',exact:true}).click();
 await datePage;
 assert.equal(await title.evaluate(node=>node===document.activeElement),true);
 assert.equal(await editor.evaluate(node=>node===window.undoDraftEditor),true);assert.equal(await editor.innerText(),draft);
 await editor.press('ControlOrMeta+z');await page.waitForFunction(()=>window.undoDraftEditor.isConnected&&window.undoDraftEditor.innerText.trim()==='');
 assert.equal(await editor.evaluate(node=>node===window.undoDraftEditor),true);
 await editor.press('ControlOrMeta+y');await page.waitForFunction(draft=>window.undoDraftEditor.isConnected&&window.undoDraftEditor.innerText===draft,draft);
 assert.equal(await editor.evaluate(node=>node===window.undoDraftEditor),true);
});

for(const width of [1440,390])test(`chronological selection reads complete pages and survives clear at ${width}px`,async t=>{
 const {page,context,records}=await workspace(t,{count:73,viewport:{width,height:600}});
 await context.route('**/api/v1/config',route=>route.fulfill({json:{auth:{providers:{email:true}},capabilities:{desktop_application:true,shared_workspace:true,record_tags:true,ai:false}}}));
 await context.route('**/api/v1/conversation-agents',route=>route.fulfill({json:{agents:[]}}));
 await context.route('**/api/v1/record-work?*',route=>route.fulfill({json:{work:[]}}));
 const reads=[];
 await context.route('**/api/v1/records?*',route=>{
  const p=new URL(route.request().url()).searchParams,sort=p.get('sort')||'newest',q=p.get('q')||'',from=p.get('captured_from'),before=p.get('captured_before');reads.push(Object.fromEntries(p));
  const matching=records.filter(note=>note.text.includes(q)&&(!from||note.captured_at>=from)&&(!before||note.captured_at<before));
  matching.sort((a,b)=>(sort==='oldest'?1:-1)*(a.captured_at.localeCompare(b.captured_at)||(a.id<b.id?-1:1)));
  const offset=Number(p.get('cursor')||0),end=offset+17;
  return route.fulfill({json:{records:matching.slice(offset,end),next_cursor:end<matching.length?String(end):null,total:matching.length,sort_scope:sort,capture_scope:{from,before}}});
 });
 await page.reload();const cards=page.locator('#saved-notes [data-record]');await cards.first().waitFor();
 const title=page.getByRole('button',{name:'Tormie, filter notes',exact:true}),panel=page.getByRole('dialog',{name:'Filter notes',exact:true}),editor=page.getByRole('textbox',{name:'New record',exact:true});
 await editor.fill('Synthetic order draft');await editor.evaluate(node=>window.orderEditor=node);
 await title.click();await panel.getByRole('combobox',{name:'Note order'}).selectOption('oldest');
 await page.waitForFunction(id=>document.querySelector('#saved-notes [data-record]')?.dataset.record===id,records.at(-1).id);
 assert.equal(await title.evaluate(node=>node===document.activeElement),true);
 const loadAll=async()=>{for(let i=0;i<12&&await cards.count()<73;i++){await page.locator('[data-desktop-feed]').evaluate(node=>node.scrollTop=node.scrollHeight);await page.waitForTimeout(150);}};
 await loadAll();assert.equal(await cards.count(),73);assert.deepEqual(await cards.evaluateAll(nodes=>nodes.map(n=>n.dataset.record)),[...records].reverse().map(n=>n.id));
 await title.click();await panel.waitFor();
 const dateBounds=await panel.evaluate(node=>({menu:node.getBoundingClientRect().toJSON(),form:node.querySelector('form').getBoundingClientRect().toJSON()}));
 assert.ok(dateBounds.form.width>0&&dateBounds.form.height>0,'date controls must have a visible layout');
 assert.ok(dateBounds.form.left>=dateBounds.menu.left&&dateBounds.form.right<=dateBounds.menu.right+1&&dateBounds.form.top>=dateBounds.menu.top&&dateBounds.form.bottom<=dateBounds.menu.bottom+1,'date controls must stay inside the title menu');
 await panel.getByLabel('From',{exact:true}).fill('2026-10-30');await panel.getByLabel('Through',{exact:true}).fill('2026-10-30');await panel.getByRole('button',{name:'Apply',exact:true}).click();
 await page.keyboard.press('Meta+k');const search=page.getByRole('searchbox',{name:'Search Notes'});await search.fill('Synthetic');await page.waitForTimeout(250);await search.press('Escape');
 await page.waitForFunction(()=>document.querySelector('input[type=search]')?.value==='');
 assert.match(await page.locator('[data-note-filter-status]').textContent(),/Oldest first/);assert.match(await page.locator('[data-note-filter-status]').textContent(),/2026-10-30/);
 assert.equal(await editor.evaluate(node=>node===window.orderEditor),true);assert.equal(await editor.evaluate(node=>node.value??node.textContent),'Synthetic order draft');assert.equal(await search.evaluate(node=>node===document.activeElement),false);
 await title.click();await panel.getByRole('button',{name:'All notes',exact:true}).click();await page.waitForTimeout(200);assert.equal(reads.at(-1).sort,'oldest');assert.equal(reads.at(-1).captured_from,undefined);
 await title.click();await panel.getByRole('combobox',{name:'Note order'}).selectOption('newest');await page.waitForFunction(id=>document.querySelector('#saved-notes [data-record]')?.dataset.record===id,records[0].id);
 await loadAll();assert.deepEqual(await cards.evaluateAll(nodes=>nodes.map(n=>n.dataset.record)),records.map(n=>n.id));
});

test('scrolling a cached Notes page during refresh resumes its missing page', async t => {
 const {page,context,records}=await workspace(t,{count:34,viewport:{width:390,height:600}});
 await context.route('**/api/v1/config',route=>route.fulfill({json:{auth:{providers:{email:true}},capabilities:{desktop_application:true,shared_workspace:true,record_tags:true,ai:false}}}));
 await context.route('**/api/v1/record-work?*',route=>route.fulfill({json:{work:[]}}));
 let holdNewest=false,started,release;
 const refreshStarted=new Promise(resolve=>{started=resolve;});
 const refreshHeld=new Promise(resolve=>{release=resolve;});
 t.after(release);
 await context.route('**/api/v1/records?*',async route=>{
  const params=new URL(route.request().url()).searchParams;
  const sort=params.get('sort')||'newest',cursor=Number(params.get('cursor')||0);
  if(holdNewest&&sort==='newest'&&!cursor){holdNewest=false;started();await refreshHeld;}
  const ordered=sort==='oldest'?[...records].reverse():records;
  const end=cursor+17;
  return route.fulfill({json:{records:ordered.slice(cursor,end),next_cursor:end<ordered.length?String(end):null,total:ordered.length,sort_scope:sort}});
 });
 await page.reload();
 const cards=page.locator('#saved-notes [data-record]');
 await cards.nth(16).waitFor();
 const title=page.getByRole('button',{name:'Tormie, filter notes',exact:true});
 const order=page.getByRole('combobox',{name:'Note order'});
 await title.click();await order.selectOption('oldest');
 await page.waitForFunction(id=>document.querySelector('#saved-notes [data-record]')?.dataset.record===id,records.at(-1).id);
 holdNewest=true;
 await title.click();await order.selectOption('newest');await refreshStarted;
 assert.equal(await cards.count(),17);
 await page.locator('[data-desktop-feed]').evaluate(node=>{
  node.scrollTop=node.scrollHeight;
  node.dispatchEvent(new Event('scroll'));
 });
 release();
 await cards.nth(33).waitFor({timeout:2500});
 assert.deepEqual(await cards.evaluateAll(nodes=>nodes.map(node=>node.dataset.record)),records.map(record=>record.id));
});

test('oldest pending capture opens a same-device receipt without clearing scope',async t=>{
 const {page}=await workspace(t,{count:1});
 await page.evaluate(async()=>{
  const {createDesktopNotes}=await import('/desktop-notes.mjs');
  const wrapper=document.createElement('section');wrapper.id='pending-order-harness';wrapper.innerHTML='<div data-heading></div><div data-search></div><div data-notes></div>';document.body.append(wrapper);
  const identity={origin:location.origin,userId:'10000000-0000-4000-8000-000000000099',generation:1,workspaceKey:'synthetic-pending'};
  const host={source:'web',getIdentity:()=>identity,capabilities:()=>({}),drafts:{read:async()=>null,save:async()=>{},keys:async()=>[]},request:async()=>({work:[]}),readNotes:async scope=>({records:[{id:'early',version:1,text:'Synthetic early note',captured_at:'2026-01-01T00:00:00Z',tags:[],assets:[]}],sort_scope:scope.sort,capture_scope:{from:scope.from||null,before:scope.before||null},next_cursor:'more'})};
  window.pendingOrderNotes=createDesktopNotes({root:wrapper.querySelector('[data-notes]'),titleRoot:wrapper.querySelector('[data-heading]'),searchRoot:wrapper.querySelector('[data-search]'),host,onError:error=>{throw error;}});await window.pendingOrderNotes.ready;
 });
 const area=page.locator('#pending-order-harness');await area.getByRole('button',{name:'Tormie, filter notes',exact:true}).click();await area.getByRole('combobox',{name:'Note order'}).selectOption('oldest');
 await page.evaluate(()=>window.pendingOrderNotes.saved({id:'pending',version:1,text:'Synthetic device original',captured_at:'2026-12-01T00:00:00Z',pendingSync:true,assets:[]},{scope:'device',capture:true}));
 await area.getByRole('button',{name:'View note',exact:true}).click();const receipt=area.getByRole('dialog',{name:'Saved on this device'});await receipt.getByText('Synthetic device original',{exact:true}).waitFor();
 assert.match(await area.locator('[data-note-filter-status]').textContent(),/Oldest first/);await receipt.getByRole('button',{name:'Close',exact:true}).click();assert.equal(await area.getByRole('button',{name:'View note',exact:true}).isVisible(),true);
 await page.evaluate(()=>window.pendingOrderNotes.saved({id:'pending-attachment',version:0,text:'',captured_at:'2026-12-01T00:00:00Z',pendingSync:true,pendingAttachments:2,pendingFailure:true,assets:[]},{scope:'device',capture:true}));
 await area.getByRole('button',{name:'View note',exact:true}).click();await receipt.getByText('2 original attachments saved with this note.',{exact:true}).waitFor();await receipt.getByText(/Sync needs another attempt/).waitFor();await receipt.getByRole('button',{name:'Close',exact:true}).click();
 await page.evaluate(()=>{window.pendingOrderNotes.dispose();document.getElementById('pending-order-harness').remove();});
});

test('month heatmap opens a local capture day and clears it on a second click',async t=>{
 const {page,context,reads,records}=await notes(t);
 records[0].captured_at=await page.evaluate(()=>{
  const now=new Date();
  return new Date(now.getFullYear(),now.getMonth(),4,12).toISOString();
 });
 await context.route('**/api/v1/records/month-counts?*',route=>{
  const days=new URL(route.request().url()).searchParams.get('days').split(',');
  return route.fulfill({json:{counts:days.slice(1).map((_,i)=>[1,0,2,7,3,1,0,0,1,3,0,2,6,1][i]||0)}});
 });
 await page.reload();
 const month=page.locator('.note-month');
 await month.locator('[data-level="4"][aria-label]').first().waitFor({timeout:6000});
 const day=month.locator('.month-grid button').nth(3);
 const date=await day.getAttribute('data-action-key');
 await day.click();
 await page.waitForFunction(()=>document.querySelector('.month-grid [aria-pressed=true]'));
 const entry=month.locator('.month-agenda button').first();
 await entry.waitFor();
 await entry.click();
 await page.waitForFunction(()=>document.activeElement.matches('article[data-record]'));
 assert.equal(await page.evaluate(()=>document.activeElement.dataset.record),records[0].id);
 assert.equal(reads.at(-1).captured_from,await page.evaluate(d=>new Date(d+'T00:00:00').toISOString(),date));
 await day.click();
 await page.locator('#saved-notes [data-record]').nth(3).waitFor();
 assert.equal(reads.at(-1).captured_from,undefined);
 await month.locator('.month-grid button').first().press('ArrowLeft');
 assert.equal(await page.evaluate(()=>document.activeElement.dataset.actionKey.slice(0,7)===document.querySelector('.month-grid button').dataset.actionKey.slice(0,7)),true);
 assert.notEqual(await day.getAttribute('data-action-key'),date);
 await month.locator('[data-action-key=next]').click();
 await month.locator('[data-action-key=previous]').click();
 assert.notEqual(await day.getAttribute('data-action-key'),date);
 await month.locator('[data-action-key=next]').click();
 assert.equal(await day.getAttribute('data-action-key'),date);
});
