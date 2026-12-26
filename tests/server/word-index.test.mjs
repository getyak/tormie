import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../../server/store.mjs';
import { Library } from '../../server/library.mjs';
import { CardTools } from '../../server/card-tools.mjs';
import { WORD_TOOLS } from '../../packages/knowledge/card-schema.mjs';
import { WordEngine } from '../../server/word-engine.mjs';

const [words,cards,links]=WORD_TOOLS;
const ref=note=>({record_id:note.id,version:note.version});
function fixture(t){
  const directory=mkdtempSync(join(tmpdir(),'word-index-'));
  const store=new Store(directory);
  t.after(()=>{store.close();rmSync(directory,{recursive:true,force:true});});
  store.library=new Library(store);
  const user=store.createUser('words@example.invalid','synthetic-password').id;
  const tools=new CardTools(store);
  let serial=0;
  const add=(text,date,extra={})=>store.createRecord(user,{text,captured_at:date+'T18:00:00Z',...extra},'add-'+(++serial));
  const run=(name,args={},options={})=>tools.execute(user,name,args,{scope:{kind:'library'},budget:10000,...options});
  return {store,user,add,run};
}

test('word counts separate hits, calendar days, months and notes, with exact paginated readback',async t=>{
  const {run,add}=fixture(t);
  const old=add('误刷，误刷。人人人。ＡＲＴ art cart','2026-01-31');
  const other=add('误刷。误刷。artistic','2026-02-01');
  add('https://example.com/art','2026-03-01');
  const {items}=await run(words,{contains:'误'});
  assert.equal(items[0].term,'误刷');
  const args={term:'误刷',timeline:true,timezone:'Asia/Singapore',limit:1};
  const page=await run(cards,args);
  assert.deepEqual([page.stats.hits,page.stats.notes,page.stats.days,page.stats.active_months],[4,2,2,1]);
  assert.deepEqual(page.stats.months,{'2026-02':2});
  assert.equal(page.items[0].ref.record_id,other.id);
  const next=await run(cards,{...args,revision:page.revision,offset:page.next_offset});
  assert.equal(next.next_offset,null);
  assert.equal(run('tormie_notes_read',next.items[0].read_args).text,old.text);
  assert.equal((await run(words,{term:'人人'})).stats.hits,2);
  assert.equal((await run(words,{term:'aRt'})).stats.hits,2);
  assert.equal((await run(words,{term:'误删'})).stats.hits,0);
  assert.equal((await run(words,{term:'误刷'})).items,undefined);
  await assert.rejects(run(cards,{term:'a b'}),{code:'invalid_card_arguments'});
  await assert.rejects(run(links,{}),{code:'invalid_card_arguments'});
  await assert.rejects(run(links,{query:'Art',seed:ref(old)}),{code:'invalid_card_arguments'});
});

test('a saved seed ranks distinctive shared words and retrieves earlier versions only',async t=>{
  const {add,run}=fixture(t);
  const focus=add('一期一会。误刷。Garden','2026-01-03');
  add('Garden notebook','2026-02-01');
  const seed=add('一期一会。误刷。Garden project','2026-03-01');
  add('一期一会。Garden','2026-04-01');
  const result=await run(links,{seed:ref(seed)});
  assert.equal(result.total,2);
  assert.equal(result.items[0].ref.record_id,focus.id);
  assert.ok(result.items[0].matched_terms.includes('误刷'));
  assert.equal(run('tormie_notes_read',result.items[0].read_args).text,focus.text);
  assert.equal((await run(links,{query:'有关于误刷的记录吗'})).total,2);
  assert.equal((await run(links,{query:'Garden'})).total,4);
  assert.equal((await run(links,{seed:ref(focus)})).total,0);
  await assert.rejects(run(links,{seed:ref(seed)},{excludedSources:[ref(seed)]}),{code:'card_out_of_scope'});
});

test('several topics in a seed share the first results and remain stable across pages',async t=>{
  const {run,add}=fixture(t);
  for(let i=1;i<=21;i++)add('一期一会。','2026-01-'+String(i).padStart(2,'0'));
  for(let i=1;i<=17;i++)add('Orchard.','2026-02-'+String(i).padStart(2,'0'));
  add('Quince.','2026-03-01');
  const seed=add('一期一会。Quince orchard.','2026-04-01');
  const args={seed:ref(seed),limit:8};
  const result=await run(links,args);
  assert.equal(result.total,39);
  assert.deepEqual(new Set(result.items.slice(0,3).flatMap(x=>x.matched_terms)),new Set(['quince','orchard','一期一会']));
  const query=await run(links,{query:seed.text,limit:8});
  assert.ok(query.items.slice(0,4).some(x=>x.matched_terms.includes('一期一会')));
  const ids=page=>page.items.map(x=>x.ref.record_id);
  const all=[];
  let page=await run(links,{...args,limit:3});
  for(;;){
    all.push(...ids(page));
    if(page.next_offset==null)break;
    page=await run(links,{...args,limit:3,offset:page.next_offset,revision:page.revision});
  }
  assert.deepEqual(all.slice(0,8),ids(result));
  assert.equal(all.length,39);
  assert.equal(new Set(all).size,39);
  assert.ok(!all.includes(seed.id));
});

test('worker revalidates edits, exclusions, trash, restores, grants and frozen versions',async t=>{
  const {store,user,run,add}=fixture(t);
  const first=add('Secret blue','2026-01-01',{tags:['#Test/Scope']});
  const second=add('Secret green','2026-02-01');
  const peer=store.createUser('other@example.invalid','synthetic-password').id;
  store.createRecord(peer,{text:'Secret other'},'outside');
  const args={term:'secret'};
  const page=await run(cards,args);
  assert.equal(page.total,2);
  assert.equal((await run(words,{...args,filters:{tags:['Test']}})).stats.notes,1);
  assert.equal((await run(words,args,{excludedSources:[ref(first)]})).stats.notes,1);
  const pending=run(words,args);
  store.updateRecord(user,first.id,{expected_version:1,text:'Green only'},'edit');
  await assert.rejects(pending,{code:'word_index_changed'});
  await assert.rejects(run(cards,{...args,revision:page.revision,offset:1}),{code:'word_index_changed'});
  const scope={kind:'selected',refs:[ref(first)]};
  assert.equal((await run(cards,args,{scope})).items[0].preview,'Secret blue');
  assert.equal((await run(words,args)).stats.notes,1);
  const receipt=store.deleteRecord(user,second.id,{expected_version:1},'del');
  assert.equal((await run(words,args)).stats.notes,0);
  store.restoreRecord(user,second.id,{expected_deleted_at:receipt.deleted_at},'undo');
  assert.equal((await run(words,args)).stats.notes,1);
  store.db.prepare('INSERT INTO library_exclusions VALUES(?,?,?)').run(user,second.id,new Date().toISOString());
  assert.equal((await run(words,args)).stats.notes,0);
  assert.equal((await run(words,{}, {scope:{kind:'selected',refs:[]}})).coverage.visible,0);
});

test('word links honor the requested transcript without double-counting a written body',async t=>{
  const {add,run}=fixture(t);
  const old=add('tulips','2026-01-01');
  const seed=add('roses','2026-02-01',{kind:'audio',meta:{transcript:{derived:true,text:'tulips'}}});
  assert.equal((await run(words,{term:'tulips'})).stats.notes,1);
  assert.equal((await run(links,{seed:ref(seed)})).total,0);
  const spoken={...ref(seed),coordinate:'derived_transcript'};
  const matches=await run(links,{seed:spoken});
  assert.equal(matches.items[0].ref.record_id,old.id);
  const selected=await run(cards,{term:'tulips'},{scope:{kind:'selected',refs:[spoken]}});
  assert.equal(selected.items[0].ref.coordinate,'derived_transcript');
  assert.equal(selected.items[0].preview,'tulips');
});

test('one new card scans one body, a deletion subtracts hits, and discovery refreshes only after changes',()=>{
  const engine=new WordEngine(),now='2026-12-15T00:00:00Z',tomorrow='2026-12-16T00:00:00Z';
  const row=id=>({id,version:1,hash:String(id)});
  let reads=0;
  const read=()=>{reads++;return {text:'阅读。旅行。',coordinate:'original_text',captured_at:now};};
  const rows=Array.from({length:5000},(_,id)=>row(id));
  assert.equal(engine.synchronize(rows,read,now).scanned,5000);
  reads=0;
  rows.push(row(rows.length));
  assert.equal(engine.synchronize(rows,read,now).scanned,1);
  assert.equal(reads,1);
  rows.shift();
  assert.equal(engine.synchronize(rows,read,now).removed,1);
  assert.equal(engine.query({term:'旅行',action:'stats'},read,now).stats.notes,5000);
  assert.equal(reads,1);
  assert.equal(engine.synchronize(rows,read,tomorrow).rebuild,true);
  assert.equal(engine.synchronize(rows,read,'2026-12-17T00:00:00Z').rebuild,false);
});

test('new spellings link across saves before the next vocabulary refresh',async t=>{
  const {add,run}=fixture(t);
  add('阅读','2026-01-01');
  await run(words);
  const older=add('雾栖岛。','2026-02-01');
  const newer=add('雾栖岛。','2026-03-01');
  const listed=await run(words,{contains:'雾栖岛'});
  assert.deepEqual(listed.items.map(row=>[row.term,row.notes,row.hits]),[['雾栖岛',2,2]]);
  assert.equal((await run(words,{term:'雾栖岛'})).stats.notes,2);
  assert.equal((await run(links,{query:'雾栖岛'})).total,2);
  const matches=await run(links,{seed:ref(newer)});
  assert.equal(matches.items[0].ref.record_id,older.id);
});

test('warm words reuse the owner manifest, recheck external exclusions and never share selected versions',async t=>{
  const {store,user,run,add}=fixture(t);
  const a=add('云栖地。Leaf','2026-01-01');
  add('云栖地。Leaf','2026-01-02');
  const args={term:'云栖地'};
  assert.equal((await run(words,args)).stats.notes,2);
  const snapshot=store.words.recent;
  assert.ok(snapshot);
  assert.equal((await run(cards,args)).total,2);
  assert.equal(store.words.recent,snapshot);
  const selected={kind:'selected',refs:[ref(a)]};
  assert.equal((await run(cards,args,{scope:selected})).total,1);
  assert.equal((await run(cards,args)).total,2);
  const {DatabaseSync}=await import('node:sqlite');
  const external=new DatabaseSync(join(store.directory,'tormie.sqlite'));
  try {
    external.prepare('INSERT INTO library_exclusions VALUES(?,?,?)').run(user,a.id,new Date().toISOString());
  } finally {external.close();}
  assert.equal((await run(words,args)).stats.notes,1);
  assert.equal((await run(words,args,{scope:selected})).stats.notes,0);
  store.words.forget(user);
  assert.equal(store.words.recent,null);
});

test('unindexed matches cover indexed and pending notes, validate raw spelling and avoid other owners',async t=>{
  const {store,user,run,add}=fixture(t);
  const {flushNoteIndex}=await import('../../server/note-index.mjs');
  add('甲乙丙丁戊己庚辛。','2026-01-01');
  add('https://example.invalid/甲乙丙丁戊己庚辛','2026-01-02');
  const peer=store.createUser('words-peer@example.invalid','synthetic-password').id;
  store.createRecord(peer,{text:'甲乙丙丁戊己庚辛。'},'peer');
  flushNoteIndex(store);
  const args={term:'甲乙丙丁戊己庚辛'};
  assert.equal((await run(words,args)).stats.notes,1);
  const fresh=add('甲乙丙丁戊己庚辛。','2026-03-01');
  const result=await run(cards,args);
  assert.equal(result.total,2);
  assert.equal(result.items[0].ref.record_id,fresh.id);
  store.deleteRecord(user,fresh.id,{expected_version:1},'del-fresh');
  assert.equal((await run(words,args)).stats.notes,1);
});

test('a burst of saves schedules one background scan and a later edit scans only its new version',async t=>{
  const {store,add,user,run}=fixture(t);
  const index=store.words, execute=index.execute.bind(index);
  let notify;
  const next=()=>new Promise(resolve=>{notify=resolve;});
  index.execute=async(...args)=>{
    const res=await execute(...args);
    if(!args[2])notify(res);
    return res;
  };
  index.start();
  const keepAlive=setTimeout(()=>notify(null),30000);
  t.after(()=>clearTimeout(keepAlive));
  const first=next();
  const a=add('误刷。阅读','2026-01-01');
  add('误刷。写作','2026-02-01');
  assert.equal(index.timers.size,1);
  assert.equal((await first).scanned,2);
  const second=next();
  store.updateRecord(user,a.id,{text:'阅读',expected_version:1},'edit');
  assert.deepEqual(await second,{rebuild:false,scanned:1,removed:1});
  assert.equal((await run(words,{term:'误刷'})).stats.hits,1);
  assert.ok(index.dirty.has(user));
});

test('topic links count every eligible seed and rank recurring bridges to distinct non-seed notes',async t=>{
  const {run,add}=fixture(t);
  const options={noteResearchScope:{mode:'question',q:'柬埔寨',tag:'#Trip',captured_from:'2026-01-01T00:00:00Z'}};
  const trip=(text,date='2026-02-01')=>add(text,date,{tags:['#Trip']});
  const a=trip('柬埔寨，柬埔寨。金边。'+ '相机。'.repeat(40));
  const b=trip('柬埔寨。金边。');
  const c=trip('金边。渡轮。','2026-03-02');
  const d=trip('相机。镜头。');
  const e=trip('渡轮。买票。');
  const hidden=trip('金边。敏感。');
  trip('金边。敏感。','2025-12-01');
  add('金边。敏感。','2026-03-04');
  options.excludedSources=[ref(hidden)];
  const args={topic:'柬埔寨',limit:1};
  const page=await run(links,args,options);
  assert.deepEqual([page.stats.hits,page.stats.notes,page.total],[3,2,2]);
  const first=page.items[0];
  assert.equal(first.ref.record_id,c.id);
  assert.ok([a.id,b.id].includes(first.via.ref.record_id));
  assert.deepEqual([first.via.term,first.via.hits,first.via.notes,first.via.shared_notes],['金边',3,3,2]);
  assert.equal(run('tormie_notes_read',first.read_args,options).text,c.text);
  const next=await run(links,{...args,offset:page.next_offset,revision:page.revision},options);
  assert.equal(next.items[0].ref.record_id,d.id);
  assert.equal(next.next_offset,null);
  const third=await run(links,{topic:'金边'},options);
  assert.ok(third.items.some(item=>item.via.term==='渡轮'&&item.ref.record_id===e.id));
  assert.equal((await run(links,{topic:'空白'},options)).total,0);
  assert.equal((await run(links,args,{...options,scope:{kind:'selected',refs:[ref(a),ref(b)]}})).total,0);
  assert.equal((await run(links,args,{noteResearchScope:{q:'柬埔寨',match:'literal'}})).total,0);
  await assert.rejects(run(links,{...args,query:'test'}),{code:'invalid_card_arguments'});
});

test('topic links see newly indexed words, preserve passage offsets and keep restricted vocabularies separate',async t=>{
  const {run,add}=fixture(t);
  const q='柬埔寨',noteResearchScope={mode:'question',q};
  add('阅读','2026-02-01');
  await run(words);
  const origin=add('等待。'.repeat(1700)+'柬埔寨。雾栖岛。','2026-02-02',{tags:['#A']});
  const target=add('雾栖岛。','2026-02-03',{tags:['#B']});
  const result=await run(links,{topic:q},{noteResearchScope});
  const [hit]=result.items;
  assert.equal(hit.ref.record_id,target.id);
  assert.equal(hit.via.ref.record_id,origin.id);
  assert.ok(hit.via.offset>4000);
  assert.match(run('tormie_notes_read',{...hit.via.ref,offset:hit.via.offset},{noteResearchScope}).text,/雾栖岛/);
  const restricted=await run(links,{topic:q},{noteResearchScope:{...noteResearchScope,tag:'#A'}});
  assert.equal(restricted.stats.notes,1);
  assert.equal(restricted.total,0);
  assert.equal((await run(links,{topic:q},{noteResearchScope,excludedSources:[ref(origin)]})).stats.notes,0);
  assert.equal((await run(links,{topic:q},{noteResearchScope})).total,1);
});

test('legacy iOS selected words never count a caption as authorized transcript text', async t => {
  const { add, run } = fixture(t);
  const note = add('roses', '2026-02-01', { kind: 'audio', meta: {
    source: 'ios', transcript: { derived: true, text: 'tulips' }
  } });
  const scopeFor = coordinate => ({ scope: { kind: 'selected', refs: [{ ...ref(note), coordinate }] } });
  for (const [layer, included, excluded] of [
    ['derived_transcript', 'tulips', 'roses'], ['original_text', 'roses', 'tulips']
  ]) {
    const options = scopeFor(layer);
    assert.equal((await run(words, { term: excluded }, options)).stats.hits, 0);
    const page = await run(cards, { term: included }, options);
    assert.equal(page.items[0].ref.coordinate, layer);
    assert.equal(page.items[0].preview, included);
  }
});
