import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,chmodSync,rmSync,readFileSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {CLIHarness} from '../cli-harness.mjs';

for(const kind of ['codex','claude'])test(kind+' protocol fixture streams a reply and reuses only its own conversation',async t=>{
 const root=mkdtempSync(join(tmpdir(),'tormie-cli-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const executable=join(root,kind),input=join(root,'input.json');
 writeFileSync(executable,`#!/usr/bin/env node\nlet text='';process.stdin.on('data',b=>text+=b);process.stdin.on('end',()=>{require('fs').writeFileSync(${JSON.stringify(input)},JSON.stringify({args:process.argv.slice(2),text,cwd:process.cwd(),runtime:process.env.CODEX_HOME,realRuntime:process.env.CODEX_HOME?require('fs').realpathSync(process.env.CODEX_HOME):null}));for(const event of ${JSON.stringify(kind==='codex'?[{type:'item.completed',item:{type:'agent_message',text:'A useful reply'}},{type:'turn.completed'}]:[{type:'stream_event',event:{type:'content_block_delta',delta:{type:'text_delta',text:'A useful reply'}}},{type:'result',subtype:'success',result:'A useful reply',is_error:false}])})console.log(JSON.stringify(event));});\n`);chmodSync(executable,0o700);
 const rpc=new CLIHarness({kind,executable,workspace:root,instructions:'Be concise',messages:[{role:'user',text:'Remember only this conversation'},{role:'assistant',text:'x'.repeat(160000)+' RECENT_RESULT'}]});t.after(()=>rpc.terminate());
 const events=[];const done=new Promise(resolve=>rpc.on(e=>{events.push(e);if(e.type==='agent_settled')resolve();}));
 await rpc.command('prompt',{message:'A follow-up'});await done;
 assert.equal(events.find(e=>e.type==='message_end').message.content[0].text,'A useful reply');
 assert.equal(events.filter(e=>e.type==='agent_settled').length,1);
 const captured=JSON.parse(readFileSync(input));assert.match(captured.text,/Remember only this conversation/);assert.match(captured.text,/A follow-up/);
 assert.match(captured.text,/RECENT_RESULT/);assert.ok(captured.text.length<=159000);
 assert.ok(events.some(event=>event.type==='history_compacted'));
 assert.equal(rpc.messages[1].text.length,160014);
 if(kind==='codex'){assert.ok(captured.args.includes('--ignore-user-config'));assert.ok(captured.args.includes('--ephemeral'));assert.ok(captured.args.includes('read-only'));assert.equal(captured.cwd,captured.realRuntime);assert.notEqual(captured.cwd,realpathSync(root));assert.ok(captured.args.includes('web_search="disabled"'));for(const feature of ['shell_tool','view_image','multi_agent','apps','memories'])assert.ok(captured.args.some((arg,index)=>arg==='--disable'&&captured.args[index+1]===feature));}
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

test('Codex protocol fixture receives only selected card MCP tools, emits receipts and clears private runtime',async t=>{
 const root=mkdtempSync(join(tmpdir(),'tormie-cli-cards-'));t.after(()=>rmSync(root,{recursive:true,force:true}));const executable=join(root,'codex'),capture=join(root,'capture.json');
 const {fileURLToPath}=await import('node:url');
 const sdk=fileURLToPath(new URL('../../../node_modules/@modelcontextprotocol/sdk/dist/esm/client/',import.meta.url));
 writeFileSync(executable,`#!/usr/bin/env node
 (async()=>{let prompt='';for await(const part of process.stdin)prompt+=part;
 const args=process.argv.slice(2),config=args.find(arg=>arg.startsWith('mcp_servers.tormie='));
 require('fs').writeFileSync(${JSON.stringify(capture)},JSON.stringify({args,prompt,home:process.env.CODEX_HOME,brokerToken:process.env.TORMIE_TOOL_BROKER_TOKEN}));
 if(!config||!config.includes('default_tools_approval_mode="approve"')){process.exitCode=2;return;}
 const command=JSON.parse(/command=("(?:[^"\\\\]|\\\\.)*")/.exec(config)[1]);const argv=JSON.parse(/args=(\\[[^\\]]*\\])/.exec(config)[1]);
 const {Client}=await import(require('url').pathToFileURL(${JSON.stringify(join(sdk,'index.js'))}));const {StdioClientTransport}=await import(require('url').pathToFileURL(${JSON.stringify(join(sdk,'stdio.js'))}));
 const client=new Client({name:'fake-codex-protocol-test',version:'1'},{capabilities:{}});await client.connect(new StdioClientTransport({command,args:argv,env:{PATH:process.env.PATH},stderr:'pipe'}));
 const listed=await client.listTools();if(listed.tools.length!==1||listed.tools[0].name!=='tormie_notes_read')throw new Error('Incorrect tools');
 const result=await client.callTool({name:'tormie_notes_read',arguments:{record_id:'synthetic',version:1}});await client.close();
 console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:result.content[0].text}}));console.log(JSON.stringify({type:'turn.completed'}));
 })().catch(()=>{process.exitCode=1});`);chmodSync(executable,0o700);
 const calls=[],tool={name:'tormie_notes_read',description:'Read an original',inputSchema:{type:'object'}};
 const rpc=new CLIHarness({kind:'codex',executable,workspace:root,runId:'run',cardTools:[tool],broker:async input=>{calls.push(input);if(input.operation==='context-check')return {valid:true};if(input.operation==='describe')return {content:[{type:'text',text:JSON.stringify(tool)}]};return {content:[{type:'text',text:'Actual synthetic broker result'}]};}});t.after(()=>rpc.terminate());
 const events=[];const done=new Promise(resolve=>rpc.on(event=>{events.push(event);if(event.type==='agent_settled')resolve();}));await rpc.command('prompt',{message:'Read this source'});await done;
 assert.equal(events.find(event=>event.type==='message_end').message.stopReason,'stop');assert.equal(calls.filter(input=>input.operation==='call').length,1);
 assert.equal(events.filter(event=>event.type==='tool_execution_start').length,1);assert.equal(events.filter(event=>event.type==='tool_execution_end').length,1);
 const captured=JSON.parse(readFileSync(capture));assert.equal(captured.brokerToken,undefined);assert.ok(captured.args.includes('--ignore-user-config'));assert.ok(captured.args.some(arg=>arg.includes('enabled_tools=["tormie_notes_read"]')));assert.equal((await import('node:fs')).existsSync(captured.home),false);
});

test('Codex blocks model admission with invalid context; selected capabilities require a broker',async t=>{
 const root=mkdtempSync(join(tmpdir(),'tormie-cli-invalid-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const rpc=new CLIHarness({kind:'codex',executable:'/does/not/exist',workspace:root,runId:'run',cardTools:[],broker:async()=>{throw new Error('Source invalid');}});t.after(()=>rpc.terminate());
 await assert.rejects(rpc.command('prompt',{message:'Do not admit'}),/Source invalid/);assert.equal(rpc.child,null);
 assert.throws(()=>new CLIHarness({kind:'claude',executable:'/does/not/exist',workspace:root,cardTools:[{name:'tormie_notes_read'}]}),/conversation|card|tool/i);
});

test('Codex validates returned evidence before publishing a reply and removes its runtime on failure',async t=>{
 const root=mkdtempSync(join(tmpdir(),'tormie-cli-return-'));t.after(()=>rmSync(root,{recursive:true,force:true}));const executable=join(root,'codex');
 writeFileSync(executable,'#!/usr/bin/env node\nprocess.stdin.resume();process.stdin.on("end",()=>{console.log(JSON.stringify({type:"item.completed",item:{type:"agent_message",text:"Stale evidence must not escape"}}));console.log(JSON.stringify({type:"turn.completed"}));});');chmodSync(executable,0o700);
 let checks=0;const rpc=new CLIHarness({kind:'codex',executable,workspace:root,runId:'run',broker:async()=>{if(++checks>1)throw new Error('Source removed');return {valid:true};}});t.after(()=>rpc.terminate());
 const events=[];const done=new Promise(resolve=>rpc.on(event=>{events.push(event);if(event.type==='agent_settled')resolve();}));await rpc.command('prompt',{message:'Read this source'});await done;
 assert.equal(checks,2);assert.equal(events.find(event=>event.type==='message_end').message.stopReason,'error');assert.equal(events.some(event=>event.type==='message_update'),false);assert.equal(events.find(event=>event.type==='message_end').message.content[0].text,'');assert.equal(rpc.runtime,null);
});

for(const failure of ['nonzero','turn.failed','stop'])test('Codex clears stale buffered evidence on '+failure,async t=>{
 const root=mkdtempSync(join(tmpdir(),'tormie-cli-stale-'));t.after(()=>rmSync(root,{recursive:true,force:true}));const executable=join(root,'codex');
 const after=failure==='stop'?'setInterval(()=>{},1000);':failure==='nonzero'?'process.exitCode=1;':'console.log(JSON.stringify({type:"turn.failed"}));';
 writeFileSync(executable,'#!/usr/bin/env node\nprocess.stdin.resume();process.stdin.on("end",()=>{console.log(JSON.stringify({type:"item.completed",item:{type:"agent_message",text:"Invalid old source"}}));'+after+'});');chmodSync(executable,0o700);
 let checks=0,active=true;const rpc=new CLIHarness({kind:'codex',executable,workspace:root,runId:'run',broker:async()=>{if(++checks>1||!active)throw new Error('Source removed');return {valid:true};},endTools:()=>{active=false;}});t.after(()=>rpc.terminate());
 const events=[];const done=new Promise(resolve=>rpc.on(event=>{events.push(event);if(event.type==='agent_settled')resolve();}));await rpc.command('prompt',{message:'Read source'});
 if(failure==='stop'){await new Promise(resolve=>rpc.child.stdout.once('data',resolve));await rpc.command('abort');}
 await done;assert.equal(checks,2);assert.equal(events.some(event=>event.type==='message_update'),false);const message=events.find(event=>event.type==='message_end').message;assert.equal(message.content[0].text,'');assert.equal(message.stopReason,failure==='stop'?'aborted':'error');
});

test('Stop during initial source validation settles as aborted without starting Codex',async t=>{
 let release,entered;const gate=new Promise(resolve=>release=resolve),ready=new Promise(resolve=>entered=resolve);let active=true;
 const rpc=new CLIHarness({kind:'codex',executable:'/must/not/start',workspace:tmpdir(),runId:'run',broker:async()=>{entered();await gate;if(!active)throw new Error('Run ended');return {valid:true};},endTools:()=>{active=false;}});t.after(()=>rpc.terminate());
 const events=[];rpc.on(event=>events.push(event));const pending=rpc.command('prompt',{message:'Synthetic source'});await ready;await rpc.command('abort');release();await assert.doesNotReject(pending);
 assert.equal(events.find(event=>event.type==='message_end').message.stopReason,'aborted');assert.equal(events.filter(event=>event.type==='agent_settled').length,1);assert.equal(rpc.child,null);
});
