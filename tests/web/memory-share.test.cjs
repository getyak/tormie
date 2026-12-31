const {test}=require('node:test');
const assert=require('node:assert/strict');
const {mkdtempSync,rmSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {join}=require('node:path');
const {chromium,webkit}=require('playwright');

test('Memory sharing previews the exact recipient view and shows scopes on grants',async t=>{
  const {configuration}=await import('../../server/config.mjs');
  const {createApplication}=await import('../../server/http.mjs');
  const {createPreviewServer,closePreviewServer}=await import('../../scripts/serve.mjs');
  const dir=mkdtempSync(join(tmpdir(),'memory-share-ui-'));
  const app=createApplication({config:configuration({TORMIE_DATA_DIR:dir,DEEPSEEK_API_KEY:'test'}),startBackgroundWork:false});
  const server=createPreviewServer({application:app});
  let browser;
  t.after(async()=>{
    await browser?.close();server.closeAllConnections();await closePreviewServer(server,app);
    rmSync(dir,{recursive:true,force:true});
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  browser=await (process.env.TORMIE_TEST_BROWSER==='webkit'?webkit:chromium).launch();
  const context=await browser.newContext({serviceWorkers:'block',viewport:{width:1180,height:900}});
  const user=app.store.createUser('memory-share-ui@example.invalid','synthetic-password');
  const {token}=app.store.issueSession(user.id);
  await context.addCookies([{name:'tormie_session',value:token,url:origin}]);
  const p=await context.newPage();
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  p.setDefaultTimeout(16000);
  const memory=app.store.personalMemory;
  memory.add(user.id,{section:'ongoing',basis:'owner',value:'Travel stories start with the route.',scope:'travel stories'});
  memory.add(user.id,{section:'now',basis:'owner',value:'Finish the atlas.',until:new Date(Date.now()+4*86400000).toISOString()});
  memory.add(user.id,{section:'ongoing',basis:'tentative',value:'Maybe learn ceramics.'});

  await p.goto(origin+'/?view=library',{waitUntil:'domcontentloaded'});
  await p.locator('[data-library-action=memory]').click();
  await p.locator('.pm-review').waitFor();
  assert.match(await p.locator('.pm-review').innerText(),/For your review only/);
  assert.match(await p.locator('.pm-review').innerText(),/Maybe learn ceramics\./);
  const ongoing=await p.locator('.pm-list').filter({hasText:'Over time'}).innerText();
  assert.match(ongoing,/Travel stories start with the route\./);
  assert.doesNotMatch(ongoing,/Maybe learn ceramics/);
  await p.locator('[data-mem=access]').click();
  await p.locator('.pm-panel').waitFor();
  assert.equal(await p.locator('.pm-pick').count(),2);
  assert.match(await p.locator('.pm-pick').filter({hasText:'Travel stories start with the route.'}).innerText(),/travel stories/);
  const routePick=p.locator('.pm-pick').filter({hasText:'Travel stories start with the route.'});
  await routePick.locator('input[name=item]').check();
  await p.locator('[data-mem=preview-grant]').click();
  const preview=p.locator('[data-share-preview]');
  await preview.waitFor();
  assert.match(await preview.innerText(),/Recipient preview/);
  assert.match(await preview.innerText(),/Travel stories start with the route\./);
  assert.match(await preview.innerText(),/travel stories/);
  assert.doesNotMatch(await preview.innerText(),/Maybe learn ceramics/);

  const deadlinePick=p.locator('.pm-pick').filter({hasText:'Finish the atlas.'});
  await deadlinePick.locator('input[name=item]').check();
  await preview.waitFor({state:'hidden'});
  await p.locator('[data-mem=preview-grant]').click();
  await preview.waitFor();
  assert.match(await preview.innerText(),/Finish the atlas\./);
  assert.match(await preview.innerText(),/until/i);
  if(process.env.TORMIE_MEMORY_SHOTS)await p.screenshot({path:join(process.env.TORMIE_MEMORY_SHOTS,'memory-share-preview.png')});

  await p.locator('.pm-panel [name=name]').fill('Writer');
  await p.locator('.pm-panel button.pm-primary').click();
  const secret=p.locator('input[data-secret]');
  await secret.waitFor();
  const grant=await secret.inputValue();

  await p.locator('[data-mem=cancel]').click();
  await p.locator('[data-mem=access]').click();
  const listed=p.locator('[data-grant]');
  await listed.waitFor();
  await listed.filter({hasText:'Not read yet'}).waitFor();
  assert.match(await listed.innerText(),/Travel stories start with the route\./);
  assert.match(await listed.innerText(),/travel stories/);

  const response=await context.request.get(origin+'/api/v1/profile',{headers:{Authorization:'Bearer '+grant,'X-Tormie-User-ID':user.id}});
  assert.equal(response.status(),200);
  const view=await response.json();
  assert.equal(view.items.length,2);
  assert.deepEqual(view.items.find(item=>item.section==='ongoing'),{section:'ongoing',value:'Travel stories start with the route.',scope:'travel stories'});
  assert.ok(view.items.find(item=>item.section==='now').valid_until);

  await p.locator('[data-mem=cancel]').click();
  await p.locator('[data-mem=access]').click();
  await listed.filter({hasText:'Last read'}).waitFor();
  assert.doesNotMatch(await listed.innerText(),/Not read yet/);
  assert.match(await listed.innerText(),/travel stories/);
  assert.deepEqual(errors,[]);
});
