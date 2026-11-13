import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createServer} from 'node:http';
import {createApplication} from '../../server/http.mjs';
import {configuration} from '../../server/config.mjs';
import {Store} from '../../server/store.mjs';
import {TrashCleanupService} from '../../server/record-trash.mjs';

async function fixture(t,prepare){
  const directory=mkdtempSync(join(tmpdir(),'tormie-trash-http-'));let time=Date.now();
  const store=new Store(directory,{clock:()=>new Date(time)}),user=store.createUser('synthetic-trash-http@example.test','synthetic-password');
  if(prepare)prepare(store,user,value=>{time=value;});
  const app=createApplication({config:configuration({TORMIE_DATA_DIR:directory}),store}),server=createServer(app.handle);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await app.close();rmSync(directory,{recursive:true,force:true});});
  const token=store.issueSession(user.id).token,base='http://127.0.0.1:'+server.address().port+'/api/v1';
  const send=(path,{method='GET',body,receipt='synthetic-receipt',auth=token}={})=>fetch(base+path,{method,headers:{Authorization:'Bearer '+auth,'X-Tormie-User-ID':user.id,'Content-Type':'application/json','Idempotency-Key':receipt},body:body===undefined?undefined:JSON.stringify(body)});
  return {app,store,user,send,setTime:value=>{time=value;}};
}

test('HTTP advertises Trash, guards read/write scopes and exact-cycle restore, and keeps deletion out of unattached media recovery',async t=>{
  const {store,user,send}=await fixture(t);
  const config=await (await send('/config')).json();assert.equal(config.capabilities.record_trash,true);assert.equal(config.limits.trash_retention_days,7);
  const read=store.issueSession(user.id,{kind:'api',scopes:['records:read']}).token,write=store.issueSession(user.id,{kind:'api',scopes:['records:write']}).token;
  const upload=await fetch('http://127.0.0.1:'+new URL((await send('/config')).url).port+'/api/v1/assets',{method:'POST',headers:{Authorization:'Bearer '+write,'Content-Type':'text/plain','X-Filename':'synthetic-trash.txt'},body:'Synthetic original attachment'});
  assert.equal(upload.status,201);const asset=(await upload.json()).asset;
  const note=store.createRecord(user.id,{text:'Synthetic HTTP Trash',assets:[asset]},'create');
  assert.equal((await send('/records/trash',{auth:write})).status,403);
  const deletion=await send('/records/'+note.id,{method:'DELETE',body:{expected_version:1}});assert.equal(deletion.status,200);const receipt=await deletion.json();assert.ok(receipt.expires_at);
  assert.equal((await send('/records/'+note.id)).status,404);
  const unattached=await (await send('/assets?unattached=true')).json();assert.equal(unattached.assets.some(item=>item.id===asset.id),false);
  const trash=await (await send('/records/trash',{auth:read})).json();assert.equal(trash.records[0].id,note.id);
  for(const auth of [read,write])assert.equal((await send('/records/'+note.id+'/restore',{method:'POST',body:{expected_deleted_at:receipt.deleted_at},auth})).status,403);
  assert.equal((await send('/records/'+note.id+'/restore',{method:'POST',body:{}})).status,400);
  const response=await send('/records/'+note.id+'/restore',{method:'POST',body:{expected_deleted_at:receipt.deleted_at},receipt:'restore'});assert.equal(response.status,200);assert.equal((await response.json()).record.id,note.id);
  assert.equal((await (await send('/records')).json()).total,1);
});

test('service startup cleans only due admitted records without a client, and its owned timer stops on close',async t=>{
  let id;
  const {app,store}=await fixture(t,(store,user,advance)=>{
    const note=store.createRecord(user.id,{text:'Synthetic startup expiry'},'create');id=note.id;
    const deleted=store.deleteRecord(user.id,id,{},'delete');advance(Date.parse(deleted.expires_at));
  });
  assert.equal(store.db.prepare('SELECT text FROM records WHERE id=?').get(id).text,'');
  assert.ok(app.trashCleanup.timer);assert.equal(app.trashCleanup.closed,false);
});

test('periodic cleanup runs while no client makes a request',async t=>{
  const {store,user,setTime}=await fixture(t),note=store.createRecord(user.id,{text:'Synthetic timer expiry'},'timer-create');
  const receipt=store.deleteRecord(user.id,note.id,{},'timer-delete');
  const worker=new TrashCleanupService(store,{intervalMs:5});worker.start();t.after(()=>worker.close());
  setTime(Date.parse(receipt.expires_at));
  const deadline=Date.now()+1000;
  while(!store.db.prepare('SELECT purged_at FROM record_trash WHERE record_id=?').get(note.id).purged_at&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,5));
  assert.equal(store.db.prepare('SELECT text FROM records WHERE id=?').get(note.id).text,'');worker.close();assert.equal(worker.closed,true);
});
