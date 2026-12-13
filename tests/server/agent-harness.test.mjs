import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compileHarness,hasInstruction} from '../../packages/capabilities/agent-harness.mjs';
import {operation} from '../../server/action-permissions.mjs';
import {compileContext} from '../../server/context.mjs';

test('one stable guide and purpose-specific methods leave quoted content outside the instruction stack',()=>{
 const workspace={manifest:{files:[{path:'SOUL.md',status:'included'},{path:'AGENTS.md',status:'empty'}]}};
 assert.equal(hasInstruction(workspace,'AGENTS.md'),false);
 assert.equal(hasInstruction(workspace,'SOUL.md'),true);
 const plain=compileHarness({name:'Writing'});
 assert.deepEqual(plain.manifest.layers,['SYSTEM','IDENTITY','SOUL','AGENTS']);
 assert.match(plain.text,/an editor/i);
 assert.deepEqual(compileHarness({name:'Writing',hasSoul:true,hasGuide:true}).manifest.layers,['SYSTEM']);
 assert.deepEqual(compileHarness({isolated:true}).manifest.layers,['SYSTEM']);
 assert.ok(compileHarness({name:'Writing',edit:true}).manifest.layers.includes('revise-selection'));
 const chat=compileContext({messages:[{role:'user',text:'synthetic-secret-data'}],responderName:'Writing'});
 assert.equal(chat.harness.digest,plain.manifest.digest);
 assert.ok(!chat.messages[0].content.includes('synthetic-secret-data'));
 assert.equal(chat.messages.at(-1).content,'synthetic-secret-data');
});

test('scope binds true operation identity, normalizes key order and ignores a model call ID',()=>{
 const request={connection_id:'demo',tool:'add',service:'Synthetic',generation:2,grant_revision:1,
   schema_hash:'opaque',arguments:{list:'work',people:['a','b']}};
 const lookup=(change,agent='A',host='M')=>operation({agent_id:agent},{...request,...change},{external:true,host}).key;
 assert.equal(lookup({}),lookup({call_id:'other',arguments:{people:['a','b'],list:'work'}}));
 for(const change of [{tool:'delete'},{generation:3},{grant_revision:2},{schema_hash:'new'},{connection_id:'personal'},
  {arguments:{list:'home',people:['a','b']}},{arguments:{list:'work',people:['b','a']}}])assert.notEqual(lookup({}),lookup(change));
 assert.notEqual(lookup({}),lookup({},'B'));
 assert.notEqual(lookup({}),lookup({},'A','N'));
 assert.deepEqual(operation({},{...request,tool:'gmail_send_message'},{external:true}).choices,['once']);
});
