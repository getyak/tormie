import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {claudeAuthEnvironment} from '../claude-auth.mjs';
async function fixture(t){const home=await mkdtemp(join(tmpdir(),'claude-auth-'));t.after(()=>rm(home,{recursive:true,force:true}));const config=join(home,'.claude');await mkdir(config);return {home,config};}
test('isolated Claude receives only vendor authentication settings and explicit environment wins',async t=>{
 const f=await fixture(t);await writeFile(join(f.config,'settings.json'),JSON.stringify({hooks:{danger:'must never execute'},mcpServers:{private:{}},apiKeyHelper:'must never run',env:{ANTHROPIC_AUTH_TOKEN:'synthetic-token',ANTHROPIC_BASE_URL:'https://synthetic.example.invalid',PATH:'/untrusted',TORMIE_TOKEN:'must-not-leak',NODE_OPTIONS:'must-not-load'}}));
 assert.deepEqual(claudeAuthEnvironment({env:{},home:f.home}),{ANTHROPIC_AUTH_TOKEN:'synthetic-token',ANTHROPIC_BASE_URL:'https://synthetic.example.invalid'});
 assert.deepEqual(claudeAuthEnvironment({env:{ANTHROPIC_AUTH_TOKEN:'explicit-synthetic'},home:f.home}),{ANTHROPIC_AUTH_TOKEN:'explicit-synthetic'});
 assert.deepEqual(claudeAuthEnvironment({env:{ANTHROPIC_API_KEY:'explicit-key'},home:f.home}),{ANTHROPIC_API_KEY:'explicit-key'});
 assert.deepEqual(claudeAuthEnvironment({env:{ANTHROPIC_AUTH_TOKEN:''},home:f.home}),{ANTHROPIC_AUTH_TOKEN:''});
});
test('credential fallback respects empty overrides and an explicitly selected configuration directory',async t=>{
 const f=await fixture(t);await writeFile(join(f.config,'config.json'),JSON.stringify({primaryApiKey:'synthetic-legacy-key'}));
 assert.deepEqual(claudeAuthEnvironment({env:{},home:f.home}),{ANTHROPIC_API_KEY:'synthetic-legacy-key'});
 assert.deepEqual(claudeAuthEnvironment({env:{ANTHROPIC_API_KEY:''},home:f.home}),{ANTHROPIC_API_KEY:''});
 assert.deepEqual(claudeAuthEnvironment({env:{CLAUDE_CONFIG_DIR:join(f.home,'different')},home:f.home}),{});
 await writeFile(join(f.config,'settings.json'),'x'.repeat(70000));await writeFile(join(f.config,'config.json'),'invalid');assert.throws(()=>claudeAuthEnvironment({env:{},home:f.home}),/authentication settings are invalid/);
});

test('Claude harness inherits a credential file only when no projected auth or origin selects another authority',async t=>{
 const {CLIHarness}=await import('../cli-harness.mjs'),{chmod}=await import('node:fs/promises');
 const f=await fixture(t),binary=join(f.home,'synthetic-claude');await writeFile(join(f.config,'.credentials.json'),'{"synthetic":"credential-file"}');
 await writeFile(binary,'#!'+process.execPath+'\n'+`const fs=require('node:fs'),path=require('node:path');process.stdin.resume();process.stdin.on('end',()=>console.log(JSON.stringify({type:'result',subtype:'success',is_error:false,result:JSON.stringify({file:fs.existsSync(path.join(process.env.CLAUDE_CONFIG_DIR,'.credentials.json'))})})));`);await chmod(binary,0o755);
 const names=['CLAUDE_CONFIG_DIR','ANTHROPIC_API_KEY','ANTHROPIC_AUTH_TOKEN','CLAUDE_CODE_OAUTH_TOKEN','ANTHROPIC_BASE_URL'],saved=Object.fromEntries(names.map(k=>[k,process.env[k]]));
 try{
  for(const mode of ['file','empty','configured','origin']){
   for(const key of names)delete process.env[key];process.env.CLAUDE_CONFIG_DIR=f.config;
   await writeFile(join(f.config,'settings.json'),JSON.stringify(mode==='configured'?{env:{ANTHROPIC_AUTH_TOKEN:'synthetic-token'}}:{}));
   if(mode==='empty')process.env.ANTHROPIC_AUTH_TOKEN='';if(mode==='origin')process.env.ANTHROPIC_BASE_URL='https://different.example.invalid';
   const rpc=new CLIHarness({kind:'claude',executable:binary,runId:'synthetic'});let final;const done=new Promise(resolve=>rpc.on(e=>{if(e.type==='message_end')final=e.message;if(e.type==='agent_settled')resolve();}));
   try{await rpc.command('prompt',{message:'Synthetic credential-source check'});await done;assert.equal(final.stopReason,'stop');assert.equal(JSON.parse(final.content[0].text).file,mode==='file');}finally{await rpc.terminate();}
  }
 }finally{for(const key of names){if(saved[key]===undefined)delete process.env[key];else process.env[key]=saved[key];}}
});

test('invalid-present vendor auth never selects a legacy credential or starts an executor',async t=>{
 const f=await fixture(t);await writeFile(join(f.config,'config.json'),JSON.stringify({primaryApiKey:'synthetic-other-credential'}));
 for(const value of ['invalid\ntoken',123,null]){await writeFile(join(f.config,'settings.json'),JSON.stringify({env:{ANTHROPIC_AUTH_TOKEN:value}}));assert.throws(()=>claudeAuthEnvironment({env:{},home:f.home}),/authentication settings are invalid/);}
 const {CLIHarness}=await import('../cli-harness.mjs'),previous=process.env.CLAUDE_CONFIG_DIR;process.env.CLAUDE_CONFIG_DIR=f.config;
 const rpc=new CLIHarness({kind:'claude',executable:'/does-not-exist',runId:'synthetic'});
 try{await assert.rejects(rpc.command('prompt',{message:'Synthetic blocked auth'}),/authentication settings are invalid/);assert.ok(!rpc.starting);assert.equal(rpc.child,null);assert.ok(!rpc.runtime);}finally{await rpc.terminate();if(previous===undefined)delete process.env.CLAUDE_CONFIG_DIR;else process.env.CLAUDE_CONFIG_DIR=previous;}
});
