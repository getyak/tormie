// Source-only production payload. Install locked dependencies on the target OS.
import {pluginFiles} from '../../apps/web/plugin-art.mjs';
import {createHash} from 'node:crypto';
import {copyFile,lstat,mkdir,readFile,readdir,realpath,rm,writeFile} from 'node:fs/promises';
import {basename,dirname,extname,isAbsolute,join,relative,resolve,sep} from 'node:path';
import {fileURLToPath} from 'node:url';

const manifestName='runtime-manifest.json';
const sourceRoots=['server','packages','apps/web','design','scripts'];
const publicPortraits=['pi','codex','claude'].map(kind=>'apps/website/public/assets/agents/'+kind+'.png');
const pluginAssets=pluginFiles.map(key=>'apps/ios/Resources/ConnectApps/'+key+'.png');
const entryPoints=['scripts/serve.mjs','scripts/ops/backup-production.mjs'];
const matcher='packages/knowledge/word-matcher.wasm';
const extensions=new Set(['.mjs','.js','.cjs','.json','.css','.html','.png','.webp','.jpg','.jpeg','.gif','.svg','.woff2','.woff','.ttf','.txt','.md','.py','.xml']);
const excluded=new Set(['node_modules','build','tests','Tests','__pycache__','assistant-ui']);
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const slash=path=>path.split(sep).join('/');
function sourcePath(root,path){
 const name=slash(relative(root,path));
 if(!name||isAbsolute(name)||name==='..'||name.startsWith('../')||name.split('/').some(part=>part.startsWith('.')||excluded.has(part)))throw new Error('Runtime source must stay inside approved source paths.');
 return name;
}
async function regularSource(root,path){
 const name=sourcePath(root,path);
 for(let current=path;;current=dirname(current)){
  if((await lstat(current)).isSymbolicLink())throw new Error('Runtime source cannot contain symbolic links: '+name);
  if(dirname(current)===root)break;
 }
 if(!(await lstat(path)).isFile()||!(extensions.has(extname(path))||name===matcher))throw new Error('Unsupported runtime source: '+name);
 return name;
}
async function inventory(root){
 const files=new Set(['package.json','package-lock.json',...publicPortraits,...pluginAssets]);
 async function walk(directory){
  for(const entry of await readdir(join(root,directory),{withFileTypes:true})){
   if(entry.name.startsWith('.')||excluded.has(entry.name)||(directory==='apps/web'&&entry.name==='optimized')||(directory==='packages/cli-rs'&&entry.name==='target'))continue;
   const name=directory+'/'+entry.name;
   if(entry.isSymbolicLink())throw new Error('Runtime source cannot contain symbolic links: '+name);
   if(entry.isDirectory())await walk(name);
   else if(extensions.has(extname(entry.name)))files.add(name);
  }
 }
 for(const directory of sourceRoots)await walk(directory);
 // readFileSync(new URL(...)) is outside the JS import graph. Include only
 // the shipped matcher and fail before activation if either asset is missing.
 if(files.has('packages/knowledge/word-matcher.mjs')){
  files.add(matcher);
  files.add('packages/knowledge/word-matcher-MIT.txt');
 }
 // Parse the actual runtime graph. Cross-directory imports are discovered,
 // rather than relying on another manually maintained Mac-helper allowlist.
 const {build}=await import('esbuild');
 const result=await build({absWorkingDir:root,entryPoints,bundle:true,write:false,metafile:true,outdir:'runtime-graph',platform:'node',format:'esm',packages:'external',logLevel:'silent',plugins:[{
  name:'runtime-source-boundary',setup(builder){
   builder.onResolve({filter:/^\./},async args=>{
    if(args.pluginData?.checked)return;
    try{await regularSource(root,resolve(args.resolveDir,args.path));}catch(error){if(error.code!=='ENOENT')throw error;}
    const found=await builder.resolve(args.path,{resolveDir:args.resolveDir,kind:args.kind,pluginData:{checked:true}});
    if(found.errors.length)return {errors:found.errors};
    if(!found.external)await regularSource(root,found.path);
    return {path:found.path,external:found.external};
   });
  }
 }]});
 for(const path of Object.keys(result.metafile.inputs))files.add(await regularSource(root,resolve(root,path)));
 for(const name of files)await regularSource(root,join(root,name));
 return [...files].sort();
}

// Keep the preceding immutable URLs usable in tabs opened just before rollout.
// Read only the previous build's own list, never its retained generations.
async function retainWebAssets(output,files,previous,approvedHash){
 if(!approvedHash)throw Error('Provide the previous runtime manifest SHA256.');
 await verifyRuntime({directory:previous,expectedManifestSHA256:approvedHash});
 const base='apps/web/optimized/',index=base+'assets.json';
 const prior=JSON.parse(await readFile(join(previous,manifestName),'utf8')).files;
 if(!prior[index])return;
 const retained=[];
 for(const name of JSON.parse(await readFile(join(previous,index),'utf8'))){
  const path=base+name;
  if(!/^[a-z0-9-]+-[a-z0-9]{8,}\.(js|css|webp)$/i.test(name)||!prior[path])throw Error('Invalid previous shell asset');
  if(files[path]){
   if(files[path]!==prior[path])throw Error('Immutable Web asset collision.');
   continue;
  }
  await copyFile(join(previous,path),join(output,path));
  files[path]=prior[path];retained.push(name);
 }
 const bytes=JSON.stringify(retained);
 await writeFile(join(output,base+'retained.json'),bytes,{flag:'wx'});
 files[base+'retained.json']=digest(bytes);
}

export async function packageRuntime({sourceRoot,destination,previous,approvedHash}){
 const root=await realpath(resolve(sourceRoot));
 const output=join(await realpath(dirname(resolve(destination))),basename(destination));
 if(output===root||!relative(root,output).startsWith('..'+sep))throw new Error('Runtime output must be outside the source checkout.');
 const names=await inventory(root); // Fail before creating any partial payload.
 await mkdir(output,{mode:0o700}); // Never replace an existing release directory.
 try{
  const files={};
  for(const name of names){
   const target=join(output,name);await mkdir(dirname(target),{recursive:true,mode:0o700});
   await copyFile(join(root,name),target);files[name]=digest(await readFile(target));
  }
  // Resolve from the delivered tree too: a successful source-side parse must
  // not conceal an incomplete copy or a dependency added during packaging.
  if(JSON.stringify(await inventory(output))!==JSON.stringify(names))throw new Error('The copied runtime dependency graph changed during packaging.');
  if(names.includes('scripts/build-web-shell.mjs')){
   const {buildWebShell}=await import('../build-web-shell.mjs');
   for(const name of await buildWebShell(output))files[name]=digest(await readFile(join(output,name)));
   if(previous)await retainWebAssets(output,files,previous,approvedHash);
  }
  const bytes=Buffer.from(JSON.stringify({format:'tormie-runtime-v1',entry_points:entryPoints,files},null,2)+'\n');
  await writeFile(join(output,manifestName),bytes,{mode:0o600,flag:'wx'});
  return {files:Object.keys(files).length,manifest_sha256:digest(bytes)};
 }catch(error){await rm(output,{recursive:true,force:true});throw error;}
}

export async function verifyRuntime({directory,expectedManifestSHA256}){
 const root=await realpath(resolve(directory)),manifest=join(root,manifestName);
 if(!(await lstat(manifest)).isFile()||(await lstat(manifest)).isSymbolicLink())throw new Error('Runtime manifest must be a regular file.');
 const bytes=await readFile(manifest),hash=digest(bytes),value=JSON.parse(bytes);
 if(expectedManifestSHA256&&hash!==expectedManifestSHA256)throw new Error('Runtime manifest does not match the approved source payload.');
 if(value.format!=='tormie-runtime-v1'||!value.files||typeof value.files!=='object'||Array.isArray(value.files)||JSON.stringify(value.entry_points)!==JSON.stringify(entryPoints))throw new Error('Invalid runtime manifest.');
 for(const name of entryPoints)if(!Object.hasOwn(value.files,name))throw new Error('Runtime entry point is missing: '+name);
 for(const [name,expected] of Object.entries(value.files)){
  if(typeof expected!=='string'||!/^[a-f0-9]{64}$/.test(expected)||await regularSource(root,join(root,name))!==name)throw new Error('Invalid runtime source identity.');
  if(digest(await readFile(join(root,name)))!==expected)throw new Error('Runtime source checksum changed: '+name);
 }
 return {verified:true,files:Object.keys(value.files).length,manifest_sha256:hash};
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const [action,first,second,previous,approvedHash]=process.argv.slice(2);
 try{
  if(action==='create'&&first&&second)console.log(JSON.stringify(await packageRuntime({sourceRoot:first,destination:second,previous,approvedHash})));
  else if(action==='verify'&&first)console.log(JSON.stringify(await verifyRuntime({directory:first,expectedManifestSHA256:second})));
  else throw new Error('Usage: node scripts/ops/runtime-package.mjs create SOURCE_ROOT NEW_DIRECTORY [PREVIOUS_DIRECTORY APPROVED_SHA256] | verify PACKAGE_DIRECTORY [MANIFEST_SHA256]');
 }catch(error){console.error(error.message);process.exitCode=1;}
}
