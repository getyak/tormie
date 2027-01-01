import {copyFile,readFile,writeFile,mkdir,lstat,readlink,rename,rm,chmod,realpath} from 'node:fs/promises';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {join,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {buildRustCli,verifyRustCli} from '../../scripts/build-rust-cli.mjs';

import {buildPublicMcp} from '../../scripts/build-public-cli-mcp.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));

export async function packageMacCli(bundle,{binary}={}){
 const contents=join(resolve(bundle),'Contents'),destination=join(contents,'Resources/cli');
 const source=await (binary ? verifyRustCli(binary) : buildRustCli());
 // verifyRustCli checked this manifest against the executable. Doctor and
 // the installation panel read the signed resource without launching the CLI.
 const manifest=await readFile(join(root,'packages/cli-rs/Cargo.toml'),'utf8');
 const version=manifest.match(/^version = "([^"]+)"\r?$/m)?.[1];
 if(!version)throw Error('The bundled CLI version is missing.');
 const skill=join(destination,'skills/tormie-cli');
 await mkdir(skill,{recursive:true});
 // The existing bundled Node runtime and SDK serve both the app and this stdio entry.
 const mcp=join(contents,'Resources/prototype/cli');
 await buildPublicMcp(mcp);
 await copyFile(join(root,'LICENSE'),join(mcp,'LICENSE'));
 const stagedVersion=join(destination,'.version-'+randomUUID());
 try{
  await writeFile(stagedVersion,version+'\n',{flag:'wx'});
  await rename(stagedVersion,join(destination,'version'));
 }finally{
  await rm(stagedVersion,{force:true});
 }
 await copyFile(join(root,'skills/tormie-cli/SKILL.md'),join(skill,'SKILL.md'));
 await mkdir(join(contents,'packages/knowledge'),{recursive:true});
 for(const file of ['retrieval-guidance.mjs','library-stats.mjs']){
  await copyFile(join(root,'packages/knowledge',file),join(contents,'packages/knowledge',file));
 }
 // The copied conversation contract keeps its ../../apps/web imports.
 // Keep those Node dependencies separate from the WebView resource tree.
 const web=join(contents,'apps/web');
 await mkdir(web,{recursive:true});
 for(const file of ['retrieval-simplified.mjs','retrieval-time.mjs']){
  await copyFile(join(root,'apps/web',file),join(web,file));
 }
 await mkdir(join(contents,'MacOS'),{recursive:true});
 const entry=join(contents,'MacOS/tormie'),temp=entry+'.'+randomUUID();
 const existing=await lstat(entry).catch(error=>{if(error.code!=='ENOENT')throw error;});
 if(existing?.isSymbolicLink()&&await readlink(entry)!=='../Resources/cli/tormie'){
  throw Error('The bundle CLI points to an unexpected target.');
 }
 if(existing&&!existing.isSymbolicLink()&&!existing.isFile())throw Error('The bundle CLI path is occupied.');
 try{
  await copyFile(source,temp);
  await chmod(temp,0o755);
  await rename(temp,entry);
 }finally{
  await rm(temp,{force:true});
 }
 if(existing?.isSymbolicLink()){
  // Remove only files owned by the earlier bundled CLI.
  await rm(join(destination,'tormie'),{force:true});
  const oldModules=join(destination,'node_modules');
  if(await readlink(oldModules).catch(()=>null)==='../prototype/node_modules')await rm(oldModules);
  for(const name of ['cli','knowledge','importer']){
   const path=join(destination,'packages',name);
   const owned=await realpath(path).catch(()=>null);
   if(owned&&owned.startsWith((await realpath(destination))+'/packages/'))await rm(path,{recursive:true});
  }
 }
 return {entry,credentials:'not_configured',runtime:'rust',source:'native executable'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 console.log(JSON.stringify(await packageMacCli(process.argv[2])));
}
