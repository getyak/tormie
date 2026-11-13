import test from 'node:test';import assert from 'node:assert/strict';import {clientAddress} from '../../server/client-address.mjs';
const request=(peer,ip)=>({socket:{remoteAddress:peer},headers:{'cf-connecting-ip':ip,'x-forwarded-for':'198.51.100.99'}});
test('forwarded client identity is opt-in and limited to the loopback connector',()=>{
 assert.equal(clientAddress(request('127.0.0.1','203.0.113.2')),'127.0.0.1');
 assert.equal(clientAddress(request('198.51.100.5','203.0.113.2'),true),'198.51.100.5');
 assert.equal(clientAddress(request('::ffff:127.0.0.1','203.0.113.2'),true),'203.0.113.2');
 assert.equal(clientAddress(request('127.0.0.1','2001:db8::1'),true),'2001:db8::1');
});
test('each valid edge client has its own rate bucket; missing or ambiguous headers cannot select a bucket',()=>{
 assert.notEqual(clientAddress(request('127.0.0.1','203.0.113.2'),true),clientAddress(request('127.0.0.1','203.0.113.3'),true));
 for(const value of [undefined,['203.0.113.2'],'203.0.113.2, 203.0.113.3',' 203.0.113.2','example.com',''])assert.equal(clientAddress(request('127.0.0.1',value),true),'127.0.0.1');
});
