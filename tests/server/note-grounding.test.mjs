import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Store} from '../../server/store.mjs';
import {AgentModule} from '../../server/agents.mjs';
import {CardToolRoutes,CARD_CONNECTION_ID} from '../../server/card-tool-routes.mjs';
import {prepareGroundedReply} from '../../server/note-grounding.mjs';
function fixture(t){
 const directory=mkdtempSync(join(tmpdir(),'tormie-grounding-')),store=new Store(directory);
 const user=store.createUser('grounding@synthetic.invalid','synthetic-password').id,agents=new AgentModule(store),cardTools=new CardToolRoutes({store,agents});
 t.after(()=>{store.close();rmSync(directory,{recursive:true,force:true});});return {store,user,agents,cardTools};
}
test('a shared answer without note evidence cannot release an unsupported personal-history claim',t=>{
 const f=fixture(t),input={note_grounding:true,agent_id:'tormie',sources:[]};
 const answer=prepareGroundedReply({...f,input,text:'You always work best late at night.'});
 assert.equal(answer.receipt.state,'unavailable');assert.equal(answer.sources.length,0);
 assert.equal(answer.text.includes('always work best'),false);assert.match(answer.text,/note access|select a note/i);
});
test('selected exact versions remain usable evidence without silently substituting a later edit',t=>{
 const f=fixture(t),note=f.store.createRecord(f.user,{text:'A synthetic original. Unshared tail.'},'note');
 const selected=f.store.validateSources(f.user,[{record_id:note.id,version:1,quote:'A synthetic original.'}]);
 f.store.updateRecord(f.user,note.id,{text:'A later edit.',expected_version:1},'edit');
 const answer=prepareGroundedReply({...f,input:{note_grounding:true,sources:selected},text:'This answer uses the selected original.'});
 assert.equal(answer.receipt.state,'verified_sources');assert.equal(answer.sources[0].version,1);assert.equal(answer.sources[0].quote,'A synthetic original.');
 assert.equal(answer.text,'This answer uses the selected original.');
});
test('tool evidence keeps only admitted excerpts and revoked permissions withhold it',async t=>{
 const f=fixture(t),note=f.store.createRecord(f.user,{text:'Read this excerpt. Unread remainder.'},'note'),refs=[{record_id:note.id,version:1}];
 const grant=f.cardTools.save(f.user,'tormie',{expected_generation:0,enabled:true,tools:['tormie_notes_read'],scope:{kind:'selected',refs}},'grant');
 const args={...refs[0],offset:0,length:18},result=await f.cardTools.invokeTool({user:f.user,agent:'tormie',name:'tormie_notes_read',arguments:args,frozen:grant});
 const input={note_grounding:true,agent_id:'tormie',sources:[],card_tool_grant:grant,tool_state:{requests:[{connection_id:CARD_CONNECTION_ID,tool:'tormie_notes_read',status:'complete',arguments:args,result}]}};
 const answer=prepareGroundedReply({...f,input,text:'A source-based answer.'});
 assert.equal(answer.sources[0].quote,'Read this excerpt.');assert.equal(JSON.stringify(answer.sources).includes('Unread'),false);
 f.cardTools.save(f.user,'tormie',{expected_generation:1,enabled:false,tools:[],scope:{kind:'selected',refs}},'revoke');
 assert.throws(()=>prepareGroundedReply({...f,input,text:'A stale answer.'}),e=>e.code==='tool_permission_changed'||e.code==='card_tool_denied');
});
test('an empty successful search has an explicit empty-evidence response rather than invented history',t=>{
 const f=fixture(t),grant=f.cardTools.save(f.user,'tormie',{expected_generation:0,enabled:true,tools:['tormie_notes_search'],scope:{kind:'library'}},'grant');
 const input={note_grounding:true,agent_id:'tormie',sources:[],card_tool_grant:grant,tool_state:{requests:[{connection_id:CARD_CONNECTION_ID,tool:'tormie_notes_search',status:'complete',arguments:{query:'Synthetic absent term'},result:{items:[],next_cursor:null}}]}};
 const answer=prepareGroundedReply({...f,input,text:'Your notes prove this happened often.'});
 assert.equal(answer.receipt.state,'empty');assert.match(answer.text,/couldn.t find supporting notes/i);assert.equal(answer.text.includes('happened often'),false);
});
