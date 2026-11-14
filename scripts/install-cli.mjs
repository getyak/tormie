#!/usr/bin/env node
import {mkdir,lstat,realpath,symlink} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {resolve,join} from 'node:path';
import {homedir} from 'node:os';
export async function installCli(directory=join(homedir(),'.local','bin')){
 const root=fileURLToPath(new URL('../',import.meta.url));
 const entries=[['tormie','packages/cli/index.mjs'],['tormie-mcp','packages/mcp/index.mjs']];
 await mkdir(directory,{recursive:true});
 // Preflight every target before creating any links.
 const pending=[];
 for(const [name,source]of entries){
  const target=join(directory,name),entry=resolve(root,source);
  let exists;try{exists=await lstat(target);}catch(error){if(error.code!=='ENOENT')throw error;}
  if(exists){if(exists.isSymbolicLink()&&await realpath(target).catch(()=>null)===await realpath(entry))continue;throw Error('An unrelated command already exists; choose another bin directory.');}
  pending.push([entry,target]);
 }
 for(const [entry,target]of pending)await symlink(entry,target);
 return {installed:entries.map(([name])=>join(directory,name)),source:root,credentials:'not_configured',next_action:'Run tormie help; supply the intended API origin, scoped token and expected identity through protected environment.'};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{const argv=process.argv.slice(2);if(argv.length&&!(argv.length===2&&argv[0]==='--bin-dir'))throw Error('Usage: node scripts/install-cli.mjs [--bin-dir DIRECTORY]');console.log(JSON.stringify(await installCli(argv[1]?resolve(argv[1]):undefined)));}
 catch{console.error(JSON.stringify({error:{code:'install_failed',next_action:'Choose an empty bin directory or inspect an existing command; no credentials are needed.'}}));process.exitCode=1;}
}
