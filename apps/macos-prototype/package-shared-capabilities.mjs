import {mkdirSync,copyFileSync,cpSync} from 'node:fs';
import {join} from 'node:path';

const destination=process.argv[2];
if(!destination)throw new Error('Provide the bundled shared-capability directory.');
mkdirSync(destination,{recursive:true});
for(const name of ['context-history.mjs','agent-harness.mjs','action-operation.mjs','tool-alias.mjs','connection-management.mjs','connection-recovery.mjs','source-citation-instructions.mjs']){
 copyFileSync(new URL('../../packages/capabilities/'+name,import.meta.url),join(destination,name));
}
cpSync(new URL('../../packages/capabilities/harness',import.meta.url),join(destination,'harness'),{recursive:true});
