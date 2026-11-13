import test from 'node:test';
import assert from 'node:assert/strict';
import {flushHostLocalOutcomes} from '../host-local-remote-broker.mjs';
test('a restarted Mac flushes only the original confirmed outcome without executing or resuming its runtime',async()=>{
 const run={status:'interrupted',remoteChat:{id:'task',host_id:'host',lease_id:'lease',runtime_id:'original-runtime'},hostLocalCalls:[{nonce:'nonce',status:'confirmed',request:{call_id:'call',name:'alias',arguments:{synthetic:true}},outcome:{status:'complete',result:{content:[]}}}]};
 const store={data:{runs:[run]},save(){}};const calls=[];let fail=true;
 const account={status:'signed_in',store,current:(epoch,s)=>epoch===1&&s===store,async signedInRequest(path,options){calls.push({path,...options});if(fail)throw Error('Synthetic network loss');return {status:'receipt_recorded'};}};
 await assert.rejects(flushHostLocalOutcomes({account,store,epoch:1,run}));assert.equal(run.hostLocalCalls[0].outcomeAcknowledged,undefined);
 fail=false;await flushHostLocalOutcomes({account,store,epoch:1,run});await flushHostLocalOutcomes({account,store,epoch:1,run});
 assert.equal(calls.length,2);assert.deepEqual(calls[0],calls[1]);assert.equal(calls[1].body.runtime_id,'original-runtime');assert.equal(calls[1].body.receipt_only,true);assert.equal(run.status,'interrupted');assert.equal(run.hostLocalCalls[0].outcomeAcknowledged,true);
});
