const {test}=require('node:test');
const assert=require('node:assert/strict');
const {mkdtempSync,rmSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {join}=require('node:path');
const {chromium,webkit}=require('playwright');

test('Memory previews, starts and stops reviewing eligible past notes',async t=>{
  const {configuration}=await import('../../server/config.mjs');
  const {createApplication}=await import('../../server/http.mjs');
  const {createPreviewServer,closePreviewServer}=await import('../../scripts/serve.mjs');
  const dir=mkdtempSync(join(tmpdir(),'memory-history-ui-'));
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
  const user=app.store.createUser('memory-history-ui@example.invalid','synthetic-password');
  const {token}=app.store.issueSession(user.id);
  await context.addCookies([{name:'tormie_session',value:token,url:origin}]);
  const p=await context.newPage();
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  p.setDefaultTimeout(16000);
  const privacy=app.store.privacy;
  privacy.update(user.id,{ai_processing:true,voice_transcription:false,disclosure_version:privacy.disclosure().version});
  const memory=app.store.personalMemory;
  memory.configure(user.id,{notes:true,messages:false,chat:true,timezone:'UTC'});
  const quote='For travel stories I prefer the route first.';
  app.store.createRecord(user.id,{text:quote,kind:'text',meta:{source:'web'},captured_at:'2026-01-01T01:00:00Z'},'past-note');
  app.store.createRecord(user.id,{text:'Imported travel stories note.',kind:'text',meta:{source:'flomo',source_id:'demo'},captured_at:'2026-01-02T01:00:00Z'},'imported-note');
  memory.agent=async source=>[{section:'ongoing',basis:'stated',quote:source.text,start:0,end:source.text.length,
    value:'Travel stories start with the route.',scope:'travel stories',topic:'travelogue.opening',tool:'tormie_memory_remember'}];

  await p.goto(origin+'/?view=library',{waitUntil:'domcontentloaded'});
  await p.locator('[data-library-action=memory]').click();
  await p.locator('[data-mem=controls]').click();
  await p.locator('.pm-panel h2').filter({hasText:'Past notes'}).waitFor();
  await p.locator('[data-mem=history-preview]').click();
  const result=p.locator('.pm-history-result');
  await result.waitFor();
  const previewText=await result.innerText();
  assert.match(previewText,/Eligible past notes: 1/);
  assert.match(previewText,/For travel stories I prefer the route first\./);
  assert.doesNotMatch(previewText,/Imported travel stories/);
  assert.equal(memory.inspect(user.id).history.queued,0);
  assert.equal(memory.rows(user.id).length,0);
  if(process.env.TORMIE_MEMORY_SHOTS)await p.screenshot({path:join(process.env.TORMIE_MEMORY_SHOTS,'memory-history-preview.png')});

  await p.locator('[data-mem=history-start]').click();
  await p.getByText('Reviewing past notes… 1 left in this batch.').waitFor();
  assert.equal(memory.inspect(user.id).history.queued,1);
  if(process.env.TORMIE_MEMORY_SHOTS)await p.screenshot({path:join(process.env.TORMIE_MEMORY_SHOTS,'memory-history-progress.png')});
  assert.equal(await memory.processNext(),true);
  await p.locator('[data-mem=history-preview]').waitFor();
  assert.equal(memory.rows(user.id).length,1);
  assert.equal(memory.rows(user.id)[0].value,'Travel stories start with the route.');

  await p.locator('[data-mem=history-preview]').click();
  await p.locator('.pm-history-result').waitFor();
  assert.match(await p.locator('.pm-history-result').innerText(),/No eligible past notes are waiting\./);
  await p.locator('.pm-history-result [data-mem=cancel]').click();

  app.store.createRecord(user.id,{text:'From now on, reply to me in English.',kind:'text',meta:{source:'web'},captured_at:'2026-02-01T01:00:00Z'},'past-note-2');
  await p.locator('[data-mem=controls]').click();
  await p.locator('[data-mem=history-preview]').click();
  await p.locator('.pm-history-result').waitFor();
  await p.locator('[data-mem=history-start]').click();
  await p.locator('[data-mem=cancel-history]').waitFor();
  assert.equal(memory.inspect(user.id).history.queued,1);
  await p.locator('[data-mem=cancel-history]').click();
  await p.locator('[data-mem=history-preview]').waitFor();
  assert.deepEqual(memory.inspect(user.id).history,{queued:0,processing:0});
  assert.equal(await memory.processNext(),false);
  assert.equal(memory.rows(user.id).length,1);
  assert.deepEqual(errors,[]);
});
