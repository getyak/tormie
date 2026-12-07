import {handleAccountAPI} from '../account-api.mjs';
import {readFileSync,writeFileSync} from 'node:fs';
import test from 'node:test';import assert from 'node:assert/strict';import{createServer}from'node:http';import{mkdtempSync,rmSync}from'node:fs';import{tmpdir}from'node:os';import{join}from'node:path';
import{proxyAccountAsset}from'../asset-proxy.mjs';import{serviceRequest}from'../service-transport.mjs';import{createApplication}from'../../../server/http.mjs';import{configuration}from'../../../server/config.mjs';
test('actual service originals stream exact owned ranges and HEAD without a whole-file Blob',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'tormie-mac-range-')),app=createApplication({config:configuration({TORMIE_DATA_DIR:directory,TORMIE_AI_PROVIDER:'none'})}),service=createServer(app.handle);await new Promise(r=>service.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+service.address().port;
 const user=app.store.createUser('synthetic-range@example.invalid','synthetic-password'),login=app.store.issueSession(user.id),bytes=Buffer.alloc(2*1024*1024,37);const response=await fetch(origin+'/api/v1/assets',{method:'POST',headers:{Authorization:'Bearer '+login.token,'Content-Type':'audio/wav','Idempotency-Key':'synthetic-original'},body:bytes});const asset=(await response.json()).asset;
 const store={data:{records:[{id:'synthetic',assets:[asset]}]}},calls=[],session={user};const account={status:'signed_in',epoch:1,workspaceKey:'synthetic',store,session,async signedInRequest(path,options){calls.push({path,range:options.range,streaming:options.streaming});return serviceRequest(origin,path,{...options,token:login.token,owner:user.id});}};
 const proxy=createServer((req,res)=>proxyAccountAsset({req,res,account,store,epoch:1,workspaceKey:'synthetic',assetID:asset.id}).catch(error=>res.writeHead(error.status||500).end()));await new Promise(r=>proxy.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+proxy.address().port+'/original';t.after(async()=>{proxy.closeAllConnections();service.closeAllConnections();await Promise.all([new Promise(r=>proxy.close(r)),new Promise(r=>service.close(r))]);await app.close();rmSync(directory,{recursive:true,force:true});});
 const ranged=await fetch(url,{headers:{Range:'bytes=1000-2023'}});assert.equal(ranged.status,206);assert.equal(ranged.headers.get('content-length'),'1024');assert.equal(ranged.headers.get('content-range'),'bytes 1000-2023/'+bytes.length);assert.deepEqual(Buffer.from(await ranged.arrayBuffer()),bytes.subarray(1000,2024));assert.equal(calls[0].streaming,true);assert.equal(calls[0].range,'bytes=1000-2023');
 const head=await fetch(url,{method:'HEAD'});assert.equal(head.status,200);assert.equal(head.headers.get('content-length'),String(bytes.length));assert.equal((await head.arrayBuffer()).byteLength,0);const invalid=await fetch(url,{headers:{Range:'bytes=9999999-'}});assert.equal(invalid.status,416);assert.equal(invalid.headers.get('content-range'),'bytes */'+bytes.length);
 account.epoch=2;assert.equal((await fetch(url)).status,404);assert.equal(calls.length,3);
});
test('historical timestamp audio checks the exact revision before streaming, without reading whole history', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-mac-version-media-'));
  const app = createApplication({ config: configuration({ TORMIE_DATA_DIR: directory }), startBackgroundWork: false });
  const service = createServer(app.handle);
  await new Promise(resolve => service.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + service.address().port;
  const user = app.store.createUser('synthetic-version-media@example.invalid', 'synthetic-password');
  const login = app.store.issueSession(user.id), audio = Buffer.from('synthetic original range');
  const upload = await fetch(origin + '/api/v1/assets', {
    method: 'POST', headers: { Authorization: 'Bearer ' + login.token, 'Content-Type': 'audio/wav', 'Idempotency-Key': 'exact-media' }, body: audio,
  });
  const { asset } = await upload.json();
  const note = app.store.createRecord(user.id, { text: 'Synthetic original.', assets: [asset.id] }, 'with-source');
  app.store.updateRecord(user.id, note.id, { expected_version: 1, text: 'Synthetic latest text.' }, 'edit-source');
  const unrelated = app.store.createRecord(user.id, { text: 'Unrelated note' }, 'unrelated');
  const store = { data: { records: [] } }, calls = [];
  const account = { status: 'signed_in', epoch: 1, workspaceKey: 'synthetic', store, session: { user }, signedInRequest(path, options) {
    calls.push(path);
    return serviceRequest(origin, path, { ...options, token: login.token, owner: user.id });
  } };
  const proxy = createServer((req, res) => {
    const query = new URL(req.url, 'http://localhost').searchParams;
    proxyAccountAsset({ req, res, account, store, epoch: 1, workspaceKey: 'synthetic', assetID: asset.id,
      recordID: query.get('record'), recordVersion: Number(query.get('version')) }).catch(error => res.writeHead(error.status || 500).end());
  });
  await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    proxy.closeAllConnections(); service.closeAllConnections();
    await Promise.all([new Promise(resolve => proxy.close(resolve)), new Promise(resolve => service.close(resolve))]);
    await app.close(); rmSync(directory, { recursive: true, force: true });
  });
  const source = (id, version) => 'http://127.0.0.1:' + proxy.address().port + '/?record=' + id + '&version=' + version;
  const ranged = await fetch(source(note.id, 1), { headers: { Range: 'bytes=3-12' } });
  assert.equal(ranged.status, 206);
  assert.deepEqual(Buffer.from(await ranged.arrayBuffer()), audio.subarray(3, 13));
  assert.equal((await fetch(source(note.id, 99))).status, 404);
  assert.equal((await fetch(source(unrelated.id, 1))).status, 404);
  assert.deepEqual(calls, ['records/' + note.id + '/versions/1', 'assets/' + asset.id, 'records/' + note.id + '/versions/99', 'records/' + unrelated.id + '/versions/1']);
});
test('workspace replacement stops a live original stream before a later chunk reaches the old page',async t=>{
 let release,closed=false;const next=new Promise(r=>release=r),upstream=createServer(async(req,res)=>{res.on('close',()=>{closed=true;});res.writeHead(200,{'Content-Type':'audio/wav','Content-Length':2048});res.write(Buffer.alloc(1024,1));await next;if(!res.destroyed)res.end(Buffer.alloc(1024,2));});await new Promise(r=>upstream.listen(0,'127.0.0.1',r));
 const origin='http://127.0.0.1:'+upstream.address().port,store={data:{records:[{assets:[{id:'synthetic'}]}]}},session={},account={status:'signed_in',epoch:1,workspaceKey:'synthetic',store,session,signedInRequest:(path,options)=>serviceRequest(origin,path,{...options,token:'synthetic-token',owner:'synthetic-owner'})};const proxy=createServer((req,res)=>proxyAccountAsset({req,res,account,store,epoch:1,workspaceKey:'synthetic',assetID:'synthetic'}).catch(error=>{if(!res.headersSent)res.writeHead(error.status||500).end();else res.destroy();}));await new Promise(r=>proxy.listen(0,'127.0.0.1',r));t.after(async()=>{release();proxy.closeAllConnections();upstream.closeAllConnections();await Promise.all([new Promise(r=>proxy.close(r)),new Promise(r=>upstream.close(r))]);});
 const response=await fetch('http://127.0.0.1:'+proxy.address().port),reader=response.body.getReader(),first=await reader.read();assert.equal(first.value.length,1024);account.epoch=2;release();await assert.rejects(reader.read());for(let i=0;i<50&&!closed;i++)await new Promise(r=>setTimeout(r,5));assert.equal(closed,true);
});

test('Mac preview proxy retains account checks, conditional cache reads and original bytes',async t=>{
 const sharp=(await import('sharp')).default,original=await sharp({create:{width:1200,height:800,channels:3,background:'#778899'}}).png().toBuffer();
 const directory=mkdtempSync(join(tmpdir(),'tormie-mac-preview-')),app=createApplication({config:configuration({TORMIE_DATA_DIR:directory}),startBackgroundWork:false}),service=createServer(app.handle);
 await new Promise(r=>service.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+service.address().port;
 const user=app.store.createUser('synthetic-preview@example.invalid','synthetic-password'),login=app.store.issueSession(user.id);
 const uploaded=await fetch(origin+'/api/v1/assets',{method:'POST',headers:{Authorization:'Bearer '+login.token,'Content-Type':'image/png','Idempotency-Key':'synthetic-image'},body:original});const asset=(await uploaded.json()).asset;
 const store={data:{records:[{assets:[asset]}]}},session={user},account={status:'signed_in',epoch:1,workspaceKey:'synthetic',store,session,signedInRequest:(path,options)=>serviceRequest(origin,path,{...options,token:login.token,owner:user.id})};
 const proxy=createServer((req,res)=>proxyAccountAsset({req,res,account,store,epoch:1,workspaceKey:'synthetic',assetID:asset.id,previewSize:480}).catch(error=>{if(!res.headersSent)res.writeHead(error.status||500).end();else res.destroy();}));await new Promise(r=>proxy.listen(0,'127.0.0.1',r));
 t.after(async()=>{proxy.closeAllConnections();service.closeAllConnections();await Promise.all([new Promise(r=>proxy.close(r)),new Promise(r=>service.close(r))]);await app.close();rmSync(directory,{recursive:true,force:true});});
 account.current=(epoch,candidate)=>epoch===account.epoch&&candidate===store;
 const detail=await handleAccountAPI({account,store,epoch:1,path:'/assets/'+asset.id+'/preview?size=1600'});assert.equal(detail.type,'image/webp');assert.equal((await sharp(detail.bytes).metadata()).width,1200);
 const url='http://127.0.0.1:'+proxy.address().port,first=await fetch(url);assert.equal(first.status,200);assert.equal(first.headers.get('cache-control'),'private, no-cache');const preview=await sharp(Buffer.from(await first.arrayBuffer())).metadata();assert.equal(preview.width,480);
 const cached=await fetch(url,{headers:{'If-None-Match':first.headers.get('etag')}});assert.equal(cached.status,304);
 const originalRead=await fetch(origin+'/api/v1/assets/'+asset.id,{headers:{Authorization:'Bearer '+login.token}});assert.deepEqual(Buffer.from(await originalRead.arrayBuffer()),original);
 account.epoch=2;assert.equal((await fetch(url,{headers:{'If-None-Match':first.headers.get('etag')}})).status,404);
});

test('a remote search attachment is streamed only from its verified owned note',async t=>{
 const bytes=Buffer.from([1,2,3,4]),store={data:{records:[]}},session={user:{id:'owner'}};
 let record={id:'cloud-note',user_id:'owner',assets:[{id:'cloud-asset'}]};
 const calls=[];
 const account={status:'signed_in',epoch:1,workspaceKey:'synthetic',store,session,async signedInRequest(path){
   calls.push(path);
   return path.startsWith('records/')?{record}:{bytes,type:'image/png'};
 }};
 const proxy=createServer((req,res)=>proxyAccountAsset({req,res,account,store,epoch:1,workspaceKey:'synthetic',assetID:'cloud-asset',recordID:'cloud-note'}).catch(error=>res.writeHead(error.status||500).end()));
 await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>{proxy.closeAllConnections();proxy.close(resolve);}));
 const url='http://127.0.0.1:'+proxy.address().port;
 const response=await fetch(url);
 assert.equal(response.status,200);
 assert.deepEqual(Buffer.from(await response.arrayBuffer()),bytes);
 record={...record,user_id:'another-owner'};
 assert.equal((await fetch(url)).status,404);
 record={...record,user_id:'owner',assets:[]};
 assert.equal((await fetch(url)).status,404);
 assert.deepEqual(calls,['records/cloud-note','assets/cloud-asset','records/cloud-note','records/cloud-note']);
 assert.deepEqual(store.data.records,[]);
});

test('a recent preview on this Mac answers without a service read, keeps conditional reads and survives a service outage',async t=>{
 const sharp=(await import('sharp')).default,original=await sharp({create:{width:1200,height:800,channels:3,background:'#778899'}}).png().toBuffer();
 const directory=mkdtempSync(join(tmpdir(),'tormie-mac-preview-cache-')),app=createApplication({config:configuration({TORMIE_DATA_DIR:directory}),startBackgroundWork:false}),service=createServer(app.handle);
 await new Promise(r=>service.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+service.address().port;
 const user=app.store.createUser('synthetic-preview-cache@example.invalid','synthetic-password'),login=app.store.issueSession(user.id);
 const uploaded=await fetch(origin+'/api/v1/assets',{method:'POST',headers:{Authorization:'Bearer '+login.token,'Content-Type':'image/png','Idempotency-Key':'synthetic-cached-image'},body:original});const asset=(await uploaded.json()).asset;
 const store={directory:mkdtempSync(join(tmpdir(),'tormie-mac-preview-store-')),data:{records:[{assets:[asset]}]}},session={user,expiresAt:new Date(Date.now()+60_000).toISOString()},calls=[];
 let outage=false,revoked=false;
 const account={status:'signed_in',epoch:1,workspaceKey:'synthetic',store,session,async verifySession(_epoch,force){
  if(Date.parse(session.expiresAt)<=Date.now())throw Object.assign(new Error('Expired'),{status:401});
  if(force&&revoked)throw Object.assign(new Error('Revoked'),{status:401,authenticationLost:true});
 },async signedInRequest(path,options){calls.push(path);if(outage)throw Object.assign(new Error('The service is unavailable.'),{status:503});return serviceRequest(origin,path,{...options,token:login.token,owner:user.id});}};
 const proxy=createServer((req,res)=>proxyAccountAsset({req,res,account,store,epoch:1,workspaceKey:'synthetic',assetID:asset.id,previewSize:480}).catch(error=>{if(!res.headersSent)res.writeHead(error.status||500).end();else res.destroy();}));
 await new Promise(r=>proxy.listen(0,'127.0.0.1',r));
 t.after(async()=>{proxy.closeAllConnections();service.closeAllConnections();await Promise.all([new Promise(r=>proxy.close(r)),new Promise(r=>service.close(r))]);await app.close();rmSync(directory,{recursive:true,force:true});rmSync(store.directory,{recursive:true,force:true});});
 const url='http://127.0.0.1:'+proxy.address().port,entryPath=join(store.directory,'asset-previews',asset.id+'-480.preview');
 const metadata=()=>{
  const data=readFileSync(entryPath),separator=data.indexOf(10);
  return {info:JSON.parse(data.subarray(0,separator).toString()),contents:data.subarray(separator)};
 };
 const expireEntry=()=>{const {info,contents}=metadata();writeFileSync(entryPath,Buffer.concat([Buffer.from(JSON.stringify({...info,checkedAt:Date.now()-2*60*60*1000})),contents]));};
 const first=await fetch(url);assert.equal(first.status,200);const bytes=Buffer.from(await first.arrayBuffer());assert.equal((await sharp(bytes).metadata()).width,480);assert.deepEqual(calls,['assets/'+asset.id+'/preview?size=480']);
 // Inside its hour the stored copy answers, so no service read competes with the notes list.
 const second=await fetch(url);assert.equal(second.status,200);assert.deepEqual(Buffer.from(await second.arrayBuffer()),bytes);assert.equal(calls.length,1);
 // A page that still holds these exact bytes keeps its conditional read.
 const conditional=await fetch(url,{headers:{'If-None-Match':first.headers.get('etag')}});assert.equal(conditional.status,304);assert.equal(calls.length,1);
 // A service outage keeps an already confirmed preview readable, and a fresh copy never asks the service at all.
 outage=true;const offline=await fetch(url);assert.equal(offline.status,200);assert.deepEqual(Buffer.from(await offline.arrayBuffer()),bytes);assert.equal(calls.length,1);
 // After its hour the service confirms the stored bytes and no body crosses the network.
 outage=false;expireEntry();
 const stale=await fetch(url);assert.equal(stale.status,200);assert.deepEqual(Buffer.from(await stale.arrayBuffer()),bytes);assert.equal(calls.length,2);
 assert.ok(Date.now()-metadata().info.checkedAt<60*60*1000,'the confirmation refreshes the stored hour');
 // An expired copy still reads while the service cannot be reached.
 outage=true;expireEntry();
 const unreachable=await fetch(url);assert.equal(unreachable.status,200);assert.deepEqual(Buffer.from(await unreachable.arrayBuffer()),bytes);assert.equal(calls.length,3);
 outage=false;await (await fetch(url)).arrayBuffer();
 session.verifiedAt=new Date(Date.now()-11_000).toISOString();
 revoked=true;
 assert.equal((await fetch(url)).status,401);
 revoked=false;session.expiresAt=new Date(0).toISOString();
 assert.equal((await fetch(url)).status,401);
});

test('one exact note version is confirmed once for every preview it shows, and never for an asset it does not hold',async t=>{
 const bytes=Buffer.from([1,2,3,4]),store={directory:mkdtempSync(join(tmpdir(),'tormie-mac-verify-')),data:{records:[]}},session={user:{id:'owner'}};
 const record={id:'cloud-note',user_id:'owner',version:2,assets:[{id:'asset-a'},{id:'asset-b'}]},calls=[];
 const account={status:'signed_in',epoch:1,workspaceKey:'synthetic',store,session,async signedInRequest(path){calls.push(path);return path.startsWith('records/')?{record}:{bytes,type:'image/png'};}};
 const proxy=createServer((req,res)=>{const query=new URL(req.url,'http://localhost').searchParams;proxyAccountAsset({req,res,account,store:account.store,epoch:1,workspaceKey:'synthetic',assetID:query.get('asset'),recordID:'cloud-note',recordVersion:Number(query.get('version')),previewSize:480}).catch(error=>{if(!res.headersSent)res.writeHead(error.status||500).end();else res.destroy();});});
 await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve));
 t.after(()=>{rmSync(store.directory,{recursive:true,force:true});return new Promise(resolve=>{proxy.closeAllConnections();proxy.close(resolve);});});
 const url='http://127.0.0.1:'+proxy.address().port;
 const read=async(asset,version)=>{const response=await fetch(url+'?asset='+asset+'&version='+version);await response.arrayBuffer();return response.status;};
 assert.equal(await read('asset-a',2),200);
 assert.equal(await read('asset-b',2),200);
 assert.equal(await read('asset-a',2),200);
 // An asset this version does not hold, and a version this note never reached, still ask the service.
 assert.equal(await read('asset-c',2),404);
 assert.equal(await read('asset-a',3),404);
 assert.deepEqual(calls.filter(path=>path.startsWith('records/')),['records/cloud-note/versions/2','records/cloud-note/versions/2','records/cloud-note/versions/3']);
 // Another account's desk never reuses this confirmation.
 const other={directory:mkdtempSync(join(tmpdir(),'tormie-mac-verify-other-')),data:{records:[]}};
 t.after(()=>rmSync(other.directory,{recursive:true,force:true}));
 account.store=other;
 assert.equal(await read('asset-a',2),200);
 assert.deepEqual(calls.filter(path=>path.startsWith('records/')),['records/cloud-note/versions/2','records/cloud-note/versions/2','records/cloud-note/versions/3','records/cloud-note/versions/2']);
});
