import { escapeHTML as esc } from './api.mjs';
import { icon } from './desktop-icons.mjs';
import { activeTranslator, documentLanguage } from './interface-language.mjs';
import { spacePin, spaceCard } from './desktop-space-view.mjs';

const wordOrders = [
  {action:'word-sort',sort:'recurring',symbol:'history',label:'library.wordsRecurring'},
  {action:'word-sort',sort:'frequent',symbol:'numberedList',label:'library.wordsFrequent'},
  {action:'word-sort',sort:'rising',symbol:'upArrow',label:'library.wordsRising'},
];

export const wordsSpace = pinned => ({id:'words',title:activeTranslator()('library.words'),pinned});

// Never fetch or expose private terms in the gallery.
export function wordCover(pinned) {
  return spaceCard(wordsSpace(pinned), {
    open:'words',
    art:'<span class="words-cover"><span>Aa</span><span>言</span><span>Ω</span></span>',
    detail:activeTranslator()('library.wordsFromNotes'),
    commands:wordOrders
  });
}

const calendar = (months,end) => {
  const date=new Date(end+'T12:00:00Z');
  date.setUTCDate(1);
  const labels=[];
  for(let i=0;i<months;i++){
    labels.unshift(date.toISOString().slice(0,7));
    date.setUTCMonth(date.getUTCMonth()-1);
  }
  return labels;
};
const label = key => new Intl.DateTimeFormat(documentLanguage(),{month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(key+'-01T12:00:00Z'));
const count=(n,unit)=>{const value=Number(n).toLocaleString(documentLanguage());return activeTranslator()('library.'+unit+(n===1?'One':'Other'),{count:value});};
function highlighted(text,term){
  const escaped=term.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const pattern=/^\p{Script=Han}/u.test(term)?'('+escaped+')':
    '(?<![\\p{Script=Latin}\\p{M}\\d])('+escaped+')(?![\\p{Script=Latin}\\p{M}\\d])';
  return text.split(new RegExp(pattern,'giu')).map((part,i)=>
    i%2?'<mark>'+esc(part)+'</mark>':esc(part)).join('');
}
function plot(t,months){
  const peak=Math.max(1,...months.map(month=>t.months[month]||0));
  return `<span class="word-plot">${months.map(m=>{
    const n=t.months[m]||0;
    return `<i title="${esc(label(m))} · ${esc(count(n,'wordsNote'))}" class="height-${Math.ceil(5*n/peak)}"></i>`;
  }).join('')}</span>`;
}
export function mountWords({root,call,cache=new Map(),current,onBack,onOriginal,backLabel,wordPin,initialSort,initial={}}) {
  const tr=(key,args)=>activeTranslator()(key,args);
  const ctrl=new AbortController(), {signal}=ctrl;
  const valid=()=>!signal.aborted && current();
  const zone=Intl.DateTimeFormat().resolvedOptions().timeZone;
  const container=document.createElement('div');
  container.className='library-content pg word-space';
  root.replaceChildren(container);
  const get=s=>container.querySelector(s);
  let sort=(typeof initial.sort==='string'&&initial.sort)||initialSort||'recurring', term=typeof initial.term==='string'?initial.term:'', order=initial.order==='oldest'?'oldest':'newest', page, entries=[], serial=0, token;
  let initialScroll=Number.isSafeInteger(initial.scroll)&&initial.scroll>0?initial.scroll:0;
  const heading=()=>`<button type="button" class="library-back" data-back>${icon('left',16)}${term?esc(tr('library.words')):esc(backLabel||tr('nav.library'))}</button>
    <div class="library-title"><h1 tabindex="-1">${esc(term||tr('library.words'))}</h1><div class="pg-actions"><button class="word-refresh" type="button" data-refresh>${esc(tr('library.refresh'))}</button>${term?'':spacePin(wordsSpace(wordPin.pinned))}</div></div>`;
  function paint(){
    const {coverage,stats}=page;
    const days=page.as_of && new Intl.DateTimeFormat('sv-SE',{timeZone:zone,dateStyle:'short'}).format(new Date(page.as_of));
    const months=calendar(12,days);
    let html=heading();
    if(term){
      html+=`<p>${esc(tr('library.wordsStats',{mentions:count(stats.hits,'wordsMention'),notes:count(stats.notes,'wordsNote'),days:count(stats.days,'wordsDay'),months:count(stats.active_months,'wordsMonth')}))}</p>
        ${stats.notes?`<div class="word-history">${Object.keys(stats.months).sort().map(m=>`<span>${esc(label(m))} · <b>${esc(count(stats.months[m],'wordsNote'))}</b></span>`).join('')}</div>
        <div class="word-controls"><strong>${esc(tr('library.notes'))}</strong><button type="button" data-order>${esc(order==='newest'?tr('library.newestFirst'):tr('library.oldestFirst'))} ⇅</button></div>
        ${entries.map((item,i)=>`<button type="button" class="word-note" data-source="${i}"><small>${esc(new Date(item.captured_at).toLocaleDateString(documentLanguage()))} · ${esc(count(item.hits,'wordsMention'))}${item.ref.coordinate==='derived_transcript'?' · '+esc(tr('library.transcript')):''}</small>
          <span>${item.range_codepoints[0]?'…':''}${highlighted(item.preview,term)}${item.text_truncated?'…':''}</span></button>`).join('')}`:'<p>'+esc(tr('library.wordsNoNotes'))+'</p>'}`;
    } else {
      const hints={recurring:tr('library.wordsHintRecurring'),frequent:tr('library.wordsHintFrequent'),rising:tr('library.wordsHintRising')};
      html+=`<p>${esc(tr('library.wordsCoverage',{notes:count(coverage.analyzed,'wordsNote'),transcripts:count(coverage.transcripts,'wordsTranscript')}))}</p>
        <form class="library-search">${icon('search',17)}<input type="search" required maxlength="100" aria-label="${esc(tr('library.wordsLookup'))}" placeholder="${esc(tr('library.wordsPlaceholder'))}"><button type="submit">${esc(tr('library.wordsLookupButton'))}</button></form>
        <div class="word-controls">${wordOrders.map(({sort:key,label})=>`<button type="button" data-sort="${key}" aria-pressed="${sort===key}">${esc(tr(label))}</button>`).join('')}</div>
        <small>${esc(hints[sort])} ${esc(tr('library.wordsBars'))}</small>
        ${entries.length?`<div class="word-row word-key"><span>${esc(tr('library.wordsWord'))}</span><span><span>${esc(label(months[0]))}</span><span>${esc(label(months.at(-1)))}</span></span><span>${esc(tr('library.wordsMonths'))}</span><span>${esc(tr('library.notes'))}</span><span>${esc(sort==='rising'?tr('library.wordsChange'):tr('library.wordsHits'))}</span></div>
        ${entries.map((t,i)=>`<button type="button" class="word-row" data-term="${i}"><strong>${esc(t.term)}</strong>${plot(t,months)}<span>${t.active_months}</span><span>${t.notes}</span><span>${sort==='rising'?'+'+(100*t.change).toFixed(1)+' pp':t.hits}</span></button>`).join('')}`:
        '<p>'+esc(sort==='rising'?tr('library.wordsRisingEmpty'):tr('library.wordsEmpty'))+'</p>'}`
        + `<details><summary>${esc(tr('library.wordsHowTitle'))}</summary><p>${esc(tr('library.wordsHowBody'))}</p></details>`;
    }
    container.innerHTML=html+(page.next_offset!=null?'<button type="button" class="library-more" data-more>'+esc(tr('library.wordsShowMore'))+'</button>':'')+'<p role="status"></p>';
  }
  async function load(more=false,quiet=false) {
    const serialNow=++serial;
    const key=term?'term:'+zone+':'+order+':'+term:'words:'+zone+':'+sort;
    const saved=!more&&!quiet&&cache.get(key);
    if(saved){
      page=saved;entries=[...saved.items];token=saved.change_token;paint();root.scrollTop=initialScroll;initialScroll=0;
    }else if(!more && !quiet){
      entries=[];
      page=undefined;
      container.innerHTML=heading()+'<p role="status">'+esc(tr('library.wordsChecking'))+'</p>';
      root.scrollTop=0;
    }
    const scroll=root.scrollTop;
    try{
      const result=await call('/library/words',{method:'POST',signal,body:{
        ...(term?{term,sort:order}:{sort}),timeline:true,timezone:zone,limit:20,
        ...(more?{revision:page.revision,offset:page.next_offset}:{})
      }});
      if(!valid()||serial!==serialNow)return;
      if(!more){
        cache.set(key,result);
        if(cache.size>64)cache.delete(cache.keys().next().value);
      }
      if(saved&&JSON.stringify(result)===JSON.stringify(saved))return;
      if(saved)quiet=true;
      if(quiet && (get('input')?.value || container.contains(document.activeElement) && document.activeElement.matches('input,summary')))return;
      const expanded=quiet && get('details')?.open;
      const position=quiet?root.scrollTop:scroll;
      const focused=quiet && container.contains(document.activeElement) ? document.activeElement.dataset : null;
      if(quiet)entries=[];
      page=result;
      token=result.change_token;
      entries.push(...page.items);
      paint();
      if(expanded && get('details'))get('details').open=true;
      root.scrollTop=initialScroll||position;
      initialScroll=0;
      if(quiet && focused){
        const target='order' in focused?'[data-order]':'sort' in focused?'[data-sort][aria-pressed=true]':'h1';
        get(target)?.focus({preventScroll:true});
      }
      if(!quiet && !more && !root.closest('[inert]'))get('h1').focus({preventScroll:true});
    }catch(error){
      if(!valid()||serial!==serialNow)return;
      if([401,403,404].includes(error.status)){
        cache.delete(key);entries=[];page=undefined;token=undefined;
        container.innerHTML=heading()+'<p role="status"></p>';
      }
      if((more||quiet) && error.status===409){cache.delete(key);return load();}
      get('[role=status]').textContent=error.message||tr('library.wordsLoadError');
    }
  }
  container.addEventListener('submit',event=>{
    event.preventDefault();
    const value=get('input').value.trim().normalize('NFKC').toLowerCase();
    if(!/^(?:\p{Script=Han}+|\p{Script=Latin}[\p{Script=Latin}\p{M}\d]*)$/u.test(value)){
      get('[role=status]').textContent=tr('library.wordsInvalidTerm');
      return;
    }
    term=value; order='newest';void load();
  },{signal});
  container.addEventListener('click',event=>{
    const button=event.target.closest('button');
    if(!button || button.dataset.libraryAction || button.type==='submit')return;
    const data=button.dataset;
    if(data.page==='pin')return;
    if('back' in data){if(!term)return onBack();term='';}
    else if('source' in data){
      const {ref,preview}=entries[data.source];
      return onOriginal({...ref,quote:preview});
    }
    else if('term' in data){term=entries[data.term].term;order='newest';}
    else if('sort' in data)sort=data.sort;
    else if('order' in data)order=order==='newest'?'oldest':'newest';
    else if('more' in data)return void load(true);
    void load();
  },{signal});
  let checking=false;
  const timer=setInterval(async()=>{
    if(!valid()||checking||!token||document.hidden||root.hidden||get('input')?.value || !page)return;
    checking=true;
    const saved=serial;
    try{
      const result=await call('/library/words',{signal});
      if(valid()&&saved===serial&&result.change_token!==token&&!get('input')?.value)await load(false,true);
    }catch{ /* Leave the last view available during transient connection loss. */ }
    finally{checking=false;}
  },5000);
  const relabel=()=>{if(!valid()||!page)return;if(get('input')?.value||get('details')?.open)return;const focus=document.activeElement;const key=focus?.dataset&&('sort' in focus.dataset?focus.dataset.sort:'order' in focus.dataset?'order':null);paint();get('details')&&(get('details').open=false);if(key)get(key==='order'?'[data-order]':'[data-sort][aria-pressed=true]')?.focus({preventScroll:true});};
  if(typeof window!=='undefined')window.addEventListener('tormie-interface-change',relabel,{signal});
  void load();
  return {snapshot(){return {sort,term,order};},dispose(){ctrl.abort();clearInterval(timer);container.remove();},canLeave:()=>true,moved(){}};
}
