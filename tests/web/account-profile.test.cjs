const {test}=require('node:test');
const assert=require('node:assert/strict');
const {chromium,webkit}=require('playwright');
const {settingsFixture}=require('./helpers/quiet-settings.cjs');

for(const engine of [chromium,webkit]){
 test(engine.name()+': account avatars sync while names stay local',async t=>{
  const {page}=await settingsFixture(t,engine,{device:true,timeout:12000});
  const panel=page.locator('.account-settings');
  const edit=page.locator('#ac-edit'),editor=page.locator('.ac-editor');
  assert.equal(await page.locator('.as-nav button').first().getAttribute('id'),'as-nav-account');
  const snap=async(name,area=panel)=>{
   if(process.env.TORMIE_PROFILE_SHOTS&&engine===chromium)await area.screenshot({path:process.env.TORMIE_PROFILE_SHOTS+'/'+name+'.png'});
  };
  await snap('card');
  await page.locator('#ac-photo').click();
  await editor.getByLabel('Display name').fill('Mia');
  await editor.getByRole('button',{name:'Lake'}).click();
  await snap('picker',editor);
  const image=await page.evaluate(()=>{
    const c=document.createElement('canvas');c.width=480;c.height=300;
    const ctx=c.getContext('2d');ctx.fillStyle='#d85825';ctx.fillRect(0,0,240,300);
    ctx.fillStyle='#24638f';ctx.fillRect(240,0,240,300);
    return c.toDataURL().split(',')[1];
  });
  const file=editor.locator('[type=file]');
  await file.setInputFiles({name:'invalid.png',mimeType:'image/png',buffer:Buffer.from('bad')});
  await editor.getByRole('alert').waitFor();
  await file.setInputFiles({name:'synthetic.png',mimeType:'image/png',buffer:Buffer.from(image,'base64')});
  const canvas=editor.locator('canvas');await canvas.waitFor();
  await canvas.press('ArrowLeft');
  await editor.getByRole('slider').press('ArrowRight');
  await editor.locator('[type=submit]').click();
  await page.locator('.as-profile h3').getByText('Mia').waitFor();
  assert.equal(await page.locator('.as-profile img').evaluate(img=>img.naturalWidth),320);
  assert.equal(await page.locator('.as-profile').getAttribute('data-tone'),'lake');
  await page.getByRole('button',{name:'Close workspace'}).click();
  await page.evaluate(()=>drafts.remove('account-profile-v1'));
  await page.locator('#entry').click();
  await page.locator('.as-profile img').waitFor();
  assert.notEqual(await page.locator('.as-profile h3').textContent(),'Mia');
  await edit.click();await editor.locator('[data-clear]').click();
  await page.keyboard.press('Escape');
  await editor.waitFor({state:'detached'});
  assert.ok(await page.locator('.as-profile img').isVisible());
  await edit.click();await editor.locator('[data-clear]').click();await editor.locator('[type=submit]').click();
  await page.locator('.as-profile img').waitFor({state:'detached'});
  await page.setViewportSize({width:375,height:690});
  await snap('compact');
  assert.ok(await page.locator('.as-panel').evaluate(el=>el.scrollWidth<=el.clientWidth));
  assert.deepEqual(await page.evaluate(()=>calls.filter(c=>c.options?.method).map(c=>[c.path,c.options.method,!!c.options.body.photo,'name' in c.options.body])),[
    ['/account/avatar','PUT',true,false],['/account/avatar','PUT',false,false]
  ]);
  await page.evaluate(()=>{avatar.tone='iris';avatar.revision++;window.dispatchEvent(new Event('focus'));});
  await page.locator('.as-profile[data-tone=iris]').waitFor();
  await page.evaluate(()=>{identity={...identity,userId:'10000000-0000-4000-8000-000000000002'};});
  assert.equal(await page.evaluate(()=>drafts.read('account-profile-v1')),null);
 });
}

test('legacy avatars wait for Save, failed saves stay editable and conflicts reload the winning color',async t=>{
  const {page}=await settingsFixture(t,chromium,{device:true});
  await page.getByRole('button',{name:'Close workspace'}).click();
  await page.evaluate(()=>drafts.save('account-profile-v1',{name:'Legacy',tone:'ink',photo:''}));
  await page.locator('#entry').click();
  await page.locator('.as-profile[data-tone=ink]').waitFor();
  assert.equal(await page.evaluate(()=>calls.some(call=>call.options.method==='PUT')),false);
  await page.locator('#ac-edit').click();
  await page.evaluate(()=>{window.unavailablePaths=['/account/avatar'];});
  const save=page.locator('.ac-editor [type=submit]');
  await save.click();
  await page.locator('.ac-editor [role=alert]').waitFor();
  assert.equal(await page.evaluate(()=>avatar.revision),0);
  await page.evaluate(()=>{window.unavailablePaths=[];});
  await save.click();
  await page.locator('.ac-editor').waitFor({state:'detached'});
  assert.equal(await page.evaluate(()=>avatar.tone),'ink');
  await page.locator('#ac-edit').click();
  await page.locator('.ac-palette [data-tone=lake]').click();
  await page.evaluate(()=>{avatar.revision++;avatar.tone='iris';});
  await save.click();
  await page.locator('.as-profile[data-tone=iris]').waitFor();
  await page.getByText(/Your avatar changed on another device/).waitFor();
  assert.equal(await page.evaluate(()=>avatar.tone),'iris');
});
