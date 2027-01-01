import {createVoicePlayer,voiceDuration,reconcileVoiceDOM} from './voice-player.mjs';
import {icon} from './desktop-icons.mjs';
import {translator} from './interface-language.mjs';
import {imagePreviewURL,supportsImagePreview} from './api.mjs';
import {captured} from './calendar-data.mjs';
import {derivedRecordBody} from './record-text-layer.mjs';
import {calendarKey} from './desktop-month.mjs';

const html=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const range=n=>Array.from({length:n},(_,i)=>i);
const start=(date,months=0,day=1)=>new Date(date.getFullYear(),date.getMonth()+months,day);
const midnight=date=>start(date,0,date.getDate());
const length=date=>start(date,1,0).getDate();
const leading=date=>(start(date).getDay()+6)%7;
const level=n=>n>=6?4:n>=3?3:n>=2?2:n?1:0;
// Fixed bands keep the same shade comparable between years, even while counts stream in.
const heatLevel=n=>n>=24?5:n>=12?4:n>=6?3:n>=3?2:n?1:0;
const parse=key=>new Date(key+'T12:00:00');
const dayRange=date=>({from:midnight(date).toISOString(),before:start(date,0,date.getDate()+1).toISOString()});

export function createDesktopCalendar({root,host,data,current,signal,sidebar,onOriginal,onAsk,onNotes,dismiss}){
 let t,locale,view='month',date=midnight(new Date()),sideDate=start(date),returnTo='month';
 let active=false,controller,counts,records=[],cursor,busy=false,position=0,restoreCount=0;
 const drafts=new Map(),players=new Map();
 function disposePlayers(){
  for(const player of players.values())player.dispose();
  players.clear();
 }
 function syncPlayers(content){
  const keep=new Set();
  for(const slot of content.querySelectorAll('[data-cal-audio]')){
   const key=slot.dataset.voiceSlot,note=records[slot.dataset.calAudio],asset=note.assets[slot.dataset.index];
   keep.add(key);
   if(players.has(key))continue;
   const player=createVoicePlayer({asset,durationHint:voiceDuration(note,asset),
    waveformEnabled:host.capabilities?.()?.voice_waveforms===true,request:host.request,
    isCurrent:()=>active&&current()&&!signal.aborted,loadAudio:()=>host.assetURL(asset,note)});
   players.set(key,player);slot.append(player.element);
  }
  for(const [key,player] of players)if(!keep.has(key)){player.dispose();players.delete(key);}
 }
 let monthPreviews=new Map(),yearCounts=[],monthConfirmed=false;
 const language=()=>{locale=root.closest('[lang]')?.lang||'en';t=translator(locale);root.ariaLabel=t('nav.calendar');};
 const format=(value,options)=>value.toLocaleDateString(locale,options);
 const monthLabel=value=>format(value,{year:'numeric',month:'long'});
 const yearLabel=value=>format(value,{year:'numeric'});
 const amount=n=>t(n===1?'calendar.oneNote':'calendar.notes',{n});
 const summary=values=>{
  const days=values.filter(Boolean).length;
  return amount(values.reduce((a,b)=>a+b,0))+' · '+t(days===1?'calendar.oneDay':'calendar.days',{n:days});
 };
 const selector=name=>root.querySelector('[data-cal="'+name+'"]');
 const focus=()=>root.querySelector('h1')?.focus({preventScroll:true});
 const heading=()=>view==='year'?yearLabel(date):view==='month'?monthLabel(date):format(date,{weekday:'long',month:'long',day:'numeric'});
 const stepLabel=forward=>t('calendar.'+({day:['prevDay','nextDay'],month:['previous','next'],year:['prevYear','nextYear']}[view][Number(forward)]));
 const button=(key,body,label='',attr='')=>'<button type="button" data-cal="'+key+'" '+(label?'aria-label="'+html(label)+'" title="'+html(label)+'"':'')+' '+attr+'>'+body+'</button>';
 const canAsk=()=>{
  const caps=host.capabilities?.()||{};
  return caps.ai!==false&&caps.agent_note_search&&caps.note_research_scope&&caps.scoped_note_research_sessions;
 };
 const live=token=>active&&current()&&!signal.aborted&&!token.aborted;
 const displayCounts=page=>page.counts.map(n=>page.partial&&!n?null:n);
 const localLabel=(text,local)=>local?t('calendar.local')+' · '+text:text;
 const totals=(values,local)=>values.every(n=>n==null)?t('calendar.unavailable'):localLabel(summary(values),local);
 function weekdays(short){
  const fmt=new Intl.DateTimeFormat(locale,{weekday:short?'narrow':'short'});
  return range(7).map(i=>'<small>'+fmt.format(new Date(2024,0,1+i))+'</small>').join('');
 }
 function grid(value,values,kind){
  const offset=leading(value),days=length(value),today=calendarKey(new Date());
  const fmt=new Intl.DateTimeFormat(locale,{dateStyle:'full'});
  const cells=range(days).map(i=>{
   const local=start(value,0,i+1),key=calendarKey(local),n=values?.[i];
   const label=fmt.format(local)+(n==null?'':' · '+amount(n));
   const attr=kind==='side'?'data-action-key="'+key+'" aria-pressed="'+(key===calendarKey(date))+'"':'data-day="'+key+'"';
   const mark=kind==='month'&&n?'<span class="cal-count">'+n+'<i></i></span>':'';
   return '<button type="button" '+attr+' data-level="'+(kind==='heat'?heatLevel(n):level(n))+'" aria-label="'+html(label)+'" title="'+html(label)+'" '+
    (key===today?'aria-current="date"':'')+(n===0||key>today&&!n?' disabled':'')+(kind==='heat'&&values&&n==null?' data-unknown':'')+'><span>'+(i+1)+'</span>'+mark+'</button>';
  }).join('');
  return '<div class="'+(kind==='side'?'month-grid':'cal-grid cal-'+kind)+'" style="--weeks:'+Math.ceil((offset+days)/7)+'">'+weekdays(kind!=='month')+'<i></i>'.repeat(offset)+cells+
   (kind==='month'?'<i></i>'.repeat((7-(days+offset)%7)%7):'')+'</div>';
 }

 // Only the day reader needs a separate date navigator. Month and Year own their grids.
 function sideMarkup(fold){
  const step=forward=>'<button type="button" data-action-key="'+(forward?'next':'previous')+'" aria-label="'+
   t(forward?'calendar.next':'calendar.previous')+'">'+icon(forward?'right':'left',14)+'</button>';
  return '<div class="month-title">'+fold+'<button type="button" data-action-key="browse"><strong>'+monthLabel(sideDate)+'</strong></button>'+step(false)+step(true)+'</div>'+grid(sideDate,counts,'side');
 }
 async function loadSideCounts(token){
  const target=sideDate;
  counts=null;
  for(const local of data.device?[false]:[true,false]){
   const page=await data.month(target,token,{local}).catch(()=>null);
   if(!live(token)||target!==sideDate)return;
   if(page){counts=displayCounts(page);sidebar.paint();}
  }
 }
 function sideSelect(action){
  if(action==='previous'||action==='next'){
   sideDate=start(sideDate,action==='next'?1:-1);
   void loadSideCounts(controller.signal);
   sidebar.paint();return;
  }
  if(action==='browse')show('month',sideDate);
  else show('day',parse(action));
  dismiss();
 }
 function frame(){
  disposePlayers();
  const day=view==='day';
  const back=day?'<div class="cal-crumb">'+(returnTo==='year'?button('back',icon('left',15)+yearLabel(date)):'')+
   button('month',icon('left',15)+monthLabel(date))+button('open-notes',icon('records',15)+t('places.openNotes'))+(canAsk()?button('ask',icon('conversation',16)+t('notes.ask'),'','hidden'):'')+'</div>':'';
  const tabs=day?'':'<div class="cal-switch">'+['month','year'].map(v=>button(v,t('calendar.'+v),'','aria-pressed="'+(view===v)+'"')).join('')+'</div>';
  root.dataset.view=view;
  root.innerHTML='<div class="cal-page">'+back+'<header><div><h1 tabindex="-1">'+heading()+'</h1><div class="cal-summary" aria-live="polite">'+t('notes.loading')+'</div></div>'+
    '<div class="cal-tools">'+button('prev',icon('left',16),stepLabel(false),day?'disabled':'')+
    (day?'':button('today',t('calendar.today')))+button('next',icon('right',16),stepLabel(true),day?'disabled':'')+tabs+
    '</div></header><div class="cal-question"></div><div class="cal-content"></div><div class="cal-status" role="status"></div></div>';
  sidebar.setBrowser({sidebar:day?sideMarkup:null,select:sideSelect});
 }
 const status=message=>{root.querySelector('.cal-status').innerHTML=message?html(message)+' '+button('retry',t('windows.retry')):'';};
 const caption=value=>{root.querySelector('.cal-summary').textContent=value;};
 function picture(note,asset,size){
  const original=host.assetURL(asset,note);
  const preview=host.capabilities?.()?.image_previews&&(supportsImagePreview(asset.mime_type)||/^image\/hei[cf]$/i.test(asset.mime_type))&&imagePreviewURL(original,size);
  return '<img loading="lazy" decoding="async" src="'+html(preview||original)+'" alt="'+html(asset.filename||t('calendar.attachment'))+'">';
 }
 function voice(note,asset){
  const duration=Number(asset.duration_seconds||note.meta?.audio_duration_seconds);
  const time=duration>0?Math.floor(duration/60)+':'+String(Math.floor(duration%60)).padStart(2,'0'):t('ios.recNote');
  return '<span class="cal-voice">'+icon('mic',14)+time+'</span>';
 }
 function preview(note){
  const assets=note.assets||[],photo=assets.find(a=>a.mime_type?.startsWith('image/')),audio=assets.find(a=>a.mime_type?.startsWith('audio/'));
  if(photo)return picture(note,photo,480);
  const words=derivedRecordBody(note)?t('view.transcript')+' · '+note.text:note.text;
  return (audio?voice(note,audio):'')+'<span class="cal-copy">'+html((words||(!audio&&(assets[0]?.filename||t('calendar.attachment')))||'').trim().slice(0,160))+'</span>';
 }
 async function month(content,token,local){
  const value=start(date);
  if(!content.firstChild)content.innerHTML=grid(value,null,'month');
  const page=await data.month(value,token,{local,previews:true});
  if(!live(token)||!page)return;
  counts=displayCounts(page);
  caption(totals(counts,local||page.partial));
  const pending=new Set(counts.flatMap((n,i)=>n?[i+1]:[]));
  monthConfirmed=!local;
  function paint(){
   const selected=document.activeElement?.dataset.day;
   content.innerHTML=grid(value,counts,'month')+'<div class="cal-agenda"></div>';
   for(const day of monthPreviews.keys())if(!counts[day-1])monthPreviews.delete(day);
   for(const [index,n] of counts.entries()){
    const note=monthPreviews.get(index+1);
    if(!n||!note)continue;
    const day=captured(note),key=calendarKey(day),body=preview(note);
    content.querySelector('[data-day="'+key+'"]').insertAdjacentHTML('beforeend',body);
    content.querySelector('.cal-agenda').insertAdjacentHTML('beforeend','<button type="button" data-day="'+key+'"><b>'+day.getDate()+'</b>'+body+'</button>');
   }
   if(selected)content.querySelector('[data-day="'+selected+'"]')?.focus({preventScroll:true});
  }
  // Keep local previews in place until the replacement is ready.
  if(!page.previews&&pending.size)paint();
  while(pending.size){
   const j=pending.values().next().value;
   const from=start(value,0,j).toISOString(),before=start(value,1).toISOString();
   const result=page.previews?{records:page.previews}:await data.read({from,before},token,local);
   if(!live(token))return;
   for(const note of result?.records||[]){
    const day=captured(note).getDate();
    if(pending.delete(day))monthPreviews.set(day,note);
   }
   if(pending.has(j)||pending.size&&!result?.next_cursor){
    if(local)break;
    throw Error('Month changed');
   }
  }
  if(live(token))paint();
 }
 async function year(content,token,local){
  const queue=range(12);
  let failed=false,partial=false;
  if(!content.firstChild)content.innerHTML='<div class="cal-year">'+queue.map(i=>{
   const value=new Date(date.getFullYear(),i,1);
   return '<section>'+button('month-'+i,format(value,{month:'long'})+'<small></small>')+'<div class="cal-heatmap">'+grid(value,null,'heat')+'</div></section>';
  }).join('')+'</div>';
  async function worker(){
   while(queue.length&&live(token)){
    const i=queue.shift(),value=new Date(date.getFullYear(),i,1);
    const label=selector('month-'+i),block=label.nextElementSibling;
    try{
     const page=await data.month(value,token,{local});
     if(!live(token))return;
     if(!page)continue;
     const numbers=displayCounts(page);
     partial||=page.partial;
     yearCounts[i]=numbers;
     label.querySelector('small').textContent=numbers.every(n=>n==null)?t('calendar.unavailable'):localLabel(amount(numbers.reduce((a,b)=>a+b,0)),local||page.partial);
     block.innerHTML=grid(value,numbers,'heat');
    }catch{
     if(!live(token))return;
     failed=true;
     const total=label.querySelector('small');
     if(!total.textContent)total.textContent=t('calendar.unavailable');
    }
   }
  }
  await Promise.all([worker(),worker(),worker()]);
  if(!live(token))return;
  const values=yearCounts.flat();
  if(values.length)caption(totals(values,local||partial||failed));
  if(failed&&!local){
   if(!values.length)caption(t('calendar.unavailable'));
   status(t('calendar.unavailable'));
  }
 }
 function entry(note,index){
  const time=captured(note).toLocaleTimeString(locale,{hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  const media=(note.assets||[]).map((asset,i)=>{
   if(asset.mime_type?.startsWith('image/'))return picture(note,asset,960);
   if(asset.mime_type?.startsWith('audio/'))return '<div data-cal-audio="'+index+'" data-index="'+i+'" data-voice-slot="'+html([note.id,note.version,asset.id].join('/'))+'"></div>';
   return button('original-'+index,icon('paperclip',15)+html(asset.filename||t('calendar.attachment')));
  }).join('');
  const text=note.text?'<div class="cal-text">'+(derivedRecordBody(note)?'<small>'+t('view.transcript')+'</small>':'')+html(note.text)+'</div>':'';
  return '<div class="cal-entry">'+button('original-'+index,'<time>'+time+'</time>'+icon('right',13),t('ios.guideOriginal')+' · '+time)+
   '<div>'+text+media+'</div></div>';
 }
 async function day(content,token,local){
  const scope=dayRange(date);
  for(const [name,range] of [['prev',{before:scope.from,sort:'newest'}],['next',{from:scope.before}]]){
   data.read({...range,limit:1},token,local).then(result=>{
    if(!live(token)||!result)return;
    const node=selector(name);
    node.disabled=!result.records.length;
    if(!node.disabled)node.dataset.adjacent=calendarKey(captured(result.records[0]));
    else delete node.dataset.adjacent;
   }).catch(()=>{if(live(token))selector(name).title=t('calendar.failed');});
  }
  const first=await data.read(scope,token,local);
  if(!live(token)||!first)return;
  // Do not discard already visible pages if refreshing a later page fails.
  const next=[...first.records];
  let after=first.next_cursor;
  while(after&&next.length<Math.max(records.length,restoreCount)){
   const page=await data.read({...scope,cursor:after},token,local);
   if(!live(token))return;
   if(!page)break;
   next.push(...page.records);after=page.next_cursor;
  }
  const top=root.scrollTop;
  records=[];
  append(content,{...first,records:next,next_cursor:after},local);
  root.scrollTop=top;
 }
 function append(content,page,local){
  const offset=records.length;
  selector('more')?.remove();
  records.push(...page.records);
  cursor=page.next_cursor;
  caption(page.partial&&!records.length?t('calendar.local'):localLabel(amount(page.total??records.length),local||page.partial));
  const markup=page.records.map((r,i)=>entry(r,offset+i)).join('');
  if(offset)content.insertAdjacentHTML('beforeend',markup);
  else reconcileVoiceDOM(content,markup);
  syncPlayers(content);
  if(!records.length)content.textContent=page.partial?t('calendar.unavailable'):t('calendar.empty');
  if(cursor)content.insertAdjacentHTML('beforeend',button('more',t('notes.loadNext')));
  if(selector('ask'))selector('ask').hidden=!records.length;
  if(drafts.get(calendarKey(date))&&!offset&&selector('ask'))question(false);
 }
 async function more(content,token){
  if(busy||!cursor)return;
  busy=true;
  if(selector('more'))selector('more').disabled=true;
  try{
   const scope={...dayRange(date),cursor};
   const saved=!data.device&&await data.read(scope,token,true).catch(()=>null);
   if(!live(token)||cursor!==scope.cursor)return;
   const page=saved||await data.read(scope,token);
   if(live(token)&&cursor===scope.cursor)append(content,page,!!saved);
  }finally{
   if(live(token)){busy=false;if(selector('more'))selector('more').disabled=false;}
  }
 }
 function question(activate=true){
  const key=calendarKey(date),area=root.querySelector('.cal-question');
  if(!area.firstChild){
   area.innerHTML='<form><input required maxlength="500" aria-label="'+t('calendar.question')+'" placeholder="'+t('calendar.question')+'"><button type="submit">'+t('chat.send')+'</button></form>';
   const input=area.querySelector('input');
   input.value=drafts.get(key)||'';
   input.oninput=()=>drafts.set(key,input.value);
   area.firstChild.onsubmit=async event=>{
    event.preventDefault();
    const q=input.value.trim(),submit=area.querySelector('button');
    if(!q||!active||!current()||!canAsk()||submit.disabled||key!==calendarKey(date))return;
    const scope=dayRange(date);
    submit.disabled=true;
    try{
     await onAsk({mode:'question',q,captured_from:scope.from,captured_before:scope.before,sort:'oldest'});
    }finally{submit.disabled=false;}
   };
  }
  if(activate)area.querySelector('input').focus();
 }
 async function load(top=0,preserve=false){
  controller?.abort();controller=new AbortController();
  const token=controller.signal;
  busy=false;monthConfirmed=false;
  if(!preserve){
   counts=null;records=[];cursor=null;monthPreviews.clear();yearCounts=[];
   frame();
  }else status('');
  const content=root.querySelector('.cal-content');
  if(!preserve)root.scrollTop=0;
  if(view==='day')void loadSideCounts(token);
  const render=({month,year,day})[view];
  if(!data.device&&!preserve){
   await render(content,token,true).catch(()=>{});
   if(!live(token))return;
   if(top)root.scrollTop=top;
  }
  try{
   await render(content,token,false);
   if(live(token)&&top&&!preserve)root.scrollTop=top;
  }catch{
   if(!live(token))return;
   const hasLocal=view==='day'?records.length:counts;
   if(!hasLocal)caption(view==='day'?t('calendar.failed'):t('calendar.unavailable'));
   status(t(monthConfirmed?'calendar.previewFailed':hasLocal?'calendar.local':'calendar.failed'));
  }
 }
 function refresh(){
  if(!active||!current())return;
  restoreCount=records.length;
  void load(root.scrollTop,true);
 }
 function show(next,value){
  if(!current())return;
  if(next==='day'&&view!=='day')returnTo=view;
  view=next;date=midnight(value);sideDate=start(date);position=0;restoreCount=0;
  if(active){void load();focus();}
 }
 function shift(direction){
  if(view==='day'){
   const adjacent=selector(direction<0?'prev':'next').dataset.adjacent;
   if(adjacent)show('day',parse(adjacent));
  }else show(view,start(date,direction*(view==='year'?12:1)));
 }
 root.onclick=event=>{
  const node=event.target.closest('button');
  if(!node||node.disabled||!active||!current())return;
  const action=node.dataset.cal;
  if(node.dataset.day)return show('day',parse(node.dataset.day));
  if(!action)return;
  if(action.startsWith('original-'))return onOriginal(records[Number(action.slice(9))],node);
  if(action.startsWith('month-'))return show('month',new Date(date.getFullYear(),Number(action.slice(6)),1));
  if(action==='month'||action==='year')show(action,date);
  if(action==='back')show(returnTo,date);
  if(action==='open-notes')return onNotes?.(calendarKey(date));
  if(action==='today')show('day',new Date());
  if(action==='prev'||action==='next')shift(action==='next'?1:-1);
  if(action==='ask')question();
  if(action==='more'){
   const token=controller.signal,content=root.querySelector('.cal-content');
   void more(content,token).catch(()=>{if(live(token))status(t('calendar.failed'));});
  }else if(action==='retry')refresh();
 };
 root.onkeydown=event=>{
  if(event.altKey||event.ctrlKey||event.metaKey||event.target.closest('input,.voice-player'))return;
  const key=event.key;
  if(key==='Escape'&&view!=='month')show(view==='day'?returnTo:'month',date);
  else if(key==='ArrowLeft'||key==='ArrowRight')shift(key==='ArrowLeft'?-1:1);
  else return;
  event.preventDefault();event.stopPropagation();
 };
 root.addEventListener('error',event=>{
  if(event.target.matches?.('img'))event.target.replaceWith(document.createTextNode(t('calendar.attachment')));
 },{capture:true,signal});
 function visible(value){
  if(active===value)return;
  active=value;
  if(active){root.hidden=false;language();void load(position);}
  else{
   disposePlayers();position=root.scrollTop;restoreCount=records.length;controller?.abort();root.hidden=true;
   root.replaceChildren();records=[];monthPreviews.clear();sidebar.setBrowser(null);
  }
 }
 signal.addEventListener('abort',()=>{controller?.abort();disposePlayers();drafts.clear();root.replaceChildren();},{once:true});
 return {visible,focus,refresh,reconnect(){if(!data.device)refresh();},selectMonth:value=>show('month',value),setLanguage(){
  if(active&&locale!==root.closest('[lang]')?.lang){language();void load(root.scrollTop);}
 }};
}
