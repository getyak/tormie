'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {mkdtemp,rm}=require('node:fs/promises');
const {join}=require('node:path');
const {tmpdir}=require('node:os');
const {randomUUID}=require('node:crypto');
const {chromium,webkit}=require('playwright');

for(const [name,engine,width] of [['Chromium',chromium,1360],['WebKit',webkit,390]]) {
 test(name+' opens exact card drafts without dispatch, keeps capture and sends to a separate conversation',async t=>{
  const [{createPreviewServer},{createApplication},{configuration}]=await Promise.all([import('../../scripts/serve.mjs'),import('../../server/http.mjs'),import('../../server/config.mjs')]);
  const directory=await mkdtemp(join(tmpdir(),'card-workspace-'));
  const app=createApplication({config:configuration({TORMIE_DATA_DIR:directory,TORMIE_AI_PROVIDER:'none'})});
  const server=createPreviewServer({application:app});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));await app.close();await rm(directory,{recursive:true,force:true});});
  const owner=app.store.createUser('card@example.invalid','synthetic-password').id;
  const record=app.store.createRecord(owner,{text:'Synthetic field observation'},randomUUID());
  const second=app.store.createRecord(owner,{text:'Synthetic second note'},randomUUID());
  const browser=await engine.launch();t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width,height:850},serviceWorkers:'block'});page.setDefaultTimeout(5000);
  await page.context().addCookies([{name:'tormie_session',value:app.store.issueSession(owner).token,url:origin}]);
  const headers={'X-Tormie-User-ID':owner,'Idempotency-Key':randomUUID()};
  const {onboarding}=await (await page.request.get(origin+'/api/v1/onboarding',{headers})).json();
  await page.request.put(origin+'/api/v1/onboarding',{headers,data:{expected_version:onboarding.version,status:'skipped',step:'finish'}});
  const writes=[],errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('request',req=>{if(req.method()==='POST')writes.push(req.url());});
  await page.goto(origin);await page.locator('[data-card-menu]').first().waitFor();
  assert.equal(await page.locator('.sidebar [data-card-nav=conversation]').innerText(),'Conversations');
  const capture=page.locator('#captureInput');await capture.fill('Retained capture');
  const discuss=async id=>{await page.locator('[data-card-menu="'+id+'"]').click();await page.getByRole('menuitem',{name:'Reference in conversation',exact:true}).click();await page.getByLabel('Message',{exact:true}).waitFor();};
  const back=()=>page.getByRole('button',{name:'Back to note',exact:true}).click();
  const message=page.getByLabel('Message',{exact:true});
  await discuss(record.id);await message.fill('First draft');await back();
  await discuss(second.id);assert.equal(await message.inputValue(),'');await message.fill('Second draft');await back();
  await discuss(record.id);assert.equal(await message.inputValue(),'First draft');
  assert.equal(writes.filter(url=>/\/(messages|conversations|agent\/run)$/.test(url)).length,0);
  await page.getByRole('button',{name:'Send',exact:true}).click();
  await page.getByText('Message saved to your account.',{exact:true}).waitFor();
  const row=app.store.db.prepare('SELECT conversation_id FROM messages WHERE text=?').get('First draft');
  assert.ok(row);assert.notEqual(row.conversation_id,app.store.primaryConversation(owner).id);
  await back();assert.equal(await capture.inputValue(),'Retained capture');await discuss(record.id);
  await page.locator('[data-account-messages]').getByText('First draft',{exact:true}).waitFor();
  assert.deepEqual(errors,[]);
 });
}
