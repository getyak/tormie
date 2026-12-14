'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {mkdir,writeFile}=require('node:fs/promises');
const path=require('node:path');
const {workspace}=require('./helpers/workspace.cjs');

async function current(t,viewport){
 const fixture=await workspace(t,{count:30,viewport});
 await fixture.context.route('**/api/v1/config',route=>route.fulfill({json:{auth:{providers:{email:true}},capabilities:{desktop_application:true,shared_workspace:true,record_tags:true,ai:false,voice_jobs:true,voice:true}}}));
 await fixture.context.route('**/api/v1/conversation-agents',route=>route.fulfill({json:{agents:[]}}));
 await fixture.context.route('**/api/v1/record-work?*',route=>route.fulfill({json:{work:[]}}));
 await fixture.page.reload();
 await fixture.page.locator('[data-capture-rest]').click();
 await fixture.page.locator('[data-capture-ready][data-editor-ready=true]').waitFor();
 return fixture;
}

async function visibility(page){
 return page.locator('.capture-more-panel').evaluate(panel=>{
  const box=panel.getBoundingClientRect();
  return {box:box.toJSON(),anchor:panel.parentElement.querySelector('summary').getBoundingClientRect().toJSON(),viewport:{width:innerWidth,height:innerHeight},
   controls:[...panel.querySelectorAll('button')].map(button=>{
    const r=button.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
    return {name:button.getAttribute('aria-label'),visible:r.x>=0&&r.y>=0&&r.right<=innerWidth&&r.bottom<=innerHeight&&!!hit&&(button===hit||button.contains(hit))};
   }),ancestors:[...function*(node){for(let p=node.parentElement;p;p=p.parentElement)yield p;}(panel)].map(node=>({tag:node.tagName,classes:node.className,overflow:getComputedStyle(node).overflow,box:node.getBoundingClientRect().toJSON()}))};
 });
}

async function evidence(page,label,metrics){
 if(!process.env.MORE_TOOLS_EVIDENCE)return;
 const dir=process.env.MORE_TOOLS_EVIDENCE;await mkdir(dir,{recursive:true});
 await page.screenshot({path:path.join(dir,label+'.png')});
 await writeFile(path.join(dir,label+'.json'),JSON.stringify(metrics));
}

for(const viewport of [{width:1280,height:800},{width:820,height:320},{width:390,height:320}]){
 test(`Recording options remains clickable inside its scrolling dock at ${viewport.width}x${viewport.height}`,async t=>{
  const {page,calls}=await current(t,viewport);
  const errors=[];page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
  const trigger=page.locator('.capture-more-tools > summary');
  const draft=page.getByRole('textbox',{name:'New record',exact:true});
  await draft.fill('Synthetic menu layout check.');
  await trigger.click();
  const metrics=await visibility(page);
  await evidence(page,`${process.env.MORE_TOOLS_STAGE||'check'}-${viewport.width}x${viewport.height}`,metrics);
  assert.deepEqual(metrics.controls.filter(control=>!control.visible),[],'every menu control must fit and receive pointer input');
  assert.match(await page.title(),/Tormie/);
  assert.ok(new URL(page.url()).hostname==='127.0.0.1');
  assert.equal(await page.locator('[data-record]').count()>0,true);
  await trigger.press('Escape');
  assert.equal(await page.locator('.capture-more-panel').isVisible(),false);
  assert.equal(await trigger.evaluate(node=>node===document.activeElement),true);
  await trigger.press('Space');
  assert.equal(await page.locator('.capture-more-panel').isVisible(),true);
  await trigger.click();
  assert.equal(await page.locator('.capture-more-panel').isVisible(),false,'clicking the entrance again closes it');
  await trigger.press('Enter');
  await page.keyboard.press('Tab');
  assert.equal(await page.getByRole('button',{name:'Record audio only',exact:true}).evaluate(node=>node===document.activeElement),true);
  await page.keyboard.press('Escape');
  assert.equal(await trigger.evaluate(node=>node===document.activeElement),true);
  await trigger.click();
  await draft.click();
  assert.equal(await page.locator('.capture-more-panel').isVisible(),false,'outside click closes the disclosure');
  const retained=(await draft.innerText()).replace(/\n\n\u200b$/u,'');
  assert.equal(retained,'Synthetic menu layout check.');
  assert.equal(calls.filter(call=>call.method==='POST').length,0);
  assert.deepEqual(errors,[]);
 });
}

test('Recording options follows its anchor through dock scrolling and viewport resizing',async t=>{
 const {page}=await current(t,{width:820,height:480});
 const draft=page.getByRole('textbox',{name:'New record',exact:true});
 await draft.fill(Array.from({length:25},(_,i)=>`Synthetic long draft line ${i+1}`).join('\n'));
 const dock=page.locator('.capture-document'),trigger=page.locator('.capture-more-tools > summary');
 await dock.evaluate(node=>{node.scrollTop=node.scrollHeight;});
 await trigger.click();
 for(const height of [480,320,280]){
  await page.setViewportSize({width:820,height});
  await trigger.scrollIntoViewIfNeeded();
  await page.waitForTimeout(50);
  const metrics=await visibility(page);
  await evidence(page,`${process.env.MORE_TOOLS_STAGE||'check'}-long-820x${height}`,metrics);
  assert.deepEqual(metrics.controls.filter(control=>!control.visible),[],`menu controls at ${height}px`);
 }
 await dock.evaluate(node=>{node.scrollTop=0;});
 await page.waitForTimeout(50);
 const metrics=await visibility(page);
 assert.deepEqual(metrics.controls.filter(control=>!control.visible),[],'sticky anchor remains usable after scrolling');
 await page.keyboard.press('Escape');
});

test('Recording options opens above an entrance near the bottom and stays inside the right viewport edge',async t=>{
 const {page}=await current(t,{width:390,height:320});
 const trigger=page.locator('.capture-more-tools > summary');
 // Move the real disclosure to controlled viewport edges to exercise collision
 // handling independently of the current composer's preferred dock position.
 await page.locator('.capture-more-tools').evaluate(node=>{
  Object.assign(node.style,{position:'fixed',right:'8px',bottom:'8px',zIndex:'10'});
 });
 await trigger.click();
 const metrics=await visibility(page);
 await evidence(page,`${process.env.MORE_TOOLS_STAGE||'check'}-bottom-right`,metrics);
 assert.deepEqual(metrics.controls.filter(control=>!control.visible),[]);
 assert.ok(metrics.box.bottom<=metrics.anchor.top,'menu flips above its entrance');
 assert.ok(metrics.box.right<=382,'menu fits the right viewport margin');
 await page.keyboard.press('Escape');
 assert.equal(await trigger.evaluate(node=>node===document.activeElement),true);
});
