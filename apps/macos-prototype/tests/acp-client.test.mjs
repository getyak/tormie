import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync,existsSync,realpathSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {ACPHost} from '../acp-host.mjs';
import {ACPClient} from '../acp-client.mjs';

const script=`
const lines=require('node:readline').createInterface({input:process.stdin});
const send=object=>console.log(JSON.stringify({jsonrpc:'2.0',...object}));
let turn;
lines.on('line',line=>{
  const {method,id,params,result}=JSON.parse(line);
  if(method==='initialize'&&!params.clientCapabilities.terminal&&!params.clientCapabilities.fs.readTextFile)
    send({id,result:{protocolVersion:1}});
  if(method==='session/new'&&params.cwd===process.cwd()&&!params.mcpServers.length)
    send({id,result:{sessionId:'test'}});
  if(method==='session/prompt'){
    turn=id;
    if(params.prompt[0].text==='wait')return;
    if(params.prompt[0].text==='login')return send({id,error:{code:-32000,message:'sensitive details'}});
    send({id:400,method:'session/request_permission',params:{}});
  }
  if(id===400&&result?.outcome.outcome==='cancelled'){
    for(const [sessionId,text] of [['other','wrong'],['test','synthetic'],['test',' reply']])
      send({method:'session/update',params:{sessionId,update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text}}}});
    send({id:turn,result:{stopReason:'end_turn'}});
  }
  if(method==='session/cancel')process.exit(0);
});`;
test('ACP host requires native approval, isolates sessions and rejects tool requests',async t=>{
  const root=mkdtempSync(join(tmpdir(),'tormie-test-'));
  const host=new ACPHost(root);
  t.after(()=>{host.close();rmSync(root,{force:true,recursive:true});});
  const path=join(root,'synthetic agent.cjs');
  writeFileSync(path,'#!/usr/bin/env node\n'+script,{mode:0o700});
  const input={id:'custom',path:realpathSync(path)};
  for(const action of ['open','install','resolve'])await assert.rejects(host.handle(action,input,false),{status:403});
  const {key}=await host.handle('open',input,true);
  const {directory}=host.sessions.get(key);
  assert.notEqual(directory,process.cwd());
  await host.handle('send',{key,message:'hi'});
  await assert.rejects(host.handle('send',{key,message:'second'}),/not ready/);
  for(let i=0;i<100&&(await host.handle('read',{key})).state==='running';i++)await delay(10);
  assert.deepEqual(await host.handle('read',{key}),{text:'synthetic reply',denied:true,state:'complete',error:undefined});
  await host.handle('send',{key,message:'wait'});
  host.close();
  assert.equal(existsSync(directory),false);
  await assert.rejects(host.handle('read',{key}),/session has ended/);
});
test('ACP distinguishes authentication and protocol failures without exposing process details',async t=>{
  const launch=(code,timeout=3000)=>{
    const client=new ACPClient({executable:process.execPath,args:['-e',code],timeout});
    t.after(()=>client.close());return client;
  };
  const client=launch(script);
  await client.connect();client.prompt('login');
  for(let i=0;i<100&&!client.closed;i++)await delay(10);
  assert.match(client.error,/Sign in/);assert.doesNotMatch(client.error,/sensitive/);
  await assert.rejects(launch('console.log("private output")').connect(),/did not speak ACP/);
  await assert.rejects(launch('process.stdin.resume()',120).connect(),/timed out/);
});
test('ACP catalog only installs integrity-pinned npm packages',()=>{
  for(const id of ['codex-acp','claude-agent-acp']){
    const {packages}=JSON.parse(readFileSync(new URL('../acp-catalog/'+id+'/package-lock.json',import.meta.url)));
    for(const [name,pkg] of Object.entries(packages)){
      if(!name)continue;
      assert.equal(new URL(pkg.resolved).origin,'https://registry.npmjs.org');
      assert.match(pkg.integrity,/^sha512-/);
    }
  }
});
