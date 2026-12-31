const {test}=require('node:test');
const assert=require('node:assert/strict');
const {chromium,webkit}=require('playwright');
const {settingsFixture}=require('./helpers/quiet-settings.cjs');

test('reopening Settings after sign-out clears the retained password node immediately',async t=>{
 const {page}=await settingsFixture(t,chromium,{privacy:true});
 await page.evaluate(async()=>window.settingsController=await desktop.open('settings',{section:'security'}));
 await page.getByRole('button',{name:'Change password',exact:true}).click();
 await page.getByLabel('New password',{exact:true}).fill('synthetic-retired-password');
 const value=await page.evaluate(()=>{const retired=document.querySelector('[name=password]');identity=null;void settingsController.open();return retired.value;});
 assert.equal(value,'');
});

test('the selected settings category stays fully visible after a narrow-window section change',async t=>{
 const {page}=await settingsFixture(t,chromium,{privacy:true,device:true});
 await page.setViewportSize({width:390,height:760});
 await page.getByRole('button',{name:'Privacy',exact:true}).click();
 const viewport=await page.getByRole('navigation',{name:'Settings sections',exact:true}).boundingBox();
 const active=await page.getByRole('button',{name:'Privacy',exact:true}).boundingBox();
 assert.ok(active.x>=viewport.x&&active.x+active.width<=viewport.x+viewport.width+1);
 await page.setViewportSize({width:1280,height:900});await page.getByRole('button',{name:'Advanced',exact:true}).click();await page.setViewportSize({width:390,height:760});
 await page.waitForFunction(()=>{const nav=document.querySelector('.as-nav').getBoundingClientRect(),item=document.querySelector('#as-nav-advanced').getBoundingClientRect();return item.left>=nav.left&&item.right<=nav.right+1;});
});

test('a short desktop sidebar keeps the active category visible when resized',async t=>{
 const {page}=await settingsFixture(t,webkit,{device:true});
 await page.locator('#as-nav-advanced').click();
 await page.setViewportSize({width:900,height:280});
 await page.waitForFunction(()=>{
   const nav=document.querySelector('.as-nav'),view=nav.getBoundingClientRect();
   const active=nav.querySelector('[aria-current=page]').getBoundingClientRect();
   return nav.scrollHeight>nav.clientHeight&&active.top>=view.top&&active.bottom<=view.bottom+1;
 });
});

test('a failed privacy save keeps the actual edited choices on screen',async t=>{
 const {page}=await settingsFixture(t,chromium,{privacy:true});
 await page.locator('[data-settings-section=privacy]').click();
 await page.getByLabel('Allow AI processing',{exact:true}).check();
 await page.evaluate(()=>window.failPrivacySave=true);
 await page.getByRole('button',{name:'Save permissions',exact:true}).click();
 await page.getByText('Synthetic privacy write failed. Try again.',{exact:true}).waitFor();
 assert.equal(await page.getByLabel('Allow AI processing',{exact:true}).isChecked(),true);
});

test('a clean privacy view follows external revocation before another permission is edited',async t=>{
 const {page}=await settingsFixture(t,chromium,{privacy:true});
 await page.evaluate(()=>privacyValue.ai_processing=true);
 await page.getByRole('button',{name:'Privacy',exact:true}).click();
 assert.equal(await page.getByRole('switch',{name:'Allow AI processing',exact:true}).isChecked(),true);
 await page.getByRole('button',{name:'Account',exact:true}).click();
 await page.evaluate(()=>privacyValue.ai_processing=false);
 await page.getByRole('button',{name:'Privacy',exact:true}).click();
 await page.waitForFunction(()=>!document.querySelector('[data-privacy-form] input').disabled);
 assert.equal(await page.getByRole('switch',{name:'Allow AI processing',exact:true}).isChecked(),false);
 assert.equal(await page.getByRole('button',{name:'Save permissions',exact:true}).isDisabled(),true);
 await page.getByRole('switch',{name:'Allow audio transcription',exact:true}).check();
 await page.getByRole('button',{name:'Save permissions',exact:true}).click();
 await page.getByText('Processing permissions saved. No records were sent by this change.',{exact:true}).waitFor();
 assert.deepEqual(await page.evaluate(()=>calls.find(c=>c.path==='/privacy'&&c.options.method==='PUT').options.body),{ai_processing:false,voice_transcription:true,disclosure_version:'synthetic-v1',previous_ai_processing:false,previous_voice_transcription:false,voice_only:true});
});

test('editing audio does not restore an untouched AI permission revoked on another device',async t=>{
 const {page}=await settingsFixture(t,chromium,{privacy:true});
 await page.evaluate(()=>privacyValue.ai_processing=true);
 await page.getByRole('button',{name:'Privacy',exact:true}).click();
 await page.getByRole('switch',{name:'Allow audio transcription',exact:true}).check();
 await page.getByRole('button',{name:'Account',exact:true}).click();
 await page.evaluate(()=>privacyValue.ai_processing=false);
 await page.getByRole('button',{name:'Privacy',exact:true}).click();
 await page.waitForFunction(()=>!document.querySelector('[data-privacy-form] input').disabled);
 assert.equal(await page.getByRole('switch',{name:'Allow AI processing',exact:true}).isChecked(),false);
 assert.equal(await page.getByRole('switch',{name:'Allow audio transcription',exact:true}).isChecked(),true);
 await page.getByRole('button',{name:'Save permissions',exact:true}).click();
 await page.getByText('Processing permissions saved. No records were sent by this change.',{exact:true}).waitFor();
 assert.deepEqual(await page.evaluate(()=>calls.find(c=>c.path==='/privacy'&&c.options.method==='PUT').options.body),{ai_processing:false,voice_transcription:true,disclosure_version:'synthetic-v1',previous_ai_processing:false,previous_voice_transcription:false,voice_only:true});
});

for(const engine of [chromium,webkit]){
 test(`${engine.name()}: privacy edits remain explicit, recover from a failed save and retain readable disclosure`,async t=>{
  const {page}=await settingsFixture(t,engine,{privacy:true});
  await page.getByRole('button',{name:'Privacy',exact:true}).click();
  const ai=page.getByRole('switch',{name:'Allow AI processing',exact:true});
  await ai.waitFor();
  assert.equal(await page.getByText('Synthetic AI provider',{exact:true}).isVisible(),true);
  assert.equal(await page.getByRole('button',{name:'Save permissions',exact:true}).isDisabled(),true);
  const details=page.getByText('How your data is used',{exact:true});
  assert.equal(await page.getByText(/Your request, bounded conversation context/).isVisible(),false);
  await details.click();
  assert.equal(await page.getByText(/Your request, bounded conversation context/).isVisible(),true);
  await ai.check();
  assert.equal(await page.evaluate(()=>calls.filter(c=>c.options.method==='PUT').length),0);
  await page.evaluate(()=>window.failPrivacySave=true);
  await page.getByRole('button',{name:'Save permissions',exact:true}).click();
  await page.getByText('Synthetic privacy write failed. Try again.',{exact:true}).waitFor();
  assert.equal(await ai.isChecked(),true);
  assert.equal(await page.getByRole('switch',{name:'Allow audio transcription',exact:true}).isChecked(),false);
  assert.equal(await page.getByText(/Your request, bounded conversation context/).isVisible(),true);
  await page.evaluate(()=>window.failPrivacySave=false);
  await page.getByRole('button',{name:'Save permissions',exact:true}).click();
  await page.getByText('Processing permissions saved. No records were sent by this change.',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Save permissions',exact:true}).isDisabled(),true);
  const writes=await page.evaluate(()=>calls.filter(c=>c.path==='/privacy'&&c.options.method==='PUT'));
  assert.equal(writes.length,2);
  assert.deepEqual(writes[1].options.body,{ai_processing:true,voice_transcription:false,disclosure_version:'synthetic-v1',previous_ai_processing:false,previous_voice_transcription:false,ai_only:true});
  assert.equal(writes[1].options.expectedUserID,'10000000-0000-4000-8000-000000000001');
  assert.equal(await page.locator('[data-account-delete-form]').count(),0);
 });

 test(`${engine.name()}: pending privacy choices survive same-owner navigation but retire when disclosure changes`,async t=>{
  const {page}=await settingsFixture(t,engine,{privacy:true});
  await page.getByRole('button',{name:'Privacy',exact:true}).click();
  await page.getByRole('switch',{name:'Allow AI processing',exact:true}).check();
  await page.getByRole('button',{name:'Account',exact:true}).click();
  await page.getByRole('button',{name:'Privacy',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('[data-privacy-form]')&&!document.querySelector('[data-privacy-form]').closest('[aria-busy=true]'));
  assert.equal(await page.getByRole('switch',{name:'Allow AI processing',exact:true}).isChecked(),true);
  await page.getByRole('button',{name:'Account',exact:true}).click();
  await page.evaluate(()=>privacyValue.disclosure.version='synthetic-v2');
  await page.getByRole('button',{name:'Privacy',exact:true}).click();
  await page.getByText('Privacy information changed. Review the updated details before saving.',{exact:true}).waitFor();
  assert.equal(await page.getByRole('switch',{name:'Allow AI processing',exact:true}).isChecked(),false);
  assert.equal(await page.getByRole('button',{name:'Save permissions',exact:true}).isDisabled(),true);
  assert.equal(await page.evaluate(()=>calls.filter(c=>c.options.method==='PUT').length),0);
 });

 test(`${engine.name()}: deletion is a separate, keyboard-safe step with explicit confirmation and failure recovery`,async t=>{
  const {page}=await settingsFixture(t,engine,{privacy:true});
  assert.equal(await page.locator('[data-account-delete-form]').count(),0);
  const entrance=page.getByRole('button',{name:'Delete account…',exact:true});
  await entrance.click();
  const dialog=page.getByRole('dialog',{name:'Delete your account?',exact:true});
  await dialog.waitFor();
  assert.equal(await dialog.getByRole('button',{name:'Cancel',exact:true}).evaluate(n=>n===document.activeElement),true);
  const submit=dialog.getByRole('button',{name:'Delete account',exact:true});
  assert.equal(await submit.isDisabled(),true);
  await dialog.getByRole('button',{name:'Cancel',exact:true}).press('Escape');
  assert.equal(await dialog.count(),0);
  assert.equal(await entrance.evaluate(n=>n===document.activeElement),true);
  assert.equal(await page.locator('.desktop-workspace-dialog').count(),1);
  await entrance.click();
  await page.evaluate(()=>window.failAccountDelete=true);
  const confirmation=dialog.getByLabel('Type DELETE to confirm',{exact:true});
  await confirmation.fill('delete');
  assert.equal(await submit.isDisabled(),true);
  await confirmation.fill('DELETE');
  assert.equal(await submit.isEnabled(),true);
  assert.equal(await page.evaluate(()=>calls.some(c=>c.path==='/auth/account')),false);
  await submit.click();
  await dialog.getByRole('alert').filter({hasText:'Synthetic account deletion was not confirmed.'}).waitFor();
  assert.equal(await confirmation.inputValue(),'');
  assert.equal(await submit.isDisabled(),true);
  assert.equal(await page.evaluate(()=>signedOut),0);
  assert.equal(await page.evaluate(()=>calls.filter(c=>c.path==='/auth/account').length),1);
  await page.evaluate(()=>window.failAccountDelete=false);
  await confirmation.fill('DELETE');await submit.click();
  await page.waitForFunction(()=>signedOut===1);
 });
}


test('delete account dialog keeps disabled and enabled actions readable in both appearances', async t => {
 const { page } = await settingsFixture(t, chromium, { privacy: true });
 const contrast = (a, b) => {
  const lum = value => value.match(/[\d.]+/g).slice(0, 3).map(Number).map(channel => channel / 255).map(channel => channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4).reduce((sum, channel, index) => sum + channel * [.2126, .7152, .0722][index], 0);
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
  return (x + .05) / (y + .05);
 };
 await page.getByRole('button', { name: 'Delete account…', exact: true }).click();
 const dialog = page.getByRole('dialog', { name: 'Delete your account?', exact: true });
 await dialog.waitFor();
 const submit = dialog.getByRole('button', { name: 'Delete account', exact: true });
 const confirmation = dialog.getByLabel('Type DELETE to confirm', { exact: true });
 const colors = () => submit.evaluate(node => { const style = getComputedStyle(node); return { bg: style.backgroundColor, ink: style.color }; });
 const lightDisabled = await colors();
 assert.equal(lightDisabled.bg, 'rgb(238, 233, 230)');
 assert.equal(lightDisabled.ink, 'rgb(107, 95, 88)');
 assert.ok(contrast(lightDisabled.ink, lightDisabled.bg) > 4.5, 'light disabled action contrast');
 await confirmation.fill('DELETE');
 assert.equal(await submit.isEnabled(), true);
 await page.waitForTimeout(200);
 const lightEnabled = await colors();
 assert.equal(lightEnabled.bg, 'rgb(158, 60, 54)');
 assert.equal(lightEnabled.ink, 'rgb(255, 255, 255)');
 assert.ok(contrast(lightEnabled.ink, lightEnabled.bg) > 4.5, 'light enabled action contrast');
 await confirmation.fill('');
 assert.equal(await submit.isDisabled(), true);
 await page.emulateMedia({ colorScheme: 'dark' });
 await page.waitForTimeout(250);
 const darkDisabled = await colors();
 assert.equal(darkDisabled.bg, 'rgb(42, 53, 44)', 'disabled destructive action uses the dark disabled surface');
 assert.equal(darkDisabled.ink, 'rgb(166, 179, 166)');
 assert.ok(contrast(darkDisabled.ink, darkDisabled.bg) > 4.5, 'dark disabled action contrast');
 await confirmation.fill('DELETE');
 assert.equal(await submit.isEnabled(), true);
 await page.waitForTimeout(200);
 const darkEnabled = await colors();
 assert.equal(darkEnabled.bg, 'rgb(239, 176, 168)', 'enabled destructive action uses the dark danger fill');
 assert.equal(darkEnabled.ink, 'rgb(16, 36, 26)', 'enabled destructive action uses dark ink');
 assert.ok(contrast(darkEnabled.ink, darkEnabled.bg) > 4.5, 'dark enabled action contrast');
});

test('a retired account clears a pending deletion and privacy choice before late completion',async t=>{
 const {page}=await settingsFixture(t,chromium,{privacy:true});
 await page.getByRole('button',{name:'Privacy',exact:true}).click();
 await page.getByRole('switch',{name:'Allow AI processing',exact:true}).check();
 await page.evaluate(()=>{gatePath='/privacy';gate=new Promise(resolve=>window.releasePrivacy=resolve);});
 await page.getByRole('button',{name:'Save permissions',exact:true}).click();
 await page.waitForFunction(()=>calls.some(c=>c.path==='/privacy'&&c.options.method==='PUT'));
 await page.evaluate(()=>{identity={...identity,userId:'20000000-0000-4000-8000-000000000002',generation:2};releasePrivacy();});
 await page.waitForFunction(()=>!document.querySelector('[data-privacy-form]'));
 assert.equal(await page.getByText('Processing permissions saved. No records were sent by this change.',{exact:true}).count(),0);
 assert.equal(await page.evaluate(()=>signedOut),0);
});

test('a changed processing disclosure retires choices after a write conflict, rather than retrying the old disclosure',async t=>{
 const {page}=await settingsFixture(t,chromium,{privacy:true});
 await page.getByRole('button',{name:'Privacy',exact:true}).click();
 await page.getByRole('switch',{name:'Allow AI processing',exact:true}).check();
 await page.evaluate(()=>{const before=privacyValue;window.privacyValue={...before,disclosure:{...before.disclosure,version:'synthetic-v2'}};window.privacyConflict=true;});
 await page.getByRole('button',{name:'Save permissions',exact:true}).click();
 await page.getByText('Privacy information changed. Review the updated details before saving.',{exact:true}).waitFor();
 assert.equal(await page.getByRole('switch',{name:'Allow AI processing',exact:true}).isChecked(),false);
 assert.equal(await page.getByRole('button',{name:'Save permissions',exact:true}).isDisabled(),true);
 assert.equal(await page.evaluate(()=>calls.filter(c=>c.path==='/privacy'&&c.options.method==='PUT').length),1);
});

test('a late DELETE acknowledgement cannot sign out the replacement account',async t=>{
 const {page}=await settingsFixture(t,chromium,{privacy:true});
 await page.getByRole('button',{name:'Delete account…',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'Delete your account?',exact:true});
 await dialog.getByLabel('Type DELETE to confirm',{exact:true}).fill('DELETE');
 await page.evaluate(()=>{gatePath='/auth/account';gate=new Promise(resolve=>window.releaseDeletion=resolve);});
 await dialog.getByRole('button',{name:'Delete account',exact:true}).click();
 await page.waitForFunction(()=>calls.some(c=>c.path==='/auth/account'));
 await page.evaluate(()=>{identity={...identity,userId:'20000000-0000-4000-8000-000000000002',generation:2};releaseDeletion();});
 await page.waitForFunction(()=>!document.querySelector('[data-account-delete-form]'));
 assert.equal(await page.evaluate(()=>signedOut),0);
});

test('touch Settings keep every section control at 44px on a narrow screen', async t => {
 const {page}=await settingsFixture(t,chromium,{privacy:true,device:true,hasTouch:true});
 await page.setViewportSize({width:390,height:844});
 await page.evaluate(()=>{
  const row={id:'20000000-0000-4000-8000-000000000001',client:'macos',platform:'macOS',browser:null,current:true,status:'online',sign_in_method:'email',created_at:'2026-11-11T01:12:00Z',last_seen_at:'2026-11-12T02:23:00Z',ended_at:null,expires_at:'2027-12-11T01:12:00Z'};
  window.deviceData={user_id:identity.userId,server_time:'2026-11-12T02:23:30Z',devices:[row],recent_sign_ins:[row]};
  window.devicesRequest=async()=>structuredClone(window.deviceData);
 });
 const small=()=>page.evaluate(()=>{
  const root=document.querySelector('.desktop-workspace-dialog[open]'); if(!root)return ['no dialog'];
  return [...root.querySelectorAll('button,summary,select,textarea,input:not([type=checkbox]):not([type=radio])')].map(node=>{
   const rect=node.getBoundingClientRect(); if(rect.width<=0||rect.height<=0)return null;
   const style=getComputedStyle(node); if(style.display==='none'||style.visibility==='hidden'||node.disabled)return null;
   return rect.width<44||rect.height<44?{label:(node.getAttribute('aria-label')||node.textContent||node.tagName).trim().slice(0,22),width:Math.round(rect.width),height:Math.round(rect.height)}:null;
  }).filter(Boolean);
 });
  await page.locator('.account-settings button').filter({hasText:/^Edit profile$/}).first().click();
 await page.locator('.ac-editor[open]').waitFor();
 await page.waitForFunction(()=>document.querySelector('.ac-editor .ac-palette button')?.getBoundingClientRect().width>=44);
 const palette=await page.locator('.ac-editor .ac-palette button').evaluateAll(nodes=>nodes.map(node=>{const rect=node.getBoundingClientRect();return [Math.round(rect.width),Math.round(rect.height)];}));
 assert.ok(palette.length>=5&&palette.every(([width,height])=>width>=44&&height>=44),'profile tone choices stay 44px: '+JSON.stringify(palette));
 await page.locator('.ac-editor button').filter({hasText:/^Cancel$/}).click();
 for(const name of ['Account','General','Security','Automations','Devices','Privacy','Saved permissions','Library','Developer access','Advanced']){
  const button=page.locator('.desktop-workspace-dialog[open] button').filter({hasText:new RegExp('^'+name+'$')}).first();
  if(await button.count()){await button.click();await page.waitForTimeout(250);}
  assert.deepEqual(await small(),[],'Settings '+name+' keeps 44px touch controls');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'no horizontal overflow in '+name);
 }
 await page.locator('.desktop-workspace-dialog[open] button').filter({hasText:/^Privacy$/}).first().click();
 const switches=await page.locator('.account-settings .as-switch-control').evaluateAll(nodes=>nodes.map(node=>{const rect=node.getBoundingClientRect();return [Math.round(rect.width),Math.round(rect.height)];}));
 assert.ok(switches.length>0 && switches.every(([width,height])=>width>=44&&height>=44),'switch labels stay 44px targets: '+JSON.stringify(switches));
});
