import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {runtimeManifest,validateRuntimeLibraries,packageNodeRuntime} from '../package-runtime.mjs';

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
