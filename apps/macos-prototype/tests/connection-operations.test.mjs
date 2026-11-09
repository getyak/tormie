import test from 'node:test';
import assert from 'node:assert/strict';
import { ConnectionOperations } from '../connection-operations.mjs';

test('disconnect or a newer check permanently invalidates an earlier discovery result',()=>{
 const owner={},connection={id:'service',generation:1},operations=new ConnectionOperations();
 const first=operations.begin(owner,connection,{isCurrent:()=>true});assert.equal(first.isCurrent(),true);
 const second=operations.begin(owner,connection,{isCurrent:()=>true});assert.equal(first.isCurrent(),false);assert.equal(first.signal.aborted,true);assert.equal(second.isCurrent(),true);
 operations.invalidate(owner,connection.id);assert.equal(second.signal.aborted,true);assert.equal(second.isCurrent(),false);second.finish();
});
test('owner, generation and cancellation are all required by a discovery lease',()=>{
 const operations=new ConnectionOperations(),owner={},other={},connection={id:'x',generation:3};let current=true;
 const controller=new AbortController();const op=operations.begin(owner,connection,{isCurrent:()=>current,signal:controller.signal});
 operations.invalidate(other,connection.id);assert.equal(op.isCurrent(),true);
 connection.generation++;assert.equal(op.isCurrent(),false);connection.generation--;current=false;assert.equal(op.isCurrent(),false);current=true;
 controller.abort();assert.equal(op.isCurrent(),false);op.finish();
});
