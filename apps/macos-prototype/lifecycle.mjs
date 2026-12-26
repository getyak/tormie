import {lstatSync,realpathSync,readdirSync,openSync,closeSync,readSync,writeSync,fsyncSync,fstatSync,mkdirSync,readFileSync,writeFileSync,renameSync,rmSync,existsSync,constants} from 'node:fs';
import {join,resolve,relative,dirname,basename,isAbsolute} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {PREVIEW_CACHE_DIRECTORY} from './asset-preview-cache.mjs';
const fail=message=>Object.assign(new Error(message),{status:409});
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const inside=(root,path)=>{const rel=relative(root,path);return rel===''||(!rel.startsWith('..')&&!isAbsolute(rel));};
function hashFile(path,copyTo){
 const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);let out;
 try{
  const initial=fstatSync(fd);if(!initial.isFile()||initial.nlink!==1||lstatSync(path).isSymbolicLink())throw fail('A linked local file cannot be safely archived.');
  if(copyTo)out=openSync(copyTo,'wx',0o600);
  const hash=createHash('sha256'),buffer=Buffer.alloc(1024*1024);let bytes=0,count;
  while((count=readSync(fd,buffer,0,buffer.length,null))>0){const chunk=buffer.subarray(0,count);hash.update(chunk);if(out!==undefined){let written=0;while(written<count)written+=writeSync(out,chunk,written,count-written);}bytes+=count;}
  const final=fstatSync(fd),link=lstatSync(path);
  if(initial.ino!==link.ino||initial.dev!==link.dev||initial.mtimeMs!==final.mtimeMs||bytes!==final.size||link.isSymbolicLink())throw fail('A local file changed during export. Try again.');
  if(out!==undefined)fsyncSync(out);
  return {size:bytes,sha256:hash.digest('hex')};
 }finally{closeSync(fd);if(out!==undefined)closeSync(out);}
}
export function inventoryWorkspace(directory,{localOnly=false}={}){
 if(lstatSync(directory).isSymbolicLink())throw fail('A linked workspace cannot be safely archived.');
 const root=realpathSync(directory),files=[];let total=0;
 function walk(dir){
  if(lstatSync(dir).isSymbolicLink()||!inside(root,realpathSync(dir)))throw fail('A linked local directory cannot be safely archived.');
  for(const name of readdirSync(dir).sort()){
   // Local mode shares a root with isolated accounts. Only include its own files.
   if(localOnly&&dir===root&&!['workspace.json','workspaces','sessions','skills','artifacts'].includes(name))continue;
   const path=join(dir,name),stat=lstatSync(path);
   if(stat.isSymbolicLink())throw fail('A symbolic link needs review before export.');
   // Derived previews are re-creatable from the service and change while a list is
   // read, so they stay out of the archive and cannot invalidate a verified one.
   if(stat.isDirectory()){if(dir!==root||name!==PREVIEW_CACHE_DIRECTORY)walk(path);}
   else if(stat.isFile()){
    if(stat.nlink!==1)throw fail('A hard link needs review before export.');
    const file={path:relative(root,path),...hashFile(path)};files.push(file);total+=file.size;
    if(files.length>50000||total>10*1024**3)throw fail('This desk is too large for a single local archive. Keep it on this Mac.');
   }else throw fail('An unsupported local item needs review before export.');
  }
 }
 walk(root);files.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
 return {files,bytes:total,fingerprint:digest(JSON.stringify(files))};
}
export function exportWorkspace(directory,destination,{localOnly=false}={}){
 const source=realpathSync(directory),parent=realpathSync(dirname(resolve(destination))),target=join(parent,basename(destination));
 if(inside(source,target))throw fail('Choose an archive outside the live desk.');
 if(existsSync(target))throw fail('Choose a new archive name. An existing archive will not be replaced.');
 const before=inventoryWorkspace(directory,{localOnly}),partial=target+'.partial-'+randomUUID();
 mkdirSync(partial,{mode:0o700});
 try{
  mkdirSync(join(partial,'files'),{mode:0o700});
  for(const file of before.files){
   const to=join(partial,'files',file.path);mkdirSync(dirname(to),{recursive:true,mode:0o700});
   const copied=hashFile(join(source,file.path),to);if(copied.sha256!==file.sha256)throw fail('A local original changed during export.');
  }
  if(inventoryWorkspace(source,{localOnly}).fingerprint!==before.fingerprint)throw fail('The local desk changed during export. Try again.');
  const manifest={format:1,kind:'tormie-local-desk',createdAt:new Date().toISOString(),files:before.files,fingerprint:before.fingerprint};
  const text=JSON.stringify(manifest,null,2);writeFileSync(join(partial,'manifest.json'),text,{mode:0o600,flag:'wx'});
  const fd=openSync(join(partial,'manifest.json'),'r');try{fsyncSync(fd);}finally{closeSync(fd);}
  const receipt={id:randomUUID(),...(localOnly?{localOnly:true}:{}),source,archive:target,fingerprint:before.fingerprint,manifestHash:digest(text),files:before.files.length,bytes:before.bytes};
  function syncDirectories(dir){for(const name of readdirSync(dir)){const child=join(dir,name);if(lstatSync(child).isDirectory())syncDirectories(child);}const fd=openSync(dir,'r');try{fsyncSync(fd);}finally{closeSync(fd);}}
  syncDirectories(partial);renameSync(partial,target);const parentFD=openSync(parent,'r');try{fsyncSync(parentFD);}finally{closeSync(parentFD);}
  verifyWorkspaceExport(source,receipt);return receipt;
 }catch(error){if(existsSync(partial))rmSync(partial,{recursive:true,force:true});throw error;}
}
export function verifyWorkspaceExport(directory,receipt){
 if(!receipt?.archive||lstatSync(receipt.archive).isSymbolicLink()||!lstatSync(receipt.archive).isDirectory())throw fail('The archive cannot be verified.');
 const text=readFileSync(join(receipt.archive,'manifest.json'),'utf8');
 if(digest(text)!==receipt.manifestHash)throw fail('The archive manifest cannot be verified.');
 const manifest=JSON.parse(text),filesRoot=join(realpathSync(receipt.archive),'files');
 if(manifest.format!==1||manifest.fingerprint!==receipt.fingerprint||!Array.isArray(manifest.files))throw fail('The archive cannot be verified.');
 const archived=inventoryWorkspace(filesRoot);
 if(archived.fingerprint!==receipt.fingerprint)throw fail('The archived originals cannot be verified.');
 if(directory){
  if(realpathSync(directory)!==receipt.source||inventoryWorkspace(directory,{localOnly:receipt.localOnly===true}).fingerprint!==receipt.fingerprint)throw fail('The desk changed after export. Export its latest state before clearing.');
 }
 return true;
}
export function assertResetReady({activeRuns=0,pendingReceipts=0,uncertainEffects=0,online=false}){
 if(activeRuns)throw fail('Finish or stop active work before clearing this Mac.');
 if(pendingReceipts)throw fail('Remote work receipts must be acknowledged before clearing this Mac.');
 if(uncertainEffects)throw fail('Review uncertain tool effects before clearing this Mac.');
 if(!online)throw fail('Connect online to verify device sign-out before clearing this Mac.');
}
export function assertSupportedWorkspace(directory){
 const raw=JSON.parse(readFileSync(join(directory,'workspace.json'),'utf8'));
 if(raw.format!==1||!Array.isArray(raw.records)||!Array.isArray(raw.threads)||!Array.isArray(raw.runs))throw fail('This local store format needs review. Keep its archive and local data.');
}
export function removeExportedWorkspace(directory,receipt){
 if(receipt.localOnly)throw fail('Local backups cannot authorize account removal.');
 verifyWorkspaceExport(directory,receipt);assertSupportedWorkspace(directory);
 const root=realpathSync(directory),tombstone=join(dirname(root),'.tormie-cleared-'+randomUUID());
 renameSync(root,tombstone);
 try{rmSync(tombstone,{recursive:true});}catch{throw fail('The exported local desk could not be fully cleared. Its archive is kept.');}
 return {cleared:true,archiveVerified:true};
}
export function lifecycleSummary(store,account){
 const data=store.data,active=new Set(['queued','starting','running','cancel_requested','awaiting_approval','waiting_for_agent']);
 const pending=[...Object.values(data.agentTaskReceipts||{}),...Object.values(data.agentSettingsReceipts||{})].filter(x=>!x.acknowledged).length;
 const unknown=(data.runs||[]).filter(r=>r.status==='interrupted'||(r.toolRequests||[]).some(t=>['uncertain','dispatching'].includes(t.status))||(r.hostLocalCalls||[]).some(t=>['uncertain','dispatching'].includes(t.status)||!t.outcomeAcknowledged)).length;
 return {localOriginals:(data.records||[]).filter(r=>!r.cloud||r.syncState!=='synced'||r.pendingOriginal||r.pendingEdit).length,drafts:Object.keys(data.clientDrafts||{}).length+(data.threads||[]).filter(t=>t.replyDraft?.text).length,
  conversations:(data.threads||[]).length,artifacts:(data.runs||[]).reduce((n,r)=>n+(r.artifacts||[]).length,0),pendingUploads:(data.outbox||[]).length,
  activeRuns:(data.runs||[]).filter(r=>active.has(r.status)).length,pendingReceipts:pending,uncertainEffects:unknown,
  online:account.status==='signed_in'&&account.syncStatus==='synced'&&!account.syncing,
  account:account.status==='signed_in'?{userId:account.session.user.id,email:account.session.user.email}:null};
}
