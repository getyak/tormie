import { libraryHeader, toggleLibrarySearch } from './desktop-library-header.mjs';
import { pageButton as button, spaceCard, spaceMenu as menu, spaceActions, refreshSpacePin } from './desktop-space-view.mjs';
import { wordCover } from './desktop-words.mjs';
import { icon } from './desktop-icons.mjs';
import { stamp, spaceCover, glyph } from './desktop-spaces.mjs';
import { escapeHTML as esc } from './api.mjs';
import { activeTranslator, documentLanguage } from './interface-language.mjs';

const date = value => new Date(value).toLocaleString(documentLanguage(),{dateStyle:'medium',timeStyle:'short'});
const pageCommands = [
  {action:'edit',symbol:'edit',label:'library.edit'},
  {action:'history',symbol:'history',label:'library.versionHistory'},
  {action:'delete',symbol:'trash',label:'library.moveToTrash'}
];
const historyOnly = pageCommands.filter(command=>command.action==='history');
const allowed = new Set('style main header footer section article aside nav div span p h1 h2 h3 h4 h5 h6 a em strong b i u small time mark br hr code pre blockquote q cite details summary figure figcaption ul ol li dl dt dd table thead tbody tr th td img sup sub'.split(' '));

// Parse in inert template content. Never insert imported nodes into the workspace.
function preview(page) {
  const policy = `default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; ${page.reviewed?"script-src 'unsafe-inline'":''}`;
  const head = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><meta name="referrer" content="no-referrer">`;
  if(page.reviewed){
    const nonce=document.querySelector('script[src="/app.mjs"][nonce]')?.nonce;
    if(!nonce)return head+page.content;
    const source=document.createElement('template');
    source.innerHTML=page.content;
    for(const script of source.content.querySelectorAll('script:not([src])'))script.setAttribute('nonce',nonce);
    return head+source.innerHTML;
  }
  const template=document.createElement('template');
  template.innerHTML=page.content;
  for(const node of template.content.querySelectorAll('*')){
    if(node.namespaceURI!=='http://www.w3.org/1999/xhtml'||!allowed.has(node.localName)){node.remove();continue;}
    for(const attr of [...node.attributes]){
      if(['style','class','id','alt','title','lang','dir','open','width','height'].includes(attr.name))continue;
      if(node.localName==='img' && attr.name==='src' && /^data:image\/(png|jpeg|gif|webp);base64,/i.test(attr.value))continue;
      if(node.localName==='a' && attr.name==='href' && /^#[\w-]+$/.test(attr.value)){
        node.setAttribute('href','about:srcdoc'+attr.value);
        continue;
      }
      node.removeAttribute(attr.name);
    }
  }
  // about:srcdoc resolves fragment links against the parent. Use a local fragment base.
  return head+template.innerHTML;
}

function blockHTML(content,thumbnail=false) {
  const blocks=JSON.parse(content);
  const max=blocks.reduce((v,b)=>b.type==='bar'?Math.max(v,b.value):v,1);
  return blocks.map((b,i)=>{
    const text=esc(b.text);
    if(b.type==='heading')return `<h2>${text}</h2>`;
    if(b.type==='detail')return `<details><summary>${esc(b.label)}</summary><p>${text}</p></details>`;
    if(b.type==='check'&&thumbnail)return `<div>${b.checked?'☑':'☐'} ${text}</div>`;
    if(b.type==='bar'&&thumbnail)return `<div>${text} <strong>${b.value}</strong><div style="height:6px;border-radius:3px;background:#709e85;width:${b.value/max*100}%"></div></div>`;
    if(b.type==='check')return `<label><input type="checkbox" data-check="${i}" ${b.checked?'checked':''}> ${text}</label>`;
    if(b.type==='bar')return `<div class="pg-bar">${text} <strong>${b.value}</strong><meter value="${b.value}" max="${max}"></meter></div>`;
    return `<p>${text}</p>`;
  }).join('');
}

// Chat shows the exact delivered revision. It never grants script or state access.
export function chatSpacePreview(page){
  const content=page.format==='blocks'?
    '<style>body{font:16px/1.55 system-ui;color:#24352f;padding:10px 24px}h2{font-size:21px;margin:6px 0}p{white-space:pre-wrap;margin:6px 0}label,meter{display:block}meter{width:100%}</style>'+blockHTML(page.content,true):
    page.content;
  return preview({content,reviewed:false})+'<style>html,body{overflow:hidden!important}*{animation:none!important;transition:none!important}</style>';
}

export function mountPages({root,call,cache=new Map(),current,pageID,onWords,wordPin,sections='',newSpace=false,onView=()=>{},onChange=()=>{},initial={}}) {
  const t=(key,args)=>activeTranslator()(key,args);
  const container=document.createElement('div');
  container.className='library-content pg';
  root.replaceChildren(container);
  const controller=new AbortController(), {signal}=controller;
  const valid=()=>!signal.aborted && current();
  const get=selector=>container.querySelector(selector);
  let originalDraft,returnCard;
  let page, mode, trash=!!initial.trash, offset=Number.isSafeInteger(initial.offset)&&initial.offset>0?initial.offset:0, query=typeof initial.query==='string'?initial.query:'', historyOffset=0, busy=false, draftKey, snapshot, checking=false;
  const startID=pageID||(typeof initial.pageID==='string'&&initial.pageID?initial.pageID:undefined);
  let restoreScroll=Number.isSafeInteger(initial.scroll)&&initial.scroll>0?initial.scroll:0;
  const consumeRestore=()=>{if(!restoreScroll)return;const y=restoreScroll;restoreScroll=0;root.scrollTop=y;};
  const request=async(action,body,key)=>{
    const result=await call('/library/pages/'+action,{method:'POST',body,idempotencyKey:key,signal});
    if(key&&valid()){
      cache.delete('gallery');cache.delete('preview:'+body.id);
      if(action!=='state')onChange();
    }
    return result;
  };
  let previews;
  // Only visible Library cards request content. The message handler below accepts
  // writes solely from a direct reader frame, never from a grid preview.
  function showPreviews(items){
    const work=new AbortController();
    const observer=new IntersectionObserver(entries=>{
      for(const entry of entries){
        if(!entry.isIntersecting)continue;
        const art=entry.target;
        observer.unobserve(art);
        const row=items.find(item=>item.id===art.parentElement?.dataset.id);
        if(row)void renderThumbnail(art,row,work.signal);
      }
    },{root});
    for(const art of container.querySelectorAll('[data-page=open] .space-art'))observer.observe(art);
    previews=()=>{work.abort();observer.disconnect();};
  }
  async function renderThumbnail(art,row,stop){
    try{
      const old=cache.get('preview:'+row.id);
      const doc=old?.revision===row.revision&&old.state_revision===row.state_revision?old:await call('/library/pages/read?full=1',{method:'POST',body:{id:row.id},signal:stop});
      if(!valid()||stop.aborted||!art.isConnected||doc.revision!==row.revision)return;
      if(!doc.reviewed&&doc.content.length<128000&&cache.size<64)cache.set('preview:'+row.id,doc);
      const content=doc.format==='blocks'?`<style>body{margin:0;padding:5% 6%;font:39px/1.45 system-ui;color:#25342d;overflow-wrap:anywhere}h2,p{margin:0 0 .4em}h2{font-size:1.18em}label,meter{display:block}p{white-space:pre-wrap}</style>${blockHTML(doc.content,true)}`:doc.content;
      const reviewed=doc.format==='html'&&doc.reviewed===true;
      let html=preview({content,reviewed});
      if(!reviewed){
        const template=document.createElement('template');
        template.innerHTML=html;
        // Give unstyled text an actual reading size inside the scaled, isolated preview.
        if(doc.format==='html'&&!template.content.querySelector('style,[style],img,table,pre,details')){
          html+='<style>body{margin:0;padding:6%;font:44px/1.45 system-ui;color:#34483e;background:#f4f6f2;overflow-wrap:anywhere}h1,h2,h3,p{margin:0 0 .5em}h1,h2,h3{font-size:1.15em}</style>';
        }
        for(const node of template.content.querySelectorAll('style'))node.remove();
        if(!template.content.textContent.trim()&&!template.content.querySelector('img[src]'))return;
      }
      const frame=document.createElement('iframe');
      frame.setAttribute('sandbox',reviewed?'allow-scripts':'');
      if(reviewed)frame.addEventListener('load',()=>{
        if(valid()&&!stop.aborted&&frame.isConnected)frame.contentWindow.postMessage({
          type:'tormie.page.state',readOnly:true,revision:doc.state_revision,data:JSON.parse(doc.state_json)
        },'*');
      },{once:true,signal:stop});
      frame.setAttribute('aria-hidden','true');
      frame.setAttribute('inert','');
      frame.tabIndex=-1;
      frame.referrerPolicy='no-referrer';
      frame.srcdoc=html+'<style>html,body{overflow:hidden!important}*{animation:none!important;transition:none!important}</style>';
      art.replaceChildren(frame);
    }catch{ /* The local cover remains available without a preview. */ }
  }
  function paint(body,wide=false){
    if(!valid())return;
    previews?.();previews=undefined;
    container.classList.toggle('pg-wide',wide);
    container.innerHTML=body+'<p role="status"></p>';
    root.scrollTop=0;
    get('h1')?.focus({preventScroll:true});
  }
  async function run(work){
    if(busy||!valid())return;
    busy=true;
    container.setAttribute('aria-busy','true');
    try{await work();}
    catch(e){if(valid())get('[role=status]').textContent=e.message||t('library.spacesLoadError');}
    finally{busy=false;container.removeAttribute('aria-busy');}
  }
  const pager=(start,next)=>`<div class="pg-actions">${start?button('prev',esc(t('library.previous'))):''}${next!=null?button('next',esc(t('library.next'))):''}</div>`;
  const version=row=>`v${row.revision} · ${esc(date(row.updated_at))} · ${esc(row.format==='blocks'?t('library.formatBlocks'):row.reviewed?t('library.formatReviewed'):t('library.formatStatic'))}`;
  const toggleSearch=()=>toggleLibrarySearch(container,query,()=>{query='';offset=0;return list();});
  container.addEventListener('keydown',e=>{
    if(e.key!=='Escape'||e.defaultPrevented||get('.space-delete[open]'))return;
    if(!e.isComposing&&get('form[data-search]:not([hidden])')){e.preventDefault();e.stopPropagation();void run(toggleSearch);}
  },{signal});
  let agentGrants=[];
  const accessRows=(current,agents)=>[{id:'tormie',name:t('library.tormieAgent'),mode:current},...agents].map(agent=>{
    const name=agent.name+(agent.host_name?' · '+agent.host_name:''),label=esc(t('library.agentAccessLabel',{name}));
    return `<label class="pg-access"><span>${label}</span>
      <select aria-label="${label}" data-agent-id="${esc(agent.id)}" data-mode="${esc(agent.mode||'off')}">
       ${[['off','library.accessOff'],['create','library.accessCreate'],['read','library.accessRead'],['write','library.accessWrite'],['edit','library.accessEdit']]
         .map(([key,id])=>`<option value="${key}" ${key===agent.mode?'selected':''}>${esc(t(id))}</option>`).join('')}
      </select></label>`;
  }).join('');
  function loadGrants(access){
    agentGrants=access.agents||[];
    cache.set('spaceAgents',agentGrants);
    const rows=get('[data-space-agents]');
    if(rows&&get('.space-permissions')?.hidden)rows.innerHTML=accessRows(access.mode,agentGrants);
  }
  const listSnapshot=data=>JSON.stringify([query,trash,offset,data]);
  async function list(){
    const [result,access]=await Promise.all([request('list',{trash,offset,...(query?{query}:{})}),call('/library/pages/access',{signal})]);
    if(!valid())return;
    loadGrants(access);
    if(!query&&!offset&&!trash){cache.set('gallery',result);cache.set('galleryMode',access.mode);}
    if(!page && get('.space-grid') && snapshot===listSnapshot(result) && mode===access.mode)return;
    drawList(result,access.mode);
  }
  function drawList(result,accessMode){
    page=null;
    snapshot=listSnapshot(result);
    mode=accessMode;
    if(!result.items.length && offset){offset=0;return list();}
    onView('',!trash&&!query&&!offset&&result.next_offset==null?result.items:undefined);
    const includeWords=onWords&&!trash&&!offset&&['Words',t('library.words')].some(name=>name.toLowerCase().includes(query.toLowerCase()));
    const rows=[...result.items];
    // Older services and cached first screens may still be in recent-only order.
    if(!trash)rows.sort((a,b)=>Number(b.pinned)-Number(a.pinned));
    if(includeWords)rows.splice(wordPin?.pinned?0:rows.filter(row=>row.pinned).length,0,{id:'words'});
    const cards=rows.map(row=>{
      if(row.id==='words')return wordCover(wordPin?.pinned);
      const when=row.viewed_at||row.created_at||row.updated_at;
      const status=t(row.viewed_at?'library.viewed':row.created_at?'library.created':'library.space');
      return spaceCard(row,{
        open:'open',art:spaceCover(row),detail:status+' · '+date(when),commands:pageCommands
      });
    }).join('');
    const options=menu(button('access',icon('settings',16)+esc(t('library.agentAccess')))+(!trash?button('trash',icon('trash',16)+esc(t('nav.trash'))):''));
    paint(`${libraryHeader({section:'spaces',sections,query,options,trash})}
      <section class="space-permissions" hidden>
        <div data-space-agents>${accessRows(mode,agentGrants)}</div>
        <small>${esc(t('library.accessNote'))}</small>
      </section>
      <div class="pg-rows space-grid" aria-label="${esc(trash?t('nav.trash'):t('library.spacesByRecent'))}">${cards||`<div class="library-empty"><span>${glyph('spaces',24)}</span><h2>${esc(query?t('library.noMatchingSpaces'):trash?t('library.trashEmpty'):t('library.createSpace'))}</h2>
        ${!trash&&!query?'<p>'+esc(t('library.spacesEmptyHint'))+'</p>'+button('new',esc(t('library.createSpace'))):''}</div>`}</div>
      ${pager(offset,result.next_offset)}`);
    if(!trash)showPreviews(result.items);
    if(returnCard){
      const {id,scroll}=returnCard;
      returnCard=undefined;restoreScroll=0;
      root.scrollTop=scroll;
      get('[data-page=open][data-id="'+CSS.escape(id)+'"]')?.closest('.space-card').querySelector('summary')?.focus({preventScroll:true});
    }
    consumeRestore();
  }
  const back=()=>button('list',icon('left',17)+esc(trash?t('nav.trash'):t('nav.library')),'class="library-back"');
  async function open(id,track=true){
    const slot='preview:'+id;
    const cached=cache.get(slot);
    if(cached&&!cached.deleted&&!cached.reviewed&&cached.id===id)drawPage(cached);
    let result;
    try{result=await request(track?'read?full=1&view=1':'read?full=1',{id});}
    catch(error){
      if(valid()&&[401,403,404,410].includes(error.status)){
        cache.delete(slot);cache.delete('gallery');page=undefined;
        paint(back());
      }
      throw error;
    }
    if(!valid())return;
    if(!result.reviewed&&!result.deleted&&result.content.length<128000&&cache.size<64)cache.set(slot,result);
    else cache.delete(slot);
    if(page===cached&&cached&&cached.revision===result.revision&&cached.state_revision===result.state_revision&&cached.reviewed===result.reviewed)return;
    drawPage(result);
  }
  function drawPage(result){
    returnCard=undefined;
    const id=result.id;
    page=result;
    trash=page.deleted;
    onView(id);
    snapshot=null;
    paint(`<div class="library-title space-toolbar">${back()}<h1 tabindex="-1">${stamp(page)}<span>${esc(page.title)}</span></h1>
      <div class="pg-actions">${onWords&&!page.deleted?button('words',esc(t('library.words')),`class="space-words" title="${esc(t('library.wordsFromNotes'))}"`):''}${spaceActions(page,page.deleted?historyOnly:pageCommands,'<small class="space-version">'+version(page)+'</small>')}</div></div>
      ${page.format==='html'?'<iframe referrerpolicy="no-referrer"></iframe>':`<article>${blockHTML(page.content)}</article>`}`,page.format==='html');
    consumeRestore();
    const frame=get(':scope > iframe');
    if(frame){
      frame.title=page.title;
      frame.setAttribute('sandbox',page.reviewed?'allow-scripts':'');
      if(page.reviewed)frame.addEventListener('load',()=>sendState(frame),{once:true,signal});
      frame.srcdoc=preview(page);
    }
  }
  function sendState(frame){
    if(valid() && page?.reviewed && frame===get(':scope > iframe'))
      frame.contentWindow.postMessage({type:'tormie.page.state',revision:page.state_revision,data:JSON.parse(page.state_json)},'*');
  }
  // A reviewed, opaque-origin frame can update only its own bounded data.
  // The host supplies both identity and page revision, never a session token.
  window.addEventListener('message',async event=>{
    const frame=get(':scope > iframe'), before=page, msg=event.data;
    if(!valid() || !frame || get('[data-version-preview]') || !before?.reviewed || event.source!==frame.contentWindow ||
      event.origin!=='null' || msg?.type!=='tormie.page.save' || msg.revision!==before.state_revision)return;
    try{
      const state_json=JSON.stringify(msg.data);
      const receipt=await mutate('state',{expected_state_revision:before.state_revision,state_json});
      if(!valid()||page!==before||frame!==get(':scope > iframe'))return;
      page={...before,state_json,state_revision:receipt.state_revision};
      sendState(frame);
    }catch{
      if(valid()&&frame===get(':scope > iframe'))get('[role=status]').textContent=t('library.pageNotSaved');
    }
  },{signal});
  function updateFormat(){
    const area=get('textarea'),format=get('select').value;
    area.placeholder={text:t('library.placeholderText'),check:t('library.placeholderCheck'),html:t('library.placeholderHtml'),blocks:t('library.placeholderBlocks')}[format];
    area.spellcheck=['text','check'].includes(format);
    get('.pg-editor-note').hidden=format!=='html';
  }
  function edit(){
    if(!page)onView('');
    draftKey=crypto.randomUUID();
    paint(`<div class="library-title space-edit-header">${button('cancel',icon('left',16)+esc(t('library.cancel')),'class="library-back"')}<h1 tabindex="-1">${esc(page?t('library.editSpace'):t('library.newSpace'))}</h1>
      ${button('save',esc(page?t('library.save'):t('library.create')),'class="pg-primary"')}</div>
      <input class="space-name" name="title" aria-label="${esc(t('library.spaceTitle'))}" placeholder="${esc(t('library.untitledSpace'))}" maxlength="160" value="${esc(page?.title||'')}">
      <div class="pg-editor"><select aria-label="${esc(t('library.contentFormat'))}"><option value="text">${esc(t('library.formatText'))}</option><option value="check">${esc(t('library.formatCheck'))}</option><option value="html">${esc(t('library.formatHtml'))}</option><option value="blocks">${esc(t('library.formatBlocksJson'))}</option></select>
      <label>${icon('folder',16)}${esc(t('library.importFile'))}<input type="file" accept=".json,.html,.htm,.txt"></label></div>
      <textarea aria-label="${esc(t('library.spaceContent'))}"></textarea>
      <small class="pg-editor-note">${esc(t('library.scriptsOff'))}</small>`);
    let format=page?.format||'text',content=page?.content||'';
    if(format==='blocks'){
      const blocks=JSON.parse(content);
      const type=blocks[0].type;
      if((type==='text'&&blocks.length===1)||(type==='check'&&blocks.every(b=>b.type===type&&!b.text.includes('\n')&&b.text.trim()===b.text))){
        format=type;content=blocks.map(b=>b.text).join('\n');
      }
    }
    get('select').value=format;
    get('textarea').value=content;
    updateFormat();
    originalDraft=draft();
    get('[name=title]').focus();
  }
  const draft=()=>JSON.stringify([get('[name=title]').value,get('select').value,get('textarea').value]);
  const dirty=()=>valid()&&!!get('textarea')&&draft()!==originalDraft;
  const canLeave=()=>!dirty()||window.confirm(t('library.discardChanges'));
  window.addEventListener('beforeunload',event=>{
    if(dirty()){event.preventDefault();event.returnValue=true;}
  },{signal});
  function editedContent(){
    const title=get('[name=title]').value.trim(),format=get('select').value,content=get('textarea').value;
    if(!title||!content.trim())throw new Error(t('library.spaceRequired'));
    if(!['check','text'].includes(format))return {title,format,content};
    const previous=page?.format==='blocks'?JSON.parse(page.content):[];
    const lines=format==='text'?[content]:content.split('\n').map(t=>t.trim()).filter(Boolean);
    const blocks=lines.map(text=>{
      const index=previous.findIndex(b=>b.type===format&&b.text===text);
      if(index>=0)return previous.splice(index,1)[0];
      return format==='check'?{type:format,text,checked:false}:{type:format,text};
    });
    return {title,format:'blocks',content:JSON.stringify(blocks)};
  }
  async function history(row=page){
    const data=await request('history',{id:row.id,offset:historyOffset});
    if(!valid())return;
    if(!page)returnCard={id:row.id,scroll:root.scrollTop};
    page=row;
    paint(`${button('cancel',esc(t(returnCard?'library.backToLibrary':'library.backToPage')),'class="library-back"')}<h1 tabindex="-1">${esc(t('library.versionHistory'))}</h1>
      <div class="pg-rows">${data.items.map(item=>`<button data-page="version" data-version="${item.revision}"><span>v${item.revision} · ${esc(item.title)}</span><small>${item.actor} · ${date(item.updated_at)}</small></button>`).join('')}</div>${pager(historyOffset,data.next_offset)}`);
  }
  const target=()=>({id:page.id,expected_revision:page.revision});
  const mutate=(action,props={})=>request(action,{...target(),...props},crypto.randomUUID());
  container.addEventListener('submit',e=>{
    e.preventDefault();
    void run(()=>{query=get('input').value.trim();offset=0;return list();});
  },{signal});
  container.addEventListener('input',()=>{draftKey=crypto.randomUUID();},{signal});
  container.addEventListener('change',e=>{
    const field=e.target;
    if(get('[data-version-preview]'))return;
    void run(async()=>{
      if(field.matches('.pg-editor select'))return updateFormat();
      if(field.type==='file' && field.files.length){
        const file=field.files[0],text=await file.text();
        if(!valid())return;
        get('textarea').value=text;
        get('select').value=/\.json$/i.test(file.name)?'blocks':/\.txt$/i.test(file.name)?'text':'html';
        updateFormat();
        if(!get('[name=title]').value)get('[name=title]').value=file.name.replace(/\.[^.]+$/,'');
      }else if(field.matches('[data-check]')){
        const data=JSON.parse(page.content);
        data[Number(field.dataset.check)].checked=field.checked;
        try{
          const content=JSON.stringify(data), result=await mutate('update',{content});
          page={...result,content};
          get('.space-version').textContent=version(page);
        }catch(error){field.checked=!field.checked;throw error;}
      }else if(field.matches('.pg-access select')){
        const id=field.dataset.agentId||'tormie';
        try{
          const saved=await request('access',{mode:field.value,...(id==='tormie'?{}:{agent_id:id})});
          if(!valid())return;
          field.dataset.mode=field.value=saved.mode;
          if(id==='tormie'){mode=saved.mode;cache.set('galleryMode',mode);}
          else{
            agentGrants=agentGrants.map(agent=>agent.id===id?{...agent,mode:saved.mode}:agent);
            cache.set('spaceAgents',agentGrants);
          }
        }catch(error){field.value=field.dataset.mode||'off';throw error;}
      }
    });
  },{signal});
  container.addEventListener('click',e=>{
    if(busy && !e.target.closest('[data-library-action]')){e.preventDefault();return;}
    const control=e.target.closest('[data-page]');
    if(!control||control.dataset.id==='words')return;
    const {page:action,id,version}=control.dataset;
    const card=control.closest('.space-card');
    const actions=control.closest('.space-menu');
    if(actions)actions.open=false;
    void run(async()=>{
      switch(action){
        case 'words':return onWords?.(page?.id);
        case 'access':get('.space-permissions').hidden=!get('.space-permissions').hidden;if(!get('.space-permissions').hidden)get('.pg-access select').focus();return;
        case 'find':return toggleSearch();
        case 'new':return edit();
        case 'trash':trash=!trash;offset=0;query='';return list();
        case 'list':return list();
        case 'open':return open(id);
        case 'reload':return open(page.id);
        case 'cancel':if(!canLeave())return;return page&&!returnCard?open(page.id):list();
        case 'edit':{
          if(!card)return edit();
          const doc=await request('read?full=1',{id});
          if(!valid())return;
          if(doc.deleted)return list();
          returnCard={id,scroll:root.scrollTop};
          page=doc;
          return edit();
        }
        case 'history':
          historyOffset=0;
          return history(card?{id,revision:Number(control.dataset.revision)}:page);
        case 'delete':{
          const title=card?card.querySelector('strong').textContent:page.title;
          const dialog=document.createElement('dialog');
          dialog.className='space-delete';
          dialog.setAttribute('aria-label',t('library.moveToTrash'));
          dialog.innerHTML=`<strong>${esc(title)}</strong><div class="pg-actions">
            <button type="button" autofocus>${esc(t('library.cancel'))}</button>
            <button type="button" value="delete">${esc(t('library.moveToTrash'))}</button></div>`;
          container.append(dialog);
          dialog.addEventListener('click',event=>{
            const choice=event.target.closest('button');
            if(choice)dialog.close(choice.value);
          });
          actions.querySelector('summary').focus();
          dialog.showModal();
          await new Promise(resolve=>dialog.addEventListener('close',resolve,{once:true}));
          dialog.remove();
          if(!valid()||dialog.returnValue!=='delete')return;
          await request('delete',card?{id,expected_revision:Number(control.dataset.revision)}:target(),crypto.randomUUID());
          if(valid())return list();
          return;
        }
        case 'pin':{
          if(!card)return moved(await mutate('update',{pinned:!page.pinned}));
          const pinned=control.getAttribute('aria-pressed')!=='true';
          await request('update',{id,pinned,expected_revision:Number(control.dataset.revision)},crypto.randomUUID());
          if(!valid())return;
          const scroll=root.scrollTop;
          if(pinned)offset=0;
          await list();
          if(!valid())return;
          root.scrollTop=pinned?0:scroll;
          const next=get('[data-page=pin][data-id="'+CSS.escape(id)+'"]');
          next?.focus({preventScroll:true});
          next?.closest('.space-card').scrollIntoView({block:'nearest'});
          return;
        }
        case 'restore':await mutate('restore');trash=false;offset=0;query='';return open(page.id);
        case 'save':{
          const data=editedContent();
          if(page && data.format===page.format && data.content===page.content.replace(/\r\n?/g,'\n')){
            delete data.content;
            delete data.format;
          }
          const result=await request(page?'update':'create',page?{...target(),...data}:data,draftKey);
          query='';offset=0;return open(result.id);
        }
        case 'version':{
          const old=await request('read?full=1',{id:page.id,revision:Number(version)});
          if(!valid())return;
          paint(`${button('history',esc(t('library.backHistory')),'class="library-back"')}<div class="library-title" data-version-preview>
            <h1 tabindex="-1">v${old.revision} · ${esc(old.title)}</h1>
            ${!page.deleted && old.revision!==page.revision?button('rollback',esc(t('library.restoreAsNew')),'data-version="'+old.revision+'"'):''}</div>
            <small>${esc(t('library.versionPreviewNote'))}</small>
            ${old.format==='blocks'?'<article>'+blockHTML(old.content)+'</article>':'<iframe referrerpolicy="no-referrer"></iframe>'}`,old.format==='html');
          const frame=get(':scope > iframe');
          if(frame){
            frame.title=old.title;
            frame.setAttribute('sandbox',old.reviewed?'allow-scripts':'');
            frame.srcdoc=preview(old);
          }else container.querySelectorAll('[data-check]').forEach(input=>{input.disabled=true;});
          return;
        }
        case 'rollback':await mutate('rollback',{revision:Number(version)});return open(page.id);
        case 'prev':case 'next':{
          const step=action==='prev'?-10:10;
          if(page){historyOffset+=step;return history();}
          offset+=step;return list();
        }
      }
    });
  },{signal});
  const warm=!newSpace&&!startID&&!query&&!trash&&!offset&&cache.get('gallery');
  if(warm){
    agentGrants=cache.get('spaceAgents')||[];
    drawList(warm,cache.get('galleryMode'));
    // A pending refresh must never make the already visible cards unclickable.
    const rows=get('.space-grid');
    void Promise.all([request('list',{trash:false,offset:0}),call('/library/pages/access',{signal})]).then(([result,access])=>{
      if(!valid()||busy||rows!==get('.space-grid')||query||trash||offset)return;
      loadGrants(access);
      cache.set('gallery',result);cache.set('galleryMode',access.mode);
      if(!mode){mode=access.mode;get('.pg-access select').value=mode;}
      if(snapshot===listSnapshot(result)&&mode===access.mode)return;
      if(get('.space-menu[open],.space-permissions:not([hidden]),form:not([hidden])'))return;
      const scroll=root.scrollTop;
      drawList(result,access.mode);root.scrollTop=scroll;
    }).catch(error=>{
      if(!valid()||busy||rows!==get('.space-grid'))return;
      if([401,403,404].includes(error.status)){cache.delete('gallery');paint('<h1>'+esc(t('nav.library'))+'</h1>');}
      get('[role=status]').textContent=error.message;
    });
  }else{
    paint(`<header class="library-title library-heading"><h1 tabindex="-1">${esc(t('nav.library'))}</h1></header>${!newSpace&&!pageID?sections:''}`);
    void run(()=>newSpace?edit():startID?open(startID):list());
  }
  // Poll only the visible view, never a draft. Let readers choose when to
  // replace an iframe so a new version cannot erase in-progress interactions.
  async function refresh(){
    if(!valid()||document.hidden||get(".space-menu[open],.space-permissions:not([hidden])")||busy||checking||get('textarea')||get('[data-page=version]')||get('[data-version-preview]'))return;
    const before=page, rows=get('.pg-rows');
    if(!before && !rows)return;
    checking=true;
    try {
      const data=before?await request('read',{id:before.id,length:0}):
        await request('list',{trash,offset,...(query?{query}:{})});
      if(!valid()||busy||before!==page||rows!==get('.pg-rows')||get('textarea')||get('[data-version-preview]'))return;
      if(!before){
        if(snapshot!==listSnapshot(data) && !document.activeElement?.matches('input,select,textarea'))await run(list);
      }else if(data.revision===before.revision && before.reviewed && data.state_revision>before.state_revision){
        page={...before,state_json:data.state_json,state_revision:data.state_revision};
        sendState(get(':scope > iframe'));
      }else if(data.revision>before.revision){
        onChange();
        if(data.deleted && !before.deleted)return void run(list);
        if(before.format==='blocks' && data.format==='blocks'){
          const expanded=[...container.querySelectorAll('details')].map(d=>d.open);
          const scroll=root.scrollTop;
          await run(()=>open(before.id,false));
          container.querySelectorAll('details').forEach((d,i)=>{d.open=!!expanded[i];});
          root.scrollTop=scroll;
        }else if(!get('[data-page=reload]')){
          get('.pg-actions')?.insertAdjacentHTML('afterbegin',button('reload',esc(t('library.openLatest')),'class="pg-primary"'));
        }
      }
    }catch{ /* Keep the current version visible during a temporary disconnect. */ }
    finally{checking=false;}
  }
  const relabel=()=>{if(!valid()||busy||get('textarea'))return;if(get('.space-menu[open],.space-permissions:not([hidden]),form:not([hidden])'))return;if(page)void run(()=>open(page.id,false));else if(get('.space-grid'))void run(list);};
  window.addEventListener('tormie-interface-change',relabel,{signal});
  const poll=setInterval(refresh,4000);
  function moved(row){
    if(!valid())return;
    if(!page){void refresh();return;}
    if(page.id!==row.id||row.revision!==page.revision+1)return;
    Object.assign(page,{revision:row.revision,pinned:row.pinned,updated_at:row.updated_at});
    if(get('.space-version'))get('.space-version').textContent=version(page);
    const pin=get('[data-page=pin]');
    if(pin)refreshSpacePin(pin,page);
  }
  return {moved,canLeave,snapshot(){return {pageID:page?.id||'',query,trash,offset};},dispose(){previews?.();clearInterval(poll);controller.abort();container.remove();}};
}
