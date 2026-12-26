import {escapeHTML as esc} from './api.mjs';
import {presentation,activeTranslator} from './interface-language.mjs';
const say=(key,args)=>activeTranslator()(key,args);
import {identityKey,workspaceIdentity} from './workspace-drafts.mjs';

const local=value=>{
 const d=new Date(value);
 return new Date(+d-d.getTimezoneOffset()*60000).toISOString().slice(0,16);
};
const iso=value=>{
 const date=new Date(value);
 if(!Number.isFinite(+date)||local(date)!==value)throw Error(say('agenda.invalidTime'));
 return date.toISOString();
};
const format=at=>new Date(at).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'});
const dateToken=at=>new Date(at).toISOString().replace(/[-:]/g,'').replace(/\.\d+Z$/,'Z');
export function calendarFile({title,start,end},uid=crypto.randomUUID()){
 const summary=title.replace(/\\/g,'\\\\').replace(/[\r\n\x00]+/g,' ').replace(/([,;])/g,'\\$1');
 const line=text=>{
  let out='',n=0;
  for(const ch of text){
   const size=new TextEncoder().encode(ch).length;
   if(n+size>75){out+='\r\n ';n=1;}
   out+=ch;n+=size;
  }
  return out;
 };
 return ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Tormie//Schedule//EN','BEGIN:VEVENT',
  'UID:'+uid+'@tormie','DTSTAMP:'+dateToken(Date.now()),'DTSTART:'+dateToken(start),'DTEND:'+dateToken(end),
  'SUMMARY:'+summary,'END:VEVENT','END:VCALENDAR',''].map(line).join('\r\n');
}

export async function openAgenda({request,getIdentity,openCalendar,record}){
 const owner=workspaceIdentity(getIdentity()),stamp=identityKey(owner);
 const {t}=presentation(owner);
 // Schedule can be the first panel opened after launch.
 const {loadWorkspaceStyles}=await import('./desktop-workspace.mjs');
 await loadWorkspaceStyles(['account-settings.css']);
 if(stamp!==identityKey(workspaceIdentity(getIdentity())))return;
 const dialog=document.createElement('dialog');
 dialog.className='tm-agenda';dialog.setAttribute('aria-label',t('agenda.title'));
 const current=()=>dialog.isConnected&&stamp===identityKey(workspaceIdentity(getIdentity()));
 const opts={identity:owner,expectedUserID:owner.userId,expectedOrigin:owner.origin,expectedGeneration:owner.generation};
 dialog.innerHTML='<header><h2>'+esc(t('agenda.title'))+'</h2><button type="button" aria-label="'+esc(t('notes.close'))+'" data-close>×</button></header><main></main><p role="status"></p>';
 const root=dialog.querySelector('main'),status=dialog.querySelector('[role=status]');
 document.body.append(dialog);
 const timer=setInterval(()=>{if(!current())dialog.close()},300);
 dialog.onclose=()=>{clearInterval(timer);dialog.remove()};
 dialog.querySelector('[data-close]').onclick=()=>dialog.close();
 dialog.showModal();
 const error=e=>{if(current())status.textContent=e.message;};
 const button=(label,fn,box=root)=>{
  const b=document.createElement('button');b.type='button';b.textContent=label;
  b.onclick=async()=>{
   if(!current())return;
   b.disabled=true;status.textContent='';
   try{await fn(b);}catch(e){error(e);}finally{if(!b.dataset.done)b.disabled=false;}
  };box.append(b);return b;
 };
 function editor(plan){
  status.textContent='';
  const suggestion=plan.event;
  const start=suggestion?.start||new Date().toISOString();
  root.innerHTML='<p class="tm-source"></p><label><input type="checkbox" data-event> '+esc(t('agenda.event'))+'</label>'+
   '<div data-fields><label>'+esc(t('agenda.name'))+'<input type="text" data-title></label><div class="tm-dates">'+
   ['start','end'].map(k=>'<label>'+esc(t('mode.'+k))+'<input type="datetime-local" data-'+k+'></label>').join('')+'</div>'+
   '<div data-export></div><small>'+esc(t('agenda.copy'))+'</small></div><div data-checks></div>';
  root.querySelector('.tm-source').textContent=plan.title;
  const field=k=>root.querySelector('[data-'+k+']');
  field('title').value=suggestion?.title||plan.title;
  field('start').value=local(start);
  field('end').value=local(suggestion?.end||new Date(Date.parse(start)+3600000));
  let lastStart=Date.parse(start);
  field('start').onchange=()=>{
   const from=Date.parse(field('start').value),to=Date.parse(field('end').value);
   if(Number.isFinite(from)&&Number.isFinite(to)){field('end').value=local(new Date(from+to-lastStart));lastStart=from;}
  };
  if(!plan.enrolled){
   field('event').closest('label').hidden=true;
   dialog.querySelector('h2').textContent=t('agenda.event');
  }
  field('event').checked=!!suggestion||!plan.enrolled;
  field('event').onchange=()=>field('fields').hidden=!field('event').checked;
  field('event').onchange();
  const draft=()=>{
   const title=field('title').value.trim(),start=iso(field('start').value),end=iso(field('end').value);
   if(!title||end<=start)throw Error(say('agenda.invalidRange'));
   return {title,start,end};
  };
  button(openCalendar?t('agenda.add'):say('agenda.downloadIcs'),async b=>{
   const event=draft();
   if(openCalendar)await openCalendar({...event,identity:owner,isCurrent:current});
   else{
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([calendarFile(event)],{type:'text/calendar'}));
    a.download='Tormie.ics';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),10000);
   }
   if(current())status.textContent=openCalendar?say('agenda.confirmImport'):say('agenda.openFile');
  },field('export'));
  if(plan.enrolled){
   const box=field('checks');
   box.innerHTML='<h3>'+esc(t('agenda.follow'))+'</h3><small>'+esc(t('agenda.help'))+'</small><div data-times></div>';
   function add(at){
    const div=document.createElement('div');div.className='tm-check';
    const input=document.createElement('input');input.type='datetime-local';input.value=local(at);input.dataset.original=at;
    input.setAttribute('aria-label',t('agenda.follow'));div.append(input);
    button('−',()=>div.remove(),div).setAttribute('aria-label',say('agenda.removeFollowUp'));
    field('times').append(div);
   }
   plan.checks.forEach(add);
   button('+ '+t('agenda.new'),()=>add(new Date(Date.now()+3600000).toISOString()),box);
   button(t('agenda.save'),async()=>{
    const checks=Array.from(field('times').querySelectorAll('input'),el=>el.value===local(el.dataset.original)?el.dataset.original:iso(el.value));
    const body={record:plan.record,stamp:plan.stamp,checks,event:field('event').checked?draft():null};
    await request('/agenda',{...opts,method:'PUT',idempotencyKey:crypto.randomUUID(),body});
    if(current()){if(record)dialog.close();else await list();}
   }).className='tm-save';
  }
  if(!record)button(say('library.back'),list);
 }
 async function list(){
  status.textContent='…';
  const result=await request('/agenda'+(record?'?record_id='+encodeURIComponent(record):''),opts);
  if(!current())return;
  status.textContent='';root.replaceChildren();
  if(result.plan)return editor(result.plan);
  if(!result.plans.length)root.textContent=t('agenda.empty');
  if(result.paused)status.textContent=t('mode.off');
  for(const plan of result.plans){
   const b=button(plan.event?.title||plan.title,()=>editor(plan));b.className='tm-plan';
   const details=document.createElement('small');
   details.textContent=[...(plan.event?[t('agenda.event')+' · '+format(plan.event.start)]:[]),...plan.checks.map(time=>'Tormie · '+format(time))].join('\n');
   b.append(details);
  }
 }
 try{await list();}catch(e){error(e);button(say('chat.retry'),list);}
}
