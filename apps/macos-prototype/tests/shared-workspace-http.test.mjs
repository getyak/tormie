import {localArchive} from './helpers/local-archive.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync, copyFileSync, chmodSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { webkit } from 'playwright';

test('Mac original routes keep bytes and reject bare draft keys or stale workspace headers', {timeout:15000}, async t=>{
  const directory=mkdtempSync(join(tmpdir(),'tormie-shared-host-'));const fake=join(directory,'pi');
  copyFileSync(new URL('./fake-pi.mjs',import.meta.url),fake);chmodSync(fake,0o700);
  const child=spawn(process.execPath,['apps/macos-prototype/server.mjs'],{env:{...process.env,PORT:'0',TORMIE_PROTO_DATA:localArchive(join(directory,'data')),TORMIE_PI_BIN:fake,TORMIE_SERVICE_URL:'http://127.0.0.1:1'},stdio:['ignore','pipe','pipe']});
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
  const desktop = JSON.parse(readFileSync('apps/web/desktop-assets.json', 'utf8'));
  for (const name of [...desktop, 'inline-note-media.mjs']) {
    const response = await request('/' + name);
    assert.equal(response.status, 200, name);
    if(name.endsWith('.webp'))assert.equal(response.headers.get('content-type'),'image/webp');
    assert.deepEqual(Buffer.from(await response.arrayBuffer()),readFileSync(join('apps/web',name)),name);
  }
  assert.equal((await request('/browser-workspace-host.mjs')).status, 404);
  for (const name of ['TormieCursive-Regular.woff2', 'Caveat-OFL.txt']) {
    const response = await request('/design/fonts/' + name);
    assert.equal(response.status, 200);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), readFileSync('design/fonts/' + name));
  }
});


test('Mac page plays and displays account-owned Blob originals under its actual response policy', {timeout:20000}, async t=>{
 const directory=mkdtempSync(join(tmpdir(),'tormie-media-policy-')),fake=join(directory,'pi');copyFileSync(new URL('./fake-pi.mjs',import.meta.url),fake);chmodSync(fake,0o700);
 const child=spawn(process.execPath,['apps/macos-prototype/server.mjs'],{env:{...process.env,PORT:'0',TORMIE_PROTO_DATA:localArchive(join(directory,'data')),TORMIE_PI_BIN:fake,TORMIE_SERVICE_URL:'http://127.0.0.1:1'},stdio:['ignore','pipe','pipe']});
 t.after(async()=>{child.kill('SIGTERM');await Promise.race([once(child,'exit'),new Promise(r=>setTimeout(r,4500))]);rmSync(directory,{recursive:true,force:true});});
 let buffer='';const ready=await new Promise((resolve,reject)=>{child.stdout.on('data',chunk=>{buffer+=chunk;for(const line of buffer.split('\n'))try{const data=JSON.parse(line);if(data.ready)resolve(data);}catch{}});child.once('error',reject);});
 const browser=await webkit.launch({headless:true});t.after(()=>browser.close());const page=await browser.newPage();await page.goto(ready.url);
 const result=await page.evaluate(async()=>{
  const image=document.createElement('img'),audio=document.createElement('audio');audio.muted=true;audio.controls=true;
  const png=Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1sAAAAASUVORK5CYII='),c=>c.charCodeAt(0));
  const wave=new ArrayBuffer(44+16000*2),view=new DataView(wave),word=(offset,text)=>[...text].forEach((c,i)=>view.setUint8(offset+i,c.charCodeAt(0)));
  word(0,'RIFF');view.setUint32(4,wave.byteLength-8,true);word(8,'WAVE');word(12,'fmt ');view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true);view.setUint32(24,16000,true);view.setUint32(28,32000,true);view.setUint16(32,2,true);view.setUint16(34,16,true);word(36,'data');view.setUint32(40,32000,true);
  const imageURL=URL.createObjectURL(new Blob([png],{type:'image/png'})),audioURL=URL.createObjectURL(new Blob([wave],{type:'audio/wav'}));image.src=imageURL;audio.src=audioURL;document.body.append(image,audio);
  try{await image.decode();await audio.play();return{image:image.naturalWidth===1,playing:!audio.paused};}catch(error){return{image:image.naturalWidth===1,playing:!audio.paused,error:error.name};}finally{audio.pause();URL.revokeObjectURL(imageURL);URL.revokeObjectURL(audioURL);}
 });assert.deepEqual(result,{image:true,playing:true});
 const faces = await page.evaluate(async () => {
   const { prepareShareTemplate } = await import('/share-studio.mjs');
   await prepareShareTemplate('terracotta');
   return [...document.fonts].filter(face => face.status === 'loaded').map(face => face.family.replaceAll('"', ''));
 });
 assert.ok(faces.includes('Tormie Cursive'));
 assert.ok(faces.includes('Tormie Letter'));
});
