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
import {RunService} from '../../server/runs.mjs';
import {searchCuratedMemory} from '../../server/memory-search.mjs';
import {LibraryPages} from '../../server/library-pages.mjs';
import {pageTools} from '../../packages/knowledge/page-tools.mjs';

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
  const runNote=add('run','林知秋第一次和我在松柏桥晨跑。');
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
  const pdfText='BT /F1 12 Tf (Synthetic mangrove invoice) Tj ET';
  const pdfBytes=Buffer.from('%PDF-1.4\n1 0 obj\n<< /Length '+Buffer.byteLength(pdfText)+' >>\nstream\n'+pdfText+'\nendstream\nendobj\n%%EOF');
  const invoiceAsset=store.createAsset(owner,{filename:'2026年发票-扫描.pdf',mimeType:'application/pdf',bytes:pdfBytes});
  const memoAsset=store.createAsset(owner,{filename:'票据说明.txt',mimeType:'text/plain',bytes:Buffer.from('票据备注：青柠罗勒意面午餐。')});
  add('invoice','票据归档图片',{kind:'image',assets:[invoiceAsset,memoAsset]});
  const placeOnly=add('place-only','今天散步很舒服。');
  store.db.prepare('INSERT INTO record_places VALUES(?,?,?,?,?,?)').run(owner,placeOnly.id,'captured','osm:node/1',
    JSON.stringify({id:'osm:node/1',label:'银沙滩',aliases:['银沙滩']}),JSON.stringify(['银沙滩','yinshatan']));
  add('peer','松柏桥 桂花茶 隔壁账号标记',{},peer);
  const gone=add('removed','松柏桥 桂花茶 已移除标记');
  store.deleteRecord(owner,gone.id,{expected_version:1},randomUUID());
  add('sleep','最近晚上总是失眠，凌晨三点还睡不着。');
  add('rent','房东说下个月房租涨了，要重新记账。');
  add('medical','明天去诊所挂号，牙有点疼。');
  add('gift','朋友生日我准备了伴手礼。');
  add('pet','小猫今天不吃饭，宠物医院说可能感冒。');
  add('interview','明天有个工作面试，要准备自我介绍。');
  // Synthetic, owner-confirmed identity and title. These are NOT generated.
  store.library.collections.settings(owner,{mode:'read'});
  const contacts=store.library.contacts;
  contacts.decide(owner,'save',{profile:{name:'林知秋',alias:'小秋',tags:[],relationship:'跑友',
    company:'',email:'',phone:'',notes:'喜欢桂花茶，周末常去桥头茶馆。'}},randomUUID());
  contacts.decide(owner,'save',{profile:{name:'陈默',alias:'Xiao Qiu',tags:[],relationship:'同事',
    company:'',email:'',phone:'',notes:'喜欢摄影，上次一起去青岛拍渡轮。'}},randomUUID());
  contacts.decide(owner,'save',{profile:{name:'周予安',alias:'',tags:[],relationship:'邻居',
    company:'',email:'',phone:'',notes:'帮我照看猫，搬家时送过陶瓷盖子。'}},randomUUID());
  const feedFound=store.listRecords(owner,{q:'小秋',match:'keywords',limit:20}).records.map(record=>notes.get(record.id)).filter(Boolean);
  const feedMedia=Object.fromEntries([
    ['语音',['voice']],
    ['照片',['invoice']],
    ['语音 带合照',['voice']],
    ['照片 发票',['invoice']]
  ].map(([query,expected])=>{
    const found=store.listRecords(owner,{q:query,match:'keywords',limit:20}).records.map(record=>notes.get(record.id)).filter(Boolean);
    return [query,{query,keys:found,expected,hit:expected.filter(key=>found.includes(key)).length,total:expected.length,
      extra:found.filter(key=>!expected.includes(key)).length}];
  }));
  const feedAliasExpected=['run','tea','voice'];
  const feedAlias={query:'小秋',keys:feedFound,expected:feedAliasExpected,
    hit:feedAliasExpected.filter(key=>feedFound.includes(key)).length,total:feedAliasExpected.length,
    extra:feedFound.filter(key=>!feedAliasExpected.includes(key)).length};
  const feedConcepts=Object.fromEntries([
    ['budgeting',['rent']],
    ['see a doctor',['medical']],
    ['sleep quality',['sleep']],
    ['budgeting coffee',[]]
  ].map(([query,expected])=>{
    const found=store.listRecords(owner,{q:query,match:'keywords',limit:20}).records.map(record=>notes.get(record.id)).filter(Boolean);
    return [query,{query,keys:found,expected,hit:expected.filter(key=>found.includes(key)).length,total:expected.length,
      extra:found.filter(key=>!expected.includes(key)).length}];
  }));
  const filmTitles=new Map([['千与千寻','Spirited Away']]);
  const cases=[
    ['原词','松柏桥',['run','neighbor']],
    ['原词','陶瓷盖子',['expense']],
    ['转写','带合照',['voice']],
    ['同义','轮渡晚点',['boat'],'渡轮'],
    ['同义','船班误点',['boat'],'渡轮'],
    ['无词重叠','替换餐具的开销',['expense'],undefined,['陶瓷盖子 三百五']],
    ['别名','小秋',['run','tea','voice'],'林知秋'],
    ['多条件','小秋 桂花茶',['tea'],'林知秋 桂花茶'],
    ['多条件','小秋 带合照',['voice'],'林知秋 带合照'],
    ['译名','千与千寻',['film-plan','film-view'],'Spirited Away',['Spirited Away']],
    ['无此记录','小秋 咖啡',[],'林知秋 咖啡'],
    ['已移除','已移除标记',[]],
    ['其他账号','隔壁账号标记',[]]
  ];
  function run(name,args,scope={kind:'library'}){
    const result=tools.execute(owner,'tormie_notes_'+name,args,{scope,inlineSearch:true,budget:16384});
    return result.items.map(({ref,match_kind,matched_expansion})=>{
      const key=notes.get(ref.record_id);
      assert.ok(key && !['peer','removed'].includes(key),'Unexpected source');
      if(key==='voice'&&match_kind!=='media')assert.equal(ref.coordinate,'derived_transcript');
      return {key,layer:ref.coordinate,version:ref.version,kind:match_kind,...(matched_expansion?{expansion:matched_expansion}:{})};
    });
  }
  const timings={exact:0,auto:0,hybrid:0,expanded:0,assisted:0,verified:0};
  const latencySamples=Object.fromEntries(Object.keys(timings).map(lane=>[lane,[]]));
  const round=(value,digits=4)=>Math.round(value*10**digits)/10**digits;
  const percentile=(values,p)=>{if(!values.length)return null;const sorted=[...values].sort((a,b)=>a-b),index=(sorted.length-1)*p,low=Math.floor(index),high=Math.ceil(index);return Math.round((sorted[low]+(sorted[high]-sorted[low])*(index-low))*100)/100;};
  const timed=(lane,fn)=>{const start=performance.now();const value=fn();const elapsed=performance.now()-start;timings[lane]+=elapsed;latencySamples[lane].push(elapsed);return value;};
  const results=cases.map(([type,query,expected,clue,expansions])=>{
    const search=(mode,q=query,extra={})=>run('search',{query:q,mode,limit:3,...extra});
    const auto=timed('auto',()=>run('search',{query,limit:3}));
    const exact=timed('exact',()=>search('literal')),hybrid=timed('hybrid',()=>search('hybrid'));
    const expanded=expansions?timed('expanded',()=>search('hybrid',query,{expansions})):hybrid;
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
    return {type,query,expected,clue,expansions,alternate,auto,exact,hybrid,expanded,assisted,verified};
  });
  const metrics={};
  const conceptCases=[
    ['失眠改写','翻来覆去睡不着',['sleep']],
    ['租房预算','租房预算',['rent']],
    ['就医','去医院看牙',['medical']],
    ['生日礼物','生日礼物',['gift']],
    ['宠物生病','狗狗生病了',['pet']],
    ['面试准备','面试准备',['interview']]
  ];
  const conceptResults=conceptCases.map(([type,query,expected])=>{
    const found=run('search',{query,mode:'hybrid',limit:3}).map(row=>({key:row.key,kind:row.kind}));
    return {type,query,expected,found};
  });
  let conceptHit=0,conceptTotal=0,conceptExtra=0,conceptComplete=0,conceptPositive=0;
  for(const row of conceptResults){
    const keys=new Set(row.found.map(item=>item.key));
    conceptTotal+=row.expected.length;
    conceptHit+=row.expected.filter(key=>keys.has(key)).length;
    conceptExtra+=row.found.filter(item=>!row.expected.includes(item.key)).length;
    if(row.expected.length){conceptPositive++;if(row.expected.every(key=>keys.has(key)))conceptComplete++;}
  }
  const concepts={hit:conceptHit,total:conceptTotal,extra:conceptExtra,positive:conceptPositive,complete:conceptComplete};
  for(const lane of ['exact','auto','hybrid','expanded','assisted','verified']){
    let hit=0,total=0,returned=0,complete=0,emptyWithHits=0,positive=0,extra=0,allVersioned=true;
    const hitLayers={},hitKinds={},returnedLayers={},returnedKinds={};
    const count=(bucket,key)=>bucket[key]=(bucket[key]??0)+1;
    for(const row of results){
      const found=new Set(row[lane].map(r=>r.key));
      const matches=row.expected.filter(k=>found.has(k)).length;
      total+=row.expected.length;
      returned+=found.size;
      hit+=matches;
      extra+=row[lane].filter(r=>!row.expected.includes(r.key)).length;
      for(const item of row[lane]){
        if(!Number.isInteger(item.version)||item.version<1||typeof item.layer!=='string')allVersioned=false;
        count(returnedKinds,item.kind??'unknown');count(returnedLayers,item.layer??'unknown');
        if(row.expected.includes(item.key)){count(hitKinds,item.kind??'unknown');count(hitLayers,item.layer??'unknown');}
      }
      if(row.expected.length){
        positive++;
        if(matches===row.expected.length)complete++;
      }else if(found.size)emptyWithHits++;
    }
    const lookups=lane==='verified'?cases.length:0;
    const searches=cases.length+(lane==='assisted'?cases.filter(c=>c[3]).length:
      lane==='verified'?results.filter(r=>r.alternate).length:0);
    const negativeCases=cases.length-positive;
    const samples=latencySamples[lane];
    metrics[lane]={hit,total,returned,extra,positive,complete,emptyWithHits,negatives:negativeCases,
      recall:round(total?hit/total:1),precision:round(returned?hit/returned:(hit===total?1:0)),
      complete_rate:round(positive?complete/positive:1),negative_clean_rate:round(negativeCases?1-emptyWithHits/negativeCases:1),
      personLookups:lookups,searches,toolCalls:searches+lookups,modelCalls:0,
      latency_ms:{total:Math.round(timings[lane]*10)/10,mean:Math.round(timings[lane]/cases.length*100)/100,
        p50:percentile(samples,0.5),p95:percentile(samples,0.95),samples:samples.length},
      credibility:{all_versioned:allVersioned,hit_layers:hitLayers,hit_kinds:hitKinds,
        returned_layers:returnedLayers,returned_kinds:returnedKinds,
        expansion_hits:lane==='expanded'?results.flatMap(row=>row.expanded).filter(item=>item.expansion).length:0}};
  }
  const scorecard=Object.fromEntries(Object.entries(metrics).map(([lane,value])=>[lane,{
    recall:value.recall,precision:value.precision,complete_rate:value.complete_rate,
    negative_clean_rate:value.negative_clean_rate,extra:value.extra,
    tool_calls:value.toolCalls,model_calls:value.modelCalls,
    latency_p50_ms:value.latency_ms.p50,latency_p95_ms:value.latency_ms.p95,
    all_versioned:value.credibility.all_versioned
  }]));
  const peopleCases=[
    ['原词','小秋',['林知秋']],
    ['原词','林知秋',['林知秋']],
    ['记忆','桂花茶',['林知秋']],
    ['不完整','喜欢桂花茶的跑友',['林知秋']],
    ['口语','那个喜欢桂花茶的朋友',['林知秋']],
    ['多条件','摄影 同事',['陈默']],
    ['拼写','xiao qiu',['陈默']],
    ['无此记录','咖啡',[]]
  ];
  const peopleResults=peopleCases.map(([type,query,expected])=>{
    const started=performance.now();
    const names=contacts.search(owner,{query}).items.map(item=>item.profile.name);
    return {type,query,expected,found:names,ms:Math.round((performance.now()-started)*100)/100};
  });
  let peopleHit=0,peopleTotal=0,peopleReturned=0,peopleExtra=0,peopleComplete=0,peoplePositive=0;
  for(const row of peopleResults){
    const found=new Set(row.found);
    peopleTotal+=row.expected.length;
    peopleReturned+=found.size;
    peopleHit+=row.expected.filter(name=>found.has(name)).length;
    peopleExtra+=row.found.filter(name=>!row.expected.includes(name)).length;
    if(row.expected.length){peoplePositive++;if(row.expected.every(name=>found.has(name)))peopleComplete++;}
  }
  const peopleMs=peopleResults.map(row=>row.ms);
  const people={hit:peopleHit,total:peopleTotal,returned:peopleReturned,extra:peopleExtra,
    positive:peoplePositive,complete:peopleComplete,toolCalls:peopleCases.length,modelCalls:0,
    latency_ms:{total:Math.round(peopleMs.reduce((sum,value)=>sum+value,0)*10)/10,mean:Math.round(peopleMs.reduce((sum,value)=>sum+value,0)/peopleCases.length*100)/100}};
  const recallKeys = result => result.evidence.map(item => notes.get(item.source?.record_id)).filter(Boolean);
  const expectedRecall = ['run','tea'];
  const recallLane = terms => {
    const keys = recallKeys(store.library.recall(owner,{question:'小秋喜欢什么茶？',terms}));
    return {keys,hit:expectedRecall.filter(key => keys.includes(key)).length,total:expectedRecall.length,
      extra:[...new Set(keys)].filter(key => !expectedRecall.includes(key)).length};
  };
  const conceptKeys=recallKeys(store.library.recall(owner,{question:'sleep quality'}));
  const libraryRecall = {alias:recallLane(['小秋']),literal:recallLane(['林知秋']),
    concept:{keys:conceptKeys,hit:conceptKeys.includes('sleep')?1:0,total:1,extra:conceptKeys.filter(key=>key!=='sleep').length}};
  store.library.collections.write(owner,'put',{category:'film',title:'桂花茶之夜',summary:'林知秋推荐的生日礼物电影',fields_json:JSON.stringify({status:'Want to watch'})},'owner');
  const collectionCases=[
    ['原名','林知秋',['collection']],
    ['别名','小秋',['collection']],
    ['关系','跑友',['collection']],
    ['概念','birthday gift',['collection']],
    ['无此条目','小秋 咖啡',[]]
  ];
  const collectionResults=collectionCases.map(([type,query,expected])=>{
    const found=store.library.collections.browse(owner,{query,category:'film'},store.library.collections.types(owner),'owner').items
      .map(item=>item.title==='桂花茶之夜'?'collection':'other');
    return {type,query,expected,found};
  });
  let collectionHit=0,collectionTotal=0,collectionReturned=0,collectionExtra=0,collectionPositive=0,collectionComplete=0;
  for(const row of collectionResults){
    const found=new Set(row.found);
    collectionTotal+=row.expected.length;collectionReturned+=found.size;
    collectionHit+=row.expected.filter(key=>found.has(key)).length;
    collectionExtra+=row.found.filter(key=>!row.expected.includes(key)).length;
    if(row.expected.length){collectionPositive++;if(row.expected.every(key=>found.has(key)))collectionComplete++;}
  }
  const collectionsSearch={hit:collectionHit,total:collectionTotal,returned:collectionReturned,extra:collectionExtra,positive:collectionPositive,complete:collectionComplete};
  const placeCases=[
    ['地点','银沙滩',['place-only']],
    ['地点线索','银沙滩 散步',['place-only']],
    ['地点短语','在银沙滩散步',['place-only']]
  ];
  const placeResults=placeCases.map(([type,query,expected])=>{
    const found=run('search',{query,mode:'hybrid',limit:5}).map(row=>({key:row.key,kind:row.kind}));
    return {type,query,expected,found};
  });
  let placeHit=0,placeTotal=0,placeExtra=0,placeComplete=0,placePositive=0;
  for(const row of placeResults){
    const keys=new Set(row.found.map(item=>item.key));
    placeTotal+=row.expected.length;
    placeHit+=row.expected.filter(key=>keys.has(key)).length;
    placeExtra+=row.found.filter(item=>!row.expected.includes(item.key)).length;
    if(row.expected.length){placePositive++;if(row.expected.every(key=>keys.has(key)))placeComplete++;}
  }
  const placeSearch={hit:placeHit,total:placeTotal,extra:placeExtra,positive:placePositive,complete:placeComplete};
  const mediaCases=[
    ['语音','语音',['voice']],
    ['照片','照片',['invoice']],
    ['附件','附件',['invoice']],
    ['混合语音','语音 带合照',['voice']],
    ['混合照片','照片 发票',['invoice']],
    ['混合词','语音 咖啡',[]]
  ];
  const mediaResults=mediaCases.map(([type,query,expected])=>{
    const found=run('search',{query,mode:'hybrid',limit:5}).map(row=>({key:row.key,kind:row.kind}));
    return {type,query,expected,found};
  });
  let mediaHit=0,mediaTotal=0,mediaExtra=0,mediaComplete=0,mediaPositive=0;
  for(const row of mediaResults){
    const keys=new Set(row.found.map(item=>item.key));
    mediaTotal+=row.expected.length;
    mediaHit+=row.expected.filter(key=>keys.has(key)).length;
    mediaExtra+=row.found.filter(item=>!row.expected.includes(item.key)).length;
    if(row.expected.length){mediaPositive++;if(row.expected.every(key=>keys.has(key)))mediaComplete++;}
  }
  const mediaSearch={hit:mediaHit,total:mediaTotal,extra:mediaExtra,positive:mediaPositive,complete:mediaComplete};
  const attachmentCases=[
    ['文件名词项','发票 扫描',['invoice']],
    ['文件全名','扫描.pdf',['invoice']],
    ['附件正文','青柠罗勒',['invoice']],
    ['PDF正文','mangrove',['invoice']],
    ['无此附件','报销材料',[]]
  ];
  const attachmentResults=attachmentCases.map(([type,query,expected])=>{
    const found=run('search',{query,mode:'hybrid',limit:3}).map(row=>({key:row.key,kind:row.kind,layer:row.layer}));
    return {type,query,expected,found};
  });
  let attachmentHit=0,attachmentTotal=0,attachmentReturned=0,attachmentExtra=0,attachmentComplete=0,attachmentPositive=0;
  for(const row of attachmentResults){
    const keys=new Set(row.found.map(item=>item.key));
    attachmentTotal+=row.expected.length;
    attachmentReturned+=keys.size;
    attachmentHit+=row.expected.filter(key=>keys.has(key)).length;
    attachmentExtra+=row.found.filter(item=>!row.expected.includes(item.key)).length;
    if(row.expected.length){attachmentPositive++;if(row.expected.every(key=>keys.has(key)))attachmentComplete++;}
  }
  const attachment={hit:attachmentHit,total:attachmentTotal,returned:attachmentReturned,extra:attachmentExtra,
    positive:attachmentPositive,complete:attachmentComplete};
  const realNow=Date.now;
  const timeNow=Date.parse('2026-09-20T12:00:00Z');
  Date.now=()=>timeNow;
  let timeRangeResults;
  try{
    timeRangeResults=[
      ['本月','松柏桥',{relative:{range:'this_month',timezone:'UTC'}},['run','neighbor']],
      ['上个月','松柏桥',{relative:{range:'last_month',timezone:'UTC'}},[]],
      ['去年','松柏桥',{relative:{range:'last_year',timezone:'UTC'}},[]]
    ].map(([type,query,filters,expected])=>{
      const found=run('search',{query,filters,limit:5}).map(row=>row.key);
      return {type,query,filters,expected,found};
    });
  } finally { Date.now=realNow; }
  let timeHit=0,timeTotal=0,timeExtra=0,timeComplete=0,timePositive=0;
  for(const row of timeRangeResults){
    const found=new Set(row.found);
    timeTotal+=row.expected.length;
    timeHit+=row.expected.filter(key=>found.has(key)).length;
    timeExtra+=row.found.filter(key=>!row.expected.includes(key)).length;
    if(row.expected.length){timePositive++;if(row.expected.every(key=>found.has(key)))timeComplete++;}
  }
  const timeRange={hit:timeHit,total:timeTotal,extra:timeExtra,positive:timePositive,complete:timeComplete,
    results:timeRangeResults};
  const pageStorePages=new LibraryPages(store), pageTool=action=>pageTools.find(item=>item.action===action);
  pageStorePages.library=store.library;
  const pageCreate=(title,format,text)=>pageStorePages.execute(owner,pageTool('create'),{title,format,content:text},{key:randomUUID()}).id;
  const htmlPage=pageCreate('季度回顾','html','<h1>预算规划</h1><p>报销流程说明会 &amp; 附件</p>');
  const blockPage=pageCreate('旅行清单','blocks',JSON.stringify([{type:'heading',text:'青岛行程'},{type:'text',text:'记得带充电器'}]));
  const aliasPage=pageCreate('朋友推荐','blocks',JSON.stringify([{type:'text',text:'林知秋推荐了桂花茶'}]));
  const pageCases=[
    ['标题','季度回顾',[htmlPage]],
    ['正文','报销流程',[htmlPage]],
    ['多词','预算 附件',[htmlPage]],
    ['块文本','充电器',[blockPage]],
    ['别名','小秋',[aliasPage]],
    ['关系','跑友',[aliasPage]],
    ['概念','trip 充电器',[blockPage]],
    ['无此页','不存在的词',[]]
  ];
  const pageResults=pageCases.map(([type,query,expected])=>{
    const found=pageStorePages.execute(owner,pageTool('list'),{query}).items.map(item=>item.id);
    return {type,query,expected,found};
  });
  let pageHit=0,pageTotal=0,pageReturned=0,pageExtra=0,pageComplete=0,pagePositive=0;
  for(const row of pageResults){
    const found=new Set(row.found);
    pageTotal+=row.expected.length;
    pageReturned+=found.size;
    pageHit+=row.expected.filter(id=>found.has(id)).length;
    pageExtra+=row.found.filter(id=>!row.expected.includes(id)).length;
    if(row.expected.length){pagePositive++;if(row.expected.every(id=>found.has(id)))pageComplete++;}
  }
  const pages={hit:pageHit,total:pageTotal,returned:pageReturned,extra:pageExtra,
    positive:pagePositive,complete:pageComplete};
  const memoryItems=[
    {id:'travel',title:'旅行偏好',text:'坐飞机时喜欢靠窗座位。'},
    {id:'drink',title:'饮品',text:'平时喝乌龙茶。'},
    {id:'person',title:'朋友',text:'林知秋喜欢桂花茶。'},
    {id:'boring',title:'待办',text:'整理书架上的旧照片。'}
  ];
  const memoryDirectory=contacts.identities(owner);
  const memoryCases=[
    ['原词','旅行偏好',['travel']],
    ['多词','旅行 靠窗',['travel']],
    ['标点','靠窗座位？',['travel']],
    ['别名','小秋',['person']],
    ['概念','trip 靠窗',['travel']],
    ['无此记录','乌龙茶 咖啡',[]]
  ];
  const memoryResults=memoryCases.map(([type,query,expected])=>{
    const found=searchCuratedMemory(memoryItems,query,{aliasDirectory:memoryDirectory}).map(item=>item.id);
    return {type,query,expected,found};
  });
  let memoryHit=0,memoryTotal=0,memoryReturned=0,memoryExtra=0,memoryComplete=0,memoryPositive=0;
  for(const row of memoryResults){
    const found=new Set(row.found);
    memoryTotal+=row.expected.length;
    memoryReturned+=found.size;
    memoryHit+=row.expected.filter(key=>found.has(key)).length;
    memoryExtra+=row.found.filter(key=>!row.expected.includes(key)).length;
    if(row.expected.length){memoryPositive++;if(row.expected.every(key=>found.has(key)))memoryComplete++;}
  }
  const memory={hit:memoryHit,total:memoryTotal,returned:memoryReturned,extra:memoryExtra,
    positive:memoryPositive,complete:memoryComplete};
  const runs=new RunService({store,config:{ai:{}}});
  const chat=runs.agents.contexts.topic(owner,'tormie',{title:'季度复盘计划'});
  const chatMessage=store.createMessage(owner,{conversation_id:chat.id,text:'我们下周讨论预算方案和发布时间。'},randomUUID());
  const aliasMessage=store.createMessage(owner,{conversation_id:chat.id,text:'林知秋周五会带桂花茶和相册。'},randomUUID());
  const reverseAliasMessage=store.createMessage(owner,{conversation_id:chat.id,text:'小秋说明天顺路取书。'},randomUUID());
  const oldChatMessage=store.createMessage(owner,{conversation_id:chat.id,text:'较早的露营路线讨论。'},randomUUID());
  store.db.prepare('UPDATE messages SET created_at=? WHERE id=?').run('2026-01-15T08:00:00Z',oldChatMessage.id);
  store.createMessage(owner,{conversation_id:chat.id,text:'无关的测试记录。'},randomUUID());
  runs.conversationTools.library=store.library;
  const conversationCases=[
    ['原词','讨论预算',['message']],
    ['多词','预算 发布',['message']],
    ['标点','预算方案？',['message']],
    ['口语','上次说的 预算 发布',['message']],
    ['标题','季度 复盘',['title']],
    ['别名','小秋 桂花茶',['alias-message']],
    ['别名反向','林知秋 取书',['alias-reverse']],
    ['时间范围','露营',['old-message'],{since:'2026-01-01T00:00:00Z',until:'2026-02-01T00:00:00Z'}],
    ['时间范围外','露营',[],{since:'2026-02-01T00:00:00Z',until:'2026-03-01T00:00:00Z'}],
    ['仅时间范围',undefined,['old-message'],{since:'2026-01-01T00:00:00Z',until:'2026-02-01T00:00:00Z'}],
    ['概念','budgeting',['message']],
    ['无此记录','预算 咖啡',[]]
  ];
  const conversationResults=conversationCases.map(([type,query,expected,options={}])=>{
    const started=performance.now();
    const rows=runs.conversationTools.execute(owner,'tormie_conversations_search',{...(query!==undefined?{query}:{}),...options},{scopes:['messages:read']}).matches;
    const found=rows.map(row=>row.message_id?(row.message_id===chatMessage.id?'message':row.message_id===aliasMessage.id?'alias-message':row.message_id===reverseAliasMessage.id?'alias-reverse':row.message_id===oldChatMessage.id?'old-message':'other-message'):
      row.title_hash?(row.conversation_id===chat.id?'title':'other-title'):'other');
    return {type,query,expected,found,ms:Math.round((performance.now()-started)*100)/100};
  });
  let chatHit=0,chatTotal=0,chatReturned=0,chatExtra=0,chatComplete=0,chatPositive=0;
  for(const row of conversationResults){
    const found=new Set(row.found);
    chatTotal+=row.expected.length;
    chatReturned+=found.size;
    chatHit+=row.expected.filter(key=>found.has(key)).length;
    chatExtra+=row.found.filter(key=>!row.expected.includes(key)).length;
    if(row.expected.length){chatPositive++;if(row.expected.every(key=>found.has(key)))chatComplete++;}
  }
  const conversations={hit:chatHit,total:chatTotal,returned:chatReturned,extra:chatExtra,
    positive:chatPositive,complete:chatComplete};
  const ref=n=>({record_id:n.id,version:1});
  const relatedPeople=run('related',{seeds:[ref(runNote)],limit:10}).map(row=>row.key);
  const relatedExpected=['tea','voice','neighbor'];
  const relatedPeopleMetrics={keys:relatedPeople,expected:relatedExpected,
    hit:relatedExpected.filter(key=>relatedPeople.includes(key)).length,total:relatedExpected.length,
    extra:relatedPeople.filter(key=>!relatedExpected.includes(key)).length};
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
  const savedRunText='林知秋第一次和我在松柏桥晨跑。',savedFerryText='青岛渡轮延期，临时改乘火车。';
  const savedDraft={task:'整理周末出行要带的装备',
    refs:[{record_id:runNote.id,version:runNote.version},{record_id:ferry.id,version:ferry.version}],
    groups:[{title:'露营装备',members:[{record_id:runNote.id,version:runNote.version}],rationale:'帐篷和炉具'}],
    evidence:[
      {ref:{record_id:runNote.id,version:runNote.version},preview:savedRunText,range_codepoints:[0,[...savedRunText].length]},
      {ref:{record_id:ferry.id,version:ferry.version},preview:savedFerryText,range_codepoints:[0,[...savedFerryText].length]}
    ]};
  const savedCollection=tools.execute(owner,'tormie_collection_save',{title:'周末露营准备合集',draft:savedDraft,reviewed:true,expected_revision:0},{scope:{kind:'library'},allowCollectionSave:true,key:randomUUID()});
  const savedCases=[['标题','露营',['collection']],['分组理由','炉具',['collection']],['别名','小秋',['collection']],['概念','trip 装备',['collection']],['无此合集','咖啡 合集',[]]];
  const savedCollectionResults=savedCases.map(([type,query,expected])=>{
    const started=performance.now();
    const rows=tools.execute(owner,'tormie_saved_collections_search',{query},{scope:{kind:'library'},budget:4000}).items;
    const found=rows.map(item=>item.collection_id===savedCollection.collection.id?'collection':'other');
    return {type,query,expected,found,ms:Math.round((performance.now()-started)*100)/100};
  });
  let savedHit=0,savedTotal=0,savedReturned=0,savedExtra=0,savedPositive=0,savedComplete=0;
  for(const row of savedCollectionResults){
    const found=new Set(row.found);
    savedTotal+=row.expected.length;savedReturned+=found.size;
    savedHit+=row.expected.filter(key=>found.has(key)).length;
    savedExtra+=row.found.filter(key=>!row.expected.includes(key)).length;
    if(row.expected.length){savedPositive++;if(row.expected.every(key=>found.has(key)))savedComplete++;}
  }
  const savedCollections={hit:savedHit,total:savedTotal,returned:savedReturned,extra:savedExtra,positive:savedPositive,complete:savedComplete};
  const savedRead=tools.execute(owner,'tormie_saved_collections_read',{collection_id:savedCollection.collection.id},{scope:{kind:'library'},budget:10000});
  assert.equal(savedRead.task,'整理周末出行要带的装备');
  assert.equal(savedRead.groups[0].title,'露营装备');
  assert.equal(savedRead.evidence.length,2);
  assert.equal(savedRead.sources_changed,true);
  assert.equal(savedRead.changed_source_count,1);
  assert.ok(savedRead.evidence.some(item=>item.preview===savedFerryText));
  const savedCollectionRead='passed';
  const relationshipCases=[
    ['关系线索','跑友 松柏桥',['run']],
    ['纯关系词','跑友',['run','tea','voice']],
    ['通用关系不展开','同事 桂花茶',[]]
  ];
  const relationshipResults=relationshipCases.map(([type,query,expected])=>{
    const started=performance.now();
    const found=run('search',{query,mode:'hybrid',limit:8}).map(row=>row.key);
    return {type,query,expected,found,ms:Math.round((performance.now()-started)*100)/100};
  });
  let relationshipHit=0,relationshipTotal=0,relationshipReturned=0,relationshipExtra=0,relationshipPositive=0,relationshipComplete=0;
  for(const row of relationshipResults){
    const found=new Set(row.found);
    relationshipTotal+=row.expected.length;relationshipReturned+=found.size;
    relationshipHit+=row.expected.filter(key=>found.has(key)).length;
    relationshipExtra+=row.found.filter(key=>!row.expected.includes(key)).length;
    if(row.expected.length){relationshipPositive++;if(row.expected.every(key=>found.has(key)))relationshipComplete++;}
  }
  const relationships={hit:relationshipHit,total:relationshipTotal,returned:relationshipReturned,extra:relationshipExtra,positive:relationshipPositive,complete:relationshipComplete};
  console.log(JSON.stringify({synthetic:true,scorecard,metrics,results,concepts,conceptResults,people,peopleResults,libraryRecall,collectionsSearch,collectionResults,feedAlias,feedMedia,feedConcepts,pages,pageResults,placeSearch,placeResults,mediaSearch,mediaResults,attachment,attachmentResults,timeRange,memory,memoryResults,conversations,conversationResults,savedCollections,savedCollectionResults,savedCollectionRead,relationships,relationshipResults,relatedPeople:relatedPeopleMetrics,savedLinks:'passed'},null,2));
} finally {
  store.close();
  rmSync(directory,{recursive:true,force:true});
}
