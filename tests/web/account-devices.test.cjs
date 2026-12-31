const {test}=require('node:test');
const assert=require('node:assert/strict');
const {mkdirSync}=require('node:fs');
const {chromium,webkit}=require('playwright');
const {settingsFixture}=require('./helpers/quiet-settings.cjs');

function contrast(foreground, background) {
  const channels = color => color.match(/[\d.]+/g).slice(0, 3).map(Number).map(value => {
    const channel = value / 255;
    return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4;
  });
  const luminance = color => channels(color).reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0);
  const values = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (values[0] + .05) / (values[1] + .05);
}

async function fixture(t,engine){
 const f=await settingsFixture(t,engine,{device:true,timeout:15000});
 await f.page.evaluate(()=>{
  const row=(id,client,platform,current,status='online')=>({id,client,platform,browser:null,current,status,sign_in_method:'email',created_at:'2026-11-11T01:12:00Z',last_seen_at:status==='online'?'2026-11-12T02:23:00Z':'2026-11-11T10:30:00Z',ended_at:null,expires_at:'2027-12-11T01:12:00Z'});
  window.deviceData={user_id:identity.userId,server_time:'2026-11-12T02:23:30Z',devices:[row('20000000-0000-4000-8000-000000000001','macos','macOS',true),row('20000000-0000-4000-8000-000000000002','ios','iOS',false),{...row('20000000-0000-4000-8000-000000000003','web','Windows',false,'offline'),browser:'Chrome'}],recent_sign_ins:[]};deviceData.recent_sign_ins=structuredClone(deviceData.devices);
  window.deviceMutations=[];
  window.devicesRequest=async(path,options)=>{
    if(window.failDevices)throw new Error('Synthetic connection unavailable.');
    if(window.devicesGate)await devicesGate;
    if(options.method){deviceMutations.push({path,options});const ids=deviceData.devices.filter(x=>!x.current&&(path.endsWith('sign-out-others')||path.endsWith(x.id))).map(x=>x.id);deviceData.devices=deviceData.devices.filter(x=>!ids.includes(x.id));for(const item of deviceData.recent_sign_ins)if(ids.includes(item.id)){item.status='signed_out';item.ended_at=deviceData.server_time;}return {ok:true};}
    return structuredClone(deviceData);
  };
 });
 await f.page.getByRole('button',{name:'Devices',exact:true}).click();
 await f.page.getByText('This device',{exact:true}).waitFor();return f;
}

for(const engine of [chromium,webkit]){
 test(`${engine.name()}: Devices presents current, online, offline and recent sign-ins with responsive layout`,async t=>{
  const {page}=await fixture(t,engine);
  assert.equal(await page.locator('[data-device-id]').count(),3);
  assert.equal(await page.locator('.ad-device').first().getByText('This device',{exact:true}).count(),1);
  assert.equal(await page.locator('.ad-devices').getByText('Online',{exact:true}).count(),2);
  assert.equal(await page.locator('.ad-devices').getByText('Offline',{exact:true}).count(),1);
  assert.equal(await page.getByRole('heading',{name:'Recent sign-ins',exact:true}).count(),1);
  assert.equal(await page.evaluate(()=>deviceMutations.length),0);
  mkdirSync('/tmp/tormie-devices-evidence',{recursive:true});
  if(engine===chromium)await page.screenshot({path:'/tmp/tormie-devices-evidence/web-desktop.png'});
  for(const [width,height,scale]of [[390,844,100],[380,280,100],[700,800,200]]){
   await page.setViewportSize({width,height});await page.evaluate(scale=>document.documentElement.style.fontSize=scale+'%',scale);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   const action=page.getByRole('button',{name:'Sign out Tormie for iPhone',exact:true});await action.scrollIntoViewIfNeeded();assert.equal(await action.isVisible(),true);
   assert.ok(await page.getByRole('button',{name:'Close workspace',exact:true}).isVisible());
   if(engine===chromium&&width===390)await page.screenshot({path:'/tmp/tormie-devices-evidence/web-narrow.png'});
  }
 });
 test(`${engine.name()}: remote sign-out requires a scoped confirmation and retains current session and history`,async t=>{
  const {page}=await fixture(t,engine);
  const action=page.getByRole('button',{name:'Sign out Tormie for iPhone',exact:true});await action.click();
  await page.getByRole('dialog',{name:'Sign out Tormie for iPhone?',exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>deviceMutations.length),0);
  await page.keyboard.press('Escape');await action.waitFor();assert.equal(await action.evaluate(n=>n===document.activeElement),true);
  await action.click();await page.getByRole('button',{name:'Sign out device',exact:true}).click();
  await page.getByText('Device signed out.',{exact:true}).waitFor();assert.equal(await page.locator('[data-device-id]').count(),2);
  assert.ok(await page.getByText(/Signed out/).count()>0);
  await page.getByRole('button',{name:'Sign out other devices',exact:true}).click();
  const confirm=page.getByRole('dialog',{name:'Sign out other devices?',exact:true});await confirm.getByRole('button',{name:'Sign out other devices',exact:true}).click();
  await page.getByText('Other devices signed out. This device stays connected.',{exact:true}).waitFor();assert.equal(await page.locator('[data-device-id]').count(),1);
 });
 test(`${engine.name()}: failed refresh retires online claims and recovers without hiding the list`,async t=>{
  const {page}=await fixture(t,engine);await page.evaluate(()=>window.failDevices=true);await page.getByRole('button',{name:'Refresh',exact:true}).click();
  await page.getByRole('alert').filter({hasText:'Synthetic connection unavailable.'}).waitFor();
  assert.equal(await page.locator('.ad-devices').getByText('Online',{exact:true}).count(),0);assert.equal(await page.getByText('Status unavailable',{exact:true}).count(),3);
  await page.evaluate(()=>window.failDevices=false);await page.getByRole('button',{name:'Refresh',exact:true}).click();await page.locator('.ad-devices').getByText('Online',{exact:true}).first().waitFor();assert.equal(await page.getByRole('alert').count(),0);
 });
 test(`${engine.name()}: refreshing Devices keeps the current keyboard position`, async t => {
  const {page} = await fixture(t, engine);
  const refreshRequests = () => page.evaluate(() => calls.filter(call => call.path === '/auth/devices').length);
  const before = await refreshRequests();
  await page.evaluate(() => { window.devicesGate = new Promise(resolve => { window.releaseDevices = resolve; }); });
  const refresh = page.getByRole('button', {name: 'Refresh', exact: true});
  await refresh.press('Enter');
  const refreshing = page.getByRole('button', {name: 'Refreshing…', exact: true});
  await refreshing.waitFor();
  assert.equal(await refreshing.isDisabled(), true);
  assert.equal(await refreshing.evaluate(node => document.activeElement === node), true);
  await page.keyboard.press('Enter');
  assert.equal(await refreshRequests(), before + 1);
  await page.evaluate(() => releaseDevices());
  await refresh.waitFor();
  assert.equal(await refresh.evaluate(node => document.activeElement === node), true);
  // macOS WebKit uses Option-Tab to reach buttons with its default keyboard preferences.
  await page.keyboard.press(engine === webkit && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab');
  const otherDevice = page.getByRole('button', {name: 'Sign out Tormie for iPhone', exact: true});
  assert.equal(await otherDevice.evaluate(node => document.activeElement === node), true);
 });
 test(`${engine.name()}: late device results cannot appear after an account replacement`,async t=>{
  const {page}=await fixture(t,engine);await page.evaluate(()=>{window.devicesGate=new Promise(r=>window.releaseDevices=r);});await page.getByRole('button',{name:'Refresh',exact:true}).click();
  await page.evaluate(()=>{identity={...identity,generation:2};releaseDevices();});await page.waitForFunction(()=>!document.querySelector('[data-device-id]'));
  assert.equal(await page.getByText('This device',{exact:true}).count(),0);
 });
 test(`${engine.name()}: refresh preserves reading position and an uncertain sign-out stays visible`,async t=>{
  const {page}=await fixture(t,engine);const panel=page.locator('.as-panel');await panel.evaluate(n=>n.scrollTop=300);const before=await panel.evaluate(n=>n.scrollTop);
  await page.evaluate(()=>document.querySelector('[data-devices-refresh]').click());await page.waitForFunction(()=>document.querySelector('[data-devices-refresh]')?.textContent==='Refresh');
  assert.ok(Math.abs(await panel.evaluate(n=>n.scrollTop)-before)<2);
  await page.getByRole('button',{name:'Sign out Tormie for iPhone',exact:true}).click();await page.evaluate(()=>window.failDevices=true);
  await page.getByRole('button',{name:'Sign out device',exact:true}).click();await page.getByRole('status').filter({hasText:'Sign-out was not confirmed.'}).waitFor();
  assert.equal(await page.locator('.ad-confirm[open]').count(),0);assert.equal(await page.evaluate(()=>deviceMutations.length),0);
 });
 test(`${engine.name()}: dark appearance keeps device rows and actions readable`,async t=>{
  const {page}=await fixture(t,engine);
  await page.emulateMedia({colorScheme:'dark'});
  await page.waitForFunction(()=>getComputedStyle(document.querySelector('.account-settings')).backgroundColor==='rgb(32, 40, 33)');
  const colors=await page.evaluate(()=>{
   const color=selector=>getComputedStyle(document.querySelector(selector)).color;
   return {paper:getComputedStyle(document.querySelector('.account-settings')).backgroundColor,title:color('.ad-device-title strong'),intro:color('.ad-intro'),refresh:color('.ad-refresh'),online:color('.ad-online'),others:color('.ad-other-sessions button')};
  });
  assert.equal(colors.paper,'rgb(32, 40, 33)');
  for(const [name,value] of Object.entries(colors).filter(([name])=>name!=='paper'))assert.ok(contrast(value,colors.paper)>4.5,`${name} contrast in dark appearance`);
 });
}

test('chromium: Devices follows dark appearance for rows and sign-out confirmation', async t => {
 const {page}=await fixture(t,chromium);
 await page.emulateMedia({colorScheme:'dark'});
 await page.waitForFunction(()=>getComputedStyle(document.querySelectorAll('.ad-icon')[1]).backgroundColor==='rgb(38, 48, 41)');
 const styles=await page.evaluate(()=>{
  const cs=s=>getComputedStyle(document.querySelector(s));
  const icons=document.querySelectorAll('.ad-icon');
  return {iconBg:getComputedStyle(icons[1]).backgroundColor,iconInk:getComputedStyle(icons[1]).color,
   currentBg:cs('.ad-current-label').backgroundColor,currentInk:cs('.ad-current-label').color,
   title:cs('.ad-device-title strong').color,intro:cs('.ad-intro').color,border:cs('.ad-device').borderBottomColor,signout:cs('.account-settings .ad-signout').color};
 });
 assert.equal(styles.iconBg,'rgb(38, 48, 41)');
 assert.equal(styles.iconInk,'rgb(156, 201, 168)');
 assert.equal(styles.currentBg,'rgb(47, 68, 55)');
 assert.equal(styles.currentInk,'rgb(185, 220, 194)');
 assert.equal(styles.title,'rgb(238, 242, 234)');
 assert.equal(styles.intro,'rgb(170, 182, 170)');
 assert.equal(styles.border,'rgb(52, 63, 55)');
 assert.equal(styles.signout,'rgb(185, 220, 194)');
 await page.getByRole('button',{name:'Sign out Tormie for iPhone',exact:true}).click();
 const confirm=page.getByRole('dialog',{name:'Sign out Tormie for iPhone?',exact:true});
 await confirm.waitFor();
 const dialog=await confirm.evaluate(el=>({bg:getComputedStyle(el).backgroundColor,ink:getComputedStyle(el).color,description:getComputedStyle(el.querySelector('p')).color}));
 assert.equal(dialog.bg,'rgb(32, 40, 33)');
 assert.equal(dialog.ink,'rgb(238, 242, 234)');
 assert.equal(dialog.description,'rgb(170, 182, 170)');
 await page.emulateMedia({colorScheme:'light'});
 await page.waitForFunction(()=>getComputedStyle(document.querySelectorAll('.ad-icon')[1]).backgroundColor==='rgb(245, 247, 245)');
});
