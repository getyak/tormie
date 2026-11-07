import test from 'node:test';
import assert from 'node:assert/strict';
import { configuration } from '../../server/config.mjs';

test('operator-managed MCP requires both a bounded token and an exact credential-free loopback URL',()=>{
 assert.equal(configuration({}).managed_mcp,null);
 const value=configuration({TORMIE_MANAGED_MCP_URL:'http://127.0.0.1:4184/mcp',TORMIE_MANAGED_MCP_TOKEN:'synthetic-gateway-key-123456'});assert.deepEqual(value.managed_mcp,{url:'http://127.0.0.1:4184/mcp',token:'synthetic-gateway-key-123456'});
 for(const overrides of [{TORMIE_MANAGED_MCP_TOKEN:''},{TORMIE_MANAGED_MCP_URL:''},{TORMIE_MANAGED_MCP_TOKEN:'short'},{TORMIE_MANAGED_MCP_URL:'http://localhost:4184/mcp'},{TORMIE_MANAGED_MCP_URL:'http://10.0.0.1/mcp'},{TORMIE_MANAGED_MCP_URL:'http://user:pass@127.0.0.1:4184/mcp'},{TORMIE_MANAGED_MCP_URL:'http://127.0.0.1:4184/mcp?key=secret'}])assert.throws(()=>configuration({TORMIE_MANAGED_MCP_URL:'http://127.0.0.1:4184/mcp',TORMIE_MANAGED_MCP_TOKEN:'synthetic-gateway-key-123456',...overrides}),/TORMIE_MANAGED_MCP/);
});
