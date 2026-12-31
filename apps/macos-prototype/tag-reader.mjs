import {normalizeRecord,mergeRemoteRecord} from './account-sync.mjs';
import {orderedRecords} from './card-state.mjs';
import {existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
// The native bundle packages the shared parser beside its browser resources.
const webModule = name => existsSync(new URL('./web/'+name,import.meta.url)) ? './web/'+name : '../web/'+name;
const {extractTags,normalizeTag,mergeTags}=await import(webModule('record-tags.mjs'));
const {searchRecords}=await import(webModule('mac-note-search-model.mjs'));
const {parseRelativeTimeQuery,validTimeZone,localTimeZone}=await import(webModule('retrieval-time.mjs'));
const localCursorPrefix='local-tag:';
const fail=(message,status=502)=>Object.assign(new Error(message),{status});
const cacheStamp=store=>JSON.stringify([store.data.cloudSync?.cursor,store.recordsRevision,store.data.records.map(record=>[record.id,record.version,record.cloudSeq,record.remoteDeleted,record.pendingEdit?.status])]);
const pathOK=value=>typeof value==='string'&&value.startsWith('#')&&value.length<=200&&value.length>1&&!/[#\u0000-\u001f\u007f]/u.test(value.slice(1))&&value.slice(1).split('/').every(part=>part.trim());
export function cachedRecordHasTag(record, tag) {
  const saved = record.tags || [];
  const tags = record.meta?.source === "flomo" ? saved : mergeTags(saved, extractTags(record.text, saved));
  return tags.some(value => {
    const path = normalizeTag(value);
    return path !== null && (path === tag || path.startsWith(tag + '/'));
  });
}
function archiveRows({account,store,epoch}) {
  if(account.status!=='local_archive'||account.session||account.store||store.data.owner||!account.current(epoch))throw fail('The workspace changed before these tags opened.',409);
  return orderedRecords(store).map(record=>({record,tags:mergeTags(record.tags || [],extractTags(record.text,record.tags || []))}));
}
function validatePage(tag,query,cursor) {
  if(!pathOK(tag)||typeof query!=='string'||query.length>500||cursor!==null&&(typeof cursor!=='string'||cursor.length>2000))throw fail('Choose a valid tag and search.',400);
}
function keywordSearch(context) {
  if(context.match!=='keywords')return null;
  const timeZone=context.timeZone&&validTimeZone(context.timeZone)?context.timeZone:localTimeZone();
  const query=String(context.query??'');
  const clue=query.trim()?parseRelativeTimeQuery(query,{timeZone}):null;
  return {timeZone,clue};
}
function archivePage(context) {
  const {tag,query='',cursor=null,store}=context;validatePage(tag,query,cursor);
  const rows=archiveRows(context),needle=query.trim().toLocaleLowerCase(),keyword=keywordSearch(context);
  const tagged=rows.filter(({tags})=>tags.some(path=>path===tag||path.startsWith(tag+'/')));
  const records=keyword
    ?searchRecords(tagged.map(({record})=>record),{query,timeZone:keyword.timeZone})
    :tagged.filter(({record})=>!needle||record.text.toLocaleLowerCase().includes(needle)).map(({record})=>record);
  const stamp=createHash('sha256').update(JSON.stringify([tag,query,keyword?[keyword.timeZone,keyword.clue?.gte??'',keyword.clue?.lt??'']:null,cacheStamp(store),rows.map(({record})=>record.id)])).digest('hex');
  let start=0;
  if(cursor){
    let value;try{value=JSON.parse(Buffer.from(cursor,'base64url').toString('utf8'));}catch{throw fail('Refresh tagged notes before continuing.',409);}
    const index=records.findIndex(record=>record.id===value?.after);
    if(value?.stamp!==stamp||index<0)throw fail('Notes changed. Refresh this tag before continuing.',409);
    start=index+1;
  }
  const page=records.slice(start,start+60);
  return {tag_scope:tag,records:page,total:records.length,next_cursor:start+page.length<records.length?Buffer.from(JSON.stringify({stamp,after:page.at(-1).id})).toString('base64url'):null};
}
function guard({account,store,epoch}) {
  const session=account.session;
  const current=()=>account.status==='signed_in'&&session&&account.session===session&&account.store===store&&account.current(epoch,store)&&store.data.owner?.id===session.user.id;
  if(!current())throw fail('Open your signed-in workspace to browse tags.',409);
  return ()=>{if(!current())throw fail('The workspace changed before these tags opened.',409);};
}
// Tag paths a cached record belongs to, using the same rule as tag filtering.
function recordTagPaths(record){
  const saved=record.tags||[];
  const tags=record.meta?.source==='flomo'?saved:mergeTags(saved,extractTags(record.text,saved));
  const paths=[];
  for(const value of tags){const path=normalizeTag(value);if(path!==null&&!paths.includes(path))paths.push(path);}
  return paths;
}
function localTagCatalog(store){
  const counts=new Map();
  for(const record of orderedRecords(store)){
    const paths=new Set();
    for(const path of recordTagPaths(record)){const parts=path.split('/');for(let count=1;count<=parts.length;count++)paths.add(parts.slice(0,count).join('/'));}
    for(const path of paths)counts.set(path,(counts.get(path)||0)+1);
  }
  return [...counts].sort(([a],[b])=>a.localeCompare(b)).map(([path,count])=>({path,name:path.slice(path.lastIndexOf('/')+1).replace(/^#/,''),parent:path.includes('/')?path.slice(0,path.lastIndexOf('/')):null,count}));
}
function localTagPage(context){
  const {tag,query='',cursor=null,store}=context;
  validatePage(tag,query,cursor);
  const needle=query.trim().toLocaleLowerCase(),keyword=keywordSearch(context);
  const tagged=orderedRecords(store).filter(record=>cachedRecordHasTag(record,tag));
  const matches=keyword
    ?searchRecords(tagged,{query,timeZone:keyword.timeZone})
    :tagged.filter(record=>!needle||[record.text,...(record.tags||[]),record.meta?.transcript?.text].some(value=>typeof value==='string'&&value.toLocaleLowerCase().includes(needle)));
  const stamp=createHash('sha256').update(JSON.stringify([tag,query,keyword?[keyword.timeZone,keyword.clue?.gte??'',keyword.clue?.lt??'']:null,cacheStamp(store)])).digest('hex');
  let start=0;
  if(cursor){
    let value;try{value=JSON.parse(Buffer.from(cursor.slice(localCursorPrefix.length),'base64url').toString('utf8'));}catch{throw fail('Refresh tagged notes before continuing.',409);}
    if(value?.stamp!==stamp||!Number.isSafeInteger(value?.offset)||value.offset<0||value.offset>matches.length)throw fail('Notes changed. Refresh this tag before continuing.',409);
    start=value.offset;
  }
  const page=matches.slice(start,start+60);
  return {tag_scope:tag,records:page,total:matches.length,next_cursor:start+page.length<matches.length?localCursorPrefix+Buffer.from(JSON.stringify({stamp,offset:start+page.length})).toString('base64url'):null,source:'local',complete:store.data.cloudSync?.ready===true};
}
export async function readTagCatalog(context) {
  if(context.account.status==='local_archive') {
    const counts=new Map();
    for(const {tags} of archiveRows(context)) {
      const paths=new Set();for(const tag of tags){const parts=tag.split('/');for(let count=1;count<=parts.length;count++)paths.add(parts.slice(0,count).join('/'));}
      for(const path of paths)counts.set(path,(counts.get(path)||0)+1);
    }
    return {tags:[...counts].sort(([a],[b])=>a.localeCompare(b)).map(([path,count])=>({path,name:path.slice(path.lastIndexOf('/')+1).replace(/^#/,''),parent:path.includes('/')?path.slice(0,path.lastIndexOf('/')):null,count}))};
  }
  const ensure=guard(context);
  let result;
  try{ result=await context.account.signedInRequest('tags',{timeout:45000},context.epoch); }
  catch(error){
    // A slow or interrupted service must not hide tags that are already on this Mac.
    if(error.authenticationLost||[400,401,403,404,409,422].includes(error.status))throw error;
    ensure();
    return {tags:localTagCatalog(context.store),source:'local',complete:context.store.data.cloudSync?.ready===true};
  }
  ensure();
  if(!Array.isArray(result?.tags)||result.tags.some(tag=>!pathOK(tag.path)||!Number.isSafeInteger(tag.count)||tag.count<0))throw fail('The tag directory could not be read. Try again.');
  return {tags:result.tags.map(tag=>({path:tag.path,name:tag.path.slice(tag.path.lastIndexOf('/')+1).replace(/^#/,''),parent:tag.path.includes('/')?tag.path.slice(0,tag.path.lastIndexOf('/')):null,count:tag.count,last_used_at:tag.last_used_at})),source:'service',complete:true};
}
export async function readTagPage(context) {
  if(context.account.status==='local_archive')return archivePage(context);
  const ensure=guard(context),{tag,query='',cursor=null,account,store,epoch}=context;
  validatePage(tag,query,cursor);
  const keyword=keywordSearch(context);
  if(cursor?.startsWith(localCursorPrefix)){
    if(!(Date.parse(account.session.expiresAt)>Date.now()))throw fail('Sign in again to open your saved tags.',401);
    return localTagPage(context);
  }
  const params=new URLSearchParams({tag,q:query,limit:'60'});
  if(keyword&&query.trim()){params.set('match','keywords');params.set('timezone',keyword.timeZone);}
  if(cursor)params.set('cursor',cursor);
  const before=cacheStamp(store);
  let result;
  try{ result=await account.signedInRequest('records?'+params,{timeout:45000},epoch); }
  catch(error){
    // Tagged reading continues from this Mac's verified cache when the service is unreachable.
    if(error.authenticationLost||[400,401,403,404,409,422].includes(error.status))throw error;
    ensure();
    if(cursor)throw error;
    return localTagPage(context);
  }
  ensure();
  if(before!==cacheStamp(store))throw fail('Notes changed while this tag was opening. Try again to read the current notes.',409);
  if(result?.tag_scope!==tag)throw fail('Tag filtering is unavailable on this service. Try again after it is updated.');
  if(!Array.isArray(result.records)||result.records.length>60||!Number.isSafeInteger(result.total)||result.total<0||result.next_cursor!=null&&typeof result.next_cursor!=='string')throw fail('These tagged notes could not be read. Try again.');
  // Validate the complete page before touching the account's local cache.
  for(const record of result.records){if(record?.user_id!==store.data.owner.id)throw fail('These notes could not be verified for your account.');normalizeRecord(record);}
  ensure();
  for(const record of result.records)mergeRemoteRecord(store,record);
  account.persist(store);
  const cached=new Map(orderedRecords(store).map(record=>[record.id,record]));
  return {tag_scope:tag,records:result.records.map(record=>cached.get(record.id)).filter(Boolean),total:result.total,next_cursor:result.next_cursor||null,source:'service',complete:true};
}
