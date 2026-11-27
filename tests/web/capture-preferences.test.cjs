'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {workspace}=require('./helpers/workspace.cjs');
const path=require('node:path');
async function current(t){
 const f=await workspace(t,{count:0});
 await f.context.route('**/api/v1/config',route=>route.fulfill({json:{auth:{providers:{email:true}},capabilities:{desktop_application:true,shared_workspace:true,ai:true}}}));
 await f.context.route('**/api/v1/conversation-agents',route=>route.fulfill({json:{agents:[{id:'tormie',name:'Tormie',location:'cloud',status:'online'},{id:'other',name:'Synthetic helper',location:'cloud',status:'online'}]}}));
 await f.context.route('**/api/v1/record-work?*',route=>route.fulfill({json:{work:[]}}));
 await f.page.reload();await f.page.getByRole('textbox',{name:'New record',exact:true}).waitFor();return f;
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
  await page.getByRole('textbox',{name:'New record',exact:true}).fill(text);await page.locator('[data-capture-save]').click();await page.waitForFunction(()=>(()=>{const input=document.querySelector('[data-desktop-capture] [role=textbox]');return input&&(input.value??input.innerText)==='';})());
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
 const {page,calls}=await current(t);await configure(page,'tormie');
 const editor=page.getByRole('textbox',{name:'New record',exact:true});
 await editor.fill('Synthetic override ');await editor.press('End');await editor.press('@');
 await page.locator('[data-action="select-mention"][data-id="other"]').click();await page.locator('[data-capture-save]').click();
 await page.waitForFunction(()=>document.querySelector('[data-capture-status]')?.textContent.includes('Saved to your account.'));
 let replies=calls.filter(call=>call.endpoint.endsWith('/feedback'));assert.equal(replies.length,1);assert.equal(replies[0].body.agent_id,'other');
 await editor.fill('Synthetic save without a reply ');await editor.press('End');await editor.press('@');await page.locator('[data-action="save-only"]').click();await page.locator('[data-capture-save]').click();
 await page.waitForFunction(()=>document.querySelector('[data-capture-status]')?.textContent.includes('Saved to your account.'));
 assert.equal(calls.filter(call=>call.endpoint.endsWith('/feedback')).length,1);
});

test('a restored explicit legacy Save only draft is not changed by an AI default',async t=>{
 const {page,user,calls}=await current(t);const editor=page.getByRole('textbox',{name:'New record',exact:true});
 await editor.fill('Synthetic explicit legacy draft');await configure(page,'tormie');
 await page.evaluate(async user=>{const {WorkspaceDrafts}=await import('/workspace-drafts.mjs');const drafts=new WorkspaceDrafts({getIdentity:()=>({origin:location.origin,userId:user.id})});for(const key of await drafts.keys('desktop-capture-v1:'))if(!key.endsWith(':media')){const saved=await drafts.read(key);await drafts.save(key,{...saved,recipient:'',envelope:{recipient_agent_ids:[],mentions:[],dispatch_mode:'none'},routingOverride:undefined});}},user);
 await page.reload();await page.getByRole('textbox',{name:'New record',exact:true}).waitFor();await page.locator('[data-capture-save]').click();
 await page.waitForFunction(()=>document.querySelector('[data-capture-status]')?.textContent.includes('Saved to your account.'));assert.equal(calls.filter(call=>call.endpoint.endsWith('/feedback')).length,0);
});

test('a missing configured recipient stays explicit and cannot silently become Save only',async t=>{
 const {page,context,records}=await current(t);await configure(page,'other');
 await context.route('**/api/v1/conversation-agents',route=>route.fulfill({json:{agents:[]}}));await page.reload();
 await page.getByRole('textbox',{name:'New record',exact:true}).fill('Synthetic note waiting for its recipient');await page.locator('[data-capture-save]').click();
 await page.getByText('An Agent recipient is unavailable in this workspace.',{exact:true}).waitFor();assert.equal(records.length,0);
 const picker=await settings(page);assert.equal(await picker.inputValue(),'other');assert.equal(await picker.locator('option:checked').isDisabled(),true);
});

