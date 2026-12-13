import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,copyFileSync,rmSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';

test('the Mac packaging stage carries executable connection setup and tool alias modules',async t=>{
 const artifact=mkdtempSync(join(tmpdir(),'tormie-mac-capability-package-'));t.after(()=>rmSync(artifact,{recursive:true,force:true}));
 const contents=join(artifact,'Tormie.app','Contents'),runtime=join(contents,'Resources','prototype'),shared=join(contents,'packages','capabilities');
 mkdirSync(runtime,{recursive:true});
 // Exercise the same packaging command consumed by build.sh, then load its
 // actual Mac consumer from the installed app layout without repository paths.
 execFileSync(process.execPath,[fileURLToPath(new URL('../package-shared-capabilities.mjs',import.meta.url)),shared]);
 copyFileSync(new URL('../connection-management.mjs',import.meta.url),join(runtime,'connection-management.mjs'));
 const packaged=await import(pathToFileURL(join(runtime,'connection-management.mjs')).href);
 const connection=packaged.connectionManagementConnection({connectionManagement:true,accountManifest:{mode:'custom'}});
 assert.deepEqual(connection.tools.map(tool=>tool.name),['tormie_connections_catalog','tormie_connections_list','tormie_connection_propose','tormie_connection_status']);
 assert.ok(connection.tools.every(tool=>/^[a-f0-9]{64}$/.test(tool.schemaHash)));
 assert.equal(packaged.connectionManagementConnection({connectionManagement:true,accountManifest:{mode:'none'}}),null);
 const {operation}=await import(pathToFileURL(join(shared,'action-operation.mjs')).href);
 assert.deepEqual(operation({agent_id:'test'},{tool:'lookup',connection_id:'mcp',generation:1,schema_hash:'a',arguments:{}},{external:true}).choices,['once','task','always']);
 const {capabilityToolAlias}=await import(pathToFileURL(join(shared,'tool-alias.mjs')).href);
 assert.match(capabilityToolAlias('synthetic-connection','echo'),/^t_echo_[a-f0-9]{40}$/);
});
