import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync, copyFileSync, chmodSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

test('Mac original routes keep bytes and reject bare draft keys or stale workspace headers', {timeout:15000}, async t=>{
  const directory=mkdtempSync(join(tmpdir(),'tormie-shared-host-'));const fake=join(directory,'pi');
  copyFileSync(new URL('./fake-pi.mjs',import.meta.url),fake);chmodSync(fake,0o700);
  const child=spawn(process.execPath,['apps/macos-prototype/server.mjs'],{env:{...process.env,PORT:'0',TORMIE_START_DEMO:'1',TORMIE_PROTO_DATA:join(directory,'data'),TORMIE_PI_BIN:fake,TORMIE_SERVICE_URL:'http://127.0.0.1:1'},stdio:['ignore','pipe','pipe']});
  t.after(async()=>{child.kill('SIGTERM');await Promise.race([once(child,'exit'),new Promise(r=>setTimeout(r,4500))]);rmSync(directory,{recursive:true,force:true});});
  let buffer='';const ready=await new Promise((resolve,reject)=>{child.stdout.on('data',chunk=>{buffer+=chunk;for(const line of buffer.split('\n')){try{const data=JSON.parse(line);if(data.ready)resolve(data);}catch{}}});child.once('error',reject);});
  const root=await fetch(ready.url);const cookie=root.headers.get('set-cookie').split(';')[0];
  const state=await (await fetch(ready.url+'/api/account/status',{headers:{cookie}})).json();
  const owner={cookie,'X-Tormie-Workspace':state.account.workspaceKey,'X-Tormie-Epoch':String(state.account.generation),'X-Tormie-Prototype':'1',Origin:ready.url};
  const request=(path,options={})=>fetch(ready.url+path,{...options,headers:{...owner,...options.headers}});
  const bytes=Buffer.from([0,255,0,19,43]);const id=randomUUID();
  const save=await request('/api/client-drafts/assets/'+id,{method:'PUT',headers:{'Content-Type':'audio/wav'},body:bytes});assert.equal(save.status,200);
  const key='synthetic-writing';const value={text:'  Original\n\nwords  ',file:{id}};
  assert.equal((await request('/api/client-drafts?key='+key,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({value})})).status,400);
  assert.equal((await request('/api/client-drafts?key='+key)).status,400);
  assert.deepEqual(Buffer.from(await (await request('/api/client-drafts/assets/'+id)).arrayBuffer()),bytes);
  assert.equal((await request('/api/client-drafts?key='+key,{headers:{'X-Tormie-Epoch':String(state.account.generation-1)}})).status,409);
  const source=await request('/share-core.mjs');assert.equal(source.status,200);assert.equal(await source.text(),readFileSync('apps/web/share-core.mjs','utf8'));
});
