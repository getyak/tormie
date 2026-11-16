#!/usr/bin/env node
import {mkdir,lstat,realpath,symlink,rename,rm} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {resolve,join} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {homedir} from 'node:os';
import {randomUUID} from 'node:crypto';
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
 if(process.platform==='darwin'){
  const target=resolve(root,'packages/cli/TormieCliVault'),temporary=target+'.'+randomUUID();
  try{
   await promisify(execFile)('/usr/bin/swiftc',['-swift-version','5','-O','-framework','Security',resolve(root,'packages/cli/TormieCliVault.swift'),'-o',temporary],{timeout:120000,maxBuffer:65536});
   await promisify(execFile)('/usr/bin/codesign',['--force','--sign','-',temporary],{timeout:15000,maxBuffer:8192});
   await rename(temporary,target);
  }finally{await rm(temporary,{force:true});}
 }
 for(const [entry,target]of pending)await symlink(entry,target);
 return {installed:entries.map(([name])=>join(directory,name)),source:root,credentials:'not_configured',next_action:'Run tormie help. On Mac, explicitly link the signed-in app with auth connect; otherwise supply the intended API origin, scoped token and expected identity through protected environment.'};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{const argv=process.argv.slice(2);if(argv.length&&!(argv.length===2&&argv[0]==='--bin-dir'))throw Error('Usage: node scripts/install-cli.mjs [--bin-dir DIRECTORY]');console.log(JSON.stringify(await installCli(argv[1]?resolve(argv[1]):undefined)));}
 catch{console.error(JSON.stringify({error:{code:'install_failed',next_action:'Choose an empty bin directory or inspect an existing command; no credentials are needed.'}}));process.exitCode=1;}
}
