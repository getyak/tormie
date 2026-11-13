import test from 'node:test';
import assert from 'node:assert/strict';
import {ExecutionSlots} from '../execution-slots.mjs';

test('approval releases execution capacity and resumes only after competing work settles',async()=>{
 const slots=new ExecutionSlots();await slots.acquire('approval');slots.suspend('approval');await slots.acquire('other');
 let resumed=false;const waiting=slots.resume('approval').then(()=>{resumed=true;});await Promise.resolve();assert.equal(resumed,false);
 slots.release('other');await waiting;assert.equal(resumed,true);slots.release('approval');assert.equal(slots.active.size,0);assert.equal(slots.suspended.size,0);
});
test('one suspended review per host and cancellation removes a resume waiter',async()=>{
 const slots=new ExecutionSlots(),controller=new AbortController();await slots.acquire('a');slots.suspend('a');await slots.acquire('b');assert.throws(()=>slots.suspend('b'),/approval|review/i);
 const resume=slots.resume('a',{signal:controller.signal});controller.abort();await assert.rejects(resume,/stopped|abort/i);slots.release('a');slots.release('b');assert.equal(slots.waiters.length,0);
});
