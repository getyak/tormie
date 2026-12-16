import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { chmodSync, copyFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import test from 'node:test';
import sharp from 'sharp';
import { webkit } from 'playwright';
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

test('Mac notes, exact original photos, saved Chat and queued attachment edits survive an offline restart', {timeout:60000}, async t=>{
  const root=mkdtempSync(join(tmpdir(),'tormie-local-content-'));
  const data=join(root,'mac'),vault=join(root,'vault');
  copyFileSync(new URL('./fixture-vault.mjs',import.meta.url),vault);chmodSync(vault,0o700);
  const app=createApplication({config:configuration({TORMIE_DATA_DIR:join(root,'service')}),startBackgroundWork:false});
  let offline=false,notesGate=null;
  const remote=createServer(async(req,res)=>{
    const path=new URL(req.url,'http://fixture');
    if(offline){res.writeHead(503,{'Content-Type':'application/json'}).end('{"error":{"code":"synthetic_offline"}}');return;}
    if(notesGate&&req.method==='GET'&&path.pathname==='/api/v1/records'&&path.searchParams.get('limit')==='50')await notesGate.promise;
    return app.handle(req,res);
  });
  remote.listen(0,'127.0.0.1');await once(remote,'listening');
  const origin='http://127.0.0.1:'+remote.address().port;
  const user=app.store.createUser('synthetic-content@example.test','synthetic-content-password');
  const session=app.store.issueSession(user.id);
  const service=(path,{body,method='GET',type='application/json'}={})=>fetch(origin+'/api/v1/'+path,{
    method,headers:{Authorization:'Bearer '+session.token,'X-Tormie-User-ID':user.id,'Content-Type':type,'Idempotency-Key':randomUUID()},
    ...(body===undefined?{}:{body:Buffer.isBuffer(body)?body:JSON.stringify(body)}),
  });
  const original=await sharp({create:{width:720,height:480,channels:3,background:'#8a8454'}}).png().toBuffer();
  const newPhoto=await sharp({create:{width:640,height:400,channels:3,background:'#567564'}}).png().toBuffer();
  const uploaded=await service('assets',{method:'POST',body:original,type:'image/png'});
  assert.equal(uploaded.status,201);
  const {asset}=await uploaded.json();
  const imageNote=app.store.createRecord(user.id,{text:'Synthetic photo already on another device',assets:[asset.id]},'media-original');
  const editedNote=app.store.createRecord(user.id,{text:'Synthetic note before editing',assets:[asset.id]},'offline-edit');
  const conversationResponse=await service('conversation');
  const conversation=(await conversationResponse.json()).conversation;
  const message=await service('messages',{method:'POST',body:{id:randomUUID(),conversation_id:conversation.id,text:'Synthetic history already delivered',request_ai:false}});
  assert.ok(message.ok);

  let child,browser;
  async function stopHost(){
    if(!child||child.exitCode!==null||child.signalCode!==null)return;
    const done=once(child,'exit');child.kill('SIGTERM');await done;
  }
  t.after(async()=>{
    notesGate?.resolve();
    await browser?.close();
    await stopHost();
    remote.closeAllConnections();
    await new Promise(resolve=>remote.close(resolve));
    await app.close();
    rmSync(root,{recursive:true,force:true});
  });
  async function startHost(){
    child=spawn(process.execPath,['apps/macos-prototype/server.mjs'],{env:{...process.env,
      PORT:'0',TORMIE_START_DEMO:'0',TORMIE_SERVICE_URL:origin,TORMIE_PROTO_DATA:data,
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
  let mac=await startHost();
  assert.equal((await mac.request('account/login',{method:'POST',body:{email:user.email,password:'synthetic-content-password'}})).status,200);
  const identity=await until(mac.status,value=>value.status==='signed_in'&&value.loaded>=2);
  assert.equal(identity.origin,origin);
  assert.equal(identity.userId,user.id);
  assert.equal((await mac.request('shared/conversation')).status,200);
  assert.equal((await mac.request('shared/conversations/'+conversation.id+'/context')).status,200);
  const conversationQuery='messages?conversation_id='+conversation.id+'&limit=50';
  assert.equal((await mac.request('shared/'+conversationQuery)).status,200);
  const getMedia=(assetID,record,version,size)=>mac.request('account/assets/'+assetID+(size?'/preview':'')+'?'+new URLSearchParams({
    workspace:identity.workspaceKey,record,version:String(version),...(size?{size:String(size)}:{})}));
  assert.equal((await getMedia(asset.id,imageNote.id,1,480)).status,200);
  assert.deepEqual(Buffer.from(await (await getMedia(asset.id,imageNote.id,1)).arrayBuffer()),original);
  const mediaDir=join(data,'accounts',digest(origin+'\n'+user.id),'owned-media-cache');
  await until(()=>{try{return readdirSync(mediaDir).some(name=>name.endsWith('-original'));}catch{return false;}},Boolean);

  notesGate=Promise.withResolvers();
  browser=await webkit.launch();
  const page=await browser.newPage({viewport:{width:1280,height:900}});
  await page.goto(mac.url);
  await page.getByText(imageNote.text,{exact:true}).waitFor();
  await page.getByText('On this Mac · cached notes only',{exact:true}).waitFor();
  notesGate.resolve();notesGate=null;

  offline=true;
  const localFile=randomUUID(),editReceipt=randomUUID(),updatedText='Synthetic local edit with a new photo';
  assert.equal((await mac.request('client-drafts/assets/'+localFile,{method:'PUT',body:newPhoto,headers:{'Content-Type':'image/png'}})).status,200);
  const editRequest={text:updatedText,expectedVersion:1,receipt:editReceipt,removed:[asset.id],
    files:[{key:randomUUID(),filename:'synthetic-attachment.png',type:'image/png',size:newPhoto.length,sha256:digest(newPhoto)}]};
  const editResponse=await mac.request('records/'+editedNote.id+'/queue-edit',{method:'POST',body:editRequest});
  assert.equal(editResponse.status,200);
  const queued=await editResponse.json();
  assert.equal(queued.queued,true);
  assert.equal(queued.record.text,editedNote.text);
  assert.equal(queued.record.pendingEdit.text,updatedText);
  assert.equal(app.store.getRecord(user.id,editedNote.id).record.version,1);
  assert.deepEqual(Buffer.from(await (await getMedia(localFile,editedNote.id,1)).arrayBuffer()),newPhoto);
  if(process.platform==='darwin'){
    const preview=await getMedia(localFile,editedNote.id,1,480);
    assert.equal(preview.status,200);
    assert.equal((await sharp(Buffer.from(await preview.arrayBuffer())).metadata()).width,480);
  }
  await stopHost();
  mac=await startHost();
  const restored=await until(mac.status,value=>value.status==='signed_in'&&!value.configurationLoading);
  assert.equal(restored.userId,user.id);
  assert.equal(restored.capabilities.desktop_application,true);
  const originals=await (await mac.request('records/local-original/'+editedNote.id+'?version=1')).json();
  assert.equal(originals.data.record.text,editedNote.text);
  assert.deepEqual(Buffer.from(await (await getMedia(asset.id,imageNote.id,1)).arrayBuffer()),original);
  assert.equal((await getMedia(asset.id,imageNote.id,1,480)).status,200);
  await page.goto(mac.url);
  await page.getByText(updatedText,{exact:true}).waitFor();
  await page.getByText(imageNote.text,{exact:true}).waitFor();
  const search=await (await mac.request('records/page?match=keywords&q='+encodeURIComponent('local edit'))).json();
  assert.deepEqual(search.records.map(record=>record.id),[editedNote.id]);
  const cachedChat=await (await mac.request('chat/local-head?'+new URLSearchParams({path:'/'+conversationQuery}))).json();
  assert.equal(cachedChat.data.messages.at(-1).text,'Synthetic history already delivered');
  await page.getByRole('button',{name:'Chat',exact:true}).first().click();
  await page.getByText('Synthetic history already delivered',{exact:true}).waitFor();
  const input=page.getByRole('textbox',{name:'Message',exact:true});
  const offlineWords='Synthetic local send before quitting';
  await input.fill(offlineWords);
  await page.getByRole('button',{name:'Send',exact:true}).click({timeout:4500});
  const waiting=page.locator('[data-pending-message-id]').filter({hasText:offlineWords});
  await waiting.waitFor({timeout:4500});
  await page.waitForFunction(()=>document.querySelector('textarea[name=message]')?.matches(':enabled'));
  const id=await waiting.getAttribute('data-pending-message-id');
  const silent=async()=>assert.doesNotMatch(await page.locator('.account-conversation').innerText(),
    /Loading conversation|Showing conversation saved|Couldn’t refresh|Sending…|Waiting to retry|Waiting for connection|Checking delivery|Retry delivery/);
  await silent();
  await page.goto('about:blank');
  await stopHost();
  mac=await startHost();
  await until(mac.status,value=>value.status==='signed_in'&&!value.configurationLoading);
  await page.goto(mac.url);
  await page.getByRole('button',{name:'Chat',exact:true}).first().click();
  await waiting.waitFor({timeout:4500});
  assert.equal(await waiting.getAttribute('data-pending-message-id'),id);
  await silent();

  offline=false;
  await page.evaluate(()=>window.dispatchEvent(new Event('online')));
  await page.locator('[data-message-id="'+id+'"]').waitFor({timeout:12000});
  assert.equal(await page.getByText(offlineWords,{exact:true}).count(),1);
  const synced=await (await service(conversationQuery)).json();
  assert.deepEqual(synced.messages.filter(m=>m.text===offlineWords).map(m=>m.id),[id]);
  await silent();
  app.store.updateRecord(user.id,imageNote.id,{text:'Synthetic peer edit picked up by timer',expected_version:1},'peer-change');
  const changed=await until(()=>app.store.getRecord(user.id,editedNote.id).record,value=>value.version===2);
  assert.equal(changed.text,updatedText);
  assert.deepEqual(changed.assets.map(item=>item.sha256),[digest(newPhoto)]);
  assert.equal(app.store.getRecordVersion(user.id,editedNote.id,1).record.assets[0].id,asset.id);
  await until(async()=>await (await mac.request('records/local-original/'+imageNote.id+'?version=2')).json(),value=>value.data?.record.text==='Synthetic peer edit picked up by timer');
  const uploadedOriginal=await getMedia(changed.assets[0].id,editedNote.id,2);
  assert.deepEqual(Buffer.from(await uploadedOriginal.arrayBuffer()),newPhoto);
});
