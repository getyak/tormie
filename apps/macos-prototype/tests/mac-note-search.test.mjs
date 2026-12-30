import {test} from 'node:test';
import assert from 'node:assert/strict';
import {webkit} from 'playwright';
import {fixture} from './helpers/mac-surface.mjs';
import {compareRecordOrder} from '../../web/record-order.mjs';
import {noteFilterTerms,foldCardText} from '../../web/note-filter-terms.mjs';

test('Mac Local notes opens search from its header and keeps the query while reading a transcript match', async t=>{
  const {page,state,errors}=await fixture(t,webkit,{signedIn:true,native:true,localNotes:true});
  state.records[0].meta={transcript:{text:'晨间海边散步'}};
  await page.evaluate(value=>window.emitSyntheticState(value),state);
  const search=page.locator('.feed-heading, .mac-notes-heading').getByRole('button',{name:'Search Notes',exact:true});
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
  const input=page.getByRole('searchbox',{name:'Search Notes'});
  await input.fill('的山');
  await input.press('Enter');
  await feed.getByText(/cloud/).waitFor();
  assert.equal(await feed.locator("[data-note-card-list]").getByText(/cached/).count(),0);
  cloudMode='older';
  await page.getByRole('button',{name:'Notes, filter notes',exact:true}).click();
  await page.locator('.desktop-date-panel').getByLabel('From').fill('2026-11-10');
  await page.locator('.desktop-date-panel').getByRole('button',{name:'Apply'}).click();
  await feed.locator("[data-note-card-list]").getByText(/cached/).waitFor();
  assert.equal(await feed.getByText(/cloud/).count(),0);
  await page.getByText('On this Mac · cached notes only',{exact:true}).waitFor();
  cloudMode='offline';
  await input.fill('近处');
  await input.press('Enter');
  await feed.locator("[data-note-card-list]").getByText(/cached/).waitFor();
  cloudMode='current';
  await page.setViewportSize({width:390,height:580});
  await page.waitForFunction(()=>document.querySelector('.shell').dataset.sidebarMode==='drawer');
  assert.equal(await capture.evaluate(node=>node.value??node.textContent),'Synthetic Mac draft');
  await input.press('Escape');
  assert.equal(await input.inputValue(),'');
  assert.deepEqual(errors,[]);
});

test('Mac account search waits for Chinese input and starts the account query before scanning the cache',async t=>{
 const remoteQueries=[],cacheQueries=[];
 let release,started;
 const waiting=new Promise(resolve=>release=resolve),requested=new Promise(resolve=>started=resolve);
 t.after(()=>release());
 const result={id:'chinese-match',version:1,text:'合成测试笔记：项目发生变化',captured_at:'2026-11-10T01:00:00Z'};
 const {page,errors}=await fixture(t,webkit,{signedIn:true,native:true,desktop:true,searchPage:async({route,params,state})=>{
  const query=params.get('q');
  if(query){remoteQueries.push(query);started();await waiting;}
  return route.fulfill({json:{records:query?[result]:state.records,next_cursor:null,tag_scope:null}});
 }});
 await page.route('**/api/records/page?*',async route=>{
  const query=new URL(route.request().url()).searchParams.get('q');
  if(query)cacheQueries.push(query);
  await route.fallback();
 });
 const first=page.locator('.records-list > [data-record]').first();
 await first.waitFor();
 const search=page.getByRole('searchbox',{name:'Search Notes',exact:true});
 await search.focus();
 await page.clock.install();
 await search.evaluate(input=>{
  input.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));
  input.value="项目fa'sheng";
  input.dispatchEvent(new InputEvent('input',{bubbles:true,isComposing:true}));
  // A composing input may also arrive without the event flag.
  input.dispatchEvent(new InputEvent('input',{bubbles:true}));
 });
 await page.clock.runFor(250);
 assert.equal(await first.isVisible(),true);
 assert.equal(await page.getByText('Searching notes…',{exact:true}).isVisible(),false);
 assert.deepEqual(remoteQueries,[]);
 assert.deepEqual(cacheQueries,[]);
 await search.evaluate(input=>{
  input.value='项目发生';
  input.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'发生'}));
  input.dispatchEvent(new InputEvent('input',{bubbles:true}));
 });
 await page.clock.runFor(250);
 await requested;
 assert.deepEqual(remoteQueries,['项目发生']);
 assert.deepEqual(cacheQueries,[]);
 assert.equal(await first.isVisible(),true);
 await page.getByText('Searching notes…',{exact:true}).waitFor();
 release();
 await page.locator('[data-record="chinese-match"]').waitFor();
 assert.deepEqual(errors,[]);
});

test('Mac search cards use the full text column without growing the outer column on wider windows',async t=>{
 const {page,state}=await fixture(t,webkit,{signedIn:true,native:true,desktop:true,searchPage:({route,params,state})=>
  route.fulfill({json:accountPage(state.records,params)})});
 state.records[0].text='这是一段用于检查卡片留白的合成内容。'.repeat(15);
 await page.evaluate(value=>window.emitSyntheticState(value),state);

 const input=page.getByRole('searchbox',{name:'Search Notes',exact:true});
 await input.fill('留白');
 await input.press('Enter');
 const card=page.locator('#saved-notes [data-record="note"]');
 await page.locator('#saved-notes [data-record="ordinary"]').waitFor({state:'detached'});
 const lastParagraph=card.locator('.record-body > p').last();
 assert.equal(await lastParagraph.evaluate(node=>getComputedStyle(node).marginBottom),'0px');

 const measure=selector=>card.evaluate((node,selector)=>{
  const bounds=node.getBoundingClientRect(),style=getComputedStyle(node);
  const innerRight=bounds.right-parseFloat(style.borderRightWidth)-parseFloat(style.paddingRight);
  return {outer:bounds.width,rightGap:innerRight-node.querySelector(selector).getBoundingClientRect().right};
 },selector);
 const measurements=[];
 for(const width of [420,1280,1580]){
  await page.setViewportSize({width,height:800});
  const reading=await measure('.record-body');
  assert.ok(Math.abs(reading.rightGap)<=1,'Unused inner width at '+width+'px: '+reading.rightGap+'px');
  measurements.push(reading.outer);
 }
 assert.ok(measurements[0]<measurements[1]);
 assert.equal(measurements[1],measurements[2]);

 await card.locator('.record-body p').first().dblclick();
 await card.locator('[data-inline-writing]').waitFor();
 const editing=await measure('[data-inline-writing]');
 assert.ok(Math.abs(editing.rightGap)<=1,'Editor leaves '+editing.rightGap+'px unused');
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
  const input=page.getByRole('searchbox',{name:'Search Notes'});
  assert.equal(await input.evaluate(node=>node===document.activeElement),true);
  await input.fill('ordinary');
  await input.press('Enter');
  await feed.getByText('An ordinary synthetic note.',{exact:true}).waitFor();
  await card.waitFor({state:'detached'});
  await input.press('Escape');
  await card.waitFor();
  assert.equal(await card.getByRole('textbox',{name:'Edit note'}).innerText(),'Synthetic retained Mac edit');
  assert.deepEqual(writes,[]);
  assert.deepEqual(errors,[]);
});

for (const desktop of [false]) {
  test(`Mac ${desktop?'account':'local'} search lets an open note edit continue and returns the selection on Escape`, async t=>{
    const {page,state,errors,writes}=await fixture(t,webkit,{signedIn:true,native:true,localNotes:true});
    const card=page.locator('[data-desktop-local-pane] [data-record="note"]');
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
    await page.getByRole('button',{name:'Search Notes',exact:true}).click();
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

test('Short Mac preview leaves the editor usable with AI and search results open',async t=>{
  const {page,errors}=await fixture(t,webkit,{native:true});
  await page.setViewportSize({width:650,height:500});
  await page.locator('#record-work-completed').click();
  const capture=page.getByRole('textbox',{name:'New record',exact:true});
  await capture.fill('Synthetic unsent capture');
  await page.keyboard.press('Meta+f');
  const search=page.getByRole('searchbox',{name:'Search Notes',exact:true});
  await search.fill('synthetic');
  await page.locator('[data-desktop-notes] [data-record="ordinary"]').first().waitFor();
  assert.equal(await capture.isVisible(),true);
  assert.match(await capture.innerText(),/Synthetic unsent capture/);
  assert.equal(await page.locator('.inspector').isVisible(),true);
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('tormie-window-state',{detail:{compact:true,quickNote:true,pinned:false}})));
  await page.locator('.inspector').waitFor({state:'detached'});
  assert.equal(await search.isVisible(),false);
  assert.match(await capture.innerText(),/Synthetic unsent capture/);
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
 const trigger=page.getByRole('button',{name:'Notes, filter notes',exact:true});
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
 const input=page.getByRole('searchbox',{name:'Search Notes',exact:true});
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

// Shared account Notes use the inline feed; the earlier tests above retain
// coverage of the separate legacy/local archive search panel.
const stamp=note=>note.captured_at||note.capturedAt||note.createdAt;
function accountPage(records,params,{cached=false,confirmed=true,revision='initial',limit=60}={}){
 const sort=params.get('sort')||'newest',q=params.get('q')||'',tag=params.get('tag'),from=params.get('captured_from'),before=params.get('captured_before');
 const terms=noteFilterTerms(q);
 const found=records.filter(note=>(!tag||(note.tags||[]).some(value=>value===tag||value.startsWith(tag+'/')))&&
  (!from||Date.parse(stamp(note))>=Date.parse(from))&&(!before||Date.parse(stamp(note))<Date.parse(before))&&
  terms.every(term=>[note.text,note.meta?.transcript?.text,...(note.tags||[])].some(value=>foldCardText(value||'').includes(term))));
 found.sort((a,b)=>compareRecordOrder(a,b,sort));
 let offset=Number(params.get('offset')||0);
 if(!cached&&params.get('cursor')){const cursor=JSON.parse(params.get('cursor'));assert.equal(cursor.sort,sort,'an order switch must retire its cursor');offset=cursor.offset;}
 const next=offset+limit<found.length?offset+limit:null;
 return {records:found.slice(offset,offset+limit),total:found.length,tag_scope:tag||null,capture_scope:{from,before},...(confirmed?{sort_scope:sort}:{}),
  ...(cached?{revision,nextOffset:next}:{next_cursor:next===null?null:JSON.stringify({sort,offset:next})})};
}

test('Mac account keyboard opens an exact search source and the existing Quick Note editor',async t=>{
 const records=Array.from({length:24},(_,index)=>({
  id:`12345678-1234-4234-8234-${String(index).padStart(12,'0')}`,version:2,
  text:`${index===7?'Sparrow':'Synthetic'} note ${index}\n\nThis original is used to measure the reading position.`,
  captured_at:new Date(Date.UTC(2026,10,24-index)).toISOString(),
 }));
 const source=records[7];
 const conversationID='98765432-1234-4234-8234-000000000001';
 const {page,errors}=await fixture(t,webkit,{signedIn:true,native:true,desktop:true,capabilities:{conversation_context_management:true,focused_card_discussions:true,ai:true},
  searchPage:({route,params})=>route.fulfill({json:accountPage(records,params)})});
 await page.route('**/api/shared/records/'+source.id,route=>route.fulfill({json:{record:source,versions:[]}}));
 await page.route('**/api/shared/conversation',route=>route.fulfill({json:{conversation:{id:conversationID,agent_id:'tormie',kind:'daily',is_primary:true}}}));
 await page.route('**/api/shared/conversations?*',route=>route.fulfill({json:{conversations:[]}}));
 await page.route('**/api/shared/conversations/'+conversationID+'/context',route=>route.fulfill({json:{context:{revision:1,sources:[]}}}));
 await page.route('**/api/shared/messages?*',route=>route.fulfill({json:{conversation_id:conversationID,runs:[],messages:records.map(record=>({
  id:record.id,role:'user',text:record.text,created_at:record.captured_at,
 }))}}));
 const feed=page.getByRole('region',{name:'Saved notes',exact:true});
 const search=page.getByRole('searchbox',{name:'Search Notes',exact:true});
 const editor=page.getByRole('textbox',{name:'New record',exact:true});
 const card=feed.locator(`[data-record="${source.id}"]`);
 const windowMode=(compact,quickNote,focusCapture)=>page.evaluate(detail=>window.dispatchEvent(new CustomEvent('tormie-window-state',{detail})),{compact,quickNote,focusCapture,pinned:false});
 const openNativeSearch=()=>page.evaluate(()=>window.dispatchEvent(new Event('tormie-open-notes-search')));
 const searchFocused=()=>page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Search Notes',null,{timeout:3000});
 const focusOn=locator=>locator.evaluate(node=>node===document.activeElement);
 const scrollPosition=()=>page.locator('[data-mac-notes-scroll]').evaluate(node=>node.scrollTop);
 const atPosition=position=>page.waitForFunction(position=>Math.abs(document.querySelector('[data-mac-notes-scroll]').scrollTop-position)<2,position);

 await page.setViewportSize({width:1600,height:820});
 await editor.fill('Synthetic unsent draft.');
 await editor.evaluate(node=>window.originalWriter=node);
 assert.ok((await page.locator('[data-mac-notes-scroll] .feed-column').boundingBox()).width<=768);
 assert.equal(await editor.evaluate(node=>getComputedStyle(node).fontSize),'16px');
 await card.evaluate(node=>node.scrollIntoView({block:'center'}));
 await editor.focus();
 assert.equal(await focusOn(editor),true);
 const beforeSearch=await scrollPosition();
 assert.ok(beforeSearch>100);
 await openNativeSearch();
 await searchFocused();
 await search.press('Escape');
 assert.equal(await focusOn(editor),true);
 await editor.dispatchEvent('compositionstart');
 await openNativeSearch();
 assert.equal(await focusOn(editor),true);
 await editor.dispatchEvent('compositionend');
 await openNativeSearch();
 await searchFocused();
 await search.fill('sparrow');
 await search.press('Enter');
 await page.waitForFunction(()=>document.querySelectorAll('#saved-notes [data-record]').length===1);
 await search.press('ArrowDown');
 assert.equal(await focusOn(card),true);
 await card.press('Enter');
 const original=page.locator('dialog[data-workspace-kind="records"]');
 const checkOriginal=async()=>{
  const body=original.locator('[data-record-text]');
  await body.waitFor();
  assert.equal(await body.innerText(),source.text);
  assert.equal(await original.getByLabel('Saved version',{exact:true}).inputValue(),String(source.version));
 };
 await checkOriginal();
 await page.keyboard.press('Escape');
 await original.waitFor({state:'hidden'});
 assert.equal(await search.inputValue(),'sparrow');
 assert.equal(await focusOn(card),true);
 await page.keyboard.press('Escape');
 assert.equal(await search.inputValue(),'');
 assert.equal(await focusOn(editor),true);
 await atPosition(beforeSearch);

 await card.focus();
 const beforeQuick=await scrollPosition();
 await windowMode(false,true,false);
 await page.setViewportSize({width:420,height:315});
 await windowMode(true,true,true);
 await page.getByRole('heading',{name:'Quick note',exact:true}).waitFor();
 assert.equal(await search.isVisible(),false);
 assert.equal(await feed.isVisible(),false);
 assert.equal(await focusOn(editor),true);
 assert.equal(await editor.evaluate(node=>node===window.originalWriter),true);
 await page.keyboard.type(' Quick.');
 const quickText=await editor.textContent();
 assert.match(quickText,/Quick\./);
 const save=await page.getByRole('button',{name:'Save',exact:true}).boundingBox();
 assert.ok(save&&save.y>=0&&save.y+save.height<=315,'Save stays within Quick Note');
 assert.equal(await page.getByRole('button',{name:'Save',exact:true}).evaluate(control=>{
  const bounds=control.getBoundingClientRect();
  return control.contains(document.elementFromPoint(bounds.x+bounds.width/2,bounds.y+bounds.height/2));
 }),true,'The capture dock does not clip the Save button');
 await page.setViewportSize({width:1600,height:820});
 await windowMode(false,true,false);
 await windowMode(false,false,true);
 await atPosition(beforeQuick);
 await page.waitForFunction(()=>document.activeElement?.hasAttribute('data-record'));
 assert.equal(await focusOn(card),true);
 assert.equal(await editor.textContent(),quickText);
 assert.equal(await editor.evaluate(node=>node===window.originalWriter),true);

 await page.setViewportSize({width:420,height:440});
 await windowMode(true,false,false);
 assert.equal(await search.isVisible(),true,'an ordinary narrow window keeps Notes search');
 assert.equal(await editor.isVisible(),true);

 await page.setViewportSize({width:1600,height:820});
 await page.locator('#sidebar-nav-conversation').click();
 const chat=page.locator('.web-conversations-page');
 const message=chat.locator('textarea[name="message"]');
 await message.fill('Synthetic unsent Mac Chat draft.');
 await message.evaluate(node=>{window.originalChatComposer=node;node.setSelectionRange(4,10);});
 const messages=chat.locator('.message-scroller');
 await page.waitForFunction(()=>{const scroller=document.querySelector('.web-conversations-page .message-scroller');return scroller&&scroller.scrollHeight-scroller.clientHeight>160;});
 const chatPosition=await messages.evaluate(node=>{node.scrollTop=160;return node.scrollTop;});
 assert.ok(chatPosition>0);
 await openNativeSearch();
 await searchFocused();
 assert.equal(await chat.isVisible(),false);
 await search.fill('sparrow');
 await search.press('Enter');
 await page.waitForFunction(()=>document.querySelectorAll('#saved-notes [data-record]').length===1);
 await search.press('ArrowDown');
 await page.keyboard.press('Enter');
 await checkOriginal();
 await page.keyboard.press('Escape');
 await original.waitFor({state:'hidden'});
 assert.equal(await focusOn(card),true);
 assert.equal(await search.inputValue(),'sparrow');
 await page.keyboard.press('Escape');
 await chat.waitFor();
 assert.equal(await search.isVisible(),false);
 assert.equal(await focusOn(message),true);
 assert.deepEqual(await message.evaluate(node=>[node===window.originalChatComposer,node.value,node.selectionStart,node.selectionEnd]),[true,'Synthetic unsent Mac Chat draft.',4,10]);
 assert.equal(await messages.evaluate(node=>node.scrollTop),chatPosition);
 await openNativeSearch();
 await searchFocused();
 await page.getByRole('button',{name:'Notes, filter notes',exact:true}).focus();
 await page.keyboard.press('Escape');
 await chat.waitFor();
 assert.equal(await focusOn(message),true);
 await openNativeSearch();
 await searchFocused();
 await search.evaluate(node=>node.blur());
 await page.keyboard.press('Escape');
 await chat.waitFor();
 assert.equal(await focusOn(message),true);
 assert.deepEqual(errors,[]);
});

const noteIDs=page=>page.locator('#saved-notes [data-record]').evaluateAll(nodes=>nodes.map(node=>node.dataset.record));
async function waitFirst(page,id){await page.waitForFunction(id=>document.querySelector('#saved-notes [data-record]')?.dataset.record===id,id);}
// Follow the last rendered row into the next window, checking the overlap.
// This visits every note in order even when one page spans several windows.
async function readThrough(page,count){
 const ids=[];
 const cards=page.locator('#saved-notes [data-record]');
 while(ids.length<count){
  const batch=await noteIDs(page);
  const start=ids.length?ids.indexOf(batch[0]):0;
  assert.ok(start>=0,'the next viewport overlaps the previous one');
  assert.deepEqual(batch.slice(0,ids.length-start),ids.slice(start));
  ids.push(...batch.slice(ids.length-start));
  if(ids.length>=count)break;
  const tail=batch.at(-1);
  await cards.last().evaluate(node=>node.scrollIntoView({block:'start'}));
  await page.waitForFunction(last=>Array.from(document.querySelectorAll('#saved-notes [data-record]')).at(-1)?.dataset.record!==last,tail);
 }
 return ids;
}
async function chooseOrder(page,sort){
 const response=page.waitForResponse(reply=>{const u=new URL(reply.url());return u.pathname==='/api/shared/records'&&u.searchParams.get('sort')===sort;});
 await page.getByRole('button',{name:'Notes, filter notes',exact:true}).click();await page.getByRole('combobox',{name:'Note order'}).selectOption(sort);await response;
}

test('Mac inline oldest order survives dates, Command-K, query clear and Escape',async t=>{
 const {page,state,errors,mutations}=await fixture(t,webkit,{signedIn:true,native:true,desktop:true,
  searchPage:({route,params,state})=>route.fulfill({json:accountPage(state.records,params)})});
 const localDates=await page.evaluate(()=>({later:new Date(2026,10,10,12).toISOString(),earlier:new Date(2026,10,10,11).toISOString()}));
 state.records[0].createdAt=localDates.later;state.records[1].createdAt=localDates.earlier;
 await page.evaluate(value=>window.emitSyntheticState(value),state);
 await page.setViewportSize({width:600,height:500});
 const editor=page.getByRole('textbox',{name:'New record',exact:true});await editor.fill('Synthetic retained order draft');await editor.evaluate(node=>window.orderDraft=node);
 const title=page.getByRole('button',{name:'Notes, filter notes',exact:true}),menu=page.getByRole('dialog',{name:'Filter notes',exact:true}),input=page.getByRole('searchbox',{name:'Search Notes',exact:true});
 await chooseOrder(page,'oldest');await waitFirst(page,'ordinary');
 await title.click();await menu.getByLabel('From',{exact:true}).fill('2026-11-10');await menu.getByLabel('Through',{exact:true}).fill('2026-11-10');await menu.getByRole('button',{name:'Apply',exact:true}).click();
 await page.keyboard.press('Meta+k');assert.equal(await input.evaluate(node=>node===document.activeElement),true);assert.equal(await page.getByRole('region',{name:'Search notes',exact:true}).count(),0);
 const readFor=q=>page.waitForResponse(reply=>{const u=new URL(reply.url());return u.pathname==='/api/shared/records'&&(u.searchParams.get('q')||'')===q&&u.searchParams.get('sort')==='oldest'&&u.searchParams.has('captured_from');});
 let read=readFor('synthetic');await input.fill('synthetic');await input.press('Enter');await read;await waitFirst(page,'ordinary');
 read=readFor('');await page.getByRole('button',{name:'Clear search',exact:true}).click();await read;assert.equal(await input.inputValue(),'');assert.equal(await input.evaluate(node=>node===document.activeElement),true);
 read=readFor('synthetic');await input.fill('synthetic');await input.press('Enter');await read;
 read=readFor('');await input.press('Escape');await read;assert.equal(await input.inputValue(),'');assert.equal(await title.evaluate(node=>node===document.activeElement),true);
 assert.deepEqual(await page.locator('[data-note-filter-status] button:visible').allInnerTexts(),['2026-11-10','Oldest first']);
 assert.equal(await editor.evaluate(node=>node===window.orderDraft),true);assert.equal(await editor.innerText(),'Synthetic retained order draft');
 await title.click();const box=await menu.boundingBox();assert.ok(box.x>=0&&box.x+box.width<=600&&box.y>=0&&box.y+box.height<=500);
 if(process.env.TORMIE_FILTER_SCREENSHOTS)await page.screenshot({path:process.env.TORMIE_FILTER_SCREENSHOTS+'/mac-inline-order-menu-600.png'});
 await menu.getByRole('button',{name:'All notes',exact:true}).click();assert.match(await page.locator('[data-note-filter-status]').innerText(),/Oldest first/);
 await chooseOrder(page,'newest');await waitFirst(page,'note');assert.equal(mutations.some(path=>path.endsWith('/messages')),false);assert.deepEqual(errors,[]);
});

for(const verified of [true,false])test(`Mac inline fallback verifies order and pages the full cache (${verified})`,async t=>{
 const all=Array.from({length:200},(_,i)=>({id:'ordered-'+String(i+1).padStart(3,'0'),version:1,text:'Synthetic order '+String(i+1).padStart(3,'0'),createdAt:new Date(Date.UTC(2026,0,1)+i*60000).toISOString()}));
 const localReads=[];
 const {page,state,errors}=await fixture(t,webkit,{signedIn:true,native:true,desktop:true,searchPage:({route,params})=>params.get('sort')==='oldest'?route.fulfill({status:503,json:{error:'Synthetic offline'}}):route.fulfill({json:accountPage(all,params)})});
 state.records=[...all].reverse().slice(0,80);await page.evaluate(value=>window.emitSyntheticState(value),state);
 await page.route('**/api/records/page?*',route=>{const p=new URL(route.request().url()).searchParams;localReads.push(Object.fromEntries(p));assert.equal(p.get('match'),null,'unfiltered notes do not request keyword matching');assert.equal(p.get('sort'),'oldest');return route.fulfill({json:accountPage(all,p,{cached:true,confirmed:verified,revision:state.recordsRevision})});});
 await chooseOrder(page,'oldest');
 if(!verified){await page.getByText('This service did not apply the selected note order.',{exact:false}).waitFor();assert.deepEqual(await noteIDs(page),[]);}
 else{
  await page.getByText('On this Mac · cached notes only',{exact:true}).waitFor();await waitFirst(page,all[0].id);
  assert.deepEqual(await readThrough(page,200),all.map(note=>note.id));assert.deepEqual([...new Set(localReads.map(read=>Number(read.offset)))],[0,60,120,180]);
 }
 assert.deepEqual(errors,[]);
});

for(const terminal of [true,false])test(`Mac inline oldest feed shows pending originals only after its terminal page (${terminal})`,async t=>{
 const early={id:'remote-early',version:1,text:'Synthetic early account note',captured_at:'2026-01-01T00:00:00Z'};
 const pending={id:'pending-late',version:0,text:'Synthetic pending device note',createdAt:'2026-12-01T00:00:00Z',pendingSync:true,syncState:'pending'};
 const originals=terminal?[early]:[early,...Array.from({length:60},(_,i)=>({id:'remote-'+String(i+1).padStart(3,'0'),version:1,text:'Synthetic middle original '+i,captured_at:new Date(Date.UTC(2026,0,1)+60000*(i+1)).toISOString()}))];
 const {page,state,errors}=await fixture(t,webkit,{signedIn:true,native:true,desktop:true,searchPage:({route,params})=>route.fulfill({json:accountPage(originals,params)})});
 state.records=[pending,...state.records];await page.evaluate(value=>window.emitSyntheticState(value),state);await chooseOrder(page,'oldest');await waitFirst(page,early.id);
 assert.equal(await page.locator('#saved-notes [data-record="pending-late"]').count(),terminal?1:0);
 if(terminal)assert.deepEqual(await noteIDs(page),[early.id,pending.id]);
 else{
  assert.equal(await page.locator('#saved-notes [data-note-gap]').last().getAttribute('data-end'),'60');
  assert.deepEqual(await readThrough(page,originals.length+1),[...originals.map(note=>note.id),pending.id]);
 }
 assert.deepEqual(errors,[]);
});

test('Mac shared keywords, tag and dates retain a contiguous order through remote and cache pages',async t=>{
 let offline=false;const reads=[];
 const {page,state,errors}=await fixture(t,webkit,{signedIn:true,native:true,desktop:true,searchPage:({route,params,state})=>{reads.push({source:'remote',...Object.fromEntries(params)});return offline?route.fulfill({status:503,json:{error:'Synthetic offline'}}):route.fulfill({json:accountPage(state.records,params,{limit:17})});}});
 const {inside,from,before}=await page.evaluate(()=>({inside:new Date(2026,10,10,12).valueOf(),from:new Date(2026,10,10).toISOString(),before:new Date(2026,10,11).toISOString()}));
 const matching=Array.from({length:73},(_,i)=>({id:'scope-'+String(i).padStart(3,'0'),version:1,text:'Synthetic coast original #Trips/child',tags:['#Trips/child'],meta:{transcript:{text:'review'}},createdAt:new Date(inside+Math.floor(i/4)*60000).toISOString()}));
 state.records=[...matching,{...matching[0],id:'near',meta:{}},{...matching[0],id:'wrong-tag',text:'Synthetic coast original #Work',tags:['#Work']},{...matching[0],id:'before',createdAt:new Date(Date.parse(from)-1).toISOString()},{...matching[0],id:'exclusive-end',createdAt:before}];
 await page.route('**/api/records/page?*',route=>{const p=new URL(route.request().url()).searchParams;reads.push({source:'device',...Object.fromEntries(p)});return route.fulfill({json:accountPage(state.records,p,{cached:true,revision:state.recordsRevision})});});
 await page.evaluate(value=>window.emitSyntheticState(value),state);await chooseOrder(page,'oldest');
 await page.locator('[data-capture-rest]').click();
 const input=page.getByRole('searchbox',{name:'Search Notes',exact:true}),editor=page.getByRole('textbox',{name:'New record',exact:true});await editor.fill('Synthetic retained intersection draft');
 const query=page.waitForResponse(r=>new URL(r.url()).searchParams.get('q')==='coast review');await input.fill('coast review');await input.press('Enter');await query;
 await page.locator('#saved-notes [data-record="scope-000"] [data-record-tag]').click();
 const title=page.getByRole('button',{name:'Notes, filter notes',exact:true}),menu=page.getByRole('dialog',{name:'Filter notes',exact:true});await title.click();await menu.getByLabel('From',{exact:true}).fill('2026-11-10');await menu.getByLabel('Through',{exact:true}).fill('2026-11-10');await menu.getByRole('button',{name:'Apply',exact:true}).click();
 await waitFirst(page,matching[0].id);assert.deepEqual(await readThrough(page,73),matching.map(note=>note.id));
 const scoped=reads.at(-1);assert.equal(scoped.q,'coast review');assert.equal(scoped.match,'keywords');assert.equal(scoped.tag,'#Trips/child');assert.equal(scoped.captured_from,from);assert.equal(scoped.captured_before,before);assert.equal(scoped.sort,'oldest');
 offline=true;await chooseOrder(page,'newest');await page.getByText('On this Mac · cached notes only',{exact:true}).waitFor();await waitFirst(page,matching.at(-1).id);assert.deepEqual(await readThrough(page,73),[...matching].reverse().map(note=>note.id));
 assert.ok(reads.some(read=>read.source==='device'&&Number(read.offset)===60&&read.sort==='newest'&&read.q==='coast review'&&read.tag==='#Trips/child'&&read.captured_from===from&&read.captured_before===before));
 assert.equal(await input.inputValue(),'coast review');assert.equal(await editor.innerText(),'Synthetic retained intersection draft');assert.deepEqual(errors,[]);
});

test('Mac Ask Agent sends the current search with Command-Return, renders real tool receipts and leaves the note editor untouched',async t=>{
 const {createApplication}=await import('../../../server/http.mjs');
 const {configuration}=await import('../../../server/config.mjs');
 const {createServer}=await import('node:http');
 const {mkdtemp,rm}=await import('node:fs/promises');
 const {tmpdir}=await import('node:os');
 const {join}=await import('node:path');
 const {randomUUID}=await import('node:crypto');
 const directory=await mkdtemp(join(tmpdir(),'mac-agent-search-'));
 const config=configuration({TORMIE_DATA_DIR:directory,TORMIE_AI_PROVIDER:'none',TORMIE_DEFAULT_TORMIE_NOTE_ACCESS:'true'});
 Object.assign(config.ai,{enabled:true,key:'synthetic-key',model:'synthetic',base_url:'https://provider.invalid/v1',timeout_ms:30000});
 let finish,note;
 const gate=new Promise(resolve=>{finish=resolve;});
 const app=createApplication({config,fetchImpl:async(_,init)=>{
  const calls=JSON.parse(init.body).messages.filter(m=>m.role==='tool').map(m=>JSON.parse(m.content));
  const tool=(name,args)=>Response.json({choices:[{finish_reason:'tool_calls',message:{content:null,tool_calls:[
   {id:randomUUID(),type:'function',function:{name,arguments:JSON.stringify(args)}}
  ]}}]});
  if(!calls.some(c=>c.result?.items?.some(i=>i.ref?.record_id===note.id)))return tool('tormie_notes_search',{query:'修伞'});
  if(!calls.some(c=>c.tool==='tormie_notes_read'))return tool('tormie_notes_read',{record_id:note.id,version:1});
  await gate;
  const content='你留意过一位**修伞师傅**。每次收摊，他都会把一把小红伞留在门口，给放学遇到雨的孩子。[市集手记](#tormie-source/'+note.id+'/1/original_text)';
  return Response.json({choices:[{finish_reason:'stop',message:{content}}]});
 }});
 const owner=app.store.createUser('ask-agent-mac@example.invalid','synthetic-passphrase').id;
 app.store.privacy.update(owner,{ai_processing:true,voice_transcription:true,disclosure_version:app.store.privacy.disclosure().version});
 note=app.store.createRecord(owner,{text:'修伞师傅每次收摊都把一把小红伞留给放学遇到雨的孩子。'},randomUUID());
 const token=app.store.issueSession(owner).token;
 const server=createServer(app.handle);
 await new Promise(done=>server.listen(0,'127.0.0.1',done));
 t.after(async()=>{finish();server.closeAllConnections();server.close();await app.close();await rm(directory,{recursive:true,force:true});});
 const root='http://127.0.0.1:'+server.address().port+'/api/v1';
 const {capabilities}=await (await fetch(root+'/config')).json();
 const {page,errors,state}=await fixture(t,webkit,{signedIn:true,native:true,desktop:true,account:{userId:owner},capabilities,timeout:10000,
  sync:({route,state})=>route.fulfill({json:state})});
 const sent=[],problems=[];
 await page.route('**/api/shared/**',async route=>{
  const r=route.request(),url=new URL(r.url()),path=url.pathname.slice('/api/shared'.length);
  if(path.startsWith('/records')||path==='/record-work'||path==='/tags')return route.fallback();
  const headers={Authorization:'Bearer '+token,'Content-Type':'application/json'};
  for(const k of ['idempotency-key','x-tormie-chat-tools'])if(r.headers()[k])headers[k]=r.headers()[k];
  if(r.method()==='POST'&&path==='/messages')sent.push(r.postDataJSON());
  const res=await fetch(root+path+url.search,{method:r.method(),headers,body:r.postData()||undefined});
  if(!res.ok)problems.push([path,res.status]);
  // The fixture cannot proxy a live event stream. End after the first
  // receipt to exercise the Mac's authenticated read fallback.
  if(path.endsWith('/events')&&res.ok){
   const reader=res.body.getReader();
   const {value}=await reader.read();
   await reader.cancel();
   return route.fulfill({contentType:'text/event-stream',body:Buffer.from(value)});
  }
  return route.fulfill({status:res.status,contentType:'application/json',body:await res.text()});
 });
 const shot=async name=>{if(process.env.ASK_SCREENSHOT)await page.screenshot({animations:'disabled',path:join(process.env.ASK_SCREENSHOT,'mac-'+name+'.png')});};
 try{
  state.threads=[];state.runs=[];
  state.records[0].text='市集手记\n\n我观察过卖花人包花。她不急着裁纸，先把花枝最下面的刺剪掉。';
  state.records[1].text='傍晚的街角\n\n修伞师傅收摊的时候，门口只挂着一把小红伞。';
  await page.evaluate(v=>window.emitSyntheticState(v),state);
  const draft=page.getByRole('textbox',{name:'New record',exact:true});
  await draft.fill('散步时记下的小事');
  const q='我观察过哪些人？';
  const search=page.getByRole('searchbox',{name:'Search Notes'});
  await search.fill(q);
  const ask=page.getByRole('search').getByRole('button',{name:'Ask Agent',exact:true});
  assert.equal(await ask.locator('kbd').innerText(),'⌘↩');
  assert.equal(await ask.locator('kbd').isVisible(),true);
  await search.press('Meta+Enter');
  const pane=page.getByRole('dialog',{name:'Ask Agent',exact:true});
  const summary=pane.locator('[data-note-research] > summary');
  await summary.filter({hasText:'1 read'}).waitFor();
  assert.equal(sent.length,1);
  assert.equal(sent[0].text,q);
  assert.equal(sent[0].note_research_scope.mode,'question');
  assert.equal(sent[0].start_note_research,true);
  assert.notEqual(sent[0].conversation_id,app.store.primaryConversation(owner).id);
  assert.equal(await pane.locator('textarea[name=message]').inputValue(),'');
  await shot('running');
  await summary.click();await shot('trail');
  finish();
  await pane.getByRole('link',{name:'市集手记',exact:true}).first().waitFor();
  await summary.filter({hasText:'Research trail'}).waitFor();
  await summary.click();await shot('answer');
  assert.equal(await draft.evaluate(node=>node.value??node.textContent),'散步时记下的小事');
  assert.deepEqual(errors,[]);
 }catch(error){
  finish();await shot('failure');
  console.error('Mac search diagnostics',errors,problems,sent.length);throw error;
 }
});
