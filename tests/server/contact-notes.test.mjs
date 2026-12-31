import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApplication} from '../../server/http.mjs';
import {configuration} from '../../server/config.mjs';

async function fixture(t){
  const dir=mkdtempSync(join(tmpdir(),'contact-notes-'));
  const app=createApplication({config:configuration({TORMIE_DATA_DIR:dir}),startBackgroundWork:false});
  const server=createServer(app.handle);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  const owner=app.store.createUser('person-notes@example.invalid','synthetic-password').id;
  const peer=app.store.createUser('person-notes-peer@example.invalid','synthetic-password').id;
  const session=app.store.issueSession(owner);
  const req=async(path,{body,method='POST',token=session.token,user=owner,key=crypto.randomUUID()}={})=>{
    const response=await fetch(origin+'/api/v1'+path,{method,headers:{
      'Content-Type':'application/json',Authorization:'Bearer '+token,'X-Tormie-User-ID':user,'Idempotency-Key':key,Origin:origin
    },body:body?JSON.stringify(body):undefined});
    return {status:response.status,...await response.json()};
  };
  t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await app.close();rmSync(dir,{recursive:true,force:true});});
  return {app,store:app.store,library:app.library,owner,peer,session,req};
}

test('People details surface unlinked mentions across saved aliases and keep transcripts labelled',async t=>{
  const {library,store,owner,peer,req}=await fixture(t);
  const profile=library.contacts.decide(owner,'save',{profile:{name:'林知秋',alias:'小秋',relationship:'跑友',company:'',email:'',phone:'',notes:'',tags:[]}},crypto.randomUUID());
  assert.equal(profile.state,'saved');
  const add=(user,text,date,extra={})=>store.createRecord(user,{text,kind:'text',captured_at:date,...extra},crypto.randomUUID());
  const run=add(owner,'今天和林知秋去松柏桥晨跑。','2026-09-03T01:00:00Z');
  const tea=add(owner,'小秋推荐了桂花茶。','2026-09-04T01:00:00Z');
  const voice=add(owner,'周六录音','2026-09-05T01:00:00Z',{kind:'audio',meta:{text_layer:'original_text',
    transcript:{text:'林知秋带了两张合照。',derived:true,provider:'doubao'}}});
  const linked=add(owner,'林知秋说下周再约。','2026-09-06T01:00:00Z');
  library.collections.write(owner,'put',{category:'person',title:'林知秋',summary:'林知秋说下周再约。',
    fields_json:JSON.stringify({observation:'林知秋说下周再约。'}),
    source:{record_id:linked.id,version:linked.version,quote:'林知秋说下周再约。'}},'owner');
  const gone=add(owner,'林知秋 已删除的旧约。','2026-09-07T01:00:00Z');
  store.deleteRecord(owner,gone.id,{expected_version:1},crypto.randomUUID());
  const peerNote=add(peer,'林知秋去了另一座城。','2026-09-08T01:00:00Z');

  const result=await req('/library/contacts/notes',{body:{title:'林知秋'}});
  assert.equal(result.status,200,JSON.stringify(result));
  assert.equal(result.title,'林知秋');
  assert.deepEqual(result.terms,['林知秋','小秋']);
  assert.deepEqual(result.items.map(item=>item.ref.record_id),[voice.id,tea.id,run.id]);
  assert.equal(result.items[0].ref.coordinate,'derived_transcript');
  assert.equal(result.items[1].via_alias,true);
  assert.match(result.items[1].preview,/小秋/);
  assert.equal(result.items[2].ref.coordinate,'original_text');
  assert.ok(!result.items.some(item=>[linked.id,gone.id].includes(item.ref.record_id)));
  assert.ok(!JSON.stringify(result).includes('另一座城'));

  const api=store.issueSession(owner,{kind:'api',scopes:['records:read','library:read']});
  assert.equal((await req('/library/contacts/notes',{body:{title:'林知秋'},token:api.token})).status,403);
  assert.equal((await req('/library/contacts/notes',{body:{title:''}})).status,400);
  const peerSession=store.issueSession(peer);
  const peerResult=await req('/library/contacts/notes',{body:{title:'林知秋'},token:peerSession.token,user:peer});
  assert.equal(peerResult.status,200);
  assert.deepEqual(peerResult.items.map(item=>item.ref.record_id),[peerNote.id]);
  assert.ok(!JSON.stringify(peerResult).includes('松柏桥'));

  library.contacts.decide(owner,'save',{profile:{name:'林秋',alias:'小秋',relationship:'同事',company:'',email:'',phone:'',notes:'',tags:[]}},crypto.randomUUID());
  const ambiguous=await req('/library/contacts/notes',{body:{title:'林知秋'}});
  assert.equal(ambiguous.status,200);
  assert.deepEqual(ambiguous.terms,['林知秋']);
  assert.ok(!ambiguous.items.some(item=>item.ref.record_id===tea.id));
  assert.ok(ambiguous.items.some(item=>item.ref.record_id===voice.id));
});

test('owner can add a mentioned note to a person timeline with its original source',async t=>{
  const {library,store,owner,req}=await fixture(t);
  library.contacts.decide(owner,'save',{profile:{name:'林知秋',alias:'小秋',relationship:'跑友',company:'',email:'',phone:'',notes:'',tags:[]}},crypto.randomUUID());
  const note=store.createRecord(owner,{text:'今天和林知秋去松柏桥晨跑。',kind:'text',captured_at:'2026-09-03T01:00:00Z'},crypto.randomUUID());
  const voice=store.createRecord(owner,{text:'周六录音',kind:'audio',captured_at:'2026-09-05T01:00:00Z',
    meta:{text_layer:'original_text',transcript:{text:'林知秋带了两张合照。',derived:true,provider:'doubao'}}},crypto.randomUUID());
  const before=await req('/library/contacts/notes',{body:{title:'林知秋'}});
  assert.ok(before.items.some(item=>item.ref.record_id===note.id));

  const key=crypto.randomUUID();
  const added=await req('/library/contacts/notes/add',{key,body:{title:'林知秋',record_id:note.id,version:note.version,quote:'今天和林知秋去松柏桥晨跑。'}});
  assert.equal(added.status,200,JSON.stringify(added));
  assert.equal(added.category,'person');
  const replay=await req('/library/contacts/notes/add',{key,body:{title:'林知秋',record_id:note.id,version:note.version,quote:'今天和林知秋去松柏桥晨跑。'}});
  assert.equal(replay.id,added.id);
  const duplicate=await req('/library/contacts/notes/add',{body:{title:'林知秋',record_id:note.id,version:note.version,quote:'今天和林知秋去松柏桥晨跑。'}});
  assert.equal(duplicate.id,added.id);
  assert.equal(duplicate.already,true);

  const read=await req('/library/collections/read',{body:{category:'person',title:'林知秋'}});
  assert.equal(read.status,200,JSON.stringify(read));
  const event=read.items.find(item=>item.id===added.id);
  assert.ok(event);
  assert.equal(event.source.record_id,note.id);
  assert.equal(event.source.quote,'今天和林知秋去松柏桥晨跑。');
  assert.match(event.fields.observation,/松柏桥/);
  const after=await req('/library/contacts/notes',{body:{title:'林知秋'}});
  assert.ok(!after.items.some(item=>item.ref.record_id===note.id));
  assert.ok(after.items.some(item=>item.ref.record_id===voice.id));

  assert.equal((await req('/library/contacts/notes/add',{body:{title:'林知秋',record_id:note.id,version:99,quote:'今天和林知秋去松柏桥晨跑。'}})).status,409);
  assert.equal((await req('/library/contacts/notes/add',{body:{title:'林知秋',record_id:note.id,version:note.version,quote:'不是原文'}})).status,400);
  assert.equal((await req('/library/contacts/notes/add',{body:{title:'林知秋',record_id:voice.id,version:voice.version,quote:'林知秋带了两张合照。'}})).status,400);
});
