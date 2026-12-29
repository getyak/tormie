import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {Store} from '../../server/store.mjs';
import {Library} from '../../server/library.mjs';
import {createNoteLinks} from '../../server/note-links.mjs';

function fixture(t){
  const dir=mkdtempSync(join(tmpdir(),'tormie-links-')),store=new Store(dir);
  t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true});});
  store.library=new Library(store);
  const links=createNoteLinks(store);
  const user=store.createUser('link@example.invalid','synthetic-password').id;
  const add=(text,meta={})=>store.createRecord(user,{text,meta},randomUUID());
  const list=(note,version=1)=>links.list(user,note.id,version,['https://example.test']).items;
  return {store,user,links,add,list};
}

test('both directions pin exact versions, do not edit notes and survive filtering and restore',t=>{
  const {store,user,links,add,list}=fixture(t);
  const a=add('First words'),b=add('Separate idea');
  const change=(remove)=>links.change(user,a.id,{version:1,record_id:b.id,other_version:1,remove});
  assert.throws(()=>change(''),{status:400});
  assert.throws(()=>change(null),{status:400});
  assert.deepEqual(list(b),[]);
  const first=change();
  assert.deepEqual(change(),first);
  assert.equal(store.getCurrentRecord(user,a.id).version,1);
  assert.equal(list(b)[0].ref.record_id,a.id);
  store.updateRecord(user,a.id,{expected_version:1,text:'A later edit'},randomUUID());
  assert.equal(list(b)[0].preview,'First words');
  assert.equal(list(a,2)[0].anchor_version,1);
  const trash=store.deleteRecord(user,b.id,{expected_version:1},randomUUID());
  assert.deepEqual(list(a),[]);
  store.restoreRecord(user,b.id,{expected_deleted_at:trash.deleted_at},randomUUID());
  assert.equal(list(a).length,1);
  change(first.id);
  assert.deepEqual(list(b),[]);
  const second=change();
  change(first.id);
  assert.equal(list(a)[0].link_id,second.id);
  store.db.prepare('INSERT INTO library_exclusions VALUES(?,?,?)').run(user,b.id,new Date().toISOString());
  assert.deepEqual(list(a),[]);
  assert.throws(()=>change(),{status:404});
});

test('references use current authored links, ignore code and other origins, and never cross owners',t=>{
  const {store,user,links,add,list}=fixture(t);
  const a=add('Past decision');
  const url='https://example.test/?record='+a.id+'&version=1';
  const b=add('[Original]('+url+')');
  const c=add('Following up',{annotation_source:{record_id:a.id,version:1}});
  add('`'+url+'`');
  add(url.replace('example.test','other.test'));
  const peer=store.createUser('someone@example.invalid','synthetic-password').id;
  const other=store.createRecord(peer,{text:url},randomUUID());
  assert.throws(()=>links.change(user,a.id,{version:1,record_id:other.id,other_version:1}),{status:404});
  assert.deepEqual(links.list(peer,other.id,1,['https://example.test']).items,[]);
  assert.deepEqual(new Set(list(a).map(item=>item.kind)),new Set(['incoming','child']));
  assert.equal(list(b)[0].kind,'outgoing');
  assert.equal(list(c)[0].kind,'parent');
  store.updateRecord(user,b.id,{expected_version:1,text:'No longer citing'},randomUUID());
  assert.equal(list(a).length,1);
  assert.equal(list(b)[0].preview,a.text);
  assert.deepEqual(list(b,2),[]);
});

test('device URLs have the same exact targets as the reader and missing versions stay absent',t=>{
  const {add,list}=fixture(t);
  const target=add('Dinner with friends');
  const url='tormie://record/'+target.id+'?version=1';
  const live=add('后来又见了面。'+url+'。');
  add('`'+url+'`');
  add('~~~\n'+url+'\n~~~');
  add(url+'&more=1');
  add('['+url+'](https://example.test/)');
  add(url+'23');
  add('Wrong version',{annotation_source:{record_id:target.id,version:33}});
  assert.equal(list(live)[0].kind,'outgoing');
  assert.deepEqual(list(target).map(n=>n.ref.record_id),[live.id]);
});
