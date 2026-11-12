import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Store} from '../../server/store.mjs';
import {AgentModule} from '../../server/agents.mjs';
import {RunService} from '../../server/runs.mjs';

test('a first delegated conversation never becomes an Agent default chat',t=>{
 const dir=mkdtempSync(join(tmpdir(),'tormie-isolated-agent-')),store=new Store(dir);t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true});});
 const user=store.createUser('isolated@example.invalid','synthetic-password').id,agents=new AgentModule(store),agent=agents.create(user,{name:'Synthetic delegate'},'new-agent');
 const child=agents.isolatedConversation(user,agent.id),normal=agents.conversation(user,agent.id);assert.notEqual(child.id,normal.id);assert.equal(agents.conversation(user,agent.id).id,normal.id);
});

test('all agent invocations use an owned agent, isolated space and conversation',t=>{
 const dir=mkdtempSync(join(tmpdir(),'tormie-agent-module-'));const store=new Store(dir);
 t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true});});
 const owner=store.createUser('synthetic@example.invalid','synthetic-password').id;
 const peer=store.createUser('peer@example.invalid','synthetic-password').id;
 const agents=new AgentModule(store);
 assert.equal(agents.list(owner)[0].id,'tormie');
 const second=agents.create(owner,{name:'Writing companion'},'create');
 assert.equal(agents.list(owner).length,2);assert.equal(agents.list(peer).length,1);
 assert.throws(()=>agents.resolve(peer,second.id),e=>e.status===404);
 const base=agents.spaces.get(owner,second.id);
 agents.spaces.save(owner,{...base,prompt:'SECOND_AGENT_SENTINEL',expected_version:base.version},'prompt',second.id);
 assert.equal(agents.spaces.get(owner).prompt,'');
 const primary=agents.conversation(owner,'tormie');const other=agents.conversation(owner,second.id);
 assert.notEqual(primary.id,other.id);
 assert.throws(()=>agents.conversation(owner,'tormie',other.id),e=>e.code==='agent_conversation_mismatch');
 const message=store.createMessage(owner,{conversation_id:other.id,text:'A synthetic turn.'},'turn');
 const runs=new RunService({store,config:{ai:{}},agents});
 const run=runs.insert(owner,{kind:'conversation',message_id:message.id,agent_id:second.id,include_space:true});
 const row=runs.owned(owner,run.id);const input=JSON.parse(row.input);
 assert.equal(input.agent_id,second.id);
 assert.match(JSON.stringify(runs.context(row,input).messages),/SECOND_AGENT_SENTINEL/);
});

test('opening a secondary Tormie conversation cannot replace its primary default routing',t=>{
 const dir=mkdtempSync(join(tmpdir(),'tormie-agent-default-conversation-'));const store=new Store(dir);
 t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true});});
 const owner=store.createUser('synthetic-default@example.invalid','synthetic-password').id;
 const primary=store.primaryConversation(owner);
 const secondary=crypto.randomUUID();
 store.db.prepare('INSERT INTO conversations VALUES(?,?,?,?,0)').run(secondary,owner,'Synthetic secondary conversation',new Date().toISOString());
 const agents=new AgentModule(store);
 assert.equal(agents.conversation(owner,'tormie',secondary).id,secondary);
 assert.equal(agents.conversation(owner).id,primary.id);
 const runs=new RunService({store,config:{ai:{}},agents});
 const original=store.createRecord(owner,{text:'Synthetic captured original.'},'capture');
 const feedback=runs.insert(owner,{kind:'feedback',record_id:original.id});
 assert.notEqual(feedback.conversation_id,primary.id);
 assert.equal(agents.contexts.get(owner,feedback.conversation_id).anchor.record_id,original.id);
 const custom=agents.create(owner,{name:'Synthetic custom agent'},'custom');
 const customConversation=agents.conversation(owner,custom.id);
 assert.notEqual(customConversation.id,primary.id);
 assert.equal(agents.conversation(owner,custom.id).id,customConversation.id);
});
