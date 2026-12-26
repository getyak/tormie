import {once} from 'node:events';
import {PREVIEW_TTL,MAX_PREVIEW_BYTES,readPreviewCache,storePreviewCache} from './asset-preview-cache.mjs';
import { collectOwnedMedia, ownedAsset, readOwnedMedia, sendOwnedMedia } from './owned-media-cache.mjs';
const fail=(message,status=502)=>Object.assign(new Error(message),{status});
/** How long one exact version confirmation may answer for the previews it shows. */
const VERIFY_TTL=10_000;
const verified=new Map();
const verifyKey=(store,epoch,recordID,version)=>[store?.directory??'',epoch,recordID,version].join('|');
function rememberVerification(key,record){
  const now=Date.now();
  for(const [id,entry] of verified) if(now-entry.at>=VERIFY_TTL) verified.delete(id);
  if(verified.size>=400) verified.delete(verified.keys().next().value);
  verified.set(key,{at:now,assets:new Set((record.assets||[]).map(asset=>asset.id))});
}
const length=value=>typeof value==='string'&&/^\d+$/.test(value)&&Number.isSafeInteger(Number(value))?Number(value):null;
/** Stream only an owned original through the current native credential boundary. */
export async function proxyAccountAsset({req,res,account,store,epoch,workspaceKey,assetID,previewSize=null,recordID=null,recordVersion=null}){
 if(previewSize!==null&&![480,960,1600].includes(previewSize))throw fail('Choose a supported image preview size.',400);
 const session=account.session;
 const current=()=>account.status==='signed_in'&&account.epoch===epoch&&account.store===store&&account.workspaceKey===workspaceKey&&account.session===session;
 if(!current())throw fail('This original was not found in this workspace.',404);
 const ensureCurrent=()=>{if(!current()||controller.signal.aborted)throw fail('The workspace changed before this original opened.',409);};
 const validSession=()=>Date.parse(session.expiresAt)>Date.now();
 const containsAsset=record=>record?.assets?.some(asset=>asset.id===assetID);
 let asset=ownedAsset(store,assetID,recordID,recordVersion);
 if(!recordID&&!asset&&!store.data.records.some(containsAsset))throw fail('This original was not found in this workspace.',404);
 if(req.headers.range!==undefined&&!/^bytes=(?:\d+-\d*|-\d+)$/.test(req.headers.range))throw fail('Choose one valid audio byte range.',416);
 const controller=new AbortController(),abort=()=>controller.abort();req.once('aborted',abort);res.once('close',abort);let upstream, collector, complete=false;
 const canReadLocal=()=>current()&&!controller.signal.aborted&&Date.parse(session?.expiresAt)>Date.now();
 try{
  if(canReadLocal()&&asset){
   const local=await readOwnedMedia(store,asset,previewSize,canReadLocal);
   if(local){
    if(!asset.deviceDraft&&typeof account.verifySession==='function'){
     try { await account.verifySession(epoch,Date.now()-Date.parse(session.verifiedAt)>=VERIFY_TTL); }
     catch(error){if(!canReadLocal()||error.authenticationLost||error.status>=400&&error.status<500)throw error;}
    }
    if(canReadLocal()&&ownedAsset(store,assetID,recordID,recordVersion)){sendOwnedMedia(req,res,local);return;}
   }
  }
  if(asset?.deviceDraft)throw fail('The staged original is not available on this Mac.',404);
  if(recordID){
   // An exact version's assets never change, so a confirmation the service just gave is
   // reused for a few seconds instead of repeating the same round trip for every preview.
   const exact=recordVersion!==null,key=exact?verifyKey(store,epoch,recordID,recordVersion):null,known=key?verified.get(key):null;
   if(!(known&&Date.now()-known.at<VERIFY_TTL&&known.assets.has(assetID))){
    const path='records/'+recordID+(recordVersion===null?'':'/versions/'+recordVersion);
    const {record}=await account.signedInRequest(path,{signal:controller.signal},epoch);
    if(!current()||controller.signal.aborted)throw fail('The workspace changed before this original opened.',409);
    if(record?.id!==recordID||record.user_id!==session.user.id||recordVersion!==null&&record.version!==recordVersion||!containsAsset(record))throw fail('This original was not found in this note.',404);
    asset=record.assets.find(asset=>asset.id===assetID);
    if(key)rememberVerification(key,record);
   }
  }
  const cacheable=previewSize!==null&&req.method==='GET'&&req.headers.range===undefined;
  const cached=cacheable?await readPreviewCache(store,assetID,previewSize):null;
  const serveCached=()=>{
   ensureCurrent();
   res.setHeader('Content-Security-Policy',"sandbox; default-src 'none'");
   const headers={'Content-Type':cached.type,'Content-Length':cached.bytes.length,'Content-Disposition':'inline','Cache-Control':'private, no-cache'};
   if(cached.etag)headers.ETag=cached.etag;
   if(cached.etag&&req.headers['if-none-match']===cached.etag){res.writeHead(304,{'Cache-Control':'private, no-cache',ETag:cached.etag}).end();return;}
   res.writeHead(200,headers).end(cached.bytes);
  };
  // A cache hit still crosses the same local session boundary as a service read.
  if(cached&&Date.now()-cached.checkedAt<PREVIEW_TTL&&typeof account.verifySession==='function'){
   const recentlyVerified=Date.now()-Date.parse(session.verifiedAt)<VERIFY_TTL;
   try { await account.verifySession(epoch,!recentlyVerified); }
   catch(error){ if(!validSession()||error.authenticationLost||error.status>=400&&error.status<500)throw error; }
   ensureCurrent();
   if(validSession()){serveCached();return;}
  }
  let result;
  try{
   result=await account.signedInRequest('assets/'+assetID+(previewSize?'/preview?size='+previewSize:''),{method:req.method,binary:true,streaming:true,ifNoneMatch:previewSize?(cached?.etag||req.headers['if-none-match']):undefined,range:req.method==='GET'?req.headers.range:undefined,signal:controller.signal},epoch);
  }catch(error){
   ensureCurrent();
   if(error.status===416&&/^bytes \*\/\d+$/.test(error.contentRange||'')){res.writeHead(416,{'Content-Range':error.contentRange,'Accept-Ranges':'bytes'}).end();return;}
   if(cached&&validSession()&&!error.authenticationLost&&!(error.status>=400&&error.status<500)){serveCached();return;}
   throw error;
  }
  upstream=result.stream;
  ensureCurrent();
  if(previewSize&&result.status===304){
   upstream?.destroy();
   if(cached){await storePreviewCache(store,assetID,previewSize,cached);serveCached();return;}
   res.writeHead(304,{'Cache-Control':'private, no-cache',ETag:result.headers.etag}).end();return;
  }
  // Buffered test adapters/older custom transports remain compatible. The live
  // native service transport always returns the streaming branch below.
  if(!upstream){if(!Buffer.isBuffer(result.bytes))throw fail('Original bytes were not confirmed.');const safe=/^(?:image\/(?:png|jpeg|webp|gif)|audio\/|video\/)/i.test(result.type);res.writeHead(200,{'Content-Type':safe?result.type:'application/octet-stream','Content-Length':result.bytes.length,'Content-Disposition':safe?'inline':'attachment'}).end(req.method==='HEAD'?undefined:result.bytes);return;}
  const headers=result.headers||{},size=length(headers['content-length']),status=result.status;
  if(![200,206].includes(status)||size===null)throw fail('The service did not confirm the original byte length.');
  const range=headers['content-range'];if(status===206){const match=/^bytes (\d+)-(\d+)\/(\d+)$/.exec(range||'');if(!match||!match.slice(1).every(n=>Number.isSafeInteger(Number(n)))||Number(match[2])<Number(match[1])||Number(match[2])>=Number(match[3])||Number(match[2])-Number(match[1])+1!==size)throw fail('The service did not confirm this original byte range.');}
  const safe=/^(?:image\/(?:png|jpeg|webp|gif)|audio\/|video\/)/i.test(result.type),forward={'Content-Type':safe?result.type:'application/octet-stream','Content-Length':size,'Content-Disposition':safe?'inline':'attachment','Accept-Ranges':headers['accept-ranges']==='bytes'?'bytes':'none'};
  if(previewSize)forward['Cache-Control']='private, no-cache';
  else if(recordID)forward['Cache-Control']='private, no-store';
  if(status===206)forward['Content-Range']=range;if(/^"[a-f\d]{64}"$/i.test(headers.etag||''))forward.ETag=headers.etag;
  res.setHeader('Content-Security-Policy',"sandbox; default-src 'none'");res.writeHead(status,forward);
  if(req.method==='HEAD'){upstream.destroy();res.end();return;}
  if(previewSize===null)collector=collectOwnedMedia(store,{asset,size:previewSize,status,length:size,type:result.type,etag:headers.etag},current);
  const collect=cacheable&&status===200&&size<=MAX_PREVIEW_BYTES?[]:null;
  let sent=0;for await(const chunk of upstream){if(!current()||controller.signal.aborted)throw fail('The workspace changed while this original was playing.',409);sent+=chunk.length;if(sent>size)throw fail('The original response exceeded its confirmed byte length.');if(collect)collect.push(chunk);collector?.push(chunk);if(!res.write(chunk))await once(res,'drain',{signal:controller.signal});}
  if(sent!==size)throw fail('The original response ended before its confirmed byte length.');
  // Store the confirmed bytes before the page learns the preview is complete, so an
  // immediate second read (a scroll, a reload) is already answered from this Mac.
  if(collect&&safe)await storePreviewCache(store,assetID,previewSize,{bytes:Buffer.concat(collect),type:result.type,etag:/^"[a-f\d]{64}"$/i.test(headers.etag||'')?headers.etag:null});
  complete=true;
  res.end();
 }catch(error){if(res.headersSent){res.destroy();return;}throw error;}finally{upstream?.destroy();controller.abort();req.off('aborted',abort);res.off('close',abort);void collector?.finish(complete).catch(()=>{});}
}
