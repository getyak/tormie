// Offline diagnostic. Run from the repository root with Node 22.18+.
// The last two lanes measure supplied clues, not a model's ability to discover them.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Store} from '../../server/store.mjs';
import {Library} from '../../server/library.mjs';
import {CardTools} from '../../server/card-tools.mjs';
import {createNoteLinks} from '../../server/note-links.mjs';

const directory=mkdtempSync(join(tmpdir(),'tormie-recall-'));
const store=new Store(directory);
try {
  store.library=new Library(store);
  const tools=new CardTools(store),links=createNoteLinks(store);
  const owner=store.createUser('runner@example.invalid','synthetic-password').id;
  const peer=store.createUser('peer@example.invalid','synthetic-password').id;
  const notes=new Map();
  function add(label,text,extra={},user=owner){
    const day=String(notes.size+1).padStart(2,'0');
    const note=store.createRecord(user,{text,captured_at:'2026-09-'+day+'T01:00:00Z',...extra},randomUUID());
    notes.set(note.id,label);
    return note;
  }
  const palette=add('palette','金丝雀调色板');
  const ferry=add('boat','青岛渡轮延期，临时改乘火车。');
  add('run','林知秋第一次和我在松柏桥晨跑。');
  add('tea','林知秋喜欢桂花茶，跑完常去桥头那家茶馆。');
  add('voice','周六录音',{kind:'audio',meta:{text_layer:'original_text',
    transcript:{text:'下次给林知秋带合照，记得洗两张。',derived:true,provider:'doubao'}}});
  add('trip','新渡轮的船舱很宽敞。');
  add('neighbor','松柏桥下修路，暂时不能骑车。');
  add('other','林秋喜欢红茶，不喜欢桂花茶。');
  add('film-plan','想看《千与千寻》，小林推荐的。');
  add('film-view','Spirited Away 看过了，配乐很喜欢。');
  add('expense','弄坏了陶瓷盖子，花了三百五。');
  add('ordinary','我朋友说下次想一起跑步。');
  add('peer','松柏桥 桂花茶 隔壁账号标记',{},peer);
  const gone=add('removed','松柏桥 桂花茶 已移除标记');
  store.deleteRecord(owner,gone.id,{expected_version:1},randomUUID());
  // Synthetic, owner-confirmed identity and title. These are NOT generated.
  store.library.collections.settings(owner,{mode:'read'});
  const contacts=store.library.contacts;
  contacts.decide(owner,'save',{profile:{name:'林知秋',alias:'小秋',tags:[],relationship:'跑友',
    company:'',email:'',phone:'',notes:''}},randomUUID());
  const filmTitles=new Map([['千与千寻','Spirited Away']]);
  const cases=[
    ['原词','松柏桥',['run','neighbor']],
    ['原词','陶瓷盖子',['expense']],
    ['转写','带合照',['voice']],
    ['同义','轮渡晚点',['boat'],'渡轮'],
    ['同义','船班误点',['boat'],'渡轮'],
    ['无词重叠','替换餐具的开销',['expense']],
    ['别名','小秋',['run','tea','voice'],'林知秋'],
    ['多条件','小秋 桂花茶',['tea'],'林知秋 桂花茶'],
    ['多条件','小秋 带合照',['voice'],'林知秋 带合照'],
    ['译名','千与千寻',['film-plan','film-view'],'Spirited Away'],
    ['无此记录','小秋 咖啡',[],'林知秋 咖啡'],
    ['已移除','已移除标记',[]],
    ['其他账号','隔壁账号标记',[]]
  ];
  function run(name,args,scope={kind:'library'}){
    const result=tools.execute(owner,'tormie_notes_'+name,args,{scope,inlineSearch:true,budget:16384});
    return result.items.map(({ref,match_kind})=>{
      const key=notes.get(ref.record_id);
      assert.ok(key && !['peer','removed'].includes(key),'Unexpected source');
      if(key==='voice')assert.equal(ref.coordinate,'derived_transcript');
      return {key,layer:ref.coordinate,version:ref.version,kind:match_kind};
    });
  }
  const timings={exact:0,hybrid:0,assisted:0,verified:0};
  const timed=(lane,fn)=>{const start=performance.now();const value=fn();timings[lane]+=performance.now()-start;return value;};
  const results=cases.map(([type,query,expected,clue])=>{
    const search=(mode,q=query)=>run('search',{query:q,mode,limit:3});
    const exact=timed('exact',()=>search('literal')),hybrid=timed('hybrid',()=>search('hybrid'));
    // Preserve the initial order. A verified clue is a second query only.
    const combined=[...hybrid,...(clue?timed('assisted',()=>search('hybrid',clue)):[])];
    const assisted=combined.filter((r,i)=>combined.findIndex(t=>t.key===r.key)===i).slice(0,3);
    // A narrow contrast: exact known aliases, retain other terms, no broad synonyms.
    const [first,...rest]=query.split(' ');
    const people=timed('verified',()=>contacts.search(owner,{query:first})).items.filter(r=>r.profile.alias===first);
    const alternate=people.length===1?[people[0].profile.name,...rest].join(' '):filmTitles.get(query);
    const narrow=alternate?timed('verified',()=>search('literal',alternate)):[];
    const merged=[...hybrid,...narrow];
    const verified=merged.filter((r,i)=>merged.findIndex(t=>t.key===r.key)===i).slice(0,3);
    return {type,query,expected,clue,alternate,exact,hybrid,assisted,verified};
  });
  const metrics={};
  for(const lane of ['exact','hybrid','assisted','verified']){
    let hit=0,total=0,returned=0,complete=0,emptyWithHits=0,positive=0,extra=0;
    for(const row of results){
      const found=new Set(row[lane].map(r=>r.key));
      const matches=row.expected.filter(k=>found.has(k)).length;
      total+=row.expected.length;
      returned+=found.size;
      hit+=matches;
      extra+=row[lane].filter(r=>!row.expected.includes(r.key)).length;
      if(row.expected.length){
        positive++;
        if(matches===row.expected.length)complete++;
      }else if(found.size)emptyWithHits++;
    }
    metrics[lane]={hit,total,returned,extra,positive,complete,emptyWithHits,negatives:cases.length-positive,
      personLookups:lane==='verified'?cases.length:0,
      searches:cases.length+(lane==='assisted'?cases.filter(c=>c[3]).length:
        lane==='verified'?results.filter(r=>r.alternate).length:0),
      latency_ms:{total:Math.round(timings[lane]*10)/10,mean:Math.round(timings[lane]/cases.length*100)/100}};
  }
  const ref=n=>({record_id:n.id,version:1});
  const linked=(n,scope)=>run('related',{seeds:[ref(n)],saved_only:true},scope);
  assert.deepEqual(linked(palette),[]);
  const link={version:1,record_id:ferry.id,other_version:1};
  const connection=links.change(owner,palette.id,link);
  assert.deepEqual(linked(palette).map(r=>r.key),['boat']);
  assert.deepEqual(linked(ferry).map(r=>r.key),['palette']);
  assert.deepEqual(linked(palette,{kind:'selected',refs:[ref(palette)]}),[]);
  store.updateRecord(owner,ferry.id,{expected_version:1,text:'青岛渡轮恢复运营。'},randomUUID());
  assert.equal(linked(palette)[0].version,1);
  links.change(owner,palette.id,{...link,remove:connection.id});
  assert.deepEqual(linked(palette),[]);
  assert.deepEqual(linked(ferry),[]);
  console.log(JSON.stringify({synthetic:true,metrics,results,savedLinks:'passed'},null,2));
} finally {
  store.close();
  rmSync(directory,{recursive:true,force:true});
}
