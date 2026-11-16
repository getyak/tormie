import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,symlink,rm,writeFile,chmod,access} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {packageMacCli} from '../package-cli.mjs';
const exec=promisify(execFile);
test('bundled CLI and an external symlink work outside the repo without shell Node',async t=>{
 const root=await mkdtemp(join(tmpdir(),'tormie-pack-cli-'));t.after(()=>rm(root,{recursive:true,force:true}));const bundle=join(root,'Tormie with spaces.app');
 await mkdir(join(bundle,'Contents/Resources/runtime'),{recursive:true});await symlink(process.execPath,join(bundle,'Contents/Resources/runtime/node'));
 await mkdir(join(bundle,'Contents/Resources/prototype'),{recursive:true});await symlink(resolve('node_modules'),join(bundle,'Contents/Resources/prototype/node_modules'));
 await packageMacCli(bundle,{compileVault:async(_source,target)=>{await writeFile(target,'#!/bin/sh\nprintf \'{"ok":true}\'\n');await chmod(target,0o755);}});
 await packageMacCli(bundle,{compileVault:async()=>{}}); // Rebuilding an owned bundle is safe.
 await access(join(bundle,'Contents/packages/knowledge/library-stats.mjs'));
 const alias=join(root,'tormie');await symlink(join(bundle,'Contents/MacOS/tormie'),alias);
 for(const executable of [alias,join(bundle,'Contents/MacOS/tormie')]){
  const result=await exec(executable,['schema','read'],{cwd:tmpdir(),env:{PATH:'/usr/bin:/bin',HOME:root}});assert.equal(JSON.parse(result.stdout).command,'read');assert.equal(result.stderr,'');
 }
 const auth=await exec(alias,['auth','status'],{cwd:tmpdir(),env:{PATH:'/usr/bin:/bin',HOME:root}});assert.equal(JSON.parse(auth.stdout).state,'not_configured');
});
