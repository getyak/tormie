import {mkdirSync,copyFileSync} from 'node:fs';
import {join} from 'node:path';

const destination=process.argv[2];
if(!destination)throw new Error('Provide the bundled shared-capability directory.');
mkdirSync(destination,{recursive:true});
for(const name of ['tool-alias.mjs','connection-management.mjs']){
 copyFileSync(new URL('../../packages/capabilities/'+name,import.meta.url),join(destination,name));
}
