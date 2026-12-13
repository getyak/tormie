import {backupWorkspace,verifyRestoredWorkspace} from '../backup.mjs';
import {lstat,mkdir,readdir,readFile,rm,realpath} from 'node:fs/promises';
import {join} from 'node:path';import {fileURLToPath} from 'node:url';
const DAY=86400000;
async function metadata(path,privateFile=false){
 try{
  const info=await lstat(path);
  if(!info.isFile()||info.isSymbolicLink()||(privateFile&&((info.mode&0o777)!==0o600||(process.getuid&&info.uid!==process.getuid()))))return {unsafe:true};
  try{return {value:JSON.parse(await readFile(path,'utf8'))};}catch(error){if(error instanceof SyntaxError)return {};throw error;}
 }catch(error){if(error.code==='ENOENT')return {};throw error;}
}
export async function backupProductionSnapshot(data,directory,at=Date.now()){
 if(!Number.isSafeInteger(at)||!/^\d{13}$/.test(String(at)))throw new Error('Production snapshot requires a valid timestamp.');
 await mkdir(directory,{recursive:true,mode:0o700});
 if((await lstat(directory)).isSymbolicLink())throw new Error('Production backup directory cannot be a link.');
 const name='snapshot-'+at,destination=join(directory,name);
 const stagingMarker={format:'tormie-production-backup-staging-v1',private:true,snapshot:name,created_at:new Date(at).toISOString()};
 let manifest,verified;
 try{
  manifest=await backupWorkspace(data,destination,{stagingMarker});
  verified=await verifyRestoredWorkspace(destination);
  if(!verified.restored||verified.assets_verified!==manifest.assets||verified.records!==manifest.counts.records)
   throw new Error('Production backup verification counts differ.');
  await rm(join(destination,'staging.json'));
 }catch(error){
  // Respect the deletion ceiling even during prolonged backup failures.
  await pruneExpiredSnapshots(directory,at);
  throw error;
 }
 const pruned=await pruneSnapshots(directory,at,true);
 return {manifest,verified,pruned};
}
// Daily cleanup at 28 days keeps removal inside the disclosed 30-day ceiling.
export async function pruneExpiredSnapshots(directory,now=Date.now()){
 return pruneSnapshots(directory,now,false);
}
async function pruneSnapshots(directory,now,replaceOlder){
 const root=await realpath(directory);let removed=0;
 for(const name of await readdir(root)){
  if(!/^snapshot-\d{13}$/.test(name))continue;
  const path=join(root,name),info=await lstat(path);if(!info.isDirectory()||info.isSymbolicLink())continue;
  try{
   const complete=await metadata(join(path,'manifest.json'));if(complete.unsafe)continue;
   const manifest=complete.value,created=Date.parse(manifest?.created_at),started=Number(name.slice(9));
   if(started>=now)continue;
   const recognized=manifest?.format==='tormie-server-backup-v1'&&manifest.private===true&&Number.isFinite(created)&&created>=started&&created-started<=DAY;
   const expired=recognized&&now-created>=28*DAY;
   // A later concurrent run may exist. Never prune a newer name, an active
   // staging directory or a snapshot that finished after this run started.
   const replaced=replaceOlder&&recognized&&created<=now&&manifest.sqlite_integrity==='ok'&&
    manifest.media_verified===true&&manifest.original_revisions_verified===true&&
    !(await readdir(path)).includes('staging.json');
   if(!expired&&!replaced){
    const stage=await metadata(join(path,'staging.json'),true),marker=stage.value;
    if(stage.unsafe||!marker||Object.keys(marker).sort().join(',')!=='created_at,format,private,snapshot'||marker.format!=='tormie-production-backup-staging-v1'||marker.private!==true||marker.snapshot!==name||marker.created_at!==new Date(started).toISOString()||now-started<28*DAY)continue;
   }
   await rm(path,{recursive:true});removed++;
  }catch(error){if(error.code!=='ENOENT')throw error;}
 }
 return removed;
}
if(process.argv[1]&&await realpath(process.argv[1])===fileURLToPath(import.meta.url)){
 const data=process.env.TORMIE_DATA_DIR;if(data!=='/var/lib/tormie/data')throw new Error('Production backup requires the explicit canonical data directory.');
 const root='/var/lib/tormie/backups';
 const {manifest,verified,pruned}=await backupProductionSnapshot(data,root);
 console.log(JSON.stringify({backup:true,verified:verified.restored,assets:manifest.assets,retentionCeilingDays:30,keepLatest:1,expiryFallbackDays:28,snapshotsRemoved:pruned}));
}
