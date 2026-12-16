'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {workspace}=require('./helpers/workspace.cjs');
const path=require('node:path');
const helperAgentID='20000000-0000-4000-8000-000000000047';
async function current(t,triggers=false){
 const f=await workspace(t,{count:0});
 await f.context.route('**/api/v1/config',route=>route.fulfill({json:{auth:{providers:{email:true}},capabilities:{desktop_application:true,shared_workspace:true,ai:true,agent_task_triggers:triggers}}}));
 await f.context.route('**/api/v1/conversation-agents',route=>route.fulfill({json:{agents:[{id:'tormie',name:'Tormie',location:'cloud',status:'online'},{id:helperAgentID,name:'Synthetic helper',location:'cloud',status:'online'}]}}));
 await f.context.route('**/api/v1/record-work?*',route=>route.fulfill({json:{work:[]}}));
 await f.page.reload();await f.page.locator('[data-capture-rest]').waitFor();return f;
}
async function settings(page){
 await page.locator('#accountButton').click();await page.locator('[data-settings-section="capture"]').click();
 return page.getByRole('combobox',{name:'Default after saving',exact:true});
}
async function configure(page,value){const picker=await settings(page);await picker.selectOption(value);await page.locator('[data-settings-status]').getByText('Saved on this device.',{exact:true}).waitFor();await page.locator('[data-workspace-close]').click();}

test('Capture settings preserve Save only, persist a default after reload and reuse it after saving',async t=>{
 const {page,calls}=await current(t);
 assert.equal(await page.locator('[data-desktop-capture] select').count(),0);
 let picker=await settings(page);assert.equal(await picker.inputValue(),'');
 await picker.focus();await page.keyboard.press('Tab');assert.equal(await picker.evaluate(node=>node===document.activeElement),false);
 await picker.selectOption('tormie');await page.getByText('Saved on this device.',{exact:true}).waitFor();
 if(process.env.DEV_ARTIFACT_DIR)await page.locator('.account-settings').screenshot({path:path.join(process.env.DEV_ARTIFACT_DIR,'synthetic-capture-settings.png')});
 await page.locator('[data-workspace-close]').click();
 await page.reload();picker=await settings(page);assert.equal(await picker.inputValue(),'tormie');await page.locator('[data-workspace-close]').click();
 for(const text of ['Synthetic first saved note','Synthetic second saved note']){
  await page.locator('[data-capture-rest]').click();
  await page.getByRole('textbox',{name:'New record',exact:true}).fill(text);const replied=page.waitForResponse(response=>new URL(response.url()).pathname.endsWith('/feedback'));await page.locator('[data-capture-save]').click();await replied;await page.waitForFunction(()=>(()=>{const input=document.querySelector('[data-desktop-capture] [role=textbox]');return input&&(input.value??input.innerText).trim()==='';})());
  await page.waitForFunction(()=>document.querySelector('[data-capture-status]')?.textContent.includes('Saved to your account.'));
 }
 assert.equal(calls.filter(call=>call.endpoint.endsWith('/feedback')).length,2);
 if(process.env.DEV_ARTIFACT_DIR)await page.locator('[data-desktop-capture]').screenshot({path:path.join(process.env.DEV_ARTIFACT_DIR,'synthetic-clean-composer.png')});
});

test('an acknowledged default survives a failed Settings write',async t=>{
 const {page}=await current(t);await configure(page,'tormie');
 await page.evaluate(async()=>{const {WorkspaceDrafts}=await import('/workspace-drafts.mjs'),save=WorkspaceDrafts.prototype.save;WorkspaceDrafts.prototype.save=function(key,value){return key==='capture-default-v1'?Promise.reject(Error('Synthetic preference write failed')):save.call(this,key,value);};});
 const picker=await settings(page);await picker.selectOption('');await page.locator('[data-settings-status]').getByText('Synthetic preference write failed',{exact:true}).waitFor();assert.equal(await picker.inputValue(),'tormie');
});

test('selected @Agent replaces a configured default for one note and Save only remains contextual',async t=>{
 const {page,calls}=await current(t,true);await configure(page,'tormie');
 await page.locator('[data-capture-rest]').click();
 const editor=page.getByRole('textbox',{name:'New record',exact:true});
 await editor.fill('Synthetic override ');await editor.press('End');await editor.press('@');
 await page.locator('[data-action="select-mention"][data-id="'+helperAgentID+'"]').click();
 const replied=page.waitForResponse(response=>new URL(response.url()).pathname.endsWith('/feedback'));
 await page.locator('[data-capture-save]').click();await replied;
 await page.waitForFunction(()=>document.querySelector('[data-capture-status]')?.textContent.includes('Saved to your account.'));
 const replies=calls.filter(call=>call.endpoint.endsWith('/feedback'));assert.equal(replies.length,1);assert.equal(replies[0].body.agent_id,helperAgentID);
 await page.locator('[data-capture-rest]').click();
 await editor.fill('Synthetic save without a reply ');await editor.press('End');await editor.press('@');await page.locator('[data-action="save-only"]').press('Enter');
 const saved=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/v1/records'&&response.request().method()==='POST');
 await page.locator('[data-capture-save]').click();assert.equal((await saved).ok(),true);
 assert.equal((await saved).request().postDataJSON().task_capture,undefined);
 await page.waitForFunction(()=>document.querySelector('[data-capture-status]')?.textContent.includes('Saved to your account.'));
 await page.locator('.desktop-pending-delivery').waitFor({state:'hidden'});
 assert.equal(calls.filter(call=>call.endpoint.endsWith('/feedback')).length,1);
});

test('a restored explicit legacy Save only draft is not changed by an AI default',async t=>{
 const {page,user,calls}=await current(t);await page.locator('[data-capture-rest]').click();const editor=page.getByRole('textbox',{name:'New record',exact:true});
 await editor.fill('Synthetic explicit legacy draft');await configure(page,'tormie');
 await page.evaluate(async user=>{const {WorkspaceDrafts}=await import('/workspace-drafts.mjs');const drafts=new WorkspaceDrafts({getIdentity:()=>({origin:location.origin,userId:user.id})});for(const key of await drafts.keys('desktop-capture-v1:'))if(!key.endsWith(':media')){const saved=await drafts.read(key);await drafts.save(key,{...saved,recipient:'',envelope:{recipient_agent_ids:[],mentions:[],dispatch_mode:'none'},routingOverride:undefined});}},user);
 await page.reload();await page.getByRole('textbox',{name:'New record',exact:true}).waitFor();await page.locator('[data-capture-save]').click();
 await page.waitForFunction(()=>document.querySelector('[data-capture-status]')?.textContent.includes('Saved to your account.'));assert.equal(calls.filter(call=>call.endpoint.endsWith('/feedback')).length,0);
});

test('a missing configured recipient stays explicit and cannot silently become Save only',async t=>{
 const {page,context,records}=await current(t);await configure(page,helperAgentID);
 await context.route('**/api/v1/conversation-agents',route=>route.fulfill({json:{agents:[]}}));await page.reload();
 await page.locator('[data-capture-rest]').click();
 await page.getByRole('textbox',{name:'New record',exact:true}).fill('Synthetic note waiting for its recipient');await page.locator('[data-capture-save]').click();
 await page.locator('[data-capture-status]').getByText('An Agent recipient is unavailable in this workspace.',{exact:true}).waitFor();
 assert.equal(records.length,0);
 const picker=await settings(page);
 await picker.locator(`option[value="${helperAgentID}"][disabled]`).waitFor({state:'attached'});
 assert.equal(await picker.inputValue(),helperAgentID);
});


test('a retained draft uses an acknowledged Save only default after an older frozen save completes',async t=>{
 const {page}=await current(t);
 await page.evaluate(async()=>{
  const {createDesktopCapture}=await import('/desktop-capture-controller.mjs'),{createCapturePreferences}=await import('/capture-preferences.mjs'),{WorkspaceDrafts}=await import('/workspace-drafts.mjs');
  const identity={origin:location.origin,userId:crypto.randomUUID(),generation:1},drafts=new WorkspaceDrafts({getIdentity:()=>identity}),agents=[{id:'tormie',name:'Tormie',enabled:true}];
  const preferences=createCapturePreferences({drafts,getIdentity:()=>identity});preferences.setAgents(agents);await preferences.save('tormie');
  const root=document.createElement('section');root.id='delayed-capture';root.style='position:fixed;inset:20px;background:white;z-index:10000';document.body.append(root);
  window.frozenSaves=[];const held=new Promise(resolve=>window.releaseFrozenSave=resolve);window.delayedPreferences=preferences;
  window.delayedCapture=createDesktopCapture({root,capturePreferences:preferences,host:{source:'macos',drafts,getIdentity:()=>identity,request:async()=>({}),captureSubmit:async frozen=>{frozenSaves.push(frozen);if(frozenSaves.length===1)await held;return {record:{...frozen.body,version:1}};}}});
  await delayedCapture.ready;delayedCapture.setAgents(agents);
 });
 const root=page.locator('#delayed-capture');const editor=root.getByRole('textbox',{name:'New record',exact:true});
 await editor.fill('Synthetic original frozen with its selected recipient');await root.locator('[data-capture-save]').click();await page.waitForFunction(()=>frozenSaves.length===1);
 await editor.fill('Synthetic next draft uses the new Save only default');await page.evaluate(async()=>{await delayedPreferences.save('');releaseFrozenSave();});
 await root.getByText('Saved on this device.',{exact:true}).waitFor();await root.locator('[data-capture-save]').click();await page.waitForFunction(()=>frozenSaves.length===2);
 const saved=await page.evaluate(()=>frozenSaves.map(item=>({text:item.body.text,recipients:item.intent.recipient_agent_ids})));
 assert.deepEqual(saved.map(item=>item.recipients),[['tormie'],[]]);assert.match(saved[1].text,/Synthetic next draft/);
 await page.evaluate(()=>{delayedCapture.dispose();delayedPreferences.dispose();});
});

test('empty legacy post-save state follows a newly configured default',async t=>{
 const {page,user,calls}=await current(t);await page.locator('[data-capture-rest]').click();await page.getByRole('textbox',{name:'New record',exact:true}).fill('Synthetic legacy note already saved');await page.locator('[data-capture-save]').click();
 await page.waitForFunction(()=>document.querySelector('[data-capture-status]')?.textContent.includes('Saved to your account.'));
 await page.evaluate(async user=>{const {WorkspaceDrafts}=await import('/workspace-drafts.mjs');const drafts=new WorkspaceDrafts({getIdentity:()=>({origin:location.origin,userId:user.id})});for(const key of await drafts.keys('desktop-capture-v1:'))if(!key.endsWith(':media')){const saved=await drafts.read(key);delete saved.routingOverride;await drafts.save(key,saved);}},user);
 await page.reload();await configure(page,'tormie');await page.locator('[data-capture-rest]').click();await page.getByRole('textbox',{name:'New record',exact:true}).fill('Synthetic first note after the new default');
 const replied=page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname.endsWith('/feedback'));
 await page.locator('[data-capture-save]').click();assert.ok((await replied).ok());
 await page.waitForFunction(()=>document.querySelector('[data-capture-status]')?.textContent.includes('Saved to your account.'));assert.equal(calls.filter(call=>call.endpoint.endsWith('/feedback')).length,1);
});

test('capture defaults stay with their account when the signed-in identity changes',async t=>{
 const {page,user}=await current(t);await configure(page,'tormie');const original=user.id;user.id=require('node:crypto').randomUUID();await page.reload();
 assert.equal(await (await settings(page)).inputValue(),'');user.id=original;await page.reload();assert.equal(await (await settings(page)).inputValue(),'tormie');
});

test('a new desktop text note can signal enabled tasks without requesting a brief reply',async t=>{
 const {page,calls}=await current(t,true);
 await page.locator('[data-capture-rest]').click();
 await page.getByRole('textbox',{name:'New record',exact:true}).fill('Synthetic check input');
 const saved=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/v1/records'&&r.request().method()==='POST');
 await page.locator('[data-capture-save]').click();
 assert.equal((await saved).request().postDataJSON().task_capture,'new');
 assert.equal(calls.filter(call=>call.endpoint.endsWith('/feedback')).length,0);
});
