import test from 'node:test';import assert from 'node:assert/strict';import {chromium,webkit} from 'playwright';import {fixture} from './helpers/mac-surface.mjs';
async function openGeneral(page){
 await page.keyboard.press('Meta+,');
 await page.locator('#as-nav-account[aria-current=page]').waitFor();
 await page.locator('#as-nav-general').click();
}
async function settingsFixture(t,engine,desktop=false){const f=await fixture(t,engine,{signedIn:true,desktop});const {page,state}=f;const writes=[];let fail=false,gate,entered;state.account.total=42;
 await page.route('**/api/shared/**',async route=>{const path=new URL(route.request().url()).pathname.slice('/api/shared'.length);if(path==='/config')return route.fulfill({json:{auth:{providers:{email:true},native_identity_linking:false}}});if(path==='/auth/session')return route.fulfill({json:{user:{id:state.account.userId,email:state.account.email,providers:['email'],email_verified:true},session:{realm:state.account.origin,expires_at:'2027-12-10T00:00:00Z'}}});if(path==='/onboarding')return route.fulfill({json:{onboarding:{status:'active',step:'welcome',version:1}}});if(desktop)return route.fallback();return route.fulfill({status:404,json:{error:'No synthetic route'}});});
 await page.route('**/api/preferences',async route=>{const body=route.request().postDataJSON();writes.push({path:'preferences',body,headers:route.request().headers()});entered?.();if(gate)await gate;if(fail){fail=false;return route.fulfill({status:503,json:{error:'Synthetic preference save failed.'}});}state.preferences=body;await route.fulfill({json:state});});
 await page.route('**/api/account/sync',async route=>{writes.push({path:'sync'});return route.fulfill({json:state});});await page.route('**/api/records/review',route=>route.fulfill({json:{records:[state.records[1]]}}));
 return {...f,writes,failNext:()=>fail=true,hold:()=>new Promise(r=>{entered=r;gate=new Promise(done=>f.release=done);}),release:()=>f.release()};}
for(const engine of [chromium,webkit]){
 test(`${engine.name()}: account footer and keyboard settings share one surface and retain the note`,async t=>{const {page,errors}=await settingsFixture(t,engine);const note=page.getByRole('textbox',{name:'New record',exact:true});await note.fill('Synthetic unsent note while changing settings.');await note.evaluate(n=>window.originalNote=n);await page.getByRole('button',{name:'Open Settings',exact:true}).click();await page.getByRole('dialog',{name:'Settings',exact:true}).waitFor();await page.locator('.account-settings').getByText('qa@example.invalid',{exact:true}).waitFor();assert.equal(await page.locator('.modal').count(),0);assert.equal(await page.locator('[data-settings-section="account"][aria-current="page"]').count(),1);assert.equal(await page.getByRole('button',{name:'More settings',exact:true}).isVisible(),false);await page.keyboard.press('Escape');await page.waitForFunction(()=>!document.querySelector('.desktop-workspace-dialog'));await note.focus();await openGeneral(page);await page.getByLabel('Agent reply language',{exact:true}).waitFor();assert.equal(await page.locator('.desktop-workspace-dialog').count(),1);await page.keyboard.press('Escape');assert.equal(await note.innerText(),'Synthetic unsent note while changing settings.');assert.equal(await note.evaluate(n=>n===window.originalNote),true);assert.deepEqual(errors,[]);});
 test(`${engine.name()}: General saves finite existing preferences, recovers a failure and keeps account controls separate`,async t=>{const {page,writes,failNext}=await settingsFixture(t,engine);await openGeneral(page);const select=page.getByLabel('Agent reply language',{exact:true});await select.waitFor();await select.selectOption('zh-Hans');await page.getByRole('status').filter({hasText:'Saved.'}).waitFor();assert.equal(writes[0].body.replyLanguage,'zh-Hans');assert.equal(writes[0].headers['x-tormie-epoch'],'1');assert.equal(await page.locator('[name=password]').count(),0);failNext();await select.selectOption('en');await page.getByRole('status').filter({hasText:'Synthetic preference save failed.'}).waitFor();assert.equal(await select.inputValue(),'zh-Hans');await select.selectOption('en');await page.getByRole('status').filter({hasText:'Saved.'}).waitFor();await page.getByRole('button',{name:'Account',exact:true}).click();await page.locator('.account-settings').getByText('Up to date',{exact:true}).waitFor();await page.getByRole('button',{name:'Sync now',exact:true}).click();await page.waitForFunction(()=>document.querySelector('[data-device-sync-now]')?.disabled===false);assert.equal(writes.at(-1).path,'sync');});
 test(`${engine.name()}: background state changes keep settings and restore the current footer on close`,async t=>{const {page,state}=await settingsFixture(t,engine);await page.getByRole('button',{name:'Open Settings',exact:true}).click();await page.locator('.account-settings').getByText('qa@example.invalid',{exact:true}).waitFor();state.account.needsReview=1;state.account.syncStatus='offline';state.recordsRevision='settings-refresh';await page.evaluate(s=>window.emitSyntheticState(s),state);await page.getByRole('button',{name:'Review 1 note',exact:true}).waitFor();await page.getByRole('button',{name:'Close workspace',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('.desktop-workspace-dialog')&&document.activeElement.id==='sidebar-account');});
 test(`${engine.name()}: a preference acknowledgement cannot adopt a retired workspace`,async t=>{const {page,state,hold,release}=await settingsFixture(t,engine);await openGeneral(page);const ready=hold();await page.getByLabel('Agent reply language',{exact:true}).selectOption('zh-Hans');await ready;const next={...state.account,status:'signed_out',workspaceKey:'retired',generation:2};await page.evaluate(account=>window.emitSyntheticBoundary({account}),next);release();await page.waitForFunction(()=>!document.querySelector('.desktop-workspace-dialog'));assert.equal(await page.locator('[data-device-language]').count(),0);assert.equal(await page.getByText('Saved.',{exact:true}).count(),0);});
}

test('a late sign-out acknowledgement cannot restore the departed account over a new workspace',async t=>{
 const {page,state}=await settingsFixture(t,webkit);await page.getByRole('button',{name:'Open Settings',exact:true}).click();await page.locator('.account-settings').getByText('qa@example.invalid',{exact:true}).waitFor();let release,entered;const ready=new Promise(r=>entered=r);await page.route('**/api/account/logout',async route=>{entered();await new Promise(r=>release=r);return route.fulfill({json:{account:{...state.account,status:'signed_out',workspaceKey:'retired-a',generation:2}}});});await page.getByRole('button',{name:'Sign out',exact:true}).click();await ready;const next={...state.account,userId:'22222222-2222-4222-8222-222222222222',workspaceKey:'synthetic:new-b',generation:3,email:'new-b@example.invalid'};await page.evaluate(account=>window.emitSyntheticBoundary({account}),next);release();await page.waitForLoadState('networkidle');assert.equal(await page.locator('[data-record="note"]').count(),0);assert.equal(await page.getByRole('button',{name:'Continue as new-b@example.invalid',exact:true}).isVisible(),true);
});

test('the matching logout event may arrive before its acknowledgement and still opens sign-in',async t=>{
 const {page,state}=await settingsFixture(t,chromium);await page.getByRole('button',{name:'Open Settings',exact:true}).click();await page.locator('.account-settings').getByText('qa@example.invalid',{exact:true}).waitFor();await page.route('**/api/account/logout',async route=>{const account={...state.account,status:'signed_out',workspaceKey:'synthetic:signed-out',generation:2,userId:null,providers:{email:true}};state.account=account;state.workspaceKey=account.workspaceKey;state.records=[];state.threads=[];state.runs=[];await page.evaluate(account=>window.emitSyntheticBoundary({account}),account);await route.fulfill({json:{account}});});await page.getByRole('button',{name:'Sign out',exact:true}).click();await page.locator('#auth-email').waitFor();assert.equal(await page.locator('[data-record]').count(),0);
});

for(const engine of [chromium,webkit]){
 test(engine.name()+': signed-in legacy navigation follows the interface preference',async t=>{
  const {page,errors}=await settingsFixture(t,engine);
  await openGeneral(page);
  await page.locator('#as-interface-language').selectOption('zh-Hans');
  assert.equal(await page.locator('#sidebar-nav-records span').first().textContent(),'笔记');
  assert.deepEqual(errors,[]);
 });
 test(engine.name()+': interface preview preserves the mounted writer and never patches reply language',async t=>{
  const {page,writes,errors}=await settingsFixture(t,engine,true);
  const note=page.locator('[data-capture-editor] [contenteditable=true]:visible').first();
  await note.fill('Synthetic 東京 案内');
  await note.evaluate(n=>window.originalWriter=n);
  await openGeneral(page);
  const picker=page.locator('#as-interface-language');
  await picker.selectOption('zh-Hans',{timeout:7000});
  assert.equal(await page.locator('#sidebar-nav-records span').first().textContent(),'笔记');
  await picker.selectOption('ja');
  await page.getByRole('button',{name:'切回简体中文'}).click({timeout:3000});
  assert.equal(await picker.inputValue(),'zh-Hans');
  await page.keyboard.press('Escape');
  assert.equal(await note.evaluate(n=>n===window.originalWriter),true);
  assert.equal(await note.innerText(),'Synthetic 東京 案内');
  await openGeneral(page);
  await picker.waitFor({timeout:5000});
  assert.equal(await picker.inputValue(),'zh-Hans');
  assert.deepEqual(writes,[]);
  assert.deepEqual(errors,[]);
 });
}

test('Mac Account keeps local identity when details fail and reflects profile edits in the sidebar',async t=>{
 const {page,errors}=await settingsFixture(t,webkit,true);
 const shots=process.env.TORMIE_PROFILE_SHOTS;
 const shot=async file=>{if(shots)await page.locator('.desktop-workspace-dialog').screenshot({path:shots+'/'+file+'.png'});};
 await page.route('**/api/shared/auth/session',route=>route.fulfill({status:503,json:{error:'Synthetic offline'}}));
 await page.locator('#accountButton').click();
 await page.getByRole('button',{name:'Retry account details'}).waitFor();
 await page.locator('.as-profile').getByText('qa@example.invalid').waitFor();
 assert.equal(await page.locator('.ac-verified,[data-account-delete-open]').count(),0);
 await shot('recovery');
 await page.unroute('**/api/shared/auth/session');
 await page.locator('[data-settings-retry]').click();
 await page.locator('.ac-verified').waitFor();
 await page.locator('#ac-edit').click();
 await page.getByLabel('Display name').fill('Mia Chen');
 await page.locator('.ac-editor [type=submit]').click();
 await page.locator('#accountButton strong').getByText('Mia Chen').waitFor();
 await shot('mac');
 await page.emulateMedia({colorScheme:'dark'});
 await shot('dark');
 await page.keyboard.press('Escape');
 await page.locator('#accountButton').click();
 await page.locator('.as-profile h3').getByText('Mia Chen').waitFor();
 assert.deepEqual(errors,[]);
});
