const {test}=require('node:test');
const assert=require('node:assert/strict');
const {workspace}=require('./helpers/workspace.cjs');

test('desktop language survives reload and changes chrome without replacing originals or chat input',async t=>{
 const {page,context}=await workspace(t,{count:2});
 await context.route('**/api/v1/config',route=>route.fulfill({json:{
  auth:{providers:{email:true},identity_policy:'email-scoped-v1'},
  capabilities:{desktop_application:true,shared_workspace:true,ai:false}
 }}));
 await context.route('**/api/v1/conversation-agents',route=>route.fulfill({json:{agents:[{id:'tormie',name:'Tormie',location:'cloud',status:'online'}]}}));
 await context.route('**/api/v1/record-work?*',route=>route.fulfill({json:{work:[]}}));
 await page.reload();
 const record=page.locator('[data-record] .record-body').first();
 const original=await record.textContent({timeout:8000});
 assert.equal(await page.title(),'Tormie · Records');
 await page.locator('#accountButton').click();
 await page.locator('#as-nav-general').click();
 await page.locator('#as-interface-language').selectOption('ja');
 await page.waitForFunction(()=>document.title==='Tormie · 記録');
 assert.equal(await record.textContent(),original);
 await page.keyboard.press('Escape');
 await page.reload();
 await page.getByRole('searchbox',{name:'ノートを検索'}).waitFor({timeout:7000});
 assert.equal(await page.title(),'Tormie · 記録');
 assert.equal(await record.textContent(),original);
 await page.locator('#sidebar-nav-conversation').click();
 const input=page.locator('.conversation-composer textarea').first();
 await input.fill('Synthetic 草稿 {tag}',{timeout:8000});
 await input.evaluate(node=>{window.syntheticInput=node;});
 await page.evaluate(async()=>{
  const {saveLanguage}=await import('/interface-language.mjs');
  const key=Object.keys(localStorage).find(k=>k.startsWith('tormie.interface.v1.'));
  const [origin,userId,workspaceKey]=JSON.parse(key.slice('tormie.interface.v1.'.length));
  saveLanguage({origin,userId,workspaceKey},'zh-Hans');
 });
 assert.equal(await input.evaluate(node=>node===window.syntheticInput),true);
 assert.equal(await input.inputValue(),'Synthetic 草稿 {tag}');
 await page.waitForFunction(()=>document.title==='Tormie · 记录');
 assert.equal(await page.locator('#sidebar-nav-conversation span').first().innerText(),'对话');
 assert.equal(await page.locator('.conversation-input-label').first().textContent(),'消息');
});

test('Chinese system locale opens the desktop workspace with a Chinese title',async t=>{
 const {page,context}=await workspace(t,{count:2,locale:'zh-CN'});
 await context.route('**/api/v1/config',route=>route.fulfill({json:{
  auth:{providers:{email:true},identity_policy:'email-scoped-v1'},
  capabilities:{desktop_application:true,shared_workspace:true,ai:false}
 }}));
 await context.route('**/api/v1/conversation-agents',route=>route.fulfill({json:{agents:[{id:'tormie',name:'Tormie',location:'cloud',status:'online'}]}}));
 await context.route('**/api/v1/record-work?*',route=>route.fulfill({json:{work:[]}}));
 await page.reload();
 await page.locator('.note-card').first().waitFor({timeout:8000});
 await page.waitForFunction(()=>document.title==='Tormie · 记录');
 assert.equal(await page.title(),'Tormie · 记录');
});
