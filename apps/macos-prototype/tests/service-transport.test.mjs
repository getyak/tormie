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
