import {localArchive} from './helpers/local-archive.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync, copyFileSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createApplication } from '../../../server/http.mjs';
import { configuration } from '../../../server/config.mjs';

test('Mac exact-source route preserves layers, hashes and real tool length, rejecting stale-account results',{timeout:20000},async t=>{
  const directory=mkdtempSync(join(tmpdir(),'tormie-citation-http-'));
  const service=createApplication({config:configuration({TORMIE_DATA_DIR:join(directory,'service'),TORMIE_AI_PROVIDER:'none'})});
  const user=service.store.createUser('synthetic-citations@example.invalid','synthetic-password');
  const other=service.store.createUser('synthetic-other-citations@example.invalid','synthetic-password');
  const record=service.store.createRecord(user.id,{text:'SYNTHETIC_ORIGINAL_CAPTION',kind:'audio',meta:{transcript:{derived:true,text:'SYNTHETIC_SOURCE_EXCERPT'}}},'citation-original');
  const foreign=service.store.createRecord(other.id,{text:'SYNTHETIC_OTHER_ACCOUNT_SECRET'},'other-original');
  const ref={record_id:record.id,version:1,source_hash:service.store.validateSources(user.id,[{record_id:record.id,version:1,quote:''}])[0].source_hash,coordinate:'derived_transcript'};
  service.store.updateRecord(user.id,record.id,{expected_version:1,transcript_text:'SYNTHETIC_NEW_TRANSCRIPT'},'citation-correction');
  const calls=[];let waitForRead,releaseRead,hold=false;
  const began=new Promise(resolve=>{waitForRead=resolve;}),waiting=new Promise(resolve=>{releaseRead=resolve;});
  const upstream=createServer(service.handle);await new Promise(resolve=>upstream.listen(0,'127.0.0.1',resolve));
  const remote=createServer(async(req,res)=>{
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    const bytes=Buffer.concat(chunks),path=new URL(req.url,'http://fixture').pathname;
    if(path.endsWith('/card-tools/call')){
      calls.push(JSON.parse(bytes.toString()));
      if(hold){waitForRead();await waiting;}
    }
    const headers={...req.headers};delete headers.host;delete headers['content-length'];
    const response=await fetch('http://127.0.0.1:'+upstream.address().port+req.url,{method:req.method,headers,...(bytes.length?{body:bytes}:{})});
    res.writeHead(response.status,{'Content-Type':'application/json'});res.end(Buffer.from(await response.arrayBuffer()));
  });
  await new Promise(resolve=>remote.listen(0,'127.0.0.1',resolve));
  const pi=join(directory,'pi'),vault=join(directory,'vault');
  copyFileSync(new URL('./fake-pi.mjs',import.meta.url),pi);chmodSync(pi,0o700);
  copyFileSync(new URL('./fixture-vault.mjs',import.meta.url),vault);chmodSync(vault,0o700);
  const child=spawn(process.execPath,['apps/macos-prototype/server.mjs'],{env:{...process.env,PORT:'0',TORMIE_PROTO_DATA:localArchive(join(directory,'data')),TORMIE_PI_BIN:pi,TORMIE_KEYCHAIN_HELPER:vault,TORMIE_FIXTURE_VAULT:join(directory,'session.json'),TORMIE_SERVICE_URL:'http://127.0.0.1:'+remote.address().port},stdio:['ignore','pipe','pipe']});
  t.after(async()=>{releaseRead();child.kill('SIGTERM');await Promise.race([once(child,'exit'),new Promise(resolve=>setTimeout(resolve,4500))]);await new Promise(resolve=>remote.close(resolve));await new Promise(resolve=>upstream.close(resolve));await service.close();rmSync(directory,{recursive:true,force:true});});
  let output='';const url=await new Promise((resolve,reject)=>{child.stdout.on('data',chunk=>{output+=chunk;for(const line of output.split('\n'))try{const message=JSON.parse(line);if(message.ready)resolve(message.url);}catch{}});child.once('error',reject);child.once('exit',code=>reject(Error('Mac server exited '+code)));});
  const initial=await fetch(url),cookie=initial.headers.get('set-cookie').split(';')[0];
  const account=async()=>((await (await fetch(url+'/api/account/status',{headers:{cookie}})).json()).account);
  async function request(path,body,owner=undefined){
    owner||=await account();const response=await fetch(url+'/api/'+path,{method:'POST',headers:{cookie,Origin:url,'Content-Type':'application/json','X-Tormie-Prototype':'1','X-Tormie-Workspace':owner.workspaceKey,'X-Tormie-Epoch':String(owner.generation)},body:JSON.stringify(body)});
    return {status:response.status,value:await response.json()};
  }
  const login=await request('account/login',{email:user.email,password:'synthetic-password'});assert.equal(login.status,200);
  const owner=await account();assert.equal(owner.status,'signed_in');
  const read=await request('research/read',{...ref,offset:3,length:1600},owner);assert.equal(read.status,200,JSON.stringify(read.value));
  assert.equal(read.value.result.text,'THETIC_SOURCE_EXCERPT');assert.equal(read.value.result.ref.version,1);assert.equal(read.value.result.ref.coordinate,'derived_transcript');assert.equal(read.value.result.ref.source_hash,ref.source_hash);
  assert.deepEqual(calls[0],{name:'tormie_notes_read',arguments:{...ref,offset:3,length:1600},scope:{kind:'selected',refs:[{record_id:ref.record_id,version:ref.version}]}});
  assert.equal(Object.hasOwn(calls[0].arguments,'max_chars'),false);
  for(const invalid of [{...ref,length:2001},{...ref,coordinate:'unknown'},{...ref,version:0},{...ref,offset:-1}])assert.equal((await request('research/read',invalid,owner)).status,400);
  assert.equal(calls.length,1);
  const wrongHash=await request('research/read',{...ref,source_hash:'0'.repeat(64)},owner);assert.equal(wrongHash.status,409);assert.equal(wrongHash.value.code,'source_hash_mismatch');
  const wrongAccount=await request('research/read',{...ref,record_id:foreign.id},owner);assert.equal(wrongAccount.status,404);assert.equal(JSON.stringify(wrongAccount.value).includes('SYNTHETIC_OTHER_ACCOUNT_SECRET'),false);
  const original=await request('research/read',{...ref,coordinate:'original_text'},owner);assert.equal(original.status,200);assert.equal(original.value.result.text,'SYNTHETIC_ORIGINAL_CAPTION');
  for(const asset of ['card-citations.mjs','card-citations.css','insight-sources.mjs','card-citation-read.mjs'])assert.equal((await fetch(url+'/'+asset,{headers:{cookie}})).status,200,asset+' must be bundled by the Mac server');
  hold=true;const pending=request('research/read',{...ref,length:1600},owner);await began;
  assert.equal((await request('account/logout',{},owner)).status,200);releaseRead();
  const stale=await pending;assert.equal(stale.status,409);assert.equal(JSON.stringify(stale.value).includes('SYNTHETIC_SOURCE_EXCERPT'),false);
});
