import {escapeHTML as esc} from './api.mjs';
import {simplifyChinese} from './retrieval-simplified.mjs';
import {activeTranslator,documentLanguage} from './interface-language.mjs';
import {icon} from './desktop-icons.mjs';

const t=(name,values)=>esc(activeTranslator()('personal.'+name,values));
const date=(value,timed=false)=>new Intl.DateTimeFormat(documentLanguage(),{dateStyle:'medium',...(timed?{timeStyle:'short'}:{})}).format(new Date(value));
const localTime=value=>{
  const d=new Date(value);
  return new Date(d.valueOf()-60000*d.getTimezoneOffset()).toISOString().slice(0,16);
};
const button=(action,title=action,cls='')=>`<button type="button" class="${cls}" data-mem="${action}">${t(title)}</button>`;
const checkbox=(name,title,checked=false)=>`<label class="pm-check"><input type="checkbox" name="${name}" ${checked?'checked':''}> ${t(title)}</label>`;
const review=row=>!['owner','stated'].includes(row.basis);
const match=(rule,row)=>rule.id===row.id&&(rule.revision===row.revision||rule.follow&&row.basis==='owner');

export function mountPersonalMemory({root,call,sections,identity,current,onOriginal,initial}){
  const controller=new AbortController();
  const {signal}=controller;
  let state,mode='',selected,history,merged=[],similar=[],past,query=typeof initial?.query==='string'?initial.query:'',timer,busy=false,serial=0,error=false;
  let pendingScroll=Number.isSafeInteger(initial?.scroll)&&initial.scroll>0?initial.scroll:0;
  let pendingMode=['add','edit','controls','access','read'].includes(initial?.mode)?initial.mode:'';
  let pendingSelectedId=typeof initial?.selectedId==='string'?initial.selectedId:null;
  let formDraft=initial?.draft&&typeof initial.draft==='object'?{...initial.draft}:null;
  let credential;
  const live=()=>current()&&!signal.aborted;
  const textMatches=(...values)=>{
    const q=simplifyChinese(query.normalize('NFKC').toLowerCase().trim());
    return !q||values.some(value=>simplifyChinese(String(value??'').normalize('NFKC').toLowerCase()).includes(q));
  };
  const historyWork=()=>!!(state?.history?.queued||state?.history?.processing);
  const request=(body,path='')=>call('/personal-memory'+path,{signal,...(body?{method:'POST',body}:{})});
  const available=()=>state.items.filter(row=>!review(row));
  function pastPanel(){
    if(!past)return '';
    if(!past.eligible)return `<div class="pm-history-result"><p>${t('historyNone')}</p><div class="pm-actions">${button('cancel','close')}</div></div>`;
    return `<div class="pm-history-result">
      <p>${t('historyFound',{count:past.eligible,from:date(past.range.from),to:date(past.range.to),batch:past.batch})}</p>
      ${past.sample?.length?`<small>${t('historySamples')}</small>${past.sample.map(sample=>`<div class="pm-history-sample">
        <blockquote>${esc(sample.preview)}</blockquote><small>${date(sample.captured_at)}</small></div>`).join('')}`:''}
      <div class="pm-actions"><button type="button" class="pm-primary" data-mem="history-start">${t('historyStart')}</button>${button('cancel','close')}</div>
    </div>`;
  }
  function learning(){
    const {provider,configured,ai_allowed}=state;
    const settings=mode==='controls'&&formDraft?.settings?{...(state.settings||{}),...formDraft.settings}:(state.settings||{});
    const providerName=provider&&!/^(none|off)$/i.test(provider)?provider:'AI';
    const work=(state.history?.queued||0)+(state.history?.processing||0);
    const ready=configured&&ai_allowed&&settings.notes&&!state.paused;
    const pastSection=ready?`<section class="pm-panel"><h2>${t('pastNotes')}</h2>
      <p>${t('historyHint',{provider:providerName,count:20})}</p>
      ${work?`<p role="status">${t('historyProgress',{count:work})}</p>
        <div class="pm-actions"><button type="button" data-mem="cancel-history">${t('historyStop')}</button></div>`:
        `<div class="pm-actions"><button type="button" data-mem="history-preview">${t('historyReview')}</button></div>`}
      ${!work?pastPanel():''}
    </section>`:'';
    const stopped=state.stopped||[];
    const stoppedSection=stopped.length?`<section class="pm-panel pm-stopped"><h2>${t('stopped')}</h2><p>${t('stoppedHint')}</p>
      ${stopped.map(row=>`<div class="pm-stopped-row"><code>${esc(row.topic)}</code>
        <button type="button" data-mem="allow-topic" data-topic="${esc(row.topic)}">${t('allowTopic')}</button></div>`).join('')}</section>`:'';
    return `<form data-pm="settings" class="pm-panel">
      <h2>${t('controls')}</h2>
      <p>${t('enable',{provider:providerName})}</p>
      ${!configured||!ai_allowed?`<p role="alert">${t('needAI')}</p>`:''}
      <fieldset ${configured&&ai_allowed?'':'disabled'}>
      ${checkbox('notes','learnNotes',settings.notes)}
      ${checkbox('messages','learnMessages',settings.messages)}
      ${checkbox('chat','useChat',settings.chat)}
      </fieldset>
      <p>${t('explain')}</p>
      <div class="pm-actions"><button class="pm-primary" ${configured&&ai_allowed?'':'disabled'}>${t('save')}</button>${button('cancel')}</div>
    </form>${pastSection}${stoppedSection}`;
  }
  function form(){
    const value=formDraft?.value??selected?.value??'';
    const scope=formDraft?.scope??selected?.scope??'';
    const section=formDraft?.section||selected?.section||'ongoing';
    const until=formDraft?.until??(selected?.until?localTime(selected.until):'');
    return `<form class="pm-panel" data-pm="save"><label>${t('value')}
      <textarea autofocus required rows="3" name="value" maxlength="500">${esc(value)}</textarea></label>
      <label>${t('scope')}<input name="scope" maxlength="80" autocomplete="off" placeholder="${t('scopeHint')}" value="${esc(scope)}"></label>
      <label class="pm-date"><select name="section" aria-label="${t('title')}">
      ${['ongoing','now'].map(k=>`<option value="${k}" ${section===k?'selected':''}>${t(k)}</option>`).join('')}</select>
      <span ${section==='now'?'':'hidden'}>${t('until')} <input type="datetime-local" name="until"
      ${section==='now'?'required':''} value="${esc(until)}" min="${localTime(Date.now())}"></span></label>
      <div class="pm-actions"><button class="pm-primary">${t(selected&&review(selected)?'confirm':'save')}</button>${button('cancel')}</div></form>`;
  }
  function draftFromForm(){
    const form=root.querySelector('form[data-pm="save"]');
    if(!form)return formDraft?{...formDraft}:null;
    const field=name=>form.querySelector('[name="'+name+'"]');
    return {value:field('value')?.value??'',scope:field('scope')?.value??'',section:field('section')?.value||'ongoing',until:field('until')?.value??''};
  }
  function settingsFromForm(){
    const form=root.querySelector('form[data-pm="settings"]');
    if(!form)return formDraft?.settings?{...formDraft.settings}:null;
    return {notes:!!form.querySelector('[name="notes"]')?.checked,messages:!!form.querySelector('[name="messages"]')?.checked,chat:!!form.querySelector('[name="chat"]')?.checked};
  }
  function accessFromForm(){
    const form=root.querySelector('form[data-pm="grant"]');
    if(!form)return formDraft?.access?{...formDraft.access}:null;
    return {items:[...form.querySelectorAll('input[name="item"]:checked')].map(input=>input.value),follow:[...form.querySelectorAll('input[name="follow"]:checked')].map(input=>input.value),name:form.querySelector('[name="name"]')?.value||'',days:form.querySelector('[name="days"]')?.value||'30'};
  }
  function grantPreviewHTML(view){
    const sections=['now','ongoing'].flatMap(key=>{
      const rows=view.items.filter(item=>item.section===key);
      if(!rows.length)return [];
      return [`<h3>${t(key)}</h3>`,...rows.map(item=>`<p>${esc(item.value)}${item.scope?` <span class="pm-scope">${esc(item.scope)}</span>`:''}${item.valid_until?` <small>${t('validUntil')} · ${date(item.valid_until,true)}</small>`:''}</p>`)];
    });
    return `<small>${t('sharePreview')}</small>${sections.join('')}<p class="pm-share-note">${t('sharePreviewNote')}</p>`;
  }
  function sharing(){
    const rows=available();
    const grants=state.grants.map(g=>`<article data-grant="${g.id}">
      <div class="pm-actions"><strong>${esc(g.name)}</strong> <small>${date(g.expires_at,true)}</small>${button('revoke')}</div>
      <small class="pm-grant-read">${g.last_read_at?t('lastRead',{time:date(g.last_read_at,true)}):t('neverRead')}</small>
      ${rows.filter(r=>g.selection.some(a=>match(a,r))).map(r=>`<p>${esc(r.value)}${r.scope?` <span class="pm-scope">${esc(r.scope)}</span>`:''}${r.until?` · ${t('validUntil')} ${date(r.until,true)}`:''}${g.selection.some(a=>a.id===r.id&&a.follow)?' · '+t('follow'):''}</p>`).join('')}</article>`).join('');
    if(credential)return `<section class="pm-panel"><p>${t('secret')}</p><pre>${esc(identity.origin)}\n${esc(identity.userId)}</pre>
      <input type="text" autocomplete="off" readonly data-secret aria-label="Token" value="${esc(credential)}">${button('cancel','close')}</section>`;
    const draft=mode==='access'&&formDraft?.access?formDraft.access:null;
    const chosen=new Set(draft?.items||[]);
    const followed=new Set(draft?.follow||[]);
    const hasChosen=chosen.size>0;
    return `<div class="pm-panel">${grants?`<h2>${t('sharing')}</h2>${grants}`:''}
      <form data-pm="grant"><p>${t('choose')}</p>
      ${rows.map(row=>{const picked=chosen.has(row.id);return `<div class="pm-pick"><label class="pm-check"><input type="checkbox" name="item" value="${row.id}" ${picked?'checked':''}>
        <span>${esc(row.value)}${row.scope?` <span class="pm-scope">${esc(row.scope)}</span>`:''}${row.until?' · '+date(row.until,true):''}</span></label>
        <label class="pm-check pm-follow" ${picked?'':'hidden'}><input type="checkbox" name="follow" value="${row.id}" ${picked&&followed.has(row.id)?'checked':''}>${t('follow')}</label></div>`;}).join('')}
      ${rows.length?`<div class="pm-share-preview" data-share-preview hidden></div><div class="pm-fields"><label>${t('recipient')}<input name="name" required maxlength="100" autocomplete="off" value="${esc(draft?.name||'')}"></label>
        <label>${t('days')}<input type="number" required min="1" max="90" value="${esc(draft?.days||'30')}" name="days"></label></div>`:''}
      <div class="pm-actions">${rows.length?`<button type="button" data-mem="preview-grant" ${hasChosen?'':'disabled'}>${t('preview')}</button><button ${hasChosen?'':'disabled'} class="pm-primary">${t('grant')}</button>${button('export')}`:''}${button('cancel','close')}</div>
      </form></div>`;
  }
  function evidence(){
    if(!history)return `<p role="status">${t('loading')}</p>`;
    const mergedHTML=merged.length?`<div class="pm-merged"><small>${t('merged')}</small>${merged.map(item=>`
      <div class="pm-merge-row"><p>${esc(item.value)}</p>
      ${item.source?`<small>${t(item.source.type)} · ${date(item.source.time,true)}</small>
      <blockquote>${esc(item.source.quote)}</blockquote>`:`<small>${t('owner')} · ${date(item.updated)}</small>`}
      <button type="button" data-mem="split" data-id="${item.id}" data-revision="${item.revision}">${t('split')}</button></div>`).join('')}</div>`:'';
    const similarHTML=similar.length?`<div class="pm-similar"><small>${t('similar')}</small>${similar.map(item=>`
      <div class="pm-merge-row"><p>${esc(item.value)}</p>
      <button type="button" data-mem="merge" data-id="${item.id}" data-revision="${item.revision}">${t('merge')}</button></div>`).join('')}
      <p>${t('mergeHelp')}</p></div>`:'';
    return `<div class="pm-evidence">${history.map(({source,updated,value,scope},i)=>`
      ${i?`<small>${t('history')} · ${date(updated)}</small><p>${esc(value)}${scope?` <span class="pm-scope">${esc(scope)}</span>`:''}</p>`:''}
      ${source?`<small>${t(source.type)} · ${date(source.time,true)}</small>
        <blockquote>${esc(source.quote)}</blockquote>
        ${source.type==='notes'?`<button type="button" data-mem="source" data-index="${i}">${t('original')}</button>`:''}`:
        `<small>${t('owner')} · ${date(updated)}</small>`}`).join('')}
      ${mergedHTML}${similarHTML}
      ${(()=>{const quick=review(selected)&&!(selected.section==='now'&&!selected.until);
        return `<div class="pm-actions">${quick?`<button type="button" class="pm-primary" data-mem="confirm">${t('confirm')}</button>`:''}${button('edit','edit')}${button('forget')}</div>`;})()}</div>`;
  }

  function conflicts(){
    const rows=(state.conflicts||[]).filter(row=>textMatches(row.value,row.scope,row.current?.value,row.current?.scope,row.source?.quote));
    if(!rows.length)return '';
    return `<section class="pm-conflicts"><h2>${t('conflicts')}</h2><p>${t('conflictExplain')}</p>${rows.map(row=>`
      <article class="pm-conflict" data-conflict="${row.id}">
        <div class="pm-compare">
          <div><small>${t('current')}</small><p>${esc(row.current.value)}${row.current.scope?` <span class="pm-scope">${esc(row.current.scope)}</span>`:''}</p></div>
          <div><small>${t('proposed')}</small><p>${esc(row.value)}${row.scope?` <span class="pm-scope">${esc(row.scope)}</span>`:''}</p></div>
        </div>
        <small>${t(row.source.type)} · ${date(row.source.time,true)}</small>
        <blockquote>${esc(row.source.quote)}</blockquote>
        ${row.source.type==='notes'?`<button type="button" data-mem="conflict-source" data-id="${row.id}">${t('original')}</button>`:''}
        <div class="pm-actions">
          <button type="button" class="pm-primary" data-mem="resolve-replace" data-id="${row.id}" data-revision="${row.revision}">${t('useNew')}</button>
          <button type="button" data-mem="resolve-keep" data-id="${row.id}" data-revision="${row.revision}">${t('keepBoth')}</button>
          <button type="button" data-mem="resolve-discard" data-id="${row.id}" data-revision="${row.revision}">${t('discard')}</button>
        </div>
      </article>`).join('')}</section>`;
  }
  function rowHTML(row,hideReviewCaption=false){
    const open=selected?.id===row.id;
    const owners=state.grants.filter(g=>g.selection.some(rule=>match(rule,row))).map(g=>esc(g.name));
    const caption=[row.scope?esc(row.scope):'',row.until?t('until')+' · '+date(row.until,true):date(row.updated),
      !hideReviewCaption&&review(row)?t('private'):row.basis==='owner'?t('owner'):'',
      owners.length?t('sharing')+' '+owners.join(', '):''].filter(Boolean).join(' · ');
    const forgetPanel=`<div class="pm-panel"><p>${t('forgetAsk')}</p>
      ${row.topic?`<label class="pm-check"><input type="checkbox" name="preventAgain"> ${t('forgetAgain')}</label>`:''}
      <div class="pm-actions">${button('remove','forget')}${button('cancel')}</div></div>`;
    return `<article data-id="${row.id}"><button class="pm-row" type="button" data-mem="read" aria-expanded="${open}">
      <span>${esc(row.value)}<small>${caption}</small></span><span aria-hidden="true">›</span></button>
      ${open?mode==='edit'?form():mode==='forget'?forgetPanel:evidence():''}</article>`;
  }
  function section(key){
    const rows=state.items.filter(row=>!review(row)&&row.section===key&&textMatches(row.value,row.scope));
    if(!rows.length)return '';
    return `<section class="pm-list"><h2>${t(key)}</h2>${rows.map(row=>rowHTML(row)).join('')}</section>`;
  }
  function reviewSection(){
    const rows=state.items.filter(row=>review(row)&&textMatches(row.value,row.scope));
    if(!rows.length)return '';
    return `<section class="pm-list pm-review"><h2>${t('private')}</h2>${rows.map(row=>rowHTML(row,true)).join('')}</section>`;
  }
  function render(){
    if(!live())return;
    const controls=`<div class="library-tools"><button class="library-create" type="button" data-mem="add" aria-label="${t('add')}">${icon('plus',16)}<span>${t('add')}</span></button></div>`;
    const searchable=!mode||mode==='read';
    const searchBox=searchable?`<div class="pm-search"><input type="search" data-mem-query placeholder="${t('searchHint')}" aria-label="${t('search')}" value="${esc(query)}">${query?`<button type="button" data-mem="clear-query">${t('clearSearch')}</button>`:''}</div>`:'';
    const retiredAll=state?.retired||[];
    const retired=retiredAll.filter(row=>textMatches(row.value,row.scope));
    const noMatches=!!query.trim()&&state&&!state.items.some(row=>textMatches(row.value,row.scope))
      &&!(state.conflicts||[]).some(row=>textMatches(row.value,row.scope,row.current?.value,row.current?.scope,row.source?.quote))
      &&!retiredAll.some(row=>textMatches(row.value,row.scope));
    const retiredHTML=retired.length?`<section class="pm-list pm-retired"><h2>${t('archived')}</h2>${retired.map(row=>{
      const deadline=row.section==='now'&&row.until?t('until')+' · '+date(row.until,true):'';
      const expired=row.section==='now'&&row.until&&Date.parse(row.until)<=Date.now();
      const closed=row.retired_at?t('retiredAt',{time:date(row.retired_at,true)}):date(row.updated);
      return `<article data-retired-id="${row.id}">
      <div class="pm-retired-row"><span>${esc(row.value)}${row.scope?` <span class="pm-scope">${esc(row.scope)}</span>`:''}
        <small>${[deadline,closed].filter(Boolean).join(' · ')}</small></span>
        <div class="pm-actions">${expired?'':`<button type="button" data-mem="reopen" data-id="${row.id}" data-revision="${row.revision}">${t('restore')}</button>`}
        <button type="button" data-mem="forget-retired" data-id="${row.id}" data-revision="${row.revision}">${t('forget')}</button></div></div>
    </article>`;
    }).join('')}</section>`:'';
    root.innerHTML=`<div class="library-content personal-memory">
      <header class="library-title library-heading"><h1 tabindex="-1">${esc(activeTranslator()('nav.library'))}</h1>${state?controls:''}</header>
      ${sections}<div class="pm-body"><div role="alert" data-pm-error></div>
      ${!state?error?'':`<p role="status">${t('loading')}</p>`:`
        <div class="pm-tools">${searchBox}<div class="pm-actions">${button('controls')}${button('access')}</div></div>
        ${mode==='controls'?learning():mode==='access'?sharing():mode==='add'?form():''}
        ${state.paused?`<p>${t('paused')}</p>`:''}
        ${mode!=='controls'&&(state.jobs.queued||state.jobs.processing)?`<p role="status">${t('processing')}</p>`:''}
        ${state.jobs.failed?button('retry'):''}
        ${conflicts()}
        ${section('now')}${section('ongoing')}
        ${reviewSection()}
        ${retiredHTML}
        ${!state.items.length&&!retiredAll.length&&!mode?`<section class="pm-empty"><span class="pm-empty-mark" aria-hidden="true">${icon('insight',24)}</span><h2>${t('empty')}</h2><p>${t(state.last?.status==='skipped'?'skipped':'hint')}</p></section>`:
          noMatches&&!mode?`<section class="pm-empty"><span class="pm-empty-mark" aria-hidden="true">${icon('search',24)}</span><h2>${t('searchEmpty')}</h2><p>${t('searchEmptyHint')}</p></section>`:''}
      `}</div></div>`;
    if(pendingScroll&&state){const y=pendingScroll;pendingScroll=0;root.scrollTop=y;}
    if(error)showError();
    root.querySelector('textarea[autofocus]')?.focus();
  }
  function showError(){
    const box=root.querySelector('[data-pm-error]');
    if(box)box.innerHTML=t('error')+' '+button('again');
  }
  function reset(){selected=history=credential=undefined;merged=[];similar=[];past=undefined;mode='';error=false;serial++;formDraft=null;pendingMode='';pendingSelectedId=null;}
  async function loadDetail(id,seq=serial){
    const result=await request(null,'/'+id);
    if(!live()||serial!==seq)return false;
    history=result.history||[];merged=result.merged||[];similar=result.similar||[];
    return true;
  }
  function schedule(){
    clearTimeout(timer);
    if(!state||!live())return;
    const historyWorking=historyWork(),working=state.jobs.processing||state.jobs.queued;
    if(mode&&!(mode==='controls'&&historyWorking))return;
    const remaining=state.items.filter(r=>r.until).map(r=>Date.parse(r.until)-Date.now());
    const delay=historyWorking||working?1500:Math.min(30000,...remaining);
    timer=setTimeout(()=>void refresh(),Math.max(500,delay));
  }
  async function refresh(){
    if(busy||!live()||mode&&!(mode==='controls'&&historyWork()))return;
    const seq=++serial;
    try{
      const next=await request();
      if(live()&&seq===serial){
        if(error||JSON.stringify(state)!==JSON.stringify(next)){
          state=next;error=false;
          if(pendingMode){
            if(pendingMode==='add')mode='add';
            else if(pendingMode==='edit'){
              selected=state.items.find(row=>row.id===pendingSelectedId);
              if(selected)mode='edit';else{formDraft=null;selected=undefined;}
            }else if(pendingMode==='controls'||pendingMode==='access')mode=pendingMode;
            else if(pendingMode==='read'){
              selected=state.items.find(row=>row.id===pendingSelectedId);
              if(selected){
                mode='read';
                const detailSeq=seq;
                loadDetail(selected.id,detailSeq).then(ok=>{if(ok&&live()&&serial===detailSeq&&mode==='read'&&selected)render();}).catch(()=>{if(live()&&serial===detailSeq&&mode==='read'){error=true;render();}});
              }else selected=undefined;
            }
            pendingMode='';pendingSelectedId=null;
          }
          if(mode==='controls'&&!historyWork())past=undefined;
          render();
        }
        schedule();
      }
    }catch{if(live()&&seq===serial){error=true;render();}}
  }
  async function panelRequest(body,apply){
    if(!live()||busy)return;
    busy=true;
    const container=root.querySelector('.pm-body');
    container.inert=true;
    try{const next=await request(body);if(!live())return;apply(next);error=false;}
    catch{if(live())error=true;}
    finally{busy=false;container.inert=false;}
    if(live()){render();if(error)showError();schedule();}
  }
  function previewHistory(){return panelRequest({action:'history_preview'},next=>{past=next;});}
  function startBackfill(){return panelRequest({action:'backfill'},next=>{past=undefined;state=next;mode='controls';});}
  function stopHistory(){return panelRequest({action:'cancel_history'},next=>{past=undefined;state=next;mode='controls';});}
  function allowTopic(topic){return panelRequest({action:'allow_topic',topic},next=>{state=next;mode='controls';});}
  async function previewGrant(control){
    if(!live()||busy)return;
    const form=control.form,box=form?.querySelector('[data-share-preview]');
    if(!form||!box)return;
    const ids=new FormData(form).getAll('item');
    const selection=available().filter(row=>ids.includes(row.id)).map(({id,revision})=>({id,revision}));
    if(!selection.length)return;
    busy=true;control.disabled=true;
    try{
      const view=await request({action:'preview_grant',selection});
      if(!live()||!box.isConnected)return;
      box.innerHTML=grantPreviewHTML(view);box.hidden=false;
    }catch{if(live()&&box.isConnected){box.innerHTML=t('error');box.hidden=false;}}
    finally{busy=false;if(control.isConnected)control.disabled=false;}
  }
  async function submit(body){
    if(!live()||busy)return;
    const stay=body.action==='merge'||body.action==='split'?selected?.id:null;
    serial++;busy=true;
    const container=root.querySelector('.pm-body');
    container.inert=true;
    try{
      const next=await request(body);
      if(!live())return;
      reset();
      if(body.action==='grant'){mode='access';credential=next.token;}
      else {
        state=next;
        if(body.action==='revoke')mode='access';
        if(stay){
          selected=state.items.find(row=>row.id===stay);
          mode=selected?'read':'';
          if(selected){try{await loadDetail(selected.id,serial);}catch{if(live())error=true;}}
        }
      }
      render();schedule();
    }catch{if(live())showError();}
    finally{busy=false;container.inert=false;}
  }
  root.addEventListener('change',event=>{
    const target=event.target;
    if(target.name==='section'&&target.form?.dataset.pm==='save'){
      const dateInput=target.form.elements.until;
      dateInput.parentElement.hidden=target.value!=='now';
      dateInput.required=target.value==='now';
      dateInput.disabled=!dateInput.required;
    }
    if(target.name==='item'&&target.form?.dataset.pm==='grant'){
      target.closest('.pm-pick').querySelector('.pm-follow').hidden=!target.checked;
      const checked=!!target.form.querySelector('input[name=item]:checked');
      target.form.querySelector('button.pm-primary').disabled=!checked;
      const preview=target.form.querySelector('[data-mem=preview-grant]');
      if(preview)preview.disabled=!checked;
      const box=target.form.querySelector('[data-share-preview]');
      if(box){box.hidden=true;box.innerHTML='';}
    }
  },{signal});
  root.addEventListener('input',event=>{
    const input=event.target;
    if(!input.matches?.('[data-mem-query]'))return;
    query=input.value;
    const caret=input.selectionStart??query.length;
    render();
    const next=root.querySelector('[data-mem-query]');
    if(next){next.focus();try{next.setSelectionRange(caret,caret);}catch{}}
  },{signal});
  root.addEventListener('submit',event=>{
    const form=event.target;
    if(!form.dataset.pm)return;
    event.preventDefault();
    const fields=new FormData(form);
    if(form.dataset.pm==='settings')return void submit({action:'settings',settings:{notes:fields.has('notes'),messages:fields.has('messages'),
      chat:fields.has('chat'),timezone:Intl.DateTimeFormat().resolvedOptions().timeZone}});
    if(form.dataset.pm==='save')return void submit({action:'save',...(selected?{id:selected.id,revision:selected.revision}:{}),
      value:fields.get('value'),scope:fields.get('scope').trim(),section:fields.get('section'),...(fields.get('section')==='now'?{until:new Date(fields.get('until')).toISOString()}:{})});
    if(form.dataset.pm==='grant'){
      const selection=available().filter(r=>fields.getAll('item').includes(r.id))
        .map(({id,revision})=>({id,revision,follow:fields.getAll('follow').includes(id)}));
      if(selection.length)void submit({action:'grant',name:fields.get('name'),days:Number(fields.get('days')),selection});
    }
  },{signal});
  root.addEventListener('click',async event=>{
    const control=event.target.closest('[data-mem]');
    if(!control||busy||!live())return;
    const action=control.dataset.mem;
    if(action==='source'){
      const source=history[Number(control.dataset.index)].source;
      return onOriginal({record_id:source.id,version:source.version,quote:source.quote,coordinate:'original_text'});
    }
    if(action==='conflict-source'){
      const row=(state.conflicts||[]).find(item=>item.id===control.dataset.id);
      if(row?.source?.type==='notes')
        return onOriginal({record_id:row.source.id,version:row.source.version,quote:row.source.quote,coordinate:'original_text'});
      return;
    }
    if(action==='reopen')return submit({action:'reopen',id:control.dataset.id,revision:Number(control.dataset.revision)});
    if(action==='forget-retired')return submit({action:'forget',id:control.dataset.id,revision:Number(control.dataset.revision)});
    if(action==='preview-grant')return void previewGrant(control);
    if(action==='clear-query'){query='';render();root.querySelector('[data-mem-query]')?.focus();return;}
    if(action==='allow-topic')return void allowTopic(control.dataset.topic);
    if(action==='history-preview')return void previewHistory();
    if(action==='history-start')return void startBackfill();
    if(action==='cancel-history')return void stopHistory();
    if(action==='retry')return submit({action:'retry'});
    if(action==='revoke')return submit({action:'revoke',id:control.closest('article').dataset.grant});
    if(action.startsWith('resolve-'))return submit({action:'resolve',id:control.dataset.id,revision:Number(control.dataset.revision),resolution:action.slice(8)});
    if(action==='merge')return submit({action:'merge',id:control.dataset.id,revision:Number(control.dataset.revision),into:selected.id,into_revision:selected.revision});
    if(action==='split')return submit({action:'split',id:control.dataset.id,revision:Number(control.dataset.revision)});
    if(action==='remove'){
      const preventAgain=!!control.closest('.pm-panel')?.querySelector('input[name=preventAgain]')?.checked;
      return submit({action:'forget',id:selected.id,revision:selected.revision,...(preventAgain?{prevent_again:true}:{})});
    }
    if(action==='confirm'){
      if(!selected||!review(selected)||selected.section==='now'&&!selected.until)return;
      return submit({action:'save',id:selected.id,revision:selected.revision,section:selected.section,value:selected.value,
        scope:selected.scope||'',...(selected.section==='now'?{until:selected.until}:{})});
    }
    if(action==='export'){
      const picked=new FormData(control.form).getAll('item');
      const rows=available().filter(r=>picked.includes(r.id));
      if(!rows.length)return;
      const blocks=['# About me'];
      for(const key of ['now','ongoing']){
        const items=rows.filter(row=>row.section===key);
        if(items.length)blocks.push('## '+activeTranslator()('personal.'+key),
          items.map(r=>'- '+r.value.replace(/\s+/gu,' ')+(r.scope?' ['+r.scope+']':'')+(r.until?' ('+r.until+')':'')).join('\n'));
      }
      const content=blocks.join('\n\n');
      const link=document.createElement('a');
      link.href=URL.createObjectURL(new Blob([content],{type:'text/markdown'}));link.download='ABOUT.md';link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),1000);return;
    }
    if(action==='edit'||action==='forget'){mode=action;render();return;}
    const id=control.closest('article')?.dataset.id;
    const close=selected?.id===id&&action==='read'||mode===action;
    const wasSecret=!!credential;
    reset();clearTimeout(timer);
    if(action==='cancel'||action==='again'||close||wasSecret){render();return refresh();}
    mode=action;
    if(mode==='read'){
      selected=state.items.find(row=>row.id===id);
      const seq=serial;
      render();
      try{await loadDetail(id,seq);}catch{if(!live()||serial!==seq)return;error=true;}
    }
    render();
  },{signal});
  render();void refresh();
  return {refresh,canLeave:()=>!busy,snapshot(){
    const savedMode=mode||pendingMode;
    let draft=null;
    if(savedMode==='add'||savedMode==='edit')draft=draftFromForm();
    else if(savedMode==='controls'){const settings=settingsFromForm();draft=settings?{settings}:null;}
    else if(savedMode==='access'){const access=accessFromForm();draft=access?{access}:null;}
    return {query,mode:['add','edit','controls','access','read'].includes(savedMode)?savedMode:'',draft,
      ...((savedMode==='edit'||savedMode==='read')&&(selected?.id||pendingSelectedId)?{selectedId:selected?.id||pendingSelectedId}:{})};
  },moved(){},dispose(){reset();clearTimeout(timer);controller.abort();root.replaceChildren();}};
}
