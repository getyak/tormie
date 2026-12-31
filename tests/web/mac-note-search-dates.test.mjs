import test from 'node:test';
import assert from 'node:assert/strict';
import {searchRecords,searchHit,highlightedParts} from '../../apps/web/mac-note-search-model.mjs';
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
