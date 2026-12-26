import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,readFileSync,readdirSync,rmSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,posix} from 'node:path';
import {runtimeManifest,validateRuntimeLibraries,packageNodeRuntime} from '../package-runtime.mjs';

test('shared browser modules keep their import dependencies in the installed Mac bundle',t=>{
 const destination=mkdtempSync(join(tmpdir(),'tormie-desktop-'));
 t.after(()=>rmSync(destination,{recursive:true,force:true}));
 const pack=()=>execFileSync(process.execPath,[fileURLToPath(new URL('../package-desktop.mjs',import.meta.url)),destination]);
 pack();
 writeFileSync(join(destination,'desktop-mentions.css'),'/* stale */');
 pack();
 const common=readdirSync(destination);
 const desktopAssets=JSON.parse(readFileSync(new URL('../../web/desktop-assets.json',import.meta.url),'utf8'));
 assert.deepEqual(common.sort(),[...desktopAssets,'inline-note-media.mjs'].sort());
 for(const name of common){
  assert.deepEqual(readFileSync(join(destination,name)),readFileSync(new URL('../../web/'+name,import.meta.url)),name);
 }
 const packaged=new Set([...readdirSync(new URL('../web/',import.meta.url)),...common]);
 for(const name of common.filter(name=>name.endsWith('.mjs'))){
  const source=readFileSync(join(destination,name),'utf8');
  for(const match of source.matchAll(/(?:from\s*|import\s*\(?\s*)['"]([^'"]+\.mjs)['"]/g)){
   const dependency=match[1];
   if(!dependency.startsWith('./')&&!dependency.startsWith('/'))continue;
   assert.ok(packaged.has(posix.normalize(dependency.replace(/^\//,''))),name+' imports unpackaged '+dependency);
  }
 }
});

test('release runtime is relative and carries no build-machine executables or data override',()=>{
 const r=runtimeManifest({service:'https://example.test',version:'0.2.0',build:'2'});
 assert.equal(r.node,'runtime/node');assert.equal(r.pi,'');
 assert.equal(Object.hasOwn(r,'data'),false);assert.equal(Object.hasOwn(r,'codex'),false);
 assert.equal(JSON.stringify(r).includes(process.env.HOME),false);
});
test('runtime rejects developer-installed dynamic libraries',()=>{
 assert.doesNotThrow(()=>validateRuntimeLibraries(['\t/usr/lib/libSystem.B.dylib (compatibility version 1.0.0)']));
 assert.throws(()=>validateRuntimeLibraries(['\t/opt/homebrew/opt/icu4c/lib/libicu.dylib (compatibility version 1.0.0)']),/self-contained/);
 assert.throws(()=>validateRuntimeLibraries(['\t@rpath/libcustom.dylib (compatibility version 1.0.0)']),/self-contained/);
});
test('bundled node executes with an empty PATH and unchanged version',()=>{
 const root=mkdtempSync(join(tmpdir(),'tormie-runtime-'));
 try{const result=packageNodeRuntime(root);assert.equal(result.version,process.version);assert(statSync(join(root,'node')).mode&0o100);assert(readFileSync(join(root,'LICENSE')).length>100);}
 finally{rmSync(root,{recursive:true,force:true});}
});
