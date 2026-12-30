import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import WebSocket,{WebSocketServer} from 'ws';
import {installCaptionProxy} from '../caption-proxy.mjs';

async function fixture(t){
  const upstreamHTTP=createServer(),upstream=new WebSocketServer({server:upstreamHTTP});
  await new Promise(resolve=>upstreamHTTP.listen(0,'127.0.0.1',resolve));
  const received=[],headers=[],sockets=[];
  upstream.on('connection',(socket,request)=>{sockets.push(socket);headers.push(request.headers);socket.on('message',(data,binary)=>received.push({bytes:[...data],binary}));socket.send(JSON.stringify({type:'ready'}));});
  const server=createServer();await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  const account={status:'signed_in',session:{token:'synthetic-session-token',user:{id:'10000000-0000-4000-8000-000000000001'},expiresAt:new Date(Date.now()+86400000).toISOString()},store:{},epoch:1,workspaceKey:'synthetic-workspace-a',controller:new AbortController(),origin:'http://127.0.0.1:'+upstreamHTTP.address().port,verifySession:async()=>{}};
  const bridge=installCaptionProxy({server,account,getOrigin:()=>origin,cookie:'synthetic-cookie'});
  const target=new URL('/api/live-captions',origin);target.protocol='ws:';for(const [key,value] of Object.entries({owner:account.session.user.id,workspace:account.workspaceKey,epoch:'1',client:'20000000-0000-4000-8000-000000000001',attempt:'1'}))target.searchParams.set(key,value);
  const clients=[];
  const connect=(url=target,extra={})=>{const socket=new WebSocket(url,{headers:{Origin:origin,Cookie:'tormie_proto=synthetic-cookie',...extra}});clients.push(socket);return socket;};
  t.after(async()=>{bridge.close();for(const socket of [...clients,...sockets])socket.terminate();await new Promise(resolve=>upstream.close(resolve));await Promise.all([new Promise(resolve=>server.close(resolve)),new Promise(resolve=>upstreamHTTP.close(resolve))]);});
  return {account,origin,target,connect,received,headers,sockets};
}
const rejected=socket=>new Promise((resolve,reject)=>{socket.once('unexpected-response',(_,response)=>{response.resume();resolve(response.statusCode);});socket.once('open',()=>reject(new Error('Unexpected authorized connection')));socket.once('error',()=>{});});

test('native caption proxy preserves bounded PCM and fixed bearer headers, and closes on account revocation',async t=>{
  const f=await fixture(t),socket=f.connect();const [message]=await once(socket,'message');assert.equal(JSON.parse(message).type,'ready');
  assert.equal(f.headers[0].authorization,'Bearer synthetic-session-token');assert.equal(f.headers[0]['x-tormie-user-id'],f.account.session.user.id);
  socket.send(Buffer.from([0,1,255,127]));socket.send(JSON.stringify({type:'finish'}));
  for(let i=0;i<50&&f.received.length<2;i++)await new Promise(resolve=>setTimeout(resolve,10));
  assert.deepEqual(f.received,[{bytes:[0,1,255,127],binary:true},{bytes:[...Buffer.from('{"type":"finish"}')],binary:false}]);
  const closed=once(socket,'close');f.account.controller.abort();await closed;
});

test('native caption proxy rejects cookie, Origin, owner, epoch, duplicate query and unknown authority',async t=>{
  const f=await fixture(t);
  assert.equal(await rejected(f.connect(f.target,{Cookie:''})),403);
  assert.equal(await rejected(f.connect(f.target,{Origin:'https://synthetic-other.invalid'})),403);
  for(const [key,value]of [['owner','10000000-0000-4000-8000-000000000002'],['epoch','0'],['workspace','synthetic-workspace-b']]){const url=new URL(f.target);url.searchParams.set(key,value);assert.equal(await rejected(f.connect(url)),409);}
  const duplicate=new URL(f.target);duplicate.searchParams.append('owner',f.account.session.user.id);assert.equal(await rejected(f.connect(duplicate)),401);
  const authority=new URL(f.target);authority.searchParams.set('token','synthetic-untrusted');assert.equal(await rejected(f.connect(authority)),401);
  assert.equal(f.headers.length,0);
});

test('native caption proof cannot open a late stream after ownership changes',async t=>{
  const f=await fixture(t);let release,entered;const gate=new Promise(resolve=>entered=resolve);f.account.verifySession=async()=>{entered();await new Promise(resolve=>release=resolve);};
  const result=rejected(f.connect());await gate;f.account.epoch++;f.account.controller.abort();release();assert.equal(await result,409);assert.equal(f.headers.length,0);
});

test('native caption proxy terminates malformed or oversized audio without forwarding it',async t=>{
  const f=await fixture(t);for(const payload of [Buffer.from([1]),Buffer.alloc(12802),'{"type":"arbitrary_tool"}']){const socket=f.connect();await once(socket,'message');const closed=once(socket,'close');socket.send(payload);await closed;}
  assert.deepEqual(f.received,[]);
});

test('live calls wait for the Mac bridge, carry both PCM directions and close on workspace change',async t=>{
  const f=await fixture(t);
  const target=new URL(f.target);target.pathname='/api/live-call';
  assert.equal(await rejected(f.connect(target)),401);
  target.searchParams.delete('client');target.searchParams.delete('attempt');
  const socket=f.connect(target);
  const events=[];
  socket.on('message',(data,binary)=>events.push(binary?data:JSON.parse(data)));
  const waitFor=async predicate=>{
    for(let i=0;i<100&&!predicate();i++)await new Promise(resolve=>setTimeout(resolve,10));
    assert.ok(predicate());
  };
  await waitFor(()=>events.length===2);
  assert.equal(events[0].type,'connected');
  assert.equal(f.headers[0]['x-tormie-caption-client'],undefined);
  assert.equal(f.headers[0]['x-tormie-user-id'],f.account.session.user.id);
  socket.send(JSON.stringify({type:'start',disclosure:'openai-live-v1',conversation_id:'20000000-0000-4000-8000-000000000001',voice:'marin',patience:'medium',keep:false,recent:false}));
  const audio=Buffer.alloc(1920,123);
  socket.send(audio);
  f.sockets[0].send(audio);
  await waitFor(()=>events.length===3 && f.received.length===2);
  assert.deepEqual(events[2],audio);
  assert.deepEqual(f.received[1].bytes,[...audio]);
  const closed=once(socket,'close');
  f.account.controller.abort();
  await closed;
});
