import { mkdirSync, existsSync, lstatSync, readFileSync, writeFileSync, renameSync, unlinkSync, realpathSync, readdirSync, openSync, closeSync, fsyncSync, constants } from 'node:fs';
import { join, resolve } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

const failure = (message,status=400) => Object.assign(new Error(message),{status});
const uuid = value => typeof value === 'string' && /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(value);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const MAX_ORIGINAL_BYTES = 30 * 1024 * 1024;

// Unsent editor content is separate from saved records and the delivery outbox.
export class ClientDraftStore {
  constructor(store,{isCurrent=()=>true,validateKey=null}={}) {
    this.store=store;this.isCurrent=isCurrent;this.validateKey=validateKey;
    this.assetDirectory=join(store.directory,'client-originals');
    if(existsSync(this.assetDirectory)&&lstatSync(this.assetDirectory).isSymbolicLink())throw failure('The original-file directory could not be verified.',409);
    mkdirSync(this.assetDirectory,{recursive:true,mode:0o700});
    if(resolve(realpathSync(this.assetDirectory))!==resolve(realpathSync(store.directory),'client-originals'))throw failure('The original-file directory could not be verified.',409);
    store.data.clientDrafts ||= {};
    store.data.clientOriginals ||= {};
  }
  flush(){
    this.store.save();
    for(const path of [this.store.path,this.store.directory]){const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);try{fsyncSync(fd);}finally{closeSync(fd);}}
  }
  directoryGuard(){if(lstatSync(this.assetDirectory).isSymbolicLink()||resolve(realpathSync(this.assetDirectory))!==resolve(realpathSync(this.store.directory),'client-originals'))throw failure('The original-file directory could not be verified.',409);}
  guard(){if(!this.isCurrent())throw failure('The workspace changed before this draft could be opened.',409);}
  key(value){if(typeof value!=='string'||!value||value.length>1500||['__proto__','constructor','prototype'].includes(value)||/[\x00-\x1f]/.test(value))throw failure('The draft identity is invalid.');this.validateKey?.(value);return value;}
  file(id){if(!uuid(id))throw failure('The original identity is invalid.');return join(this.assetDirectory,id);}
  read(key){this.guard();this.key(key);const entry=Object.hasOwn(this.store.data.clientDrafts,key)?this.store.data.clientDrafts[key]:null;return entry?structuredClone(entry.value):null;}
  keys(){this.guard();return Object.keys(this.store.data.clientDrafts).filter(key=>{try{this.key(key);return true;}catch{return false;}});}
  save(key,value){
    this.guard();this.key(key);
    const data=JSON.stringify(value);if(data===undefined||Buffer.byteLength(data)>4*1024*1024)throw failure('This draft is too large to keep.',413);
    const previous=this.store.data.clientDrafts[key];
    this.store.data.clientDrafts[key]={value:JSON.parse(data),updatedAt:new Date().toISOString()};
    try{this.flush();}catch(error){if(previous)this.store.data.clientDrafts[key]=previous;else delete this.store.data.clientDrafts[key];throw error;}
    return {saved:true};
  }
  remove(key,options={}){this.guard();this.key(key);const previous=this.store.data.clientDrafts[key];if(Object.hasOwn(options,'expectedKey')){const expected=options.expectedKey;if(expected!==null&&(typeof expected!=='string'||expected.length>200))throw failure('The draft revision is invalid.');if(previous&&(previous.value?.key??null)!==expected)return {removed:false,changed:true};}delete this.store.data.clientDrafts[key];try{this.flush();}catch(error){if(previous)this.store.data.clientDrafts[key]=previous;throw error;}return {removed:true};}
  putAsset(id,bytes,type='application/octet-stream'){
    this.guard();this.directoryGuard();const file=this.file(id);const data=Buffer.from(bytes);
    if(!data.length||data.length>MAX_ORIGINAL_BYTES)throw failure('This original is empty or too large (30 MB maximum).',413);
    if(typeof type!=='string'||type.length>200||/[\r\n\x00]/.test(type))throw failure('The original file type is invalid.');
    const sha256=hash(data);
    if(existsSync(file)){
      if(!lstatSync(file).isFile()||lstatSync(file).isSymbolicLink())throw failure('This original file could not be verified.',409);
      if(hash(readFileSync(file))!==sha256)throw failure('This original identity already contains different bytes.',409);
    }else{
      const files=readdirSync(this.assetDirectory).map(name=>{const stat=lstatSync(join(this.assetDirectory,name));if(stat.isSymbolicLink()||!stat.isFile())throw failure('The original-file directory could not be verified.',409);return stat;});
      if(files.length>=2048||files.reduce((sum,stat)=>sum+stat.size,0)+data.length>512*1024*1024)throw failure('Local original storage is full. Keep this original in the tab and download it.',507);
      const temporary=file+'.'+randomUUID()+'.new';
      try{writeFileSync(temporary,data,{mode:0o600,flag:'wx'});const fd=openSync(temporary,constants.O_RDONLY|constants.O_NOFOLLOW);try{fsyncSync(fd);}finally{closeSync(fd);}this.guard();this.directoryGuard();renameSync(temporary,file);const directoryFd=openSync(this.assetDirectory,constants.O_RDONLY|constants.O_NOFOLLOW);try{fsyncSync(directoryFd);}finally{closeSync(directoryFd);}}finally{if(existsSync(temporary))unlinkSync(temporary);}
    }
    const previous=this.store.data.clientOriginals[id];this.store.data.clientOriginals[id]={type,size:data.length,sha256};
    try{this.flush();}catch(error){if(previous)this.store.data.clientOriginals[id]=previous;else delete this.store.data.clientOriginals[id];throw error;}
    return {id,type,size:data.length,sha256};
  }
  readAsset(id){
    this.guard();this.directoryGuard();const file=this.file(id);const known=this.store.data.clientOriginals[id];
    if(existsSync(file)&&(!lstatSync(file).isFile()||lstatSync(file).isSymbolicLink()))throw failure('This original file could not be verified.',409);
    if(!known||!existsSync(file))throw failure('This original file is unavailable.',404);
    const bytes=readFileSync(file);if(bytes.length!==known.size||hash(bytes)!==known.sha256)throw failure('This original file changed unexpectedly.',409);
    return {bytes,type:known.type};
  }
}
