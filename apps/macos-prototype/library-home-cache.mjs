import {randomUUID} from 'node:crypto';
import {readFileSync,writeFileSync,renameSync,rmSync} from 'node:fs';
import {join} from 'node:path';

// Account-scoped first screens only. Never persist queries, Words source
// previews, page bodies or credentials. Cached UI never authorizes writes.
const path = store => join(store.directory,'library-home-v1.json');
const owner = store => JSON.stringify([store.data.owner.origin,store.data.owner.id]);
const states = new WeakMap();
function state(store){
  if(states.has(store))return states.get(store);
  let data={};
  try{
    const saved=JSON.parse(readFileSync(path(store),'utf8'));
    if(saved.owner===owner(store)&&saved.data&&typeof saved.data==='object')data=saved.data;
  }catch{}
  const value={data,seq:new Map()};
  states.set(store,value);
  return value;
}
export function libraryHome(store,caps){
  if(!store?.directory || !store.data.owner)return {};
  return Object.fromEntries(Object.entries(state(store).data).filter(([key])=>
    key==='gallery'?caps.library_pages:key==='collections'?caps.library_collections:key.startsWith('words:')&&caps.note_words));
}
export function beginHomeRead(store,route,method,body){
  if(!store?.directory || !store.data.owner || !route.startsWith('library/'))return;
  const key=route==='library/pages/list'&&!body?.trash&&!body?.query&&!body?.offset&&!body?.limit?'gallery':
    route==='library/words'&&method==='POST'&&!body?.term&&!body?.offset&&body?.timeline&&body.limit===20?
      'words:'+body.timezone+':'+body.sort:
    route==='library/collections/browse'&&!body?.query&&!body?.category&&!body?.offset?'collections':null;
  const invalidates=method==='POST'&&/^library\/(contacts\/(save|notes\/add)|changes\/[^/]+\/confirm|pages\/(create|update|restore|delete|rollback)|collections\/(define|put|log_film|remove))$/.test(route);
  if(!key&&!invalidates)return;
  const saved=state(store),stamp=Symbol();
  if(key)saved.seq.set(key,stamp);
  return (result,status)=>{
    if(key&&saved.seq.get(key)!==stamp)return;
    const slot=key||(route.startsWith('library/pages/')?'gallery':'collections');
    const old=saved.data[slot];
    if([401,403,404].includes(status)||invalidates){
      saved.seq.delete(slot);delete saved.data[slot];
    }else if(result&&Array.isArray(result.items)){
      if(JSON.stringify(old)===JSON.stringify(result))return;
      saved.data[slot]=result;
    }else return;
    const tmp=path(store)+'.'+randomUUID();
    try{
      let data=JSON.stringify({owner:owner(store),data:saved.data});
      while(Buffer.byteLength(data)>512*1024){
        delete saved.data[Object.keys(saved.data)[0]];
        data=JSON.stringify({owner:owner(store),data:saved.data});
      }
      writeFileSync(tmp,data,{mode:0o600});renameSync(tmp,path(store));
    }catch{try{rmSync(tmp,{force:true});}catch{}}
  };
}
