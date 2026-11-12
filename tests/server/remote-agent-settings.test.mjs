import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Store,sha} from '../../server/store.mjs';
import {AgentModule} from '../../server/agents.mjs';
import {AgentCollaboration} from '../../server/agent-collaboration.mjs';
import {RemoteAgentChat} from '../../server/remote-agent-chat.mjs';
import * as settingsModule from '../../server/remote-agent-settings.mjs';
import {AgentHost} from '../../apps/macos-prototype/agent-host.mjs';
import {LocalStore} from '../../apps/macos-prototype/local-store.mjs';

function fixture(t){
 const directory=mkdtempSync(join(tmpdir(),'tormie-remote-settings-')),store=new Store(directory);
 const user=store.createUser('settings@synthetic.invalid','synthetic-password').id,peer=store.createUser('peer@synthetic.invalid','synthetic-password').id;
 const session=sha(store.issueSession(user).token),peerSession=sha(store.issueSession(peer).token),agents=new AgentModule(store);let clock=Date.now();
 const hosts=new AgentCollaboration({store,agents,now:()=>clock}),chat=new RemoteAgentChat({store,agents,hosts});
 const host=randomUUID(),local=randomUUID(),installation=randomUUID();
 const register=(revision=4,settings={schema_version:1,prompt:'Synthetic instructions',provider:'synthetic',model:'small'})=>hosts.registerHost(user,session,{host_id:host,installation_id:installation,name:'Synthetic Mac',agents:[{id:local,name:'Synthetic Codex',kind:'codex',revision,enabled:true,ready:true,busy:false,settings}]});
 t.after(()=>{chat.close();hosts.close();store.close();rmSync(directory,{recursive:true,force:true});});
 return {store,user,peer,session,peerSession,agents,hosts,chat,host,local,installation,register,advance:ms=>clock+=ms,now:()=>clock};
}

test('host projection accepts only bounded safe settings, without paths or credentials',t=>{
 const f=fixture(t);f.register(4,{schema_version:1,prompt:'Read /Users/synthetic/private.txt /etc/synthetic /opt/synthetic\nexport PRIVATE_KEY=synthetic-secret\napi_key=synthetic-lowercase-secret\nBearer synthetic-token-value-12345',provider:'synthetic',model:'small'});
 const registered=f.hosts.host(f.user,f.session,f.host),encoded=registered.agents;
 assert.equal(encoded.includes('/Users/'),false);assert.equal(encoded.includes('/etc/'),false);assert.equal(encoded.includes('/opt/'),false);assert.equal(encoded.includes('synthetic-secret'),false);assert.equal(encoded.includes('synthetic-lowercase-secret'),false);assert.equal(encoded.includes('synthetic-token-value'),false);
 assert.throws(()=>f.register(4,{schema_version:1,prompt:'Fine',api_key:'secret'}),e=>e.code==='invalid_remote_settings');
 assert.throws(()=>f.register(4,{schema_version:1,prompt:'x'.repeat(12001)}),e=>e.code==='invalid_remote_settings');
});

function prepared(t){
 const f=fixture(t);f.register();const agent=f.chat.list(f.user)[0].id;
 assert.equal(typeof settingsModule.RemoteAgentSettings,'function','The durable settings transport is available');
 const settings=new settingsModule.RemoteAgentSettings({store:f.store,agents:f.agents,hosts:f.hosts,now:f.now});f.hosts.remoteSettings=settings;
 const body=(patch={})=>({...settings.read(f.user,agent).space,expected_version:4,prompt:'New synthetic instructions',...patch});
 return {...f,agent,settings,body};
}
test('offline edits stay pending; only an exact host result publishes the new revision once',t=>{
 const f=prepared(t),initial=f.settings.read(f.user,f.agent);
 assert.equal(initial.space.version,4);assert.equal(initial.space.prompt,'Synthetic instructions');assert.deepEqual(initial.runtime.editable_fields,['profile.name','prompt']);
 f.advance(45001);const submitted=f.body(),queued=f.settings.update(f.user,f.session,f.agent,submitted,'edit-one');
 assert.equal(queued.space.version,4);assert.equal(queued.space.prompt,'Synthetic instructions');assert.equal(queued.pending_update.status,'queued');
 assert.throws(()=>f.settings.claim(f.user,f.session,f.host),e=>e.code==='host_offline');
 f.register();const command=f.settings.claim(f.user,f.session,f.host).command;
 assert.equal(command.expected_version,4);assert.deepEqual(command.changes,{instructions:'New synthetic instructions'});assert.equal(command.installation_id,f.installation);
 assert.equal(f.settings.claim(f.user,f.session,f.host).command,null);
 const result={lease_id:command.lease_id,status:'applied',revision:5,settings:{schema_version:1,prompt:'New synthetic instructions',provider:'synthetic',model:'small'},name:'Synthetic Codex'};
 assert.throws(()=>f.settings.complete(f.user,f.session,f.host,command.id,{...result,revision:6}),e=>e.code==='settings_revision_conflict');
 const saved=f.settings.complete(f.user,f.session,f.host,command.id,result);assert.equal(saved.space.version,5);assert.equal(saved.space.prompt,'New synthetic instructions');
 assert.equal(saved.pending_update.status,'applied');assert.deepEqual(f.settings.complete(f.user,f.session,f.host,command.id,result),saved);
 assert.equal(f.settings.update(f.user,f.session,f.agent,submitted,'edit-one').space.version,5);
 assert.throws(()=>f.settings.complete(f.user,f.session,f.host,command.id,{...result,name:'Different'}),e=>e.code==='settings_outcome_conflict');
});
test('conflicting revision and unsupported sections never queue or silently grant tools',t=>{
 const f=prepared(t);
 assert.throws(()=>f.settings.update(f.user,f.session,f.agent,f.body({expected_version:3}),'old'),e=>e.code==='version_conflict');
 assert.throws(()=>f.settings.update(f.user,f.session,f.agent,f.body({skills:[{id:randomUUID(),name:'Run files',instructions:'Run',enabled:true}]}),'tools'),e=>e.code==='remote_settings_read_only');
 assert.throws(()=>f.settings.update(f.user,f.session,f.agent,f.body({prompt:'export PRIVATE_KEY=synthetic-secret'}),'secret'),e=>e.code==='invalid_remote_settings');
 f.settings.update(f.user,f.session,f.agent,f.body(),'one');
 assert.throws(()=>f.settings.update(f.user,f.session,f.agent,f.body({prompt:'Another draft'}),'two'),e=>e.code==='settings_update_pending');
 f.register(5);assert.equal(f.settings.claim(f.user,f.session,f.host).command,null);assert.equal(f.settings.read(f.user,f.agent).pending_update.status,'conflict');
});
test('account, requester revocation and host rebinding cannot apply queued edits',t=>{
 const f=prepared(t);
 assert.throws(()=>f.settings.read(f.peer,f.agent),e=>e.status===404);
 assert.throws(()=>f.settings.update(f.peer,f.peerSession,f.agent,f.body(),'peer'),e=>e.status===404);
 f.settings.update(f.user,f.session,f.agent,f.body(),'revoked');f.store.db.prepare('DELETE FROM sessions WHERE hash=?').run(f.session);
 const nextSession=sha(f.store.issueSession(f.user).token),nextHost=randomUUID();
 f.hosts.registerHost(f.user,nextSession,{host_id:nextHost,installation_id:f.installation,name:'Rebound Mac',agents:[{id:f.local,name:'Codex',revision:4,enabled:true,busy:false,settings:{schema_version:1,prompt:'Synthetic instructions'}}]});
 f.chat.list(f.user);assert.equal(f.settings.claim(f.user,nextSession,nextHost).command,null);assert.equal(f.settings.read(f.user,f.agent).pending_update.status,'failed');
 assert.throws(()=>f.settings.claim(f.user,nextSession,f.host),e=>e.code==='host_session_mismatch');
});
test('busy targets defer edits, durable applying leases never replay, stale binding cannot confirm',t=>{
 const f=prepared(t);f.settings.update(f.user,f.session,f.agent,f.body(),'one');
 const host=f.hosts.host(f.user,f.session,f.host),contacts=JSON.parse(host.agents);contacts[0].busy=true;f.hosts.heartbeatHost(f.user,f.session,f.host,{agents:contacts});
 assert.equal(f.settings.claim(f.user,f.session,f.host).command,null);contacts[0].busy=false;f.hosts.heartbeatHost(f.user,f.session,f.host,{agents:contacts});
 const command=f.settings.claim(f.user,f.session,f.host).command;
 const restarted=new settingsModule.RemoteAgentSettings({store:f.store,agents:f.agents,hosts:f.hosts,now:f.now});assert.equal(restarted.claim(f.user,f.session,f.host).command,null);
 const nextHost=randomUUID();f.hosts.registerHost(f.user,f.session,{host_id:nextHost,installation_id:f.installation,name:'New binding',agents:contacts});f.chat.list(f.user);
 assert.throws(()=>restarted.complete(f.user,f.session,nextHost,command.id,{lease_id:command.lease_id,status:'applied',revision:5,name:'Synthetic Codex',settings:{schema_version:1,prompt:'New synthetic instructions'}}),e=>e.code==='settings_host_mismatch');
 assert.equal(restarted.read(f.user,f.agent).pending_update.status,'uncertain');
});
test('an applying settings lease advertises busy and blocks delegated execution admission',t=>{
 const f=prepared(t);f.settings.update(f.user,f.session,f.agent,f.body(),'busy');const command=f.settings.claim(f.user,f.session,f.host).command;assert.ok(command);
 assert.equal(f.hosts.list(f.user).find(item=>item.agent_id===f.local).status,'busy');
 assert.equal(f.hosts.claimTask(f.user,f.session,f.host).task,null);
});
test('the real outbound Mac host applies and confirms a synthetic queued edit through the service contract',async t=>{
 const f=prepared(t),directory=mkdtempSync(join(tmpdir(),'tormie-settings-roundtrip-'));t.after(()=>rmSync(directory,{recursive:true,force:true}));
 const local=new LocalStore(directory,{seed:false});local.data.owner={id:f.user,email:'settings@synthetic.invalid',origin:'https://synthetic.invalid'};
 local.data.agentHostID=f.host;local.data.agentInstallationID=f.installation;
 local.data.agents=[{id:f.local,name:'Synthetic Codex',kind:'codex',revision:4,enabled:true,instructions:'Synthetic instructions',provider:'synthetic',model:'small',workspace:'/Users/synthetic/untouched'}];local.save();
 f.settings.update(f.user,f.session,f.agent,f.body(),'roundtrip');
 const account={status:'signed_in',epoch:1,origin:'https://synthetic.invalid',session:{user:{id:f.user}},store:local,current:(epoch,value)=>epoch===1&&value===local,async signedInRequest(path,{body}={}){
  if(path==='agent-hosts')return f.hosts.registerHost(f.user,f.session,body);
  if(path.endsWith('/heartbeat'))return f.hosts.heartbeatHost(f.user,f.session,f.host,body);
  if(path.endsWith('/settings/claim'))return f.settings.claim(f.user,f.session,f.host);
  const result=path.match(/\/settings\/([^/]+)\/result$/);if(result)return f.settings.complete(f.user,f.session,f.host,result[1],body);
  if(path.endsWith('/claim'))return {task:null};throw Error('Unexpected synthetic host route');
 }};
 const host=new AgentHost({account,getStore:()=>local,getHost:()=>({connected:false}),getHarnesses:()=>[{kind:'codex',connected:true}],admit(){throw Error('No model call authorized');},cancel:async()=>{}});t.after(()=>host.close());
 await host.tick();const confirmed=f.settings.read(f.user,f.agent);
 assert.equal(confirmed.space.version,5);assert.equal(confirmed.space.prompt,'New synthetic instructions');assert.equal(confirmed.pending_update.status,'applied');
 assert.equal(local.data.agents[0].revision,5);assert.equal(local.data.agents[0].workspace,'/Users/synthetic/untouched');assert.equal(local.data.runs.length,0);
 assert.equal(new LocalStore(directory,{seed:false}).data.agentSettingsReceipts[confirmed.pending_update.id].acknowledged,true);
});
test('a lost update acknowledgement cannot overwrite a newer Mac edit or block its durable receipt',t=>{
 const f=prepared(t);f.settings.update(f.user,f.session,f.agent,f.body(),'racing-edit');const command=f.settings.claim(f.user,f.session,f.host).command;
 f.register(6,{schema_version:1,prompt:'Newer local edit',provider:'synthetic',model:'small'});
 const outcome={lease_id:command.lease_id,status:'applied',revision:5,name:'Synthetic Codex',settings:{schema_version:1,prompt:'New synthetic instructions',provider:'synthetic',model:'small'}};
 const result=f.settings.complete(f.user,f.session,f.host,command.id,outcome);
 assert.equal(result.space.version,6);assert.equal(result.space.prompt,'Newer local edit');assert.equal(result.pending_update.status,'conflict');
 assert.deepEqual(f.settings.complete(f.user,f.session,f.host,command.id,outcome),result);assert.equal(f.settings.hasHostWork(f.user,f.host),false);
});
