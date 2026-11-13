import {mkdirSync,copyFileSync,readFileSync,writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {dirname,join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
export function packageScenes(destination){
 const require=createRequire(import.meta.url),root=resolve(dirname(require.resolve('three')),'..');
 const pkg=JSON.parse(readFileSync(join(root,'package.json'),'utf8'));
 if(pkg.version!=='0.187.0')throw new Error('The reviewed Three.js version is required.');
 mkdirSync(destination,{recursive:true});
 for(const name of ['three.module.js','three.core.js'])copyFileSync(join(root,'build',name),join(destination,name.replace('.js','.mjs')));
 writeFileSync(join(destination,'three.module.mjs'),readFileSync(join(destination,'three.module.mjs'),'utf8').replaceAll('./three.core.js','./three.core.mjs'));
 copyFileSync(join(root,'LICENSE'),join(destination,'LICENSE'));
 return pkg.version;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)console.log(packageScenes(resolve(process.argv[2])));
