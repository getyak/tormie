const {test}=require('node:test');
const assert=require('node:assert/strict');
const {mkdtempSync,rmSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {join}=require('node:path');
const {chromium,webkit}=require('playwright');

test('People Memory keeps previous versions visible after edits',async t=>{
  const {configuration}=await import('../../server/config.mjs');
  const {createApplication}=await import('../../server/http.mjs');
  const {createPreviewServer,closePreviewServer}=await import('../../scripts/serve.mjs');
  const dir=mkdtempSync(join(tmpdir(),'person-history-ui-'));
  const application=createApplication({config:configuration({TORMIE_DATA_DIR:dir}),startBackgroundWork:false});
  const server=createPreviewServer({application});
  let browser;
  t.after(async()=>{
    await browser?.close();server.closeAllConnections();await closePreviewServer(server,application);
    rmSync(dir,{recursive:true,force:true});
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  browser=await (process.env.TORMIE_TEST_BROWSER==='webkit'?webkit:chromium).launch();
  const context=await browser.newContext({serviceWorkers:'block',viewport:{width:1200,height:860}});
  const user=application.store.createUser('person-history-ui@example.invalid','synthetic-password');
  const {token}=application.store.issueSession(user.id);
  await context.addCookies([{name:'tormie_session',value:token,url:origin}]);
  const p=await context.newPage();
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  p.setDefaultTimeout(16000);
  const base={name:'许明',alias:'阿明',relationship:'朋友',company:'',email:'',phone:'',tags:[],notes:'Likes jasmine tea.'};
  const created=application.library.contacts.decide(user.id,'save',{profile:base},crypto.randomUUID());
  const updated=application.library.contacts.decide(user.id,'save',{target:created.target,
    profile:{...base,notes:'Prefers roasted oolong now.'}},crypto.randomUUID());
  assert.equal(updated.state,'saved');

  await p.goto(origin+'/?view=library',{waitUntil:'domcontentloaded'});
  await p.locator('[data-library-action=browse]').click();
  const card=p.locator('.cl-card').filter({hasText:'许明'});
  await card.waitFor();
  await card.click();
  await p.locator('.people-card').waitFor();
  assert.match(await p.locator('.people-card').innerText(),/Prefers roasted oolong now/);
  const history=p.locator('details.cl-history');
  await history.waitFor();
  assert.match(await history.locator('summary').innerText(),/Previous versions \(1\)/);
  await history.locator('summary').click();
  assert.equal(await history.locator('.cl-history-entry').count(),1);
  assert.match(await history.locator('.cl-history-entry').innerText(),/Likes jasmine tea/);
  assert.match(await history.locator('.cl-history-entry').innerText(),/Saved in People/);
  if(process.env.TORMIE_PERSON_SHOTS)await p.screenshot({path:join(process.env.TORMIE_PERSON_SHOTS,'person-history.png')});

  await p.locator('[data-collection=contact]').click();
  const form=p.locator('.people-card');
  await form.locator('textarea[name=notes]').fill('Prefers roasted oolong now.\nVisiting in October.');
  await form.locator('button[type=submit]').click();
  await p.locator('.people-card dd').filter({hasText:'Visiting in October.'}).waitFor();
  await p.locator('details.cl-history summary').filter({hasText:'Previous versions (2)'}).waitFor();
  const reopened=p.locator('details.cl-history');
  if(!(await reopened.getAttribute('open')))await reopened.locator('summary').click();
  const entries=reopened.locator('.cl-history-entry');
  assert.equal(await entries.count(),2);
  assert.match(await entries.nth(0).innerText(),/Prefers roasted oolong now/);
  assert.match(await entries.nth(1).innerText(),/Likes jasmine tea/);
  assert.deepEqual(errors,[]);
});
