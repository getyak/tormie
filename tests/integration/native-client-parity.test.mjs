import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';
import { createApplication } from '../../server/http.mjs';
import { configuration } from '../../server/config.mjs';
import { createPreviewServer, closePreviewServer } from '../../scripts/serve.mjs';
import { AccountSync } from '../../apps/macos-prototype/account-sync.mjs';
import { handleAccountAPI } from '../../apps/macos-prototype/account-api.mjs';

function processResult(command,args,input){return new Promise((resolve,reject)=>{const child=spawn(command,args,{stdio:['pipe','pipe','pipe']});let stdout='',stderr='';child.stdout.on('data',chunk=>stdout+=chunk);child.stderr.on('data',chunk=>stderr+=chunk);child.once('error',reject);child.once('exit',code=>resolve({code,stdout,stderr}));child.stdin.end(input);});}

test('actual Swift ServiceClient shares exact originals, revisions, references and reactions with Web and Mac adapters', {skip:process.platform!=='darwin',timeout:120000},async t=>{
  const directory=await mkdtemp(join(tmpdir(),'tormie-native-parity-'));const binary=join(directory,'native-parity');
  const compile=await processResult('xcrun',['swiftc',...['LiveCore.swift','ChatMedia.swift','ServiceClient.swift','Tests/CrossClientParityTests.swift'].map(file=>'apps/ios/'+file),'-o',binary]);if(compile.code!==0)await rm(directory,{recursive:true,force:true});assert.equal(compile.code,0,compile.stderr);
  const app=createApplication({config:configuration({TORMIE_DATA_DIR:join(directory,'service'),TORMIE_AI_PROVIDER:'none'})});
  const server=createPreviewServer({application:app});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;
  const browser=await chromium.launch({headless:true});const page=await browser.newPage();const network=[];
  page.on('request',request=>{if(new URL(request.url()).origin!==origin)network.push('unexpected external origin');});
  let mac,vaultValue=null;t.after(async()=>{mac?.close();await browser.close();await closePreviewServer(server,app);await rm(directory,{recursive:true,force:true});});
  await page.goto(origin+'/api.mjs');
  const original='  Synthetic Web café e\u0301 🪷 中文\n\n\tKeep indentation.  \n';const macEdit='  Synthetic Mac edit — 中文 e\u0301 🪷\n\n  ';const bytes=Buffer.from([0,255,13,10,0,77,128,239,187,191,10]);
  const created=await page.evaluate(async({original,bytes})=>{const {TormieAPI}=await import('/api.mjs');window.api=new TormieAPI();const auth=await api.request('/auth/email/register',{method:'POST',body:{email:'three-clients@example.invalid',password:'synthetic-password',client:'web'}});api.bindUser(auth.user.id);const asset=await api.request('/assets',{method:'POST',body:new Blob([new Uint8Array(bytes)],{type:'application/octet-stream'}),headers:{'X-Filename':'synthetic-original.bin'}});const record=await api.request('/records',{method:'POST',body:{id:crypto.randomUUID(),kind:'file',text:original,assets:[asset.asset],meta:{source:'web',text_layer:'original_text'}}});return {userID:auth.user.id,recordID:record.record.id};},{original,bytes:[...bytes]});
  mac=new AccountSync({directory:join(directory,'mac'),origin,activate:async()=>{},changed:()=>{},vault:{read:async()=>vaultValue,save:async value=>{vaultValue=structuredClone(value);},clear:async()=>{vaultValue=null;}}});
  await mac.login({email:'three-clients@example.invalid',password:'synthetic-password'});assert.equal(mac.public().userId,created.userID);
  const macRequest=(path,options={})=>handleAccountAPI({account:mac,store:mac.store,epoch:mac.epoch,path,headers:{'idempotency-key':randomUUID()},...options});
  const macBefore=await macRequest('/records/'+created.recordID);assert.equal(macBefore.record.text,original);
  await macRequest('/records/'+created.recordID,{method:'PATCH',body:{text:macEdit,expected_version:1}});
  // Native authority stays in stdin: never process arguments, environment, logs or fixture files.
  const authResponse=await fetch(origin+'/api/v1/auth/email/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'three-clients@example.invalid',password:'synthetic-password',client:'native'})});assert.equal(authResponse.status,200);const auth=await authResponse.json();assert.equal(auth.user.id,created.userID);
  const fixture={origin,token:auth.access_token,userID:created.userID,recordID:created.recordID,original,macEdit,originalBytes:bytes.toString('base64')};
  const blocked=await processResult(binary,[],JSON.stringify({...fixture,origin:'https://example.invalid'}));assert.equal(blocked.code,1);assert.equal(blocked.stdout,'');
  const result=await processResult(binary,[],JSON.stringify(fixture));assert.equal(result.code,0,result.stderr);const proof=JSON.parse(result.stdout);assert.equal(proof.userID,created.userID);assert.equal(proof.checks,16);
  const nativeOriginal='  Synthetic iOS café e\u0301 🪷 中文\n\n\tKeep exact original.  \n';const nativeEdit='  Explicit iOS edit — e\u0301 中文 🪷\n\n  ';const message='  Synthetic iOS no-AI message 🪷\n\n  ';
  const macRecord=await macRequest('/records/'+proof.recordID);assert.equal(macRecord.record.text,nativeEdit);assert.equal(macRecord.record.version,2);assert.equal(macRecord.versions.find(value=>value.version===1).text,nativeOriginal);assert.equal(macRecord.record.meta.source,'ios');
  const macMessages=await macRequest('/messages');const macMessage=macMessages.messages.find(value=>value.id===proof.messageID);assert.equal(macMessage.text,message);assert.equal(macMessage.sources[0].record_id,created.recordID);assert.equal(macMessage.sources[0].version,1);assert.equal(macMessage.sources[0].quote,original);assert.deepEqual(macMessage.reactions.map(({actor,emoji})=>({actor,emoji})),[{actor:'user',emoji:'👍'}]);
  const web=await page.evaluate(async({recordID,messageID})=>{const record=await api.request('/records/'+recordID);const messages=await api.request('/messages');return {record,message:messages.messages.find(value=>value.id===messageID),userID:api.userID};},proof);
  assert.equal(web.userID,created.userID);assert.equal(web.record.record.text,nativeEdit);assert.equal(web.record.versions.find(value=>value.version===1).text,nativeOriginal);assert.equal(web.message.text,message);assert.equal(web.message.sources[0].version,1);assert.equal(web.message.sources[0].quote,original);assert.equal(web.message.reactions[0].emoji,'👍');
  assert.equal(app.store.db.prepare('SELECT count(*) AS n FROM runs').get().n,0);assert.deepEqual(network,[]);
});
