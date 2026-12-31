import test from 'node:test';
import assert from 'node:assert/strict';
import {searchRecords,searchHit,highlightedParts,recordPlaceTexts} from '../../apps/web/mac-note-search-model.mjs';
const from='2026-10-30T00:00:00.000Z',before='2026-10-31T00:00:00.000Z';
const notes=[
 {id:'old',text:'Synthetic match',createdAt:'2026-10-29T23:59:59Z'},
 {id:'start',text:'Synthetic match',createdAt:from},
 {id:'middle',text:'Synthetic match',captured_at:'2026-10-30T12:00:00Z',createdAt:'2026-11-10T00:00:00Z'},
 {id:'camel',text:'Synthetic match',capturedAt:'2026-10-30T13:00:00Z',createdAt:before},
 {id:'end',text:'Synthetic match',createdAt:before},
];
test('Mac search date bounds include the start, exclude the end and apply to server-scoped rows',()=>{
 for(const serverScoped of [false,true])assert.deepEqual(searchRecords(notes,{query:'Synthetic',from,before},{serverScoped}).map(note=>note.id),['start','middle','camel']);
});
test('Mac search supports one-sided bounds and intersects its existing relative date cutoff',()=>{
 assert.deepEqual(searchRecords(notes,{from}).map(note=>note.id),['start','middle','camel','end']);
 assert.deepEqual(searchRecords(notes,{before}).map(note=>note.id),['old','start','middle','camel']);
 assert.deepEqual(searchRecords(notes,{from,before,cutoff:Date.parse('2026-10-30T06:00:00Z')}).map(note=>note.id),['middle','camel']);
});
test('Mac search combines a media kind with remaining clues and keeps literal matches',()=>{
 const records=[
  {id:'audio',text:'随手记',kind:'audio',meta:{text_layer:'original_text',transcript:{text:'早上买咖啡，收据放在桌上。',derived:true,provider:'doubao'}}},
  {id:'image',text:'收据归档',kind:'image'},
  {id:'text',text:'咖啡清单'},
  {id:'literal',text:'语音 咖啡记录'},
 ];
 assert.deepEqual(searchRecords(records,{query:'语音 咖啡'}).map(record=>record.id).sort(),['audio','literal'].sort());
 assert.deepEqual(searchRecords(records,{query:'照片 收据'}).map(record=>record.id),['image']);
 assert.deepEqual(searchRecords(records,{query:'语音 收据'}).map(record=>record.id),['audio']);
 assert.deepEqual(searchRecords(records,{query:'语音 咖啡',kind:'audio'}).map(record=>record.id),['audio']);
});

test('Mac search matches attachment filenames, optional derived text and keeps mixed media constraints',()=>{
 const records=[
  {id:'file',text:'材料',assets:[{filename:'预算报告.pdf'},{filename:'旅行清单.txt',derived_text:'海滩照片备注'}]},
  {id:'image',text:'周末',kind:'image',assets:[{filename:'发票照片.jpg'}]},
  {id:'audio',text:'随手记',kind:'audio',meta:{text_layer:'original_text',transcript:{text:'季度预算复盘',derived:true,provider:'doubao'}}},
  {id:'plain',text:'整理预算清单。'},
 ];
 assert.deepEqual(searchRecords(records,{query:'预算报告'}).map(record=>record.id),['file']);
 assert.deepEqual(searchRecords(records,{query:'budgeting'}).map(record=>record.id).sort(),['audio','file','plain'].sort());
 assert.deepEqual(searchRecords(records,{query:'trip'}).map(record=>record.id),['file']);
 assert.deepEqual(searchRecords(records,{query:'照片 发票'}).map(record=>record.id),['image']);
 assert.deepEqual(searchRecords(records,{query:'语音 budgeting'}).map(record=>record.id),['audio']);
 assert.deepEqual(searchRecords(records,{query:'语音 budgeting coffee'}),[]);
 assert.deepEqual(searchRecords(records,{query:'照片 预算'}),[]);
 const hit=searchHit(records[0],'预算报告');
 assert.equal(hit.title,'材料');
 assert.match(hit.excerpt,/预算报告/);
});

test('Mac search falls back to shared concepts only when direct and mixed matches miss',()=>{
 const records=[
  {id:'budget',text:'整理房租、预算和押金清单。'},
  {id:'career',text:'我准备跳槽，换一份工作。'},
  {id:'literal',text:'我上周换工作，更新了简历。'},
  {id:'pet',text:'预约宠物疫苗。'},
  {id:'audio',text:'随手记',kind:'audio',meta:{text_layer:'original_text',transcript:{text:'季度复盘计划',derived:true,provider:'doubao'}}},
 ];
 assert.deepEqual(searchRecords(records,{query:'budgeting'}).map(record=>record.id),['budget']);
 assert.deepEqual(searchRecords(records,{query:'spending plan'}).map(record=>record.id),['budget']);
 assert.deepEqual(searchRecords(records,{query:'expense tracking'}).map(record=>record.id),['budget']);
 assert.deepEqual(searchRecords(records,{query:'budgeting coffee'}),[]);
 assert.deepEqual(searchRecords(records,{query:'职业转换'}).map(record=>record.id).sort(),['career','literal'].sort());
 assert.deepEqual(searchRecords(records,{query:'换工作'}).map(record=>record.id),['literal']);
 assert.deepEqual(searchRecords(records,{query:'lessons learned'}).map(record=>record.id),['audio']);
 const hit=searchHit({id:'long',text:'年度清单\n整理房租、预算和押金清单。'},'budgeting');
 assert.equal(hit.title,'年度清单');
 assert.match(hit.excerpt,/预算/);
 assert.deepEqual(highlightedParts('整理房租、预算和押金清单。','budgeting'),{before:'整理房租、',match:'预算',after:'和押金清单。'});
});

test('Mac search combines multi-term clues and matches capture place metadata',()=>{
 const records=[
  {id:'place',text:'傍晚风很大',meta:{capture_context:{selected_place:{id:'osm:node/1',label:'云栖公园',detail:'湖畔步道',category:'park',aliases:['云栖绿地']}}}},
  {id:'city',text:'出差记录',meta:{capture_context:{place:{city:'杭州',district:'西湖区'}}}},
  {id:'typed',text:'随手记',meta:{capture_context:{place_text:'老码头'}}},
  {id:'edited',text:'旧文字',meta:{capture_context:{place_text:'旧地点'}},pendingEdit:{status:'pending',capturePlace:{place_text:'新地点'}}},
  {id:'cleared',text:'旧文字',meta:{capture_context:{place_text:'已清除地点'}},pendingEdit:{status:'pending',capturePlace:null}},
  {id:'multi',text:'周末去海边捡贝壳'},
  {id:'partial',text:'海边'},
 ];
 assert.deepEqual(searchRecords(records,{query:'云栖公园'}).map(record=>record.id),['place']);
 assert.deepEqual(searchRecords(records,{query:'云栖绿地 傍晚'}).map(record=>record.id),['place']);
 assert.deepEqual(searchRecords(records,{query:'湖畔步道'}).map(record=>record.id),['place']);
 assert.deepEqual(searchRecords(records,{query:'杭州 出差'}).map(record=>record.id),['city']);
 assert.deepEqual(searchRecords(records,{query:'西湖区'}).map(record=>record.id),['city']);
 assert.deepEqual(searchRecords(records,{query:'老码头'}).map(record=>record.id),['typed']);
 assert.deepEqual(searchRecords(records,{query:'新地点'}).map(record=>record.id),['edited']);
 assert.deepEqual(searchRecords(records,{query:'旧地点'}),[]);
 assert.deepEqual(searchRecords(records,{query:'已清除地点'}),[]);
 assert.deepEqual(searchRecords(records,{query:'海边 贝壳'}).map(record=>record.id),['multi']);
 assert.deepEqual(searchRecords(records,{query:'贝壳 山'}),[]);
 const audio={id:'audio',text:'随手记',kind:'audio',meta:{text_layer:'original_text',transcript:{text:'季度预算复盘',derived:true,provider:'doubao'}}};
 assert.deepEqual(searchRecords([...records,audio],{query:'语音 季度 复盘'}).map(record=>record.id),['audio']);
 const hit=searchHit(records[0],'云栖绿地');
 assert.equal(hit.title,'傍晚风很大');
 assert.match(hit.excerpt,/云栖绿地/);
 assert.deepEqual(recordPlaceTexts({meta:{capture_context:{place_text:'老码头',selected_place:{label:'老码头',aliases:['老码头','Older Pier']}}}}),['老码头','Older Pier']);
});

test('Mac search resolves relative time clues and strips them from content matching',()=>{
 const now=Date.parse('2026-12-31T12:00:00Z');
 const records=[
  {id:'recent-sea',text:'周末记录\n海边散步，风很大。',captured_at:'2026-12-25T10:00:00Z'},
  {id:'old-sea',text:'周末记录\n海边散步，风很大。',captured_at:'2026-11-20T10:00:00Z'},
  {id:'yesterday',text:'昨天去了图书馆。',captured_at:'2026-12-30T10:00:00Z'},
  {id:'recent-budget',text:'整理预算表。',captured_at:'2026-12-24T10:00:00Z'},
  {id:'old-budget',text:'整理预算表。',captured_at:'2026-12-10T10:00:00Z'},
  {id:'saturday',text:'上周六 爬山',captured_at:'2026-12-26T10:00:00Z'},
 ];
 assert.deepEqual(searchRecords(records,{query:'上周 海边',timeZone:'UTC',now}).map(record=>record.id),['recent-sea']);
 assert.deepEqual(searchRecords(records,{query:'上周 budgeting',timeZone:'UTC',now}).map(record=>record.id),['recent-budget']);
 assert.deepEqual(searchRecords(records,{query:'昨天',timeZone:'UTC',now}).map(record=>record.id),['yesterday']);
 assert.deepEqual(searchRecords(records,{query:'最近7天 海边',timeZone:'UTC',now}).map(record=>record.id),['recent-sea']);
 assert.deepEqual(searchRecords(records,{query:'2026-12-25 海边',timeZone:'UTC',now}).map(record=>record.id),['recent-sea']);
 assert.deepEqual(searchRecords(records,{query:'上周 海边',from:'2026-11-01T00:00:00Z',before:'2027-01-01T00:00:00Z',timeZone:'UTC',now}).map(record=>record.id),[]);
 assert.deepEqual(searchRecords(records,{query:'上周六 爬山',timeZone:'UTC',now}).map(record=>record.id),['saturday']);
 assert.deepEqual(searchRecords(records,{query:'今天',timeZone:'Asia/Shanghai',now}).map(record=>record.id),[]);
 const hit=searchHit(records[0],'上周 海边',{timeZone:'UTC',now});
 assert.equal(hit.title,'周末记录');
 assert.match(hit.excerpt,/海边/);
 assert.equal(highlightedParts(records[0].text,'上周 海边',{timeZone:'UTC',now}).match,'海边');
 assert.deepEqual(searchHit(records[2],'昨天',{timeZone:'UTC',now}),{title:'昨天去了图书馆。'});
});

test('Mac search falls back to explicit date text when no note was captured that day',()=>{
 const now=Date.parse('2026-12-31T12:00:00Z');
 const records=[
  {id:'planned',text:'计划在 2026-12-25 露营。',captured_at:'2026-12-31T10:00:00Z'},
  {id:'other',text:'计划在 2026-12-25 聚餐。',captured_at:'2026-12-31T10:00:00Z'},
  {id:'captured',text:'当天写的露营记录。',captured_at:'2026-12-24T10:00:00Z'},
 ];
 assert.deepEqual(searchRecords(records,{query:'2026-12-24 露营',timeZone:'UTC',now}).map(record=>record.id),['captured']);
 assert.deepEqual(searchRecords(records,{query:'2026-12-25 露营',timeZone:'UTC',now}).map(record=>record.id),['planned']);
 assert.deepEqual(searchRecords(records,{query:'2026-12-25 滑雪',timeZone:'UTC',now}),[]);
});

test('Mac search folds traditional and simplified Chinese together',()=>{
 const records=[
  {id:'trad',text:'整理記憶卡備份。',captured_at:'2026-12-30T10:00:00Z'},
  {id:'simp',text:'整理记忆卡备份。',captured_at:'2026-12-30T11:00:00Z'},
  {id:'budget',text:'年度預算表。',captured_at:'2026-12-30T12:00:00Z'},
 ];
 assert.deepEqual(searchRecords(records,{query:'记忆卡'}).map(record=>record.id).sort(),['simp','trad']);
 assert.deepEqual(searchRecords(records,{query:'記憶卡'}).map(record=>record.id).sort(),['simp','trad']);
 assert.deepEqual(searchRecords(records,{query:'budgeting'}).map(record=>record.id),['budget']);
 const note={id:'long',text:'週末記錄\n整理記憶卡備份。'};
 assert.deepEqual(searchHit(records[0],'记忆卡'),{title:'整理記憶卡備份。'});
 const hit=searchHit(note,'记忆卡');
 assert.equal(hit.title,'週末記錄');
 assert.match(hit.excerpt,/記憶卡/);
 assert.equal(highlightedParts(note.text,'记忆卡').match,'記憶卡');
 assert.equal(highlightedParts('年度預算表。','budgeting').match,'預算');
});
