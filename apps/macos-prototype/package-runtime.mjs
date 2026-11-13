import {copyFileSync,mkdirSync,readFileSync,existsSync,chmodSync,realpathSync} from 'node:fs';
import {join,dirname,resolve} from 'node:path';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';

export function runtimeManifest({service,version='0.2.0',build='2'}={}){
 if(service&&!/^https:\/\/[^/\s]+(?::\d+)?\/?$/.test(service)&&!/^http:\/\/127\.0\.0\.1:\d+$/.test(service))throw new Error('Choose a valid service origin.');
 return {node:'runtime/node',pi:'',...(service?{service}:{}),version,build};
}
export function validateRuntimeLibraries(lines){
 for(const row of lines){const library=row.trim().split(' ')[0];if(!library)continue;if(!library.startsWith('/usr/lib/')&&!library.startsWith('/System/Library/'))throw new Error('The Node runtime must be self-contained; external library: '+library);}
}
export function packageNodeRuntime(destination,{executable=process.execPath}={}){
 const source=realpathSync(executable),version=execFileSync(source,['--version'],{encoding:'utf8'}).trim();
 if(!/^v(?:2[2-9]|[3-9]\d)\./.test(version))throw new Error('Node 22 or later is required.');
 if(process.platform==='darwin')validateRuntimeLibraries(execFileSync('otool',['-L',source],{encoding:'utf8'}).split('\n').slice(1));
 const license=resolve(dirname(source),'../LICENSE');if(!existsSync(license)||readFileSync(license).length<100)throw new Error('The Node distribution LICENSE is required.');
 mkdirSync(destination,{recursive:true});copyFileSync(source,join(destination,'node'));chmodSync(join(destination,'node'),0o755);copyFileSync(license,join(destination,'LICENSE'));
 const installed=execFileSync(join(destination,'node'),['--version'],{encoding:'utf8',env:{PATH:'/usr/bin:/bin'}}).trim();
 if(installed!==version)throw new Error('The bundled runtime could not be verified.');
 return {version,architecture:process.arch};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)console.log(JSON.stringify(packageNodeRuntime(resolve(process.argv[2]))));
