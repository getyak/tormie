import {normalizeRecord,mergeRemoteRecord} from './account-sync.mjs';
import {orderedRecords} from './card-state.mjs';
const fail=(message,status=502)=>Object.assign(new Error(message),{status});
const cacheStamp=store=>JSON.stringify([store.data.cloudSync?.cursor,store.recordsRevision,store.data.records.map(record=>[record.id,record.version,record.cloudSeq,record.remoteDeleted,record.pendingEdit?.status])]);
const pathOK=value=>typeof value==='string'&&value.startsWith('#')&&value.length<=200&&value.length>1&&!/[#\u0000-\u001f\u007f]/u.test(value.slice(1))&&value.slice(1).split('/').every(part=>part.trim());
function guard({account,store,epoch}) {
  const session=account.session;
  const current=()=>account.status==='signed_in'&&session&&account.session===session&&account.store===store&&account.current(epoch,store)&&store.data.owner?.id===session.user.id;
  if(!current())throw fail('Open your signed-in workspace to browse tags.',409);
  return ()=>{if(!current())throw fail('The workspace changed before these tags opened.',409);};
}
export async function readTagCatalog(context) {
  const ensure=guard(context),result=await context.account.signedInRequest('tags',{},context.epoch);ensure();
  if(!Array.isArray(result?.tags)||result.tags.some(tag=>!pathOK(tag.path)||!Number.isSafeInteger(tag.count)||tag.count<0))throw fail('The tag directory could not be read. Try again.');
  return {tags:result.tags.map(tag=>({path:tag.path,name:tag.path.slice(tag.path.lastIndexOf('/')+1).replace(/^#/,''),parent:tag.path.includes('/')?tag.path.slice(0,tag.path.lastIndexOf('/')):null,count:tag.count}))};
}
export async function readTagPage(context) {
  const ensure=guard(context),{tag,query='',cursor=null,account,store,epoch}=context;
  if(!pathOK(tag)||typeof query!=='string'||query.length>500||cursor!==null&&(typeof cursor!=='string'||cursor.length>2000))throw fail('Choose a valid tag and search.',400);
  const params=new URLSearchParams({tag,q:query,limit:'60'});if(cursor)params.set('cursor',cursor);
  const before=cacheStamp(store),result=await account.signedInRequest('records?'+params,{},epoch);ensure();
  if(before!==cacheStamp(store))throw fail('Notes changed while this tag was opening. Try again to read the current notes.',409);
  if(result?.tag_scope!==tag)throw fail('Tag filtering is unavailable on this service. Try again after it is updated.');
  if(!Array.isArray(result.records)||result.records.length>60||!Number.isSafeInteger(result.total)||result.total<0||result.next_cursor!=null&&typeof result.next_cursor!=='string')throw fail('These tagged notes could not be read. Try again.');
  // Validate the complete page before touching the account's local cache.
  for(const record of result.records){if(record?.user_id!==store.data.owner.id)throw fail('These notes could not be verified for your account.');normalizeRecord(record);}
  ensure();
  for(const record of result.records)mergeRemoteRecord(store,record);
  account.persist(store);
  const cached=new Map(orderedRecords(store).map(record=>[record.id,record]));
  return {tag_scope:tag,records:result.records.map(record=>cached.get(record.id)).filter(Boolean),total:result.total,next_cursor:result.next_cursor||null};
}
