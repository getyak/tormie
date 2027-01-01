import {recentTags,isInternalSourceTag} from './record-tags.mjs';
import {translator,activeTranslator} from './interface-language.mjs';
const say=(key,args)=>activeTranslator()(key,args);

function menuTranslator(){
 const lang=globalThis.document?.documentElement?.lang;
 try{return translator(['en','zh-Hans','zh-Hant','ja'].includes(lang)?lang:'en');}catch{return translator('en');}
}
// Counts are announced by assistive technology, so one note reads as one note.
function noteCount(t,count){const value=Number(count);return value===1?t('tags.oneNote'):t('tags.notes',{count:value.toLocaleString()});}

// Service-backed reading state; no drafts, credentials or record text are persisted here.
export function createTagNavigation({request,getOwner,getQuery,onChange,icon,escape:esc,onSelect}) {
  let owner=getOwner(),directoryRequest=0,pageRequest=0,refreshPending=false,failedLoad=null;
  const state={open:false,filter:'',catalog:null,directoryError:'',directoryLoading:false,expanded:new Set(),scope:null,records:[],total:0,cursor:null,loading:false,error:'',catalogSource:'service',catalogComplete:true,pageSource:'service',pageComplete:true};
  function reset(){refreshPending=false;failedLoad=null;directoryRequest++;pageRequest++;owner=getOwner();Object.assign(state,{open:false,filter:'',catalog:null,directoryError:'',directoryLoading:false,expanded:new Set(),scope:null,records:[],total:0,cursor:null,loading:false,error:''});}
  const valid=(identity,sequence,kind)=>identity===getOwner()&&sequence===(kind==='directory'?directoryRequest:pageRequest);
  const refreshLanguage=()=>{if(state.open||state.scope)onChange();};
  if(typeof window!=='undefined')window.addEventListener('tormie-interface-change',refreshLanguage);
  async function catalog(){const identity=getOwner(),sequence=++directoryRequest;owner=identity;state.directoryLoading=true;state.directoryError='';onChange();try{const result=await request('records/tags');if(!valid(identity,sequence,'directory'))return;state.catalog=result.tags;state.catalogSource=result.source==='local'?'local':'service';state.catalogComplete=result.complete!==false;}catch(error){if(valid(identity,sequence,'directory'))state.directoryError=error.message;}finally{if(valid(identity,sequence,'directory')){state.directoryLoading=false;onChange();}}}
  async function load(more=false,refresh=false){
    if(!state.scope||more&&(state.loading||!state.cursor))return;
    const identity=getOwner(),sequence=++pageRequest,scope=state.scope,query=getQuery(),target=refresh?state.records.length:0;
    const current=()=>valid(identity,sequence,'page')&&state.scope===scope&&getQuery()===query;
    state.loading=true;state.error='';failedLoad=null;if(!more&&!refresh)state.records=[];onChange();
    try{
      let cursor=more?state.cursor:null,records=[],result;const seen=new Set(cursor?[cursor]:[]);
      do{
        const params=new URLSearchParams({tag:scope,q:query});
        if(query){params.set('match','keywords');params.set('timezone',Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC');}
        if(cursor)params.set('cursor',cursor);
        result=await request('records/tag-page?'+params);if(!current())return;
        if(result.tag_scope!==scope)throw new Error(say('tags.scopeUnverified'));
        records.push(...result.records);cursor=result.next_cursor||null;
        if(cursor&&seen.has(cursor))throw new Error(say('tags.nextPageUnverified'));if(cursor)seen.add(cursor);
      }while(refresh&&cursor&&records.length<target);
      if(!current())return;
      state.records=[...new Map([...(more?state.records:[]),...records].map(item=>[item.id,item])).values()];state.total=result.total;state.cursor=cursor;state.pageSource=result.source==='local'?'local':'service';state.pageComplete=result.complete!==false;
    }catch(error){if(current()){state.error=error.message;failedLoad={more,refresh};}}
    finally{if(current()){state.loading=false;onChange();if(refreshPending&&!state.error){refreshPending=false;void load(false,true);}}}
  }
  function select(path){for(let index=path.indexOf('/');index>=0;index=path.indexOf('/',index+1))state.expanded.add(path.slice(0,index));state.open=true;refreshPending=false;failedLoad=null;if(!state.catalog&&!state.directoryLoading)void catalog();pageRequest++;state.scope=path;state.records=[];state.total=0;state.cursor=null;state.error='';return onSelect?onSelect(path):load();}
  function clear(){refreshPending=false;failedLoad=null;pageRequest++;state.scope=null;state.records=[];state.total=0;state.cursor=null;state.loading=false;state.error='';}
  function queryChanged(){refreshPending=false;failedLoad=null;pageRequest++;state.records=[];state.cursor=null;state.total=0;state.error='';state.loading=true;}
  function toggle(){state.open=!state.open;onChange();if(state.open)void catalog();}
  function close(){if(!state.open)return;state.open=false;onChange();}
  function setFilter(value){state.filter=value;onChange();}
  function branch(path){state.expanded.has(path)?state.expanded.delete(path):state.expanded.add(path);onChange();}
  function recordDeleted(id){
    // A delayed tag page/directory belongs to the pre-deletion snapshot.
    pageRequest++;directoryRequest++;refreshPending=false;failedLoad=null;
    state.loading=false;state.directoryLoading=false;
    const visible=state.records.some(record=>record.id===id);state.records=state.records.filter(record=>record.id!==id);
    if(visible)state.total=Math.max(0,state.total-1);
  }
  function dirty(){if(owner!==getOwner()){reset();return;}if(state.open)void catalog();if(state.scope&&!onSelect){if(state.loading)refreshPending=true;else void load(false,true);}}
  function markup(){
    if(!state.open)return '';
    const t=menuTranslator();
    const filter=state.filter.trim().toLocaleLowerCase(),catalog=(state.catalog||[]).filter(tag=>!isInternalSourceTag(tag.path)),paths=new Set(catalog.map(tag=>tag.path)),children=new Map();
    for(const tag of catalog){const parent=tag.parent&&paths.has(tag.parent)?tag.parent:null;const list=children.get(parent)||[];list.push(tag);children.set(parent,list);}
    const row=(tag,depth=0)=>{
      const branch=children.has(tag.path)&&!filter,expanded=state.expanded.has(tag.path),current=state.scope===tag.path;
      const glyph=branch?`<button id="tag-branch-${esc(encodeURIComponent(tag.path))}" class="tag-branch" data-action="tag-branch" data-tag="${esc(tag.path)}" aria-label="${esc(expanded?t('tags.collapse',{tag:tag.path}):t('tags.expand',{tag:tag.path}))}" aria-expanded="${expanded}"><span class="tag-branch-hash" aria-hidden="true">${icon('hash',14)}</span><span class="tag-branch-arrow" aria-hidden="true">${icon(expanded?'down':'right',12)}</span></button>`:`<span class="tag-leaf" aria-hidden="true">${icon('hash',14)}</span>`;
      const nested=branch&&expanded?`<div class="tag-children">${children.get(tag.path).map(child=>row(child,depth+1)).join('')}</div>`:'';
      return `<div class="tag-node" style="--tag-depth:${Math.min(depth,4)}"><div class="tag-row${current?' current':''}">${glyph}<button id="tag-path-${esc(encodeURIComponent(tag.path))}" class="tag-path${current?' current':''}" data-action="select-tag" data-tag="${esc(tag.path)}" aria-label="${esc(tag.path)}, ${noteCount(t,tag.count)}" ${current?'aria-current="page"':''}><span class="tag-name" title="${esc(tag.path)}">${esc(filter?tag.path:tag.name)}</span><span class="tag-count" aria-hidden="true">${Number(tag.count).toLocaleString()}</span></button></div>${nested}</div>`;
    };
    const rows=filter?catalog.filter(tag=>tag.path.toLocaleLowerCase().includes(filter)).map(tag=>row(tag)).join(''):(children.get(null)||[]).map(tag=>row(tag)).join('');
    const recent=filter?[]:recentTags(catalog,5);
    const shortcuts=recent.length?`<div class="tag-recent" role="group" aria-label="${esc(t('tags.recent'))}"><p>${esc(t('tags.recent'))}</p>${recent.map(tag=>`<button type="button" id="tag-recent-${esc(encodeURIComponent(tag.path))}" data-action="select-tag" data-tag="${esc(tag.path)}" title="${esc(tag.path)}" ${state.scope===tag.path?'aria-current="page"':''}>${esc(tag.path)}</button>`).join('')}</div>`:'';
    return `<section class="tag-directory" aria-label="${esc(t('tags.directory'))}"><label class="tag-search">${icon('search',13)}<input id="tag-query" type="search" aria-label="${esc(t('tags.find'))}" placeholder="${esc(t('tags.find'))}" value="${esc(state.filter)}" autocomplete="off"></label>${shortcuts}<div class="tag-list" aria-label="${esc(t('tags.available'))}">${rows||(!state.directoryLoading&&!state.directoryError?`<p class="tag-message">${esc(filter?t('tags.noMatch'):t('tags.empty'))}</p>`:'')}${state.directoryLoading&&!state.catalog?`<p class="tag-message" role="status">${esc(t('tags.loading'))}</p>`:''}</div>${state.catalogSource==='local'?`<p class="tag-message" role="status">${esc(t(state.catalogComplete?'tags.localComplete':'tags.localLoading'))}</p>`:''}${state.directoryError?`<p class="tag-message" role="status">${esc(state.directoryError)}</p><button class="tag-retry" data-action="retry-tags">${esc(t('tags.retry'))}</button>`:''}</section>`;
  }
  function scopeMarkup(){const t=menuTranslator();return state.scope?`<div class="tag-scope"><span class="tag-scope-name">${icon('hash',13)}<span>${esc(state.scope.slice(1))}</span></span><span class="tag-scope-count" role="status">${state.loading?esc(t('tags.loadingShort')):esc(noteCount(t,state.total))}${state.pageSource==='local'&&!state.pageComplete?esc(t('tags.stillLoading')):''}</span><button id="clear-tag-filter" data-action="clear-tag-filter" aria-label="${esc(t('tags.clearFilter'))}" title="${esc(t('tags.back'))}">${icon('close',14)}</button></div>`:'';}
  function resultMarkup(){const t=menuTranslator();return state.error?`<div class="tag-result-state" role="status"><p>${esc(state.error)}</p><button data-action="retry-tagged" aria-label="${esc(t('tags.retryTagged'))}">${esc(t('tags.retry'))}</button></div>`:state.loading&&!state.records.length?'<p class="tag-result-state" role="status">'+esc(t('tags.finding'))+'</p>':'';}
  return {state,reset,catalog,load,recordDeleted,retry:()=>load(failedLoad?.more||false,failedLoad?.refresh||false),select,clear,queryChanged,toggle,close,setFilter,branch,dirty,markup,scopeMarkup,resultMarkup};
}
