import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,chmodSync,rmSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {CLIHarness} from '../cli-harness.mjs';

for(const kind of ['codex','claude'])test(kind+' streams a real CLI reply and reuses only its own conversation',async t=>{
 const root=mkdtempSync(join(tmpdir(),'tormie-cli-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const executable=join(root,kind),input=join(root,'input.json');
 writeFileSync(executable,`#!/usr/bin/env node\nlet text='';process.stdin.on('data',b=>text+=b);process.stdin.on('end',()=>{require('fs').writeFileSync(${JSON.stringify(input)},JSON.stringify({args:process.argv.slice(2),text}));for(const event of ${JSON.stringify(kind==='codex'?[{type:'item.completed',item:{type:'agent_message',text:'A useful reply'}},{type:'turn.completed'}]:[{type:'stream_event',event:{type:'content_block_delta',delta:{type:'text_delta',text:'A useful reply'}}},{type:'result',subtype:'success',result:'A useful reply',is_error:false}])})console.log(JSON.stringify(event));});\n`);chmodSync(executable,0o700);
 const rpc=new CLIHarness({kind,executable,workspace:root,instructions:'Be concise',messages:[{role:'user',text:'Remember only this conversation'}]});t.after(()=>rpc.terminate());
 const events=[];const done=new Promise(resolve=>rpc.on(e=>{events.push(e);if(e.type==='agent_settled')resolve();}));
 await rpc.command('prompt',{message:'A follow-up'});await done;
 assert.equal(events.find(e=>e.type==='message_end').message.content[0].text,'A useful reply');
 assert.equal(events.filter(e=>e.type==='agent_settled').length,1);
 const captured=JSON.parse(readFileSync(input));assert.match(captured.text,/Remember only this conversation/);assert.match(captured.text,/A follow-up/);
 if(kind==='codex'){assert.ok(captured.args.includes('--ignore-user-config'));assert.ok(captured.args.includes('--ephemeral'));assert.ok(captured.args.includes('read-only'));}
 else {assert.ok(captured.args.includes('--safe-mode'));assert.ok(captured.args.includes('--no-session-persistence'));assert.ok(captured.args.includes('--tools'));}
});

test('a CLI result followed by a nonzero exit is never confirmed as success',async t=>{
 const root=mkdtempSync(join(tmpdir(),'tormie-cli-fail-'));t.after(()=>rmSync(root,{recursive:true,force:true}));const executable=join(root,'codex');
 writeFileSync(executable,'#!/usr/bin/env node\nprocess.stdin.resume();process.stdin.on("end",()=>{console.log(JSON.stringify({type:"item.completed",item:{type:"agent_message",text:"Partial reply"}}));process.exitCode=1;});');chmodSync(executable,0o700);
 const rpc=new CLIHarness({kind:'codex',executable,workspace:root});t.after(()=>rpc.terminate());const events=[];const done=new Promise(resolve=>rpc.on(e=>{events.push(e);if(e.type==='agent_settled')resolve();}));await rpc.command('prompt',{message:'Hello'});await done;
 assert.equal(events.find(e=>e.type==='message_end').message.stopReason,'error');
});

for(const [name,protocol,exitCode,expected] of [
 ['recovered reconnect warning',[{type:'error',message:'Reconnecting... 1/5 (synthetic stream interruption)'},{type:'item.completed',item:{type:'agent_message',text:'Confirmed synthetic reply'}},{type:'turn.completed'}],0,'stop'],
 ['unrecovered reconnect warning',[{type:'error',message:'Reconnecting... 1/5 (synthetic stream interruption)'}],0,'error'],
 ['terminal failed turn followed by inconsistent completion',[{type:'turn.failed',error:{message:'Synthetic terminal failure'}},{type:'item.completed',item:{type:'agent_message',text:'Unconfirmed reply'}},{type:'turn.completed'}],0,'error'],
 ['error after the final completion',[{type:'item.completed',item:{type:'agent_message',text:'Unconfirmed reply'}},{type:'turn.completed'},{type:'error',message:'Synthetic final failure'}],0,'error'],
 ['recovered warning followed by a nonzero exit',[{type:'error',message:'Reconnecting... 1/5'},{type:'item.completed',item:{type:'agent_message',text:'Unconfirmed reply'}},{type:'turn.completed'}],1,'error']
])test('Codex confirms '+name+' only from its final result and process exit',async t=>{
 const root=mkdtempSync(join(tmpdir(),'tormie-cli-reconnect-'));t.after(()=>rmSync(root,{recursive:true,force:true}));const executable=join(root,'codex');
 writeFileSync(executable,'#!/usr/bin/env node\nprocess.stdin.resume();process.stdin.on("end",()=>{for(const event of '+JSON.stringify(protocol)+')console.log(JSON.stringify(event));process.exitCode='+exitCode+';});');chmodSync(executable,0o700);
 const rpc=new CLIHarness({kind:'codex',executable,workspace:root});t.after(()=>rpc.terminate());const events=[];const done=new Promise(resolve=>rpc.on(e=>{events.push(e);if(e.type==='agent_settled')resolve();}));
 await rpc.command('prompt',{message:'Synthetic connectivity check'});await done;
 assert.equal(events.find(e=>e.type==='message_end').message.stopReason,expected);
 assert.equal(events.filter(e=>e.type==='agent_settled').length,1);
});

test('Codex cannot recover an output limit with a completion emitted during shutdown',async t=>{
 const root=mkdtempSync(join(tmpdir(),'tormie-cli-limit-'));t.after(()=>rmSync(root,{recursive:true,force:true}));const executable=join(root,'codex');
 writeFileSync(executable,`#!/usr/bin/env node
process.stdin.resume();process.stdin.on('end',()=>{
 process.on('SIGTERM',()=>setTimeout(()=>process.exit(0),20));
 const reply=JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'Partial synthetic reply'}})+'\\n';
 const line=JSON.stringify({type:'padding',text:'x'.repeat(32000)})+'\\n';
 let remaining=4*1024*1024-Buffer.byteLength(reply),padding='';
 while(remaining>Buffer.byteLength(line)+100){padding+=line;remaining-=Buffer.byteLength(line);}
 const shell=JSON.stringify({type:'padding',text:''})+'\\n';
 padding+=JSON.stringify({type:'padding',text:'x'.repeat(remaining-Buffer.byteLength(shell))})+'\\n';
 process.stdout.write(reply+padding,()=>setTimeout(()=>process.stdout.write(JSON.stringify({type:'turn.completed'})+'\\n',()=>setTimeout(()=>process.exit(0),30)),100));
});`);chmodSync(executable,0o700);
 const rpc=new CLIHarness({kind:'codex',executable,workspace:root});t.after(()=>rpc.terminate());const events=[];const done=new Promise(resolve=>rpc.on(e=>{events.push(e);if(e.type==='agent_settled')resolve();}));
 await rpc.command('prompt',{message:'Synthetic output limit check'});await done;
 assert.equal(events.find(e=>e.type==='message_end').message.stopReason,'error');
});

test('Codex cannot recover its deadline with a completion emitted during shutdown',async t=>{
 const root=mkdtempSync(join(tmpdir(),'tormie-cli-deadline-'));t.after(()=>rmSync(root,{recursive:true,force:true}));const executable=join(root,'codex');
 writeFileSync(executable,`#!/usr/bin/env node
process.stdin.resume();process.stdin.on('end',()=>{
 process.on('SIGTERM',()=>process.stdout.write(JSON.stringify({type:'turn.completed'})+'\\n',()=>setTimeout(()=>process.exit(0),20)));
 console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'Partial synthetic reply'}}));setInterval(()=>{},1000);
});`);chmodSync(executable,0o700);
 t.mock.timers.enable({apis:['setTimeout']});
 const rpc=new CLIHarness({kind:'codex',executable,workspace:root});t.after(()=>rpc.terminate());const events=[];let ready;const partial=new Promise(resolve=>ready=resolve);const done=new Promise(resolve=>rpc.on(e=>{events.push(e);if(e.type==='message_update')ready();if(e.type==='agent_settled')resolve();}));
 await rpc.command('prompt',{message:'Synthetic deadline check'});await partial;t.mock.timers.tick(170000);await done;
 assert.equal(events.find(e=>e.type==='message_end').message.stopReason,'error');
});

test('Stop terminates only the owned invocation and keeps its partial reply',async t=>{
 const root=mkdtempSync(join(tmpdir(),'tormie-cli-stop-'));t.after(()=>rmSync(root,{recursive:true,force:true}));const executable=join(root,'claude');
 writeFileSync(executable,'#!/usr/bin/env node\nprocess.stdin.resume();process.stdin.on("end",()=>{console.log(JSON.stringify({type:"stream_event",event:{type:"content_block_delta",delta:{type:"text_delta",text:"Partial"}}}));setInterval(()=>{},1000);});');chmodSync(executable,0o700);
 const rpc=new CLIHarness({kind:'claude',executable,workspace:root});t.after(()=>rpc.terminate());const events=[];let partial;const ready=new Promise(resolve=>partial=resolve);const done=new Promise(resolve=>rpc.on(e=>{events.push(e);if(e.type==='message_update')partial();if(e.type==='agent_settled')resolve();}));await rpc.command('prompt',{message:'Hello'});await ready;await rpc.command('abort');await done;assert.equal(events.find(e=>e.type==='message_end').message.stopReason,'aborted');assert.equal(events.find(e=>e.type==='message_end').message.content[0].text,'Partial');assert.equal(rpc.child,null);
});
