'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {readFile}=require('node:fs/promises');
const {workspace}=require('./helpers/workspace.cjs');
async function current(t,options={}){
 const fixture=await workspace(t,{count:120,...options});
 await fixture.context.route('**/api/v1/config',route=>route.fulfill({json:{auth:{providers:{email:true},identity_policy:'email-scoped-v1'},capabilities:{desktop_application:true,shared_workspace:true,record_tags:true,record_trash:true,ai:false}}}));
 await fixture.context.route('**/api/v1/conversation-agents',route=>route.fulfill({json:{agents:[{id:'tormie',name:'Tormie',location:'cloud',status:'online'}]}}));
 await fixture.context.route('**/api/v1/record-work?*',route=>route.fulfill({json:{work:[]}}));
 await fixture.page.reload();return fixture;
}
test('AI note previews show readable words without exposing citation syntax or live links',async t=>{
 const {page,context,records}=await current(t,{count:1}),id=records[0].id;
 await context.route('**/api/v1/record-work?*',route=>route.fulfill({json:{work:[{record_id:id,run_id:'synthetic-preview',kind:'conversation',conversation_id:'synthetic-discussion',agent_id:'tormie',version:1,status:'complete',text:'**Next step:** walk.\n\nSee [morning note](#tormie-source/'+id+'/1/original_text). <img src="https://example.invalid/private" onerror="window.previewExecuted=true">'}]}}));
 await page.reload();const preview=page.locator('[data-desktop-work="synthetic-preview"]');await preview.waitFor();
 const text=await preview.locator('p').innerText();assert.ok(text.startsWith('Next step: walk. See morning note.'));
 assert.ok(!text.includes('#tormie-source')&&!text.includes('**'));assert.ok(text.includes('<img'));
 assert.equal(await preview.locator('a,img,script').count(),0);
 assert.equal(await preview.evaluate(node=>getComputedStyle(node).textAlign),'left');
 assert.equal(await page.evaluate(()=>window.previewExecuted),undefined);
 assert.equal((await page.locator('[data-record="'+id+'"] .record-body').innerText()).trim(),records[0].text);
});
test('Web enters the common persistent desktop application and reads beyond one page',async t=>{
 const {page}=await current(t);await page.locator('[data-desktop-application]').waitFor({timeout:5000});
 await page.locator('[data-capture-ready]').waitFor();const live=page.getByRole('textbox',{name:'New record',exact:true});await live.waitFor();await page.getByRole('button',{name:'Markdown source',exact:true}).click();const input=page.getByRole('textbox',{name:'New record Markdown source',exact:true});await input.fill('Synthetic retained original 中文  ');
 await page.locator('[data-desktop-feed]').evaluate(node=>node.scrollTop=node.scrollHeight);
 await page.waitForFunction(()=>document.querySelectorAll('[data-desktop-feed] [data-record]').length>50);
 assert.equal(await input.inputValue(),'Synthetic retained original 中文  ');
 assert.equal(await page.locator('#olderPage').count(),0);assert.equal(await page.locator('[data-desktop-navigation]').count(),1);
});
async function sourceInput(page){
 await page.locator('[data-capture-ready][data-editor-ready="true"]').waitFor();
 const raw=page.getByRole('textbox',{name:'New record Markdown source',exact:true});
 if(!await raw.isVisible()){await page.getByRole('textbox',{name:'New record',exact:true}).waitFor();await page.getByRole('button',{name:'Markdown source',exact:true}).click();}
 return raw;
}
test('a compact Notes workspace keeps Save, media and search reachable without changing the draft',async t=>{
 const {page}=await current(t,{count:3,viewport:{width:320,height:640},hasTouch:true});
 const save=page.locator('[data-capture-save]'),draft=await sourceInput(page);
 assert.equal(await save.isDisabled(),true);
 await draft.fill('Draft kept across resizing and search');
 assert.equal(await save.isEnabled(),true);
 const search=page.getByRole('searchbox',{name:'Search your records'});
 const drafts=page.locator('.desktop-other-drafts > summary');
 for(const width of [320,390,820,1440]){
  await page.setViewportSize({width,height:640});
  const [title,searchField,draftTrigger,composer]=await Promise.all([
   page.locator('.feed-heading .wordmark').boundingBox(),
   search.boundingBox(),
   drafts.boundingBox(),
   page.locator('.capture').boundingBox(),
  ]);
  assert.ok(title.x+title.width<searchField.x&&searchField.x+searchField.width<draftTrigger.x,width+'px header actions follow the wordmark');
  assert.ok(searchField.y+searchField.height<composer.y&&draftTrigger.y+draftTrigger.height<composer.y,width+'px header actions sit above the composer');
  assert.ok(Math.abs(draftTrigger.x+draftTrigger.width-composer.x-composer.width)<1,width+'px header actions align with the composer');
  const outside=await page.locator('.capture-footer :is(button,select):visible').evaluateAll(controls=>controls.filter(control=>{
   const box=control.getBoundingClientRect(),card=control.closest('.capture').getBoundingClientRect();
   return box.left<card.left||box.right>card.right||box.bottom>card.bottom||box.width<24||box.height<24;
  }).map(control=>control.getAttribute('aria-label')||control.textContent));
  assert.deepEqual(outside,[],width+'px capture controls');
 }
 await page.setViewportSize({width:320,height:640});
 await drafts.focus();
 await page.keyboard.press('Enter');
 const find=page.getByRole('button',{name:'Find other drafts',exact:true});
 await find.waitFor();
 const panel=await page.locator('.desktop-draft-panel').boundingBox();
 assert.ok(panel.x>=0&&panel.x+panel.width<=320,'draft popover fits the compact window');
 await find.focus();
 await page.keyboard.press('Escape');
 assert.equal(await find.isVisible(),false);
 assert.equal(await drafts.evaluate(node=>node===document.activeElement),true);
 await page.keyboard.press('Control+k');
 await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Search your records');
 await search.fill('note 2');
 await page.waitForFunction(()=>document.querySelectorAll('[data-desktop-feed] .record').length===1);
 await page.getByRole('button',{name:'Clear search',exact:true}).click();
 await page.waitForFunction(()=>document.querySelectorAll('[data-desktop-feed] .record').length===3);
 assert.equal(await search.evaluate(node=>node===document.activeElement),true);
 assert.equal(await draft.inputValue(),'Draft kept across resizing and search');
});
test('recording has an explicit finish and keeps Save disabled until the original is retained',async t=>{
 const {page,context}=await current(t,{count:0});await context.grantPermissions(['microphone']);const input=await sourceInput(page);await input.fill('Synthetic microphone caption');
 await page.getByRole('button',{name:'Record voice',exact:true}).click();await page.getByRole('button',{name:'Finish recording',exact:true}).waitFor({timeout:5000});
 assert.equal(await page.locator('[data-capture-save]').isDisabled(),true);
 await page.getByRole('button',{name:'Finish recording',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('[data-capture-save]').disabled);
 assert.equal(await input.inputValue(),'Synthetic microphone caption');
});
test('file retention progress cannot turn one Save into a duplicate draft',async t=>{
 const {page,records}=await current(t,{count:0}),input=await sourceInput(page);await input.fill('Synthetic immediate attachment save');await page.evaluate(()=>{const original=File.prototype.arrayBuffer;File.prototype.arrayBuffer=async function(){await new Promise(resolve=>window.finishOriginalCopy=resolve);return original.call(this);};});await page.getByLabel('Choose original files',{exact:true}).setInputFiles({name:'Synthetic.bin',mimeType:'application/octet-stream',buffer:Buffer.from([0,1,255])});await page.locator('[data-capture-save]').click();await page.evaluate(()=>finishOriginalCopy());await page.waitForFunction(()=>document.querySelector('[data-capture-status]')?.textContent==='Saved to your account.');assert.equal(await input.inputValue(),'');assert.equal(records.filter(record=>record.text==='Synthetic immediate attachment save').length,1);
});
test('two visible tabs keep independent durable capture drafts across a save and reload',async t=>{
 const {page,context}=await current(t,{count:1}),other=await context.newPage();await other.goto(page.url());
 const first=await sourceInput(page),second=await sourceInput(other);await first.fill('Synthetic first tab original');await second.fill('Synthetic newer second tab draft');
 await page.locator('[data-capture-save]').click();await page.waitForFunction(()=>document.querySelector('[data-capture-status]')?.textContent.includes('Saved'));
 await other.reload();assert.equal(await (await sourceInput(other)).inputValue(),'Synthetic newer second tab draft');
});
test('a duplicated browser tab acquires its own composer before either tab saves',async t=>{
 const {page,context}=await current(t,{count:1});const first=await sourceInput(page);
 const [other]=await Promise.all([context.waitForEvent('page'),page.evaluate(()=>window.open(location.href,'_blank'))]);
 const second=await sourceInput(other);await first.fill('Synthetic original tab');await second.fill('Synthetic duplicated tab draft');
 await page.locator('[data-capture-save]').click();await page.waitForFunction(()=>document.querySelector('[data-capture-status]')?.textContent.includes('Saved'));
 await other.reload();assert.equal(await (await sourceInput(other)).inputValue(),'Synthetic duplicated tab draft');
});
test('a closed tab draft recovers exact words and original bytes in a new tab',async t=>{
 const {page,context}=await current(t,{count:0,persistent:true});
 await (await sourceInput(page)).fill('  Synthetic closed-tab original 中文  ');
 const bytes=Buffer.from([0,255,1,13,10,128]);
 await page.getByLabel('Choose original files',{exact:true}).setInputFiles({name:'closed-tab.bin',mimeType:'application/octet-stream',buffer:bytes});
 await page.getByText('Draft kept on this device · not sent.',{exact:true}).waitFor();
 const url=page.url();
 await page.close();
 const reopened=await context.newPage();
 await reopened.setViewportSize({width:320,height:640});
 await reopened.goto(url);
 const draft=await sourceInput(reopened);
 const trigger=reopened.locator('.desktop-other-drafts > summary');
 const panel=reopened.locator('.desktop-draft-panel');
 const recover=panel.getByRole('button',{name:'Recover this draft',exact:true});
 await draft.fill('Synthetic current draft');
 await trigger.click();
 await panel.getByRole('button',{name:'Find other drafts',exact:true}).click();
 await recover.click();
 await panel.getByRole('status').filter({hasText:'Keep or save this draft before recovering another one.'}).waitFor();
 assert.equal(await draft.inputValue(),'Synthetic current draft');
 await trigger.click();
 await draft.fill('');
 await trigger.click();
 assert.equal(await recover.evaluate(button=>{button.click();return document.querySelector('[data-capture-ready]').inert;}),true);
 await reopened.getByText('Recovered copy on this device · not sent. The earlier draft is kept.',{exact:true}).waitFor();
 assert.equal(await (await sourceInput(reopened)).inputValue(),'  Synthetic closed-tab original 中文  ');
 await reopened.getByText('closed-tab.bin',{exact:false}).first().waitFor();
 const [download]=await Promise.all([reopened.waitForEvent('download'),reopened.getByRole('button',{name:'Download original',exact:true}).click()]);
 assert.deepEqual(await readFile(await download.path()),bytes);
});
test('a held upload leaves desktop Notes ready to save another original locally',async t=>{
 const {page,context,records}=await current(t,{count:0}),input=await sourceInput(page);
 let releaseUpload,observeUpload;
 const blocked=new Promise(resolve=>{releaseUpload=resolve;}),started=new Promise(resolve=>{observeUpload=resolve;});
 t.after(releaseUpload);
 await context.route('**/api/v1/records',async route=>{
  if(route.request().method()==='POST'&&route.request().postDataJSON().text==='Synthetic held note'){observeUpload();await blocked;}
  await route.fallback();
 });
 const save=page.locator('[data-capture-save]');
 await input.fill('Synthetic held note');await save.click();await started;
 assert.equal(await input.inputValue(),'');
 await input.fill('Synthetic next note');await save.click();
 await page.waitForFunction(()=>document.querySelector('textarea[aria-label="New record Markdown source"]').value==='');
 assert.equal(records.length,0);
 releaseUpload();
 await page.waitForFunction(()=>[...document.querySelectorAll('.record-body')].filter(node=>/Synthetic (held|next) note/.test(node.textContent)).length===2);
 assert.deepEqual(records.map(record=>record.text).sort(),['Synthetic held note','Synthetic next note']);
});
test('a visible offline capture resumes once on reconnect without another Save',async t=>{
 const {page,context,records}=await current(t,{count:1});const input=await sourceInput(page);let offline=true;await context.route('**/api/v1/records',route=>offline&&route.request().method()==='POST'?route.abort('internetdisconnected'):route.fallback());await context.setOffline(true);await input.fill('Synthetic queued while offline');await page.locator('[data-capture-save]').click();
 await page.waitForFunction(()=>document.querySelector('.desktop-pending-delivery')?.hidden===false);offline=false;await context.setOffline(false);
 await page.waitForFunction(()=>document.querySelector('[data-capture-status]')?.textContent==='Saved to your account.',{timeout:5000});
 assert.equal(records.filter(r=>r.text==='Synthetic queued while offline').length,1);
});
test('an expired common workspace returns to a usable sign-in form',async t=>{
 const {page,context}=await current(t,{count:1});await page.locator('[data-desktop-application]').waitFor();
 await context.route('**/api/v1/records?*',route=>route.fulfill({status:401,json:{error:{message:'Synthetic expired session'}}}));
 await page.evaluate(()=>window.dispatchEvent(new Event('online')));
 await page.locator('#authForm').waitFor({timeout:18000});await page.waitForTimeout(200);assert.equal(await page.locator('#authEmail').isVisible(),true);
});
test('a final composing input is committed before saving or recovering Chinese text',async t=>{
 const {page,records}=await current(t,{count:1});const input=await sourceInput(page);
 await input.evaluate(node=>{node.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));node.value='  最终的中文原文  ';node.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertCompositionText',isComposing:true}));node.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'原文'}));});
 await page.locator('[data-capture-save]').click();await page.waitForFunction(()=>document.querySelector('[data-capture-status]')?.textContent==='Saved to your account.');
 assert.equal(records.filter(record=>record.text==='  最终的中文原文  ').length,1);
});
test('common note actions keep pin and related available and retain exact editing',async t=>{
 const {page,records}=await current(t,{count:3});await page.locator('[data-desktop-application]').waitFor({timeout:5000});
 const card=page.locator('[data-record="'+records[0].id+'"]');await card.locator('[data-desktop-menu]').click();
 assert.equal(await page.getByRole('menuitem',{name:'Pin',exact:true}).isEnabled(),true);
 assert.equal(await page.getByRole('menuitem',{name:'Related notes',exact:true}).isEnabled(),true);
 await page.getByRole('menuitem',{name:'Edit',exact:true}).click();const edit=card.getByRole('textbox',{name:'Edit note',exact:true});await edit.waitFor();
 await edit.fill('  Synthetic exact common edit\n\n#Ideas  ');await edit.press('Meta+Enter');
 await page.waitForFunction(id=>document.querySelector('[data-record="'+id+'"] .record-body')?.textContent.includes('Synthetic exact common edit'),records[0].id);
 assert.equal(records[0].text,'  Synthetic exact common edit\n\n#Ideas  ');assert.equal(records[0].version,2);
});
test('an inline edit stays recoverable after its original disappears and after reload',async t=>{
 const {page,records}=await current(t,{count:1});const id=records[0].id,card=page.locator('[data-record="'+id+'"]');await card.locator('.record-body').dblclick();await card.getByRole('textbox',{name:'Edit note',exact:true}).fill('  Synthetic unsent edit 中文  ');
 await page.waitForTimeout(150);records.splice(0);await page.evaluate(()=>window.dispatchEvent(new Event('online')));
 await page.getByText('Original outside this view or unavailable · edit kept.',{exact:true}).waitFor();assert.equal(await page.getByRole('textbox',{name:'Edit note',exact:true}).inputValue(),'  Synthetic unsent edit 中文  ');
 await page.reload();await page.getByText('Original outside this view or unavailable · edit kept.',{exact:true}).waitFor();await page.getByRole('button',{name:'Resume edit',exact:true}).click();const edit=page.getByRole('textbox',{name:'Edit note',exact:true});await edit.waitFor();assert.equal(await edit.inputValue(),'  Synthetic unsent edit 中文  ');assert.equal(await page.getByRole('button',{name:'Save edit',exact:true}).isDisabled(),true);assert.equal(await page.getByRole('button',{name:'Download edit',exact:true}).isEnabled(),true);
});
test('the common application resumes the previous Web outbox without losing its recovery entrance',async t=>{
 const {page,user,records}=await current(t,{count:0});await sourceInput(page);await page.evaluate(async user=>{const {Outbox}=await import('/outbox.mjs');const id=crypto.randomUUID();await new Outbox().enqueue(user.id,{id,key:crypto.randomUUID(),kind:'record',body:{id,text:'Synthetic legacy queued original',kind:'text'}});},user);await page.reload();await page.waitForFunction(()=>[...document.querySelectorAll('.record-body')].some(node=>node.textContent.includes('Synthetic legacy queued original')));assert.equal(records.filter(record=>record.text==='Synthetic legacy queued original').length,1);await page.locator('.desktop-more > summary').click();await page.locator('[data-desktop-route="recovery"]').click();await page.getByRole('heading',{name:'Data on this device',exact:true}).waitFor();
});
test('receiving intent survives roster refresh and delayed recipient recovery',async t=>{
 const {page}=await current(t,{count:0});await sourceInput(page);await page.evaluate(async()=>{const {createDesktopCapture}=await import('/desktop-capture-controller.mjs'),{WorkspaceDrafts}=await import('/workspace-drafts.mjs');const identity={origin:location.origin,userId:crypto.randomUUID(),generation:1},drafts=new WorkspaceDrafts({getIdentity:()=>identity});const root=document.createElement('section');root.id='rules-fixture';root.style='position:fixed;inset:20px;background:white;z-index:10000';document.body.append(root);window.ruleSaves=[];window.ruleAgents=[{id:'tormie',name:'Tormie',enabled:true}];window.rulesCapture=createDesktopCapture({root,host:{source:'macos',drafts,getIdentity:()=>identity,request:async()=>({}),receivingRules:true,captureSubmit:async frozen=>{ruleSaves.push(frozen);return {record:{...frozen.body,version:1}};}}});await rulesCapture.ready;rulesCapture.setAgents(ruleAgents);});
 const root=page.locator('#rules-fixture'),recipient=root.locator('select'),save=root.locator('[data-capture-save]');
 assert.equal(await recipient.isHidden(),true);
 await root.getByRole('button',{name:'Markdown source',exact:true}).click();
 await root.getByRole('textbox',{name:'New record Markdown source',exact:true}).fill('Synthetic rule-routed original');
 await page.evaluate(()=>{
  ruleAgents.push({id:'cloud-helper',name:'Helper',location:'cloud'}, {id:'mac-helper',name:'Helper',location:'mac'},
   {id:'mac-helper',name:'Helper',location:'mac'}, {id:'paused',name:'Paused Agent',enabled:false});
  rulesCapture.setAgents(ruleAgents);
 });
 assert.equal(await recipient.isVisible(),true);
 assert.equal(await recipient.locator('option:checked').textContent(),'Ask for a reply…');
 assert.deepEqual(await recipient.locator('optgroup option').allTextContents(),['Tormie','Helper · Account','Helper · On this Mac']);
 await recipient.selectOption('mac-helper');
 assert.equal(await save.textContent(),'Save & ask');
 await page.evaluate(()=>rulesCapture.setAgents(ruleAgents.map(agent=>agent.id==='mac-helper'?{...agent,enabled:false}:agent)));
 assert.equal(await recipient.locator('option:checked').textContent(),'Selected Agent unavailable');
 await recipient.selectOption('');
 assert.equal(await save.textContent(),'Save');
 await recipient.selectOption('rules');
 await page.evaluate(()=>rulesCapture.setAgents(ruleAgents));
 assert.equal(await recipient.inputValue(),'rules');
 await save.click();
 await page.waitForFunction(()=>ruleSaves.length===1);
 assert.equal(await page.evaluate(()=>ruleSaves[0].intent.reception),'rules');
 assert.equal(await recipient.isHidden(),true);
 await page.evaluate(()=>rulesCapture.dispose());
});
test('writing begun during late application loading keeps its mounted editor',async t=>{
 const {page,context}=await workspace(t,{count:0});let releaseConfig,releaseEntry,entryArrived;const configGate=new Promise(resolve=>releaseConfig=resolve),entryGate=new Promise(resolve=>releaseEntry=resolve),entryReady=new Promise(resolve=>entryArrived=resolve);t.after(()=>{releaseConfig();releaseEntry();});
 await context.route('**/api/v1/config',async route=>{await configGate;await route.fulfill({json:{auth:{providers:{email:true}},capabilities:{desktop_application:true,shared_workspace:true,ai:false}}});});await context.route('**/browser-desktop-entry.mjs',async route=>{const response=await route.fetch();entryArrived();await entryGate;await route.fulfill({response});});await page.reload({waitUntil:'domcontentloaded'});await page.locator('#captureInput').waitFor();releaseConfig();await entryReady;await page.locator('#captureInput').evaluate(node=>window.retainedLateEditor=node);await page.locator('#captureInput').fill('  Synthetic writing begun during module loading 中文  ');releaseEntry();await page.waitForTimeout(250);assert.equal(await page.evaluate(()=>retainedLateEditor===document.querySelector('#captureInput')),true);assert.equal(await page.locator('#captureInput').inputValue(),'  Synthetic writing begun during module loading 中文  ');assert.equal(await page.locator('[data-desktop-application]').count(),0);
});

test('AI previews handle truncated citations, table cell boundaries and bounded local output',async t=>{
 const {page,context,records}=await current(t,{count:1}),id=records[0].id;
 const rows=[{run_id:'cut',text:'Before [saved note](#tormie-source/'+id.slice(0,8),truncated:true},{run_id:'table',text:'| First | Second |\n|---|---|\n| walk | then rest |'},{run_id:'local',text:'Local result '.repeat(2000),scope:'local'}].map(row=>({record_id:id,version:1,status:'complete',...row}));
 await context.route('**/api/v1/record-work?*',route=>route.fulfill({json:{work:rows}}));await page.reload();
 const cut=page.locator('[data-desktop-work="cut"] p');await cut.waitFor();assert.equal(await cut.innerText(),'Before saved note…');
 assert.equal(await page.locator('[data-desktop-work="table"] p').innerText(),'First Second walk then rest');
 const local=await page.locator('[data-desktop-work="local"] p').innerText();assert.ok(local.length<=401&&local.endsWith('…'));
});
