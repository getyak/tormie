import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApplication} from '../../server/http.mjs';
import {configuration} from '../../server/config.mjs';
import {contactTools} from '../../server/contact-cards.mjs';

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
test('People Memory keeps previous versions across edits and renames, and removes them with the profile',async t=>{
  const {library,store,owner,req}=await fixture(t);
  const base={name:'林知秋',alias:'',relationship:'',company:'',email:'',phone:'',tags:[],notes:'Likes jasmine tea.'};
  const created=library.contacts.decide(owner,'save',{profile:base},crypto.randomUUID());
  assert.equal(created.state,'saved');
  let view=await req('/library/contacts/notes',{body:{title:'林知秋'}});
  assert.equal(view.status,200);
  assert.equal(view.history.length,1);
  assert.equal(view.history[0].revision,1);
  assert.equal(view.history[0].profile.notes,'Likes jasmine tea.');
  assert.equal(view.history[0].source,'people');
  assert.match(view.history[0].saved_at,/^\d{4}-/);

  const updated=library.contacts.decide(owner,'save',{target:created.target,
    profile:{...base,notes:'Prefers roasted oolong now.'}},crypto.randomUUID());
  assert.equal(updated.target.revision,2);
  view=await req('/library/contacts/notes',{body:{title:'林知秋'}});
  assert.deepEqual(view.history.map(entry=>entry.revision),[2,1]);
  assert.deepEqual(view.history.map(entry=>entry.profile.notes),['Prefers roasted oolong now.','Likes jasmine tea.']);

  const renamed=library.contacts.decide(owner,'save',{target:updated.target,
    profile:{...base,name:'林秋',notes:'Prefers roasted oolong now.'}},crypto.randomUUID());
  assert.equal(renamed.state,'saved');
  assert.equal(renamed.target.title,'林秋');
  view=await req('/library/contacts/notes',{body:{title:'林秋'}});
  assert.deepEqual(view.history.map(entry=>entry.title),['林秋','林知秋','林知秋']);

  const legacyProfile={...base,name:'周明',notes:'Old note.'};
  const legacy=library.collections.insert(owner,{category:'person',title:'周明',fields:legacyProfile,summary:'Old note.'},'contact');
  let legacyView=await req('/library/contacts/notes',{body:{title:'周明'}});
  assert.deepEqual(legacyView.history,[]);
  const legacyUpdated=library.contacts.decide(owner,'save',{target:{id:legacy.id,revision:1,title:'周明'},
    profile:{...legacyProfile,notes:'New note.'}},crypto.randomUUID());
  legacyView=await req('/library/contacts/notes',{body:{title:'周明'}});
  assert.deepEqual(legacyView.history.map(entry=>entry.revision),[2,1]);
  assert.equal(legacyView.history[1].profile.notes,'Old note.');
  assert.equal(legacyView.history[1].saved_at,null);
  assert.equal(legacyView.history[1].source,'earlier');
  assert.equal(legacyView.history[0].profile.notes,'New note.');
  library.collections.write(owner,'remove',{id:legacyUpdated.target.id,expected_revision:legacyUpdated.target.revision},'owner');
  assert.equal(store.db.prepare('SELECT count(*) AS n FROM contact_history WHERE user_id=? AND contact_id=?').get(owner,legacy.id).n,0);
});

test('People details surface saved people mentioned in the same notes',async t=>{
  const {library,store,owner,peer,req}=await fixture(t);
  const save=(name,alias='')=>library.contacts.decide(owner,'save',{profile:{name,alias,relationship:'',company:'',email:'',phone:'',notes:'',tags:[]}},crypto.randomUUID());
  save('林知秋','小秋');
  save('周明');
  save('Li');
  save('林知');
  const add=(text,date,extra={},user=owner)=>store.createRecord(user,{text,kind:'text',captured_at:date,...extra},crypto.randomUUID());
  const linked=add('今天和林知秋、周明去松柏桥晨跑。','2026-09-03T01:00:00Z');
  library.collections.write(owner,'put',{category:'person',title:'林知秋',summary:'今天和林知秋、周明去松柏桥晨跑。',
    fields_json:JSON.stringify({observation:'今天和林知秋、周明去松柏桥晨跑。'}),
    source:{record_id:linked.id,version:linked.version,quote:'今天和林知秋、周明去松柏桥晨跑。'}},'owner');
  add('小秋和周明约了周末看展。','2026-09-05T01:00:00Z');
  add('林知秋 likes tea.','2026-09-04T01:00:00Z');
  const market=add('林知秋和陈阿姨去早市。','2026-09-06T01:00:00Z');
  library.collections.write(owner,'put',{category:'person',title:'陈阿姨',summary:'林知秋和陈阿姨去早市。',
    fields_json:JSON.stringify({observation:'林知秋和陈阿姨去早市。'}),
    source:{record_id:market.id,version:market.version,quote:'林知秋和陈阿姨去早市。'}},'owner');
  add('周六录音','2026-09-02T01:00:00Z',{kind:'audio',meta:{text_layer:'original_text',
    transcript:{text:'林知秋把票给了周明。',derived:true,provider:'doubao'}}});
  add('周明说下周再约。','2026-09-06T01:00:00Z');
  const removed=add('林知秋和周明去过的旧书店。','2026-09-07T01:00:00Z');
  store.deleteRecord(owner,removed.id,{expected_version:1},crypto.randomUUID());
  add('林知秋和周明去了另一座城。','2026-09-08T01:00:00Z',{},peer);

  const result=await req('/library/contacts/notes',{body:{title:'林知秋'}});
  assert.equal(result.status,200,JSON.stringify(result));
  assert.ok(!result.items.some(item=>item.ref.record_id===linked.id));
  assert.deepEqual(result.related.map(item=>item.title),['周明','陈阿姨']);
  assert.ok(!result.related.some(item=>item.title==='Li'));
  assert.ok(!result.related.some(item=>item.title==='林知'));
  const manual=await req('/library/contacts/notes',{body:{title:'陈阿姨'}});
  assert.ok(manual.related.some(item=>item.title==='林知秋'&&item.count===1));
  const [ming]=result.related;
  assert.equal(ming.count,3);
  assert.match(ming.latest.captured_at,/^2026-09-05T01:00:00/);
  assert.match(ming.latest.preview,/小秋和周明约了周末看展/);
  assert.equal(ming.latest.ref.coordinate,'original_text');
  assert.equal(typeof ming.latest.ref.record_id,'string');
  assert.ok(!JSON.stringify(result).includes('另一座城'));
  assert.ok(!JSON.stringify(result).includes('旧书店'));

  const reverse=await req('/library/contacts/notes',{body:{title:'周明'}});
  assert.ok(reverse.related.some(item=>item.title==='林知秋'&&item.count===3));
  assert.ok(!reverse.related.some(item=>item.title==='小秋'));

  const state={};
  const tool=name=>contactTools.find(item=>item.name===name);
  const search=library.contacts.tool(owner,state,tool('tormie_contacts_search'),{query:'林知秋'});
  const target=search.items.find(item=>item.target.title==='林知秋');
  assert.ok(target);
  const relatedResult=library.contacts.tool(owner,state,tool('tormie_contacts_related'),
    {search_id:search.search_id,target_id:target.target.id});
  assert.deepEqual(relatedResult.related.map(item=>item.title),['周明','陈阿姨']);
  assert.equal(relatedResult.target.id,target.target.id);
  const absent=library.contacts.tool(owner,state,tool('tormie_contacts_related'),
    {search_id:crypto.randomUUID(),target_id:target.target.id});
  assert.match(absent.error,/Search People first/);
});

