import {translator} from './interface-language.mjs';
import {icon} from './desktop-icons.mjs';

const key = date => [date.getFullYear(), String(date.getMonth()+1).padStart(2,'0'), String(date.getDate()).padStart(2,'0')].join('-');
const first = (date,offset=0) => new Date(date.getFullYear(),date.getMonth()+offset,1);

export {key as calendarKey};
export function createNoteMonth({root,data,current,choose,jump,signal,schedule,browse}){
 const element=document.createElement('section');
 element.className='note-month';
 let month=first(new Date()),today=key(new Date()),selected='',counts=null,serial=0,revision,failed=false,local=false;
 let enabled=true,collapsed=false,browser;
 let caption='',timer,entries=[];
 const dayAt=index=>new Date(month.getFullYear(),month.getMonth(),index+1);
 const length=()=>new Date(month.getFullYear(),month.getMonth()+1,0).getDate();

 async function load(){
  clearTimeout(timer);
  const id=++serial;
  if(!enabled||collapsed||browser)return;
  const target=month;
  const apply=(page,cached)=>{
   if(!page||!current()||id!==serial)return;
   const next=page.counts.map(n=>!n&&page.partial?null:n);
   const wasLocal=local;
   local=cached||page.partial;
   failed=false;
   if(wasLocal===local&&counts&&counts.every((n,i)=>n===next[i]))return;
   counts=next;paint();
  };
  if(!data.device)apply(await data.month(target,signal,{local:true}).catch(()=>null),true);
  if(!current()||id!==serial)return;
  try{apply(await data.month(target,signal),false);}
  catch{
   if(!current()||id!==serial)return;
   failed=true;local=true;paint();
  }
 }
 function paint(){
  element.hidden=!enabled||!!browser&&!browser.sidebar;
  if(element.hidden)return;
  const lang=root.lang||'en',zh=lang.startsWith('zh')||lang==='ja',t=translator(lang);
  const title=month.toLocaleDateString(lang,{month:'short',year:'numeric'});
  const week=new Intl.DateTimeFormat(lang,{weekday:'narrow'});
  const label=new Intl.DateTimeFormat(lang,{month:'short',day:'numeric',weekday:'short'});
  const amount=n=>t(n===1?'calendar.oneNote':'calendar.notes',{n});
  const active=counts?.filter(Boolean).length;
  caption=counts?.every(n=>n==null)?t('calendar.unavailable'):counts?(local?t('calendar.local')+' · ':'')+amount(counts.reduce((a,b)=>a+b,0))+' · '+t(active===1?'calendar.oneDay':'calendar.days',{n:active}):
   failed?t('calendar.unavailable'):'…';
  const focus=element.contains(document.activeElement)?document.activeElement.dataset.actionKey:null;
  const control=(action,name,content)=>`<button type="button" data-action-key="${action}" aria-label="${name}" title="${name}">${content}</button>`;
  element.setAttribute('aria-label',t('nav.datePicker'));
  const fold='<button type="button" data-action-key="fold" aria-label="'+t('nav.datePicker')+'" aria-expanded="'+!collapsed+'">'+icon(collapsed?'right':'down',13)+'</button>';
  if(browser){
   element.innerHTML=browser.sidebar(fold);
   if(focus)element.querySelector('[data-action-key="'+focus+'"]')?.focus({preventScroll:true});
   return;
  }
  const offset=(month.getDay()+6)%7;
  const visible=day=>day?.startsWith(key(month).slice(0,7));
  const tabStop=[focus,selected,today].find(visible)||key(month);
  const days=Array.from({length:length()},(_,i)=>{
   const date=dayAt(i),day=key(date),n=counts?.[i];
   const description=label.format(date)+(n!=null?' · '+amount(n):'');
   return `<button type="button" data-action-key="${day}" tabindex="${tabStop===day?0:-1}" ${day>today&&!n?'data-future':''} data-level="${n>=6?4:n>=3?3:n>=2?2:n?1:0}" aria-label="${description}" aria-pressed="${day===selected}" ${day===today?'aria-current="date"':''}>${i+1}</button>`;
  });
  element.innerHTML=`<div class="month-title">
   ${fold}
   <button type="button" data-action-key="browse" title="${t('nav.calendar')}"><strong aria-live="polite">${title}</strong></button>
   ${control('previous',t('calendar.previous'),icon('left',14))}
   ${control('today',t('calendar.today'),zh?'今':new Date().getDate())}
   ${control('next',t('calendar.next'),icon('right',14))}</div>
   <div class="month-grid">${Array.from({length:7},(_,i)=>'<small>'+week.format(new Date(2024,0,i+1))+'</small>').join('')}
   ${'<i></i>'.repeat(offset)}${days.join('')}</div>
   <div class="month-meta"><span>${caption}</span>${schedule?'<button type="button" data-month-schedule>'+t('agenda.title')+'</button>':''}</div>`;
  const open=element.querySelector('[data-month-schedule]');
  if(open)open.onclick=schedule;
  if(selected.startsWith(key(month).slice(0,7))&&entries.length){
   const agenda=document.createElement('div');
   agenda.className='month-agenda';
   const heading=document.createElement('strong');
   heading.textContent=label.format(new Date(selected+'T12:00:00'));
   agenda.append(heading);
   for(const {id,time,text} of entries){
    const button=document.createElement('button');
    button.type='button';
    const stamp=document.createElement('time'),summary=document.createElement('span');
    stamp.textContent=time;
    summary.textContent=text||t('calendar.attachment');
    button.append(stamp,summary);
    button.onclick=()=>jump(id);
    agenda.append(button);
   }
   element.append(agenda);
  }
  if(focus)element.querySelector('[data-action-key="'+focus+'"]')?.focus({preventScroll:true});
 }
 function move(next){
  month=next;counts=null;failed=false;paint();void load();
 }
 element.onkeydown=event=>{
  if(browser)return;
  const button=event.target.closest('.month-grid button');
  const delta={ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7}[event.key];
  if(!button||!delta)return;
  event.preventDefault();event.stopPropagation();
  const date=dayAt(Number(button.textContent)-1+delta);
  if(+first(date)!==+month)move(first(date));
  element.querySelector('.month-grid [tabindex="0"]').tabIndex=-1;
  const target=element.querySelector('[data-action-key="'+key(date)+'"]');
  target.tabIndex=0;target.focus();
 };
 element.onclick=event=>{
  const action=event.target.closest('button')?.dataset.actionKey;
  if(!action||action==='fold')return;
  if(browser)return browser.select(action);
  if(action==='browse')return browse?.(month);
  if(action==='previous'||action==='next')return move(first(month,action==='next'?1:-1));
  if(action==='today'){
   if(+month!==+first(new Date()))move(first(new Date()));
   choose(key(new Date()));return;
  }
  choose(action===selected?'':action);
 };
 const preview=event=>{
  if(browser||element.hidden)return;
  const day=event.target.closest('[data-level][aria-label]');
  element.querySelector('.month-meta span').textContent=day?.ariaLabel||caption;
 };
 element.onmouseover=element.onfocusin=preview;
 element.onmouseleave=element.onfocusout=()=>{if(!browser&&!element.hidden)element.querySelector('.month-meta span').textContent=caption;};
 function update(state,dates){
  data.update(state);
  const day=dates.start===dates.end?dates.start:'';
  const next=day?state.records.slice(0,5).flatMap(note=>{
   const date=new Date(note.captured_at||note.created_at);
   if(key(date)!==day)return [];
   const time=String(date.getHours()).padStart(2,'0')+':'+String(date.getMinutes()).padStart(2,'0');
   const line=note.text?.trim().split('\n',1)[0].slice(0,80)||'';
   return [{id:note.id,time,text:line.replace(/(?:\s+#[^\s#]+)+$/u,'')||line}];
  }):[];
  const changed=JSON.stringify(entries)!==JSON.stringify(next);
  entries=next;
  if(day!==selected){
   selected=day;
   const date=day&&first(new Date(day+'T12:00:00'));
   if(date&&+date!==+month)move(date);
   else paint();
  }else if(changed)paint();
  if(state.loading||state.error)return;
  const stamp=state.notesRevision||[state.total,state.records[0]?.id,state.records.length].join('/');
  if(stamp!==revision){
   revision=stamp;clearTimeout(timer);timer=setTimeout(load,150);
  }
 }
 const tick=setInterval(()=>{
  if(!current()||document.hidden)return;
  const now=key(new Date());
  if(today!==now){
   const follow=!selected&&key(month).slice(0,7)===today.slice(0,7);
   today=now;move(follow?first(new Date()):month);
  }else if(failed)void load();
 },60000);
 signal.addEventListener('abort',()=>{clearInterval(tick);clearTimeout(timer);serial++;},{once:true});
 paint();
 function setFolded(value){
  if(collapsed===value)return;
  collapsed=value;
  element.toggleAttribute('data-folded',collapsed);
  counts=null;failed=false;
  paint();void load();
 }
 function setBrowser(value){
  if(!browser&&!value)return;
  browser=value;
  clearTimeout(timer);serial++;
  paint();
  if(!browser)void load();
 }
 function setEnabled(value){
  if(enabled===value)return;
  enabled=value;
  paint();void load();
 }
 return {element,update,paint,setFolded,setBrowser,setEnabled,refresh:load};
}
