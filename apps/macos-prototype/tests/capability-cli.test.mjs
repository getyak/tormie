import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,chmodSync,rmSync,readFileSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {AgentSession} from '../acp-session.mjs';
import {ACPHost} from '../acp-host.mjs';
import {CLIHarness} from '../cli-harness.mjs';
const tool={name:'search',description:'Synthetic research',schemaHash:'hash',inputSchema:{type:'object'}};
for(const transport of ['direct','acp'])for(const kind of ['codex','claude'])test(kind+' via '+transport+' invokes generic service and versioned Skill over the actual stdio MCP bridge in an isolated directory',async t=>{
 const root=mkdtempSync(join(tmpdir(),'tormie-generic-cli-'));t.after(()=>rmSync(root,{recursive:true,force:true}));const executable=join(root,kind),capture=join(root,'capture');
 const sdk=fileURLToPath(new URL('../../../node_modules/@modelcontextprotocol/sdk/dist/esm/client/',import.meta.url));
 writeFileSync(executable,`#!/usr/bin/env node
 (async()=>{for await(const part of process.stdin){}const args=process.argv.slice(2);let command,argv;
 if(${JSON.stringify(kind)}==='codex'){const config=args.find(x=>x.startsWith('mcp_servers.tormie='));command=JSON.parse(/command=("(?:[^"\\\\]|\\\\.)*")/.exec(config)[1]);argv=JSON.parse(/args=(\\[[^\\]]*\\])/.exec(config)[1]);}
 else{const config=JSON.parse(args[args.indexOf('--mcp-config')+1]);command=config.mcpServers.tormie.command;argv=config.mcpServers.tormie.args;}
 require('fs').writeFileSync(${JSON.stringify(capture)},JSON.stringify({args,cwd:process.cwd(),token:process.env.TORMIE_TOOL_BROKER_TOKEN}));
 const {Client}=await import(require('url').pathToFileURL(${JSON.stringify(join(sdk,'index.js'))}));const {StdioClientTransport}=await import(require('url').pathToFileURL(${JSON.stringify(join(sdk,'stdio.js'))}));const client=new Client({name:'fixture',version:'1'},{capabilities:{}});await client.connect(new StdioClientTransport({command,args:argv,env:{PATH:process.env.PATH},stderr:'pipe'}));
 const listed=await client.listTools();const search=listed.tools.find(x=>x.description==='Synthetic research');if(!search)throw new Error('Missing research');
 await client.callTool({name:search.name,arguments:{}});await client.callTool({name:'tormie_skill_read',arguments:{skillId:'method',version:1}});await client.close();
 for(const event of ${JSON.stringify(kind==='codex'?[{type:'item.completed',item:{type:'agent_message',text:'Confirmed synthetic tool and Skill result'}},{type:'turn.completed'}]:[{type:'result',subtype:'success',is_error:false,result:'Confirmed synthetic tool and Skill result'}])})console.log(JSON.stringify(event));})().catch(()=>{process.exitCode=1;});`);chmodSync(executable,0o700);
 const calls=[],skills=[{id:'method',version:1,hash:'h',name:'Method'}];
 const config={kind,executable,workspace:root,runId:'run',connections:[{id:'research',tools:[tool]}],skills,broker:async input=>{calls.push(input);if(input.operation==='context-check')return {valid:true};if(input.operation==='describe')return {content:[{type:'text',text:JSON.stringify(tool)}]};if(input.operation==='skills-list')return {skills};return {content:[{type:'text',text:'Synthetic evidence'}]};}};
 const {broker,...profile}=config;
 const run={id:'run',agentId:kind};
 const rpc=transport==='acp'?new AgentSession({host:new ACPHost(root),profile,run,broker}):new CLIHarness(config);
 t.after(()=>rpc.terminate());
 if(transport==='acp'){await rpc.connect();assert.equal(run.transport,'acp');}
 const events=[];const done=new Promise(resolve=>rpc.on(e=>{events.push(e);if(e.type==='agent_settled')resolve();}));await rpc.command('prompt',{message:'Use research and the method.'});await done;
 assert.equal(events.find(e=>e.type==='message_end').message.stopReason,'stop');assert.equal(calls.filter(x=>x.operation==='call').length,1);assert.equal(calls.filter(x=>x.operation==='skill-read').length,1);
 assert.equal(events.filter(e=>e.type==='message_update').map(e=>e.assistantMessageEvent.delta).join(''),'Confirmed synthetic tool and Skill result');
 assert.ok(events.some(e=>e.type==='tool_execution_start'));
 assert.ok(events.some(e=>e.type==='tool_execution_end'&&!e.isError));
 const captured=JSON.parse(readFileSync(capture));assert.notEqual(captured.cwd,root);assert.equal(captured.token,undefined);assert.equal(existsSync(captured.cwd),false);
 if(kind==='claude'){assert.ok(captured.args.includes('--strict-mcp-config'));assert.equal(captured.args[captured.args.indexOf('--tools')+1],'');const allow=captured.args[captured.args.indexOf('--allowedTools')+1];assert.ok(allow.includes('mcp__tormie__tormie_skill_read'));assert.ok(!allow.includes('*'));assert.ok(captured.args.includes('--disable-slash-commands'));}
});
for(const kind of ['codex','claude'])test(kind+' cancels an idle provider process within the live lease bound and suppresses stale final evidence',async t=>{
 const root=mkdtempSync(join(tmpdir(),'tormie-cli-lease-'));t.after(()=>rmSync(root,{recursive:true,force:true}));const executable=join(root,kind);writeFileSync(executable,'#!/usr/bin/env node\nprocess.stdin.resume();process.stdin.on("end",()=>setInterval(()=>{},1000));');chmodSync(executable,0o700);
 let checks=0,ended=0;const rpc=new CLIHarness({kind,executable,workspace:root,runId:'run',leaseIntervalMs:20,broker:async()=>{if(++checks>1)throw new Error('Revoked synthetic lease');return {valid:true};},endTools:()=>ended++});t.after(()=>rpc.terminate());
 const events=[];const done=new Promise(resolve=>rpc.on(e=>{events.push(e);if(e.type==='agent_settled')resolve();}));await rpc.command('prompt',{message:'Synthetic wait'});await Promise.race([done,new Promise((_,reject)=>setTimeout(()=>reject(new Error('lease did not stop CLI')),3000))]);assert.ok(checks>=2);assert.ok(ended>=1);assert.equal(rpc.child,null);assert.ok(['error','aborted'].includes(events.find(e=>e.type==='message_end').message.stopReason));
});

for(const kind of ['codex','claude'])test(kind+' suppresses buffered output when final lease validation returns false',async t=>{
 const root=mkdtempSync(join(tmpdir(),'tormie-cli-admission-'));t.after(()=>rmSync(root,{recursive:true,force:true}));const executable=join(root,kind);
 const events=kind==='codex'?[{type:'item.completed',item:{type:'agent_message',text:'Stale synthetic result'}},{type:'turn.completed'}]:[{type:'stream_event',event:{type:'content_block_delta',delta:{type:'text_delta',text:'Stale synthetic result'}}},{type:'result',subtype:'success',is_error:false,result:'Stale synthetic result'}];
 writeFileSync(executable,'#!/usr/bin/env node\nprocess.stdin.resume();process.stdin.on("end",()=>{for(const e of '+JSON.stringify(events)+')console.log(JSON.stringify(e));});');chmodSync(executable,0o700);
 let checks=0;const rpc=new CLIHarness({kind,executable,workspace:root,runId:'run',broker:async()=>({valid:++checks===1})});t.after(()=>rpc.terminate());const seen=[],done=new Promise(resolve=>rpc.on(e=>{seen.push(e);if(e.type==='agent_settled')resolve();}));await rpc.command('prompt',{message:'Synthetic result admission'});await done;
 assert.equal(seen.find(e=>e.type==='message_end').message.content[0].text,'');assert.equal(seen.some(e=>e.type==='message_update'),false);
});

for(const kind of ['codex','claude'])test(kind+' rejects a successful chat result when selected MCP delivery was never acknowledged',async t=>{
 const root=mkdtempSync(join(tmpdir(),'tormie-cli-no-mcp-'));t.after(()=>rmSync(root,{recursive:true,force:true}));const executable=join(root,kind);
 const output=kind==='codex'?[{type:'item.completed',item:{type:'agent_message',text:'Pretend success without requested capabilities'}},{type:'turn.completed'}]:[{type:'result',subtype:'success',is_error:false,result:'Pretend success without requested capabilities'}];
 writeFileSync(executable,'#!/usr/bin/env node\nprocess.stdin.resume();process.stdin.on("end",()=>{for(const e of '+JSON.stringify(output)+')console.log(JSON.stringify(e));});');chmodSync(executable,0o700);
 const rpc=new CLIHarness({kind,executable,workspace:root,runId:'run',connections:[{id:'research',tools:[tool]}],broker:async input=>input.operation==='context-check'?{valid:true}:{content:[{type:'text',text:JSON.stringify(tool)}]}});t.after(()=>rpc.terminate());const seen=[],done=new Promise(resolve=>rpc.on(e=>{seen.push(e);if(e.type==='agent_settled')resolve();}));await rpc.command('prompt',{message:'Use the selected research tool.'});await done;
 const end=seen.find(e=>e.type==='message_end').message;assert.equal(end.stopReason,'error');assert.equal(end.content[0].text,'');assert.equal(end.error.code,'capability_delivery_failed');
});
for(const kind of ['codex','claude'])test(kind+' allows a context-check-only remote JSON runtime without MCP delivery acknowledgement',async t=>{
 const root=mkdtempSync(join(tmpdir(),'tormie-cli-remote-json-'));t.after(()=>rmSync(root,{recursive:true,force:true}));const executable=join(root,kind);
 const output=kind==='codex'?[{type:'item.completed',item:{type:'agent_message',text:'Synthetic remote JSON reply'}},{type:'turn.completed'}]:[{type:'result',subtype:'success',is_error:false,result:'Synthetic remote JSON reply'}];
 writeFileSync(executable,'#!/usr/bin/env node\nprocess.stdin.resume();process.stdin.on("end",()=>{for(const e of '+JSON.stringify(output)+')console.log(JSON.stringify(e));});');chmodSync(executable,0o700);
 let checks=0;const rpc=new CLIHarness({kind,executable,workspace:root,runId:'run',broker:async()=>{checks++;return {valid:true};}});t.after(()=>rpc.terminate());const seen=[],done=new Promise(resolve=>rpc.on(e=>{seen.push(e);if(e.type==='agent_settled')resolve();}));await rpc.command('prompt',{message:'Synthetic bounded JSON runtime.'});await done;assert.equal(seen.find(e=>e.type==='message_end').message.stopReason,'stop');assert.ok(checks>=2);
});

test('MCP initialize alone cannot acknowledge delivery before tools/list is sent',async t=>{
 const root=mkdtempSync(join(tmpdir(),'tormie-cli-init-only-'));t.after(()=>rmSync(root,{recursive:true,force:true}));const executable=join(root,'codex');
 writeFileSync(executable,'#!/usr/bin/env node\nprocess.stdin.resume();process.stdin.on("end",()=>setTimeout(()=>{console.log(JSON.stringify({type:"item.completed",item:{type:"agent_message",text:"Unacknowledged reply"}}));console.log(JSON.stringify({type:"turn.completed"}));},300));');chmodSync(executable,0o700);
 const rpc=new CLIHarness({kind:'codex',executable,workspace:root,runId:'run',connections:[{id:'research',tools:[tool]}],broker:async()=>({valid:true})});t.after(()=>rpc.terminate());const seen=[],done=new Promise(resolve=>rpc.on(e=>{seen.push(e);if(e.type==='agent_settled')resolve();}));await rpc.command('prompt',{message:'Synthetic initialize only'});
 const {Client}=await import('@modelcontextprotocol/sdk/client/index.js'),{StdioClientTransport}=await import('@modelcontextprotocol/sdk/client/stdio.js');const client=new Client({name:'initialize-only-fixture',version:'1'},{capabilities:{}});await client.connect(new StdioClientTransport({command:process.execPath,args:[fileURLToPath(new URL('../codex-card-mcp.mjs',import.meta.url)),rpc.bridge.socketPath],stderr:'pipe',env:{PATH:process.env.PATH}}));t.after(()=>client.close());await done;
 assert.equal(seen.some(e=>e.type==='capability_delivery_ack'),false);assert.equal(seen.find(e=>e.type==='message_end').message.error.code,'capability_delivery_failed');
});
test('missing MCP startup acknowledgement cancels a silent provider within the bounded delivery deadline',{timeout:5000},async t=>{
 const root=mkdtempSync(join(tmpdir(),'tormie-cli-delivery-deadline-'));t.after(()=>rmSync(root,{recursive:true,force:true}));const executable=join(root,'codex');writeFileSync(executable,'#!/usr/bin/env node\nprocess.stdin.resume();process.stdin.on("end",()=>setInterval(()=>{},1000));');chmodSync(executable,0o700);
 const rpc=new CLIHarness({kind:'codex',executable,workspace:root,runId:'run',connections:[{id:'research',tools:[tool]}],deliveryTimeoutMs:30,broker:async()=>({valid:true})});t.after(()=>rpc.terminate());const seen=[],done=new Promise(resolve=>rpc.on(e=>{seen.push(e);if(e.type==='agent_settled')resolve();}));await rpc.command('prompt',{message:'Synthetic startup wait'});await done;const message=seen.find(e=>e.type==='message_end').message;assert.equal(message.stopReason,'error');assert.equal(message.error.code,'capability_delivery_failed');assert.equal(rpc.child,null);
});
