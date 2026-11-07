import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { connectionNetwork } from '../../server/connections-network.mjs';

const publicDNS=async()=>[{address:'8.8.8.8',family:4}];
test('public hostnames with any private DNS answer are rejected before fetching',async()=>{
 let requests=0;
 const network=connectionNetwork({test_network:{lookup:async()=>[{address:'8.8.8.8',family:4},{address:'127.0.0.1',family:4}]}},async()=>{requests++;return new Response('{}');});
 await assert.rejects(network.fetch('https://synthetic.example/mcp'),error=>error.code==='unsafe_connection_url');assert.equal(requests,0);
});
test('all redirect responses fail closed without following another endpoint',async()=>{
 let requests=0;const network=connectionNetwork({test_network:{lookup:publicDNS}},async()=>{requests++;return new Response(null,{status:302,headers:{location:'http://169.254.169.254/latest'}});});
 await assert.rejects(network.fetch('https://synthetic.example/mcp'),error=>error.code==='connection_redirect_denied');assert.equal(requests,1);
});
test('oversized streamed responses are bounded even without a content-length',async()=>{
 const network=connectionNetwork({test_network:{lookup:publicDNS}},async()=>new Response(new ReadableStream({start(controller){controller.enqueue(new Uint8Array(1024*1024));controller.enqueue(new Uint8Array(1));controller.close();}})));
 const response=await network.fetch('https://synthetic.example/mcp');await assert.rejects(response.text());
});
test('loopback override and custom transports cannot be enabled in a regular service process',()=>{
 const script="import {connectionNetwork} from './server/connections-network.mjs'; connectionNetwork({test_network:{allow_loopback:true}});";
 const env={...process.env};delete env.NODE_TEST_CONTEXT;
 const result=spawnSync(process.execPath,['--input-type=module','-e',script],{env,encoding:'utf8'});assert.notEqual(result.status,0);assert.match(result.stderr,/test-only/);
});
test('the normal injected global fetch still uses the production DNS-pinned transport',()=>{
 const script="import {connectionNetwork} from './server/connections-network.mjs'; connectionNetwork({},fetch);";const env={...process.env};delete env.NODE_TEST_CONTEXT;
 const result=spawnSync(process.execPath,['--input-type=module','-e',script],{env,encoding:'utf8'});assert.equal(result.status,0,result.stderr);
});
test('response byte budget aborts the real HTTP stream',async t=>{
 const server=createServer((_request,response)=>{response.writeHead(200,{'content-type':'application/json'});response.write('x'.repeat(1024*1024));response.end('x');});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>{server.closeAllConnections();return new Promise(resolve=>server.close(resolve));});
 const network=connectionNetwork({test_network:{allow_loopback:true}});const response=await network.fetch(`http://127.0.0.1:${server.address().port}/mcp`);await assert.rejects(response.text());
});
test('nonstandard remote status rejects the connection without crashing the shared service',()=>{
 const script=`import assert from 'node:assert/strict';
 import {createServer} from 'node:http';
 import {connectionNetwork} from './server/connections-network.mjs';
 const server=createServer((_request,response)=>response.writeHead(600).end('synthetic invalid status'));
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try { await assert.rejects(connectionNetwork({test_network:{allow_loopback:true}}).fetch('http://127.0.0.1:'+server.address().port+'/mcp')); }
 finally {server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}`;
 const result=spawnSync(process.execPath,['--input-type=module','-e',script],{env:{...process.env,NODE_TEST_CONTEXT:'child-v8'},encoding:'utf8',timeout:10000});
 assert.equal(result.status,0,result.stderr);
});


test('operator-managed private transport is restricted to the exact loopback endpoint',async t=>{
 const server=createServer((_request,response)=>response.end('safe'));await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>{server.closeAllConnections();return new Promise(r=>server.close(r));});
 const endpoint=`http://127.0.0.1:${server.address().port}/mcp`;const network=connectionNetwork({managed_endpoint:endpoint});assert.equal(await (await network.fetch(endpoint)).text(),'safe');
 for(const url of [endpoint+'?other=1',endpoint+'/oauth',endpoint.replace('/mcp','/.well-known/oauth-protected-resource'),'http://127.0.0.1:9/mcp','http://169.254.169.254/latest','https://public.example/mcp'])await assert.rejects(network.fetch(url),e=>e.code==='unsafe_connection_url');
 assert.throws(()=>connectionNetwork({managed_endpoint:'http://10.0.0.1/mcp'}));
 await assert.rejects(connectionNetwork().fetch(endpoint),e=>e.code==='unsafe_connection_url');
});
