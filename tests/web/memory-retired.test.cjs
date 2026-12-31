const {test}=require('node:test');
const assert=require('node:assert/strict');
const {mkdtempSync,rmSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {join}=require('node:path');
const {chromium,webkit}=require('playwright');

test('Memory lists closed items and lets the owner restore or forget them',async t=>{
  const {configuration}=await import('../../server/config.mjs');
  const {createApplication}=await import('../../server/http.mjs');
  const {createPreviewServer,closePreviewServer}=await import('../../scripts/serve.mjs');
  const dir=mkdtempSync(join(tmpdir(),'memory-retired-ui-'));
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
  const context=await browser.newContext({serviceWorkers:'block',viewport:{width:1180,height:880}});
  const user=app.store.createUser('memory-retired-ui@example.invalid','synthetic-password');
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
  const add=(text,key,claim)=>{
    memory.agent=async source=>[{...claim,quote:source.text,start:0,end:source.text.length,tool:'tormie_memory_remember'}];
    app.store.createRecord(user.id,{text,kind:'text',meta:{source:'web'}},key,{interactive:true});
    return memory.processNext();
  };
  assert.equal(await add('From now on, reply to me in English.','retire-note-1',
    {section:'ongoing',basis:'stated',value:'Reply in English.',topic:'reply.language'}),true);
  assert.equal(await add('For travel stories I prefer the route first.','retire-note-2',
    {section:'ongoing',basis:'stated',value:'Travel stories start with the route.',scope:'travel stories',topic:'travelogue.opening'}),true);
  assert.equal(await add('Finish the atlas by tomorrow.','retire-note-3',
    {section:'now',basis:'stated',value:'Finish the atlas.',until:new Date(Date.now()+86400000).toISOString(),date_phrase:'tomorrow'}),true);
  const initial=memory.rows(user.id);
  const english=initial.find(item=>item.value==='Reply in English.');
  const route=initial.find(item=>item.value==='Travel stories start with the route.');
  const atlas=initial.find(item=>item.value==='Finish the atlas.');
  const retire=async (done,id,key)=>{
    memory.agent=async source=>[{tool:'tormie_memory_retire',id,quote:source.text}];
    app.store.createRecord(user.id,{text:done,kind:'text',meta:{source:'web'}},key,{interactive:true});
    return memory.processNext();
  };
  assert.equal(await retire('I will reply in Chinese from now on.',english.id,'retire-done-1'),true);
  assert.equal(await retire('I no longer need route-first travel stories.',route.id,'retire-done-2'),true);
  assert.equal(await retire('I finished the atlas.',atlas.id,'retire-done-3'),true);
  app.store.db.prepare('UPDATE personal_items SET until=? WHERE user_id=? AND id=?').run(new Date(Date.now()-60000).toISOString(),user.id,atlas.id);
  assert.equal(memory.rows(user.id).length,0);
  assert.equal(memory.inspect(user.id).retired.length,3);

  await p.goto(origin+'/?view=library',{waitUntil:'domcontentloaded'});
  await p.locator('[data-library-action=memory]').click();
  const retired=p.locator('.pm-retired');
  await retired.waitFor();
  assert.equal(await retired.locator('article').count(),3);
  assert.match(await retired.innerText(),/Travel stories start with the route\./);
  assert.match(await retired.innerText(),/travel stories/);
  assert.match(await retired.innerText(),/Reply in English\./);
  assert.match(await retired.innerText(),/Finish the atlas\./);
  const atlasRow=retired.locator('article').filter({hasText:'Finish the atlas.'});
  assert.match(await atlasRow.innerText(),/until/i);
  assert.equal(await atlasRow.locator('[data-mem=reopen]').count(),0);
  assert.equal(await atlasRow.locator('[data-mem=forget-retired]').count(),1);
  if(process.env.TORMIE_MEMORY_SHOTS)await p.screenshot({path:join(process.env.TORMIE_MEMORY_SHOTS,'memory-retired.png')});

  const routeRow=retired.locator('article').filter({hasText:'Travel stories start with the route.'});
  await routeRow.locator('[data-mem=reopen]').click();
  await p.locator('.pm-row').filter({hasText:'Travel stories start with the route.'}).waitFor();
  assert.equal(await p.locator('.pm-retired article').count(),2);
  assert.ok(memory.rows(user.id).some(item=>item.value==='Travel stories start with the route.'));
  assert.deepEqual(memory.inspect(user.id).retired.map(item=>item.value).sort(),['Finish the atlas.','Reply in English.'].sort());

  await p.locator('.pm-retired article').filter({hasText:'Reply in English.'}).locator('[data-mem=forget-retired]').click();
  await p.locator('.pm-retired article').filter({hasText:'Reply in English.'}).waitFor({state:'detached'});
  assert.equal(memory.inspect(user.id).retired.length,1);
  const stored=app.store.db.prepare('SELECT value,status,retired_at FROM personal_items WHERE user_id=? AND id=?').get(user.id,english.id);
  assert.equal(stored.value,null);
  assert.equal(stored.status,'forgotten');
  assert.equal(stored.retired_at,null);
  assert.equal(memory.rows(user.id).length,1);
  await p.locator('.pm-retired article').filter({hasText:'Finish the atlas.'}).locator('[data-mem=forget-retired]').click();
  await p.locator('.pm-retired').waitFor({state:'detached'});
  assert.equal(memory.inspect(user.id).retired.length,0);
  assert.deepEqual(errors,[]);
});
