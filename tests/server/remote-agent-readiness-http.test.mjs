import {grantSyntheticProcessing} from '../helpers/privacy.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {createApplication} from '../../server/http.mjs';
import {configuration} from '../../server/config.mjs';
import {sha} from '../../server/store.mjs';
import {AgentHost} from '../../apps/macos-prototype/agent-host.mjs';
import {remotePiSupport} from '../../apps/macos-prototype/remote-pi-runtime.mjs';

async function fixture(t){
 const directory=mkdtempSync(join(tmpdir(),'tormie-readiness-http-')),app=createApplication({config:configuration({TORMIE_DATA_DIR:join(directory,'service')})}),server=createServer(app.handle);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{await new Promise(resolve=>server.close(resolve));await app.close();rmSync(directory,{recursive:true,force:true});});
 const origin='http://127.0.0.1:'+server.address().port,user=app.store.createUser('readiness@synthetic.invalid','synthetic-password'),phoneToken=app.store.issueSession(user.id).token,hostToken=app.store.issueSession(user.id).token;
 grantSyntheticProcessing(app,user);
 const request=async(path,{body,token=phoneToken,method=body?'POST':'GET'}={})=>{const response=await fetch(origin+'/api/v1'+path,{method,headers:{Authorization:'Bearer '+token,'X-Tormie-User-ID':user.id,'Content-Type':'application/json','Idempotency-Key':randomUUID()},...(body?{body:JSON.stringify(body)}:{})});return {status:response.status,value:await response.json()};};
 return {directory,app,user,phoneToken,hostToken,request};
}
test('OAuth Pi with no other Agent still claims cloud delegation while phone chat is unavailable',{timeout:15000},async t=>{
 const f=await fixture(t),source=join(f.directory,'synthetic-pi');mkdirSync(source);writeFileSync(join(source,'auth.json'),JSON.stringify({synthetic:{type:'oauth',refresh:'synthetic-only'}}));writeFileSync(join(source,'models.json'),JSON.stringify({providers:{synthetic:{models:[{id:'small'}]}}}));
 const agent={id:randomUUID(),name:'Synthetic OAuth Pi',kind:'pi',provider:'synthetic',model:'small',revision:1,enabled:true,instructions:'Synthetic instructions'},local={data:{agents:[agent],runs:[]},save(){}},calls=[];let admitted=0;
 const account={status:'signed_in',epoch:1,store:local,current:(epoch,value)=>epoch===1&&value===local,async signedInRequest(path,{body}){calls.push(path);const response=await f.request('/'+path,{body,token:f.hostToken});if(response.status!==200)throw Object.assign(Error('Synthetic HTTP failure'),{status:response.status,code:response.value.error?.code});return response.value;}};
 const host=new AgentHost({account,getStore:()=>local,getHost:()=>({connected:true}),remoteReady:value=>remotePiSupport({...value,sourceAgentDir:source,baseEnv:{}}).supported,admit(task,value){admitted++;const run={id:randomUUID(),agentId:value.id,status:'running',profile:{kind:'pi'}};local.data.runs.push(run);return run;},admitChat(){throw Error('Unsupported phone chat cannot execute');},cancel:async()=>{}});t.after(()=>host.close());await host.tick();
 const general=(await f.request('/agent-directory')).value.agents.find(item=>item.location==='mac');assert.equal(general.status,'online');assert.equal(general.chat_status,'unavailable');assert.equal(general.capabilities.delegation,true);assert.equal(general.capabilities.remote_chat,false);
 const phone=(await f.request('/conversation-agents')).value.agents.find(item=>item.location==='mac');assert.equal(phone.status,'unavailable');
 const denied=await f.request('/messages',{body:{agent_id:phone.id,text:'Synthetic phone question',sources:[],request_ai:true}});assert.equal(denied.status,409);assert.equal(f.app.store.db.prepare('SELECT count(*) n FROM messages').get().n,0);
 const space=await f.request('/agents/'+phone.id+'/space');assert.equal(space.status,200);assert.deepEqual(space.value.runtime.editable_fields,['profile.name','prompt']);
 const edit=await f.request('/agents/'+phone.id+'/space',{method:'PUT',body:{...space.value.space,expected_version:space.value.space.version,prompt:'New synthetic preferences'}});assert.equal(edit.status,202);assert.equal(edit.value.pending_update.status,'queued');await host.tick();
 const saved=await f.request('/agents/'+phone.id+'/space');assert.equal(saved.value.pending_update.status,'applied');assert.equal(saved.value.space.prompt,'New synthetic preferences');assert.equal(local.data.agents[0].revision,2);
 const conversation=f.app.agents.conversation(f.user.id);
 const message=f.app.store.createMessage(f.user.id,{conversation_id:conversation.id,text:'Synthetic approved cloud delegation parent.'},'synthetic-delegation-parent');
 const parent=f.app.runs.insert(f.user.id,{kind:'conversation',conversation_id:conversation.id,message_id:message.id,tools_authorized:true,tool_session_hash:sha(f.phoneToken)}).id;
 f.app.store.db.prepare("UPDATE runs SET status='running' WHERE id=?").run(parent);
 const delegated=await f.app.agentTools.invokeTool({user:f.user.id,agent:'tormie',name:'tormie_agent_delegate',arguments:{target_id:general.id,prompt:'Approved synthetic delegated task',sources:[]},key:'synthetic-exact-approval',runId:parent,session_hash:sha(f.phoneToken),approved:true});assert.equal(delegated.pending,true);
 await host.tick();assert.equal(admitted,1);assert.ok(calls.includes('agent-hosts/'+local.data.agentHostID+'/claim'));assert.equal(calls.some(path=>path.endsWith('/chats/claim')),false);
 assert.equal(f.app.agentTools.getTask(f.user.id,delegated.delegation.id).status,'running');
});
test('chat readiness changes are rechecked by phone send and queued chat claim without disabling ordinary readiness',{timeout:15000},async t=>{
 const f=await fixture(t),host=randomUUID(),agent={id:randomUUID(),name:'Synthetic Pi',kind:'pi',revision:1,enabled:true,ready:true,chat_ready:true,busy:false};
 assert.equal((await f.request('/agent-hosts',{token:f.hostToken,body:{host_id:host,name:'Synthetic Mac',agents:[agent]}})).status,200);
 const phone=(await f.request('/conversation-agents')).value.agents.find(item=>item.location==='mac');assert.equal(phone.status,'online');
 const sent=await f.request('/messages',{body:{agent_id:phone.id,text:'Synthetic queued phone task',sources:[],request_ai:true}});assert.equal(sent.status,201);
 const heartbeat=await f.request('/agent-hosts/'+host+'/heartbeat',{token:f.hostToken,body:{agents:[{...agent,chat_ready:false}]}});assert.equal(heartbeat.status,200);
 const claim=await f.request('/agent-hosts/'+host+'/chats/claim',{token:f.hostToken,body:{}});assert.equal(claim.status,200);assert.equal(claim.value.task,null);
 assert.equal((await f.request('/runs/'+sent.value.run.id)).value.run.status,'failed');
 const general=(await f.request('/agent-directory')).value.agents.find(item=>item.location==='mac');assert.equal(general.status,'online');assert.equal(general.chat_status,'unavailable');
 const blocked=await f.request('/messages',{body:{agent_id:phone.id,text:'Synthetic later phone task',sources:[],request_ai:true}});assert.equal(blocked.status,409);assert.equal(f.app.store.db.prepare('SELECT count(*) n FROM messages').get().n,1);
});
