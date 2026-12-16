import { escapeHTML as esc } from './api.mjs';
import { icon } from './desktop-icons.mjs';

// The gallery does not fetch private vocabulary for a thumbnail.
export const wordCover = `<button type="button" data-page="words" class="words-cover">
  <span class="space-art" aria-hidden="true"><span>Aa</span><span>言</span><span>Ω</span></span>
  <span class="space-caption">${icon('library',24)}<span><strong>Words</strong><small>From your notes</small></span></span></button>`;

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
const label = key => new Date(key+'-01T12:00:00Z').toLocaleDateString(undefined,{month:'short',year:'numeric',timeZone:'UTC'});
const count = (n,unit) => n.toLocaleString()+' '+unit+(n===1?'':'s');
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
    return `<i title="${esc(label(m))} · ${count(n,'note')}" class="height-${Math.ceil(5*n/peak)}"></i>`;
  }).join('')}</span>`;
}
export function mountWords({root,call,cache=new Map(),current,onBack,onOriginal,backLabel='Library'}) {
  const ctrl=new AbortController(), {signal}=ctrl;
  const valid=()=>!signal.aborted && current();
  const zone=Intl.DateTimeFormat().resolvedOptions().timeZone;
  const container=document.createElement('div');
  container.className='library-content pg word-space';
  root.replaceChildren(container);
  const get=s=>container.querySelector(s);
  let sort='recurring', term='', order='newest', page, entries=[], serial=0, token;
  const heading=()=>`<button type="button" class="library-back" data-back>${icon('left',16)}${term?'Words':esc(backLabel)}</button>
    <div class="library-title"><h1 tabindex="-1">${esc(term||'Words')}</h1><button class="word-refresh" type="button" data-refresh>Refresh</button></div>`;
  function paint(){
    const {coverage,stats}=page;
    const days=page.as_of && new Intl.DateTimeFormat('sv-SE',{timeZone:zone,dateStyle:'short'}).format(new Date(page.as_of));
    const months=calendar(12,days);
    let html=heading();
    if(term){
      html+=`<p>${count(stats.hits,'mention')} in ${count(stats.notes,'note')} · ${count(stats.days,'day')} · ${count(stats.active_months,'month')}</p>
        ${stats.notes?`<div class="word-history">${Object.keys(stats.months).sort().map(m=>`<span>${esc(label(m))} · <b>${count(stats.months[m],'note')}</b></span>`).join('')}</div>
        <div class="word-controls"><strong>Notes</strong><button type="button" data-order>${order==='newest'?'Newest first':'Oldest first'} ⇅</button></div>
        ${entries.map((item,i)=>`<button type="button" class="word-note" data-source="${i}"><small>${esc(new Date(item.captured_at).toLocaleDateString())} · ${count(item.hits,'mention')}${item.ref.coordinate==='derived_transcript'?' · Transcript':''}</small>
          <span>${item.range_codepoints[0]?'…':''}${highlighted(item.preview,term)}${item.text_truncated?'…':''}</span></button>`).join('')}`:'<p>No notes with this spelling. Try another word.</p>'}`;
    } else {
      const hints={recurring:'Sorted by months mentioned.',frequent:'Sorted by notes mentioning each word.',rising:'Share of notes in the last 30 days compared with the previous 90 days.'};
      html+=`<p>${count(coverage.analyzed,'note')} with text · ${count(coverage.transcripts,'transcript')} included</p>
        <form class="library-search">${icon('search',17)}<input type="search" required maxlength="100" aria-label="Look up a word" placeholder="Word or Chinese phrase"><button type="submit">Look up</button></form>
        <div class="word-controls">${['recurring','frequent','rising'].map(key=>`<button type="button" data-sort="${key}" aria-pressed="${sort===key}">${key[0].toUpperCase()+key.slice(1)}</button>`).join('')}</div>
        <small>${hints[sort]} The bars show the last 12 months for each word.</small>
        ${entries.length?`<div class="word-row word-key"><span>Word</span><span><span>${esc(label(months[0]))}</span><span>${esc(label(months.at(-1)))}</span></span><span>Months</span><span>Notes</span><span>${sort==='rising'?'Change':'Hits'}</span></div>
        ${entries.map((t,i)=>`<button type="button" class="word-row" data-term="${i}"><strong>${esc(t.term)}</strong>${plot(t,months)}<span>${t.active_months}</span><span>${t.notes}</span><span>${sort==='rising'?'+'+(100*t.change).toFixed(1)+' pp':t.hits}</span></button>`).join('')}`:
        `<p>${sort==='rising'?'No increases to show yet. Both periods need notes.':'Repeated words appear here as you add notes. You can look up a single mention above.'}</p>`}
        <details><summary>How Words works</summary><p>Words counts one text per note, using an existing transcript when there is no written text. The lists show repeated terms. Look up a spelling to include rare words. Names may refer to different people. Words updates after saves and checks for new phrases daily when notes change. No AI request is needed.</p></details>`;
    }
    container.innerHTML=html+(page.next_offset!=null?'<button type="button" class="library-more" data-more>Show more</button>':'')+'<p role="status"></p>';
  }
  async function load(more=false,quiet=false) {
    const serialNow=++serial;
    const key=term?'term:'+zone+':'+order+':'+term:'words:'+zone+':'+sort;
    const saved=!more&&!quiet&&cache.get(key);
    if(saved){
      page=saved;entries=[...saved.items];token=saved.change_token;paint();root.scrollTop=0;
    }else if(!more && !quiet){
      entries=[];
      page=undefined;
      container.innerHTML=heading()+'<p role="status">Checking your notes…</p>';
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
      root.scrollTop=position;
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
      get('[role=status]').textContent=error.message||'Could not load Words. Refresh to retry.';
    }
  }
  container.addEventListener('submit',event=>{
    event.preventDefault();
    const value=get('input').value.trim().normalize('NFKC').toLowerCase();
    if(!/^(?:\p{Script=Han}+|\p{Script=Latin}[\p{Script=Latin}\p{M}\d]*)$/u.test(value)){
      get('[role=status]').textContent='Enter one word or a Chinese phrase.';
      return;
    }
    term=value; order='newest';void load();
  },{signal});
  container.addEventListener('click',event=>{
    const button=event.target.closest('button');
    if(!button || button.type==='submit')return;
    const data=button.dataset;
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
  void load();
  return {dispose(){ctrl.abort();clearInterval(timer);container.remove();},canLeave:()=>true,moved(){}};
}
