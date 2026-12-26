import test from 'node:test';
import assert from 'node:assert/strict';
import {readTagCatalog,readTagPage} from '../tag-reader.mjs';
const user='11111111-1111-4111-8111-111111111111',id='22222222-2222-4222-8222-222222222222';
function fixture(){const store={data:{owner:{id:user},records:[],outbox:[]}},calls=[];const account={store,epoch:3,status:'signed_in',session:{user:{id:user}},current(epoch,s){return this.epoch===epoch&&s===this.store;},persist(){this.saved=true;},async signedInRequest(path){calls.push(path);return path==='tags'?{tags:[{path:'#Work ',name:'Work ',parent:null,count:2},{path:'#Work /设计',name:'设计',parent:'#Work ',count:2}]}:{tag_scope:'#Work ',records:[{id,user_id:user,version:2,text:'  Synthetic exact original #Work /设计\n',captured_at:'2026-11-11T00:00:00Z'}],total:2,next_cursor:'next'};}};return {account,store,epoch:3,calls};}
test('tag reader uses full service paths and caches only verified originals for normal card editing',async()=>{const f=fixture();const tags=await readTagCatalog(f);assert.equal(tags.tags[0].path,'#Work ');const page=await readTagPage({...f,tag:'#Work ',query:'a?中',cursor:'cursor+one'});const url=new URL('https://synthetic.invalid/'+f.calls[1]);assert.equal(url.searchParams.get('tag'),'#Work ');assert.equal(url.searchParams.get('q'),'a?中');assert.equal(url.searchParams.get('cursor'),'cursor+one');assert.equal(page.records[0].text,'  Synthetic exact original #Work /设计\n');assert.equal(page.records[0].createdAt,'2026-11-11T00:00:00Z');assert.equal(f.store.data.records.length,1);assert.equal(f.account.saved,true);assert.equal(page.next_cursor,'next');});
test('missing or mismatched scope and foreign records never enter the cache',async()=>{for(const mutate of [page=>delete page.tag_scope,page=>page.tag_scope='#Workaround',page=>page.records[0].user_id='other',page=>page.records.push({...page.records[0],id:'bad'})]){const f=fixture(),call=f.account.signedInRequest;f.account.signedInRequest=async path=>{const page=await call(path);mutate(page);return page;};await assert.rejects(readTagPage({...f,tag:'#Work '}));assert.equal(f.store.data.records.length,0);assert.equal(f.account.saved,undefined);}});
test('late sessions are rejected before caching and newer originals or unsent edits are preserved',async()=>{const f=fixture(),call=f.account.signedInRequest;f.account.signedInRequest=async path=>{const page=await call(path);f.account.epoch++;return page;};await assert.rejects(readTagPage({...f,tag:'#Work '}));assert.equal(f.store.data.records.length,0);const g=fixture();g.store.data.records=[{id,version:3,text:'Newer original',versions:[],pendingEdit:{text:'My unsent edit'}}];const result=await readTagPage({...g,tag:'#Work '});assert.equal(result.records[0].version,3);assert.equal(result.records[0].pendingEdit.text,'My unsent edit');assert.equal(g.store.data.records[0].text,'Newer original');});
test('signed-out, invalid query and malformed catalog never dispatch or expose unrelated data',async()=>{const f=fixture();f.account.status='signed_out';await assert.rejects(readTagCatalog(f));await assert.rejects(readTagPage({...f,tag:'#Work '}));assert.equal(f.calls.length,0);const g=fixture();for(const tag of ['', '#', '#bad//path'])await assert.rejects(readTagPage({...g,tag}));assert.equal(g.calls.length,0);g.account.signedInRequest=async()=>({tags:[{path:'#ok',count:'wrong'}]});await assert.rejects(readTagCatalog(g));});
test('a tag response started before remote deletion cannot resurrect an original or clear its conflict',async()=>{
 for(const pending of [false,true]){const f=fixture(),call=f.account.signedInRequest;f.store.data.cloudSync={cursor:'1'};f.store.data.records=[{id,version:2,text:'Saved original',versions:[],...(pending?{pendingEdit:{text:'Unsent local edit',status:'pending'}}:{})}];f.account.signedInRequest=async path=>{const response=await call(path);f.store.data.cloudSync.cursor='2';if(pending){f.store.data.records[0].remoteDeleted=true;f.store.data.records[0].pendingEdit.status='conflict';}else f.store.data.records=[];return response;};await assert.rejects(readTagPage({...f,tag:'#Work '}),{status:409});assert.equal(f.store.data.records.length,pending?1:0);if(pending){assert.equal(f.store.data.records[0].remoteDeleted,true);assert.equal(f.store.data.records[0].pendingEdit.text,'Unsent local edit');}assert.equal(f.account.saved,undefined);}
});

function exampleFixture(){
 const f=fixture();delete f.store.data.owner;
 Object.assign(f.account,{status:'local_archive',session:null,store:null,current(epoch,store=this.store){return epoch===this.epoch&&store===this.store;}});
 return f;
}
test('example tags filter original text and slash descendants without a signed-in service',async()=>{
 const f=exampleFixture();
 f.store.data.records=[
  {id:'one',version:1,text:'Read a book #QA/Reading',createdAt:'2026-11-11T00:00:00Z'},
  {id:'two',version:1,text:'Bring a notebook #QA/Reading/Notes',createdAt:'2026-11-10T00:00:00Z'},
  {id:'other',version:1,text:'Different tag #QA/ReadingList',createdAt:'2026-11-09T00:00:00Z'},
  {id:'url',version:1,text:'https://example.invalid/#QA/Reading',createdAt:'2026-11-08T00:00:00Z'},
  {id:'hidden',version:1,text:'Deleted #QA/Reading',createdAt:'2026-11-07T00:00:00Z'}
 ];f.store.data.cardState={deleted:{hidden:{}}};
 const before=structuredClone(f.store.data);
 const catalog=await readTagCatalog(f);
 assert.equal(catalog.tags.find(tag=>tag.path==='#QA').count,3);
 assert.equal(catalog.tags.find(tag=>tag.path==='#QA/Reading').count,2);
 assert.equal(catalog.tags.find(tag=>tag.path==='#QA/Reading/Notes').parent,'#QA/Reading');
 const page=await readTagPage({...f,tag:'#QA/Reading'});
 assert.deepEqual(page.records.map(record=>record.id),['one','two']);
 assert.equal(page.total,2);assert.equal(page.next_cursor,null);
 assert.deepEqual((await readTagPage({...f,tag:'#QA/Reading',query:'NOTEBOOK'})).records.map(record=>record.id),['two']);
 assert.deepEqual(f.calls,[]);assert.deepEqual(f.store.data,before);
});

test('example tag continuation rejects changed filters, retired workspaces and account caches',async()=>{
 const f=exampleFixture();f.store.data.records=Array.from({length:65},(_,index)=>({id:'example-'+index,version:1,text:'Example #qa/reading',createdAt:'2026-11-11T00:00:00Z'}));
 const first=await readTagPage({...f,tag:'#qa'});assert.equal(first.records.length,60);assert.equal(first.total,65);assert.ok(first.next_cursor);
 const second=await readTagPage({...f,tag:'#qa',cursor:first.next_cursor});assert.equal(second.records.length,5);assert.equal(second.next_cursor,null);
 assert.equal(new Set([...first.records,...second.records].map(record=>record.id)).size,65);
 await assert.rejects(readTagPage({...f,tag:'#qa',query:'changed',cursor:first.next_cursor}));
 f.store.data.records.pop();await assert.rejects(readTagPage({...f,tag:'#qa',cursor:first.next_cursor}));
 f.account.epoch++;await assert.rejects(readTagCatalog(f));
 f.epoch=f.account.epoch;f.store.data.owner={id:user};await assert.rejects(readTagCatalog(f));
 assert.deepEqual(f.calls,[]);
});

test('cached tag continuation reads local originals even after the service reconnects', async () => {
 const f = fixture();
 f.account.session.expiresAt = new Date(Date.now() + 60_000).toISOString();
 f.store.data.cloudSync = { ready:true, cursor:'12' };
 f.store.data.records = Array.from({length:65}, (_, index) => ({
  id:'cached-' + index, version:1, text:'Synthetic original', tags:['#Work /Research'],
  meta:{transcript:{text:'Synthetic transcript match'}}, createdAt:'2026-11-11T00:00:00Z',
 }));
 const online = f.account.signedInRequest;
 f.account.signedInRequest = async () => { throw Object.assign(new Error('Offline'), {status:503}); };
 const first = await readTagPage({...f,tag:'#Work ',query:'transcript match'});
 assert.equal(first.source, 'local');
 assert.equal(first.records.length, 60);
 assert.ok(first.next_cursor);
 f.account.signedInRequest = online;
 const second = await readTagPage({...f,tag:'#Work ',query:'transcript match',cursor:first.next_cursor});
 assert.equal(second.records.length, 5);
 assert.equal(new Set([...first.records,...second.records].map(record=>record.id)).size, 65);
 assert.deepEqual(f.calls, []);
 f.account.session.expiresAt = new Date(0).toISOString();
 await assert.rejects(readTagPage({...f,tag:'#Work ',query:'transcript match',cursor:first.next_cursor}), {status:401});
});
