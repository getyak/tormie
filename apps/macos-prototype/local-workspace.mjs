import {createHash,randomUUID} from 'node:crypto';
import {existsSync,readFileSync} from 'node:fs';
import {join} from 'node:path';

const digest=value=>createHash('sha256').update(value).digest('hex');
const originalExamples=new Set([
  'f375ed61bfdb1fb860e5b8908b30edd01c2709b7caf7be6f65c069d02fbda646',
  'c2e4542b4966dbc170fc91d91ed639a0795d1a0ed872c12f6503cbdcbffd6521',
  '13c61fcaa7adc5acc67ea150dc6c79bdf7e817c97ad66fc030cfab4b238e30f1'
]);
function untouched(row){
  return row.synthetic===true && row.version===1 && row.versions?.length===0 &&
    Object.keys(row).every(key=>['id','text','synthetic','version','versions','createdAt'].includes(key)) &&
    originalExamples.has(digest(row.text));
}
function legacyLocalID(directory){
  const hex=digest(directory);
  return [hex.slice(0,8),hex.slice(8,12),'4'+hex.slice(13,16),'8'+hex.slice(17,20),hex.slice(20,32)].join('-');
}
export const localDraftOwner=Object.freeze({origin:'tormie-local://mac',id:'local'});

// LocalStore saves the entire workspace atomically after preparing the archive.
// Never join an older draft to another editor's media, or send it on reopen.
function restoreUpdateDraft(data){
  const previous=data.reinstallDraft;
  if(typeof previous?.text!=='string'||!previous.text)return;
  const drafts=data.clientDrafts ||= {};
  const key=name=>JSON.stringify(['tormie-workspace-draft-v1',localDraftOwner.origin,localDraftOwner.id,name,'demo']);
  let name='desktop-capture-v1:main';
  if([name,name+':media','mac-inline-record'].some(k=>Object.hasOwn(drafts,key(k)))){
    name='desktop-capture-v1:recovered-'+randomUUID();
  }
  const updatedAt=previous.at||new Date().toISOString();
  drafts[key(name)]={updatedAt,value:{text:previous.text,envelope:previous.envelope,
    revision:0,routingOverride:true,updatedAt}};
  delete data.reinstallDraft;
}

export function prepareLocal(data,directory){
  if(data.owner)throw Error('Open the saved account to use these notes.');
  restoreUpdateDraft(data);
  data.localID ||= data.records.length?legacyLocalID(directory):randomUUID();
  const linked=JSON.stringify([data.threads,data.runs,data.cardState,data.clientDrafts]);
  data.records=data.records.filter(row=>{
    if(!untouched(row)||linked.includes(row.id))return true;
    (data.retiredExamples ||= []).push(row);
    return false;
  });
}

function fail(message,status=400){throw Object.assign(Error(message),{status});}
export function localFiles(input,{preserveDerived=false}={}){
  if(!Array.isArray(input)||input.length>12)fail('Choose up to 12 files.');
  return input.map(file=>{
    if(!file||typeof file.filename!=='string'||!file.filename||file.filename.length>255||
       /[\0\r\n/\\]/.test(file.filename)||typeof file.base64!=='string')fail('Choose a valid file.');
    const bytes=Buffer.from(file.base64,'base64');
    if(!bytes.length||bytes.length>12*1024*1024||bytes.toString('base64')!==file.base64)fail('Choose a non-empty file up to 12 MB.');
    const mime_type=typeof file.mime_type==='string'&&/^[\w.+-]+\/[\w.+-]+$/.test(file.mime_type)&&file.mime_type.length<=120?file.mime_type:'application/octet-stream';
    const derived_text=preserveDerived&&typeof file.derived_text==='string'&&file.derived_text.trim()&&[...file.derived_text].length<=120000?file.derived_text.trim():'';
    const derived_provider=preserveDerived&&typeof file.derived_provider==='string'&&/^[a-z0-9-]{1,40}$/u.test(file.derived_provider)?file.derived_provider:'';
    return {id:randomUUID(),filename:file.filename,mime_type,sha256:digest(bytes),size_bytes:bytes.length,base64:file.base64,
      ...(derived_text?{derived_text}:{}),...(derived_text&&derived_provider?{derived_provider}:{})};
  });
}
export function attachLocal(data,record,files){
  if(!files.length)return;
  data.localOriginals ||= {};
  record.assets=files.map(({base64,...asset})=>{
    data.localOriginals[asset.id]=base64;
    return asset;
  });
}
export function original(data,asset){
  const bytes=Buffer.from(data.localOriginals?.[asset.id]||'','base64');
  if(!bytes.length||digest(bytes)!==asset.sha256)fail('This original could not be verified.',409);
  return bytes;
}
const visible=data=>data.records.filter(row=>!data.cardState?.deleted?.[row.id]&&!row.remoteDeleted);
export function exportNotes(data){
  return {format:'tormie-local-notes-v1',notes:visible(data).map(row=>({
    id:row.id,text:row.text,createdAt:row.createdAt,tags:row.tags||[],
    files:(row.assets||[]).map(asset=>({...asset,base64:original(data,asset).toString('base64')}))
  }))};
}
export function importNotes(store,input){
  if(input.format!=='tormie-local-notes-v1'||!Array.isArray(input.notes))fail('Choose a Tormie Notes export.');
  // Preserve live Agent, thread and record references during an import.
  const before={records:store.data.records,localOriginals:store.data.localOriginals};
  const next={...store.data,records:[...before.records],localOriginals:{...before.localOriginals}};
  const seen=new Set(next.records.map(row=>row.id));
  let added=0;
  for(const row of input.notes){
    if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(row?.id)||typeof row.text!=='string'||row.text.length>200000||
      !Number.isFinite(Date.parse(row.createdAt))||!Array.isArray(row.tags)||!row.tags.every(tag=>typeof tag==='string'&&tag.length<=200))fail('Invalid saved note.');
    const files=localFiles(row.files,{preserveDerived:true});
    if(files.some((file,i)=>file.sha256!==row.files[i].sha256))fail('An original failed verification.');
    if(seen.has(row.id)||next.cardState?.deleted?.[row.id])continue;
    seen.add(row.id);
    const record={id:row.id,text:row.text,tags:row.tags,createdAt:new Date(row.createdAt).toISOString(),version:1,versions:[]};
    attachLocal(next,record,files);
    next.records.push(record);added++;
  }
  if(added){
    next.records.sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
    store.data.records=next.records;
    store.data.localOriginals=next.localOriginals;
    try{store.save();}catch(error){Object.assign(store.data,before);throw error;}
  }
  return {added,skipped:input.notes.length-added};
}

// The local source ID and version are stable across retries. No interactive capture,
// Agent dispatch or transcription is involved in the bundle import route.
export async function localTransfer(account,input,epoch){
  if(!account.session||!account.store||!account.current(epoch))fail('Sign in again.',401);
  const destination=account.store;
  const path=join(account.directory,'workspace.json');
  if(!existsSync(path))return {count:0};
  const data=JSON.parse(readFileSync(path,'utf8'));
  if(data.owner)return {count:0};
  // Old archives may never have opened in this version. Derive the same
  // source on every attempt without writing to an inactive workspace.
  restoreUpdateDraft(data);
  data.localID ||= legacyLocalID(account.directory);
  const notes=visible(data).filter(row=>!untouched(row));
  const revision=digest(JSON.stringify([account.workspaceKey,data.localID,notes.map(r=>[r.id,r.version])]));
  if(!input.choice)return {count:destination.data.localDecision===revision?0:notes.length,revision};
  if(input.revision!==revision)fail('The workspace changed. Review the notes again.',409);
  if(!['merge','separate'].includes(input.choice))fail('Choose how to keep local notes.');
  let copied=0,conflicts=0;
  if(input.choice==='merge'){
    for(const row of notes){
      const assets=row.assets||[];
      const body={source:{realm:'https://local.tormie.invalid',user_id:data.localID},text_only:false,records:[{
        source_record_id:row.id,source_version:row.version,text:row.text,captured_at:row.createdAt,
        tags:row.tags||[],kind:assets.length?'file':'text',meta:{...row.meta,source:'macos-local'},assets
      }]};
      const submit=async()=> (await account.signedInRequest('records/bundle-import',{method:'POST',body},epoch)).results[0];
      let result=await submit();
      const uploadedAssets=new Map();
      if(result.status==='originals_required'){
        for(const asset of assets.filter(item=>result.original_ids.includes(item.id))){
          const upload=await account.signedInRequest('assets',{method:'POST',body:original(data,asset),
            receipt:'mac-local-'+asset.id,filename:encodeURIComponent(asset.filename),sha256:asset.sha256,contentType:asset.mime_type},epoch);
          if(upload.asset?.sha256!==asset.sha256||(upload.asset.user_id&&upload.asset.user_id!==destination.data.owner.id))fail('Original upload could not be verified.',409);
          if(upload.asset?.id)uploadedAssets.set(asset.id,upload.asset.id);
        }
        result=await submit();
      }
      if(['imported','updated','originals_restored','already_present'].includes(result.status)){
        copied++;
        const derivedAssets=assets.filter(asset=>typeof asset.derived_text==='string'&&asset.derived_text.trim());
        if(derivedAssets.length&&result.record_id){
          let serverAssets=null;
          for(const asset of derivedAssets){
            let serverAssetId=uploadedAssets.get(asset.id);
            if(!serverAssetId){
              if(serverAssets===null)serverAssets=(await account.signedInRequest('records/'+result.record_id,{},epoch))?.record?.assets||[];
              const match=serverAssets.find(item=>item.sha256===asset.sha256&&item.filename===asset.filename)||serverAssets.find(item=>item.sha256===asset.sha256);
              serverAssetId=match?.id;
            }
            if(!serverAssetId)continue;
            const derivedText=asset.derived_text.trim().slice(0,120000);
            await account.signedInRequest('assets/'+serverAssetId+'/derived-text',{method:'PUT',body:{
              provider:typeof asset.derived_provider==='string'&&/^[a-z0-9-]{1,40}$/u.test(asset.derived_provider)?asset.derived_provider:'macos-vision',text:derivedText,
            }},epoch);
          }
        }
      }
      else conflicts++;
    }
    if(copied&&account.current(epoch,destination))void account.synchronize();
  }
  if(!account.current(epoch,destination))fail('The account changed.',409);
  if(!conflicts){destination.data.localDecision=revision;destination.save();}
  return {copied,conflicts};
}
