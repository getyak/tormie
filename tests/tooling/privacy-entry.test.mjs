import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,copyFileSync,chmodSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createPreviewServer} from '../../scripts/serve.mjs';

async function graph(origin,cookie){
 const seen=new Set();
 async function load(path){if(seen.has(path))return;seen.add(path);const response=await fetch(origin+path,{headers:cookie?{Cookie:cookie}:{}});assert.equal(response.status,200,path);assert.match(response.headers.get('content-type'),/javascript/,path);const source=await response.text();for(const match of source.matchAll(/(?:import|export)\s+(?:[^'";]*?\s+from\s+)?['"](\.[^'"]+)['"]/g))await load(new URL(match[1],origin+path).pathname);}
 await load('/account-settings.mjs');assert.ok(seen.has('/account-privacy.mjs'));assert.ok(seen.has('/account-settings-view.mjs'));
}
test('shipping Web entry serves the complete settings privacy import graph',async t=>{
 const server=createPreviewServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));await graph('http://127.0.0.1:'+server.address().port);
});
test('shipping Mac entry serves the complete settings privacy import graph',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'tormie-private-entry-'));
 const fakeVault=join(directory,'vault');copyFileSync(new URL('../../apps/macos-prototype/tests/fixture-vault.mjs',import.meta.url),fakeVault);chmodSync(fakeVault,0o700);
 const child=spawn(process.execPath,['apps/macos-prototype/server.mjs'],{env:{...process.env,PORT:'0',TORMIE_START_DEMO:'0',TORMIE_PROTO_DATA:join(directory,'data'),TORMIE_PI_BIN:join(directory,'absent-pi'),TORMIE_KEYCHAIN_HELPER:fakeVault,TORMIE_FIXTURE_VAULT:join(directory,'synthetic-session.json'),TORMIE_SERVICE_URL:'http://127.0.0.1:1'},stdio:['ignore','pipe','pipe']});
 t.after(async()=>{child.kill('SIGTERM');await Promise.race([once(child,'exit'),new Promise(r=>setTimeout(r,2000))]);rmSync(directory,{recursive:true,force:true});});
 const origin=await new Promise((resolve,reject)=>{let text='';child.stdout.on('data',chunk=>{text+=chunk;if(text.includes('\n')){try{resolve(JSON.parse(text.split('\n')[0]).url);}catch(error){reject(error);}}});child.once('exit',()=>reject(new Error('Synthetic Mac entry stopped')));});
 const entry=await fetch(origin);const cookie=entry.headers.get('set-cookie').split(';')[0];await graph(origin,cookie);
});
