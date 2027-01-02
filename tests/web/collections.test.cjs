const {test}=require('node:test');
const assert=require('node:assert/strict');
const {mkdtempSync,rmSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {join}=require('node:path');
const {chromium,webkit}=require('playwright');

test('Collections keep live views warm and render safe per-entry templates',async t=>{
  const {configuration}=await import('../../server/config.mjs');
  const {createApplication}=await import('../../server/http.mjs');
  const {createPreviewServer,closePreviewServer}=await import('../../scripts/serve.mjs');
  const dir=mkdtempSync(join(tmpdir(),'tormie-collections-ui-'));
  const {organizerResponse}=await import('../fixtures/library-agent.mjs');
  const {grantSyntheticProcessing}=await import('../helpers/privacy.mjs');
  const results=new Map();
  const application=createApplication({config:configuration({TORMIE_DATA_DIR:dir,TORMIE_AI_PROVIDER:'deepseek',
    DEEPSEEK_API_KEY:'synthetic-key',DEEPSEEK_BASE_URL:'https://model.example.invalid'}),startBackgroundWork:false,
    fetchImpl:async (url,options)=>{
      assert.equal(url,'https://model.example.invalid/chat/completions');
      const {text}=JSON.parse(JSON.parse(options.body).messages.at(-1).content);
      return organizerResponse(results.get(text));
    }});
  const server=createPreviewServer({application});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let browser;
  t.after(async()=>{await browser?.close();server.closeAllConnections();await closePreviewServer(server,application);rmSync(dir,{recursive:true,force:true});});
  const origin='http://127.0.0.1:'+server.address().port;
  browser=await (process.env.TORMIE_TEST_BROWSER==='webkit'?webkit:chromium).launch();
  const context=await browser.newContext({serviceWorkers:'block',viewport:{width:1200,height:840}});
  const user=application.store.createUser('synthetic@example.invalid','synthetic-password');
  const {token}=application.store.issueSession(user.id);
  await context.addCookies([{name:'tormie_session',value:token,url:origin}]);
  const p=await context.newPage();
  const shot=async name=>{if(process.env.TORMIE_COLLECTION_SHOTS)await p.screenshot({path:join(process.env.TORMIE_COLLECTION_SHOTS,'collections-'+name+'.png')});};
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  p.setDefaultTimeout(11000);
  grantSyntheticProcessing(application,user);
  application.library.setSettings(user.id,{enabled:true,disclosure_version:application.library.privacy.disclosure().version});
  const note=async (text,entry)=>{
    const args={summary:text,quote:text,...entry};
    results.set(text,entry.category?{collections:[args]}:{entries:[args]});
    const response=await context.request.post(origin+'/api/v1/library/captures',{data:{text},headers:{Origin:origin,'Idempotency-Key':require('node:crypto').randomUUID(),'X-Tormie-User-ID':user.id}});
    assert.ok(response.ok(),await response.text());
    const {record}=await response.json();
    await application.library.processNext();
    assert.equal(application.library.organization(user.id,record.id).organization.entry_count,1);
  };
  // Synthetic shelf. Art choices are local illustrations.
  for(const [title,status,artwork,stars] of [
    ['The Last Summer','Want to watch','Summer'],['Night Crossing','Watched','Neon',4],
    ['A Quiet Road','Watching','Forest'],['The Red Room','Watched','Noir',5],
    ['Beyond the Ice','Want to watch','Summit'],['After the Rain','Watched','Rain',4],
    ['Close Up','Watched','Portrait',5]
  ]){
    const response=await context.request.post(origin+'/api/v1/library/collections/log_film',{
      data:{title,status,artwork,stars},headers:{Origin:origin,'Idempotency-Key':require('node:crypto').randomUUID(),'X-Tormie-User-ID':user.id}});
    assert.ok(response.ok(),await response.text());
  }
  await note('我读完了小王子。',{type:'book.reading',primary:{type:'book',name:'小王子'},evidence_kind:'direct_experience',fields:{title:'小王子'}});
  await note('我准备去看复仇者联盟。',{category:'film',title:'复仇者联盟',fields_json:'{"status":"Want to watch"}'});
  await note('今天去看了复仇者联盟',{type:'film.watch',date:'今天',day_offset:0,primary:{type:'film',name:'复仇者联盟'},evidence_kind:'direct_experience',fields:{title:'复仇者联盟'}});
  for(const text of ['爸爸喜欢爬山。','今天我和我爸爸一起去河边钓鱼。爸爸很喜欢钓鱼。'])
    await note(text,{type:'person.observation',primary:{type:'person',name:'爸爸'},evidence_kind:'observation',fields:{observation:text}});
  const quote='林溪说她喜欢在傍晚拍照，今天又在河堤等日落。';
  await note('🌇 周五。'+quote+' 我们下次再来。',{type:'person.observation',primary:{type:'person',name:'林溪'},
    summary:'林溪说她喜欢在傍晚拍照',quote,evidence_kind:'self_report',fields:{observation:'喜欢在傍晚拍照',event:'在河堤等日落'}});
  const action=name=>p.locator('[data-collection="'+name+'"]');
  const tab=p.locator('[data-library-action=browse]');
  const words=p.locator('[data-page=words]');
  await p.goto(origin+'/?view=library',{waitUntil:'domcontentloaded'});
  await words.click();
  await p.locator('.word-row[data-term]').first().waitFor();
  await p.locator('[data-back]').click();
  await tab.click();
  const dad=p.locator('.cl-card').filter({hasText:'爸爸'});
  await dad.waitFor();
  assert.match(await dad.innerText(),/2 entries/);
  await shot('overview');
  await p.locator('[data-key=person]').click();
  const lin=p.locator('.cl-card').filter({hasText:'林溪'});
  await lin.waitFor();
  const card=p.locator('.person-observation').filter({has:lin});
  await card.getByText(quote,{exact:true}).waitFor();
  assert.doesNotMatch(await card.innerText(),/下次再来/);
  await shot('people');
  await card.locator('[data-collection=source]').click();
  await p.locator('.ar-library-source').filter({hasText:quote}).waitFor();
  await p.keyboard.press('Escape');
  await lin.click();
  await p.locator('.cl-profile h1').filter({hasText:'林溪'}).waitFor();
  await p.locator('.cl-event').filter({hasText:'在河堤等日落'}).waitFor();
  await shot('one-person');
  await action('legacy').click();
  await p.locator('[data-library-action=edit]').waitFor();
  await p.locator('[data-library-action=back]').click();
  await p.locator('.cl-profile h1').filter({hasText:'林溪'}).waitFor();
  await action('back').click();
  await dad.click();
  await p.locator('.cl-event').first().waitFor();
  assert.equal(await p.locator('.cl-event').count(),2);
  await shot('dad');
  await action('contact').click();
  const person=p.locator('.people-card');
  assert.equal(await person.locator('input[name=name]').inputValue(),'爸爸');
  await person.locator('input[name=relationship]').fill('Family');
  await person.locator('input[name=tags]').fill('Hiking, Fishing');
  await person.locator('textarea').fill('Saturday walks');
  await shot('contact-form');
  await person.locator('button[type=submit]').click();
  await person.locator('dd').filter({hasText:'Saturday walks'}).waitFor();
  assert.equal(await p.locator('.cl-event').count(),2);
  assert.equal(await person.locator('[data-contact=edit], [data-contact=undo]').count(),0);
  await shot('contact-saved');
  await action('contact').click();
  assert.equal(await person.locator('input[name=tags]').inputValue(),'Hiking, Fishing');
  await person.locator('textarea').fill('Sunday walks');
  await person.locator('button[type=submit]').click();
  await person.locator('dd').filter({hasText:'Sunday walks'}).waitFor();
  await action('back').click();
  await p.locator('[data-key=film]').click();
  await p.locator('.cl-gallery').waitFor();
  const avengers=p.locator('.cl-card').filter({hasText:'复仇者联盟'});
  assert.match(await avengers.innerText(),/Watched/);
  assert.equal(await p.locator('.film-card').count(),8);
  assert.equal(await p.evaluate(async()=>{const img=new Image();img.src='/film-covers.webp';await img.decode();return img.naturalWidth>1000;}),true);
  // A personal cover chosen for the plan should stay on the finished film.
  await avengers.click();
  await action('edit-entry').click();
  await p.getByRole('radio',{name:'Eclipse'}).check();
  await p.locator('.cl-form [type=submit]').click();
  await p.locator('.film-detail figcaption').filter({hasText:'Eclipse'}).waitFor();
  await action('back').click();
  await avengers.waitFor();
  await p.setViewportSize({width:1200,height:1020});
  await shot('films');
  await p.getByRole('button',{name:'Show list'}).click();
  assert.equal(await p.locator('.film-row').count(),8);
  assert.ok(await p.locator('.film-row').first().evaluate(el=>el.offsetHeight<110));
  await shot('film-list');
  await p.getByRole('button',{name:'Show posters'}).click();
  await p.setViewportSize({width:390,height:844});
  await p.locator('[data-sidebar-mode="drawer"] .desktop-library').waitFor();
  assert.ok(await p.locator('.desktop-library').evaluate(el=>el.scrollWidth<=el.clientWidth));
  const filmSpacing=()=>p.locator('.film-card').evaluateAll(cards=>{
    const bounds=cards.map(card=>card.getBoundingClientRect());
    const posters=cards.map(card=>card.querySelector('.film-poster').getBoundingClientRect());
    return {top:posters[0].top-document.querySelector('.film-bar').getBoundingClientRect().bottom,
      row:posters[2].top-cards[0].querySelector('.film-info').getBoundingClientRect().bottom,
      columns:bounds.filter(box=>box.top===bounds[0].top).length};
  });
  await shot('films-compact');
  const spacing=await filmSpacing();
  assert.ok(spacing.columns===2&&spacing.top>0&&spacing.row>0,JSON.stringify(spacing));
  await action('film-view').click();
  assert.ok(await p.locator('.desktop-library').evaluate(el=>el.scrollWidth<=el.clientWidth));
  await shot('film-list-compact');
  await action('film-view').click();
  await p.setViewportSize({width:1200,height:840});
  await p.locator('[name=film-sort]').selectOption('title');
  await p.locator('.film-card').first().filter({hasText:'A Quiet Road'}).waitFor();
  await p.locator('[data-status="Want to watch"]').click();
  await p.locator('[data-status="Want to watch"][aria-pressed=true]').waitFor();
  assert.equal(await p.locator('.film-card').count(),2);
  await p.locator('[data-status="Watched"]').click();
  await avengers.click();
  await p.locator('.cl-event').first().waitFor();
  assert.equal(await p.locator('.cl-event').count(),2);
  assert.match(await p.locator('.cl-items').innerText(),/Want to watch/);
  assert.doesNotMatch(await p.locator('.cl-items').innerText(),/date_precision|occurred_on|timezone/);
  await shot('avengers');
  await p.setViewportSize({width:390,height:844});
  await p.locator('[data-sidebar-mode="drawer"] .desktop-library').waitFor();
  assert.ok(await p.locator('.desktop-library').evaluate(el=>el.scrollWidth<=el.clientWidth));
  await shot('film-compact');
  await p.setViewportSize({width:1200,height:840});
  await action('back').click();
  await p.locator('[data-status="Watched"][aria-pressed=true]').waitFor();
  await p.locator('[data-status="Want to watch"]').click();
  await p.locator('.film-card').filter({hasText:'Beyond the Ice'}).click();
  await p.locator('.film-detail [data-collection=new-entry]').click();
  await p.locator('[name=stars]').selectOption('5');
  await p.locator('[name=impression]').fill('That final shot of the valley.');
  await shot('film-log');
  await p.locator('.cl-form [type=submit]').click();
  await p.locator('.film-detail .cl-event').filter({hasText:'That final shot'}).waitFor();
  assert.equal(await p.locator('.film-detail .cl-event').count(),2);
  assert.equal(await p.locator('.film-detail .film-poster').getAttribute('title'),'Illustration · Summit');
  await action('back').click();
  await p.locator('.film-card').filter({hasText:'Beyond the Ice'}).getByLabel('5 out of 5 stars').waitFor();
  await action('new-category').click();
  const editor=p.locator('.cl-designer');
  const organize=editor.getByRole('switch',{name:'Let Tormie add entries'});
  await p.setViewportSize({width:1040,height:1000});
  await shot('new');
  assert.equal(await organize.isChecked(),false);
  assert.equal(await editor.locator('[name=instructions]').isVisible(),false);
  await p.locator('[name=name]').fill('Photographs');
  await editor.getByRole('radio',{name:'List'}).press('ArrowRight');
  assert.ok(await editor.getByRole('radio',{name:'Gallery'}).isChecked());
  await organize.click();
  await p.locator('[name=instructions]').fill('Keep places I photographed.');
  await action('add-field').click();
  await p.locator('[name=label]').fill('Location');
  await p.locator('[name=key]').fill('place');
  await organize.click();
  await organize.click();
  assert.equal(await p.locator('[name=instructions]').inputValue(),'Keep places I photographed.');
  await shot('with-instructions');
  await p.setViewportSize({width:390,height:844});
  // The responsive sidebar moves the header on resize. Measure the compact
  // layout only after that move, with the original no-overflow assertion.
  const compact=p.locator('[data-sidebar-mode="drawer"] .desktop-library');
  await compact.waitFor();
  assert.ok(await compact.evaluate(el=>el.scrollWidth<=el.clientWidth));
  await shot('compact');
  await p.setViewportSize({width:1040,height:1000});
  await p.locator('.cl-template summary').click();
  await p.locator('[name=template]').fill('<strong>{{title}}</strong><p style="color:#48734e">{{fields.place}}</p><img src="https://example.invalid/leak"><script>window.leak=true</script>');
  await shot('builder');
  await p.locator('.cl-form [type=submit]').click();
  await p.locator('.cl-tabs [aria-pressed=true]').filter({hasText:'Photographs'}).waitFor();
  await action('customize').click();
  assert.equal(await organize.isChecked(),true);
  assert.equal(await editor.locator('[name=instructions]').inputValue(),'Keep places I photographed.');
  await action('cancel').first().click();
  await action('new-entry').first().click();
  await p.locator('[name=title]').fill('Sunrise');
  await p.locator('[name=summary]').fill('Early morning.');
  await p.locator('[name=field-place]').fill('Lake');
  await p.locator('.cl-form [type=submit]').click();
  const photo=p.locator('.cl-card').filter({hasText:'Sunrise'});
  await photo.waitFor();
  assert.equal(await photo.locator('.cl-code img,.cl-code script').count(),0);
  assert.match(await photo.innerText(),/Lake/);
  await photo.click();
  await action('edit-entry').click();
  await p.locator('[name=field-place]').fill('East shore');
  await p.locator('.cl-form [type=submit]').click();
  await p.locator('.cl-event').filter({hasText:'East shore'}).waitFor();
  await action('back').click();
  await p.locator('.cl-gallery').waitFor();
  await p.setViewportSize({width:820,height:720});
  assert.ok(await p.locator('.desktop-library').evaluate(node=>node.scrollWidth<=node.clientWidth));
  await p.setViewportSize({width:1200,height:840});
  await p.locator('[data-key=""]').click();
  await dad.waitFor();
  // All three screens must show content before a single revalidation finishes.
  let resume;
  const gate=new Promise(resolve=>{resume=resolve;});
  t.after(()=>resume());
  await p.route('**/api/v1/library/**',async route=>{await Promise.race([gate,new Promise(resolve=>setTimeout(resolve,4000))]);await route.continue().catch(()=>{});});
  await p.locator('[data-library-action=pages]').click();
  await words.waitFor({timeout:900});
  await tab.click();
  await dad.waitFor({timeout:900});
  await p.locator('[data-library-action=pages]').click();
  await words.click();
  await p.locator('.word-row[data-term]').first().waitFor({timeout:900});
  assert.equal(await p.getByText('Checking your notes…').count(),0);
  resume();
  await p.unrouteAll({behavior:'wait'});
  // Older names and qualifiers can each meet their own limit but together
  // exceed the collection reader's title limit. Still open the cited entry.
  const qualifier='摄影工作坊'.repeat(32);
  await note(qualifier+'的周岚在调试镜头。',{type:'person.observation',primary:{type:'person',name:'周岚',qualifier},
    evidence_kind:'observation',summary:'周岚在调试镜头',fields:{observation:'在调试镜头'}});
  await p.goto(origin+'/?view=library',{waitUntil:'domcontentloaded'});
  await tab.click();
  await p.locator('.cl-card').filter({hasText:'周岚'}).click();
  await p.locator('.library-entry-detail').filter({hasText:'周岚在调试镜头'}).waitFor();
  assert.deepEqual(errors,[]);
});
