import { createRequire } from 'node:module';
import { dirname, join, resolve, relative, isAbsolute } from 'node:path';
import { existsSync, readFileSync, mkdirSync, cpSync, realpathSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

export function packageConnectionRuntime(destination) {
 const project=resolve(dirname(fileURLToPath(import.meta.url)),'../..'),modules=realpathSync(join(project,'node_modules'));
 const visited=new Set();
 function locate(name,from) {
  const request=createRequire(join(from,'package.json'));let directory;
  try{directory=dirname(request.resolve(name));}catch{
   const path=(request.resolve.paths(name)||[]).map(base=>join(base,name,'package.json')).find(existsSync);
   if(!path)throw new Error('A required service dependency is missing: '+name);directory=dirname(path);
  }
  while(directory!==dirname(directory)){
   const path=join(directory,'package.json');if(existsSync(path)&&JSON.parse(readFileSync(path,'utf8')).name===name)return realpathSync(directory);directory=dirname(directory);
  }
  throw new Error('A service dependency could not be resolved: '+name);
 }
 function copy(name,from) {
  const source=locate(name,from);if(visited.has(source))return;visited.add(source);
  const path=relative(modules,source);if(path.startsWith('..')||isAbsolute(path))throw new Error('Service dependencies must come from this project.');
  const target=join(destination,path);mkdirSync(dirname(target),{recursive:true});
  cpSync(source,target,{recursive:true,filter:path=>path===source||!['node_modules','.git','test','tests'].includes(path.split('/').at(-1))});
  const pkg=JSON.parse(readFileSync(join(source,'package.json'),'utf8'));
  for(const dependency of Object.keys(pkg.dependencies||{}))copy(dependency,source);
 }
 copy('@modelcontextprotocol/sdk',project);copy('ws',project);return {packages:visited.size};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){if(!process.argv[2])throw new Error('Choose a dependency output folder.');process.stdout.write(JSON.stringify(packageConnectionRuntime(resolve(process.argv[2])))+'\n');}
