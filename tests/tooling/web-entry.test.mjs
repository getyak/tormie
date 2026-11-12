import test from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,readdir,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';import {createServer} from 'node:net';import {spawn} from 'node:child_process';import {once} from 'node:events';
import {webEntryMode,createSharedWorkspaceEntry} from '../../scripts/web-entry.mjs';
test('normal Web startup selects the canonical service; an independent database needs explicit opt-in',()=>{
 assert.deepEqual(webEntryMode({public_url:null,shared_service_url:'https://shared.example.invalid'},{}),{kind:'shared',origin:'https://shared.example.invalid'});
 assert.equal(webEntryMode({public_url:null},{TORMIE_LOCAL_SERVICE:'1'}).kind,'service');assert.equal(webEntryMode({public_url:'https://authoritative.example.invalid'},{}).kind,'service');
 for(const origin of ['http://ordinary.example.invalid','https://user:secret@example.invalid','https://shared.example.invalid/other'])assert.throws(()=>webEntryMode({shared_service_url:origin},{}));
});
test('shared entry hands browser navigation to one HTTPS origin without creating or proxying credentials',async t=>{
 const server=createSharedWorkspaceEntry('https://shared.example.invalid');await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));const origin='http://127.0.0.1:'+server.address().port;
 const response=await fetch(origin+'/?q=synthetic',{redirect:'manual',headers:{cookie:'tormie_session=local-only'}});assert.equal(response.status,302);assert.equal(response.headers.get('location'),'https://shared.example.invalid/?q=synthetic');assert.equal(response.headers.get('cache-control'),'no-store');assert.equal(response.headers.has('set-cookie'),false);
 const post=await fetch(origin+'/api/v1/auth/email/login',{method:'POST',body:'synthetic-not-a-credential',redirect:'manual'});assert.equal(post.status,405);assert.equal(post.headers.has('location'),false);
 const api=await fetch(origin+'/api/v1/auth/session',{redirect:'manual'});assert.equal(api.status,503);assert.equal(api.headers.has('set-cookie'),false);
});
test('the actual default command never provisions a local account database',async t=>{
 const directory=await mkdtemp(join(tmpdir(),'tormie-shared-entry-')),socket=createServer();await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve));const port=socket.address().port;await new Promise(resolve=>socket.close(resolve));
 const child=spawn(process.execPath,['scripts/serve.mjs'],{env:{...process.env,TORMIE_PORT:String(port),TORMIE_DATA_DIR:directory,TORMIE_SHARED_SERVICE_URL:'https://shared.example.invalid',TORMIE_LOCAL_SERVICE:'0',TORMIE_PUBLIC_URL:''},stdio:['ignore','pipe','pipe']});t.after(async()=>{child.kill('SIGTERM');if(child.exitCode===null)await once(child,'exit');await rm(directory,{recursive:true,force:true});});
 await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('Shared Web entry did not start.')),6000);child.stdout.on('data',bytes=>{if(bytes.toString().includes('http://127.0.0.1:')){clearTimeout(timer);resolve();}});child.once('exit',code=>{clearTimeout(timer);reject(new Error('Shared Web entry exited '+code));});});
 const result=await fetch('http://127.0.0.1:'+port+'/',{redirect:'manual'});assert.equal(result.headers.get('location'),'https://shared.example.invalid/');assert.deepEqual(await readdir(directory),[]);
});
