import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createCapturePreferences} from '../../apps/web/capture-preferences.mjs';

function fixture(saved){
 let identity={origin:'https://synthetic.invalid',userId:'11111111-1111-4111-8111-111111111111',generation:1,workspaceKey:'a'};
 const values=new Map(saved?[['capture-default-v1',saved]]:[]),writes=[];
 let fail=false,release;
 const storage={read:async key=>values.get(key),save:async(key,value)=>{writes.push({identity:'a',key,value});if(release)await release;if(fail)throw Error('Synthetic write failed');values.set(key,value);}};
 const model=createCapturePreferences({drafts:{forIdentity:()=>storage},getIdentity:()=>identity,receivingRules:true});
 model.setAgents([{id:'a',name:'Synthetic Agent',enabled:true},{id:'b',name:'Synthetic Agent',enabled:false}]);
 return {model,values,writes,retire(){identity={...identity,userId:'22222222-2222-4222-8222-222222222222',workspaceKey:'b',generation:2};},fail(){fail=true;},hold(){let done;release=new Promise(resolve=>done=resolve);return done;}};
}

test('unset capture default preserves Save only and reloads an acknowledged selection',async()=>{
 const f=fixture();await f.model.ready;assert.equal(f.model.read(),'');
 await f.model.save('a');assert.equal(f.model.read(),'a');
 const other=fixture(f.values.get('capture-default-v1'));await other.model.ready;assert.equal(other.model.read(),'a');
});
test('options keep same-name Agents distinct and retain unavailable configured recipients',async()=>{
 const f=fixture({recipient:'removed'});await f.model.ready;
 const options=f.model.choices();assert.equal(options[0].value,'');assert.ok(options.some(o=>o.value==='rules'));
 assert.notEqual(options.find(o=>o.value==='a').label,options.find(o=>o.value==='b').label);
 assert.equal(options.find(o=>o.value==='removed').disabled,true);assert.equal(f.model.read(),'removed');
});
test('failed preference writes keep the acknowledged default and emit no changed value',async()=>{
 const f=fixture();await f.model.ready;const changes=[];f.model.subscribe(value=>changes.push(value));f.fail();
 await assert.rejects(f.model.save('a'),/Synthetic write failed/);assert.equal(f.model.read(),'');assert.deepEqual(changes,[]);
});
test('a pending write cannot publish into a retired account',async()=>{
 const f=fixture();await f.model.ready;const changes=[];f.model.subscribe(value=>changes.push(value));const release=f.hold();const pending=f.model.save('a');await new Promise(resolve=>setImmediate(resolve));f.retire();release();await assert.rejects(pending,/account changed/i);assert.deepEqual(changes,[]);assert.equal(f.writes[0].identity,'a');
});
test('unknown and disabled recipients cannot become a new default',async()=>{
 const f=fixture();await f.model.ready;await assert.rejects(f.model.save('unknown'),/unavailable/i);await assert.rejects(f.model.save('b'),/unavailable/i);assert.equal(f.writes.length,0);
});
test('web settings do not offer Mac receiving rules',async()=>{
 const model=createCapturePreferences({drafts:{read:async()=>null,save:async()=>{}},getIdentity:()=>({origin:'https://synthetic.invalid',userId:'11111111-1111-4111-8111-111111111111',generation:1})});await model.ready;assert.equal(model.choices().some(o=>o.value==='rules'),false);
});
