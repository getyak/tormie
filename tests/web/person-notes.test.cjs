const {test}=require('node:test');
const assert=require('node:assert/strict');
const {mkdtempSync,rmSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {join}=require('node:path');
const {chromium,webkit}=require('playwright');

test('People pages show other mentioning notes and add one to the timeline with its source',async t=>{
  const {configuration}=await import('../../server/config.mjs');
  const {createApplication}=await import('../../server/http.mjs');
  const {createPreviewServer,closePreviewServer}=await import('../../scripts/serve.mjs');
  const dir=mkdtempSync(join(tmpdir(),'person-notes-ui-'));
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
  const user=application.store.createUser('person-notes-ui@example.invalid','synthetic-password');
  const {token}=application.store.issueSession(user.id);
  await context.addCookies([{name:'tormie_session',value:token,url:origin}]);
  const p=await context.newPage();
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  p.setDefaultTimeout(16000);
  const profile=application.library.contacts.decide(user.id,'save',{profile:{name:'许明',alias:'阿明',relationship:'朋友',
    company:'',email:'',phone:'',notes:'',tags:[]}},crypto.randomUUID());
  assert.equal(profile.state,'saved');
  const add=(text,date)=>application.store.createRecord(user.id,{text,kind:'text',captured_at:date},crypto.randomUUID());
  const photo=add('许明在河边等我，带了两张旧照片。','2026-10-01T02:00:00Z');
  const hill=add('阿明说周末去爬山。','2026-10-03T02:00:00Z');

  await p.goto(origin+'/?view=library',{waitUntil:'domcontentloaded'});
  await p.locator('[data-library-action=browse]').click();
  const card=p.locator('.cl-card').filter({hasText:'许明'});
  await card.waitFor();
  await card.click();
  await p.locator('.cl-mentions').waitFor();
  assert.match(await p.locator('.cl-mentions').innerText(),/More notes mentioning 许明/);
  const rows=p.locator('.cl-mention');
  assert.equal(await rows.count(),2);
  assert.match(await rows.nth(0).innerText(),/阿明说周末去爬山/);
  assert.match(await rows.nth(1).innerText(),/带了两张旧照片/);
  assert.equal(await rows.nth(0).locator('[data-collection=add-mention]').count(),1);
  if(process.env.TORMIE_PERSON_SHOTS)await p.screenshot({path:join(process.env.TORMIE_PERSON_SHOTS,'person-mentions-desktop.png')});

  await p.setViewportSize({width:390,height:844});
  await p.locator('[data-sidebar-mode="drawer"] .desktop-library').waitFor();
  assert.ok(await p.locator('.cl-mentions').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  if(process.env.TORMIE_PERSON_SHOTS)await p.screenshot({path:join(process.env.TORMIE_PERSON_SHOTS,'person-mentions-narrow.png')});
  await p.setViewportSize({width:1200,height:860});

  await rows.nth(1).locator('[data-collection=add-mention]').click();
  await p.locator('.cl-mentions').filter({hasText:'阿明说周末去爬山'}).waitFor();
  await p.locator('.cl-mention',{hasText:'带了两张旧照片'}).waitFor({state:'detached'});
  assert.equal(await p.locator('.cl-mention').count(),1);
  const observation=p.locator('.cl-event.person-observation').filter({hasText:'带了两张旧照片'});
  await observation.locator('[data-collection=source]').waitFor();
  assert.equal((await observation.innerText()).match(/带了两张旧照片/g).length,1);
  const read=application.library.collections.browse(user.id,{category:'person',title:'许明'},application.library.collections.types(user.id),'owner');
  const added=read.items.find(item=>item.source?.record_id===photo.id);
  assert.ok(added);
  assert.equal(added.source.quote,'许明在河边等我，带了两张旧照片。');
  assert.equal(added.actor,'owner');
  if(process.env.TORMIE_PERSON_SHOTS)await p.screenshot({path:join(process.env.TORMIE_PERSON_SHOTS,'person-timeline.png')});

  await p.locator('.cl-mention-open').click();
  const reader=p.locator('dialog.desktop-workspace-dialog[data-workspace-kind=records]');
  await reader.waitFor();
  await reader.getByText('阿明说周末去爬山。',{exact:false}).first().waitFor();
  assert.deepEqual(errors,[]);
});

test('People pages connect saved people mentioned in the same notes',async t=>{
  const {configuration}=await import('../../server/config.mjs');
  const {createApplication}=await import('../../server/http.mjs');
  const {createPreviewServer,closePreviewServer}=await import('../../scripts/serve.mjs');
  const dir=mkdtempSync(join(tmpdir(),'person-related-ui-'));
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
  const user=application.store.createUser('person-related-ui@example.invalid','synthetic-password');
  const {token}=application.store.issueSession(user.id);
  await context.addCookies([{name:'tormie_session',value:token,url:origin}]);
  const p=await context.newPage();
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  p.setDefaultTimeout(16000);
  const save=(name,alias='')=>application.library.contacts.decide(user.id,'save',{profile:{name,alias,relationship:'朋友',
    company:'',email:'',phone:'',notes:'',tags:[]}},crypto.randomUUID());
  save('林知秋','小秋');
  save('周明');
  const note=application.store.createRecord(user.id,{text:'今天和林知秋、周明去松柏桥晨跑。',kind:'text',
    captured_at:'2026-10-01T02:00:00Z'},crypto.randomUUID());
  application.library.collections.write(user.id,'put',{category:'person',title:'林知秋',summary:'今天和林知秋、周明去松柏桥晨跑。',
    fields_json:JSON.stringify({observation:'今天和林知秋、周明去松柏桥晨跑。'}),
    source:{record_id:note.id,version:note.version,quote:'今天和林知秋、周明去松柏桥晨跑。'}},'owner');
  application.store.createRecord(user.id,{text:'小秋和周明约了周末看展。',kind:'text',
    captured_at:'2026-10-03T02:00:00Z'},crypto.randomUUID());

  await p.goto(origin+'/?view=library',{waitUntil:'domcontentloaded'});
  await p.locator('[data-library-action=browse]').click();
  const profile=p.locator('.person-observation').filter({hasText:'林知秋'});
  await profile.locator('button.person-source').click();
  await p.locator('.ar-library-source').filter({hasText:'松柏桥晨跑'}).waitFor();
  await p.keyboard.press('Escape');
  await profile.locator('.cl-card').click();
  const related=p.locator('.cl-related');
  await related.waitFor();
  const text=await related.innerText();
  assert.match(text,/People mentioned together/);
  assert.match(text,/周明/);
  assert.match(text,/Shared notes: 2/);
  assert.match(text,/小秋和周明约了周末看展/);
  if(process.env.TORMIE_PERSON_SHOTS)await p.screenshot({path:join(process.env.TORMIE_PERSON_SHOTS,'person-related-desktop.png')});
  await p.setViewportSize({width:390,height:844});
  await p.locator('[data-sidebar-mode="drawer"] .desktop-library').waitFor();
  assert.ok(await related.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await p.setViewportSize({width:1200,height:860});

  const addMention=p.locator('[data-collection=add-mention]');
  await addMention.first().waitFor();
  const delayed=Promise.withResolvers();
  await p.route('**/api/v1/library/collections/read',async route=>{
    await delayed.promise;
    await route.continue();
  },{times:1});
  try{
    await related.locator('[data-collection=person-link]').click();
    assert.equal(await addMention.count(),0,'previous person actions disappear before the next response');
  }finally{delayed.resolve();}
  await p.locator('.cl-profile h1').filter({hasText:'周明'}).waitFor();
  await p.locator('.cl-related').filter({hasText:'林知秋'}).waitFor();
  assert.match(await p.locator('.cl-related').innerText(),/Shared notes: 2/);
  assert.equal(await p.locator('.cl-related [data-collection=related-note]').count(),1);
  assert.match(await p.locator('.cl-related [data-collection=related-note]').getAttribute('aria-label'),/Open note · 林知秋/);
  await p.locator('.cl-related [data-collection=related-note]').click();
  const reader=p.locator('dialog.desktop-workspace-dialog[data-workspace-kind=records]');
  await reader.waitFor();
  await reader.getByText('小秋和周明约了周末看展。',{exact:false}).first().waitFor();
  await p.keyboard.press('Escape');
  await p.locator('[data-collection=back]').click();
  await p.locator('.cl-card').filter({hasText:'林知秋'}).waitFor();
  assert.deepEqual(errors,[]);
});
