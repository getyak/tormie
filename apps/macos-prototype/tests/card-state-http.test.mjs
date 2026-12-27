import {localArchive} from './helpers/local-archive.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync,rmSync,copyFileSync,chmodSync,readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash,randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { createApplication } from '../../../server/http.mjs';
import { configuration } from '../../../server/config.mjs';
import { LocalStore } from '../local-store.mjs';

const pause=ms=>new Promise(r=>setTimeout(r,ms));
test('real helper card endpoints preserve exact sources, pin all paging, safe shared deletion and workspace isolation',{timeout:60000},async t=>{
 const directory=mkdtempSync(join(tmpdir(),'tormie-card-http-'));const app=createApplication({config:configuration({TORMIE_DATA_DIR:join(directory,'service')})});let loseDeleteResponse=false,oldService=false,holdSync=false,omitMutationSeq=false,holdCapture=false;
 const uploadStarted=Promise.withResolvers(),uploadReleased=Promise.withResolvers();t.after(uploadReleased.resolve);
 const service=createServer(async(req,res)=>{
  if(holdCapture&&req.method==='POST'&&req.url==='/api/v1/records'){uploadStarted.resolve();await uploadReleased.promise;}
  if(holdSync&&req.url.startsWith('/api/v1/sync?')){res.writeHead(503,{'content-type':'application/json'});res.end(JSON.stringify({error:{code:'synthetic_offline'}}));return;}
  if(oldService&&req.url==='/api/v1/config'){res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({auth:{providers:{email:true}},capabilities:{}}));return;}
  if(loseDeleteResponse&&req.method==='DELETE'){loseDeleteResponse=false;holdSync=true;res.end=()=>res.destroy();}
  if(omitMutationSeq&&(req.method==='DELETE'||req.url.endsWith('/restore'))){const end=res.end.bind(res);res.end=(bytes,...args)=>{try{const body=JSON.parse(bytes);delete body.sync_seq;bytes=JSON.stringify(body);}catch{}return end(bytes,...args);};}
  return app.handle(req,res);
 });await new Promise(r=>service.listen(0,'127.0.0.1',r));
 const user=app.store.createUser('synthetic-card@example.test','synthetic-pass');const record=app.store.createRecord(user.id,{text:'  Shared original #books\n',meta:{source:'synthetic-test'}},'shared-create');app.store.updateRecord(user.id,record.id,{text:'Shared latest #books',expected_version:1},'shared-edit');
 const local=new LocalStore(join(directory,'data'));local.data.records=Array.from({length:145},(_,i)=>({id:randomUUID(),text:'Synthetic card '+i+' #books',version:1,versions:[],synthetic:true,createdAt:new Date(2000000000000-i*1000).toISOString()}));local.data.records.at(-1).tags=['#Travel Notes/Tormie'];local.data.records[0].text+=' #ImportedOnly';local.data.records[0].tags=['#books'];local.data.records[0].meta={source:'flomo'};local.save();const first=local.data.records[0],last=local.data.records.at(-1);
 const fake=join(directory,'pi'),vault=join(directory,'vault');for(const [name,path] of [['fake-pi.mjs',fake],['fixture-vault.mjs',vault]]){copyFileSync(new URL('./'+name,import.meta.url),path);chmodSync(path,0o700);}
 const child=spawn(process.execPath,['apps/macos-prototype/server.mjs'],{env:{...process.env,PORT:'0',TORMIE_PROTO_DATA:localArchive(join(directory,'data')),TORMIE_PI_BIN:fake,TORMIE_KEYCHAIN_HELPER:vault,TORMIE_FIXTURE_VAULT:join(directory,'vault.json'),TORMIE_SERVICE_URL:'http://127.0.0.1:'+service.address().port},stdio:['ignore','pipe','pipe']});
 t.after(async()=>{child.kill('SIGTERM');await Promise.race([once(child,'exit'),pause(4500)]);service.closeAllConnections();await new Promise(r=>service.close(r));await app.close();rmSync(directory,{recursive:true,force:true});});
 const ready=await new Promise((resolve,reject)=>{let out='';child.stdout.on('data',bytes=>{out+=bytes;for(const line of out.split('\n'))try{const value=JSON.parse(line);if(value.ready)resolve(value);}catch{}});child.once('error',reject);});
 const home=await fetch(ready.url),cookie=home.headers.get('set-cookie').split(';')[0];let account;
 const status=async()=>{account=(await (await fetch(ready.url+'/api/account/status',{headers:{cookie}})).json()).account;return account;};await status();
 const request=async(path,method='GET',body,owner=account,headers={})=>{const response=await fetch(ready.url+path,{method,headers:{cookie,Origin:ready.url,'Content-Type':'application/json','X-Tormie-Prototype':'1','X-Tormie-Workspace':owner.workspaceKey,'X-Tormie-Epoch':String(owner.generation),...headers},...(body?{body:JSON.stringify(body)}:{})});return {status:response.status,value:await response.json()};};
 const pin=await request('/api/records/'+last.id+'/pin','PUT',{pinned:true,expectedVersion:1});assert.equal(pin.status,200);assert.equal(pin.value.state.records[0].id,last.id);assert.equal(pin.value.pinned,true);
 const page=await request('/api/records/page');assert.equal(page.value.records[0].id,last.id);assert.equal(page.value.records[0].pinned,true);

 const expectedOldest=[last,...local.data.records.slice(0,-1).reverse()];
 const oldest=[];for(const offset of [0,60,120]){const result=await request('/api/records/page?'+new URLSearchParams({sort:'oldest',offset:String(offset)}));assert.equal(result.value.sort_scope,'oldest');assert.equal(result.value.total,145);oldest.push(...result.value.records);}
 assert.deepEqual(oldest.map(note=>note.id),expectedOldest.map(note=>note.id));
 const searchOldest=[];for(const offset of [0,60,120]){const result=await request('/api/records/search?'+new URLSearchParams({q:'Synthetic card',sort:'oldest',offset:String(offset),revision:String(page.value.revision)}));assert.equal(result.status,200);assert.equal(result.value.sort_scope,'oldest');searchOldest.push(...result.value.records);}
 assert.deepEqual(searchOldest.map(note=>note.id),[...local.data.records].reverse().map(note=>note.id));
 assert.equal((await request('/api/records/page?sort=sideways')).status,400);
 const dateBefore=new Date(Date.parse(first.createdAt)+1000).toISOString();
 const dated=await request('/api/records/page?'+new URLSearchParams({captured_from:first.createdAt,captured_before:dateBefore,q:'Synthetic card',tag:'#books'}));
 assert.equal(dated.status,200);assert.deepEqual(dated.value.records.map(note=>note.id),[first.id]);
 assert.deepEqual(dated.value.capture_scope,{from:first.createdAt,before:dateBefore});
 assert.equal((await request('/api/records/page?captured_from=invalid')).status,400);
 assert.equal((await request('/api/records/page?captured_from=2026-02-30T00%3A00%3A00Z')).status,400);
 assert.equal((await request('/api/records/search?captured_before=2026-04-31T00%3A00%3A00Z')).status,400);
 const tagged=await request('/api/records/page?tag='+encodeURIComponent('#Travel Notes'));
 assert.equal(tagged.status,200);
 assert.deepEqual(tagged.value.records.map(note=>note.id),[last.id]);
 const imported=await request('/api/records/page?tag='+encodeURIComponent('#ImportedOnly'));
 assert.equal(imported.status,200);
 assert.deepEqual(imported.value.records,[]);
 const view=await request('/api/records/view','POST',{query:'Synthetic',searchLimit:145,earlierLimit:65,selectedId:last.id});assert.equal(view.value.records[0].id,last.id);assert.equal(view.value.selected.pinned,true);assert.deepEqual(view.value.earlier.map(x=>x.id),view.value.records.slice(80).map(x=>x.id));
 const exact=await request('/api/records/'+last.id+'/card?version=1');assert.equal(exact.value.record.text,last.text);assert.equal(exact.value.canDeleteFromAccount,true);
 assert.equal((await request('/api/records/'+last.id+'/card?version=2')).status,404);
 const related=await request('/api/records/'+last.id+'/related?version=1');assert.equal(related.value.cached,true);assert.equal(related.value.method,'tags-and-words');assert.equal(related.value.records.length,12);
 assert.equal((await request('/api/records/'+first.id,'DELETE',{expectedVersion:2,receipt:'wrong-version'})).status,409);assert.equal((await request('/api/records/'+first.id,'DELETE',{expectedVersion:1})).status,400);
 // A reopened local editor has no signed-in account owner. Its persisted
 // text and media still belong to the original until explicitly discarded.
 assert.equal(account.workspaceKey,'demo');
 const localDraftKey=suffix=>JSON.stringify(['tormie-workspace-draft-v1','tormie-local://mac','local','account-record-edit:'+first.id+suffix,'demo']);
 const draftEndpoint=suffix=>'/api/client-drafts?key='+encodeURIComponent(localDraftKey(suffix));
 for(const [suffix,value] of [['',{text:'Synthetic unsent local correction',expectedVersion:1}],[':media',{attachments:[{id:randomUUID()}]}]]){
  assert.equal((await request(draftEndpoint(suffix),'PUT',{value})).status,200);
  const conflict=await request('/api/records/'+first.id,'DELETE',{expectedVersion:1,receipt:'occupied-local'+suffix});
  assert.equal(conflict.status,409,'A local edit blocks deletion of its original');
  assert.deepEqual((await request(draftEndpoint(suffix))).value.value,value);
  assert.equal((await request(draftEndpoint(suffix),'DELETE')).status,200);
 }
 const localLease=(await request(draftEndpoint(''))).value.retention;
 const deleted=await request('/api/records/'+first.id,'DELETE',{expectedVersion:1,receipt:'demo-delete'});assert.equal(deleted.status,200);assert.equal(deleted.value.deleted,true);assert.equal((await request('/api/records/'+first.id,'DELETE',{expectedVersion:1,receipt:'demo-delete'})).status,200);assert.equal((await request('/api/records/'+first.id+'/card?version=1')).status,404);
 const lateLocal={text:'Late local edit',expectedVersion:1};
 assert.equal((await request(draftEndpoint(''),'PUT',{value:lateLocal})).status,409);
 assert.equal((await request('/api/client-drafts/retained','PUT',{key:localDraftKey(''),value:lateLocal},account,{'X-Tormie-Draft-Retention':localLease})).status,409);
 const demoTrash=await request('/api/records/trash?limit=60');assert.equal(demoTrash.value.records[0].id,first.id);assert.equal(Date.parse(deleted.value.expires_at)-Date.parse(deleted.value.deleted_at),7*86400000);
 const demoRestore=await request('/api/records/'+first.id+'/restore','POST',{expected_deleted_at:deleted.value.deleted_at,receipt:'demo-restore'});assert.equal(demoRestore.status,200);assert.equal(demoRestore.value.record.text,first.text);assert.equal((await request('/api/records/'+first.id,'DELETE',{expectedVersion:1,receipt:'demo-delete'})).status,409);
 const captureInput={text:'Synthetic durable capture',receipt:'durable-capture-replay',reception:'none'},captured=await request('/api/records','POST',captureInput);assert.equal(captured.status,200);const captureID=captured.value.recordId;
 const captureDeletion=await request('/api/records/'+captureID,'DELETE',{expectedVersion:1,receipt:'delete-durable-capture'});assert.equal(captureDeletion.status,200);assert.equal((await request('/api/records','POST',captureInput)).value.code,'capture_deleted');assert.equal((await request('/api/records','POST',{...captureInput,text:'Different input'})).status,409);assert.equal((await request('/api/state')).value.records.filter(item=>item.text===captureInput.text).length,0);
 const oldOwner=account;assert.equal((await request('/api/account/login','POST',{email:user.email,password:'synthetic-pass'})).status,200);await status();
 for(let i=0;i<100;i++){const state=await request('/api/state');if(state.value.account.syncStatus==='synced')break;await pause(20);}
 assert.equal((await request('/api/records/'+last.id+'/pin','PUT',{pinned:false,expectedVersion:1},oldOwner)).status,409);
 const shared=await request('/api/records/'+record.id+'/card?version=1');assert.equal(shared.status,200);assert.equal(shared.value.record.text,record.text);assert.equal(shared.value.record.version,1);assert.equal(shared.value.latestVersion,2);assert.equal(shared.value.canDeleteFromAccount,true);assert.deepEqual(shared.value.record.meta,record.meta);assert.equal(shared.value.pinned,false);
 const captureLocation={latitude:37.12345,longitude:-122.12345,horizontal_accuracy_meters:100,
  captured_at:'2026-12-07T08:00:00.000Z',precision:'reduced',source:'device_one_shot'};
 const writingRecordID=randomUUID(),discussion=app.agents.contexts.writing(user.id,writingRecordID);
 const sharedCapture={writingRecordID,text:'Synthetic account capture receipt',receipt:'account-durable-capture',reception:'none',captureLocation};
 const invalidCapture=await request('/api/records?receipt=local','POST',{...sharedCapture,captureLocation:{...captureLocation,latitude:91}});
 assert.equal(invalidCapture.status,400);
 holdCapture=true;
 const sharedCreated=await request('/api/records?receipt=local','POST',sharedCapture);
 assert.equal(sharedCreated.status,200);
 assert.equal(sharedCreated.value.state,undefined);
 const sharedCaptureID=sharedCreated.value.recordId;
 assert.equal(sharedCaptureID,writingRecordID);
 assert.equal((await request('/api/records?receipt=local','POST',{...sharedCapture,writingRecordID:randomUUID()})).status,409);
 assert.deepEqual([sharedCreated.value.record.id,sharedCreated.value.record.text,sharedCreated.value.record.syncState],[sharedCaptureID,sharedCapture.text,'pending']);
 assert.deepEqual(sharedCreated.value.record.meta.capture_context.location,captureLocation);
 await uploadStarted.promise;
 const typedPlace={place_text:'测试路 87 号，二楼'};
 const secondCapture={text:'Synthetic note during a held upload',receipt:'second-durable-capture',reception:'none',captureContext:typedPlace};
 const secondCreated=await request('/api/records?receipt=local','POST',secondCapture);
 assert.equal(secondCreated.status,200);
 assert.equal(secondCreated.value.record.syncState,'pending');
 assert.deepEqual(secondCreated.value.record.meta.capture_context,typedPlace);
 const selectedPlace={id:'osm:N999777',label:'合成广场',latitude:1.3,longitude:103.8,precision:'place',
  detail:'Singapore',category:'square',aliases:['Synthetic Plaza']};
 const thirdCapture={text:'Synthetic note with a map result',receipt:'selected-durable-capture',reception:'none',
  captureContext:{selected_place:selectedPlace}};
 const thirdCreated=await request('/api/records?receipt=local','POST',thirdCapture);
 assert.equal(thirdCreated.status,200);
 assert.equal(thirdCreated.value.record.syncState,'pending');
 assert.deepEqual(thirdCreated.value.record.meta.capture_context.selected_place,selectedPlace);
 assert.equal((await request('/api/records?receipt=local','POST',thirdCapture)).value.recordId,thirdCreated.value.recordId);
 assert.equal((await request('/api/records?receipt=local','POST',{...thirdCapture,
  captureContext:{selected_place:{...selectedPlace,id:'osm:N999778'}}})).status,409);
 assert.equal((await request('/api/records?receipt=local','POST',sharedCapture)).value.recordId,sharedCaptureID);
 assert.equal((await request('/api/records?receipt=local','POST',{...sharedCapture,captureLocation:{...captureLocation,latitude:38}})).status,409);
 const cacheKey=createHash('sha256').update(account.origin+'\n'+user.id).digest('hex');
 const disk=JSON.parse(readFileSync(join(directory,'data','accounts',cacheKey,'workspace.json'),'utf8'));
 assert.deepEqual(disk.outbox.map(item=>item.payload.text),[sharedCapture.text,secondCapture.text,thirdCapture.text]);
 assert.deepEqual(disk.outbox[0].payload.meta.capture_context.location,captureLocation);
 assert.deepEqual(disk.outbox[1].payload.meta.capture_context,typedPlace);
 assert.deepEqual(disk.outbox[2].payload.meta.capture_context.selected_place,selectedPlace);
 holdCapture=false;uploadReleased.resolve();
 const expectedSynced=new Set([sharedCaptureID,secondCreated.value.recordId,thirdCreated.value.recordId]);
 for(let i=0;i<240&&expectedSynced.size;i++){
  const state=await request('/api/state');
  for(const item of state.value.records)if(item.syncState==='synced')expectedSynced.delete(item.id);
  if(expectedSynced.size)await pause(25);
 }
 assert.equal(expectedSynced.size,0,'local receipts sync in the background');
 assert.equal(app.store.cardContexts.get(user.id,discussion.id).anchor.record_id,sharedCaptureID);
 assert.deepEqual(app.store.getRecord(user.id,sharedCaptureID).record.meta.capture_context.location,captureLocation);
 assert.deepEqual(app.store.getRecord(user.id,secondCreated.value.recordId).record.meta.capture_context,typedPlace);
 const mapped=await request('/api/shared/places?record_id='+thirdCreated.value.recordId);
 assert.equal(mapped.value.places[0].id,selectedPlace.id);
 assert.equal(mapped.value.places[0].notes[0].role,'captured');
 assert.equal((await request('/api/records','POST',sharedCapture)).value.recordId,sharedCaptureID,'a synced replay retains its original UUID');app.store.deleteRecord(user.id,sharedCaptureID,{expected_version:1},'external-delete-capture');await request('/api/account/sync','POST',{});
 for(let i=0;i<100;i++){if(!(await request('/api/state')).value.records.some(item=>item.id===sharedCaptureID))break;await pause(25);}
 const replayedCapture=await request('/api/records','POST',sharedCapture);assert.equal(replayedCapture.status,409);assert.equal(replayedCapture.value.code,'capture_deleted');assert.equal((await request('/api/state')).value.records.some(item=>item.text===sharedCapture.text),false);
 const draftRecord=app.store.createRecord(user.id,{text:'Synthetic source with separate unsent edit'},'draft-protection-source');
 assert.equal((await request('/api/records/'+draftRecord.id+'/card?version=1')).status,200);
 const draftKey=JSON.stringify(['tormie-workspace-draft-v1',account.origin,user.id.toLowerCase(),'account-record-edit:'+draftRecord.id,account.workspaceKey]);
 const draftPath='/api/client-drafts?key='+encodeURIComponent(draftKey),editDraft={text:'Unsent distinct synthetic edit',expectedVersion:1,key:'synthetic-edit-retry'};
 assert.equal((await request(draftPath,'PUT',{value:editDraft})).status,200);
 const guardedDelete=await request('/api/records/'+draftRecord.id,'DELETE',{expectedVersion:1,receipt:'draft-protected-delete'});assert.equal(guardedDelete.status,409);assert.match(guardedDelete.value.error,/save or discard.*edit draft/i);
 assert.equal((await request('/api/shared/records/'+draftRecord.id,'DELETE',{expected_version:1},account,{'Idempotency-Key':'draft-protected-proxy-delete'})).status,409);
 assert.deepEqual((await request(draftPath)).value.value,editDraft);assert.equal(app.store.getRecord(user.id,draftRecord.id).record.text,draftRecord.text);
 assert.equal((await request(draftPath,'DELETE')).status,200);
 assert.equal((await request('/api/records/'+draftRecord.id,'DELETE',{expectedVersion:1,receipt:'draft-protected-delete'})).status,200,'Discarding the retained edit explicitly permits deletion');
 app.store.updateRecord(user.id,record.id,{text:'Newer device original',expected_version:2},'other-device-edit');
 assert.equal((await request('/api/records/'+record.id,'DELETE',{expectedVersion:2,receipt:'shared-delete-conflict'})).status,409);assert.equal(app.store.getRecord(user.id,record.id).record.version,3);
 await request('/api/account/sync','POST',{});for(let i=0;i<100;i++){const state=await request('/api/state');if(state.value.records.find(x=>x.id===record.id)?.version===3)break;await pause(30);}
 const lateDraftKey=JSON.stringify(['tormie-workspace-draft-v1',account.origin,user.id.toLowerCase(),'account-record-edit:'+record.id,account.workspaceKey]),lateDraftPath='/api/client-drafts?key='+encodeURIComponent(lateDraftKey);
 const lateDraftLease=(await request(lateDraftPath)).value.retention;
 loseDeleteResponse=true;
 const lostDelete=await request('/api/records/'+record.id,'DELETE',{expectedVersion:3,receipt:'shared-delete'});assert.equal(lostDelete.status,500);assert.equal(lostDelete.value.error,'Deletion is not confirmed. Retry deletion to check the same request.');assert.equal(lostDelete.value.code,'deletion_unconfirmed');
 assert.equal((await request(lateDraftPath,'PUT',{value:{text:'Late unsent edit',expectedVersion:3,key:'late-synthetic-edit'}})).status,409);
 assert.equal((await request('/api/client-drafts/retained','PUT',{key:lateDraftKey,value:{text:'Late retained edit',expectedVersion:3,key:'late-synthetic-retained-edit'}},account,{'X-Tormie-Draft-Retention':lateDraftLease})).status,409);
 const uncertain=await request('/api/records/'+record.id+'/card?version=3');assert.deepEqual(uncertain.value.pendingDeletion,{receipt:'shared-delete',expectedVersion:3});
 const uncertainState=await request('/api/state');assert.deepEqual(uncertainState.value.records.find(x=>x.id===record.id).pendingDeletion,uncertain.value.pendingDeletion);
 assert.equal((await request('/api/records/'+record.id,'PATCH',{expectedVersion:3,text:'Must stay unsent'})).status,409);
 assert.equal((await request('/api/shared/records/'+record.id,'PATCH',{expected_version:3,text:'Must stay unsent'})).status,409);
 assert.equal((await request('/api/shared/messages','POST',{text:'Must stay unsent',sources:[{record_id:record.id,version:3}]})).status,409);
 assert.equal((await request('/api/records/'+record.id,'DELETE',{expectedVersion:3,receipt:'different-retry'})).status,409);
 const removed=await request('/api/records/'+record.id,'DELETE',{expectedVersion:3,receipt:'shared-delete'});assert.equal(removed.status,200);assert.equal(removed.value.deleted,true);assert.throws(()=>app.store.getRecord(user.id,record.id),{status:404});assert.equal((await request('/api/records/'+record.id,'DELETE',{expectedVersion:3,receipt:'shared-delete'})).status,200);
 const sharedTrash=await request('/api/shared/records/trash?limit=60');assert.equal(sharedTrash.status,200);assert.ok(sharedTrash.value.records.some(item=>item.id===record.id));
 const restored=await request('/api/shared/records/'+record.id+'/restore','POST',{expected_deleted_at:removed.value.deleted_at},account,{'Idempotency-Key':'shared-restore-cycle'});assert.equal(restored.status,200);assert.equal(restored.value.record.version,3);assert.equal((await request('/api/records/'+record.id+'/card?version=3')).status,200);assert.equal((await request('/api/records/'+record.id,'DELETE',{expectedVersion:3,receipt:'shared-delete'})).status,409);
 holdSync=false;
 const staleCapture=app.store.createRecord(user.id,{text:'Synthetic lost delete restored elsewhere'},'stale-cycle-source');assert.equal((await request('/api/records/'+staleCapture.id+'/card?version=1')).status,200);loseDeleteResponse=true;
 assert.equal((await request('/api/records/'+staleCapture.id,'DELETE',{expectedVersion:1,receipt:'stale-cycle-delete'})).status,500);const staleItem=app.store.listTrashedRecords(user.id,{}).records.find(item=>item.id===staleCapture.id);app.store.restoreRecord(user.id,staleCapture.id,{expected_deleted_at:staleItem.deleted_at},'external-stale-restore');
 const definiteStale=await request('/api/records/'+staleCapture.id,'DELETE',{expectedVersion:1,receipt:'stale-cycle-delete'});assert.equal(definiteStale.status,409);assert.equal(definiteStale.value.code,'stale_deletion');holdSync=false;await request('/api/account/sync','POST',{});
 for(let i=0;i<100;i++){const state=await request('/api/state');if(state.value.records.some(item=>item.id===staleCapture.id))break;await pause(25);}
 const reopenedStale=await request('/api/records/'+staleCapture.id+'/card?version=1');assert.equal(reopenedStale.status,200);assert.equal(reopenedStale.value.pendingDeletion,null);assert.equal((await request('/api/records/'+staleCapture.id,'DELETE',{expectedVersion:1,receipt:'new-explicit-delete'})).status,200);
 const legacyAckSource=app.store.createRecord(user.id,{text:'Synthetic mutation receipt without seq'},'missing-seq-source');assert.equal((await request('/api/records/'+legacyAckSource.id+'/card?version=1')).status,200);omitMutationSeq=true;
 const missingSeqDelete=await request('/api/records/'+legacyAckSource.id,'DELETE',{expectedVersion:1,receipt:'missing-seq-delete'});assert.equal(missingSeqDelete.status,200);assert.equal(missingSeqDelete.value.sync_seq,undefined);const missingSeqRestore=await request('/api/records/'+legacyAckSource.id+'/restore','POST',{expected_deleted_at:missingSeqDelete.value.deleted_at,receipt:'missing-seq-restore'});assert.equal(missingSeqRestore.status,200);assert.equal(missingSeqRestore.value.record.id,legacyAckSource.id);assert.equal(missingSeqRestore.value.sync_seq,undefined);omitMutationSeq=false;
 const legacy=app.store.createRecord(user.id,{text:'Synthetic old-service saved original'},'legacy-capture');oldService=true;
 await request('/api/account/logout','POST',{});await status();await request('/api/account/login','POST',{email:user.email,password:'synthetic-pass'});await status();await request('/api/account/discover','POST',{});
 for(let i=0;i<100;i++){const state=await request('/api/state');if(state.value.account.syncStatus==='synced')break;await pause(20);}
 const unavailable=await request('/api/records/'+legacy.id+'/card?version=1');assert.equal(unavailable.status,200);assert.equal(unavailable.value.canDeleteFromAccount,false);
 assert.equal((await request('/api/records/'+legacy.id,'DELETE',{expectedVersion:1,receipt:'legacy-delete'})).status,404);assert.equal(app.store.getRecord(user.id,legacy.id).record.text,legacy.text);assert.equal((await request('/api/records/'+legacy.id+'/card?version=1')).status,200);
 assert.equal(app.store.db.prepare('SELECT count(*) AS n FROM runs').get().n,0);
});
