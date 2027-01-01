import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, copyFile, chmod, mkdir, writeFile, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID, createHash } from 'node:crypto';
import { chromium, webkit } from 'playwright';
import { createApplication } from '../../server/http.mjs';
import { configuration } from '../../server/config.mjs';
import { libraryOrganizer } from '../../server/library-organizer.mjs';
import { createPreviewServer, closePreviewServer } from '../../scripts/serve.mjs';
import { libraryAgentFetch } from '../fixtures/library-agent.mjs';

// Independent acceptance: real service, actual shipping entrypoints, native-helper
// child, persistent browser profiles. Every account/original is synthetic.
const engineName = process.env.TORMIE_TEST_BROWSER === 'webkit' ? 'webkit' : 'chromium';
const exact = '  Synthetic cross-client café e\u0301 🪷 中文\n\n\tKeep indentation and two spaces.  \n#parity\n';
const edited = '  Mac v2 — 中文 🪷 e\u0301\n\n\tExplicit edit keeps exact words.  \n#parity\n';
const fileBytes = Buffer.from([0,255,13,10,0,77,128,239,187,191,10]);
const waitUntil = async (read, predicate, label, timeout=20000) => {
  const end=Date.now()+timeout; let value;
  while(Date.now()<end){value=await read();if(predicate(value))return value;await new Promise(r=>setTimeout(r,35));}
  throw new Error(label+' did not settle: '+JSON.stringify(value));
};
const artifactRoot = resolve(process.env.TORMIE_PARITY_EVIDENCE_DIR || '.local/parity');

test('synthetic integrated Web ↔ Mac account workspace acceptance ('+engineName+')', {timeout:300000}, async t => {
  const directory=await mkdtemp(join(tmpdir(),'tormie-client-parity-'));
  const config=configuration({
    TORMIE_DATA_DIR:join(directory,'service'), TORMIE_AI_PROVIDER:'deepseek',
    DEEPSEEK_API_KEY:'synthetic-key', DEEPSEEK_BASE_URL:'https://model.example.invalid'
  });
  const organize=libraryOrganizer(config.ai,libraryAgentFetch);
  // Conversation parity uses save-only Chat. Install the synthetic organizer in its own step.
  config.ai.enabled=false;
  const app=createApplication({config,fetchImpl:libraryAgentFetch});
  const server=createPreviewServer({application:app});await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const origin='http://127.0.0.1:'+server.address().port;
  const accounts=[];for(const email of ['parity-a@example.invalid','parity-b@example.invalid']){
    const response=await fetch(origin+'/api/v1/auth/email/register',{method:'POST',headers:{'Content-Type':'application/json',Origin:origin},body:JSON.stringify({email,password:'synthetic-password',client:'native'})});
    assert.equal(response.status,201);accounts.push(await response.json());
  }
  assert.notEqual(accounts[0].user.id,accounts[1].user.id);
  for(const {user} of accounts){
    const guide=app.onboarding.get(user.id);
    app.onboarding.save(user.id,{expected_version:guide.version,status:'skipped',step:'finish'},'synthetic-returning-user-'+user.id);
  }
  const api=async(path,{method='GET',body,account=accounts[0]}={})=>{
    const response=await fetch(origin+'/api/v1'+path,{method,headers:{Authorization:'Bearer '+account.access_token,'X-Tormie-User-ID':account.user.id,'Content-Type':'application/json','Idempotency-Key':randomUUID()},body:body===undefined?undefined:JSON.stringify(body)});
    const result=await response.json();assert.ok(response.ok,JSON.stringify(result));return result;
  };
  const fakePi=join(directory,'pi'),fakeVault=join(directory,'vault'),piConfig=join(directory,'pi-configuration');
  await Promise.all([copyFile('apps/macos-prototype/tests/fake-pi.mjs',fakePi),copyFile('apps/macos-prototype/tests/fixture-vault.mjs',fakeVault)]);await Promise.all([chmod(fakePi,0o700),chmod(fakeVault,0o700)]);
  await mkdir(piConfig);
  await writeFile(join(piConfig,'models.json'),JSON.stringify({providers:{fixture:{
    baseUrl:'https://model.example.invalid',api:'openai-completions',apiKey:'synthetic-pi-key',
    models:[{id:'fixture-model',name:'Fixture model'}],
  }}}));
  let child,helperURL,helperOutput='',macPage;
  async function startHelper(){
    child=spawn(process.execPath,['apps/macos-prototype/server.mjs'],{env:{...process.env,PORT:'0',TORMIE_PROTO_DATA:join(directory,'mac-data'),TORMIE_PI_BIN:fakePi,PI_CODING_AGENT_DIR:piConfig,TORMIE_KEYCHAIN_HELPER:fakeVault,TORMIE_FIXTURE_VAULT:join(directory,'fixture-session.json'),TORMIE_SERVICE_URL:origin},stdio:['ignore','pipe','pipe']});
    const ready=await new Promise((resolve,reject)=>{let buffer='';const timeout=setTimeout(()=>reject(new Error('Mac helper readiness timeout: '+helperOutput)),45000);child.stdout.on('data',chunk=>{buffer+=chunk;for(const line of buffer.split('\n'))try{const data=JSON.parse(line);if(data.ready){clearTimeout(timeout);resolve(data);}}catch{}});child.stderr.on('data',chunk=>{helperOutput+=chunk;});child.once('error',reject);child.once('exit',code=>{clearTimeout(timeout);reject(new Error('Mac helper exited '+code+': '+helperOutput));});});helperURL=ready.url;
  }
  async function stopHelper(){if(macPage&&!macPage.isClosed())await macPage.goto('about:blank');const c=child;child=null;if(!c||c.exitCode!==null)return;c.kill('SIGTERM');let timer;try{await Promise.race([once(c,'exit'),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Mac helper failed to exit')),8000);})]);}finally{clearTimeout(timer);}}
  const contexts=[];const errors=[],moduleFailures=[],network=[],evidence=[];await mkdir(artifactRoot,{recursive:true});
  t.after(async()=>{
    await Promise.allSettled(contexts.map(c=>c.close()));await stopHelper();await closePreviewServer(server,app);await rm(directory,{recursive:true,force:true});
    await writeFile(join(artifactRoot,'cross-client-'+engineName+'-evidence.json'),JSON.stringify({engine:engineName,evidence,errors,moduleFailures,network},null,2));
  });
  await startHelper();
  const engine=engineName==='webkit'?webkit:chromium;
  const webContext=await engine.launchPersistentContext(join(directory,'web-profile'),{headless:true,viewport:{width:1440,height:1000},serviceWorkers:'block'});
  const macContext=await engine.launchPersistentContext(join(directory,'mac-profile'),{headless:true,viewport:{width:1440,height:1000},serviceWorkers:'block'});contexts.push(webContext,macContext);
  const web=await webContext.newPage(),mac=macPage=await macContext.newPage();
  for(const [name,page]of [['web',web],['mac',mac]]){page.setDefaultTimeout(15000);page.setDefaultNavigationTimeout(45000);page.on('pageerror',error=>errors.push({client:name,message:error.message}));page.on('response',response=>{const url=new URL(response.url());if(response.status()>=400&&url.pathname.endsWith('.mjs'))moduleFailures.push({client:name,path:url.pathname,status:response.status()});});page.on('request',request=>{const u=new URL(request.url());if(u.protocol.startsWith('http')&&!['127.0.0.1','localhost'].includes(u.hostname))network.push({client:name,url:u.origin+u.pathname});});}
  const visible=async page=>page.locator('body').innerText();
  const common=page=>page.locator('.desktop-workspace-dialog');
  async function close(page){
    const dialog=common(page);
    if(!await dialog.count())return;
    if(await dialog.getByRole('button',{name:'Back to note'}).isVisible())await dialog.getByRole('button',{name:'Back to note'}).click();
    else if(await dialog.getByRole('button',{name:'Close workspace'}).isVisible())await dialog.getByRole('button',{name:'Close workspace'}).click();
    else await page.locator('[data-desktop-route="notes"]').click();
    await dialog.waitFor({state:'detached'});
    const assistantSettings=page.getByRole('dialog',{name:'Assistant settings',exact:true});
    if(page===mac&&await assistantSettings.isVisible())await assistantSettings.getByRole('button',{name:'Close dialog'}).click();
  }
  async function commonPage(page,kind){
    await close(page);
    if(kind==='settings')await page.locator('.account-row[data-desktop-route="settings"]').click();
    else if(kind==='conversation')await page.locator('#sidebar-nav-conversation').click();
    else {const menu=page.locator('.desktop-more');if(await menu.getAttribute('open')===null)await menu.locator('summary').click();await menu.locator('[data-desktop-route="'+kind+'"]').click();}
    await common(page).waitFor();await page.waitForFunction(()=>document.querySelector('.desktop-workspace-dialog')?.getAttribute('aria-busy')==='false');
  }
  async function accountPage(page){
    // Settings restores the last section, which can be Advanced or Privacy.
    await commonPage(page,'settings');
    await common(page).locator('#as-nav-account').click();
    await common(page).locator('#as-nav-account[aria-current=page]').waitFor();
  }
  const step=async(name,work)=>{let failed;await t.test(name,async()=>{try{await work();evidence.push({name,status:'passed'});}catch(error){const status=await mac.request.get(helperURL+'/api/account/status').then(r=>r.json()).catch(()=>null);failed=error;evidence.push({name,status:'failed',message:error.message,helperAccount:status?.account?{status:status.account.status,userId:status.account.userId,generation:status.account.generation,workspaceKey:status.account.workspaceKey}:null});await Promise.allSettled([web.screenshot({path:join(artifactRoot,'cross-client-'+engineName+'-'+evidence.length+'-web.png')}),mac.screenshot({path:join(artifactRoot,'cross-client-'+engineName+'-'+evidence.length+'-mac.png')})]);throw error;}});if(failed)throw failed;};
  await step('shipping entrypoints sign in to the same synthetic UUID and expose common workspace navigation',async()=>{
    await web.goto(origin,{waitUntil:'domcontentloaded'});await web.locator('#authEmail').fill(accounts[0].user.email);await web.locator('#authPassword').fill('synthetic-password');await web.locator('#authSubmit').click();await web.locator('#captureForm').waitFor({state:'attached'});await web.locator('[data-card-nav="records"]').waitFor();
    await mac.goto(helperURL,{waitUntil:'domcontentloaded'});await mac.locator('#auth-email').fill(accounts[0].user.email);await mac.locator('#auth-password').fill('synthetic-password');await mac.locator('#sign-in-form button[type="submit"]').click();await mac.locator('#sidebar-more-toggle').waitFor();
    for(const page of [web,mac]){await commonPage(page,'settings');await common(page).getByText(accounts[0].user.email,{exact:true}).first().waitFor();await common(page).getByRole('button',{name:'Advanced',exact:true}).click();assert.ok((await visible(page)).includes(accounts[0].user.id));assert.deepEqual(await page.locator('.sidebar [id^=sidebar-nav-]:visible > span:first-of-type').allTextContents(),['Notes','Chat','Calendar','Library','Tags',...(page===mac?['Plugins']:[])]);
      await close(page);
      await page.locator('#sidebar-more-toggle').click();
      await page.getByRole('menuitem',{name:'Places',exact:true}).click();
      await page.getByRole('heading',{name:'Places',exact:true}).waitFor();
      await page.locator('#sidebar-nav-records').click();
    }
    const status=await mac.request.get(helperURL+'/api/account/status');assert.equal((await status.json()).account.userId,accounts[0].user.id);
  });
  await step('Web avatar reaches Mac and Mac removal reaches Web',async()=>{
    await accountPage(web);
    await web.locator('#ac-edit').click();
    const png=await web.evaluate(()=>{
      const canvas=document.createElement('canvas');
      canvas.getContext('2d').fillRect(0,0,300,150);
      return canvas.toDataURL().split(',')[1];
    });
    await web.locator('.ac-editor [type=file]').setInputFiles({name:'synthetic.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
    await web.locator('.ac-editor canvas').waitFor();
    await web.locator('.ac-editor [type=submit]').click();
    const image='#accountButton .account-avatar img';
    await web.locator(image).waitFor();
    await close(web);
    await accountPage(mac);
    await mac.locator('.as-profile img').waitFor();
    assert.equal(await mac.locator(image).getAttribute('src'),await web.locator(image).getAttribute('src'));
    await mac.locator('#ac-edit').click();
    await mac.locator('.ac-editor [data-clear]').click();
    await mac.locator('.ac-editor [type=submit]').click();
    await mac.locator(image).waitFor({state:'detached'});
    await close(mac);
    await web.evaluate(()=>window.dispatchEvent(new Event('focus')));
    await web.locator(image).waitFor({state:'detached'});
  });
  const noteWriter = page => page.locator('[data-capture-ready][data-editor-ready=true]');
  const closeMacWriter = () => mac.getByRole('button',{name:'Close editor',exact:true}).click();
  await step('Notes opens with search and capture controls on both hosts',async()=>{
    for(const width of [1440,820,390]){
      for(const page of [web,mac]){
        await page.setViewportSize({width,height:860});
        await page.locator('[data-capture-ready]').waitFor({state:'attached'});
        await page.locator('.feed-heading').getByRole('searchbox',{name:'Search Notes',exact:true}).waitFor();
        assert.equal(await page.locator('.feed-heading [data-mac-compose]').count(),0);
        const quietEntry=page.locator('[data-capture-rest]');
        await quietEntry.waitFor();
        await noteWriter(page).waitFor({state:'hidden'});
        await quietEntry.click();
        await noteWriter(page).waitFor({state:'visible'});
        assert.ok(await page.locator('.capture-tools [aria-label="Bold"]').isVisible());
        assert.ok(await page.locator('[data-capture-save]').isVisible());
        if(width===1440){
          const repeated=await page.evaluate(()=>{
            const paths=[];
            function visit(sheet){
              if(!sheet?.href)return;
              const path=new URL(sheet.href).pathname;
              if(/^\/(desktop-|capture-|record-trash|writing-editor|voice-player|card-citations)/.test(path))paths.push(path);
              for(const rule of sheet.cssRules)if(rule.type===CSSRule.IMPORT_RULE)visit(rule.styleSheet);
            }
            for(const sheet of document.styleSheets)visit(sheet);
            return paths.filter((path,index)=>paths.indexOf(path)!==index);
          });
          assert.deepEqual(repeated,[]);
          const picker=page.locator('#captureForm').getByLabel('Choose original files',{exact:true});
          const error=page.getByText('This file is empty. Choose another original.',{exact:true});
          await picker.setInputFiles({name:'empty.png',mimeType:'image/png',buffer:Buffer.alloc(0)});
          await page.locator('#captureForm .capture-media-status').filter({hasText:'This file is empty'}).waitFor();
          assert.equal(await error.count(),1);
          await picker.setInputFiles({name:'synthetic.txt',mimeType:'text/plain',buffer:Buffer.from('Synthetic')});
          await page.locator('#captureForm .capture-media-status.capture-status-sr').filter({hasText:'Draft kept'}).waitFor();
          assert.equal(await error.count(),0);
          await page.locator('#captureForm .chat-attachment-remove').click();
          await page.locator('#captureForm .chat-attachment').waitFor({state:'detached'});
        }
        assert.equal(await page.locator('[data-desktop-references]').isVisible(),false);
        await page.getByRole('button',{name:'Close editor',exact:true}).click();
        await noteWriter(page).waitFor({state:'hidden'});
      }
    }
    for(const page of [web,mac])await page.setViewportSize({width:1440,height:1000});
  });
  await step('full conversations share navigation, frame and readable controls on both actual hosts',async()=>{
    for(const page of [web,mac]){await commonPage(page,'conversation');await common(page).getByRole('heading',{name:page===mac?'Chat':'With Tormie',exact:true}).waitFor();assert.equal(await page.locator('#sidebar-nav-records').getAttribute('aria-current'),'false');assert.equal(await page.locator('#sidebar-nav-conversation').getAttribute('aria-current'),'page');assert.equal(await page.locator('.records-pane').isVisible(),false);}
    for(const width of [1440,820]){
      for(const page of [web,mac]){await page.setViewportSize({width,height:1000});await page.evaluate(()=>document.fonts.ready);await page.waitForFunction(()=>document.querySelector('.conversation-directory')?.open===false);}
      const metrics=page=>page.evaluate(()=>Object.fromEntries(['.desktop-workspace-dialog','.desktop-workspace-content','.discussion-workspace','.conversation-directory','.discussion-detail','.account-conversation','.account-conversation-heading','.account-conversation-heading h2','.account-conversation-actions','.conversation-header-tools','.message-scroller','.conversation-composer','.conversation-composer textarea','.conversation-composer-actions','.conversation-send-options','.conversation-composer .solid-button','.conversation-composer .conversation-voice'].map(selector=>{const node=document.querySelector(selector),box=node.getBoundingClientRect(),style=getComputedStyle(node);return [selector,{rect:['x','y','width','height'].map(key=>Math.round(box[key]*100)/100),font:style.font,fontSize:style.fontSize,lineHeight:style.lineHeight,padding:style.padding,margin:style.margin,color:style.color,background:style.backgroundColor,border:style.borderRadius,borderWidth:style.borderWidth,display:style.display}];})));
      const snapshots={web:await metrics(web),mac:await metrics(mac)};await writeFile(join(artifactRoot,'conversation-geometry-'+engineName+'-'+width+'.json'),JSON.stringify(snapshots,null,2));
      await Promise.all([web.screenshot({path:join(artifactRoot,'conversation-'+engineName+'-'+width+'-web.png')}),mac.screenshot({path:join(artifactRoot,'conversation-'+engineName+'-'+width+'-mac.png')})]);
      for(const [host,snapshot] of Object.entries(snapshots)){
        const [left, , width] = snapshot['.account-conversation'].rect;
        for(const selector of ['.message-scroller','.conversation-composer','.conversation-composer textarea',host==='mac'?'.conversation-composer .conversation-voice':'.conversation-composer .solid-button']){
          const [x, , controlWidth,height]=snapshot[selector].rect;
          assert.ok(x>=left-1&&x+controlWidth<=left+width+1&&height>0,host+' '+selector+' fits the Chat surface');
        }
        assert.ok(parseFloat(snapshot['.conversation-composer textarea'].fontSize)>=13,host+' Chat input stays readable');
      }
    }
    for(const page of [web,mac]){
      const input=common(page).getByRole('textbox',{name:'Message',exact:true});
      await input.fill('Synthetic unsent draft');
      await common(page).getByRole('button',{name:'Send',exact:true}).waitFor();
      if(page===mac)assert.equal(await common(page).locator('.conversation-voice').isVisible(),false);
      await input.fill('');
      await page.setViewportSize({width:1440,height:1000});
      const toggle=common(page).getByRole('button',{name:'Chat history',exact:true});
      await toggle.click();await common(page).getByRole('searchbox',{name:'Search chats',exact:true}).waitFor();
      await page.keyboard.press('Escape');assert.equal(await toggle.getAttribute('aria-expanded'),'false');
      await close(page);
    }
  });
  let note;
  await step('common Web Notes save exact Unicode/whitespace and binary original; Mac shows the actual note',async()=>{
    await commonPage(web,'capture');await common(web).getByRole('button',{name:'Show Markdown source',exact:true}).click();await common(web).getByRole('textbox',{name:'Note Markdown source',exact:true}).fill(exact);
    await common(web).getByLabel('Choose original files',{exact:true}).setInputFiles({name:'synthetic-original.bin',mimeType:'application/octet-stream',buffer:fileBytes});
    await common(web).getByText('synthetic-original.bin',{exact:false}).first().waitFor();await common(web).getByText('Draft kept on this device · not sent.',{exact:true}).waitFor();
    await web.reload();await web.locator('#captureForm').waitFor({state:'attached'});await close(web);await commonPage(web,'capture');await common(web).getByRole('button',{name:'Show Markdown source',exact:true}).click();assert.equal(await common(web).getByRole('textbox',{name:'Note Markdown source',exact:true}).inputValue(),exact);await common(web).getByText('synthetic-original.bin',{exact:false}).first().waitFor();
    await common(web).getByRole('button',{name:'Save note',exact:true}).click();
    const captured=await waitUntil(async()=>(await api('/records')).records,r=>r.length>0,'Web note write');note=captured.find(r=>r.text===exact);assert.ok(note,'Exact original differed: '+JSON.stringify(captured.map(r=>({text:r.text,version:r.version}))));assert.equal(note.version,1);assert.equal(note.assets.length,1);
    const asset=await fetch(origin+'/api/v1/assets/'+note.assets[0].id,{headers:{Authorization:'Bearer '+accounts[0].access_token,'X-Tormie-User-ID':accounts[0].user.id}});assert.deepEqual(Buffer.from(await asset.arrayBuffer()),fileBytes);assert.equal(note.assets[0].sha256,createHash('sha256').update(fileBytes).digest('hex'));
    await close(web);await mac.reload();await mac.locator('[data-record="'+note.id+'"]').waitFor();assert.match(await mac.locator('[data-record="'+note.id+'"]').innerText(),/Synthetic cross-client/);
    const full=await api('/records/'+note.id);assert.equal(full.record.text,exact);assert.equal(full.record.meta.source,'web');assert.equal(app.store.db.prepare('SELECT COUNT(*) AS total FROM runs').get().total,0);
  });
  await step('Calendar opens the same capture day on both actual hosts without sending a message',async()=>{
    for(const page of [web,mac]){
      await page.locator('#sidebar-nav-calendar-page').click();
      const calendar=page.locator('[data-desktop-calendar]');
      const preview=calendar.locator('.cal-month button').filter({hasText:'Synthetic cross-client'});
      await preview.click();
      await calendar.locator('.cal-entry .cal-text').filter({hasText:'Synthetic cross-client'}).waitFor();
      assert.equal(await calendar.locator('.cal-entry .cal-text').first().textContent(),exact);
      await calendar.locator('[data-cal="month"]').click();
      await preview.waitFor();
      await page.locator('#sidebar-nav-records').click();
      await page.locator('[data-record="'+note.id+'"]').waitFor();
    }
  });
  await step('Mac scoped Notes edits inline to v2; Web inspector retains exact v1 and original bytes',async()=>{
    assert.ok(note,'capture prerequisite');await close(mac);await mac.getByRole('button',{name:'Tags',exact:true}).click();await mac.getByRole('button',{name:'#parity, 1 note',exact:true}).click();
    const card=mac.locator('[data-record="'+note.id+'"]');await card.locator('.record-body').dblclick();
    assert.equal(await card.getByRole('button',{name:'Markdown source',exact:true}).count(),0);
    const editor=card.getByRole('textbox',{name:/^Edit note( Markdown source)?$/});await editor.waitFor();
    const text=await editor.evaluate(el=>el.value??el.innerText);
    assert.ok(text.includes(exact.trim()));assert.equal(await common(mac).count(),0);await editor.fill(edited);await editor.press('Meta+Enter');
    await waitUntil(async()=>(await api('/records/'+note.id)).record,r=>r.version===2,'Mac v2');
    await close(web);await web.reload();await web.locator('[data-record="'+note.id+'"]').waitFor();await close(web);await web.locator('[data-record="'+note.id+'"] [data-card-menu]').click();await web.getByRole('menuitem',{name:'More',exact:true}).click();await web.getByRole('menuitem',{name:'Original and versions',exact:true}).click();
    assert.equal(await common(web).locator('[data-record-text]').textContent(),edited);await common(web).getByRole('combobox',{name:'Saved version'}).selectOption('1');assert.equal(await common(web).locator('[data-record-text]').textContent(),exact);
    const full=await api('/records/'+note.id);assert.equal(full.record.version,2);assert.equal(full.versions.find(r=>r.version===1).text,exact);assert.equal(full.record.assets[0].id,note.assets[0].id);await web.screenshot({path:join(artifactRoot,'cross-client-'+engineName+'-original-v1-web.png')});await mac.screenshot({path:join(artifactRoot,'cross-client-'+engineName+'-edit-v2-mac.png')});
  });
  await step('Notes hosts share their frame and keep their reading layouts within it',async()=>{
    for(const page of [web,mac]){await close(page);await page.locator('[data-desktop-route="notes"]').click();const clearTag=page.locator('[data-clear-scope]');if(await clearTag.getAttribute('hidden')===null){await page.locator('[data-note-filter-toggle]').click();await clearTag.click();}await page.locator('[data-record="'+note.id+'"] .record-body').waitFor();await page.locator('[data-capture-ready]').waitFor({state:'attached'});}
    for(const page of [web,mac])await page.locator('[data-capture-rest]').click();
    for(const width of [1440,820,390]){
      for(const page of [web,mac]){await page.setViewportSize({width,height:1000});await page.evaluate(()=>document.fonts.ready);await page.waitForTimeout(100);}
      const metrics=async page=>page.evaluate(id=>Object.fromEntries(['.topbar','.shell','.sidebar','.workspace','.records-pane','.feed-heading','[data-writing-ai]','.capture','.capture-editor','[data-record="'+id+'"]','[data-record="'+id+'"] .record-top','[data-record="'+id+'"] .record-body','[data-record="'+id+'"] .record-body p'].map(selector=>{const node=document.querySelector(selector),box=node.getBoundingClientRect(),style=getComputedStyle(node);return [selector,{rect:['x','y','width','height'].map(key=>Math.round(box[key]*100)/100),font:style.font,fontSize:style.fontSize,lineHeight:style.lineHeight,padding:style.padding,margin:style.margin,color:style.color,background:style.backgroundColor,border:style.borderRadius,borderWidth:style.borderWidth,whiteSpace:style.whiteSpace,display:style.display}];})),note.id);
      const snapshots={web:await metrics(web),mac:await metrics(mac)};
      await writeFile(join(artifactRoot,'geometry-'+engineName+'-'+width+'.json'),JSON.stringify(snapshots,null,2));
      await Promise.all([web.screenshot({path:join(artifactRoot,'common-notes-'+engineName+'-'+width+'-web.png')}),mac.screenshot({path:join(artifactRoot,'common-notes-'+engineName+'-'+width+'-mac.png')})]);
      const limit=768;
      for(const host of ['web','mac']){
        const snapshot=snapshots[host];
        const [paneX,,paneWidth]=snapshot['.records-pane'].rect;
        const [columnX,,columnWidth]=snapshot['.feed-heading'].rect;
        const [captureX,,captureWidth]=snapshot['.capture'].rect;
        const [cardX,,cardWidth]=snapshot['[data-record="'+note.id+'"]'].rect;
        assert.ok(columnX>=paneX&&columnX+columnWidth<=paneX+paneWidth&&columnWidth<=limit,host+' reading column fits');
        assert.ok(Math.abs(captureX-columnX)<=1&&Math.abs(captureWidth-columnWidth)<=1,host+' capture follows the reading column');
        assert.ok(Math.abs(cardX-columnX)<=1&&Math.abs(cardWidth-columnWidth)<=1,host+' note follows the reading column');
        const [top,inset,bottom]=snapshot['[data-record="'+note.id+'"]'].padding.split(' ').map(parseFloat);
        assert.equal(top,10,host+' uses the shared compact timestamp inset');
        assert.ok(Math.abs(inset-Math.max(14,Math.min(cardWidth*.03,20)))<.05,host+' note padding follows its card width');
        assert.equal(bottom,17,host+' preserves space below the note body');
        if(width===1440)assert.equal(columnWidth,limit);
      }
      const cardKey='[data-record="'+note.id+'"]';
      for (const field of ['border','borderWidth'])
        assert.equal(snapshots.web[cardKey][field],snapshots.mac[cardKey][field],field+' is shared');
      for(const host of ['web','mac']){
        const body=snapshots[host][cardKey+' .record-body'];
        assert.equal(body.fontSize,'15.5px');
        assert.ok(Math.abs(parseFloat(body.lineHeight)/15.5-1.65)<.01);
      }
    }
    await web.getByRole('button',{name:'Close editor',exact:true}).click();
    await closeMacWriter();
    for(const page of [web,mac])await page.setViewportSize({width:1440,height:1000});
  });
  await step('shared Privacy settings match both hosts and synchronize explicit permission changes',async()=>{
    for(const page of [web,mac]){await commonPage(page,'settings');await common(page).getByRole('button',{name:'Privacy',exact:true}).click();await common(page).getByRole('switch',{name:'Allow AI processing',exact:true}).waitFor();}
    for(const width of [1440,820]){
      for(const page of [web,mac]){await page.setViewportSize({width,height:1000});await page.evaluate(()=>document.fonts.ready);}
      const metrics=page=>page.evaluate(()=>Object.fromEntries(['.desktop-workspace-dialog','.desktop-workspace-heading','.account-settings','.as-layout','.as-nav','.as-panel','.as-header','.as-header h2','.as-permissions','.as-permission-row:first-child','.as-switch-control','.as-switch','.as-disclosure','.as-disclosure>summary','.as-save-bar','.as-save-bar button','.as-help-links'].map(selector=>{const node=document.querySelector(selector),box=node.getBoundingClientRect(),style=getComputedStyle(node);return [selector,{rect:['x','y','width','height'].map(key=>Math.round(box[key]*100)/100),font:style.font,fontSize:style.fontSize,lineHeight:style.lineHeight,padding:style.padding,margin:style.margin,color:style.color,background:style.backgroundColor,border:style.borderRadius,borderWidth:style.borderWidth,display:style.display}];})));
      const snapshots={web:await metrics(web),mac:await metrics(mac)};await writeFile(join(artifactRoot,'settings-geometry-'+engineName+'-'+width+'.json'),JSON.stringify(snapshots,null,2));
      await Promise.all([web.screenshot({path:join(artifactRoot,'settings-privacy-'+engineName+'-'+width+'-web.png')}),mac.screenshot({path:join(artifactRoot,'settings-privacy-'+engineName+'-'+width+'-mac.png')})]);
      for(const [host,snapshot] of Object.entries(snapshots)){
        const [left, , frameWidth] = snapshot['.desktop-workspace-dialog'].rect;
        for(const selector of ['.as-header h2','.as-permissions','.as-switch-control','.as-save-bar button']){
          const [x, , controlWidth,height]=snapshot[selector].rect;
          assert.ok(x>=left-1&&x+controlWidth<=left+frameWidth+1&&height>0,host+' '+selector+' fits Settings');
        }
        assert.ok(parseFloat(snapshot['.as-permission-row:first-child'].fontSize)>=13,host+' privacy labels stay readable');
      }
    }
    for(const page of [web,mac])await page.setViewportSize({width:1440,height:1000});
    assert.equal((await api('/privacy')).ai_processing,false);
    await common(web).getByRole('switch',{name:'Allow AI processing',exact:true}).check();await common(web).getByRole('button',{name:'Save permissions',exact:true}).click();await common(web).getByText('Processing permissions saved. No records were sent by this change.',{exact:true}).waitFor();
    assert.equal((await api('/privacy')).ai_processing,true);
    await commonPage(mac,'settings');await common(mac).getByRole('button',{name:'Privacy',exact:true}).click();await common(mac).getByRole('switch',{name:'Allow AI processing',exact:true}).waitFor();assert.equal(await common(mac).getByRole('switch',{name:'Allow AI processing',exact:true}).isChecked(),true);
    await common(web).getByRole('switch',{name:'Allow AI processing',exact:true}).uncheck();await common(web).getByRole('button',{name:'Save permissions',exact:true}).click();await common(web).getByText('Processing permissions saved. No records were sent by this change.',{exact:true}).waitFor();assert.equal((await api('/privacy')).ai_processing,false);
    for(const page of [web,mac])await close(page);
  });
  await step('common Chat attaches exact unsent v1, saves no-AI message, restores history and reaction on Mac',async()=>{
    assert.ok(note,'capture prerequisite');await close(web);await web.getByRole('button',{name:'Tags',exact:true}).click();await web.getByRole('button',{name:'#parity, 1 note',exact:true}).click();await web.locator('[data-record="'+note.id+'"] [data-card-menu]').click();await web.getByRole('menuitem',{name:'More',exact:true}).click();await web.getByRole('menuitem',{name:'Original and versions',exact:true}).click();await common(web).getByRole('combobox',{name:'Saved version'}).selectOption('1');
    const before=(await api('/messages')).messages.length;await common(web).getByRole('button',{name:'Reference in conversation',exact:true}).click();await common(web).locator('.conversation-reference .sent-source').click();await common(web).getByRole('heading',{name:'Source · version 1'}).waitFor();assert.equal(await common(web).locator('.discussion-source-text').textContent(),exact);await common(web).getByRole('button',{name:'Close details'}).click();assert.equal((await api('/messages')).messages.length,before);
    const message='  Synthetic shared chat 🪷\n\nOriginal version one.  ';await common(web).getByRole('textbox',{name:'Message',exact:true}).fill(message);await common(web).getByRole('button',{name:'Send',exact:true}).click();
    const history=async()=>(await api('/messages')).messages;
    const saved=await waitUntil(async()=>(await history()).find(m=>m.text===message),Boolean,'Web chat');
    assert.equal((await history()).length,before+1);assert.equal((await api('/conversations/card-context?record_id='+note.id+'&version=1')).conversation,null);assert.equal(saved.sources[0].version,1);assert.equal(saved.sources[0].record_id,note.id);assert.equal(saved.sources[0].quote,exact);
    await commonPage(mac,'conversation');const row=common(mac).locator('[data-message-id="'+saved.id+'"]');await row.waitFor();assert.match(await row.innerText(),/Synthetic shared chat/);await row.locator('.conversation-message-menu summary').click();await row.getByRole('button',{name:'React',exact:true}).click();await row.getByRole('button',{name:'React 👍',exact:true}).click();await row.getByRole('img',{name:'You reacted 👍',exact:true}).waitFor();
    await common(web).getByLabel('Chat actions',{exact:true}).click();
    await common(web).getByRole('button',{name:'Refresh',exact:true}).click();await common(web).locator('[data-message-id="'+saved.id+'"]').getByRole('img',{name:'You reacted 👍',exact:true}).waitFor();assert.equal((await history()).find(m=>m.id===saved.id).text,message);await Promise.all([web.screenshot({path:join(artifactRoot,'cross-client-'+engineName+'-chat-web.png')}),mac.screenshot({path:join(artifactRoot,'cross-client-'+engineName+'-chat-mac.png')})]);
  });
  await step('shared Agent space and paused task edits cross actual UI adapters with saved versions',async()=>{
    await commonPage(web,'agent');await common(web).getByRole('textbox',{name:'Name',exact:true}).waitFor();await common(web).getByRole('textbox',{name:'Tagline',exact:true}).fill('Synthetic cross-client identity');await common(web).getByRole('button',{name:'Save space',exact:true}).click();await common(web).getByText('Space saved.',{exact:true}).waitFor();
    await commonPage(mac,'agent');await common(mac).locator('[data-profile-disclosure=profile] > summary').click();
    assert.equal(await common(mac).getByRole('textbox',{name:'Tagline',exact:true}).inputValue(),'Synthetic cross-client identity');await common(mac).getByRole('button',{name:'Tasks',exact:true}).click();await common(mac).getByRole('button',{name:'New task',exact:true}).click();await common(mac).getByRole('textbox',{name:'Task title',exact:true}).fill('Synthetic paused parity task');await common(mac).getByRole('textbox',{name:'Task prompt',exact:true}).fill('Synthetic task; never run a provider.');await common(mac).getByRole('button',{name:'Save task',exact:true}).click();await common(mac).getByRole('heading',{name:'Synthetic paused parity task',exact:true}).waitFor();
    await commonPage(web,'agent');await common(web).getByRole('button',{name:'Refresh space',exact:true}).click();await common(web).getByRole('button',{name:'Tasks',exact:true}).click();await common(web).getByRole('heading',{name:'Synthetic paused parity task',exact:true}).waitFor();assert.match(await common(web).innerText(),/Paused/);const tasks=(await api('/agent-space/tasks')).tasks;assert.equal(tasks.length,1);assert.equal(tasks[0].enabled,false);assert.equal(tasks[0].version,1);
  });
  await step('shipping Web and Mac share cards edit the selected note in the same responsive studio',async()=>{
    const {record: before}=await api('/records/'+note.id);
    for(const [client,page] of [['web',web],['mac',mac]]){
      await close(page);
      await page.setViewportSize({width:1024,height:860});
      const card=page.locator('[data-record="'+note.id+'"]');
      await card.hover();
      await card.getByRole('button',{name:'Share card',exact:true}).click();
      const studio=page.locator('.share-studio');
      const editor=studio.getByRole('textbox',{name:'Card text',exact:true});
      await studio.waitFor();
      await studio.getByRole('button',{name:'Edit text',exact:true}).click();
      assert.equal(await editor.inputValue(),before.text);
      await page.waitForFunction(()=>getComputedStyle(document.querySelector('.share-workspace')).display==='grid');
      assert.equal(await studio.locator('.share-style').count(),8);
      await editor.fill('Synthetic export only 中文 🪷');
      await studio.getByRole('button',{name:'Book style',exact:true}).click();
      await studio.getByRole('button',{name:'Done editing',exact:true}).click();
      await page.waitForFunction(()=>!document.querySelector('.share-studio [data-share]').disabled);
      assert.ok(await page.evaluate(()=>Array.from(document.fonts).some(face=>face.family.includes('Tormie Book')&&face.status==='loaded')));
      await page.screenshot({path:join(artifactRoot,'note-share-'+engineName+'-'+client+'.png')});
      await studio.locator('.share-refinements > summary').click();
      assert.equal(await studio.getByLabel('Format',{exact:true}).locator('option').count(),4);
      await studio.locator('.share-refinements > summary').click();
      await page.setViewportSize({width:390,height:844});
      assert.equal(await studio.evaluate(node=>node.scrollWidth<=node.clientWidth),true);
      await studio.getByRole('button',{name:'Edit text',exact:true}).click();
      assert.equal(await editor.inputValue(),'Synthetic export only 中文 🪷');
      await studio.getByRole('button',{name:'Close sharing',exact:true}).click();
      await studio.waitFor({state:'detached'});
      await page.setViewportSize({width:1024,height:860});
    }
    const {record: after}=await api('/records/'+note.id);
    assert.equal(after.text,before.text);
    assert.equal(after.version,before.version);
  });
  await step('aged interactive sessions renew; browser reload and actual Mac helper restart restore original account and common UI',async()=>{
    await close(web);await close(mac);const aged=new Date(Date.now()+10*86400000).toISOString();app.store.db.prepare("UPDATE sessions SET expires_at=? WHERE user_id=? AND kind='session'").run(aged,accounts[0].user.id);
    const oldCookie=(await webContext.cookies(origin)).find(c=>c.name==='tormie_session')?.value;const before=JSON.parse(await readFile(join(directory,'fixture-session.json'),'utf8'));
    await web.reload();await web.locator('#captureForm').waitFor({state:'attached'});await close(web);const renewed=await web.request.get(origin+'/api/v1/auth/session');assert.ok(Date.parse((await renewed.json()).session.expires_at)>Date.now()+398*86400000);assert.equal((await webContext.cookies(origin)).find(c=>c.name==='tormie_session')?.value,oldCookie);
    for(let attempt=0;attempt<3;attempt++){await stopHelper();await startHelper();await mac.goto(helperURL,{waitUntil:'domcontentloaded'});await mac.locator('#sidebar-more-toggle').waitFor({timeout:15000});await accountPage(mac);await common(mac).getByText(accounts[0].user.email,{exact:true}).first().waitFor();await common(mac).getByRole('button',{name:'Advanced',exact:true}).click();assert.ok((await common(mac).innerText()).includes(accounts[0].user.id));await close(mac);}await accountPage(mac);await common(mac).getByText(accounts[0].user.email,{exact:true}).first().waitFor();await common(mac).getByRole('button',{name:'Advanced',exact:true}).click();assert.ok((await common(mac).innerText()).includes(accounts[0].user.id));const after=JSON.parse(await readFile(join(directory,'fixture-session.json'),'utf8'));assert.equal(after.token,before.token);assert.ok(Date.parse(after.expiresAt)>Date.now()+398*86400000);const nativeSession=app.store.db.prepare('SELECT expires_at FROM sessions WHERE hash=?').get(createHash('sha256').update(after.token).digest('hex'));assert.ok(Date.parse(nativeSession.expires_at)>Date.now()+398*86400000);await commonPage(mac,'conversation');await common(mac).getByText('Synthetic shared chat 🪷',{exact:false}).first().waitFor();
  });
  if(!(await mac.locator('[data-action="nav"][data-page="conversation"]').count())){await mac.reload();await mac.locator('#sidebar-more-toggle').waitFor();}
  await step('Mac helper restart retains exact unsent text and Blob; common Mac capture appears in Web Notes',async()=>{
    const draft='  Synthetic pending Mac note 🪷\n\n\tOriginal local bytes.  \n';
    const cacheHash=createHash('sha256').update(origin+'\n'+accounts[0].user.id).digest('hex');
    const cacheDirectory=join(directory,'mac-data','accounts',cacheHash);
    const assertOwningDraft=async phase=>{const disk=JSON.parse(await readFile(join(cacheDirectory,'workspace.json'),'utf8'));assert.equal(disk.owner.id,accounts[0].user.id);assert.equal(disk.owner.origin,origin);const entries=Object.entries(disk.clientDrafts||{});const text=entries.find(([key])=>JSON.parse(key)[3]==='note-capture-text')?.[1]?.value;const media=entries.find(([key])=>JSON.parse(key)[3]==='note-capture-media')?.[1]?.value;assert.equal(text?.text,draft,phase+': owning store text');assert.equal(media?.attachments?.length,1,phase+': owning store media');const blob=media.attachments[0].blob;assert.equal(blob.$tormieOriginal,1);const bytes=await readFile(join(cacheDirectory,'client-originals',blob.id));assert.deepEqual(bytes,fileBytes,phase+': owning store original bytes');evidence.push({name:'Mac pending draft checkpoint: '+phase,status:'passed',textBytes:Buffer.byteLength(text.text),originalBytes:bytes.length});};
    await close(mac);await commonPage(mac,'capture');await common(mac).getByRole('button',{name:'Show Markdown source',exact:true}).click();await common(mac).getByRole('textbox',{name:'Note Markdown source',exact:true}).fill(draft);await common(mac).getByLabel('Choose original files',{exact:true}).setInputFiles({name:'synthetic-mac.bin',mimeType:'application/octet-stream',buffer:fileBytes});await common(mac).getByText('Draft kept on this device · not sent.',{exact:true}).waitFor();assert.equal(await common(mac).getByRole('textbox',{name:'Note Markdown source',exact:true}).inputValue(),draft);await close(mac);await assertOwningDraft('completed visible Close');
    await stopHelper();await startHelper();await mac.goto(helperURL,{waitUntil:'domcontentloaded'});await mac.locator('#sidebar-more-toggle').waitFor({timeout:15000});await assertOwningDraft('restarted helper before editor open');await commonPage(mac,'capture');await common(mac).getByText('synthetic-mac.bin',{exact:true}).waitFor();await waitUntil(()=>common(mac).getByRole('textbox',{name:'Note Markdown source',exact:true,includeHidden:true}).inputValue(),value=>value===draft,'recovered source DOM');await common(mac).getByRole('button',{name:'Show Markdown source',exact:true}).click();assert.equal(await common(mac).getByRole('textbox',{name:'Note Markdown source',exact:true}).inputValue(),draft);await common(mac).getByRole('button',{name:'Save note',exact:true}).click();const saved=await waitUntil(async()=>(await api('/records')).records.find(r=>r.text===draft),Boolean,'Mac restored note');assert.equal(saved.version,1);assert.equal(saved.meta.source,'macos');assert.equal(saved.assets[0].sha256,createHash('sha256').update(fileBytes).digest('hex'));
    await close(web);await web.reload();await web.locator('[data-record="'+saved.id+'"]').waitFor();assert.match(await web.locator('[data-record="'+saved.id+'"]').innerText(),/Synthetic pending Mac note/);
  });
  if(!(await mac.locator('[data-action="nav"][data-page="conversation"]').count())){await mac.reload();await mac.locator('#sidebar-more-toggle').waitFor();}
  await step('closed Web tab recovery saves exact draft and original bytes through the actual service',async()=>{
    const draft=await webContext.newPage();await draft.goto(origin);await draft.locator('[data-capture-rest]').click();await draft.locator('[data-capture-ready][data-editor-ready="true"]').waitFor();await draft.getByRole('button',{name:'Markdown source',exact:true}).click();await draft.getByRole('textbox',{name:'New record Markdown source',exact:true}).fill('  Synthetic recovered Web tab 中文  ');await draft.getByLabel('Choose original files',{exact:true}).setInputFiles({name:'recovered-tab.bin',mimeType:'application/octet-stream',buffer:fileBytes});await draft.getByText('Draft kept on this device · not sent.',{exact:true}).waitFor();await draft.close();
    const recovered=await webContext.newPage();try{await recovered.goto(origin);await recovered.locator('[data-capture-ready]').waitFor({state:'attached'});await recovered.locator('#sidebar-more-toggle').click();await recovered.getByRole('menuitem',{name:'Other drafts',exact:true}).click();await recovered.getByRole('button',{name:'Find other drafts',exact:true}).click();await recovered.getByRole('button',{name:'Recover this draft',exact:true}).click();await recovered.getByText('Recovered copy on this device · not sent. The earlier draft is kept.',{exact:true}).waitFor();await recovered.locator('[data-capture-save]').click();await recovered.getByText('Saved to your account.',{exact:true}).waitFor();const saved=await waitUntil(async()=>(await api('/records')).records.find(record=>record.text==='  Synthetic recovered Web tab 中文  '),Boolean,'recovered tab original');assert.equal(saved.assets.length,1);const bytes=await fetch(origin+'/api/v1/assets/'+saved.assets[0].id,{headers:{Authorization:'Bearer '+accounts[0].access_token,'X-Tormie-User-ID':accounts[0].user.id}});assert.deepEqual(Buffer.from(await bytes.arrayBuffer()),fileBytes);}finally{await recovered.close();}
  });
  await step('Web and Mac open the same organized film and exact original from Library',async()=>{
    app.library.organize=organize;
    const {disclosure}=await api('/privacy');
    await api('/privacy',{method:'PUT',body:{ai_processing:true,voice_transcription:false,disclosure_version:disclosure.version}});
    const {organization:settings}=await api('/library/settings');
    await api('/library/settings',{method:'PATCH',body:{enabled:true,disclosure_version:settings.disclosure_version}});
    const original='Tonight I watched The Shared Lighthouse.';
    const {record}=await api('/library/captures',{method:'POST',body:{text:original}});
    const {organization}=await waitUntil(()=>api('/library/records/'+record.id+'/organization'),
      result=>result.organization.status==='ready','organized film');
    assert.equal(organization.entries[0].type,'film.watch');
    for(const page of [web,mac]){
      await close(page);
      const library=page.locator('#sidebar-nav-library');
      await library.click();
      await page.getByRole('button',{name:'Collections',exact:true}).click();
      await page.locator('[data-collection=category][data-key=film]').click();
      await page.locator('.film-card').filter({hasText:'The Shared Lighthouse'}).click();
      await page.locator('.film-detail figcaption').waitFor();
      await page.locator('[data-collection=back]').click();
      await page.locator('[data-collection=category][data-key=""]').click();
      await page.getByRole('button',{name:'The Shared Lighthouse Film',exact:true}).click();
      await page.getByRole('button',{name:'Review in Library',exact:true}).click();
      await page.locator('[data-library-action="entry"]').filter({hasText:organization.entries[0].summary}).click();
      assert.equal(await library.getAttribute('aria-current'),'page');
      await page.getByRole('button',{name:'Open original · version 1',exact:true}).click();
      assert.equal(await common(page).locator('[data-record-text]').textContent(),original);
      await close(page);
      // Leave the restored entry and its parent entity before switching views.
      const back=page.locator('.desktop-library [data-library-action=back]');
      await back.click();
      await page.locator('[data-library-action="entry"]').filter({hasText:organization.entries[0].summary}).waitFor();
      await back.click();
      await page.locator('[data-collection=category][data-key=film]').waitFor();
      await page.locator('#sidebar-nav-records').click();
    }
  });
  await step('A film logged on Mac keeps its rating on Web',async()=>{
    for(const page of [mac,web]){
      await page.locator('#sidebar-nav-library').click();
      await page.getByRole('button',{name:'Collections',exact:true}).click();
      await page.locator('[data-collection=category][data-key=film]').click();
      if(page===mac){
        await page.getByRole('button',{name:'Add film'}).click();
        await page.locator('[name=title]').fill('A Synthetic Voyage');
        await page.locator('[name=status]').selectOption('Watched');
        await page.locator('[name=stars]').selectOption('5');
        await page.locator('.cl-form [type=submit]').click();
      }
      await page.locator('.film-card').filter({hasText:'A Synthetic Voyage'}).getByLabel('5 out of 5 stars').waitFor();
      await page.locator('#sidebar-nav-records').click();
    }
  });
  await step('Mac keeps cached originals readable offline and retains the explicit local workspace entrance',async()=>{
    await close(mac);const reject=route=>route.fulfill({status:503,json:{error:{message:'Synthetic service interruption'}}});
    await mac.route('**/api/shared/records/month-counts?*',reject);
    await mac.route('**/api/shared/records?*',reject);await mac.reload();await mac.getByText('On this Mac · cached notes only',{exact:true}).waitFor();await mac.locator('[data-record="'+note.id+'"] .record-body').waitFor();assert.match(await mac.locator('[data-record="'+note.id+'"] .record-body').innerText(),/Mac v2/);
    await mac.locator('#sidebar-nav-calendar-page').click();
    const calendar=mac.locator('[data-desktop-calendar]');
    const today=calendar.locator('.cal-month [aria-current=date] .cal-count');
    await today.waitFor();
    await calendar.locator('[data-cal=year]').click();
    await calendar.locator('.cal-heat [aria-current=date]:not([data-level="0"])').click();
    await calendar.locator('.cal-text').filter({hasText:'Mac v2'}).waitFor();
    assert.equal(await calendar.locator('[data-cal=retry]').count(),0);
    await mac.locator('#sidebar-nav-records').click();
    await mac.unroute('**/api/shared/records/month-counts?*',reject);
    await mac.unroute('**/api/shared/records?*',reject);await mac.evaluate(()=>window.dispatchEvent(new Event('online')));await mac.getByText('On this Mac · cached notes only',{exact:true}).waitFor({state:'hidden'});
    await commonPage(mac,'agent');
    await common(mac).getByRole('button',{name:'Configure Mac Agents',exact:true}).click();
    await mac.getByRole('heading',{name:'Agents',exact:true}).waitFor();
    assert.equal(await mac.locator('#app.common-desktop-root').count(),1);
    await mac.locator('#sidebar-nav-records').click();
  });
  await step('Account Notes filter in place on both hosts and the local Mac search still opens originals',async()=>{
    for(const page of [web,mac]){
      await close(page);
      await page.locator('#sidebar-nav-records').click();
      const input=page.getByRole('searchbox',{name:'Search Notes',exact:true});
      const feed=page.getByRole('region',{name:'Saved notes'});
      const searchRequest=page.waitForRequest(request=>new URL(request.url()).searchParams.get('match')==='keywords');
      await input.fill('帮我找一下关于Mac v2的笔记');
      await input.press('Enter');
      const response=await (await searchRequest).response();
      assert.equal(response.ok(),true);
      assert.ok((await response.json()).records.some(record=>record.id===note.id));
      await feed.locator('[data-record="'+note.id+'"]').getByText(/Mac v2/).first().waitFor();
      await input.press('Escape');
      assert.equal(await input.inputValue(),'');
    }
    const find = async ()=>{
      await mac.locator('.mac-notes-heading').getByRole('button',{name:'Search Notes',exact:true}).click();
      const search = mac.getByRole('region',{name:'Search notes',exact:true});
      const query = search.getByRole('searchbox');
      await query.fill('Mac v2');
      await search.locator('mark').filter({hasText:'Mac v2'}).first().waitFor();
      await search.getByRole('region',{name:'Search results'}).getByRole('button',{name:/Mac v2/}).first().click();
      await search.getByRole('region',{name:'Note',exact:true}).getByText(/Mac v2/).first().waitFor();
      await search.getByRole('button',{name:'Back to results'}).click();
      assert.equal(await query.inputValue(),'Mac v2');
      await query.press('Escape');
      await search.waitFor({state:'detached'});
    };
    const menu=mac.locator('.desktop-more');
    if(await menu.getAttribute('open')===null)await menu.locator('summary').click();
    await menu.getByRole('menuitem',{name:'Local notes',exact:true}).click();
    await mac.getByRole('heading',{name:'Local notes',exact:true}).waitFor();
    await find();
    await mac.locator('#sidebar-nav-records').click();
    await mac.locator('[data-desktop-application]').waitFor();
  });
  await step('the signed-in Mac selects its owned Pi in the shared composer and reaches its configuration',async()=>{
    const {account}=await mac.request.get(helperURL+'/api/account/status').then(response=>response.json());
    const headers={Origin:helperURL,'X-Tormie-Prototype':'1','X-Tormie-Workspace':account.workspaceKey,'X-Tormie-Epoch':String(account.generation)};
    await waitUntil(async()=>mac.request.get(helperURL+'/api/state',{headers}).then(response=>response.json()),state=>state.host?.connected===true,'Synthetic Pi connection');
    const create=await mac.request.post(helperURL+'/api/agents',{headers,data:{name:'Synthetic local Pi',kind:'pi',quietPlanning:false}});
    assert.equal(create.status(),200);
    const {agentId}=await create.json();
    const shared=await waitUntil(async()=>(await api('/conversation-agents')).agents.find(agent=>agent.name==='Synthetic local Pi'),
      agent=>agent?.status==='online','Synthetic Pi registered for Chat');
    const requests=[],observe=request=>requests.push(new URL(request.url()).pathname);
    mac.on('request',observe);
    try {
      await mac.locator('#sidebar-nav-conversation').click();
      const composer=common(mac).getByRole('textbox',{name:'Message',exact:true});
      await composer.fill('Synthetic draft retained across responders');
      const responder=common(mac).getByRole('combobox',{name:'Choose responder'});
      await responder.selectOption(shared.id);
      assert.equal(await composer.inputValue(),'Synthetic draft retained across responders');
      assert.equal(await mac.locator('[data-desktop-agent="'+agentId+'"]').count(),0);
      assert.equal(requests.includes(`/api/agents/${agentId}/chat`),false);
      await common(mac).getByText('Synthetic shared chat', {exact:false}).waitFor();
      await common(mac).getByRole('button',{name:'Synthetic local Pi · Agent settings',exact:true}).click();
      await common(mac).getByRole('button',{name:'Configure Mac Agents',exact:true}).click();
      await mac.locator('.agent-contact[data-id="'+agentId+'"]').click();
      await mac.locator('.profile-header').getByRole('heading',{name:'Synthetic local Pi',exact:true}).waitFor();
      await mac.getByRole('button',{name:'Open Chat',exact:true}).click();
      await waitUntil(()=>composer.inputValue(),value=>value==='Synthetic draft retained across responders','Shared Chat draft restored');
      assert.equal(await responder.inputValue(),shared.id);
      await composer.fill('');
    } finally {mac.off('request',observe);}
    await mac.locator('#sidebar-nav-records').click();
    await mac.getByRole('region',{name:'Saved notes',exact:true}).waitFor();
  });
  await step('Web and Mac keep display names local while sharing Library Spaces',async()=>{
    for(const [page,name] of [[web,'Synthetic Web'],[mac,'Synthetic Mac']]){
      await accountPage(page);
      assert.notEqual(await page.locator('.as-profile h3').textContent(),'Synthetic Web');
      await page.locator('#ac-edit').click();
      await page.locator('.ac-name input').fill(name);
      await page.locator('.ac-editor [type=submit]').click();
      await page.locator('.as-profile h3').getByText(name).waitFor();
      await close(page);
      assert.equal(await page.locator('#accountButton strong').textContent(),name);
      await page.locator('#sidebar-nav-library').click();
      await page.locator('.library-sections [data-library-action=pages]').click();
      await page.locator('.spaces-heading [data-page=new]').waitFor();
      assert.equal(await page.locator('[data-library-action=projects],.desktop-panels').count(),0);
      if(page===web){
        await page.locator('.spaces-heading [data-page=new]').click();
        await page.locator('.pg select').selectOption('check');
        await page.locator('.pg textarea').fill('Verify the Mac sidebar');
        await page.locator('.pg [name=title]').fill('Synthetic checklist');
        await page.locator('.pg [data-page=save]').click();
        await page.locator('.pg [data-check]').waitFor();
      }else{
        await page.locator('.space-card [data-page=open]').filter({hasText:'Synthetic checklist'}).click();
        await page.locator('.pg [data-check]').check();
        await page.locator('.pg small').filter({hasText:'v2'}).waitFor({state:'attached'});
      }
      await page.locator('#sidebar-nav-records').click();
    }
    await web.locator('#sidebar-nav-library').click();
    // Returning to Library now reopens the last Space directly.
    await web.locator('.space-toolbar').filter({hasText:'Synthetic checklist'}).waitFor();
    await web.locator('.pg .space-version').filter({hasText:/^v2\b/}).waitFor({state:'attached'});
    assert.ok(await web.locator('.pg [data-check]').isChecked());
    await web.locator('#sidebar-nav-records').click();
  });
  await step('switch to distinct synthetic UUID redacts previous common UI, sources and original records',async()=>{
    for(const page of [web,mac]){await commonPage(page,'settings');await common(page).getByRole('button',{name:'Sign out',exact:true}).click();if(page===web){await page.locator('#authEmail').fill(accounts[1].user.email);await page.locator('#authPassword').fill('synthetic-password');await page.locator('#authSubmit').click();await page.locator('#captureForm').waitFor({state:'attached'});await close(page);}else{await page.locator('#auth-email').fill(accounts[1].user.email);await page.locator('#auth-password').fill('synthetic-password');await page.locator('#sign-in-form button[type="submit"]').click();await page.locator('#sidebar-more-toggle').waitFor();}await commonPage(page,'conversation');await common(page).getByRole('textbox',{name:'Message',exact:true}).waitFor();assert.equal(await common(page).locator('[data-message-id]').count(),0);assert.doesNotMatch(await common(page).innerText(),/Synthetic shared chat|Mac v2|Original · version 1/);await commonPage(page,'settings');await common(page).getByText(accounts[1].user.email,{exact:true}).first().waitFor();await common(page).getByRole('button',{name:'Advanced',exact:true}).click();assert.ok((await common(page).innerText()).includes(accounts[1].user.id));assert.ok(!(await common(page).innerText()).includes(accounts[0].user.id));await close(page);assert.equal(await page.locator('[data-record="'+note.id+'"]').count(),0);assert.doesNotMatch(await visible(page),/Synthetic shared chat|Mac v2|Synthetic pending Mac note/);}
    for(const page of [web,mac])assert.doesNotMatch(await page.locator('#accountButton strong').textContent(),/Synthetic Web|Synthetic Mac/);
    assert.deepEqual((await api('/records',{account:accounts[1]})).records,[]);assert.deepEqual((await api('/messages',{account:accounts[1]})).messages,[]);
  });
  await step('no external provider/private-service requests or unhandled UI errors',async()=>{assert.deepEqual(network,[]);assert.deepEqual(errors,[]);assert.deepEqual(moduleFailures,[]);assert.equal(app.store.db.prepare('SELECT COUNT(*) AS total FROM runs').get().total,0);});
});
