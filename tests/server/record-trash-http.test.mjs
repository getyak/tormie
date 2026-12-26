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
  const send=(path,{method='GET',body,receipt='synthetic-receipt',auth=token,headers={}}={})=>fetch(base+path,{method,headers:{Authorization:'Bearer '+auth,'X-Tormie-User-ID':user.id,'Content-Type':'application/json','Idempotency-Key':receipt,...headers},body:body===undefined?undefined:JSON.stringify(body)});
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

test('A-07 frozen requests retain their text and receipt while the save-only header suppresses both routes', async t => {
  const { store, send } = await fixture(t);
  const calls = [];
  store.taskInbox.capture = () => calls.push('task');
  store.proactive.capture = () => calls.push('reply');
  store.panels.enqueue = () => calls.push('panel');
  const legacy = { text:'Synthetic imported text', meta:{source:'ios', text_layer:'original_text'}, task_capture:'digest' };
  for (const [index,path] of ['/records','/library/captures'].entries()) {
    const post = (body,receipt,headers) => send(path,{method:'POST',body,receipt,headers});
    const key = 'frozen-' + index;
    const response = await post(legacy,key,{'X-Tormie-Save-Only':'1'});
    assert.equal(response.status,201);
    const saved = await response.json();
    assert.equal(saved.record.meta.capture_mode,'save_only');
    assert.equal(saved.record.text,legacy.text);
    const replay = await post(legacy,key);
    assert.equal(replay.status,201);
    assert.equal((await replay.json()).record.id,saved.record.id);
    const imported = { ...legacy,meta:{ ...legacy.meta,capture_mode:'save_only' } };
    assert.equal((await post(imported,'new-import-' + index)).status,201);
    assert.deepEqual(calls,[]);
    const ordinary = await post(legacy,'ordinary-' + index);
    assert.equal(ordinary.status,201);
    assert.deepEqual(calls.splice(0),['task','reply','panel']);
    // Lost acknowledgement from before the upgrade must not trigger a second save.
    const old = await post(legacy,'ordinary-' + index,{'X-Tormie-Save-Only':'1'});
    assert.equal(old.status,201);
    assert.equal((await old.json()).record.id,(await ordinary.json()).record.id);
    assert.deepEqual(calls,[]);
  }
});

test('A-07 system shares and quick-editor file receipts are save-only even on older phones', async t => {
  const { store, user, send } = await fixture(t);
  const asset = store.createAsset(user.id, {
    filename:'synthetic.txt', mimeType:'text/plain', bytes:Buffer.from('Synthetic import')
  });
  const audio = store.createAsset(user.id, {
    filename:'synthetic.wav', mimeType:'audio/wav', bytes:Buffer.from('Synthetic recording')
  });
  const calls = [];
  store.taskInbox.capture = () => calls.push('task');
  store.proactive.capture = () => calls.push('reply');
  store.panels.enqueue = () => calls.push('panel');
  for (const [channel,attached,imported] of [
    ['share',false,true], ['share',true,true], ['quick-editor',true,true],
    ['quick-editor',false,false], ['shortcut',false,false], ['watch',true,false], ['voice',true,false]
  ]) {
    const recording = channel === 'voice' || channel === 'watch';
    const body = {
      kind:recording ? 'audio' : attached ? 'file' : 'text', text:'Synthetic words',
      assets:recording ? [audio] : attached ? [asset] : [],
      meta:{ source:channel === 'watch' ? 'watchos' : 'ios', text_layer:'original_text',
        system_capture:{channel, source_urls:[]} }
    };
    const post = () => send('/records',{method:'POST',body,receipt:channel + '-' + attached});
    const response = await post();
    assert.equal(response.status,201);
    const { record } = await response.json();
    assert.equal(record.meta.capture_mode === 'save_only',imported,channel);
    assert.equal(record.assets.length,body.assets.length);
    assert.deepEqual(calls.splice(0),imported ? [] : ['task','reply','panel']);
    assert.equal((await (await post()).json()).record.id,record.id);
    assert.deepEqual(calls,[]);
  }
});

test('M-05 a caption after recognition preserves the original transcript even when both read the same', async t => {
  const { store, user, send } = await fixture(t);
  const { capabilities } = await (await send('/config')).json();
  assert.equal(capabilities.voice_caption_edits, true);
  assert.ok(Object.keys(capabilities).slice(0,64).includes('voice_sentence_timing'));
  const audio = store.createAsset(user.id, { filename:'synthetic.wav', mimeType:'audio/wav', bytes:Buffer.from('Synthetic audio') });
  const words = 'Synthetic recognized words';
  const transcript = { provider:'doubao', original_asset_id:audio.id, derived:true, text:words, edited:false };
  const save = receipt => store.createRecord(user.id, { text:words, kind:'audio', assets:[audio],
    meta:{source:'ios',text_layer:'derived_transcript',transcript} },receipt);
  for (const [index,text] of [words,'Handwritten at the pier'].entries()) {
    const record = save('record-' + index);
    const path = '/records/' + record.id;
    const patch = (receipt,body,auth) => send(path,{method:'PATCH',body,receipt,auth});
    const edit = {audio_caption:{asset_id:audio.id,text},expected_version:1,expected_updated_at:record.updated_at};
    const write = store.issueSession(user.id,{kind:'api',scopes:['records:write']}).token;
    assert.equal((await patch('no-read',edit,write)).status,403);
    assert.equal((await patch('mixed',{...edit, text:'Attempt to change transcript'})).status,400);
    assert.equal((await patch('wrong-source',{...edit,audio_caption:{asset_id:record.id,text}})).status,409);
    const response = await patch('caption',edit);
    assert.equal(response.status,200);
    const saved = (await response.json()).record;
    assert.equal(saved.version,2);
    assert.equal(saved.text,text);
    assert.equal(saved.meta.text_layer,'original_text');
    assert.deepEqual(saved.meta.transcript,transcript);
    assert.equal((await (await patch('caption',edit)).json()).record.version,2);
    assert.equal((await patch('late',edit)).status,409);
    const next = await patch('correction',{expected_version:2,transcript_text:'Corrected speech'});
    const corrected = (await next.json()).record;
    assert.equal(corrected.text,text);
    assert.equal(corrected.meta.transcript.text,'Corrected speech');
    assert.equal(corrected.meta.transcript.edited,true);
  }
});

test('M-05 a caption cannot cross an unobserved restore even when the client omits its timestamp', async t => {
  const {store,user,send,setTime} = await fixture(t);
  const audio = store.createAsset(user.id, {filename:'original.wav',mimeType:'audio/wav',bytes:Buffer.from('Synthetic audio')});
  const transcript = {provider:'doubao',original_asset_id:audio.id,derived:true,text:'Synthetic speech',edited:false};
  const original = store.createRecord(user.id, {text:transcript.text,kind:'audio',assets:[audio],
    meta:{source:'ios',text_layer:'derived_transcript',transcript}}, 'original');
  const path = '/records/' + original.id;
  const body = {expected_version:1,audio_caption:{asset_id:audio.id,text:'Written separately'}};
  const removed = await (await send(path,{method:'DELETE',body:{expected_version:1}})).json();
  setTime(Date.parse(removed.deleted_at) + 2000);
  const restored = (await (await send(path+'/restore',{method:'POST',receipt:'undo',
    body:{expected_deleted_at:removed.deleted_at}})).json()).record;
  assert.equal(restored.version,1);
  for (const stamp of [undefined,original.updated_at]) {
    const response = await send(path,{method:'PATCH',receipt:stamp ? 'old' : 'unstamped',
      body:{...body,expected_updated_at:stamp}});
    assert.equal(response.status,409);
    assert.equal((await response.json()).error.code,'version_conflict');
  }
  assert.equal(store.getCurrentRecord(user.id,original.id).text,transcript.text);
  const reviewed = await send(path,{method:'PATCH',receipt:'reviewed',body:{...body,expected_updated_at:restored.updated_at}});
  assert.equal(reviewed.status,200);
  assert.deepEqual((await reviewed.json()).record.meta.transcript,transcript);
});

test('D-05 restore only the selected words with the latest note timestamp and leave every later version available', async t => {
  const {store,user,send} = await fixture(t);
  const note = store.createRecord(user.id,{text:'  Synthetic original\n第二行  '},'start');
  const edited = store.updateRecord(user.id,note.id,{expected_version:1,text:'Synthetic correction'},'edit');
  const body = {restore_text_from_version:1,expected_version:2,expected_updated_at:edited.updated_at};
  const restore = (receipt,extra={}) => send('/records/'+note.id+'/text-restoration',{
    method:'POST',receipt,body:{...body,...extra}});
  assert.equal((await restore('wrong-time',{expected_updated_at:'2020-01-01T00:00:00Z'})).status,409);
  const first = await restore('confirmed');
  assert.equal(first.status,200);
  const saved = (await first.json()).record;
  assert.equal(saved.text,note.text);
  assert.deepEqual(saved.meta.text_restoration,{from_version:1,to_version:3});
  assert.equal((await (await restore('confirmed')).json()).record.version,3);
  assert.equal((await restore('old')).status,409);
  assert.deepEqual(store.getRecord(user.id,note.id).versions.map(item=>item.text),[note.text,edited.text,note.text]);
});

test('D-05 a delayed restore must observe Trash Undo even when the version was retained', async t => {
  const {store,user,send,setTime} = await fixture(t);
  const first = store.createRecord(user.id,{text:'First words'},'first');
  const next = store.updateRecord(user.id,first.id,{text:'Second words',expected_version:1},'next');
  const path = '/records/'+first.id;
  const revert = (receipt,expected_updated_at) => send(path+'/text-restoration',{method:'POST',receipt,
    body:{restore_text_from_version:1,expected_version:2,expected_updated_at}});
  const cycle = async version => {
    const deletion = await (await send(path,{method:'DELETE',receipt:'trash-'+version,body:{expected_version:version}})).json();
    setTime(Date.parse(deletion.deleted_at) + 2000);
    return (await (await send(path+'/restore',{method:'POST',receipt:'undo-'+version,
      body:{expected_deleted_at:deletion.deleted_at}})).json()).record;
  };
  const restored = await cycle(2);
  assert.notEqual(restored.updated_at,next.updated_at);
  for (const stamp of [undefined,next.updated_at]) {
    const response = await revert(stamp ? 'old' : 'legacy',stamp);
    assert.equal(response.status,409);
    assert.equal((await response.json()).error.code,'version_conflict');
  }
  assert.equal(store.getCurrentRecord(user.id,first.id).text,next.text);
  const saved = await revert('reviewed',restored.updated_at);
  assert.equal(saved.status,200);
  const value = (await saved.json()).record;
  await cycle(3);
  assert.deepEqual((await (await revert('reviewed',restored.updated_at)).json()).record,value);
  assert.equal(store.getCurrentRecord(user.id,first.id).version,3);
});

test('D-06 restore speech from the exact earlier audio without restoring its caption, tags or photos', async t => {
  const {store,user,send} = await fixture(t);
  const audio = store.createAsset(user.id,{filename:'voice.m4a',mimeType:'audio/mp4',bytes:Buffer.from('Synthetic voice')});
  const photo = store.createAsset(user.id,{filename:'old.png',mimeType:'image/png',bytes:Buffer.from('Synthetic photo')});
  const speech = {provider:'doubao',original_asset_id:audio.id,derived:true,text:'Synthetic 你好\nGate 12',edited:false};
  for (const caption of [true,false]) {
    const original = store.createRecord(user.id,{kind:'audio',text:caption?'First caption':speech.text,assets:[audio,photo],
      meta:{source:'ios',text_layer:caption?'original_text':'derived_transcript',transcript:speech,
        transcript_restoration:{from_version:99,to_version:1}}},'voice-'+caption);
    const path = '/records/'+original.id;
    const currentText = caption ? 'Latest caption #keep' : 'Corrected voice';
    const removed = store.updateRecord(user.id,original.id,{expected_version:1,text:currentText,remove_image_asset_ids:[photo.id]},'remove');
    const latest = store.updateRecord(user.id,original.id,{expected_version:2,transcript_text:'Synthetic human correction'},'correct');
    const body = {restore_transcript_from_version:1,original_asset_id:audio.id,expected_version:3,expected_updated_at:latest.updated_at};
    const restore = (receipt,extra={},auth) => send(path+'/transcript-restoration',{method:'POST',receipt,auth,body:{...body,...extra}});
    const write = store.issueSession(user.id,{kind:'api',scopes:['records:write']}).token;
    assert.equal((await restore('no-read',{},write)).status,403);
    assert.equal((await restore('missing-time',{expected_updated_at:undefined})).status,400);
    assert.equal((await restore('mismatched',{original_asset_id:photo.id})).status,409);
    assert.equal((await restore('inject',{text:'Replace caption'})).status,400);
    assert.equal((await send(path,{method:'PATCH',receipt:'mixed',body})).status,400);
    const result = await restore('accepted');
    assert.equal(result.status,200);
    const current = (await result.json()).record;
    assert.equal(original.meta.transcript_restoration,undefined);
    assert.equal(current.text,caption?currentText:speech.text);
    assert.deepEqual(current.assets,removed.assets);
    assert.deepEqual(current.tags,latest.tags);
    assert.deepEqual(current.meta.transcript,speech);
    assert.deepEqual(current.meta.transcript_restoration,{from_version:1,to_version:4,original_asset_id:audio.id});
    assert.equal((await (await restore('accepted')).json()).record.version,4);
    assert.equal((await restore('late')).status,409);
    assert.equal(store.getRecordVersion(user.id,original.id,3).record.meta.transcript.text,'Synthetic human correction');
    const next = caption
      ? store.updateRecord(user.id,original.id,{expected_version:4,transcript_text:'Next corrections'},'after')
      : store.saveRecordTranscript(user.id,original.id,4,{provider:'whisper',derived:true,text:'New recognition'},audio.id,'again');
    assert.equal(next.meta.transcript_restoration,undefined);
    assert.deepEqual(store.getRecordVersion(user.id,original.id,4).record.meta.transcript_restoration,current.meta.transcript_restoration);
  }
});

test('C-06 a queued PATCH cannot overwrite an unobserved Undo at the same version', async t => {
  const { store, user, send, setTime } = await fixture(t);
  const original = store.createRecord(user.id, { text: 'Synthetic original' }, 'create');
  const path = '/records/' + original.id;
  const edit = (receipt, body, headers) => send(path, { method: 'PATCH', receipt, body, headers });
  const review = { text: 'Synthetic reviewed version', expected_version: 1, expected_updated_at: original.updated_at };
  const removed = await (await send(path, { method: 'DELETE', body: { expected_version: 1 } })).json();
  setTime(Date.parse(removed.deleted_at) + 2_000);
  const restored = (await (await send(path + '/restore', {
    method: 'POST', body: { expected_deleted_at: removed.deleted_at }, receipt: 'undo',
  })).json()).record;
  assert.equal(restored.version, 1);
  assert.notEqual(restored.updated_at, original.updated_at);
  const rejected = await edit('stale', review);
  assert.equal(rejected.status, 409);
  assert.equal((await rejected.json()).error.code, 'version_conflict');
  assert.equal((await edit('legacy', { text: 'Synthetic queued edit', expected_version: 1 },
    { 'X-Tormie-Require-Unrestored': '1' })).status, 409);
  assert.equal((await edit('invalid', { ...review, expected_updated_at: '' })).status, 400);
  assert.equal(store.getCurrentRecord(user.id, original.id).text, original.text);
  const next = { ...review, expected_updated_at: restored.updated_at };
  const saved = await edit('confirmed', next);
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).record.version, 2);
  assert.equal((await edit('confirmed', next)).status, 200, 'a lost acknowledgement can replay its receipt');
  assert.equal((await edit('confirmed', review)).status, 409, 'the observed basis belongs to the receipt');
  assert.equal(store.getCurrentRecord(user.id, original.id).version, 2);
  assert.equal((await edit('older-client', { text: 'Synthetic explicit edit', expected_version: 2 })).status, 200);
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
