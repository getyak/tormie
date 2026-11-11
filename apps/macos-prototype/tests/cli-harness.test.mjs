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

test('Stop terminates only the owned invocation and keeps its partial reply',async t=>{
 const root=mkdtempSync(join(tmpdir(),'tormie-cli-stop-'));t.after(()=>rmSync(root,{recursive:true,force:true}));const executable=join(root,'claude');
 writeFileSync(executable,'#!/usr/bin/env node\nprocess.stdin.resume();process.stdin.on("end",()=>{console.log(JSON.stringify({type:"stream_event",event:{type:"content_block_delta",delta:{type:"text_delta",text:"Partial"}}}));setInterval(()=>{},1000);});');chmodSync(executable,0o700);
 const rpc=new CLIHarness({kind:'claude',executable,workspace:root});t.after(()=>rpc.terminate());const events=[];let partial;const ready=new Promise(resolve=>partial=resolve);const done=new Promise(resolve=>rpc.on(e=>{events.push(e);if(e.type==='message_update')partial();if(e.type==='agent_settled')resolve();}));await rpc.command('prompt',{message:'Hello'});await ready;await rpc.command('abort');await done;assert.equal(events.find(e=>e.type==='message_end').message.stopReason,'aborted');assert.equal(events.find(e=>e.type==='message_end').message.content[0].text,'Partial');assert.equal(rpc.child,null);
});
