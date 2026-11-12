import test from 'node:test';
import assert from 'node:assert/strict';
import { localRows, rowKey } from '../web/conversation-directory.mjs';
test('Mac directory separates transient work, local archive and durable owner/location keys',()=>{
 const account={origin:'https://example.invalid',userId:'owner'};
 const thread={id:'same',agentId:'pi',recordId:'gone',messages:[{role:'user',text:'Retained words'}]};
 const state={account,threads:[thread,{...thread,id:'brief',messages:[]},{...thread,id:'mirror',agentId:'tormie'}],runs:[{id:'r',threadId:'brief',status:'interrupted'}]};
 assert.deepEqual(localRows(state,'All','words').map(r=>r.id),['same']);
 assert.deepEqual(localRows(state,'Needs attention','').map(r=>r.id),['brief']);
 assert.notEqual(rowKey(state,'local','same'),rowKey(state,'account','same'));
 assert.notEqual(rowKey(state,'local','same'),rowKey({...state,account:{...account,userId:'another'}},'local','same'));
 thread.archived=true;assert.deepEqual(localRows(state,'Archived','').map(r=>r.id),['same']);
});
