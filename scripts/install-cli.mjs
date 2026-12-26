#!/usr/bin/env node
import {chmod,copyFile,link as hardLink,lstat,mkdir,readlink,realpath,rename,rm,symlink} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join,resolve} from 'node:path';
import {homedir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {buildRustCli,verifyRustCli} from './build-rust-cli.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));

export async function installCli(directory=join(homedir(),'.local','bin'),{binary}={}){
 const source=await (binary ? verifyRustCli(binary) : buildRustCli());
 const targetDirectory=join(directory,'.tormie');
 const rust=join(targetDirectory,'tormie');
 const entries=[['tormie','.tormie/tormie'],['tormie-mcp',join(root,'packages/mcp/index.mjs')]];
 const pending=[];
 await mkdir(directory,{recursive:true});
 for(const [name,link] of entries){
  const target=join(directory,name);
  const existing=await lstat(target).catch(error=>{if(error.code!=='ENOENT')throw error;});
  if(existing){
   if(!existing.isSymbolicLink())throw Error('An unrelated command already exists.');
   const before=await readlink(target);
   if(before===link||await realpath(target).catch(()=>null)===link)continue;
   const knownSource=resolve(directory,before)===join(root,'packages/cli/index.mjs');
   const knownApp=['/Applications/Tormie.app',join(homedir(),'Applications/Tormie.app')]
     .some(app=>resolve(directory,before)===join(app,'Contents/MacOS/tormie'));
   if(name!=='tormie'||!(knownSource||knownApp))throw Error('An unrelated command already exists.');
   pending.push({target,link,before});
  }else pending.push({target,link});
 }
 await mkdir(targetDirectory,{recursive:true,mode:0o755});
 if(!(await lstat(targetDirectory)).isDirectory())throw Error('The CLI storage path is occupied.');
 const installed=await lstat(rust).catch(error=>{if(error.code!=='ENOENT')throw error;});
 const managedLink=await readlink(join(directory,'tormie')).catch(()=>null)==='.tormie/tormie';
 if(installed&&(!installed.isFile()||!managedLink))throw Error('The CLI storage file is occupied.');
 const staged=rust+'.'+randomUUID();
 try{
  await copyFile(source,staged);
  await chmod(staged,0o755);
  if(installed){
   const current=await lstat(rust);
   if(current.dev!==installed.dev||current.ino!==installed.ino)throw Error('The CLI storage file changed during installation.');
   await rename(staged,rust);
  }else await hardLink(staged,rust);
  for(const {target,link,before} of pending){
   if(before===undefined){
    await symlink(link,target);
    continue;
   }
   const next=target+'.'+randomUUID();
   try{
    await symlink(link,next);
    if(await readlink(target)!==before)throw Error('The existing CLI link changed during installation.');
    await rename(next,target);
   }finally{
    await rm(next,{force:true});
   }
  }
 }finally{
  await rm(staged,{force:true});
 }
 return {installed:entries.map(([name])=>join(directory,name)),source:root,runtime:'rust',
  credentials:'not_configured',next_action:'Run tormie doctor, then tormie auth status.'};
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  const argv=process.argv.slice(2);
  if(argv.length&&!(argv.length===2&&argv[0]==='--bin-dir'))throw Error('Usage: node scripts/install-cli.mjs [--bin-dir DIRECTORY]');
  console.log(JSON.stringify(await installCli(argv[1]?resolve(argv[1]):undefined)));
 }catch{
  console.error(JSON.stringify({error:{code:'install_failed',next_action:'Build the CLI and check the selected bin directory for an unrelated command.'}}));
  process.exitCode=1;
 }
}
