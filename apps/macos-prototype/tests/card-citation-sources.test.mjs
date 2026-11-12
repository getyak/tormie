import test from 'node:test';
import assert from 'node:assert/strict';
import { collectInspectedSources, collectInsightSources, resolveInsightCitation, validateInsightRead } from '../../web/insight-sources.mjs';

const id = number => `11111111-1111-4111-8111-${String(number).padStart(12, '0')}`;
const ref = (number = 1, coordinate = 'original_text') => ({record_id:id(number),version:2,coordinate,source_hash:'a'.repeat(64)});
const receipt = (name, result, rest = {}) => ({connectionId:'tormie-cards',name,status:'completed',result,...rest});

test('inline citations admit inspected reads and context evidence, excluding candidates, groups and unsuccessful calls', () => {
  const read = {ref:ref(1),text:'Synthetic exact original.'};
  const evidence = {ref:ref(2,'derived_transcript'),preview:'Synthetic spoken words.',captured_at:'2026-11-12T00:00:00Z'};
  const receipts = [
    receipt('tormie_notes_search',{items:[{ref:ref(3),preview:'Candidate only.'}]}),
    receipt('tormie_notes_terms',{terms:[{occurrences:[{ref:ref(4)}]}]}),
    receipt('tormie_groups_preview',{groups:[{members:[ref(5)]}]}),
    receipt('tormie_notes_read',read,{status:'declined'}),
    receipt('tormie_notes_read',read,{connectionId:'another-service'}),
    receipt('tormie_notes_read',{isError:true,...read}),
    receipt('tormie_notes_read',{content:[{type:'text',text:'unreadable'}]}),
    receipt('tormie_notes_read',{structuredContent:{data:read}}),
    {connection_id:'tormie-cards',tool:'tormie_context_build',status:'complete',result:{evidence:[evidence],groups:[{members:[ref(6)]}]}},
    receipt('tormie_notes_read',{content:[{type:'text',text:JSON.stringify({ref:ref(7),text:'Confirmed protocol excerpt.'})}]})
  ];
  const actual = collectInspectedSources([],receipts);
  assert.deepEqual(actual.map(item=>item.record_id),[id(1),id(2),id(7)]);
  assert.equal(actual[1].coordinate,'derived_transcript');
  assert.equal(actual[1].quote,evidence.preview);
  assert.equal(actual[1].captured_at,evidence.captured_at);
  assert.equal(actual[0].source_hash,read.ref.source_hash);
});

test('frozen thread evidence and previous successful reads stay scoped to this thread and reply', () => {
  const thread={id:'this-thread',recordId:id(1),recordVersion:1,sourceLayer:'derived_transcript',sourceHash:'b'.repeat(64),originalText:'Frozen synthetic version.'};
  const earlier={id:'earlier',threadId:thread.id,toolRequests:[receipt('tormie_notes_read',{ref:ref(2),text:'Previously inspected.'})]};
  const other={id:'unrelated',threadId:'another-thread',toolRequests:[receipt('tormie_notes_read',{ref:ref(3),text:'Another thread.'})]};
  const target={id:'reply',threadId:thread.id,toolRequests:[]};
  const later={id:'later',threadId:thread.id,toolRequests:[receipt('tormie_notes_read',{ref:ref(4),text:'Read only later.'})]};
  const actual=collectInsightSources({thread,run:target,runs:[earlier,other,target,later]});
  assert.deepEqual(actual.map(item=>item.record_id),[id(1),id(2)]);
  assert.equal(actual[0].version,1);assert.equal(actual[0].coordinate,'derived_transcript');
  assert.equal(actual[0].quote,thread.originalText);assert.equal(actual[0].source_hash,thread.sourceHash);
  assert.deepEqual(collectInsightSources({thread:{...thread,sourceLayer:undefined},run:target,runs:[target]}),[]);
  assert.deepEqual(collectInsightSources({thread,run:other,runs:[other]}),[]);
});

test('many exact sources and separate original/transcript layers remain available without a display-count cap', () => {
  const sources=Array.from({length:120},(_,index)=>({...ref(index+1),quote:'Synthetic source '+index}));
  sources.push({...ref(1,'derived_transcript'),quote:'A separate derived layer.'});
  const actual=collectInspectedSources(sources,[]);
  assert.equal(actual.length,121);
  assert.equal(actual.at(-1).coordinate,'derived_transcript');
  const conflicting=receipt('tormie_notes_read',{ref:{...ref(1),source_hash:'c'.repeat(64)},text:'A conflicting source cannot replace an admitted version.'});
  const withoutConflict=collectInspectedSources(sources,[conflicting]);
  assert.equal(withoutConflict.length,120);
  assert.equal(withoutConflict.some(item=>item.record_id===id(1)&&item.coordinate==='original_text'),false,'conflicting hashes must remove the ambiguous citation');
  assert.equal(withoutConflict.find(item=>item.record_id===id(1)).coordinate,'derived_transcript','the independent transcript citation remains available');
});

test('a DOM citation can select only the current admitted version, layer and hash', () => {
  const trusted={...ref(1),quote:'Trusted synthetic quote.'};
  const anchor=value=>({dataset:{cardCitation:JSON.stringify(value)}});
  assert.equal(resolveInsightCitation(anchor({...trusted,quote:'Forged DOM text.'}),[trusted]),trusted);
  assert.equal(resolveInsightCitation(anchor(ref(2)),[trusted]),null);
  assert.equal(resolveInsightCitation(anchor({...trusted,coordinate:'derived_transcript'}),[trusted]),null);
  assert.equal(resolveInsightCitation(anchor({...trusted,source_hash:'c'.repeat(64)}),[trusted]),null);
  assert.equal(resolveInsightCitation(anchor({...trusted,source_hash:undefined}),[trusted]),null);
  assert.equal(resolveInsightCitation({dataset:{cardCitation:'broken'}},[trusted]),null);
  assert.equal(resolveInsightCitation(anchor(trusted),[]),null);
});

test('exact source reads reject latest-version, wrong-layer and mismatched-hash responses', () => {
  const source=ref(1,'derived_transcript'),result={ref:source,coordinate:source.coordinate,text:'Actual synthetic transcript.'};
  assert.equal(validateInsightRead(source,result).text,result.text);
  for(const invalid of [
    {...result,ref:{...source,version:3}},
    {...result,ref:{...source,coordinate:'original_text'}},
    {...result,ref:{...source,source_hash:'b'.repeat(64)}},
    {...result,ref:undefined},
    {...result,text:undefined}
  ])assert.throws(()=>validateInsightRead(source,invalid),/exact source version/);
});

test('cloud and Mac receipts admit inspected batch members, never metadata or continuations', () => {
  const actual=collectInspectedSources([], [
    receipt('tormie_notes_read',{ref:ref(1),text:'Cloud inspected original.'},{connectionId:undefined,connection_id:'tormie_cards'}),
    receipt('tormie_notes_read',{items:[
      {ref:ref(2,'derived_transcript'),text:'Mac inspected transcript.'},
      {ref:ref(3),metadata:{captured_at:'2026-11-12T00:00:00Z'}},
      {ref:ref(4),text:'Failed member.',error:'unavailable'}
    ],next_requests:[ref(5)]})
  ]);
  assert.deepEqual(actual.map(item=>item.record_id),[id(1),id(2)]);
  assert.equal(actual[1].coordinate,'derived_transcript');
});

test('fresh contexts retire prior receipts and delegation sources without changing old replies', () => {
  const thread={id:'fresh-thread',direct:true,runtimeGeneration:1};
  const old={id:'old',threadId:thread.id,runtimeGeneration:0,toolRequests:[receipt('tormie_notes_read',{ref:ref(1),text:'Retired read.'})],delegation:{sources:[{...ref(2),quote:'Retired delegation.'}]}};
  const fresh={id:'fresh',threadId:thread.id,runtimeGeneration:1,toolRequests:[receipt('tormie_notes_read',{ref:ref(3),text:'Fresh read.'})]};
  const target={id:'target',threadId:thread.id,runtimeGeneration:1,toolRequests:[]};
  const runs=[old,fresh,target];
  assert.deepEqual(collectInsightSources({thread,run:target,runs}).map(item=>item.record_id),[id(3)]);
  assert.deepEqual(collectInsightSources({thread,run:old,runs}).map(item=>item.record_id),[id(2),id(1)]);
});
