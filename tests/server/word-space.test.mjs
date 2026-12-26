import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Store } from '../../server/store.mjs';
import { LibraryPages } from '../../server/library-pages.mjs';
import { pageTools } from '../../packages/knowledge/page-tools.mjs';
import { wordStats } from '../../packages/knowledge/word-stats.mjs';
import { readNotes } from '../../scripts/word-space-source.mjs';
import { renderWordSpace, wordTable } from '../../packages/knowledge/word-space.mjs';

const note = (id, text, captured_at = '2026-12-14T16:00:00Z', fields = {}) => ({ id, text, captured_at, ...fields });
const opts = { asOf:'2026-12-15T01:00:00Z', watch:['一期一会','误刷','Alice'] };

test('counts distinct current notes, layers and local days, retaining explicit zeroes', () => {
  const meta = { transcript: { derived:true, text:'一期一会' } };
  const result = wordStats([
    note('a','一期一会，一期一会。Alice ALICE',undefined,{meta}),
    note('b','',undefined,{meta}),
    note('c','Malice. 一期一会','2026-11-15T15:59:59Z'),
    note('d','一期一会',undefined,{deleted_at:'2026-12-15'}),
    note('e','误刷',undefined,{excluded:true}),
    note('f','',undefined,{kind:'image'}),
    note('g','ALICE',undefined,{meta:{text_layer:'derived_transcript'}}),
  ],opts);
  const [phrase, alice, zero] = result.terms;
  assert.deepEqual(result.totals,{visible:5,written:2,transcripts:2,empty:1,recent:3,prior:1});
  assert.deepEqual([phrase.hits,phrase.notes,phrase.days,phrase.activeMonths,phrase.share],[4,3,2,2,.75]);
  assert.equal(phrase.delta,2/3-1);
  const table = wordTable(result);
  assert.match(table,/一期一会,指定,4,3,75.00%,2,2,2026-11-15,2026-12-15,2,1,1,2/);
  assert.equal(phrase.last,'2026-12-15');
  assert.deepEqual([alice.hits,alice.notes,zero.notes],[3,2,0]);
  assert.throws(()=>wordStats([note('a',''),note('a','abc')]),/one current/);
});

test('discovers an unseen phrase independently of watched strings and excludes URLs', () => {
  const notes = ['春','夏','秋','冬','昼','夜'].map((ch,i)=>note(String(i),ch+'雾栖岛'+ch+' https://ignored.example.org'));
  const result = wordStats(notes);
  assert.equal(result.terms.find(x=>x.term==='雾栖岛')?.notes,6);
  assert.ok(!result.terms.some(x=>x.term==='ignored'));
  assert.ok(result.terms.every(x=>x.delta===null));
});

test('CLI binds every page to the live account and fails on partial or cross-account scans',async () => {
  const user = { id:'same',email:'test@example.invalid' }, origin = 'https://example.invalid';
  const run = async (pages, live = user) => readNotes({ origin, email:user.email, request:async args => {
    if (args.includes('status')) return {connected:true,account:user,origin};
    assert.ok(args.includes(user.id) && args.includes(user.email) && args.includes(origin));
    if (args.includes('session')) return {user:live};
    return pages.shift();
  }});
  const first = {total:2,records:[{user_id:'same',id:'a'}],next_cursor:'next'};
  const second = {total:2,records:[{user_id:'same',id:'b'}],next_cursor:null};
  assert.equal((await run([first,second])).length,2);
  await assert.rejects(run([], {...user,id:'alien'}),/mismatch/);
  await assert.rejects(run([second]),/Incomplete/);
  await assert.rejects(run([first,first]),/identity/);
  await assert.rejects(run([first,{...second,records:[{user_id:'alien',id:'b'}]}]),/identity/);
  await assert.rejects(run([first,{...second,total:3}]),/changed/);
});

test('5,000 synthetic notes round-trip through private Library Pages without original text', t => {
  const notes = Array.from({length:5000},(_,i)=>note(String(i),i%10?'Summer garden':'一期一会。Some private sentence.'));
  const stats = wordStats(notes,opts);
  assert.equal(stats.terms.find(t=>t.term==='一期一会').notes,500);
  const content = renderWordSpace(stats);
  assert.doesNotMatch(content,/private sentence|<script/i);
  const dir = mkdtempSync(join(tmpdir(),'word-space-')), store = new Store(dir);
  t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true});});
  const owner = store.createUser('words@example.invalid','synthetic-password').id;
  const pages = new LibraryPages(store);
  const call = (user,action,input) => pages.execute(user,pageTools.find(x=>x.action===action),input,{key:'words-'+action});
  const {id} = call(owner,'create',{title:'Words',format:'html',content});
  let offset=0, html='';
  while(offset!==null){
    const page=call(owner,'read',{id,offset,length:2000});
    html+=page.content;
    offset=page.next_offset;
  }
  assert.equal(html,content);
  assert.throws(()=>call('someone-else','read',{id}),{code:'page_not_found'});
});

test('a large, searchable synthetic index fits the static Space and refreshes with revision checks', t => {
  const stats = wordStats([note('a','一期一会')],opts);
  const sample = stats.terms[0];
  stats.terms = Array.from({length:11000},(_,i)=>({...sample,method:'word',term:'term'+i}));
  const content = renderWordSpace(stats);
  assert.ok(content.includes('id="index"') && content.includes('term10999'));
  assert.ok(content.length<=2_000_000);
  const dir = mkdtempSync(join(tmpdir(),'word-index-')), store = new Store(dir);
  t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true});});
  const user = store.createUser('synthetic@example.invalid','synthetic-password').id;
  const pages = new LibraryPages(store);
  const call = (action,input,key) => pages.execute(user,pageTools.find(x=>x.action===action),input,{key,full:true});
  const {id} = call('create',{title:'Words',format:'html',content},'index-create');
  assert.equal(call('read',{id}).content,content);
  assert.equal(call('read',{id}).reviewed,false);
  assert.equal(call('update',{id,expected_revision:1,title:'Word index'},'index-title').revision,2);
  assert.throws(()=>call('update',{id,expected_revision:1,content},'index-stale'),{code:'stale_page'});
});

test('no history is silently pooled and no-text snapshots have no invented percentage',()=>{
  const a=note('a','Case',undefined,{user_id:'u1'}), b=note('b','Case',undefined,{user_id:'u2'});
  assert.throws(()=>wordStats([a,b]),/Mixed workspaces/);
  const blank=wordStats([note('a','  ')],opts);
  assert.equal(blank.analyzed,0);
  assert.ok(blank.terms.every(t=>t.share===null && t.delta===null));
  assert.doesNotMatch(renderWordSpace(blank),/NaN|undefined/);
});
