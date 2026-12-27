import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chromium, webkit } from 'playwright';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { chmodSync, copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { configuration } from '../../../server/config.mjs';
import { createApplication } from '../../../server/http.mjs';
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
async function until(read, predicate) {
  for(let attempt=0;attempt<180;attempt++){
    const value=await read();
    if(predicate(value))return value;
    await pause(50);
  }
  throw new Error('The workspace did not reach the expected state.');
}
import { LocalStore } from '../local-store.mjs';
import { MacLifecycleAPI } from '../mac-lifecycle-api.mjs';
import { ClientDraftStore } from '../client-drafts.mjs';
async function localFixture(t){
  const root=mkdtempSync(join(tmpdir(),'tormie-on-mac-'));
  const data=join(root,'mac'),vault=join(root,'vault');
  copyFileSync(new URL('./fixture-vault.mjs',import.meta.url),vault);chmodSync(vault,0o700);
  const app=createApplication({config:configuration({TORMIE_DATA_DIR:join(root,'service')}),startBackgroundWork:false});
  const remote=createServer(app.handle);
  remote.listen(0,'127.0.0.1');await once(remote,'listening');
  const origin='http://127.0.0.1:'+remote.address().port;
  const user=app.store.createUser('synthetic-content@example.test','synthetic-content-password');
  let child;
  async function stopHost(){
    if(!child||child.exitCode!==null||child.signalCode!==null)return;
    const done=once(child,'exit');child.kill('SIGTERM');await done;
  }
  t.after(async()=>{
    await stopHost();
    remote.closeAllConnections();
    await new Promise(resolve=>remote.close(resolve));
    await app.close();
    rmSync(root,{recursive:true,force:true});
  });
  async function startHost(){
    child=spawn(process.execPath,['apps/macos-prototype/server.mjs'],{env:{...process.env,
      PORT:'0',TORMIE_NATIVE_SECRET:randomUUID(),TORMIE_SERVICE_URL:origin,TORMIE_PROTO_DATA:data,
      TORMIE_KEYCHAIN_HELPER:vault,TORMIE_FIXTURE_VAULT:join(root,'session.json'),
      TORMIE_PI_BIN:join(root,'unused-pi'),TORMIE_CODEX_BIN:join(root,'unused-codex'),TORMIE_CLAUDE_BIN:join(root,'unused-claude')},
      stdio:['ignore','pipe','ignore'],
    });
    const url=await new Promise((resolve,reject)=>{
      let output='';
      child.stdout.on('data',chunk=>{
        output+=chunk;
        for(const line of output.split('\n'))try{const state=JSON.parse(line);if(state.ready)resolve(state.url);}catch{/* Wait for readiness. */}
      });
      child.once('error',reject);child.once('exit',code=>reject(new Error('Mac fixture exited before readiness: '+code)));
    });
    const cookie=(await fetch(url)).headers.get('set-cookie').split(';')[0];
    const status=async()=>(await (await fetch(url+'/api/account/status',{headers:{cookie}})).json()).account;
    const request=async(path,{method='GET',body,headers={}}={})=>{
      const account=await status();
      return fetch(url+'/api/'+path,{method,headers:{cookie,origin:url,'X-Tormie-Prototype':'1',
        'X-Tormie-Workspace':account.workspaceKey,'X-Tormie-Epoch':String(account.generation),'Content-Type':'application/json',...headers},
        ...(body===undefined?{}:{body:Buffer.isBuffer(body)?body:JSON.stringify(body)})});
    };
    return {url,status,request};
  }
  return {startHost,stopHost,user,data};
}
test('Mac opens locally, preserves attachments across restart and merges only on explicit consent', {timeout:30000}, async t=>{
  const {startHost,stopHost,user}=await localFixture(t);
  let mac=await startHost();
  const call=async(path,body)=>{
    const response=await mac.request(path,{method:body?'POST':'GET',body});
    const result=await response.json();
    assert.ok(response.ok,path+' '+JSON.stringify(result.error));
    return result;
  };
  await until(mac.status,state=>state.status==='local_archive');
  assert.equal((await call('state')).recordsTotal,0);
  const bytes=Buffer.from('Synthetic original');
  const note={text:'Synthetic local #check',receipt:randomUUID(),localFiles:[
    {filename:'example.txt',mime_type:'text/plain',base64:bytes.toString('base64')}]};
  const {recordId}=await call('records',note);
  assert.equal((await call('records',note)).recordId,recordId);
  const exported=await call('local-notes/export');
  assert.equal(exported.notes[0].files[0].sha256,digest(bytes));
  assert.deepEqual(await call('local-notes/import',exported),{added:0,skipped:1});
  await stopHost();
  mac=await startHost();
  await until(mac.status,state=>state.status==='local_archive');
  const state=await call('state');
  assert.equal(state.recordsTotal,1);
  const asset=state.records[0].assets[0];
  assert.equal(await (await mac.request('account/assets/'+asset.id)).text(),bytes.toString());
  await call('account/logout',{});
  await stopHost();mac=await startHost();
  await until(mac.status,state=>state.status==='signed_out');
  assert.equal((await call('state')).recordsTotal,0);
  const login=await call('account/login',{email:user.email,password:'synthetic-content-password'});
  assert.equal(login.account.userId,user.id);
  const preview=await call('local-transfer',{});
  assert.equal(preview.count,1);
  assert.equal((await call('state')).recordsTotal,0);
  const merge={choice:'merge',revision:preview.revision};
  assert.deepEqual(await call('local-transfer',merge),{copied:1,conflicts:0});
  assert.deepEqual(await call('local-transfer',merge),{copied:1,conflicts:0});
  assert.equal((await call('local-transfer',{})).count,0);
  const saved=await until(()=>call('state'),state=>state.recordsTotal===1);
  assert.equal(saved.records[0].text,note.text);
  assert.equal(saved.records[0].assets[0].sha256,digest(bytes));
  await call('account/logout',{});
  await call('account/local-archive',{create:true});
  assert.deepEqual(await call('local-notes/export'),exported);
});

test('split exports restore every original while a running Agent keeps its object identity',async()=>{
  const {noteVolumes}=await import('../web/note-volumes.mjs');
  const {importNotes,exportNotes}=await import('../local-workspace.mjs');
  const bytes=Buffer.alloc(256,7);
  const input={format:'tormie-local-notes-v1',notes:[1,2].map(i=>({
    id:randomUUID(),text:'Synthetic '+i,createdAt:new Date().toISOString(),tags:[],
    files:[{filename:'photo.png',mime_type:'image/png',base64:bytes.toString('base64'),sha256:digest(bytes)}]
  }))};
  const run={status:'running'},thread={id:randomUUID()};
  const store={data:{records:[],runs:[run],threads:[thread]},save(){}};
  const volumes=noteVolumes(input,1000);
  assert.equal(volumes.length,2);
  for(const volume of volumes)assert.equal(importNotes(store,volume).added,1);
  run.status='completed';thread.reply='Synthetic reply';
  assert.equal(store.data.runs[0].status,'completed');
  assert.equal(store.data.threads[0].reply,thread.reply);
  assert.deepEqual(exportNotes(store.data).notes.map(n=>n.files[0].base64),input.notes.map(n=>n.files[0].base64));
});

for(const engine of [chromium,webkit])test(engine.name()+' uses one Mac desktop across local capture, restart and account sign-in',async t=>{
  const {startHost,stopHost,user}=await localFixture(t);
  const browser=await engine.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1120,height:820}});
  page.setDefaultTimeout(10000);
  const errors=[],shared=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('request',req=>{if(new URL(req.url()).pathname.startsWith('/api/shared/'))shared.push(new URL(req.url()).pathname);});
  const shell=page.locator('#app.common-desktop-root');
  const editor=shell.getByRole('textbox',{name:'New record',exact:true});
  let mac=await startHost();
  const launch=async()=>{
    await page.goto(mac.url+'?native=1');
    await shell.locator('[data-desktop-capture][data-capture-ready]').waitFor({state:'attached'});
    assert.equal(await page.locator('#capture-slot,.mac-notes-heading,.local-agents').count(),0);
    assert.equal(await shell.locator('[data-note-cache]:visible').count(),0);
  };
  await launch();
  for(const route of ['conversation','library']){
    await shell.locator('[data-sidebar-item="'+route+'"]').click();
    await shell.locator('.local-chat-start [data-action="show-sign-in"]').waitFor();
    assert.equal(await shell.locator('[data-sidebar-item="'+route+'"][aria-current="page"]').count(),1);
  }
  await shell.locator('[data-sidebar-item="notes"]').click();
  await shell.locator('[data-capture-rest]').click();
  await editor.fill('Synthetic local only #device');
  await shell.locator('[data-desktop-capture] input[type=file]').first().setInputFiles({
    name:'synthetic.txt',mimeType:'text/plain',buffer:Buffer.from('synthetic attachment')
  });
  await shell.locator('[data-desktop-capture]').getByText('synthetic.txt',{exact:false}).first().waitFor();
  await editor.press('Meta+Enter');
  const saved=shell.locator('.note-card').filter({hasText:'Synthetic local only'});
  await saved.waitFor();
  const archive=await (await mac.request('local-notes/export')).json();
  assert.equal(archive.notes[0].files[0].sha256,digest(Buffer.from('synthetic attachment')));
  await saved.locator('[data-card-menu]').click();
  await page.locator('[data-card-action="edit"]').click();
  const edit=saved.locator('[data-inline-writing] [contenteditable=true]:visible').first();
  await edit.fill('Synthetic local edit #device');
  await shell.locator('[data-inline-save]').click();
  const edited=shell.locator('.note-card').filter({hasText:'Synthetic local edit'});
  await edited.waitFor();
  await shell.locator('[data-sidebar-item="calendar-page"]').click();
  await shell.locator('[data-desktop-calendar]').getByText(/Synthetic local edit/).first().waitFor();
  await shell.locator('[data-sidebar-item="notes"]').click();
  await shell.locator('[data-capture-rest]').click();
  await editor.fill('Synthetic unfinished draft');
  await shell.locator('.local-account [data-action="show-sign-in"]').click();
  await page.locator('.journal-login').waitFor();
  await page.locator('[data-action="open-local-archive"]').click();
  await edited.waitFor();
  assert.deepEqual(shared,[]);
  await page.goto('about:blank');
  await stopHost();mac=await startHost();
  await launch();
  await edited.waitFor();
  if(!await editor.isVisible())await shell.locator('[data-capture-rest]').click();
  await page.waitForFunction(()=>Array.from(document.querySelectorAll('[data-capture-editor] [contenteditable=true]')).some(el=>el.innerText.includes('Synthetic unfinished draft')));
  assert.deepEqual(shared,[]);
  await shell.locator('.local-account [data-action="show-sign-in"]').click();
  await page.locator('#auth-email').fill(user.email);
  await page.locator('#auth-password').fill('synthetic-content-password');
  await page.locator('#auth-password').press('Enter');
  await page.locator('dialog.local-transfer').getByRole('button',{name:'Keep separate'}).click();
  await shell.locator('#accountButton').waitFor();
  assert.equal((await mac.status()).userId,user.id);
  assert.equal(await edited.count(),0);
  assert.equal(await shell.getByText('Synthetic unfinished draft').count(),0);
  assert.deepEqual(errors,[]);
});


const savedKey=name=>JSON.stringify(['tormie-workspace-draft-v1','tormie-local://mac','local','desktop-capture-v1:'+name,'demo']);
async function prepareLegacyCapture(data,existing){
  const store=new LocalStore(data);
  if(existing) store.data.clientDrafts={[savedKey('main')]:{value:existing}};
  const account={status:'local_archive',workspaceKey:'demo',epoch:1,syncStatus:'local'};
  const api=new MacLifecycleAPI({root:data,account,getStore:()=>store});
  const draft={text:'Synthetic before upgrade  文字\nSecond line',envelope:{recipient_agent_ids:[],mentions:[],dispatch_mode:'none'}};
  await api.handle('POST','/api/lifecycle/prepare',{draft},{store,epoch:1,native:true});
  return draft;
}
test('a previous Mac update draft remains recoverable alongside newer writing',async t=>{
  const {data}=await localFixture(t);
  const current={text:'Newer synthetic words'};
  const previous=await prepareLegacyCapture(data,current);
  const reopened=new LocalStore(data,{archive:true});
  const drafts=new ClientDraftStore(reopened,{isCurrent:()=>true});
  assert.deepEqual(drafts.read(savedKey('main')),current);
  const others=drafts.keys().filter(key=>key!==savedKey('main'));
  assert.equal(others.length,1);
  assert.ok(JSON.parse(others[0])[3].startsWith('desktop-capture-v1:'));
  assert.equal(drafts.read(others[0]).text,previous.text);
  assert.deepEqual(drafts.read(others[0]).envelope,previous.envelope);
  assert.equal(drafts.read(others[0]).routingOverride,true);
  assert.equal(reopened.data.reinstallDraft,undefined);
  assert.equal(Object.keys(new LocalStore(data,{archive:true}).data.clientDrafts).length,2);
});
test('a local draft kept across an update opens in the shared editor once',async t=>{
  const {data,startHost,stopHost}=await localFixture(t);
  const draft=await prepareLegacyCapture(data);
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1120,height:820}});
  page.setDefaultTimeout(12000);
  const open=async()=>{
    const mac=await startHost();
    await page.goto(mac.url+'?native=1');
    const shell=page.locator('#app.common-desktop-root');
    await shell.locator('[data-desktop-capture][data-capture-ready]').waitFor({state:'attached'});
    const editor=shell.getByRole('textbox',{name:'New record',exact:true});
    if(!await editor.isVisible())await shell.locator('[data-capture-rest]').click();
    return editor;
  };
  const editor=await open();
  assert.equal(await editor.innerText(),draft.text);
  assert.equal(await page.locator('.note-card').count(),0);
  await editor.press('Meta+Enter');
  const saved=page.locator('.note-card').filter({hasText:'Synthetic before upgrade'});
  await saved.waitFor();
  await page.goto('about:blank');
  await stopHost();
  const reopened=await open();
  await saved.waitFor();
  assert.equal(await saved.count(),1);
  assert.equal((await reopened.innerText()).trim(),'');
});
