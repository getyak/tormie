import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync, copyFileSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { CardToolRoutes } from '../../../server/card-tool-routes.mjs';

test('Mac exact-source route preserves layers, hashes and real tool length, rejecting stale-account results',{timeout:20000},async t=>{
  const directory=mkdtempSync(join(tmpdir(),'tormie-citation-http-'));
  const user={id:'11111111-1111-4111-8111-000000000001',email:'synthetic-citations@example.invalid'};
  const ref={record_id:'11111111-1111-4111-8111-000000000002',version:3,coordinate:'derived_transcript',source_hash:'a'.repeat(64)};
  const calls=[];let waitForRead,releaseRead,hold=false;
  const began=new Promise(resolve=>{waitForRead=resolve;}),waiting=new Promise(resolve=>{releaseRead=resolve;});
  const remote=createServer(async(req,res)=>{
    let bytes='';for await(const chunk of req)bytes+=chunk;const input=bytes?JSON.parse(bytes):{};
    const path=new URL(req.url,'http://fixture').pathname;let result;
    if(path.endsWith('/config'))result={auth:{providers:{email:true}}};
    else if(path.endsWith('/auth/email/login'))result={user,access_token:'synthetic-token',expires_at:new Date(Date.now()+86400000).toISOString()};
    else if(path.endsWith('/auth/session'))result={user,session:{expires_at:new Date(Date.now()+86400000).toISOString()}};
    else if(path.endsWith('/auth/logout'))result={ok:true};
    else if(path.endsWith('/records'))result={records:[],total:0};
    else if(path.endsWith('/sync'))result={changes:[],cursor:'0',has_more:false};
    else if(path.endsWith('/card-tools/call')){
      try { CardToolRoutes.prototype.scope.call({store:{validateSources:()=>[]}},user.id,input.scope); }
      catch(error) { res.writeHead(error.status||400,{'Content-Type':'application/json'});res.end(JSON.stringify({error:error.message,code:error.code}));return; }
      calls.push(input);if(hold){waitForRead();await waiting;}
      result={result:{ref,coordinate:ref.coordinate,text:'SYNTHETIC_SOURCE_EXCERPT',range_codepoints:[3,27],total_codepoints:27,next_offset:null}};
    }else{res.writeHead(404);res.end('{}');return;}
    res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(result));
  });
  await new Promise(resolve=>remote.listen(0,'127.0.0.1',resolve));
  const pi=join(directory,'pi'),vault=join(directory,'vault');
  copyFileSync(new URL('./fake-pi.mjs',import.meta.url),pi);chmodSync(pi,0o700);
  copyFileSync(new URL('./fixture-vault.mjs',import.meta.url),vault);chmodSync(vault,0o700);
  const child=spawn(process.execPath,['apps/macos-prototype/server.mjs'],{env:{...process.env,PORT:'0',TORMIE_START_DEMO:'1',TORMIE_PROTO_DATA:join(directory,'data'),TORMIE_PI_BIN:pi,TORMIE_KEYCHAIN_HELPER:vault,TORMIE_FIXTURE_VAULT:join(directory,'session.json'),TORMIE_SERVICE_URL:'http://127.0.0.1:'+remote.address().port},stdio:['ignore','pipe','pipe']});
  t.after(async()=>{releaseRead();child.kill('SIGTERM');await Promise.race([once(child,'exit'),new Promise(resolve=>setTimeout(resolve,4500))]);await new Promise(resolve=>remote.close(resolve));rmSync(directory,{recursive:true,force:true});});
  let output='';const url=await new Promise((resolve,reject)=>{child.stdout.on('data',chunk=>{output+=chunk;for(const line of output.split('\n'))try{const message=JSON.parse(line);if(message.ready)resolve(message.url);}catch{}});child.once('error',reject);child.once('exit',code=>reject(Error('Mac server exited '+code)));});
  const initial=await fetch(url),cookie=initial.headers.get('set-cookie').split(';')[0];
  const account=async()=>((await (await fetch(url+'/api/account/status',{headers:{cookie}})).json()).account);
  async function request(path,body,owner=undefined){
    owner||=await account();const response=await fetch(url+'/api/'+path,{method:'POST',headers:{cookie,Origin:url,'Content-Type':'application/json','X-Tormie-Prototype':'1','X-Tormie-Workspace':owner.workspaceKey,'X-Tormie-Epoch':String(owner.generation)},body:JSON.stringify(body)});
    return {status:response.status,value:await response.json()};
  }
  const login=await request('account/login',{email:user.email,password:'synthetic-password'});assert.equal(login.status,200);
  const owner=await account();assert.equal(owner.status,'signed_in');
  const read=await request('research/read',{...ref,offset:3,length:1600},owner);assert.equal(read.status,200);
  assert.deepEqual(calls[0],{name:'tormie_notes_read',arguments:{...ref,offset:3,length:1600},scope:{kind:'selected',refs:[{record_id:ref.record_id,version:ref.version}]}});
  assert.equal(Object.hasOwn(calls[0].arguments,'max_chars'),false);
  for(const invalid of [{...ref,length:2001},{...ref,coordinate:'unknown'},{...ref,version:0},{...ref,offset:-1}])assert.equal((await request('research/read',invalid,owner)).status,400);
  assert.equal(calls.length,1);
  for(const asset of ['card-citations.mjs','card-citations.css','insight-sources.mjs','card-citation-read.mjs'])assert.equal((await fetch(url+'/'+asset,{headers:{cookie}})).status,200,asset+' must be bundled by the Mac server');
  hold=true;const pending=request('research/read',{...ref,length:1600},owner);await began;
  assert.equal((await request('account/logout',{},owner)).status,200);releaseRead();
  const stale=await pending;assert.equal(stale.status,409);assert.equal(JSON.stringify(stale.value).includes('SYNTHETIC_SOURCE_EXCERPT'),false);
});
