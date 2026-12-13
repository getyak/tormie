import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createApplication} from '../../server/http.mjs';
import {configuration} from '../../server/config.mjs';
import {sha} from '../../server/store.mjs';
import {grantSyntheticProcessing} from '../helpers/privacy.mjs';

async function fixture(t,kind='codex'){
 const directory=mkdtempSync(join(tmpdir(),'tormie-privacy-remote-'));
 const app=createApplication({config:configuration({TORMIE_DATA_DIR:directory,TORMIE_AI_PROVIDER:'none'}),startBackgroundWork:false});
 const user=app.store.createUser('synthetic-privacy-remote@example.invalid','synthetic-password');
 grantSyntheticProcessing(app,user);
 const phone=app.store.issueSession(user.id),hostSession=app.store.issueSession(user.id);
 const server=createServer(app.handle);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await app.close();rmSync(directory,{recursive:true,force:true});});
 const origin='http://127.0.0.1:'+server.address().port;
 async function request(path,body,token=phone.token){
  const response=await fetch(origin+'/api/v1'+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,'X-Tormie-User-ID':user.id,'Content-Type':'application/json','Idempotency-Key':randomUUID()},...(body?{body:JSON.stringify(body)}:{})});
  const value=await response.json();assert.equal(response.status,body?path==='/messages'?201:200:200,JSON.stringify(value));return value;
 }
 const host=randomUUID(),local=randomUUID();
 await request('/agent-hosts',{host_id:host,name:'Synthetic consent-review Mac',agents:[{id:local,name:'Synthetic remote Agent',kind,revision:1,enabled:true,ready:true,busy:false}]},hostSession.token);
 const changeDisclosure=()=>{app.config.ai.base_url='https://changed-recipient.invalid';assert.equal(app.store.privacy.read(user.id).ai_processing,false);};
 const claim=path=>request('/agent-hosts/'+host+path,{},hostSession.token);
 return {app,user,phone,host,local,request,claim,changeDisclosure};
}

test('changed processing disclosure fences queued Mac chat and re-grant cannot replay the old prompt',async t=>{
 const f=await fixture(t);
 const agent=(await f.request('/conversation-agents')).agents.find(item=>item.location==='mac');
 const sent=await f.request('/messages',{agent_id:agent.id,text:'Synthetic queued original prompt.',request_ai:true});
 assert.equal(sent.run.status,'waiting_for_agent');
 f.changeDisclosure();
 assert.equal((await f.claim('/chats/claim')).task,null,'Current disclosure consent must be checked before any prompt leaves the service.');
 const old=f.app.store.db.prepare('SELECT status FROM remote_chat_tasks WHERE run_id=?').get(sent.run.id);
 assert.equal(old.status,'failed');
 grantSyntheticProcessing(f.app,f.user);
 assert.equal((await f.claim('/chats/claim')).task,null,'A renewed permission does not authorize automatic replay of an earlier blocked prompt.');
 const fresh=await f.request('/messages',{agent_id:agent.id,text:'A new deliberate synthetic prompt.',request_ai:true});
 const claimed=await f.claim('/chats/claim');
 assert.equal(claimed.task.prompt,'A new deliberate synthetic prompt.');
 assert.notEqual(fresh.run.id,sent.run.id);
});

test('changed processing disclosure fences host delegation and re-grant cannot replay the old task',async t=>{
 const f=await fixture(t,'pi');
 const original=await f.request('/messages',{text:'Synthetic approved delegation parent.',request_ai:true});
 // The synthetic provider is disabled. Seed only the already-authorized runner
 // state that a prior release can leave on disk; no model or private data runs.
 const input=JSON.parse(f.app.runs.owned(f.user.id,original.run.id).input);
 Object.assign(input,{tools_authorized:true,tool_session_hash:sha(f.phone.token)});
 f.app.store.db.prepare("UPDATE runs SET status='running',input=? WHERE id=?").run(JSON.stringify(input),original.run.id);
 const accepted=await f.app.agentTools.invokeTool({user:f.user.id,agent:'tormie',name:'tormie_agent_delegate',arguments:{target_id:'host:'+f.host+':'+f.local,prompt:'Synthetic previously approved delegated prompt.',sources:[]},key:'synthetic-privacy-delegation',runId:original.run.id,session_hash:sha(f.phone.token),approved:true});
 assert.equal(accepted.delegation.status,'queued');
 f.changeDisclosure();
 assert.equal((await f.claim('/claim')).task,null,'A valid host session cannot replace current processing permission.');
 assert.equal(f.app.agentTools.ownedTask(f.user.id,accepted.delegation.id).status,'failed');
 grantSyntheticProcessing(f.app,f.user);
 assert.equal((await f.claim('/claim')).task,null,'The blocked delegation remains terminal after permission is renewed.');
});
