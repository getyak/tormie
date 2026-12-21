import test from 'node:test';
import assert from 'node:assert/strict';
import {cardInsightTarget} from '../web/card-insight.mjs';

const record = {id:'synthetic-note',version:2,text:'Synthetic saved original'};
const state = () => ({agents:[{id:'codex',kind:'codex',enabled:true},{id:'tormie',kind:'tormie',enabled:true}],threads:[]});
test('insight opens a passive exact-card draft with one default recipient and no mutation',()=>{
  const input=state(),before=structuredClone(input),target=cardInsightTarget(input,record);
  assert.equal(target.agentId,'tormie');assert.equal(target.provisional,true);assert.equal(target.recordVersion,2);
  assert.equal(target.originalText,record.text);assert.deepEqual(target.messages,[]);assert.deepEqual(input,before);
  record.text='Later caller change';assert.equal(target.originalText,'Synthetic saved original');record.text='Synthetic saved original';
});
test('an existing exact-version discussion reopens without choosing another Agent',()=>{
  const input=state(),thread={id:'existing',recordId:record.id,recordVersion:2,sourceLayer:'original_text',agentId:'codex',messages:[]};input.threads.push(thread);
  assert.equal(cardInsightTarget(input,record),thread);
});
test('a revision reopens its existing local discussion without dispatch',()=>{
 const input=state(),previous={id:'existing',recordId:record.id,recordVersion:1,sourceLayer:'original_text',agentId:'codex',messages:[]};
 input.threads.push(previous);
 assert.equal(cardInsightTarget(input,record),previous);
 assert.equal(previous.recordVersion,1);
});
test('unavailable recipients, direct chats and different text layers cannot replace the selected card',()=>{
  const input=state();input.threads=[{id:'old',recordId:record.id,recordVersion:1},{id:'direct',direct:true,recordId:record.id,recordVersion:2},{id:'transcript',recordId:record.id,recordVersion:2,sourceLayer:'derived_transcript'}];
  assert.equal(cardInsightTarget(input,record).provisional,true);
});
test('an explicit active recipient is retained and unavailable recipients are not enabled',()=>{
  const input=state();assert.equal(cardInsightTarget(input,record,'codex').agentId,'codex');
  input.agents.forEach(agent=>agent.enabled=false);assert.equal(cardInsightTarget(input,record).agentId,null);
});
test('normalized and legacy transcript coordinates reopen the same exact layer',()=>{
  const input=state(),thread={id:'transcript',recordId:record.id,recordVersion:2,sourceLayer:'derived_transcript',agentId:'tormie',messages:[]};input.threads.push(thread);
  for(const metadata of [{sourceLayer:'derived_transcript'},{derivedTranscript:true},{meta:{textLayer:'derived_transcript'}},{kind:'audio',meta:{source:'ios',transcript:{derived:true}}}])assert.equal(cardInsightTarget(input,{...record,...metadata}),thread);
  assert.equal(cardInsightTarget(input,{...record,sourceLayer:'original_text',meta:{text_layer:'derived_transcript'}}).provisional,true,'the normalized saved coordinate wins over stale metadata');
});

test('a legacy iOS caption cannot reopen a transcript-only thread', () => {
  const input = state();
  input.threads.push({ recordId: record.id, recordVersion: 2, sourceLayer: 'derived_transcript' });
  const caption = { ...record, kind: 'audio', meta: { source: 'ios', transcript: { derived: true, text: 'Separate speech' } } };
  const target = cardInsightTarget(input, caption);
  assert.equal(target.sourceLayer, 'original_text');
  assert.equal(target.originalText, record.text);
});
