import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync, copyFileSync, chmodSync, readdirSync, readFileSync, symlinkSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';

// Break caught: a captured A adapter previously borrowed B headers when the
// recording finished. This exercises the shipped browser modules + real helper.
test('an interrupted A original finishes only in A, survives restart, and unchanged blobs reuse storage', {timeout:90000}, async t=>{
  const directory=mkdtempSync(join(tmpdir(),'tormie-retention-'));
  const users={a:{id:'12345678-1234-4234-8234-123456789012',email:'a@example.test'},b:{id:'22345678-1234-4234-8234-123456789012',email:'b@example.test'}};
  const remote=http.createServer(async(req,res)=>{let raw='';for await(const c of req)raw+=c;const body=raw?JSON.parse(raw):{};const path=new URL(req.url,'http://fixture').pathname;const user=users[body.email?.startsWith('b')?'b':'a'];let result;
    if(path.endsWith('/config'))result={auth:{providers:{email:true}}};
    else if(path.endsWith('/auth/email/login'))result={user,access_token:user.id,expires_at:new Date(Date.now()+86400000).toISOString()};
    else if(path.endsWith('/auth/session'))result={user:Object.values(users).find(u=>req.headers.authorization==='Bearer '+u.id),session:{expires_at:new Date(Date.now()+86400000).toISOString()}};
    else if(path.endsWith('/records'))result={records:[],total:0};else if(path.endsWith('/sync'))result={changes:[],cursor:'0',has_more:false};else if(path.endsWith('/auth/logout'))result={ok:true};else{res.writeHead(404);res.end('{}');return;}
    res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(result));});
  await new Promise(r=>remote.listen(0,'127.0.0.1',r));
  const fake=join(directory,'pi'),vault=join(directory,'vault');copyFileSync(new URL('./fake-pi.mjs',import.meta.url),fake);copyFileSync(new URL('./fixture-vault.mjs',import.meta.url),vault);chmodSync(fake,0o700);chmodSync(vault,0o700);
  let child;async function start(){child=spawn(process.execPath,['apps/macos-prototype/server.mjs'],{env:{...process.env,PORT:'0',TORMIE_PROTO_DATA:join(directory,'data'),TORMIE_PI_BIN:fake,TORMIE_KEYCHAIN_HELPER:vault,TORMIE_FIXTURE_VAULT:join(directory,'vault.json'),TORMIE_SERVICE_URL:'http://127.0.0.1:'+remote.address().port},stdio:['ignore','pipe','pipe']});return new Promise((resolve,reject)=>{let raw='';child.stdout.on('data',c=>{raw+=c;for(const line of raw.split('\n'))try{const v=JSON.parse(line);if(v.ready)resolve(v.url);}catch{}});child.once('error',reject);});}
  async function stop(){child.kill('SIGTERM');await once(child,'exit');}
  const browser=await chromium.launch({headless:true});const page=await browser.newPage();
  t.after(async()=>{await browser.close();if(child.exitCode===null)await stop();await new Promise(r=>remote.close(r));rmSync(directory,{recursive:true,force:true});});
  let url=await start();await page.goto(url);
  const result=await page.evaluate(async()=>{
    const {createMacDraftAdapter}=await import('/host-adapters.mjs');const {WorkspaceDrafts}=await import('/workspace-drafts.mjs');
    const status=async()=> (await(await fetch('/api/account/status')).json()).account;
    async function action(path,body){const a=await status();const response=await fetch('/api/account/'+path,{method:'POST',headers:{'Content-Type':'application/json','X-Tormie-Prototype':'1','X-Tormie-Workspace':a.workspaceKey,'X-Tormie-Epoch':String(a.generation)},body:JSON.stringify(body)});if(!response.ok)throw Error(await response.text());}
    await action('login',{email:'a@example.test',password:'synthetic'});let identity=await status();
    const adapter=createMacDraftAdapter({getIdentity:()=>identity});const drafts=new WorkspaceDrafts({getIdentity:()=>identity,adapter});
    await drafts.read('capture');await drafts.save('capture',{text:'  A original\n',files:[]});await drafts.prepareRetention('capture');const old=drafts.forIdentity(identity);
    await action('logout',{});await action('login',{email:'b@example.test',password:'synthetic'});identity=await status();
    await drafts.save('capture',{text:'B unchanged',files:[]});
    const statuses=[];const statusTest=async(path,options={})=>(await fetch(path,options)).status;
    const oldIdentity={...old.getIdentity()};const oldKey=JSON.stringify(['tormie-workspace-draft-v1',oldIdentity.origin,oldIdentity.userId,'capture',oldIdentity.workspaceKey]);
    const foreignKey=encodeURIComponent(oldKey);const currentHeaders={'X-Tormie-Workspace':identity.workspaceKey,'X-Tormie-Epoch':String(identity.generation),'X-Tormie-Prototype':'1','Content-Type':'application/json'};
    statuses.push(await statusTest('/api/client-drafts?key='+foreignKey,{headers:currentHeaders}));
    for(const method of ['GET','PUT','DELETE'])statuses.push(await statusTest('/api/client-drafts?key=malformed',{method,headers:currentHeaders,...(method==='PUT'?{body:JSON.stringify({value:{}})}:{})}));
    statuses.push(await statusTest('/api/client-drafts?key='+foreignKey,{headers:{...currentHeaders,'X-Tormie-Workspace':oldIdentity.workspaceKey,'X-Tormie-Epoch':String(oldIdentity.generation)}}));
    const oldRead=await old.read('capture');await old.save('capture',{...oldRead,files:[new Blob([new Uint8Array([0,255,13,0,19])],{type:'audio/wav'})]});
    const b=await drafts.read('capture');const retainedResource=performance.getEntriesByType('resource').find(entry=>entry.name.includes('/api/client-drafts/retained/assets/'));if(!retainedResource)throw Error('Retained original request was not observed.');const originalPath=new URL(retainedResource.name).pathname.replace('/retained','');statuses.push(await statusTest(originalPath,{headers:currentHeaders}));let foreignRejected=false;try{await adapter.read(JSON.stringify(['tormie-workspace-draft-v1',identity.origin,'12345678-1234-4234-8234-123456789012','capture',identity.workspaceKey]));}catch{foreignRejected=true;}
    await action('logout',{});await action('login',{email:'a@example.test',password:'synthetic'});identity=await status();const recovered=await drafts.read('capture');
    for(let i=0;i<5;i++)await drafts.save('capture',{...recovered,text:'  A original\n'+i});
    return {b,foreignRejected,statuses,text:recovered.text,bytes:[...new Uint8Array(await recovered.files[0].arrayBuffer())]};
  });
  assert.deepEqual(result,{b:{text:'B unchanged',files:[]},foreignRejected:true,statuses:[403,400,400,400,409,404],text:'  A original\n',bytes:[0,255,13,0,19]});
  const legacy=await page.evaluate(async()=>{const {WorkspaceDrafts}=await import('/workspace-drafts.mjs');const {createMacDraftAdapter}=await import('/host-adapters.mjs');const identity=(await(await fetch('/api/account/status')).json()).account;const headers={'X-Tormie-Workspace':identity.workspaceKey,'X-Tormie-Epoch':String(identity.generation),'X-Tormie-Prototype':'1'};const id=crypto.randomUUID();const key=JSON.stringify(['tormie-workspace-draft-v1',identity.origin,identity.userId,'legacy',identity.workspaceKey]);await fetch('/api/client-drafts/assets/'+id,{method:'PUT',headers:{...headers,'Content-Type':'text/plain'},body:new Blob(['legacy synthetic original'],{type:'text/plain'})});await fetch('/api/client-drafts?key='+encodeURIComponent(key),{method:'PUT',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({value:{text:'before',file:{$tormieOriginal:1,id,type:'text/plain'}}})});const drafts=new WorkspaceDrafts({getIdentity:()=>identity,adapter:createMacDraftAdapter({getIdentity:()=>identity})});const value=await drafts.read('legacy');await drafts.save('legacy',{...value,text:'after'});const fresh=new WorkspaceDrafts({getIdentity:()=>identity,adapter:createMacDraftAdapter({getIdentity:()=>identity})});const recovered=await fresh.read('legacy');return {text:recovered.text,original:await recovered.file.text()};});
  assert.deepEqual(legacy,{text:'after',original:'legacy synthetic original'});
  const grant=await page.evaluate(async()=>{const identity=(await(await fetch('/api/account/status')).json()).account;const key=JSON.stringify(['tormie-workspace-draft-v1',identity.origin,identity.userId,'security',identity.workspaceKey]);const response=await fetch('/api/client-drafts?key='+encodeURIComponent(key),{headers:{'X-Tormie-Workspace':identity.workspaceKey,'X-Tormie-Epoch':String(identity.generation)}});const value=await response.json();return {key,token:value.retention,identity};});
  const cookies=await page.context().cookies();const cookie=cookies.map(c=>c.name+'='+c.value).join('; ');
  const headers={Cookie:cookie,Origin:url,'X-Tormie-Prototype':'1','X-Tormie-Draft-Retention':grant.token,'Content-Type':'application/json'};
  const put=(path,body,overrides={})=>fetch(url+path,{method:'PUT',headers:{...headers,...overrides},body:typeof body==='string'?body:JSON.stringify(body)});
  assert.equal((await put('/api/client-drafts/retained',{key:grant.key,value:{}},{Cookie:''})).status,401);
  assert.equal((await put('/api/client-drafts/retained',{key:grant.key,value:{}},{Origin:'https://foreign.example'})).status,403);
  assert.equal((await put('/api/client-drafts/retained',{key:grant.key,value:{}},{'X-Tormie-Draft-Retention':'invalid-token'})).status,403);
  assert.equal((await put('/api/client-drafts/retained',{key:'different-key',value:{}})).status,403);
  const originalID='32345678-1234-4234-8234-123456789012';
  assert.equal((await fetch(url+'/api/client-drafts/retained/assets/'+originalID,{method:'PUT',headers:{...headers,'Content-Type':'audio/wav'},body:Buffer.alloc(30*1024*1024+1)})).status,413);
  assert.equal((await put('/api/client-drafts/retained/assets/..%2Fworkspace',{}, {'X-Tormie-Workspace':grant.identity.workspaceKey,'X-Tormie-Epoch':String(grant.identity.generation)})).status,404);
  // Find only synthetic fixture directories; never inspect a real workspace.
  function accountDirectory(path,ownerID=users.a.id){for(const e of readdirSync(path,{withFileTypes:true})){if(e.isDirectory()){const result=accountDirectory(join(path,e.name),ownerID);if(result)return result;}else if(e.name==='workspace.json'){const data=JSON.parse(readFileSync(join(path,e.name)));if(data.owner?.id===ownerID)return path;}}}
  const bDirectory=accountDirectory(join(directory,'data'),users.b.id);assert.deepEqual(JSON.parse(readFileSync(join(bDirectory,'workspace.json'))).clientOriginals,{});
  const aDirectory=accountDirectory(join(directory,'data'));const link=join(aDirectory,'client-originals',originalID);symlinkSync(join(aDirectory,'workspace.json'),link);
  assert.equal((await fetch(url+'/api/client-drafts/retained/assets/'+originalID,{method:'PUT',headers:{...headers,'Content-Type':'audio/wav'},body:Buffer.from('synthetic')})).status,409);unlinkSync(link);
  const securityDraft={key:grant.key,value:{text:'exact bounded retention'}};
  assert.equal((await put('/api/client-drafts/retained',securityDraft)).status,200);
  assert.equal((await put('/api/client-drafts/retained',securityDraft)).status,200);
  assert.equal((await put('/api/client-drafts/retained',{key:grant.key,value:{text:'changed replay'}})).status,409);
  function originals(path){return readdirSync(path,{withFileTypes:true}).flatMap(e=>e.isDirectory()?(e.name==='client-originals'?readdirSync(join(path,e.name)):originals(join(path,e.name))):[]);}
  assert.equal(originals(join(directory,'data')).length,2);
  await stop();url=await start();await page.goto(url);await page.evaluate(async()=>{for(let attempt=0;attempt<100;attempt++){const a=(await(await fetch('/api/account/status')).json()).account;if(a.status==='signed_in'&&a.userId)return;await new Promise(resolve=>setTimeout(resolve,25));}throw Error('Synthetic account restore did not finish.');});
  const recovered=await page.evaluate(async()=>{const {WorkspaceDrafts}=await import('/workspace-drafts.mjs');const {createMacDraftAdapter}=await import('/host-adapters.mjs');const identity=(await(await fetch('/api/account/status')).json()).account;const drafts=new WorkspaceDrafts({getIdentity:()=>identity,adapter:createMacDraftAdapter({getIdentity:()=>identity})});if(!identity.userId)throw new Error('Restored fixture identity missing: '+JSON.stringify({status:identity.status,user:identity.user,workspaceKey:identity.workspaceKey}));const v=await drafts.read('capture');return {text:v.text,bytes:[...new Uint8Array(await v.files[0].arrayBuffer())]};});
  assert.deepEqual(recovered,{text:'  A original\n4',bytes:[0,255,13,0,19]});
  const previewReads=[];
  const observe=request=>{if(request.method()==='GET'&&new URL(request.url()).pathname.startsWith('/api/client-drafts/assets/'))previewReads.push(request.url());};
  page.on('request',observe);
  const preview=await page.evaluate(async()=>{
    const {WorkspaceDrafts}=await import('/workspace-drafts.mjs');const {createMacDraftAdapter}=await import('/host-adapters.mjs');
    const identity=(await(await fetch('/api/account/status')).json()).account;
    const drafts=new WorkspaceDrafts({getIdentity:()=>identity,adapter:createMacDraftAdapter({getIdentity:()=>identity})});
    return drafts.read('capture',{metadataOnly:true,project:value=>({text:value.text,count:value.files.length})});
  });
  page.off('request',observe);
  assert.deepEqual(preview,{text:'  A original\n4',count:1});
  assert.deepEqual(previewReads,[]);
});
