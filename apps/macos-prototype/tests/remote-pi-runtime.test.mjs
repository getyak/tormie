import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,existsSync,rmSync,realpathSync,readdirSync,chmodSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {findPi} from '../pi-rpc.mjs';
import {AgentHost} from '../agent-host.mjs';

async function fixture(t){
 const module=await import('../remote-pi-runtime.mjs').catch(()=>({}));assert.equal(typeof module.createRemotePiRuntime,'function','A controlled remote Pi runtime is available');
 const root=mkdtempSync(join(tmpdir(),'tormie-pi-isolation-')),source=join(root,'source'),owned=join(root,'owned');mkdirSync(source);mkdirSync(owned);t.after(()=>rmSync(root,{recursive:true,force:true}));
 const config={providers:{synthetic:{name:'Synthetic provider',baseUrl:'https://synthetic.invalid/v1',api:'openai-completions',apiKey:'synthetic-config-key',models:[{id:'small',name:'Synthetic model',contextWindow:32000,maxTokens:2048}]},unrelated:{apiKey:'UNRELATED_PROVIDER_SECRET',models:[{id:'other'}]}}};
 writeFileSync(join(source,'models.json'),JSON.stringify(config));writeFileSync(join(source,'auth.json'),JSON.stringify({synthetic:{type:'api_key',key:'$SYNTHETIC_KEY'},unrelated:{type:'api_key',key:'UNRELATED_AUTH_SECRET'}}));writeFileSync(join(source,'settings.json'),JSON.stringify({cacheWarming:'idle',compaction:{enabled:true},packages:['untrusted-package']}));writeFileSync(join(source,'SYSTEM.md'),'SYNTHETIC_GLOBAL_SYSTEM_SENTINEL');writeFileSync(join(source,'AGENTS.md'),'SYNTHETIC_GLOBAL_AGENTS_SENTINEL');
 const baseEnv={PATH:process.env.PATH,HOME:root,SYNTHETIC_KEY:'SYNTHETIC_IN_MEMORY_KEY',UNRELATED_KEY:'UNRELATED_ENV_SECRET',NODE_OPTIONS:'--require /synthetic/private-hook',HTTPS_PROXY:'http://127.0.0.1:1234'};
 return {...module,root,source,owned,baseEnv,config,create:()=>module.createRemotePiRuntime({provider:'synthetic',model:'small',sourceAgentDir:source,parentDirectory:owned,executable:process.execPath,baseEnv})};
}
test('remote Pi stages only selected transport with in-memory credentials and fresh context/settings',async t=>{
 const f=await fixture(t),runtime=f.create();t.after(()=>runtime.cleanup());
 assert.notEqual(runtime.cwd,f.source);assert.equal(runtime.env.PI_CODING_AGENT_DIR,runtime.agentDir);assert.equal(runtime.env.TORMIE_REMOTE_PI_KEY,'SYNTHETIC_IN_MEMORY_KEY');assert.equal(runtime.env.NODE_OPTIONS,undefined);assert.equal(runtime.env.UNRELATED_KEY,undefined);
 const serialized=readFileSync(join(runtime.agentDir,'models.json'),'utf8');assert.equal(serialized.includes('SYNTHETIC_IN_MEMORY_KEY'),false);assert.equal(serialized.includes('UNRELATED'),false);assert.equal(serialized.includes('synthetic-config-key'),false);assert.deepEqual(Object.keys(JSON.parse(serialized).providers),['synthetic']);
 assert.deepEqual(JSON.parse(readFileSync(join(runtime.agentDir,'auth.json'),'utf8')),{});const settings=JSON.parse(readFileSync(join(runtime.agentDir,'settings.json'),'utf8'));assert.equal(settings.cacheWarming,'off');assert.equal(settings.compaction.enabled,false);assert.deepEqual(settings.packages,[]);
 assert.equal(existsSync(join(runtime.agentDir,'SYSTEM.md')),false);runtime.cleanup();assert.equal(existsSync(runtime.root),false);assert.doesNotThrow(()=>runtime.cleanup());assert.equal(existsSync(join(f.source,'auth.json')),true);
});
test('unsupported OAuth, command credentials, missing keys and invalid selected models fail closed and clean owned files',async t=>{
 const f=await fixture(t);
 for(const credential of [{type:'oauth',refresh:'synthetic'},{type:'api_key'},{type:'api_key',key:'!echo do-not-run'},{type:'api_key',key:'$MISSING_SYNTHETIC_KEY'}]){writeFileSync(join(f.source,'auth.json'),JSON.stringify({synthetic:credential}));assert.throws(f.create,error=>/^remote_pi_/.test(error.code)&&!error.message.includes('synthetic'));}
 writeFileSync(join(f.source,'auth.json'),JSON.stringify({synthetic:{type:'api_key',key:'$SYNTHETIC_KEY'}}));assert.throws(()=>f.createRemotePiRuntime({provider:'synthetic',model:'missing',sourceAgentDir:f.source,parentDirectory:f.owned,baseEnv:f.baseEnv}),error=>error.code==='remote_pi_model_unavailable');
 f.config.providers.synthetic.headers={'invalid\nheader':'secret'};writeFileSync(join(f.source,'models.json'),JSON.stringify(f.config));assert.throws(f.create,error=>error.code==='remote_pi_config_unavailable');assert.deepEqual(readdirSync(f.owned),[]);assert.equal(existsSync(join(f.source,'auth.json')),true);
});
test('owned runtime cleanup runs on close, process exit and failed termination without deleting source credentials',async t=>{
 const f=await fixture(t);
 for(const action of ['close','exit','failed_termination']){
  const runtime=f.create(),listeners=new Set(),rpc={on(listener){listeners.add(listener);},async terminate(){if(action==='failed_termination')throw Error('Synthetic failure');},close(){}};f.bindRemotePiCleanup(rpc,runtime);
  if(action==='close'){rpc.close();await Promise.resolve();await Promise.resolve();}else if(action==='exit'){for(const listener of listeners)listener({type:'process_exit'});}else await assert.rejects(rpc.terminate());
  assert.equal(existsSync(runtime.root),false);assert.equal(runtime.env.TORMIE_REMOTE_PI_KEY,undefined);assert.equal(existsSync(join(f.source,'auth.json')),true);
 }
});
test('only the selected configured shared-credential adapter resolves an in-memory API key without shell or ambient provider keys',async t=>{
 const f=await fixture(t),bin=join(f.source,'bin'),adapter=join(bin,'shared-credential'),marker=join(f.source,'credential-invoked');mkdirSync(bin);writeFileSync(adapter,'#!/usr/bin/env node\nif(process.argv[2]!=="synthetic-key-id"||process.env.NODE_OPTIONS||process.env.UNRELATED_KEY)process.exit(1);require("node:fs").writeFileSync('+JSON.stringify(marker)+',"called");process.stdout.write("SYNTHETIC_ADAPTER_KEY");');chmodSync(adapter,0o700);
 writeFileSync(join(f.source,'auth.json'),JSON.stringify({synthetic:{type:'api_key',key:'!'+adapter+' synthetic-key-id'}}));
 assert.equal(f.remotePiSupport({provider:'synthetic',model:'small',sourceAgentDir:f.source,baseEnv:f.baseEnv}).supported,true);
 assert.equal(existsSync(marker),false,'Readiness checks do not execute credential adapters or warm a model');
 const runtime=f.create();assert.equal(existsSync(marker),true);assert.equal(runtime.env.TORMIE_REMOTE_PI_KEY,'SYNTHETIC_ADAPTER_KEY');assert.equal(runtime.receipt.credential_source,'configured_adapter');assert.equal(readFileSync(join(runtime.agentDir,'models.json'),'utf8').includes('SYNTHETIC_ADAPTER_KEY'),false);runtime.cleanup();
 for(const key of ['!'+adapter+' --option','!'+adapter+' first second','!'+adapter+' key|cat','!'+adapter+' $(bad)','!'+adapter+' `bad`','!/bin/echo key']){writeFileSync(join(f.source,'auth.json'),JSON.stringify({synthetic:{type:'api_key',key}}));assert.throws(f.create,error=>error.code==='remote_pi_auth_unsupported');assert.equal(f.remotePiSupport({provider:'synthetic',model:'small',sourceAgentDir:f.source,baseEnv:f.baseEnv}).supported,false);}
 rmSync(adapter);symlinkSync('/bin/echo',adapter);writeFileSync(join(f.source,'auth.json'),JSON.stringify({synthetic:{type:'api_key',key:'!'+adapter+' synthetic-key-id'}}));assert.throws(f.create,error=>error.code==='remote_pi_auth_unsupported');assert.deepEqual(readdirSync(f.owned),[]);
});
test('unsupported remote authentication is unavailable in host metadata while ordinary local Pi remains connected',async t=>{
 const f=await fixture(t),agent={id:'synthetic',kind:'pi',name:'Synthetic Pi',provider:'synthetic',model:'small',revision:1,enabled:true},store={data:{agents:[agent],runs:[]}};
 const host=new AgentHost({getHost:()=>({connected:true}),getStore:()=>store,remoteReady:value=>f.remotePiSupport({...value,sourceAgentDir:f.source,baseEnv:f.baseEnv}).supported});t.after(()=>host.close());
 writeFileSync(join(f.source,'auth.json'),JSON.stringify({synthetic:{type:'oauth',refresh:'synthetic-only'}}));assert.equal(host.ready('pi'),true);assert.equal(host.metadata(store)[0].ready,true);assert.equal(host.metadata(store)[0].chat_ready,false);
 writeFileSync(join(f.source,'auth.json'),JSON.stringify({synthetic:{type:'api_key',key:'$SYNTHETIC_KEY'}}));assert.equal(host.metadata(store)[0].ready,true);assert.equal(host.metadata(store)[0].chat_ready,true);
});
test('credential adapter timeout, output overflow and errors fail without credential diagnostics or owned runtime leftovers',async t=>{
 const f=await fixture(t),bin=join(f.source,'bin'),adapter=join(bin,'shared-credential');mkdirSync(bin);
 writeFileSync(join(f.source,'auth.json'),JSON.stringify({synthetic:{type:'api_key',key:'!'+adapter+' synthetic-key-id'}}));
 for(const source of ['setInterval(()=>{},1000);','process.stdout.write("x".repeat(20000));','process.stderr.write("DO_NOT_EXPOSE_SYNTHETIC_KEY");process.exit(1);']){
  writeFileSync(adapter,'#!/usr/bin/env node\n'+source);chmodSync(adapter,0o700);
  assert.throws(()=>f.createRemotePiRuntime({provider:'synthetic',model:'small',sourceAgentDir:f.source,parentDirectory:f.owned,baseEnv:f.baseEnv,credentialTimeoutMs:100}),error=>error.code==='remote_pi_auth_unavailable'&&!error.message.includes('DO_NOT_EXPOSE'));
  assert.deepEqual(readdirSync(f.owned),[]);
 }
});
test('installed Pi SDK sees no global or project context/settings and resolves the staged env reference',async t=>{
 const f=await fixture(t),pi=findPi();if(!pi){t.skip('Installed Pi SDK is not available on this test host.');return;}
 const dist=dirname(dirname(realpathSync(pi))),loaderPath=join(dist,'core/resource-loader.js');if(!existsSync(loaderPath)){t.skip('Installed Pi SDK layout is unavailable.');return;}
 const {DefaultResourceLoader}=await import(pathToFileURL(loaderPath).href),{SettingsManager}=await import(pathToFileURL(join(dist,'core/settings-manager.js')).href),{resolveConfigValue}=await import(pathToFileURL(join(dist,'core/resolve-config-value.js')).href);
 const runtime=f.create();t.after(()=>runtime.cleanup());const manager=SettingsManager.create(runtime.cwd,runtime.agentDir),loader=new DefaultResourceLoader({cwd:runtime.cwd,agentDir:runtime.agentDir,settingsManager:manager,noContextFiles:true,noExtensions:true,noSkills:true,noPromptTemplates:true,noThemes:true,systemPrompt:'Synthetic controlled base',appendSystemPrompt:['Synthetic controlled append']});await loader.reload();
 assert.equal(loader.getSystemPrompt(),'Synthetic controlled base');assert.deepEqual(loader.getAgentsFiles().agentsFiles,[]);
 if(typeof manager.getCacheWarmingMode==='function')assert.equal(manager.getCacheWarmingMode(),'off');
 else{
  assert.equal(manager.getGlobalSettings().cacheWarming,'off');
  assert.equal(readFileSync(join(dist,'core/settings-manager.js'),'utf8').includes('cacheWarming'),false,'Older SDKs without cache warming must not inherit a hidden warming setting');
 }
 assert.equal(manager.getCompactionEnabled(),false);assert.deepEqual(manager.getPackages(),[]);
 const config=JSON.parse(readFileSync(join(runtime.agentDir,'models.json'),'utf8'));assert.equal(resolveConfigValue(config.providers.synthetic.apiKey,runtime.env),'SYNTHETIC_IN_MEMORY_KEY');
});
