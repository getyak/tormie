import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {AgentHost} from '../agent-host.mjs';
import {LocalStore} from '../local-store.mjs';

function fixture(t){
 const directory=mkdtempSync(join(tmpdir(),'tormie-mac-settings-'));t.after(()=>rmSync(directory,{force:true,recursive:true}));
 let store=new LocalStore(directory,{seed:false,owner:{id:randomUUID(),email:'settings@synthetic.invalid',origin:'https://synthetic.invalid'}});
 const hostID=randomUUID(),installation=randomUUID(),id=randomUUID();store.data.agentHostID=hostID;store.data.agentInstallationID=installation;
 store.data.agents=[{id,name:'Codex',kind:'codex',revision:4,enabled:true,instructions:'Old instructions',workspace:'/Users/synthetic/private',provider:'synthetic',model:'small',skillPaths:['/Users/synthetic/skill.md'],capabilities:{private:'preserved'}}];store.save();
 const command={id:randomUUID(),host_id:hostID,installation_id:installation,local_agent_id:id,expected_version:4,lease_id:randomUUID(),changes:{name:'New Codex',instructions:'New instructions'}};
 const calls=[];let offered=false,lostAck=false;
 const account={status:'signed_in',origin:'https://synthetic.invalid',epoch:1,store,current(epoch,value){return epoch===this.epoch&&value===this.store;},async signedInRequest(path,options={}){
  calls.push({path,body:structuredClone(options.body)});
  if(path.endsWith('/settings/claim'))return {command:offered?null:(offered=true,command)};
  if(path.endsWith('/claim'))return {task:null};
  if(path.includes('/settings/')&&path.endsWith('/result')&&lostAck)throw Error('Synthetic lost acknowledgement');
  return {host:{id:hostID}};
 }};
 const options={account,getStore:()=>store,getHost:()=>({connected:false}),getHarnesses:()=>[{kind:'codex',connected:true}],admit(){throw Error('Settings cannot invoke an Agent');},admitChat(){throw Error('Settings cannot invoke an Agent');},cancel:async()=>{}};
 const host=new AgentHost(options);t.after(()=>host.close());
 return {host,options,account,calls,command,store:()=>store,lost:()=>lostAck=true,restore:()=>lostAck=false,reload(){store=new LocalStore(directory,{seed:false});account.store=store;return store;}};
}
test('metadata exposes bounded settings without local paths, capabilities or environment values',t=>{
 const f=fixture(t);f.store().data.agents[0].instructions='Read /Users/synthetic/private /etc/synthetic /opt/synthetic\nexport PRIVATE_KEY=synthetic-secret\napi_key=synthetic-lowercase-secret';
 const metadata=f.host.metadata(f.store())[0];assert.equal(metadata.settings.schema_version,1);assert.equal(metadata.settings.provider,'synthetic');
 assert.equal(JSON.stringify(metadata).includes('/Users/'),false);assert.equal(JSON.stringify(metadata).includes('/etc/'),false);assert.equal(JSON.stringify(metadata).includes('/opt/'),false);assert.equal(JSON.stringify(metadata).includes('synthetic-secret'),false);assert.equal(JSON.stringify(metadata).includes('synthetic-lowercase-secret'),false);assert.equal(metadata.capabilities,undefined);
});
test('a durable safe update changes one idle Agent revision once and retries only its acknowledgement after restart',async t=>{
 const f=fixture(t),old=structuredClone(f.store().data.agents[0]);f.lost();await f.host.tick();
 assert.equal(f.store().data.agents[0].revision,5);assert.equal(f.store().data.agents[0].instructions,'New instructions');
 assert.equal(f.store().data.agents[0].workspace,old.workspace);assert.deepEqual(f.store().data.agents[0].capabilities,old.capabilities);
 assert.equal(f.store().data.agentSettingsReceipts[f.command.id].result.status,'applied');
 f.host.close();const persisted=f.reload();f.restore();const restarted=new AgentHost(f.options);t.after(()=>restarted.close());await restarted.tick();
 assert.equal(persisted.data.agents[0].revision,5);assert.equal(persisted.data.agentSettingsReceipts[f.command.id].acknowledged,true);
 const results=f.calls.filter(call=>call.path.includes('/settings/')&&call.path.endsWith('/result'));assert.equal(results.length,2);assert.deepEqual(results[0].body,results[1].body);
 assert.equal(results[0].body.revision,5);assert.equal(JSON.stringify(results[0].body).includes('/Users/'),false);
});
test('a changed revision or target becoming busy cannot apply an edit',async t=>{
 const f=fixture(t);f.store().data.agents[0].revision=6;await f.host.tick();assert.equal(f.store().data.agents[0].revision,6);assert.equal(f.store().data.agents[0].instructions,'Old instructions');
 assert.equal(f.store().data.agentSettingsReceipts[f.command.id].result.status,'conflict');
});
test('a stale claim response after account or origin replacement cannot persist or apply',async t=>{
 const f=fixture(t),request=f.account.signedInRequest;
 f.account.signedInRequest=async(path,options)=>{const result=await request(path,options);if(path.endsWith('/settings/claim')){f.account.epoch++;f.account.store={data:{agents:[],runs:[]}};}return result;};
 await f.host.tick();assert.ok(f.calls.some(call=>call.path.endsWith('/settings/claim')));assert.equal(f.store().data.agents[0].revision,4);assert.equal(f.store().data.agentSettingsReceipts?.[f.command.id],undefined);
});
test('unsafe fields cannot turn a remote settings edit into a tool grant or filesystem mutation',async t=>{
 const f=fixture(t);f.command.changes={instructions:'Good',workspace:'/Users/synthetic/elsewhere',capabilities:{shell:true}};
 await f.host.tick();assert.equal(f.store().data.agents[0].revision,4);assert.equal(f.store().data.agentSettingsReceipts[f.command.id].result.status,'failed');
});
test('a prepared receipt without confirmed local mutation recovers as uncertain without applying',async t=>{
 const f=fixture(t);f.store().data.agentSettingsReceipts={[f.command.id]:{hostID:f.command.host_id,installationID:f.command.installation_id,owner:JSON.stringify(f.store().data.owner??null),source:JSON.stringify({origin:f.account.origin,user:null}),lease_id:f.command.lease_id,acknowledged:false,result:null}};f.store().save();
 f.reload();await f.host.tick();assert.equal(f.store().data.agents[0].revision,4);assert.equal(f.store().data.agentSettingsReceipts[f.command.id].result.status,'uncertain');
});
test('changing service origin while a claim is in flight cannot apply to the previous source',async t=>{
 const f=fixture(t),request=f.account.signedInRequest;
 f.account.signedInRequest=async(path,options)=>{const result=await request(path,options);if(path.endsWith('/settings/claim'))f.account.origin='https://other-synthetic.invalid';return result;};
 await f.host.tick();assert.ok(f.calls.some(call=>call.path.endsWith('/settings/claim')));assert.equal(f.store().data.agents[0].revision,4);assert.equal(f.store().data.agentSettingsReceipts?.[f.command.id],undefined);
});
test('an expired acknowledgement preserves the local outcome and releases polling without reapplying',async t=>{
 const f=fixture(t);f.lost();await f.host.tick();f.restore();const request=f.account.signedInRequest;
 f.account.signedInRequest=async(path,options)=>{if(path.includes('/settings/')&&path.endsWith('/result'))throw Object.assign(Error('Expired settings lease'),{code:'settings_update_closed',status:409});return request(path,options);};
 await f.host.tick();assert.equal(f.store().data.agentSettingsReceipts[f.command.id].acknowledged,true);assert.equal(f.store().data.agentSettingsReceipts[f.command.id].serverStatus,'settings_update_closed');assert.equal(f.store().data.agents[0].revision,5);
 assert.ok(f.calls.some(call=>call.path.endsWith('/chats/claim')));
});
