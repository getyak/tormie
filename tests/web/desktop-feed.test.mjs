import test from 'node:test';
import assert from 'node:assert/strict';
import {DesktopFeed,desktopScopeKey,idlePollAge} from '../../apps/web/desktop-feed.mjs';

const owner={origin:'https://example.test',userId:'10000000-0000-4000-8000-000000000001',generation:1};
const note=(id,version=1)=>({id,text:'Synthetic '+id,version,kind:'text'});
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
const tick=()=>new Promise(resolve=>setTimeout(resolve,0));

test('manual Notes refresh awaits a head read, reports cache and retires with its scope',async()=>{
 const readStarted=deferred(),append=deferred(),calls=[];
 let mode='online';
 const feed=new DesktopFeed({getIdentity:()=>owner,read:async scope=>{
  calls.push([scope.query,scope.cursor]);
  if(scope.cursor){readStarted.resolve();return append.promise;}
  if(mode==='error')throw Error('Offline');
  return {records:[note('head')],next_cursor:mode==='online'?'older':null,cached:mode==='cache'};
 }});
 await feed.open();
 const paging=feed.next();await readStarted.promise;
 const manual=feed.refresh({manual:true});
 mode='cache';append.resolve({records:[note('older')]});await paging;
 assert.equal(await manual,'cached');
 assert.deepEqual(calls.slice(0,3),[['',null],['','older'],['',null]]);
 mode='error';assert.equal(await feed.refresh({manual:true}),'failed');
 mode='online';const retired=feed.refresh({manual:true});
 await feed.open({query:'another'});
 assert.equal(await retired,'retired');
 assert.equal(feed.summary().query,'another');
});

test('targeted Notes access keeps exact rows detached and resets on account change', async () => {
 let identity = owner;
 const chosen = {...note('chosen', 3), tags:['Research'], meta:{origin:'synthetic'}};
 const feed = new DesktopFeed({getIdentity: () => identity,
  read: async () => ({records:[chosen,note('another')], tag_scope:'Research'})});
 await feed.open({query:'Agent 审批',tag:'Research'});
 const read = feed.record('chosen');
 assert.deepEqual(read, chosen);
 read.tags.push('Temporary');
 read.meta.origin = 'changed locally';
 assert.deepEqual(feed.record('chosen'), chosen);
 assert.equal(feed.record('missing'), undefined);
 const summary = feed.summary();
 assert.equal(summary.query, 'Agent 审批');
 assert.equal(summary.tag, 'Research');
 assert.equal(summary.pages, 1);
 assert.equal(Object.hasOwn(summary, 'records'), false);
 identity = {...owner,userId:'10000000-0000-4000-8000-000000000002'};
 assert.equal(feed.record('chosen'), undefined);
 assert.equal(feed.summary().tag, '');
 assert.deepEqual(feed.snapshot().records, []);
 feed.dispose();
});

test('an unchanged quiet revision keeps loaded pages and still checks their work', async () => {
 const first = 'a'.repeat(64), second = 'b'.repeat(64), calls = [], changes = [];
 let revision = first, checks = 0;
 const feed = new DesktopFeed({ getIdentity: () => owner, onChange: value => changes.push(value), onRefreshUnchanged: () => checks++,
  read: async scope => {
   calls.push([scope.cursor, scope.knownRevision]);
   if (scope.knownRevision === revision) return { unchanged: true, notes_revision: revision };
   return { records: [note(scope.cursor ? 'tail' : 'head', revision === second ? 2 : 1)], notes_revision: revision,
    next_cursor: scope.cursor ? null : 'next', total: 2 };
  },
 });
 await feed.open(); await feed.next();
 const previousPaints = changes.length;
 await feed.refresh({ background: true });
 assert.deepEqual(calls.at(-1), [null, first]);
 assert.equal(calls.length, 3);
 assert.equal(changes.length, previousPaints);
 assert.equal(checks, 1);
 assert.deepEqual(feed.snapshot().records.map(record => record.id), ['head', 'tail']);
 revision = second;
 await feed.refresh({ background: true });
 assert.deepEqual(calls.slice(-2), [[null, first], ['next', undefined]]);
 assert.deepEqual(feed.snapshot().records.map(record => record.version), [2, 2]);
 await feed.refresh({ background: true });
 assert.deepEqual(calls.at(-1), [null, second]);
 assert.equal(checks, 2);
});

test('different page revisions and an unconfirmed acknowledgement force a normal refresh', async () => {
 const first = 'a'.repeat(64), second = 'b'.repeat(64), calls = [];
 let mixed = true, mismatched = false;
 const feed = new DesktopFeed({ getIdentity: () => owner, read: async scope => {
  calls.push(scope.knownRevision);
  if (mismatched && scope.knownRevision) return { unchanged: true, notes_revision: second };
  return { records: [note(scope.cursor ? 'tail' : 'head')], notes_revision: mixed && scope.cursor ? second : first,
   next_cursor: scope.cursor ? null : 'next', total: 2 };
 } });
 await feed.open(); await feed.next();
 mixed = false;
 await feed.refresh({ background: true });
 assert.deepEqual(calls, [undefined, undefined, undefined, undefined]);
 mismatched = true;
 await feed.refresh({ background: true });
 assert.equal(calls.at(-1), first);
 assert.deepEqual(feed.snapshot().records.map(record => record.id), ['head', 'tail']);
 await feed.refresh({ background: true });
 assert.deepEqual(calls.slice(-2), [undefined, undefined]);
});

test('a late same-version local receipt cannot pin obsolete status behind an unchanged token', async () => {
 const revision = 'a'.repeat(64), calls = [];
 const canonical = { ...note('original', 2), voice_processing: { status: 'complete' } };
 const feed = new DesktopFeed({ getIdentity: () => owner, read: async scope => {
  calls.push(scope.knownRevision);
  return scope.knownRevision === revision ? { unchanged: true, notes_revision: revision } : { records: [canonical], notes_revision: revision };
 } });
 await feed.open();
 feed.replace({ ...canonical, voice_processing: { status: 'processing' } });
 await feed.refresh({ background: true });
 assert.equal(calls.at(-1), undefined);
 assert.equal(feed.snapshot().records[0].voice_processing.status, 'complete');
 feed.remove(canonical.id);
 await feed.refresh({ background: true });
 assert.equal(calls.at(-1), undefined);
 assert.equal(feed.snapshot().records.length, 1);
});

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

test('a return immediately shows only the verified snapshot of that scope', async () => {
 const gate = deferred();
 let held = false, identity = owner;
 const feed = new DesktopFeed({
  getIdentity: () => identity,
  read: async ({tag}) => held ? gate.promise : {records: [note(tag || 'all')], tag_scope: tag},
 });
 await feed.open();
 await feed.open({tag:'filtered'});
 held = true;
 const returning = feed.open();
 assert.deepEqual(feed.snapshot().records.map(record => record.id), ['all']);
 assert.equal(feed.snapshot().requestKind, 'refresh');
 identity = {...owner, generation: 2};
 const fresh = feed.open();
 assert.deepEqual(feed.snapshot().records, []);
 gate.resolve({records: [note('fresh')]});
 await Promise.all([returning, fresh]);
 assert.deepEqual(feed.snapshot().records.map(record => record.id), ['fresh']);
});

test('background refresh leaves the retry and records of a failed continuation in place', async () => {
 let firstReads = 0;
 const feed = new DesktopFeed({
  getIdentity: () => owner,
  read: async ({cursor}) => {
   if (cursor) throw Error('Older page unavailable');
   firstReads++;
   return {records: [note('first')], next_cursor: 'next'};
  },
 });
 await feed.open();
 await feed.next();
 await feed.refresh({background:true});
 assert.equal(firstReads, 1);
 assert.equal(feed.snapshot().failedAppend, true);
 assert.equal(feed.snapshot().error, 'Older page unavailable');
 assert.equal(feed.snapshot().records[0].id, 'first');
});

test('background refresh recovers loaded notes after a transient refresh failure', async () => {
 let reads = 0;
 const feed = new DesktopFeed({
  getIdentity: () => owner,
  read: async () => {
   reads++;
   if (reads === 2) throw Error('Notes temporarily unavailable');
   if (reads === 3) throw Error('Notes are still unavailable');
   return {records: [note('first', reads === 1 ? 1 : 2)]};
  },
 });
 await feed.open();
 await feed.refresh();
 assert.equal(feed.snapshot().error, 'Notes temporarily unavailable');
 assert.equal(feed.snapshot().records[0].version, 1);
 await feed.refresh({background:true,afterCurrent:true});
 assert.equal(reads, 3);
 assert.equal(feed.snapshot().error, 'Notes temporarily unavailable');
 assert.equal(feed.snapshot().records[0].version, 1);
 await feed.refresh({background:true,afterCurrent:true});
 assert.equal(reads, 4);
 assert.equal(feed.snapshot().error, '');
 assert.equal(feed.snapshot().records[0].version, 2);
});

test('background refresh leaves an unsuccessful first read available for explicit retry', async () => {
 let reads = 0;
 const feed = new DesktopFeed({
  getIdentity: () => owner,
  read: async () => {
   if (++reads === 1) throw Error('First read unavailable');
   return {records: [note('first')]};
  },
 });
 await feed.open();
 await feed.refresh({background:true,afterCurrent:true});
 assert.equal(reads, 1);
 assert.equal(feed.snapshot().error, 'First read unavailable');
 assert.deepEqual(feed.snapshot().records, []);
 await feed.refresh();
 assert.equal(reads, 2);
 assert.equal(feed.snapshot().error, '');
 assert.equal(feed.snapshot().records[0].id, 'first');
});

test('clearing a long keyword search restores the loaded tag and date scope', async () => {
 const filters={tag:'#Trip',from:'2026-11-01T00:00:00.000Z',before:'2026-12-01T00:00:00.000Z'};
 const retainScope=desktopScopeKey({...filters,query:''});
 const feed=new DesktopFeed({getIdentity:()=>owner,read:async({query,tag,from,before,cursor})=>({
  records:[note(query||(cursor?'earlier':'head'))],
  next_cursor:query||cursor?null:'earlier',tag_scope:tag,capture_scope:{from,before},
 })});
 await feed.open(filters);
 await feed.next();
 for(let index=0;index<8;index++)await feed.open({...filters,query:'search '+index},{retainScope});
 await feed.open(filters,{retainScope});
 assert.deepEqual(feed.snapshot().records.map(record=>record.id),['head','earlier']);
});

test('returning from search reuses all loaded Notes pages after one unchanged revision check', async () => {
 const revision = 'b'.repeat(64);
 const calls = [];
 const changes = [];
 const feed = new DesktopFeed({
  getIdentity: () => owner,
  onChange: snapshot => changes.push(snapshot.records.map(record => record.id)),
  read: async ({query,cursor,knownRevision}) => {
   calls.push({query,cursor,knownRevision});
   if (knownRevision === revision) return {unchanged:true,notes_revision:revision};
   if (query) return {records:[]};
   return {records:[note(cursor?'earlier':'head')],next_cursor:cursor?null:'earlier',notes_revision:revision};
  },
 });
 await feed.open();
 await feed.next();
 await feed.open({query:'unmatched'});
 calls.length = 0;
 const opening = feed.open();
 assert.deepEqual(changes.at(-1), ['head','earlier']);
 await opening;
 assert.deepEqual(calls, [{query:'',cursor:null,knownRevision:revision}]);
 assert.deepEqual(feed.snapshot().records.map(record => record.id), ['head','earlier']);
});

test('a list response in flight at save time cannot remove its newly confirmed card', async () => {
 const pending=deferred();
 let delayed=false;
 const feed=new DesktopFeed({getIdentity:()=>owner,read:async()=>delayed?pending.promise:{records:[note('old')]}});
 await feed.open();
 delayed=true;
 const refresh=feed.refresh({background:true});
 feed.replace(note('new'),{insert:true});
 pending.resolve({records:[note('old')]});
 await refresh;
 assert.deepEqual(feed.snapshot().records.map(record=>record.id),['new','old']);
});

test('a delayed edit receipt cannot remove a newer version matching the current tag', async () => {
 const held=deferred();
 let delayed=false;
 const feed=new DesktopFeed({getIdentity:()=>owner,read:async()=>delayed?held.promise:{
  records:[{...note('one'),tags:['#match']}],tag_scope:'#match',
 }});
 await feed.open({tag:'#match'});
 delayed=true;
 const refresh=feed.refresh({background:true});
 feed.replace({...note('one',2),tags:[]});
 held.resolve({records:[{...note('one',3),tags:['#match']}],tag_scope:'#match'});
 await refresh;
 assert.equal(feed.snapshot().records[0].version,3);
});

test('refresh covers the previous tail even when new cards shift the page boundary', async () => {
 const ordered=(id,day)=>({...note(id),captured_at:'2026-11-'+day+'T00:00:00.000Z'});
 let rows=[ordered('a','15'),ordered('b','14'),ordered('c','13'),ordered('d','12')];
 const feed=new DesktopFeed({getIdentity:()=>owner,read:async({cursor})=>{
  const offset=Number(cursor||0),end=offset+2;
  return {records:rows.slice(offset,end),next_cursor:end<rows.length?String(end):null};
 }});
 await feed.open();
 await feed.next();
 rows=[ordered('new','16'),...rows];
 await feed.refresh({background:true});
 assert.deepEqual(feed.snapshot().records.map(record=>record.id),['new','a','b','c','d']);
});

test('a Mac cache fallback preserves a capture already confirmed by the account', async () => {
 let offline=false;
 const old={...note('old'),captured_at:'2026-11-14T00:00:00.000Z'};
 const saved={...note('confirmed'),captured_at:'2026-11-27T00:00:00.000Z'};
 const feed=new DesktopFeed({getIdentity:()=>owner,read:async()=>({records:[old],cached:offline})});
 await feed.open();
 feed.replace(saved,{insert:true});
 offline=true;
 await feed.refresh({background:true});
 assert.deepEqual(feed.snapshot().records.map(record=>record.id),['confirmed','old']);
 assert.equal(feed.snapshot().cached,true);
 offline=false;
 await feed.refresh({background:true});
 assert.deepEqual(feed.snapshot().records.map(record=>record.id),['old']);
});

test('capture-date scopes retain independent pages and reject late results from another date', async () => {
 const late=deferred();let hold=false;
 const feed=new DesktopFeed({getIdentity:()=>owner,read:async scope=>{
  if(hold&&scope.from==='2026-10-01T00:00:00.000Z')return late.promise;
  return {records:[{...note(scope.from),captured_at:scope.from}],capture_scope:{from:scope.from||null,before:scope.before||null}};
 }});
 const first={from:'2026-10-01T00:00:00.000Z',before:'2026-10-02T00:00:00.000Z'};
 const second={from:'2026-10-02T00:00:00.000Z',before:'2026-10-03T00:00:00.000Z'};
 await feed.open(first);await feed.open(second);hold=true;
 const returning=feed.open(first);
 assert.equal(feed.snapshot().records[0].id,first.from);
 await feed.open(second);
 late.resolve({records:[note('retired')],capture_scope:first});await returning;
 assert.equal(feed.snapshot().records[0].id,second.from);
 feed.replace({...note('outside'),captured_at:first.from},{insert:true});
 assert.deepEqual(feed.snapshot().records.map(record=>record.id),[second.from]);
});

test('capture-date reads require scope confirmation on every page', async () => {
 const from='2026-10-01T00:00:00.000Z',before='2026-10-02T00:00:00.000Z';
 const feed=new DesktopFeed({getIdentity:()=>owner,read:async({cursor})=>cursor
  ?{records:[note('unverified')],next_cursor:null}
  :{records:[note('verified')],capture_scope:{from,before},next_cursor:'next'}});
 await feed.open({from,before});await feed.next();
 assert.deepEqual(feed.snapshot().records.map(record=>record.id),['verified']);
 assert.match(feed.snapshot().error,/capture date range/);
});

test('order switches retire late pages and keep independent verified scopes',async()=>{
 const late=deferred();let hold=false;const calls=[];
 const feed=new DesktopFeed({getIdentity:()=>owner,read:async scope=>{calls.push(scope);if(hold&&scope.sort==='newest')return late.promise;return {records:[note(scope.sort)],sort_scope:scope.sort};}});
 await feed.open();hold=true;const old=feed.refresh();await feed.open({sort:'oldest'});late.resolve({records:[note('late')],sort_scope:'newest'});await old;
 assert.equal(feed.snapshot().sort,'oldest');assert.deepEqual(feed.snapshot().records.map(n=>n.id),['oldest']);assert.equal(calls.at(-1).sort,'oldest');
});
test('oldest feed refuses unconfirmed ordering and does not insert a save beyond its loaded tail',async()=>{
 const first={...note('early'),captured_at:'2026-01-01T00:00:00Z'},fresh={...note('new'),captured_at:'2026-12-01T00:00:00Z'};
 let verified=false;const feed=new DesktopFeed({getIdentity:()=>owner,read:async()=>({records:[first],next_cursor:'later',...(verified?{sort_scope:'oldest'}:{})})});
 await feed.open({sort:'oldest'});assert.match(feed.snapshot().error,/order/i);assert.equal(feed.snapshot().records.length,0);
 verified=true;await feed.refresh();feed.replace(fresh,{insert:true});assert.deepEqual(feed.snapshot().records.map(n=>n.id),['early']);
});
test('oldest refresh reaches the previous tail after an earlier insertion',async()=>{
 const make=n=>({...note(String(n)),captured_at:`2026-01-0${n}T00:00:00Z`});let changed=false;
 const feed=new DesktopFeed({getIdentity:()=>owner,read:async({cursor})=>({sort_scope:'oldest',records:cursor?[make(3),make(4)]:changed?[make(1),make(2)]:[make(2),make(3)],next_cursor:cursor?null:'tail'})});
 await feed.open({sort:'oldest'});changed=true;await feed.refresh();assert.deepEqual(feed.snapshot().records.map(n=>n.id),['1','2','3','4']);
});

test('oldest initial read never replays a concurrent save beyond the incoming page boundary',async()=>{
 const gate=deferred(),early={...note('early'),captured_at:'2026-01-01T00:00:00Z'},late={...note('late'),captured_at:'2026-12-01T00:00:00Z'};
 const feed=new DesktopFeed({getIdentity:()=>owner,read:()=>gate.promise});const reading=feed.open({sort:'oldest'});
 feed.replace(late,{insert:true});assert.deepEqual(feed.snapshot().records,[]);
 gate.resolve({sort_scope:'oldest',records:[early],next_cursor:'middle'});await reading;
 assert.deepEqual(feed.snapshot().records.map(n=>n.id),['early']);assert.equal(feed.snapshot().hasMore,true);
});
test('oldest refresh replays a concurrent save when its incoming page is terminal',async()=>{
 const gate=deferred(),early={...note('early'),captured_at:'2026-01-01T00:00:00Z'},late={...note('late'),captured_at:'2026-12-01T00:00:00Z'};let held=false;
 const feed=new DesktopFeed({getIdentity:()=>owner,read:()=>held?gate.promise:Promise.resolve({sort_scope:'oldest',records:[early],next_cursor:'middle'})});
 await feed.open({sort:'oldest'});held=true;const reading=feed.refresh();feed.replace(late,{insert:true});
 gate.resolve({sort_scope:'oldest',records:[early],next_cursor:null});await reading;
 assert.deepEqual(feed.snapshot().records.map(n=>n.id),['early','late']);assert.equal(feed.snapshot().hasMore,false);
});

test('the read ahead stays off unless the host asks for it',async()=>{
 const calls=[];const feed=new DesktopFeed({getIdentity:()=>owner,read:async({cursor})=>{calls.push(cursor);return {records:[note(cursor?'two':'one')],next_cursor:cursor?null:'two'};}});
 await feed.open();await tick();await feed.next();
 assert.deepEqual(calls,[null,'two']);
});

const revision='a'.repeat(64);

test('a page read ahead is appended without reading it twice',async()=>{
 const pages={null:{notes_revision:revision,records:[note('one')],next_cursor:'two'},two:{notes_revision:revision,records:[note('two')],next_cursor:'three'},three:{notes_revision:revision,records:[note('three')],next_cursor:null}};
 const calls=[];const feed=new DesktopFeed({getIdentity:()=>owner,prefetch:true,read:async({cursor})=>{calls.push(cursor);return pages[String(cursor)];}});
 await feed.open();await tick();
 assert.deepEqual(calls,[null,'two']);
 await feed.next();await tick();
 assert.deepEqual(calls,[null,'two','three']);
 assert.deepEqual(feed.snapshot().records.map(n=>n.id),['one','two']);
 await feed.next();
 assert.deepEqual(calls,[null,'two','three']);
 assert.deepEqual(feed.snapshot().records.map(n=>n.id),['one','two','three']);
 assert.equal(feed.snapshot().hasMore,false);
});

test('an append waits for the read already in flight instead of repeating it',async()=>{
 const gate=deferred();const calls=[];
 const feed=new DesktopFeed({getIdentity:()=>owner,prefetch:true,read:async({cursor})=>{calls.push(cursor);return cursor?gate.promise:{notes_revision:revision,records:[note('one')],next_cursor:'two'};}});
 await feed.open();
 const appending=feed.next();
 gate.resolve({notes_revision:revision,records:[note('two')],next_cursor:null});
 await appending;
 assert.deepEqual(calls,[null,'two']);
 assert.deepEqual(feed.snapshot().records.map(n=>n.id),['one','two']);
});

test('a page read ahead before a local write cannot restore a removed note',async()=>{
 let removed=false;const calls=[];
 const feed=new DesktopFeed({getIdentity:()=>owner,prefetch:true,read:async({cursor})=>{
  calls.push(cursor);
  return cursor?{notes_revision:revision,records:removed?[]:[note('two')],next_cursor:null}:{notes_revision:revision,records:[note('one'),note('two')],next_cursor:'two'};
 }});
 await feed.open();await tick();
 feed.remove('two');removed=true;
 await feed.next();
 assert.deepEqual(calls,[null,'two','two']);
 assert.deepEqual(feed.snapshot().records.map(n=>n.id),['one']);
});

test('a failed read ahead stays silent and leaves the append to report it',async()=>{
 let attempts=0;const calls=[];
 const feed=new DesktopFeed({getIdentity:()=>owner,prefetch:true,read:async({cursor})=>{
  calls.push(cursor);
  if(cursor&&++attempts<=2)throw Error('Synthetic offline');
  return cursor?{notes_revision:revision,records:[note('two')],next_cursor:null}:{notes_revision:revision,records:[note('one')],next_cursor:'two'};
 }});
 await feed.open();await tick();
 assert.equal(attempts,1);
 assert.equal(feed.snapshot().error,'');
 await feed.next();
 assert.equal(attempts,2);
 assert.match(feed.snapshot().error,/offline/);
 assert.deepEqual(feed.snapshot().records.map(n=>n.id),['one']);
 await feed.next({retry:true});
 assert.equal(attempts,3);
 assert.deepEqual(feed.snapshot().records.map(n=>n.id),['one','two']);
});

test('a failed read ahead waits before trying again',async()=>{
 let attempts=0;
 const feed=new DesktopFeed({getIdentity:()=>owner,prefetch:true,read:async({cursor})=>{
  if(cursor){attempts++;throw Error('Synthetic offline');}
  return {notes_revision:revision,records:[note('one')],next_cursor:'two'};
 }});
 await feed.open();await tick();
 assert.equal(attempts,1);
 await feed.refresh({background:true});await tick();
 await feed.refresh({background:true});await tick();
 assert.equal(attempts,1);
});

test('switching scope discards the page read ahead',async()=>{
 const calls=[];
 const feed=new DesktopFeed({getIdentity:()=>owner,prefetch:true,read:async({tag,cursor})=>{
  calls.push([tag||'',cursor]);
  return {notes_revision:revision,records:[note((tag||'all')+(cursor?'-tail':''))],next_cursor:cursor?null:'next',tag_scope:tag};
 }});
 await feed.open();await tick();
 await feed.open({tag:'#Trip'});await tick();
 await feed.next();
 assert.deepEqual(calls,[['',null],['','next'],['#Trip',null],['#Trip','next']]);
 assert.deepEqual(feed.snapshot().records.map(n=>n.id),['#Trip','#Trip-tail']);
});

test('a read ahead that does not confirm the scope is read again on append',async()=>{
 const calls=[];let honest=false;
 const feed=new DesktopFeed({getIdentity:()=>owner,prefetch:true,read:async({tag,cursor})=>{
  calls.push(cursor);
  return {notes_revision:revision,records:[note(cursor?'two':'one')],next_cursor:cursor?null:'next',tag_scope:cursor&&!honest?'#other':tag};
 }});
 await feed.open({tag:'#Trip'});await tick();
 honest=true;
 await feed.next();
 assert.deepEqual(calls,[null,'next','next']);
 assert.deepEqual(feed.snapshot().records.map(n=>n.id),['one','two']);
 assert.equal(feed.snapshot().error,'');
});

test('an append from a page read ahead paints no waiting state',async()=>{
 const paints=[];const feed=new DesktopFeed({getIdentity:()=>owner,prefetch:true,onChange:state=>paints.push(state.loading),
  read:async({cursor})=>cursor?{notes_revision:revision,records:[note('two')],next_cursor:null}:{notes_revision:revision,records:[note('one')],next_cursor:'two'}});
 await feed.open();await tick();
 paints.length=0;
 await feed.next();
 assert.deepEqual(paints,[false]);
});

test('a remote refresh retires a page read ahead under the earlier revision',async()=>{
 const newer='b'.repeat(64);
 let current=revision;
 const feed=new DesktopFeed({getIdentity:()=>owner,prefetch:true,read:async({cursor})=>({
  notes_revision:current,
  records:cursor?[note(current===revision?'deleted':'remaining')]:[note('first')],
  next_cursor:cursor?null:'next',
 })});
 await feed.open();await tick();
 current=newer;
 await feed.refresh({background:true});await feed.next();
 assert.deepEqual(feed.snapshot().records.map(record=>record.id),['first','remaining']);
});

test('an unattended window backs its account reads off instead of polling every second and a half',async()=>{
 // A present reader keeps the prompt interval, and it stays under the poll tick so drift cannot skip a read.
 assert.equal(idlePollAge(0),1_200);
 assert.equal(idlePollAge(59_999),1_200);
 // A minute without input is the first step back, and five minutes the second.
 assert.equal(idlePollAge(60_000),10_000);
 assert.equal(idlePollAge(299_999),10_000);
 assert.equal(idlePollAge(300_000),30_000);
 assert.equal(idlePollAge(3_600_000),30_000);
 // A clock that cannot be trusted must not silence the reader.
 assert.equal(idlePollAge(Number.NaN),1_200);
 assert.equal(idlePollAge(-1),1_200);
 // The feed honours the age it is given, so the ladder actually changes the request rate.
 const calls=[];const feed=new DesktopFeed({getIdentity:()=>owner,read:async({cursor})=>{calls.push(cursor);return {records:[note(cursor?'two':'one')],next_cursor:cursor?null:'two'};}});
 await feed.open();
 assert.equal(calls.length,1);
 await feed.refresh({background:true,maxAge:1_200});
 assert.equal(calls.length,1,'a read inside the age is skipped');
 await new Promise(resolve=>setTimeout(resolve,1_300));
 await feed.refresh({background:true,maxAge:1_200});
 assert.equal(calls.length,2,'a present reader is read again once the age passes');
 await feed.refresh({background:true,maxAge:30_000});
 assert.equal(calls.length,2,'an unattended window is not read again inside its longer age');
});
