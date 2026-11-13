import test from 'node:test';
import assert from 'node:assert/strict';
import {hostCapabilityPublication} from '../host-capability-publication.mjs';

test('host catalog publishes only local MCP names and hashes, with stable monotonically changing revisions',()=>{
 const local={id:'local-service',name:'Synthetic local service',kind:'mcp',location:'local',url:'http://127.0.0.1:9/private',authType:'bearer',status:'connected',tools:[{name:'lookup',schemaHash:'a'.repeat(64),inputSchema:{secret:'never publish'},description:'private description'}]};
 const store={data:{capabilityLibrary:{connections:[local,{...local,id:'account',accountOwned:true},{...local,id:'remote',location:'remote'},{...local,id:'workspace-files',kind:'workspace'}]}}};
 const first=hostCapabilityPublication(store);assert.equal(first.revision,1);assert.equal(first.connections.length,1);assert.deepEqual(Object.keys(first.connections[0].tools[0]).sort(),['name','requiresConfirmation','schemaHash']);assert.doesNotMatch(JSON.stringify(first),/private|127\.0|bearer|inputSchema|description|secret/);
 assert.deepEqual(hostCapabilityPublication(store),first);local.tools[0].schemaHash='b'.repeat(64);assert.equal(hostCapabilityPublication(store).revision,2);
});
test('catalog names cannot publish paths or credentials and unsupported tool names are omitted',()=>{
 const store={data:{capabilityLibrary:{connections:[{id:'local',name:'secret',kind:'mcp',location:'local',status:'connected',tools:[{name:'../bad',schemaHash:'a'.repeat(64)},{name:'safe',schemaHash:'b'.repeat(64)}]}]}}};
 const result=hostCapabilityPublication(store,{displayName:()=>'/private/path: token=x'});assert.equal(result.connections[0].name.includes('/'),false);assert.equal(result.connections[0].tools.length,1);
});
