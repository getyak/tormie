import {grantSyntheticProcessing} from '../helpers/privacy.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createServer} from 'node:http';
import {createApplication} from '../../server/http.mjs';
import {configuration} from '../../server/config.mjs';

test('actual service deletes atomically with version/receipt ownership guards and keeps revisions and citations',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'tormie-delete-'));const app=createApplication({config:configuration({TORMIE_DATA_DIR:directory})}),server=createServer(app.handle);await new Promise(r=>server.listen(0,'127.0.0.1',r));
 t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));await app.close();rmSync(directory,{recursive:true,force:true});});
 const user=app.store.createUser('synthetic-delete@example.test','synthetic-pass');const other=app.store.createUser('synthetic-other@example.test','synthetic-pass');
 const root='http://127.0.0.1:'+server.address().port+'/api/v1';const login=await (await fetch(root+'/auth/email/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:user.email,password:'synthetic-pass',client:'native'})})).json();
 const record=app.store.createRecord(user.id,{text:'  Original synthetic\n'},'create');const cited=app.store.createMessage(user.id,{text:'Cited synthetic',sources:[{record_id:record.id,version:1}]},'citation');
 const remove=(body,key='delete-stable')=>fetch(root+'/records/'+record.id,{method:'DELETE',headers:{authorization:'Bearer '+login.access_token,'x-tormie-user-id':user.id,'content-type':'application/json','idempotency-key':key},body:JSON.stringify(body)});
 const readonly=app.store.issueSession(user.id,{kind:'api',scopes:['records:read']});
 const forbidden=await fetch(root+'/records/'+record.id,{method:'DELETE',headers:{authorization:'Bearer '+readonly.token,'x-tormie-user-id':user.id,'content-type':'application/json','idempotency-key':'forbidden'},body:JSON.stringify({expected_version:1})});assert.equal(forbidden.status,403);
 assert.equal((await remove({expected_version:1},'')).status,400);
 const before=app.store.sync(user.id,'0').changes.length;
 assert.equal((await remove({expected_version:2})).status,409);assert.equal(app.store.sync(user.id,'0').changes.length,before);
 assert.throws(()=>app.store.deleteRecord(other.id,record.id,{expected_version:1},'other'),{status:404});
 app.store.db.prepare("INSERT INTO runs(id,user_id,kind,input,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?)").run('synthetic-run',user.id,'feedback',JSON.stringify({sources:[{record_id:record.id,version:1}]}),'awaiting_approval','2026-01-01','2026-01-01');
 assert.equal((await remove({expected_version:1})).status,409);assert.equal(app.store.getRecord(user.id,record.id).record.version,1);
 app.store.db.prepare("UPDATE runs SET status='cancelled' WHERE id=?").run('synthetic-run');
 const response=await remove({expected_version:1});assert.equal(response.status,200);assert.equal((await response.json()).deleted,true);
 assert.equal((await remove({expected_version:1})).status,200);assert.equal((await remove({expected_version:2})).status,409);
 const optional=app.store.createRecord(user.id,{text:'Synthetic legacy client'},'legacy-create');assert.equal(app.store.deleteRecord(user.id,optional.id,{},'legacy-delete').deleted,true);
 assert.throws(()=>app.store.getRecord(user.id,record.id),{status:404});assert.equal(app.store.db.prepare('SELECT count(*) AS n FROM revisions WHERE record_id=?').get(record.id).n,1);
 assert.equal(app.store.db.prepare('SELECT sources FROM messages WHERE id=?').get(cited.id).sources,JSON.stringify(cited.sources));assert.equal(app.store.sync(user.id,'0').changes.at(-1).operation,'delete');
});

test('T-10 interactive deletion of the observed shared job reaches both clients and preserves the original', { timeout: 15000 }, async t => {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-delete-job-'));
  let enter, release;
  const entered = new Promise(resolve => { enter = resolve; });
  const late = new Promise(resolve => { release = resolve; });
  const app = createApplication({
    config: configuration({ TORMIE_DATA_DIR: directory, TORMIE_TRANSCRIPTION_PROVIDER: 'doubao',
      DOUBAO_ASR_APP_ID: 'synthetic', DOUBAO_ASR_ACCESS_TOKEN: 'synthetic' }),
    fetchImpl: async () => {
      enter(); await late;
      return Response.json({ result: { text: 'Synthetic provider reply after deletion.' } },
        { headers: { 'X-Api-Status-Code': '20000000' } });
    },
  });
  const server = createServer(app.handle);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    release(); server.closeAllConnections();
    await new Promise(resolve => server.close(resolve)); await app.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const user = app.store.createUser('synthetic-shared-delete@example.test', 'synthetic-pass');
  const phone = app.store.issueSession(user.id), peer = app.store.issueSession(user.id);
  const api = app.store.issueSession(user.id, { kind: 'api', scopes: ['records:read', 'records:write', 'agent:run'] });
  grantSyntheticProcessing(app, user);
  const root = 'http://127.0.0.1:' + server.address().port + '/api/v1';
  const send = (actor, path, method = 'GET', body, key = 'read') => fetch(root + path, {
    method, headers: { Authorization: 'Bearer ' + actor.token, 'X-Tormie-User-ID': user.id,
      'Content-Type': Buffer.isBuffer(body) ? 'audio/wav' : 'application/json', 'Idempotency-Key': key },
    body: Buffer.isBuffer(body) ? body : JSON.stringify(body),
  });
  const bytes = Buffer.alloc(64); bytes.write('RIFF'); bytes.write('WAVE', 8);
  const asset = (await (await send(phone, '/assets', 'POST', bytes, 'audio')).json()).asset;
  const record = app.store.createRecord(user.id, { kind: 'audio', text: 'Synthetic caption', assets: [asset] }, 'note');
  const path = '/records/' + record.id;
  const started = await send(peer, path + '/transcription', 'POST', { expected_version: 1, asset_id: asset.id }, 'asr');
  assert.equal(started.status, 202);
  const { job } = await started.json();
  app.voiceJobs.start();
  await entered;
  const visible = await (await send(phone, path)).json();
  assert.equal(visible.record.voice_processing.id, job.id);
  const removal = { expected_version: 1, cancel_voice_job_id: job.id };
  assert.equal((await send(api, path, 'DELETE', removal, 'api')).status, 403);
  assert.equal((await send(phone, path, 'DELETE', { expected_version: 1 }, 'plain')).status, 409);
  const deleted = await send(phone, path, 'DELETE', removal, 'exact');
  assert.equal(deleted.status, 200);
  const receipt = await deleted.json();
  assert.equal((await send(peer, path)).status, 404);
  assert.equal((await send(peer, path + '/transcription')).status, 404);
  const restored = await send(peer, path + '/restore', 'POST', { expected_deleted_at: receipt.deleted_at }, 'undo');
  assert.equal(restored.status, 200);
  release();
  for (let i = 0; i < 150 && app.voiceJobs.running; i++) await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(app.voiceJobs.running, false);
  const readback = await (await send(phone, path)).json();
  assert.equal(readback.record.version, 1);
  assert.equal(readback.record.text, 'Synthetic caption');
  assert.equal(readback.record.assets[0].sha256, asset.sha256);
  assert.equal(readback.record.voice_processing, undefined);
  assert.equal(readback.versions.length, 1);
});

test('deletion waits for record-scoped transcription and completed deletion blocks later provider dispatch',{timeout:15000},async t=>{
 const directory=mkdtempSync(join(tmpdir(),'tormie-delete-asr-'));
 let enter,finish,calls=0,failProvider=false;
 const entered=new Promise(resolve=>{enter=resolve;}),gate=new Promise(resolve=>{finish=resolve;});
 const app=createApplication({config:configuration({TORMIE_DATA_DIR:directory,TORMIE_TRANSCRIPTION_PROVIDER:'doubao',DOUBAO_ASR_APP_ID:'synthetic',DOUBAO_ASR_ACCESS_TOKEN:'synthetic'}),fetchImpl:async()=>{calls++;enter();await gate;return failProvider?new Response('',{status:503}):Response.json({result:{text:'Synthetic recognized words'}},{headers:{'X-Api-Status-Code':'20000000'}});}}),server=createServer(app.handle);
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{finish();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await app.close();rmSync(directory,{recursive:true,force:true});});
 const user=app.store.createUser('synthetic-asr-delete@example.test','synthetic-pass'),session=app.store.issueSession(user.id),origin='http://127.0.0.1:'+server.address().port+'/api/v1';
 grantSyntheticProcessing(app,user);
 const send=(path,method,body,key)=>fetch(origin+path,{method,headers:{Authorization:'Bearer '+session.token,'X-Tormie-User-ID':user.id,'Content-Type':Buffer.isBuffer(body)?'audio/wav':'application/json','Idempotency-Key':key},body:Buffer.isBuffer(body)?body:JSON.stringify(body)});
 const wave=Buffer.alloc(64);wave.write('RIFF');wave.write('WAVE',8);
 const asset=(await (await send('/assets','POST',wave,'asr-asset')).json()).asset;
 const record=app.store.createRecord(user.id,{kind:'audio',text:'',assets:[asset]},'asr-record');
 const transcribing=send('/records/'+record.id+'/transcript','POST',{expected_version:1},'asr-request');
 await Promise.race([entered,transcribing.then(()=>{throw new Error('Synthetic recognition did not begin');})]);
 const refused=await send('/records/'+record.id,'DELETE',{expected_version:1},'asr-delete');assert.equal(refused.status,409);assert.equal((await refused.json()).error.code,'record_busy');
 assert.equal(app.store.getRecord(user.id,record.id).record.version,1);finish();
 const recognized=await transcribing;assert.equal(recognized.status,200);assert.equal((await recognized.json()).record.version,2);
 assert.equal((await send('/records/'+record.id,'DELETE',{expected_version:2},'asr-delete-after')).status,200);
 const blocked=await send('/records/'+record.id+'/transcript','POST',{expected_version:2},'asr-after-delete');assert.equal(blocked.status,404);assert.equal(calls,1);
 const failing=app.store.createRecord(user.id,{kind:'audio',text:'',assets:[asset]},'failed-asr-record');failProvider=true;
 assert.equal((await send('/records/'+failing.id+'/transcript','POST',{expected_version:1},'failing-asr')).status,502);
 assert.equal((await send('/records/'+failing.id,'DELETE',{expected_version:1},'delete-after-failed-asr')).status,200,'A failed provider must release the record-scoped lock');
});
