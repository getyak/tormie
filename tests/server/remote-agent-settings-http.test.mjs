import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {createApplication} from '../../server/http.mjs';
import {configuration} from '../../server/config.mjs';

test('phone settings stay pending until the authenticated Mac acknowledges the exact update',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'tormie-settings-http-'));
 const app=createApplication({config:configuration({TORMIE_DATA_DIR:directory})}),server=createServer(app.handle);
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{await new Promise(resolve=>server.close(resolve));await app.close();rmSync(directory,{recursive:true,force:true});});
 const user=app.store.createUser('settings-http@synthetic.invalid','synthetic-password');
 const hostToken=app.store.issueSession(user.id).token,phoneToken=app.store.issueSession(user.id).token;
 const request=async(path,{body,token=phoneToken,method=body?'POST':'GET'}={})=>{
  const response=await fetch('http://127.0.0.1:'+server.address().port+'/api/v1'+path,{method,headers:{Authorization:'Bearer '+token,'X-Tormie-User-ID':user.id,'Content-Type':'application/json','Idempotency-Key':randomUUID()},...(body?{body:JSON.stringify(body)}:{})});
  return {status:response.status,value:await response.json()};
 };
 const host=randomUUID(),local=randomUUID();
 await request('/agent-hosts',{token:hostToken,body:{host_id:host,name:'Synthetic Mac',agents:[{id:local,name:'Codex',kind:'codex',revision:1,enabled:true,ready:true,busy:false,settings:{schema_version:1,prompt:'Original synthetic instructions'}}]}});
 const directoryResult=await request('/conversation-agents');const agent=directoryResult.value.agents.find(x=>x.location==='mac');assert.ok(agent);
 const before=await request('/agents/'+agent.id+'/space');assert.equal(before.status,200);assert.equal(before.value.space.prompt,'Original synthetic instructions');
 const update=await request('/agents/'+agent.id+'/space',{method:'PUT',body:{...before.value.space,prompt:'New synthetic instructions',expected_version:1}});
 assert.equal(update.status,202);assert.equal(update.value.space.prompt,'Original synthetic instructions');assert.equal(update.value.pending_update.status,'queued');
 const claim=await request('/agent-hosts/'+host+'/settings/claim',{token:hostToken,body:{}});assert.equal(claim.status,200);
 const command=claim.value.command;assert.equal(command.changes.instructions,'New synthetic instructions');
 const acknowledged=await request('/agent-hosts/'+host+'/settings/'+command.id+'/result',{token:hostToken,body:{lease_id:command.lease_id,status:'applied',revision:2,name:'Codex',settings:{schema_version:1,prompt:'New synthetic instructions'}}});
 assert.equal(acknowledged.status,200);assert.equal(acknowledged.value.space.version,2);assert.equal(acknowledged.value.space.prompt,'New synthetic instructions');
 assert.equal((await request('/agents/'+agent.id+'/space')).value.pending_update.status,'applied');
});
