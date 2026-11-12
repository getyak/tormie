const {test}=require('node:test');
const assert=require('node:assert/strict');
const {mkdtempSync,rmSync}=require('node:fs');
const {join}=require('node:path');
const {tmpdir}=require('node:os');
const {chromium}=require('playwright');

test('actual Web settings load device assets and revoke a native session through the shared API',async t=>{
 const {createApplication}=await import('../../server/http.mjs'),{configuration}=await import('../../server/config.mjs'),{createPreviewServer}=await import('../../scripts/serve.mjs');
 const directory=mkdtempSync(join(tmpdir(),'tormie-devices-browser-'));
 const app=createApplication({config:configuration({TORMIE_DATA_DIR:directory})}),server=createPreviewServer({application:app});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({headless:true});t.after(async()=>{await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));await app.close();rmSync(directory,{recursive:true,force:true});});
 const context=await browser.newContext(),page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));page.setDefaultTimeout(10000);
 const email='devices-browser@example.invalid',password='synthetic-devices-password';
 const registration=await context.request.post(origin+'/api/v1/auth/email/register',{data:{email,password,client:'web'}});assert.equal(registration.status(),201);const user=(await registration.json()).user;
 const progress=app.onboarding.get(user.id);app.onboarding.save(user.id,{expected_version:progress.version,status:'skipped',step:'finish'},'devices-browser-skip');
 const peer=app.store.issueSession(user.id,{device:{client:'macos',platform:'macOS',sign_in_method:'email'}});
 await page.goto(origin);await page.locator('#accountButton').waitFor();await page.locator('#accountButton').click();await page.getByRole('button',{name:'Devices',exact:true}).click();
 await page.getByText('This device',{exact:true}).waitFor();assert.equal(await page.locator('[data-device-id]').count(),2);assert.equal(await page.locator('.ad-current').getByText(/Chrome/).count(),1);
 await page.getByRole('button',{name:'Sign out Tormie for Mac',exact:true}).click();await page.getByRole('button',{name:'Sign out device',exact:true}).click();await page.getByText('Device signed out.',{exact:true}).waitFor();
 assert.equal(await page.locator('[data-device-id]').count(),1);assert.throws(()=>app.store.authenticate(peer.token));assert.deepEqual(errors,[]);
});
