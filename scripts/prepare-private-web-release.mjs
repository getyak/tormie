import {pluginFiles} from '../apps/web/plugin-art.mjs';
import {cp,readdir,readFile,writeFile,lstat,mkdir,chmod} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const agentPortraitPath=/^apps\/website\/public\/assets\/agents\/(pi|codex|claude)\.png$/;
const pluginRoutes=new Map(pluginFiles.map(key=>['apps/ios/Resources/ConnectApps/'+key+'.png','/assets/plugins/'+key+'.png']));
const publicPath=path=>pluginRoutes.has(path)||agentPortraitPath.test(path)||path==='design/assets/tormie/opening.webp'||path==='apps/web/desktop-assets.json'||path==='apps/web/film-covers.webp'||/^apps\/web\/[a-z\d-]+\.(mjs|js|css|html)$/.test(path)||/^design\/workspace(?:-[a-z-]+)?\.css$/.test(path)||/^design\/tokens\.css$/.test(path)||/^design\/assets\/tormie\/(app-icon|idle|wave|listening|thinking|saved|rest|photo|scan-seal)\.png$/.test(path)||/^design\/fonts\/(TormieBook-Regular\.woff2|TormieLetter-Regular\.woff2|TormieCursive-Regular\.woff2|Noto-OFL\.txt|WenKai-OFL\.txt|Caveat-OFL\.txt)$/.test(path)||/^\.web-vendor\/(markdown-it|vditor)\/(?:[a-zA-Z_\d.-]+\/)*[a-zA-Z_\d.-]+$/.test(path);
async function files(root,prefix=''){const found=[];for(const item of await readdir(join(root,prefix),{withFileTypes:true})){const path=prefix?prefix+'/'+item.name:item.name;if(item.isDirectory())found.push(...await files(root,path));else if(item.isFile())found.push(path);else throw new Error('Payloads must contain regular public files.');}return found.sort();}
async function backend(root){let list=[];try{list=await files(join(root,'server'));}catch(error){if(error.code!=='ENOENT')throw error;}return Object.fromEntries(await Promise.all(list.map(async path=>[path,hash(await readFile(join(root,'server',path)))])));}
async function regularWritePath(root,path){
 const parts=path.split('/');let cursor=root;
 for(let index=0;index<parts.length;index++){cursor=join(cursor,parts[index]);let item;try{item=await lstat(cursor);}catch(error){if(error.code==='ENOENT')return;throw error;}if(item.isSymbolicLink())throw new Error('Overlay write paths must not contain symbolic links.');if(index<parts.length-1?!item.isDirectory():!item.isFile())throw new Error('Overlay write paths must be regular files within directories.');}
}
/** Build a candidate from the actual resident release. Never activate or read its data. */
export async function preparePrivateWebRelease({resident,payload,destination,expectedServeHash}){
 resident=resolve(resident);payload=resolve(payload);destination=resolve(destination);
 if(destination===resident||destination.startsWith(resident+'/')||resident.startsWith(destination+'/'))throw new Error('The candidate must be a separate sibling release.');
 if(!(await lstat(resident)).isDirectory()||!(await lstat(payload)).isDirectory())throw new Error('Resident and payload roots must be regular directories, not symlinks.');
 try{if((await lstat(join(resident,'.private'))).isDirectory())throw new Error('Keep private data outside the resident release before staging.');}catch(error){if(error.code!=='ENOENT')throw error;}
 await regularWritePath(resident,'scripts/serve.mjs');
 const source=await readFile(join(resident,'scripts/serve.mjs'),'utf8');if(hash(source)!==expectedServeHash)throw new Error('The resident static server baseline changed.');
 try{await lstat(destination);throw new Error('The candidate already exists.');}catch(error){if(error.code!=='ENOENT')throw error;}
 const names=await files(payload);if(!names.length||names.some(path=>!publicPath(path)))throw new Error('The payload contains a non-public path.');
 // The hash above pins this exact static server. Older resident releases need
 // the one additional public image type as well as the allowlisted route.
 let staticSource=source;
 if(names.includes('design/assets/tormie/opening.webp')&&!/\bwebp:\s*['"]image\/webp['"]/.test(source)){
  const mimeAnchor="png: 'image/png',";
  if(source.split(mimeAnchor).length!==2)throw new Error('The resident static MIME anchor changed.');
  staticSource=source.replace(mimeAnchor,mimeAnchor+" webp: 'image/webp',");
 }
 const before=await backend(resident),anchor="routes.set('/', routes.get('/index.html'));";if(source.split(anchor).length!==2)throw new Error('The resident static route anchor changed.');
 const routes=names.map(path=>[pluginRoutes.has(path)?pluginRoutes.get(path):agentPortraitPath.test(path)?'/'+path.slice('apps/website/public/'.length):path.startsWith('apps/web/')?'/'+path.slice(9):path.startsWith('.web-vendor/')?'/vendor/'+path.slice(12):'/'+path,path]);
 const addition='// Reviewed public Web overlay; resident API/bootstrap below remains unchanged.\nfor (const [url,path] of '+JSON.stringify(routes)+') routes.set(url,resolve(root,path));\n';
 const writes=[...names,'scripts/serve.mjs','web-overlay-receipt.json'];
 for(const path of writes)await regularWritePath(resident,path);
 // Exclusive reservation prevents adopting a pre-existing candidate or link.
 await mkdir(destination,{mode:0o700});
 await cp(resident,destination,{recursive:true,dereference:false});
 await chmod(destination,0o700);
 for(const path of writes)await regularWritePath(destination,path);
 for(const path of names){await mkdir(join(destination,path.slice(0,path.lastIndexOf('/'))),{recursive:true});await cp(join(payload,path),join(destination,path));}
 await chmod(join(destination,'scripts/serve.mjs'),(await lstat(join(destination,'scripts/serve.mjs'))).mode|0o200);
 await writeFile(join(destination,'scripts/serve.mjs'),staticSource.replace(anchor,addition+anchor));
 const after=await backend(destination);if(JSON.stringify(before)!==JSON.stringify(after))throw new Error('The staged backend differs from the resident source.');
 const receipt={backendPreserved:true,residentServeHash:expectedServeHash,candidateServeHash:hash(staticSource.replace(anchor,addition+anchor)),backend:before,assets:Object.fromEntries(await Promise.all(names.map(async path=>[path,hash(await readFile(join(destination,path)))])))};
 await writeFile(join(destination,'web-overlay-receipt.json'),JSON.stringify(receipt,null,2)+'\n');return receipt;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){const [resident,payload,destination,expectedServeHash]=process.argv.slice(2);if(!expectedServeHash)throw new Error('Provide resident, public payload, separate destination and resident serve SHA256.');const result=await preparePrivateWebRelease({resident,payload,destination,expectedServeHash});console.log(JSON.stringify({staged:true,backendPreserved:result.backendPreserved,publicFiles:Object.keys(result.assets).length,candidateServeHash:result.candidateServeHash}));}
