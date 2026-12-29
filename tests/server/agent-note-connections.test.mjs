import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {Store} from '../../server/store.mjs';
import {Library} from '../../server/library.mjs';
import {createNoteLinks} from '../../server/note-links.mjs';
import {CardTools} from '../../server/card-tools.mjs';

function fixture(t){
  const dir=mkdtempSync(join(tmpdir(),'tormie-agent-links-')),store=new Store(dir);
  t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true});});
  store.library=new Library(store);
  const links=createNoteLinks(store),tools=new CardTools(store);
  const user=store.createUser('links@example.invalid','synthetic-password').id;
  const add=text=>store.createRecord(user,{text},randomUUID());
  const connect=(a,b)=>links.change(user,a.id,{version:1,record_id:b.id,other_version:1});
  const ref=(note,version=1)=>({record_id:note.id,version});
  const get=(seed,args={},options={})=>tools.execute(user,'tormie_notes_related',{seeds:[seed],saved_only:true,...args},
    {scope:{kind:'library'},inlineSearch:true,...options});
  return {store,user,links,add,connect,ref,get};
}

test('saved connections are independent of word overlap, pinned both ways, and distinct from similar text',t=>{
  const {store,user,add,ref,connect,get}=fixture(t);
  const a=add('Winter palette'),b=add('青岛渡轮延期');
  add('Winter palette with a red scarf');
  assert.equal(get(ref(a)).items.length,0);
  connect(a,b);
  const result=get(ref(a));
  assert.equal(result.items.length,1);
  const [hit]=result.items;
  assert.equal(hit.preview,b.text);
  assert.equal(hit.match_kind,'saved_link');
  assert.deepEqual(hit.connections,[{seed_index:0,kind:'manual'}]);
  assert.equal(hit.exact_text,true);
  assert.equal(get(ref(b)).items[0].ref.record_id,a.id);
  store.updateRecord(user,b.id,{expected_version:1,text:'Different revision'},randomUUID());
  assert.equal(get(ref(a)).items[0].preview,b.text);
  assert.equal(get(ref(b,2)).items.length,0);
  const grant={kind:'selected',refs:[ref(a),ref(b,2)]};
  assert.equal(get(ref(a),{},{scope:grant}).coverage.matched_revisions,0);
  assert.throws(()=>get(ref(a),{query:'winter'}),{code:'invalid_card_arguments'});
});

test('links cannot enlarge a grant, expose an excluded identity, or reuse a cursor after unlinking',t=>{
  const {store,user,links,add,ref,connect,get}=fixture(t);
  const a=add('A'),b=add('Same'),c=add('Same');
  const edge=connect(a,b);
  connect(a,c);
  const one=get(ref(a),{limit:1});
  assert.equal(one.coverage.matched_revisions,2);
  assert.equal(get(ref(a),{cursor:one.next_cursor}).items.length,1);
  const grant={kind:'selected',refs:[ref(a),ref(c)]};
  for(const options of [{scope:grant},{excludedSources:[ref(b)]}]){
    const result=get(ref(a),{},options);
    assert.deepEqual(result.items.map(x=>x.ref.record_id),[c.id]);
    assert.equal(result.coverage.matched_revisions,1);
    assert.ok(!JSON.stringify(result).includes(b.id));
  }
  assert.equal(get(ref(a),{},{excludedSources:[ref(a)]}).items.length,0);
  links.change(user,a.id,{version:1,record_id:b.id,other_version:1,remove:edge.id});
  assert.throws(()=>get(ref(a),{cursor:one.next_cursor}),{code:'invalid_card_cursor'});
  const trash=store.deleteRecord(user,c.id,{expected_version:1},randomUUID());
  assert.equal(get(ref(a)).items.length,0);
  store.restoreRecord(user,c.id,{expected_deleted_at:trash.deleted_at},randomUUID());
  assert.equal(get(ref(a)).items.length,1);
  store.db.prepare('INSERT INTO library_exclusions VALUES(?,?,?)').run(user,c.id,new Date().toISOString());
  assert.equal(get(ref(a)).items.length,0);
});

test('incoming citations follow the live author and pin the exact target version through edit and restore',t=>{
  const {store,user,add,ref,get,connect}=fixture(t);
  store.noteLinkOrigins=['https://example.test'];
  const a=add('First draft');
  const cite=v=>'[draft](https://example.test/?record='+a.id+'&version='+v+')';
  const b=add(cite(1));
  const edge=(seed,kind,other)=>{
    const [item]=get(seed).items;
    assert.equal(item.ref.record_id,other.record_id);
    assert.equal(item.ref.version,other.version);
    assert.deepEqual(item.connections,[{seed_index:0,kind}]);
  };
  edge(ref(a),'incoming',ref(b));
  edge(ref(b),'outgoing',ref(a));
  connect(a,b);
  store.updateRecord(user,a.id,{expected_version:1,text:'Second draft'},randomUUID());
  assert.equal(get(ref(a,2)).items.length,0);
  store.updateRecord(user,b.id,{expected_version:1,text:cite(1)+' and '+cite(2)},randomUUID());
  // An old manual edge and an earlier mention cannot mask the current anchor.
  edge(ref(a,2),'incoming',ref(b,2));
  assert.deepEqual(get(ref(b,2)).items.map(x=>x.ref.version).sort(),[1,2]);
  const trash=store.deleteRecord(user,b.id,{expected_version:2},randomUUID());
  assert.equal(get(ref(a,2)).items.length,0);
  store.restoreRecord(user,b.id,{expected_deleted_at:trash.deleted_at},randomUUID());
  edge(ref(a,2),'incoming',ref(b,2));
  store.updateRecord(user,b.id,{expected_version:2,text:'Citation removed'},randomUUID());
  assert.equal(get(ref(a,2)).items.length,0);
});

test('repeated seeds keep the original indices of distinct connections',t=>{
  const {add,ref,connect,get}=fixture(t);
  const a=add('First anchor'),b=add('Second anchor'),c=add('Shared neighbor');
  connect(a,c);
  connect(b,c);
  const result=get(ref(a),{seeds:[ref(a),ref(a),ref(b)]});
  assert.deepEqual(result.items[0].connections,[{seed_index:0,kind:'manual'},{seed_index:2,kind:'manual'}]);
});
