import test from 'node:test';
import assert from 'node:assert/strict';
import {searchRecords} from '../../apps/web/mac-note-search-model.mjs';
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
