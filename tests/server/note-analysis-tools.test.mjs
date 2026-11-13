import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Store} from '../../server/store.mjs';
import {AgentModule} from '../../server/agents.mjs';
import {CardTools,cardToolDefinitions,CARD_TOOL_NAMES} from '../../server/card-tools.mjs';
import {CardToolRoutes} from '../../server/card-tool-routes.mjs';

function fixture(t){
 const directory=mkdtempSync(join(tmpdir(),'tormie-note-analysis-')),store=new Store(directory);
 const user=store.createUser('analysis@synthetic.invalid','synthetic-password').id,peer=store.createUser('peer@synthetic.invalid','synthetic-password').id;
 const agents=new AgentModule(store),tools=new CardTools(store),routes=new CardToolRoutes({store,agents,executor:tools});
 t.after(()=>{store.close();rmSync(directory,{recursive:true,force:true});});
 return {store,user,peer,agents,tools,routes};
}
test('explicit note listing can reach every granted note with stable pages and no cross-account rows',t=>{
 const f=fixture(t),ids=[];for(let i=0;i<7;i++)ids.push(f.store.createRecord(f.user,{text:'Synthetic note '+i},'note-'+i).id);
 f.store.createRecord(f.peer,{text:'Separate owner synthetic note'},'peer');
 const received=[];let cursor=null;
 do{const result=f.tools.execute(f.user,'tormie_notes_list',{limit:2,cursor},{scope:{kind:'library'}});received.push(...result.items.map(x=>x.ref.record_id));cursor=result.next_cursor;}while(cursor);
 assert.deepEqual([...new Set(received)].sort(),ids.sort());assert.equal(received.length,7);
 assert.ok(cardToolDefinitions.find(x=>x.name==='tormie_notes_list'));
});
test('contained eval operates on exact granted historical notes and returns inspectable source coverage',async t=>{
 const f=fixture(t),one=f.store.createRecord(f.user,{text:'45 focused minutes'},'one'),two=f.store.createRecord(f.user,{text:'25 focused minutes'},'two');
 const refs=[{record_id:one.id,version:1},{record_id:two.id,version:1}];
 f.store.updateRecord(f.user,one.id,{text:'999 minutes changed later',expected_version:1},'edit');
 const result=await f.tools.execute(f.user,'tormie_eval',{code:'return notes.reduce((sum,n) => sum + Number(n.text.match(/\\d+/)[0]), 0);',refs},{scope:{kind:'selected',refs}});
 assert.equal(result.result,70);assert.equal(result.coverage.scope,'supplied_snapshot');assert.equal(result.coverage.input,2);
 assert.equal(result.sources.length,2);assert.equal(result.sources[0].version,1);assert.ok(result.sources.every(x=>typeof x.source_hash==='string'));
 assert.equal(result.derived,true);assert.ok(Buffer.byteLength(JSON.stringify(result))<=4000);
 const foreign=f.store.createRecord(f.peer,{text:'Private synthetic separate owner'},'foreign');
 await assert.rejects(async()=>f.tools.execute(f.user,'tormie_eval',{code:'return notes;',refs:[{record_id:foreign.id,version:1}]},{scope:{kind:'library'}}),e=>[403,404].includes(e.status));
});
test('eval result is withheld if source or explicit permission is revoked while computation is pending',async t=>{
 const f=fixture(t),record=f.store.createRecord(f.user,{text:'Synthetic evidence'},'note'),refs=[{record_id:record.id,version:1}];
 const grant=f.routes.save(f.user,'tormie',{expected_generation:0,enabled:true,tools:['tormie_eval'],scope:{kind:'selected',refs}},'grant');
 const request=f.routes.invokeTool({user:f.user,agent:'tormie',name:'tormie_eval',arguments:{code:'return notes.length;',refs},frozen:grant});
 f.routes.save(f.user,'tormie',{expected_generation:1,enabled:false,tools:[],scope:{kind:'selected',refs}},'revoke');
 await assert.rejects(request,e=>e.code==='tool_permission_changed'||e.code==='card_tool_denied');
 const calculation=f.tools.execute(f.user,'tormie_eval',{code:'return notes.length;',refs},{scope:{kind:'selected',refs}});
 f.store.db.prepare('UPDATE records SET deleted_at=? WHERE id=? AND user_id=?').run(new Date().toISOString(),record.id,f.user);
 await assert.rejects(calculation,e=>[403,404,409].includes(e.status));
});

test('code-analysis intent discovers eval among all permitted note tools, including Chinese requests',t=>{
 const f=fixture(t),grant=f.routes.save(f.user,'tormie',{expected_generation:0,enabled:true,tools:[...CARD_TOOL_NAMES],scope:{kind:'library'},allow_collection_save:true},'grant-all');
 const found=f.routes.searchTools(f.user,'tormie','用代码计算笔记',5,grant);
 assert.ok(found.some(x=>x.name==='tormie_eval'));
});
