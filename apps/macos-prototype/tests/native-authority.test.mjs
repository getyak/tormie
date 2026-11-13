import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
test('native authority is consumed before optional subprocess discovery and cannot be inherited',()=>{
 const script=`const {nativeSecret}=await import('./native-authority.mjs');const {spawnSync}=await import('node:child_process');if(nativeSecret!=='synthetic-only')process.exit(2);const child=spawnSync(process.execPath,['-e',"if('TORMIE_NATIVE_SECRET' in process.env)process.exit(3)"],{env:process.env});process.exit(child.status);`;
 const result=spawnSync(process.execPath,['--input-type=module','-e',script],{cwd:new URL('..',import.meta.url),env:{...process.env,TORMIE_NATIVE_SECRET:'synthetic-only'}});assert.equal(result.status,0,'The native boundary must withhold its credential from optional children.');
});

test('cleanup targets only local MCP vault IDs and stops on a vault error',async()=>{
 const {clearWorkspaceConnectionSecrets}=await import('../connection-vaults.mjs');const connections=[{id:'local',kind:'mcp'},{id:'cloud',kind:'mcp',accountOwned:true},{id:'files',kind:'workspace'}],seen=[];
 await clearWorkspaceConnectionSecrets({data:{capabilityLibrary:{connections}}},async id=>seen.push(id));assert.deepEqual(seen,['local']);assert.equal(connections.length,3);
 await assert.rejects(clearWorkspaceConnectionSecrets({data:{capabilityLibrary:{connections}}},async()=>{throw new Error('locked');}),/locked/);
});
