import test from 'node:test';
import assert from 'node:assert/strict';
import {withLibraryStatsCompatibility} from '../../packages/knowledge/library-stats.mjs';

const unsupported=()=>Object.assign(new Error('Unsupported tool'),{status:400,code:'invalid_card_tool'});
const invoke=(extra={})=>withLibraryStatsCompatibility({name:'tormie_notes_stats',args:{},libraryAllowed:true,call:async()=>{throw unsupported();},readMetadata:async()=>({total:5028,records:[{text:'PRIVATE_SYNTHETIC_BODY',id:'private-id'}],next_cursor:'next',server_time:'2026-11-14T08:00:00Z'}),...extra});
test('old service count uses authoritative total and returns metadata only',async()=>{
 const result=await invoke();assert.equal(result.result.count,5028);assert.equal(result.result.scope,'library');assert.equal(result.result.as_of,'2026-11-14T08:00:00Z');assert.equal(result.result.provenance.endpoint,'records?limit=1');
 assert.doesNotMatch(JSON.stringify(result),/PRIVATE|private-id|next_cursor|"records"/);
});
test('only exact unsupported stats with unfiltered full-library authority can fall back',async()=>{
 for(const options of [{libraryAllowed:false},{name:'tormie_notes_search'},{args:{filters:{tags:['private']}}},{args:{scope:{kind:'library'}}},{args:{filters:null}},...[401,403,404,500,0].map(status=>({call:async()=>{throw Object.assign(unsupported(),{status});}})),{call:async()=>{throw Object.assign(unsupported(),{code:'permission_denied'});}}]){
  let reads=0;await assert.rejects(invoke({...options,readMetadata:async()=>{reads++;return{};}}));assert.equal(reads,0);
 }
});
test('invalid totals fail closed and never infer a count from a page',async()=>{
 for(const page of [{records:[]},{total:-1,records:[]},{total:1.5,records:[]},{total:Number.MAX_SAFE_INTEGER+1,records:[]},{total:'3',records:[]},{total:0,records:[{}]},{total:2,records:[{},{}]},{total:1,records:[{}],next_cursor:'more'}])await assert.rejects(invoke({readMetadata:async()=>page}),error=>error.code==='invalid_stats_response');
 const zero=await invoke({args:{filters:{}},readMetadata:async()=>({total:0,records:[],next_cursor:null})});assert.equal(zero.result.count,0);
});
test('modern stats and ordinary calls use only their original result',async()=>{
 const result={result:{count:9}};assert.equal(await invoke({call:async()=>result,readMetadata:async()=>{throw Error('must not read');}}),result);
});
