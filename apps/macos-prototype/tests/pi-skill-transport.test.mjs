import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath,pathToFileURL} from 'node:url';
test('actual Pi extension reads only selected Skill versions/resources through the scoped broker, without filesystem tools',async t=>{
 const envKeys=['TORMIE_PI_SELECTED_SKILLS','TORMIE_TOOL_BROKER_URL','TORMIE_TOOL_BROKER_TOKEN'],before=envKeys.map(key=>process.env[key]),fetchBefore=globalThis.fetch;t.after(()=>{envKeys.forEach((key,i)=>{if(before[i]===undefined)delete process.env[key];else process.env[key]=before[i];});globalThis.fetch=fetchBefore;});
 process.env.TORMIE_PI_SELECTED_SKILLS=JSON.stringify([{id:'method',version:2,resources:[{path:'guide.txt'}]}]);process.env.TORMIE_TOOL_BROKER_URL='http://synthetic.invalid/tools';process.env.TORMIE_TOOL_BROKER_TOKEN='synthetic-token';
 const calls=[];globalThis.fetch=async(_url,options)=>{const input=JSON.parse(options.body);calls.push(input);return {ok:true,json:async()=>input.operation==='context-check'?{valid:true}:input.operation==='skills-list'?{skills:[{id:'method',version:2}]}:{content:[{type:'text',text:'Synthetic resource'}]}};};
 const built=await build({entryPoints:[fileURLToPath(new URL('../pi-guard.ts',import.meta.url))],bundle:true,format:'esm',platform:'node',write:false,plugins:[{name:'synthetic-schema',setup(api){api.onResolve({filter:/^@earendil-works\/pi-ai$/},()=>({path:'schema',namespace:'synthetic'}));api.onLoad({filter:/.*/,namespace:'synthetic'},()=>({contents:'export const Type=new Proxy({}, {get:()=> (...args)=>({args})});'}));}}]});
 const directory=mkdtempSync(join(tmpdir(),'tormie-pi-extension-'));t.after(()=>rmSync(directory,{recursive:true,force:true}));const file=join(directory,'guard.mjs');writeFileSync(file,built.outputFiles[0].text);const {default:install}=await import(pathToFileURL(file));
 const tools=[],handlers=new Map();install({registerTool:tool=>tools.push(tool),on:(name,fn)=>handlers.set(name,fn)});await handlers.get('before_agent_start')({prompt:'[Tormie run: 11111111-1111-4111-8111-111111111111]\nSynthetic request'});
 const reader=tools.find(tool=>tool.name==='tormie_skills');assert.ok(reader);assert.equal(tools.some(tool=>tool.name==='read'),false);
 const read=await reader.execute('read1',{action:'read',skillId:'method',version:2,path:'guide.txt',offset:8,limit:100});assert.match(read.content[0].text,/Synthetic resource/);assert.equal(calls.find(x=>x.operation==='skill-read').offset,8);
 for(const input of [{skillId:'other',version:2},{skillId:'method',version:1},{skillId:'method',version:2,path:'../secret'},{skillId:'method',version:2,path:'missing'}])assert.equal((await reader.execute('bad',{action:'read',...input})).isError,true);
 assert.equal(calls.filter(x=>x.operation==='skill-read').length,1);assert.equal(await handlers.get('tool_call')({toolName:'tormie_skills'}),undefined);
});
