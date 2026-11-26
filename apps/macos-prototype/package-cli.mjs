import {mkdir,readdir,copyFile,symlink,writeFile,chmod,access,lstat,readlink,readFile,unlink} from 'node:fs/promises';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {join,resolve} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const root=fileURLToPath(new URL('../../',import.meta.url)),exec=promisify(execFile);
export async function compileMacVault(source,target){await exec('/usr/bin/swiftc',['-swift-version','5','-O','-framework','Security',source,'-o',target],{timeout:120000,maxBuffer:65536});await exec('/usr/bin/codesign',['--force','--sign','-',target],{timeout:15000,maxBuffer:8192});}
export async function packageMacCli(bundle,{compileVault=compileMacVault}={}){
 const contents=join(resolve(bundle),'Contents'),destination=join(contents,'Resources/cli');
 for(const name of ['cli','knowledge','importer']){
  const target=join(destination,'packages',name);await mkdir(target,{recursive:true});
  for(const entry of await readdir(join(root,'packages',name),{withFileTypes:true}))if(entry.isFile()&&/\.(?:mjs|py|swift)$/.test(entry.name))await copyFile(join(root,'packages',name,entry.name),join(target,entry.name));
 }
 await access(join(contents,'Resources/prototype/node_modules/zod/package.json'));
 const modules=join(destination,'node_modules');
 let existing;try{existing=await lstat(modules);}catch(error){if(error.code!=='ENOENT')throw error;}
 if(existing){if(!existing.isSymbolicLink()||await readlink(modules)!=='../prototype/node_modules')throw Error('The bundled CLI dependency link has an unexpected target.');}
 else await symlink('../prototype/node_modules',modules);
 await mkdir(join(destination,'skills/tormie-cli'),{recursive:true});await copyFile(join(root,'skills/tormie-cli/SKILL.md'),join(destination,'skills/tormie-cli/SKILL.md'));
 await compileVault(join(root,'packages/cli/TormieCliVault.swift'),join(destination,'packages/cli/TormieCliVault'));
 await mkdir(join(contents,'packages/knowledge'),{recursive:true});for(const file of ['retrieval-guidance.mjs','library-stats.mjs'])await copyFile(join(root,'packages/knowledge',file),join(contents,'packages/knowledge',file));
 await mkdir(join(contents,'MacOS'),{recursive:true});const entry=join(contents,'MacOS/tormie');
 const script=join(destination,'tormie'),scriptTarget='../Resources/cli/tormie';
 const launcher=`#!/bin/sh
set -eu
entry="$0"
count=0
while [ -L "$entry" ]; do
 count=$((count + 1)); [ "$count" -lt 40 ] || exit 2
 parent="$(/usr/bin/dirname "$entry")"
 target="$(/usr/bin/readlink "$entry")"
 case "$target" in /*) entry="$target" ;; *) entry="$parent/$target" ;; esac
done
contents="$(CDPATH= cd "$(/usr/bin/dirname "$entry")/../.." && pwd -P)"
exec "$contents/Resources/runtime/node" "$contents/Resources/cli/packages/cli/index.mjs" "$@"
`;
 await writeFile(script,launcher);await chmod(script,0o755);
 try {
  await symlink(scriptTarget,entry);
 } catch(error) {
  if(error.code!=='EEXIST')throw error;
  const existing=await lstat(entry);
  const alreadyLinked=existing.isSymbolicLink()&&await readlink(entry)===scriptTarget;
  if(!alreadyLinked) {
   if(!existing.isFile()||await readFile(entry,'utf8')!==launcher.replace('/../.."','/.."'))throw error;
   // A previously generated development bundle can be rebuilt in place.
   await unlink(entry);await symlink(scriptTarget,entry);
  }
 }
 return {entry,credentials:'not_configured',runtime:'bundled',source:'bundled CLI and shared knowledge contracts'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)console.log(JSON.stringify(await packageMacCli(process.argv[2])));
