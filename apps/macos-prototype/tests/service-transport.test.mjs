import test from 'node:test';import assert from 'node:assert/strict';import http from 'node:http';import {serviceRequest} from '../service-transport.mjs';
test('transport uploads byte-exact bounded originals with canonical identity and no redirects',async t=>{
 const original=Buffer.from([0,255,10,34]);let received;
 const server=http.createServer(async(req,res)=>{const chunks=[];for await(const chunk of req)chunks.push(chunk);received={bytes:Buffer.concat(chunks),headers:req.headers};res.setHeader('Content-Type','application/json');res.end('{"asset":{"id":"synthetic"}}');});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>server.close());const origin='http://127.0.0.1:'+server.address().port;
 await serviceRequest(origin,'assets',{method:'POST',body:original,token:'synthetic-token',owner:'synthetic-owner',filename:'original.png',contentType:'image/png'});
 assert.deepEqual(received.bytes,original);assert.equal(received.headers['content-type'],'image/png');assert.equal(received.headers['x-filename'],'original.png');assert.equal(received.headers['x-tormie-user-id'],'synthetic-owner');
 for(const path of ['records/../tokens','records/%2e%2e/tokens','https://evil.test/x'])await assert.rejects(serviceRequest(origin,path));
});
test('failed transcription retains only safe saved-asset metadata for recovery',async t=>{
 const id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',owner='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';const server=http.createServer((req,res)=>{res.writeHead(502,{'Content-Type':'application/json'});res.end(JSON.stringify({error:{code:'transcription_failed',message:'private provider detail'},asset:{id,user_id:owner,filename:'synthetic.webm',mime_type:'audio/webm',sha256:'a'.repeat(64),byte_size:4,path:'/private/original',secret:'never-forward'}}));});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>server.close());
 await assert.rejects(serviceRequest('http://127.0.0.1:'+server.address().port,'voice/transcribe',{method:'POST',body:Buffer.from([1,2,3,4]),owner,contentType:'audio/webm'}),error=>{assert.equal(error.code,'transcription_failed');assert.equal(error.asset.id,id);assert.equal(error.asset.path,undefined);assert.equal(error.asset.secret,undefined);assert.ok(!error.message.includes('private provider'));return true;});
});

test('privacy rejection exposes the safe concrete cause and confirmed response, never raw error text', async t => {
 const server=http.createServer((req,res)=>{res.writeHead(403,{'Content-Type':'application/json'});res.end(JSON.stringify({error:{code:'ai_consent_required',message:'PRIVATE_PROVIDER_SECRET do not reflect'}}));});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>server.close());
 await assert.rejects(serviceRequest('http://127.0.0.1:'+server.address().port,'messages',{method:'POST',body:{request_ai:true}}),error=>{
  assert.equal(error.status,403);assert.equal(error.code,'ai_consent_required');assert.equal(error.responseReceived,true);
  assert.match(error.message,/AI processing is off/);assert.match(error.message,/Privacy/);assert.ok(!error.message.includes('PRIVATE_PROVIDER_SECRET'));return true;
 });
});

test('only a confirmed client-error response proves rejection; truncated responses and server failures remain uncertain',async()=>{
 const {requestFailure}=await import('../service-transport.mjs');
 for(const error of [{status:413,code:'too_large'},{status:500,code:'internal_error',responseReceived:true},{status:408,code:'request_timeout',responseReceived:true}])assert.equal(requestFailure(error).kind,'uncertain');
 assert.equal(requestFailure({status:403,code:'ai_consent_required',responseReceived:true}).kind,'rejected');
 assert.equal(typeof requestFailure({status:403,code:'constructor',responseReceived:true}).message,'string');
 assert.ok(!requestFailure({code:'SECRET_TOKEN <script>'}).message.includes('SECRET_TOKEN'));
});

test('the Mac receives a compressed prefix before the final receipt is available',async t=>{
 const {RunEvents}=await import('../../../server/run-events.mjs');
 const feed=new RunEvents(),run={id:'example',status:'running',partial_text:'雪'};
 const server=http.createServer((req,res)=>feed.stream(run.id,res,()=>({run,message:run.status==='complete'?{text:'止'.repeat(20000)}:undefined})));
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>{feed.close();server.close();});
 const {stream}=await serviceRequest('http://127.0.0.1:'+server.address().port,'runs/example/events',{events:true,signal:AbortSignal.timeout(5000)});
 const reader=stream[Symbol.asyncIterator]();
 const initial=await reader.next();
 assert.match(initial.value.toString(),/雪/);
 run.status='complete';feed.changed(run.id);
 const chunks=[];
 for await(const chunk of reader)chunks.push(chunk);
 assert.equal(JSON.parse(Buffer.concat(chunks).toString().slice(6)).message.text.length,20000);
});

test('only a stalled authenticated privacy read uses a fresh socket and a denial wins',async t=>{
 let reads=0,writes=0;
 const server=http.createServer((req,res)=>{
   if(req.method==='POST'){writes++;res.end('{}');return;}
   if(++reads===1)return;
   res.writeHead(403,{'Content-Type':'application/json'}).end('{"error":{"code":"ai_consent_required"}}');
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>{server.closeAllConnections();server.close();});
 const origin='http://127.0.0.1:'+server.address().port;
 const options={token:'synthetic',owner:'synthetic',signal:AbortSignal.timeout(6000)};
 await assert.rejects(serviceRequest(origin,'privacy',options),{status:403});
 assert.equal(reads,2);
 await serviceRequest(origin,'privacy',{...options,method:'POST',body:{synthetic:true}});
 assert.equal(writes,1);
});

test('a stalled remote authorization check can use a fresh socket but dispatch never races',async t=>{
 let checks=0,calls=0;
 const server=http.createServer((req,res)=>{
  req.resume();
  if(req.url.endsWith('/check')){if(++checks===1)return;res.end('{"valid":true}');return;}
  calls++;setTimeout(()=>res.end('{}'),900);
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>{server.closeAllConnections();server.close()});
 const origin='http://127.0.0.1:'+server.address().port;
 const options={method:'POST',owner:'test',token:'test',body:{lease_id:'lease',runtime_id:'runtime'},signal:AbortSignal.timeout(6000)};
 const prefix='agent-hosts/a1/chats/b2/tools/';
 assert.equal((await serviceRequest(origin,prefix+'check',options)).valid,true);
 assert.equal(checks,2);
 await serviceRequest(origin,prefix+'call',options);
 assert.equal(calls,1);
});

test('a reset lease socket uses one fresh check and honors an explicit denial',async t=>{
 let checks=0;
 const server=http.createServer((req,res)=>{
  req.resume();
  if(++checks===1)return req.socket.destroy();
  res.writeHead(403,{'Content-Type':'application/json'});res.end('{"error":{"code":"denied"}}');
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>{server.closeAllConnections();server.close()});
 const origin='http://127.0.0.1:'+server.address().port;
 const check=()=>serviceRequest(origin,'agent-hosts/a1/chats/b2/tools/check',{method:'POST',owner:'test',token:'test',body:{lease_id:'lease',runtime_id:'runtime'}});
 await assert.rejects(check(),{status:403});
 assert.equal(checks,2);
 await assert.rejects(check(),{status:403});
 assert.equal(checks,3);
});

test('reminder cards are advertised only for interactive chat messages',async t=>{
 const advertised=[];
 const server=http.createServer((req,res)=>{
  advertised.push(req.headers['x-tormie-reminder-cards']);
  res.writeHead(200,{'Content-Type':'application/json'});res.end('{}');
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>server.close());
 for(const [path,chatTools] of [['messages',true],['messages',false],['messages/message-only',true]]){
  await serviceRequest('http://127.0.0.1:'+server.address().port,path,{method:'POST',body:{},chatTools});
 }
 assert.deepEqual(advertised,['1',undefined,undefined]);
});
