const {test}=require('node:test');const assert=require('node:assert/strict');const {chromium,webkit}=require('playwright');const {settingsFixture}=require('./helpers/quiet-settings.cjs');
for(const engine of [chromium,webkit]){
 test(`${engine.name()}: Settings opens as one focused surface with quiet Account and advanced details`,async t=>{const {page}=await settingsFixture(t,engine);assert.equal(await page.getByRole('button',{name:'Close workspace',exact:true}).count(),1);assert.equal(await page.locator('[data-close-settings]').count(),0);assert.equal(await page.locator('[data-workspace-page="capture"]').isVisible(),false);assert.equal(await page.locator('[name="password"]').count(),0);assert.equal(await page.getByText(/Account ID:/).count(),0);assert.equal(await page.getByText(/2027/).count(),0);assert.equal(await page.getByText('Verified email',{exact:true}).isVisible(),true);await page.getByRole('button',{name:'Advanced',exact:true}).click();await page.getByText('10000000-0000-4000-8000-000000000001',{exact:true}).waitFor();await page.getByText(/2027/).waitFor();assert.equal(await page.evaluate(()=>calls.some(c=>c.options?.method)),false);await page.getByRole('button',{name:'Close workspace',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('.desktop-workspace-dialog')&&document.activeElement.id==='entry');});
 test(`${engine.name()}: password is deliberate and cleared by category navigation, never retained as a draft`,async t=>{const {page}=await settingsFixture(t,engine);await page.getByRole('button',{name:'Security',exact:true}).click();assert.equal(await page.locator('[name=password]').count(),0);await page.getByRole('button',{name:'Change password',exact:true}).click();await page.getByLabel('New password',{exact:true}).fill('synthetic-secret-123');await page.getByLabel('Confirm password',{exact:true}).fill('synthetic-secret-123');await page.getByRole('button',{name:'Account',exact:true}).click();await page.getByRole('button',{name:'Security',exact:true}).click();await page.getByRole('button',{name:'Change password',exact:true}).click();assert.equal(await page.getByLabel('New password',{exact:true}).inputValue(),'');assert.equal(await page.evaluate(async()=>JSON.stringify(await drafts.execute('readonly',s=>s.getAll())).includes('synthetic-secret-123')),false);assert.equal(await page.evaluate(()=>calls.some(c=>c.path==='/auth/email/password')),false);});
 test(`${engine.name()}: settings sections and close remain usable at native minimum and enlarged text`,async t=>{const {page}=await settingsFixture(t,engine);for(const [width,height,scale]of [[380,280,100],[700,600,200]]){await page.setViewportSize({width,height});await page.evaluate(scale=>document.documentElement.style.fontSize=scale+'%',scale);await page.getByRole('button',{name:'Security',exact:true}).click();await page.getByRole('button',{name:'Change password',exact:true}).click();const close=await page.getByRole('button',{name:'Close workspace',exact:true}).boundingBox();assert.ok(close&&close.y>=0&&close.y+close.height<=height);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await page.getByRole('button',{name:'Save password',exact:true}).scrollIntoViewIfNeeded();assert.equal(await page.getByRole('button',{name:'Save password',exact:true}).isVisible(),true);await page.getByRole('button',{name:'Account',exact:true}).click();}});
 test(`${engine.name()}: pending security completion is retired with the account`,async t=>{const {page}=await settingsFixture(t,engine);await page.getByRole('button',{name:'Security',exact:true}).click();await page.getByRole('button',{name:'Change password',exact:true}).click();await page.getByLabel('New password',{exact:true}).fill('synthetic-secret-123');await page.getByLabel('Confirm password',{exact:true}).fill('synthetic-secret-123');await page.evaluate(()=>{gatePath='/auth/email/password';gate=new Promise(r=>window.release=r);});await page.getByRole('button',{name:'Save password',exact:true}).click();await page.waitForFunction(()=>calls.some(c=>c.path==='/auth/email/password'));await page.evaluate(()=>{identity={...identity,generation:2};release();});await page.waitForFunction(()=>!document.querySelector('[name=password]'));assert.equal(await page.getByText('Password updated.',{exact:true}).count(),0);});
}

test('Sign out cannot target a replacement account while the settings close is waiting',async t=>{
 const {page}=await settingsFixture(t,chromium);await page.evaluate(async()=>{const controller=await desktop.open('settings');window.closeGate=new Promise(r=>window.releaseClose=r);controller.prepareClose=()=>closeGate;});await page.getByRole('button',{name:'Sign out',exact:true}).click();await page.evaluate(()=>{identity={...identity,generation:2};releaseClose();});await page.waitForFunction(()=>!document.querySelector('.desktop-workspace-dialog'));assert.equal(await page.evaluate(()=>signedOut),0);
});

test('leaving Security explicitly clears the retired password DOM node',async t=>{
 const {page}=await settingsFixture(t,chromium);await page.getByRole('button',{name:'Security',exact:true}).click();await page.getByRole('button',{name:'Change password',exact:true}).click();await page.getByLabel('New password',{exact:true}).fill('synthetic-retired-secret');await page.getByLabel('New password',{exact:true}).evaluate(n=>window.retiredPassword=n);await page.getByRole('button',{name:'Account',exact:true}).click();assert.equal(await page.evaluate(()=>retiredPassword.value),'');
});

test('Saved permissions loads on demand, revokes one rule at a time and handles a lost receipt', async t=>{
 const {page}=await settingsFixture(t,chromium);
 await page.evaluate(async()=>{
  const {createAccountSettings}=await import('/account-settings.mjs');
  const root=document.createElement('section');
  document.body.replaceChildren(root);
  const rules=[{id:'first',agent:'Tormie',service:'DeepSeek web',tool:'web_search',arguments:{queries:['example <synthetic>']}},
    {id:'second',agent:'Synthetic writer',service:'Notes',tool:'tormie_create_note',effect:'create_note'}];
  window.operations=[];
  const request=async(path,opts)=>{
   if(path==='/config')return {capabilities:{action_permissions:true}};
   if(path==='/auth/session')return {user:{id:identity.userId,email:'synthetic@example.invalid',providers:['email']}};
   if(path==='/onboarding')return {onboarding:null};
   if(path==='/account/avatar'&&!opts.method)return {user_id:identity.userId,revision:0,photo:'',tone:'sage'};
   operations.push([path,opts.method,opts.expectedUserID]);
   if(path==='/agent-permissions')return {permissions:structuredClone(rules)};
   if(path==='/agent-permissions/first' && opts.method==='DELETE'){rules.shift();return {revoked:true};}
   return {};
  };
  window.settings=createAccountSettings({root,getIdentity:()=>identity,drafts,request});
  await settings.open();
 });
 const nav=page.locator('#as-nav-permissions');
 await nav.waitFor();
 assert.deepEqual(await page.evaluate(()=>operations),[]);
 await nav.click();
 const list=page.locator('[data-saved-permissions]');
 const ask=list.getByRole('button',{name:'Ask every time'});
 await ask.first().waitFor();
 assert.equal(await ask.count(),2);
 assert.equal(await list.locator('bdi').textContent(),'example <synthetic>');
 assert.equal(await list.locator('pre').isVisible(),false);
 await list.locator('summary').click();
 assert.match(await list.locator('pre').innerText(),/example <synthetic>/);
 await ask.first().click();
 await page.waitForFunction(()=>document.querySelectorAll('.permission-rows article').length===1);
 assert.match(await list.innerText(),/Synthetic writer/);
 assert.deepEqual(await page.evaluate(()=>operations[1]),['/agent-permissions/first','DELETE','10000000-0000-4000-8000-000000000001']);
 await ask.click();
 await list.getByText(/Removal not confirmed/).waitFor();
 await list.getByRole('button',{name:'Refresh'}).click();
 assert.equal(await ask.count(),1);
 await page.evaluate(()=>settings.dispose());
});

test('web settings show the effective scope and reconcile a lost mode acknowledgement',async t=>{
 const {page}=await settingsFixture(t,webkit);
 await page.evaluate(async()=>{
  const {mountPermissions}=await import('/saved-permissions.mjs');
  const {translator}=await import('/interface-language.mjs');
  const root=document.createElement('section');
  document.body.replaceChildren(root);
  const rule={id:'web',agent:'Tormie',service:'DeepSeek web',tool:'web_fetch',
    web_target:'https://example.org',mode:'always',revision:1};
  window.updates=[];
  await mountPermissions(root,async(path,options)=>{
   if(!options)return {permissions:[structuredClone(rule)]};
   updates.push({path,...options});
   rule.mode=options.body.mode;
   rule.revision++;
   if(rule.mode==='never')throw Error('synthetic lost response');
   return {...rule,expires_at:new Date(Date.now()+3600000).toISOString()};
  },translator('en'));
 });
 const control=page.getByRole('combobox',{name:/Read pages on https:\/\/example.org/});
 assert.equal(await control.inputValue(),'always');
 await control.selectOption('hour');
 await page.getByText(/Until /).waitFor();
 await control.selectOption('never');
 await page.getByText(/Couldn’t confirm/).waitFor();
 assert.ok(await control.isDisabled());
 await page.getByRole('button',{name:'Refresh'}).click();
 assert.equal(await control.inputValue(),'never');
 const updates=await page.evaluate(()=>updates);
 assert.deepEqual(updates.map(({path,method,body})=>[path,method,body]),[
  ['/agent-permissions/web','PATCH',{mode:'hour',revision:1}],
  ['/agent-permissions/web','PATCH',{mode:'never',revision:2}]]);
 assert.ok(updates[0].idempotencyKey && updates[0].idempotencyKey!==updates[1].idempotencyKey);
});
