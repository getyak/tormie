import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtempSync,rmSync,writeFileSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
import {ACPHost} from '../acp-host.mjs';
import {AccountAgentSession} from '../acp-session.mjs';

async function fixture(t,kind='codex',validate,wait=0){
 const root=mkdtempSync(join(tmpdir(),'tormie-acp-test-'));
 const executable=join(root,'synthetic.cjs'),host=new ACPHost(root),run={agentId:kind,remoteChat:{id:'task',conversationID:'chat'}};
 writeFileSync(executable,`#!/usr/bin/env node
 let input='';
 process.stdin.on('data',b=>input+=b);
 process.stdin.on('end',()=>setTimeout(()=>{
  const answer=input.includes('first synthetic turn')?'remembered':'empty';
  const events=${JSON.stringify(kind)}==='codex'
   ?[{type:'item.completed',item:{type:'agent_message',text:answer}},{type:'turn.completed'}]
   :[{type:'result',subtype:'success',result:answer,is_error:false}];
  for(const e of events)console.log(JSON.stringify(e));
 },${wait}));`,{mode:0o700});
 const session=new AccountAgentSession({host,owner:{id:'fixture',origin:'https://synthetic.invalid'},profile:{kind,executable},run,validate});
 t.after(async()=>{host.close();await session.terminate();rmSync(root,{recursive:true,force:true});});
 await session.connect();
 const ask=async message=>{
  const end=new Promise(resolve=>{const off=session.on(e=>{if(e.type==='message_end'){off();resolve(e.message);}});});
  await session.command('prompt',{message});return end;
 };
 return {session,ask,run,host};
}
for(const kind of ['codex','claude'])test(kind+' uses one ACP session across rounds and isolates the next task',async t=>{
 const a=await fixture(t,kind),b=await fixture(t,kind);
 assert.equal(a.run.transport,'acp');
 assert.throws(()=>a.host.claimConversation({id:'fixture',origin:'https://synthetic.invalid'},a.run,{}),/already replying/);
 await assert.rejects(a.host.handle('read',{key:a.session.client.sessionId},false),/session has ended/);
 const id=a.session.client.sessionId;
 assert.notEqual(id,b.session.client.sessionId);
 assert.equal((await a.ask('first synthetic turn')).content[0].text,'remembered');
 assert.equal((await a.ask('next')).content[0].text,'remembered');
 assert.equal(a.session.client.sessionId,id);
 assert.equal((await b.ask('next')).content[0].text,'empty');
});
test('slow permission renewal inside the five second window permits only one submission',async t=>{
 let checks=0;
 const {ask,session}=await fixture(t,'codex',async()=>{checks++;await delay(1744);return {valid:true};},2800);
 const response=await ask('first synthetic turn');
 assert.equal(checks,1);assert.equal(response.stopReason,'stop');
 assert.equal(session.client.counter,3);
});
test('permission revocation racing a completed ACP turn suppresses the result',async t=>{
 const {ask,run}=await fixture(t,'codex',async()=>{await delay(900);return {valid:false};},2700);
 const response=await ask('first synthetic turn');
 assert.equal(run.failureCode,'lease_invalid');assert.equal(response.stopReason,'error');assert.equal(response.content[0].text,'');
});
test('closing the workspace stops the entire ACP process and rejects late output',async t=>{
 const {ask,session,host}=await fixture(t,'codex',undefined,30000);
 const answer=ask('first synthetic turn');await delay(100);host.close();
 assert.equal((await answer).content[0].text,'');
 await session.client.exited;assert.equal(host.clients.size,0);assert.equal(existsSync(session.client.directory),false);
});
