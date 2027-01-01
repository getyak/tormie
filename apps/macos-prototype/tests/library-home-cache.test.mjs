import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {beginHomeRead,libraryHome} from '../library-home-cache.mjs';
import {handleAccountAPI} from '../account-api.mjs';

test('Mac restores first screens without sharing queries or crossing verified account boundaries',async t=>{
  const directory=mkdtempSync(join(tmpdir(),'library-home-test-'));
  t.after(()=>rmSync(directory,{recursive:true,force:true}));
  const id='fabf0203-67b2-4f3a-b448-ab2e76451a01';
  const open=(user=id)=>({directory,data:{owner:{origin:'https://example.invalid',id:user}}});
  const store=open(),caps={note_words:true,library_pages:true,library_collections:true};
  const request=(path,body,result)=>{
    const account={epoch:1,store,session:{user:{id,email:'synthetic@example.invalid'}},
      current:(epoch,s)=>epoch===1&&s===store,signedInRequest:async()=>result};
    return handleAccountAPI({store,account,epoch:1,path:'/library/'+path,method:'POST',body,headers:{}});
  };
  const words={timeline:true,timezone:'Asia/Singapore',sort:'recurring',limit:20};
  const data={items:[{id:'synthetic'}]};
  await request('words',words,data);
  await request('words',{...words,term:'secret'},{items:[{preview:'secret'}]});
  await request('pages/list',{trash:false,offset:0},data);
  await request('collections/browse',{offset:0},data);
  assert.deepEqual(libraryHome(open(),caps),{'words:Asia/Singapore:recurring':data,gallery:data,collections:data});
  assert.ok(!readFileSync(join(directory,'library-home-v1.json'),'utf8').includes('secret'));
  assert.deepEqual(libraryHome(open('other'),caps),{});
  assert.deepEqual(libraryHome(open(),{}),{});
  await request('collections/films',{status:'Watching',query:'private title'},{items:[{title:'private title'}]});
  assert.deepEqual(libraryHome(open(),caps).collections,data);
  const pending=beginHomeRead(store,'library/collections/browse','POST',{});
  await request('collections/log_film',{title:'North Wind',status:'Watched'},{id:'updated'});
  pending(data);
  assert.equal(libraryHome(open(),caps).collections,undefined);
  await assert.rejects(request('collections/films/export',{},{}),{status:404});
  for (const route of ['contacts/notes/add','changes/'+id+'/confirm']) {
    await request('collections/browse',{offset:0},data);
    const earlier=beginHomeRead(store,'library/collections/browse','POST',{});
    beginHomeRead(store,'library/'+route,'POST',{})({status:'applied'});
    earlier(data);
    assert.equal(libraryHome(open(),caps).collections,undefined);
  }
  const stale=beginHomeRead(store,'library/pages/list','POST',{});
  beginHomeRead(store,'library/pages/update','POST',{})({id:'updated'});
  stale(data);
  assert.equal(libraryHome(open(),caps).gallery,undefined);
  beginHomeRead(store,'library/words','POST',words)(null,403);
  assert.equal(libraryHome(open(),caps)['words:Asia/Singapore:recurring'],undefined);
});
