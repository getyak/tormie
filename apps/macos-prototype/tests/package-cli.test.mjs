import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,symlink,rm,writeFile,chmod,access,realpath} from 'node:fs/promises';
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

test('bundled CLI reports App version and build and diagnoses the command found on PATH offline',{
 skip:process.platform!=='darwin'
},async t=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),'tormie-cli-diagnostics-')));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const bundle=join(root,'Applications','Tormie.app');
 const launcher=join(bundle,'Contents/MacOS/tormie');
 const systemBin=join(root,'system-bin'),userBin=join(root,'user-bin');
 await mkdir(join(bundle,'Contents/Resources/runtime'),{recursive:true});
 await symlink(process.execPath,join(bundle,'Contents/Resources/runtime/node'));
 await mkdir(join(bundle,'Contents/Resources/prototype'),{recursive:true});
 await symlink(resolve('node_modules'),join(bundle,'Contents/Resources/prototype/node_modules'));
 await writeFile(join(bundle,'Contents/Info.plist'),`<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>com.cubxxw.tormie.pi-prototype</string>
<key>CFBundleShortVersionString</key><string>0.99.4</string>
<key>CFBundleVersion</key><string>681</string>
</dict></plist>`);
 await packageMacCli(bundle,{compileVault:async()=>{}});
 await mkdir(systemBin);await mkdir(userBin);
 const alias=join(systemBin,'tormie'),shadow=join(userBin,'tormie');
 await symlink(launcher,alias);
 await writeFile(shadow,'#!/bin/sh\nexit 117\n',{mode:0o755});
 const env={PATH:`${systemBin}:/usr/bin:/bin`,HOME:root,TORMIE_TOKEN:'synthetic-token-never-printed',TORMIE_API_URL:'http://127.0.0.1:1'};
 const version=await exec(alias,['--version'],{env,cwd:root});
 assert.equal(version.stdout,'tormie 0.99.4 (681)\n');
 const doctor=async path=>{
  const result=await exec(alias,['doctor','--json'],{env:{...env,PATH:path},cwd:root});
  assert.doesNotMatch(result.stdout,/synthetic-token-never-printed|127\.0\.0\.1/);
  assert.equal(result.stderr,'');
  return JSON.parse(result.stdout);
 };
 const ready=await doctor(env.PATH);
 assert.deepEqual(ready.path,{state:'ready',command:alias,target:await realpath(launcher)});
 assert.deepEqual(ready.installation,{scope:'user',app:bundle,entry:launcher});
 assert.equal(ready.version,'0.99.4');assert.equal(ready.build,'681');
 const shadowed=await doctor(`${userBin}:${env.PATH}`);
 assert.deepEqual(shadowed.path,{state:'shadowed',command:shadow,target:shadow});
 assert.match(shadowed.next_action,/PATH/);
 assert.equal((await doctor('/usr/bin:/bin')).path.state,'missing');
});

test('source CLI identifies its provenance and runs doctor without account credentials',async()=>{
 const source=resolve('packages/cli/index.mjs');
 const env={PATH:'/usr/bin:/bin',TORMIE_API_URL:'http://127.0.0.1:1'};
 assert.match((await exec(process.execPath,[source,'--version'],{env})).stdout,/^tormie \d+\.\d+\.\d+ \(source\)\n$/);
 const doctor=JSON.parse((await exec(process.execPath,[source,'doctor','--json'],{env})).stdout);
 assert.equal(doctor.installation.scope,'source');assert.equal(doctor.build,null);
});
