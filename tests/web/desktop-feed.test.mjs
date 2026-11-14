import test from 'node:test';
import assert from 'node:assert/strict';
import {DesktopFeed} from '../../apps/web/desktop-feed.mjs';

const owner={origin:'https://example.test',userId:'10000000-0000-4000-8000-000000000001',generation:1};
const note=(id,version=1)=>({id,text:'Synthetic '+id,version,kind:'text'});
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};

test('continuous reading appends distinct pages and never replaces a newer original version',async()=>{
 const pages=[{records:[note('one',2)],next_cursor:'two',total:3},{records:[note('one',1),note('two')],next_cursor:'three',total:3},{records:[note('three')],next_cursor:null,total:3}];
 const calls=[];const feed=new DesktopFeed({getIdentity:()=>owner,read:async scope=>{calls.push(scope);return pages.shift();}});
 await feed.open();await feed.next();await feed.next();
 assert.deepEqual(feed.snapshot().records.map(n=>[n.id,n.version]),[['one',2],['two',1],['three',1]]);
 assert.deepEqual(calls.map(c=>c.cursor),[null,'two','three']);assert.equal(feed.snapshot().hasMore,false);
});
test('a retired tag/search page cannot replace the selected scope',async()=>{
 const late=deferred();const feed=new DesktopFeed({getIdentity:()=>owner,read:scope=>scope.tag?'then'===scope.tag?Promise.resolve({records:[note('selected')],tag_scope:'then'}):late.promise:Promise.resolve({records:[]})});
 const first=feed.open({tag:'before'});await feed.open({tag:'then'});late.resolve({records:[note('retired')],tag_scope:'before'});await first;
 assert.deepEqual(feed.snapshot().records.map(n=>n.id),['selected']);assert.equal(feed.snapshot().tag,'then');
});
test('late account results are discarded even without a replacement read',async()=>{
 let identity=owner;const late=deferred(),feed=new DesktopFeed({getIdentity:()=>identity,read:()=>late.promise});
 const pending=feed.open();identity={...owner,userId:'20000000-0000-4000-8000-000000000002',generation:2};late.resolve({records:[note('private')]});await pending;
 assert.deepEqual(feed.snapshot().records,[]);
});
test('failed continuation keeps originals and waits for an explicit retry',async()=>{
 let attempts=0;const feed=new DesktopFeed({getIdentity:()=>owner,read:async({cursor})=>{if(cursor&&++attempts===1)throw Error('Synthetic offline');return {records:[note(cursor?'two':'one')],next_cursor:cursor?null:'two'};}});
 await feed.open();await feed.next();await feed.next();assert.equal(attempts,1);assert.equal(feed.snapshot().records[0].id,'one');assert.match(feed.snapshot().error,/offline/);
 await feed.next({retry:true});assert.equal(attempts,2);assert.equal(feed.snapshot().records.length,2);
});
test('refresh validates the loaded range including remote tail updates and deletions',async()=>{
 let changed=false;const feed=new DesktopFeed({getIdentity:()=>owner,read:async({cursor})=>cursor?{records:changed?[]:[note('tail')],next_cursor:null,total:changed?1:2}:{records:[note('head',changed?2:1)],next_cursor:changed?null:'next',total:changed?1:2}});
 await feed.open();await feed.next();changed=true;await feed.refresh();assert.deepEqual(feed.snapshot().records.map(r=>[r.id,r.version]),[['head',2]]);
});
