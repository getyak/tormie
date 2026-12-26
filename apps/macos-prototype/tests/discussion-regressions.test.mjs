import test from 'node:test';import assert from 'node:assert/strict';import {chromium,webkit} from 'playwright';import {fixture} from './helpers/mac-surface.mjs';
const open=p=>p.locator('#record-work-completed').click();
for(const engine of [chromium,webkit]){
 test(`${engine.name()}: a local stop command interrupts the selected thread instead of queuing a reply`,async t=>{
  const {page,state,errors}=await fixture(t,engine);
  page.setDefaultTimeout(4500);
  await open(page);
  await page.locator('#thread-select').selectOption('second');
  await page.locator('.conversation-reply-activity').waitFor();
  assert.equal(await page.locator('.message-head [data-action=stop]').count(),0);
  let cancelled=0;
  await page.route('**/api/runs/working/cancel',route=>{
   cancelled++;
   state.runs[1].status='cancelled';
   return route.fulfill({json:state});
  });
  await page.locator('#reply').fill('停止');
  await page.locator('#reply').press('Enter');
  await page.waitForFunction(()=>document.querySelector('#reply')?.value==='');
  assert.equal(cancelled,1);
  assert.deepEqual(errors,[]);
 });
 test(`${engine.name()}: selecting another note keeps the departing unsent follow-up`,async t=>{const {page}=await fixture(t,engine);await open(page);await page.locator('#reply').fill('Synthetic departing draft.');await page.locator('[data-record="ordinary"] time').click();await open(page);assert.equal(await page.locator('#reply').inputValue(),'Synthetic departing draft.');});
 test(`${engine.name()}: a late send clears only its submitted thread draft and keeps current navigation`,async t=>{
  const {page,state}=await fixture(t,engine);state.runs[1].status='completed';await page.evaluate(s=>window.emitSyntheticState(s),state);await open(page);let release,entered;const ready=new Promise(r=>entered=r);
  await page.route('**/api/threads/earlier/messages',async route=>{entered();await new Promise(r=>release=r);await route.fulfill({json:{state,threadId:'earlier',runId:'completed'}});});
  await page.locator('#reply').fill('Synthetic submitted A.');await page.locator('[data-action="send-reply"]').click();await ready;await page.locator('#thread-select').selectOption('second');await page.locator('#reply').fill('Synthetic newer B.');const response=page.waitForResponse('**/api/threads/earlier/messages');release();await response;await page.waitForFunction(()=>!document.querySelector('#reply').disabled);
  assert.equal(await page.locator('#thread-select').inputValue(),'second');assert.equal(await page.locator('#reply').inputValue(),'Synthetic newer B.');await page.locator('#thread-select').selectOption('earlier');assert.equal(await page.locator('#reply').inputValue(),'');
 });
 test(`${engine.name()}: source inspection labels derived text and never substitutes the current version`,async t=>{
  const {page,state,old}=await fixture(t,engine);await open(page);await page.locator('.discussion-source').click();await page.getByRole('dialog',{name:'Derived transcript',exact:true}).waitFor();await page.locator('.source-original').getByText(old,{exact:true}).waitFor();await page.getByRole('button',{name:'Copy transcript',exact:true}).waitFor();await page.keyboard.press('Escape');
  delete state.threads[0].originalText;delete state.records[0].versions;state.threads[0].sourceLayer='original_text';await page.evaluate(s=>window.emitSyntheticState(s),state);assert.equal(await page.locator('.discussion-source').innerText().then(s=>s.includes('Synthetic current version.')),false);await page.locator('.discussion-source').click();await page.getByText('This source version is unavailable in this view.',{exact:true}).waitFor();assert.equal(await page.locator('[data-action="copy-source"]').isDisabled(),true);await page.keyboard.press('Escape');
  state.threads[0].originalText='';await page.evaluate(s=>window.emitSyntheticState(s),state);await page.locator('.discussion-source').click();assert.equal(await page.locator('.source-original').textContent(),'');assert.equal(await page.locator('[data-action="copy-source"]').isDisabled(),false);
 });
 test(`${engine.name()}: source keyboard focus stays in its dialog and narrow editing exposes the note`,async t=>{
  const {page}=await fixture(t,engine);await page.setViewportSize({width:650,height:540});await open(page);await page.locator('.discussion-source').focus();await page.keyboard.press('Enter');assert.equal(await page.evaluate(()=>!!document.activeElement.closest('#overlay [role="dialog"]')),true);await page.keyboard.press('Tab');assert.equal(await page.evaluate(()=>!!document.activeElement.closest('#overlay [role="dialog"]')),true);await page.keyboard.press('Escape');assert.equal(await page.evaluate(()=>document.activeElement.id),'discussion-source');
  await page.locator('.discussion-source').click();await page.locator('[data-action="edit-record"]').click();const editor=page.getByRole('textbox',{name:'Edit note',exact:true});await editor.waitFor();assert.equal(await page.locator('.records-pane').evaluate(n=>n.inert),false);assert.equal(await editor.evaluate(n=>n===document.activeElement),true);
 });
 test(`${engine.name()}: composition Escape belongs to the input method and does not dismiss AI`,async t=>{
  const {page}=await fixture(t,engine);await page.setViewportSize({width:650,height:540});await open(page);const reply=page.locator('#reply');await reply.focus();await reply.dispatchEvent('compositionstart');await reply.dispatchEvent('keydown',{key:'Escape',isComposing:true,bubbles:true});await reply.dispatchEvent('compositionend');await page.evaluate(()=>new Promise(requestAnimationFrame));assert.equal(await page.locator('.inspector').count(),1);assert.equal(await reply.evaluate(n=>n===document.activeElement),true);
 });
 test(`${engine.name()}: minimum-height AI keeps Send and close reachable with a long Agent name`,async t=>{
  const {page,state}=await fixture(t,engine);state.agents[0].name='Synthetic long Agent name '.repeat(4).slice(0,80);await page.evaluate(s=>window.emitSyntheticState(s),state);await page.setViewportSize({width:380,height:280});await open(page);await page.locator('#reply').fill('Synthetic short reply.');for(const selector of ['[data-action="send-reply"]','[data-action="close-inspector"]','.discussion-source']){const control=page.locator(selector);await control.scrollIntoViewIfNeeded();const b=await control.boundingBox();assert.ok(b&&b.y>=44&&b.y+b.height<=280,selector+' must remain reachable: '+JSON.stringify(b));}
 });
 test(`${engine.name()}: short source dialogs show complete actions and retain long exact-version originals`,async t=>{
  const {page,state,old,errors}=await fixture(t,engine);
  await open(page);
  for(const viewport of [{width:380,height:280},{width:650,height:300},{width:1200,height:280}]){
   await page.setViewportSize(viewport);await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
   await page.locator('.discussion-source').click();
   const dialog=page.getByRole('dialog',{name:'Derived transcript',exact:true});await dialog.waitFor();
   assert.equal(await dialog.locator('.source-original').textContent(),old);
   for(const selector of ['#source-copy','#source-edit','#source-close']){
    const visible=await dialog.locator(selector).evaluate(n=>{const r=n.getBoundingClientRect(),p=n.closest('[role="dialog"]').getBoundingClientRect();return r.top>=p.top&&r.bottom<=p.bottom&&r.left>=p.left&&r.right<=p.right&&r.bottom<=innerHeight&&[r.top+2,r.bottom-2].every(y=>n.contains(document.elementFromPoint(r.x+r.width/2,y)));});
    assert.equal(visible,true,selector+' must be fully visible at '+JSON.stringify(viewport));
   }
   await page.keyboard.press('Escape');assert.equal(await page.evaluate(()=>document.activeElement.id),'discussion-source');
  }
  const long='Synthetic frozen source before the edit.\n'.repeat(120);state.threads[0].originalText=long;
  await page.evaluate(s=>window.emitSyntheticState(s),state);await page.setViewportSize({width:380,height:280});await page.locator('.discussion-source').click();
  const dialog=page.getByRole('dialog',{name:'Derived transcript',exact:true});assert.equal(await dialog.locator('.source-original').textContent(),long);
  assert.equal(await dialog.evaluate(n=>n.scrollHeight>n.clientHeight),true);
  await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{window.syntheticCopiedSource=text;}}}));
  await dialog.locator('#source-copy').click();assert.equal(await page.evaluate(()=>window.syntheticCopiedSource),long);
  await page.keyboard.press('Escape');assert.equal(await page.locator('#discussion-source').getAttribute('title'),'Derived transcript · version 1');assert.deepEqual(errors,[]);
 });
}

test('a second pointer cannot replace the active divider lease or strand body selection',async t=>{
 const {page}=await fixture(t);await open(page);await page.evaluate(()=>{const d=document.querySelector('[data-discussion-resize]');d.setPointerCapture=()=>{};d.hasPointerCapture=()=>false;d.dispatchEvent(new PointerEvent('pointerdown',{pointerId:1,clientX:800,button:0,bubbles:true}));d.dispatchEvent(new PointerEvent('pointerdown',{pointerId:2,clientX:860,button:0,bubbles:true}));d.dispatchEvent(new PointerEvent('pointerup',{pointerId:1,clientX:800,bubbles:true}));d.dispatchEvent(new PointerEvent('pointerup',{pointerId:2,clientX:860,bubbles:true}));});assert.equal(await page.evaluate(()=>document.body.style.userSelect),'');assert.equal(await page.evaluate(()=>document.body.style.cursor),'');
});
