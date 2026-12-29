import test from 'node:test';
import assert from 'node:assert/strict';
import { current, read, stages } from './reference.mjs';
import { boundedResult } from '../../packages/mcp/budget.mjs';

const field = (result, key) => result.items.find(i => i.field === key)?.value;
test('a scoped change reaches the writer and leaves the planner revision alone', () => {
  assert.equal(field(read(1,'writer'),'travelogue.opening'),'scene_first');
  assert.equal(field(read(2,'writer'),'travelogue.opening'),'route_first');
  assert.deepEqual(read(1,'planner'),read(2,'planner'));
  assert.equal(field(read(2,'planner'),'trip.transport'),'rail');
  assert.equal(field(read(2,'writer'),'reply.language'),'zh');
});

test('a short-lived project expires without another message', () => {
  assert.ok(field(read(2,'writer'),'focus'));
  assert.equal(field(read(3,'writer'),'focus'),undefined);
  assert.deepEqual(read(0,'planner'),read(3,'planner'));
});

test('private patterns have independent evidence and cannot leave the owner view', () => {
  assert.ok(!current(0).some(row => row.basis === 'inferred'));
  assert.ok(current(1).some(row => row.basis === 'inferred'));
  assert.ok(!current(1,{removed:['d']}).some(row => row.basis === 'inferred'));
  assert.deepEqual(read(1,'writer'),read(1,'writer',{removed:['d']}));
});

test('source withdrawal and forgetting cannot reactivate a superseded value', () => {
  for(const opts of [{removed:['h']},{forgotten:['travelogue.opening']}])
    assert.equal(field(read(3,'writer',opts),'travelogue.opening'),undefined);
  assert.equal(read(3,'writer',{removed:['a','h']}).state,'empty');
});

test('only the same recipient and current revision can reuse an authorized brief', () => {
  const ifRevision=read(1,'writer').revision;
  assert.equal(read(1,'writer',{ifRevision}).state,'unchanged');
  assert.equal(read(1,'planner',{ifRevision}).state,'ready');
  assert.equal(read(2,'writer',{ifRevision}).state,'ready');
  assert.deepEqual(read(1,'writer',{ifRevision,revoked:true}),{error:'profile_unavailable',discard:true});
  assert.equal(read(1,'unknown').discard,true);
});

test('each synthetic MCP response fits and excludes private words and lineage', () => {
  for(const stage of stages.keys()) for(const recipient of ['writer','planner']) {
    const data=read(stage,recipient);
    const envelope=boundedResult(data);
    assert.deepEqual(JSON.parse(envelope.content[0].text),data);
    assert.doesNotMatch(JSON.stringify(envelope),/小林|夜巴|清晨|胶片|独立摄影|inferred|record_id|message_id/);
    assert.equal(field(data,recipient==='writer'?'trip.transport':'travelogue.opening'),undefined);
  }
});
