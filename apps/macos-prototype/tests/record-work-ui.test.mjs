import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium, webkit } from 'playwright';
import {fixture} from './helpers/mac-surface.mjs';


for(const engine of [chromium,webkit])test(`${engine.name()}: Mac result reading preserves both Agent relationships, source versions and the writing draft`,async t=>{
  const {page,errors,mutations,old,state}=await fixture(t,engine);
  assert.equal(await page.locator('[data-action="save-record"]').getAttribute('aria-label'),'Save with rules');
  assert.equal(await page.locator('[data-action="save-record"]').isDisabled(),true);
  const card=page.locator('[data-record="note"]');
  assert.equal(await card.locator('.record-work-item').count(),2);
  assert.equal(await page.locator('[data-record="ordinary"] .record-work').count(),0);
  await card.getByText('Based on version 1',{exact:true}).waitFor();
  await card.getByText('Reading selected sources',{exact:true}).waitFor();
  const editor=page.getByRole('textbox',{name:'New record',exact:true});await editor.fill('Synthetic unsent writing draft.');
  await editor.evaluate(node=>{window.retainedCapture=node;});
  const entrance=card.getByRole('button',{name:'Read result',exact:true});await entrance.click();
  const dialog=page.getByRole('dialog',{name:'A result from Pi'});await dialog.waitFor();
  assert.equal(await page.locator('.inspector').count(),0);
  await page.setViewportSize({width:1200,height:600});
  const scroll=await dialog.evaluate(node=>{window.retainedResult=node;node.scrollTop=80;return node.scrollTop;});assert.ok(scroll>0);
  await dialog.getByRole('button',{name:'Inspect source',exact:true}).focus();
  const next=structuredClone(state);next.recordsRevision='changed';next.records[0].version=3;next.records[0].text='A newly edited synthetic original.';
  await page.evaluate(next=>window.emitSyntheticState(next),next);
  assert.equal(await dialog.evaluate(node=>node===window.retainedResult),true);
  assert.equal(await dialog.evaluate(node=>node.scrollTop),scroll);
  assert.equal(await dialog.getByRole('button',{name:'Inspect source',exact:true}).evaluate(node=>node===document.activeElement),true);
  await dialog.getByRole('button',{name:'Inspect source',exact:true}).click();
  await page.getByText('Derived transcript · version 1 · Synthetic example',{exact:true}).waitFor();
  await page.locator('.source-original').getByText(old,{exact:true}).waitFor();
  assert.equal(await page.locator('.source-original').getByText('Synthetic current version.',{exact:true}).count(),0);
  await page.getByRole('button',{name:'Back to result',exact:true}).click();
  await page.keyboard.press('Escape');
  assert.equal(await entrance.evaluate(node=>node===document.activeElement),true);
  assert.equal(await editor.innerText(),'Synthetic unsent writing draft.');
  assert.equal(await editor.evaluate(node=>node===window.retainedCapture),true);
  await entrance.click();await dialog.getByRole('button',{name:'Continue discussion',exact:true}).click();
  await page.locator('.inspector').waitFor();
  await page.locator('.inspector').getByText('Earlier record · version 1. Replies keep their original source.',{exact:true}).waitFor();
  assert.deepEqual(mutations,[]);assert.deepEqual(errors,[]);
});

test('Mac quick capture keeps receiving controls and Save inside a 380 by 280 window',async t=>{
  const {page,errors}=await fixture(t);
  await page.setViewportSize({width:380,height:280});
  const editor=page.getByRole('textbox',{name:'New record',exact:true});await editor.fill('Synthetic small-window draft.');
  const box=await page.locator('[data-action="save-record"]').boundingBox();
  assert.ok(box.y>=0&&box.y+box.height<=280&&box.x+box.width<=380);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  assert.deepEqual(errors,[]);
});

for(const engine of [chromium,webkit])test(`${engine.name()}: browsing older notes keeps capture pinned and retains the reading position on updates`,async t=>{
  const {page,state,errors,mutations}=await fixture(t,engine);
  state.records.push(...Array.from({length:28},(_,index)=>({id:'history-'+index,text:'Synthetic older note '+index+'.\nA small thought worth keeping.',version:1,createdAt:'2026-11-09T01:00:00Z',synthetic:true})));
  state.recordsTotal=state.records.length;
  await page.evaluate(next=>window.emitSyntheticState(next),state);
  const editor=page.getByRole('textbox',{name:'New record',exact:true});await editor.fill('Synthetic draft while browsing.');
  await editor.evaluate(node=>{window.retainedCapture=node;});
  const capture=page.locator('.capture'),before=await capture.boundingBox();
  const firstHistory=page.locator('[data-record="history-0"]'),start=await firstHistory.boundingBox();
  await page.locator('[data-record="note"] .record-body').hover();await page.mouse.wheel(0,700);
  await page.waitForFunction(top=>document.querySelector('[data-record="history-0"]').getBoundingClientRect().top<top-300,start.y);
  await page.waitForFunction(()=>document.querySelector('.record-scroll').scrollTop>=699);
  const after=await capture.boundingBox();assert.equal(after.y,before.y,'capture remains pinned while older notes scroll');

  await page.locator('[data-record="history-0"] .record-body').click();
  const reading=page.getByRole('region',{name:'Saved notes',exact:true});await reading.evaluate(node=>node.focus({preventScroll:true}));
  const visible=await page.locator('[data-record]').evaluateAll(nodes=>{const viewport=document.querySelector('.record-scroll').getBoundingClientRect();const node=nodes.find(item=>item.getBoundingClientRect().bottom>viewport.top+1);return {id:node.dataset.record,top:node.getBoundingClientRect().top};});
  state.records.unshift({id:'fresh',text:'A synthetic newly synchronized note.',version:1,createdAt:'2026-11-10T03:00:00Z',synthetic:true});
  state.recordsTotal=state.records.length;state.recordsRevision='fresh-revision';state.runs[1].text='A source check is still running.';
  await page.evaluate(next=>window.emitSyntheticState(next),state);
  await page.locator('[data-record="fresh"]').waitFor({state:'attached'});
  const restored=await page.locator(`[data-record="${visible.id}"]`).boundingBox();assert.ok(Math.abs(restored.y-visible.top)<2,'new notes must not displace the reading anchor');
  assert.equal(await reading.evaluate(node=>node===document.activeElement),true,'keyboard reading must retain focus on progress updates');
  assert.equal(await editor.innerText(),'Synthetic draft while browsing.');assert.equal(await editor.evaluate(node=>node===window.retainedCapture),true);
  await page.locator('.record-scroll').evaluate(node=>node.scrollTop=0);
  await page.locator('[data-action="toggle-format"]').click();await page.getByRole('button',{name:'Heading',exact:true}).waitFor();
  const expanded=await page.locator('.format-menu').boundingBox();assert.ok(expanded.y>44&&expanded.y+expanded.height<820);
  await page.locator('[data-action="toggle-format"]').click();
  await page.locator('.record-scroll').evaluate((node,position)=>node.scrollTop+=document.querySelector(`[data-record="${position.id}"]`).getBoundingClientRect().top-position.top,visible);
  await page.getByRole('button',{name:'Quick note',exact:true}).click();await page.setViewportSize({width:420,height:340});
  assert.equal(await editor.innerText(),'Synthetic draft while browsing.');
  await page.getByRole('button',{name:'Expand window',exact:true}).click();await page.waitForTimeout(160);await page.setViewportSize({width:1200,height:820});
  await page.waitForFunction(({id,top})=>Math.abs(document.querySelector(`[data-record="${id}"]`).getBoundingClientRect().top-top)<2,visible);
  const expandedAnchor=await page.locator(`[data-record="${visible.id}"]`).boundingBox();assert.ok(Math.abs(expandedAnchor.y-visible.top)<2,'Quick note must retain the reading position');
  await page.keyboard.press('Meta+k');const search=page.getByRole('textbox',{name:'Search your records',exact:true});assert.equal(await search.evaluate(node=>node===document.activeElement),true);
  await search.fill('older note 2');assert.equal(await page.locator('.record-scroll').evaluate(node=>node.scrollTop),0);
  await page.getByRole('button',{name:'Show all notes',exact:true}).click();assert.equal(await page.locator('.record-scroll').evaluate(node=>node.scrollTop),0);
  assert.equal(await editor.innerText(),'Synthetic draft while browsing.');
  assert.deepEqual(mutations,[]);assert.deepEqual(errors,[]);
});



for(const engine of [chromium,webkit])test(`${engine.name()}: the card menu inspects current version independently of an older discussion and can select the earlier original`,async t=>{
 const {page,old,errors,mutations}=await fixture(t,engine);
 const card=page.locator('[data-record="note"]');
 await card.locator('[data-record-run="completed"] .record-feedback').click();
 await page.locator('.inspector').getByText('Earlier record · version 1. Replies keep their original source.',{exact:true}).waitFor();
 await card.getByRole('button',{name:'Note actions',exact:true}).click();
 await page.getByRole('menuitem',{name:'More',exact:true}).click();
 await page.getByRole('menuitem',{name:'Original and versions',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'Original and versions',exact:true});await dialog.waitFor();
 assert.equal(await dialog.locator('.source-original').textContent(),'Synthetic current version.');
 await dialog.getByText('Original note · Version 2',{exact:true}).waitFor();
 await dialog.getByRole('button',{name:'Version 1',exact:true}).click();
 await dialog.getByText('Original note · Version 1',{exact:true}).waitFor();
 assert.equal(await dialog.locator('.source-original').textContent(),old);
 await dialog.getByRole('button',{name:'Version 2',exact:true}).click();
 await dialog.getByText('Original note · Version 2',{exact:true}).waitFor();
 assert.equal(await dialog.locator('.source-original').textContent(),'Synthetic current version.');
 assert.deepEqual(mutations,[]);assert.deepEqual(errors,[]);
});


for(const engine of [chromium,webkit])test(`${engine.name()}: long sidebar content scrolls independently while account actions remain reachable in short and narrow windows`,async t=>{
 const {page,state,errors,mutations}=await fixture(t,engine);
 state.account.email='synthetic-layout-workspace@example.invalid';
 // Simulate an expanded long filter. Agent contacts now live under assistant settings.
 await page.addStyleTag({content:'.sidebar-scroll::after{content:"";display:block;height:1200px;flex:none}'});
 state.agents.push(...Array.from({length:24},(_,index)=>({id:'layout-'+index,name:'Synthetic reading and writing companion '+index,kind:'pi',enabled:true,revision:1,tags:[]})));
 await page.evaluate(next=>window.emitSyntheticState(next),state);
 const editor=page.getByRole('textbox',{name:'New record',exact:true});await editor.fill('Synthetic retained layout draft.');
 for(const viewport of [{width:1440,height:900},{width:1100,height:560},{width:800,height:600},{width:420,height:340},{width:380,height:280}]){
  await page.setViewportSize(viewport);
  if(viewport.width<700)await page.getByRole('button',{name:'Toggle sidebar',exact:true}).click();
  if(process.env.TORMIE_UI_EVIDENCE)await page.screenshot({path:'.local/sidebar-polish/'+engine.name()+'-'+viewport.width+'x'+viewport.height+'-'+process.env.TORMIE_UI_EVIDENCE+'.png'});
  const footer=await page.locator('.sidebar-bottom').boundingBox(),settings=await page.getByRole('button',{name:'Open Settings',exact:true}).boundingBox();
  assert.ok(settings&&settings.y>=44&&settings.y+settings.height<=viewport.height-4,'Settings must remain fully inside the window: '+JSON.stringify({viewport,settings,footer}));
  assert.ok(footer&&footer.y+footer.height<=viewport.height,'the footer must not be pushed out by Agents');
  const scroller=page.locator('.sidebar-scroll');assert.ok(await scroller.evaluate(node=>node.scrollHeight>node.clientHeight),'only the long navigation area should overflow');
  await scroller.focus();const sidebarTop=await scroller.evaluate(node=>{node.scrollTop=node.scrollHeight;return node.scrollTop;});
  state.runs[1].text='Synthetic background update '+viewport.width;await page.evaluate(next=>window.emitSyntheticState(next),state);
  assert.ok(Math.abs(await scroller.evaluate(node=>node.scrollTop)-sidebarTop)<1,'background sync must preserve the sidebar reading position '+JSON.stringify({viewport,sidebarTop,actual:await scroller.evaluate(node=>node.scrollTop)}));
  assert.equal(await scroller.evaluate(node=>node===document.activeElement),true,'keyboard browsing must retain the sidebar focus');
  await page.getByRole('button',{name:'Open Settings',exact:true}).focus();assert.equal(await page.getByRole('button',{name:'Open Settings',exact:true}).evaluate(node=>node===document.activeElement),true);
  await page.keyboard.press('Enter');await page.getByRole('dialog',{name:'Settings',exact:true}).waitFor();await page.keyboard.press('Escape');
  if(viewport.width<700){await page.keyboard.press('Escape');await page.waitForFunction(()=>!document.querySelector('.shell').classList.contains('sidebar-open'));}
  assert.equal(await editor.innerText(),'Synthetic retained layout draft.');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 }
 assert.deepEqual(errors,[]);assert.deepEqual(mutations,[]);
});
