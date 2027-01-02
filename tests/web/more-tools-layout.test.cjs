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
   controls:[...panel.querySelectorAll('button')].filter(button=>button.getClientRects().length).map(button=>{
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

test('Notes toolbars keep full-size actions and Save on one row as the writing column changes',async t=>{
 const {page,calls}=await current(t,{width:1280,height:800});
 const writer=page.locator('#captureForm'),draft=writer.getByRole('textbox',{name:'New record',exact:true});
 const more=writer.getByLabel('More tools',{exact:true});
 await draft.fill('Synthetic draft');
 await page.locator('[data-record] .record-body').first().dblclick();
 await page.locator('.inline-edit-footer').waitFor();
 // A wider fallback font on Linux used to push Files into the overflow menu.
 await page.addStyleTag({content:'@media (width: 321px) { .inline-edit-actions button { font: 15px monospace !important; } }'});
 for(const width of [1280,712,375,320,321,360,390,414,820,1280]){
  await page.setViewportSize({width,height:800});
  await page.waitForFunction(()=>document.querySelector('.shell').getAnimations().every(a=>a.playState!=='running'));
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const rows=await page.locator('.capture-footer,.inline-edit-footer').evaluateAll(footers=>footers.map(footer=>{
   const rect=footer.getBoundingClientRect();
   const controls=[...footer.querySelectorAll('button,summary')].filter(button=>button.getClientRects().length&&!button.closest('[inert]'));
   const save=controls.find(button=>button.matches('[data-capture-save],[data-inline-save]')).getBoundingClientRect();
   // A tool can stay inside the footer yet cover the count or Save.
   const tools=footer.querySelector('.capture-tools'),end=tools.getBoundingClientRect().right;
   const invalid=controls.filter(button=>{
    const b=button.getBoundingClientRect();
    if(tools.contains(button)&&b.right>end+1)return true;
    return b.width<32||b.left<rect.left-1||b.right>rect.right+1||Math.abs(b.y+b.height/2-save.y-save.height/2)>1;
   });
   return {invalid:invalid.map(b=>b.getAttribute('aria-label')),labels:controls.map(b=>b.getAttribute('aria-label'))};
  }));
  assert.equal(rows.length,2);
  assert.equal(await page.locator('[data-inline-save] span').isVisible(),true,width+'px Save label');
  for(const {invalid,labels} of rows){
   assert.deepEqual(invalid,[],width+'px');
   assert.ok(labels.includes('Record voice'),width+'px Record voice');
   if(width>350)assert.ok(labels.includes('Add files'),width+'px Add files');
   if(width===1280)assert.ok(labels.includes('Add location')&&labels.includes('Photo')&&!labels.includes('More tools'));
  }
  if(width===375){
   const overflow=rows.some(row=>row.labels.includes('More tools'));
   if(overflow)await more.click();
   for(const label of ['Photo','Record video','Add location']){
    assert.equal(await writer.getByRole('button',{name:label,exact:true}).isVisible(),true,label);
   }
   await writer.getByRole('button',{name:'Formatting',exact:true}).click();
   for(const label of ['Add a tag','Bold','Bulleted list','Numbered list','Code block','Markdown source']){
    assert.equal(await writer.getByRole('button',{name:label,exact:true}).isVisible(),true,label);
   }
   await writer.getByRole('button',{name:'Formatting',exact:true}).click();
   assert.equal(await writer.getByRole('button',{name:'Formatting',exact:true}).evaluate(node=>node===document.activeElement),true);
  }
 }
 assert.equal((await draft.innerText()).trim(),'Synthetic draft');
 assert.equal(calls.filter(call=>call.method==='POST').length,0);
});

test('Formatting follows available toolbar space and returns keyboard focus to its visible anchor',async t=>{
 const {page}=await current(t,{width:1200,height:720});
 const tools=page.locator('#captureForm .capture-tools');
 const toggle=tools.getByRole('button',{name:'Formatting',exact:true});
 const more=tools.getByLabel('More tools',{exact:true});
 // A short writing column in a wide window has room for only three tools.
 await tools.evaluate(el=>{el.style.maxWidth='140px';});
 await more.click();
 await toggle.click();
 const palette=tools.locator('.capture-format-panel');
 await palette.waitFor();
 assert.equal(await more.getAttribute('aria-label'),'More tools');
 await page.setViewportSize({width:320,height:630});
 await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 const commands=palette.locator('button:visible');
 const firstRow=await commands.evaluateAll(buttons=>buttons.filter(b=>b.getBoundingClientRect().top===buttons[0].getBoundingClientRect().top).length);
 assert.equal(firstRow,4);
 const missed=await commands.evaluateAll(items=>items.filter(button=>{
  const r=button.getBoundingClientRect();
  return r.left<0||r.right>innerWidth||r.top<0||r.bottom>innerHeight||
   !button.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
 }).map(b=>b.getAttribute('aria-label')));
 assert.deepEqual(missed,[]);
 await page.keyboard.press('Escape');
 assert.ok(await more.evaluate(b=>b===document.activeElement));
 await tools.evaluate(el=>{el.style.maxWidth='';});
 await page.setViewportSize({width:1200,height:720});
 await toggle.waitFor();
 assert.ok(await toggle.evaluate(b=>b===b.closest('.capture-tools').firstElementChild));
});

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
  assert.equal(await page.locator('.capture-more-panel button:enabled:visible').first().evaluate(node=>node===document.activeElement),true);
  const modes=page.getByRole('button',{name:'Recording options',exact:true});
  if(await modes.isVisible()){
   assert.equal(await page.getByRole('button',{name:'Record audio only',exact:true}).isVisible(),false);
   await modes.press('ArrowRight');
   assert.deepEqual((await visibility(page)).controls.filter(control=>!control.visible),[]);
   await page.keyboard.press('Escape');
   assert.equal(await modes.evaluate(node=>node===document.activeElement),true);
   await modes.click();
  }
  assert.equal(await page.getByRole('button',{name:'Record audio only',exact:true}).isVisible(),true);
  if(await page.locator('.capture-more-panel[data-modes]').count())await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Escape');
  assert.equal(await trigger.evaluate(node=>node===document.activeElement),true);
  await trigger.click();
  // In a short viewport the popover sits left of the trigger, covering the
  // first few words. Click the visible portion of the actual editor.
  const field=await draft.boundingBox();
  await draft.click({position:{x:field.width-12,y:field.height/2}});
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
