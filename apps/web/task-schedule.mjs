// Times in the list are local to this device. Editing always keeps wall time
// in the rule's own zone, even when the owner travels.
import {activeTranslator} from './interface-language.mjs';
const tr=(key,args={})=>activeTranslator()(key,args);
const repeats={MINUTELY:'minute',HOURLY:'hour',DAILY:'day',WEEKLY:'week',MONTHLY:'month',YEARLY:'year'};
const names={MO:'Mon',TU:'Tue',WE:'Wed',TH:'Thu',FR:'Fri',SA:'Sat',SU:'Sun'};
export function scheduleDate(iso,now=new Date()){
 if(!iso)return '';
 const date=new Date(iso);
 if(!Number.isFinite(date.getTime()))return '';
 const tomorrow=new Date(now);tomorrow.setDate(now.getDate()+1);
 const day=date.toDateString()===now.toDateString()?tr('agent.today'):date.toDateString()===tomorrow.toDateString()?tr('agent.tomorrow'):
  date.toLocaleDateString(undefined,{month:'short',day:'numeric',...(date.getFullYear()===now.getFullYear()?{}:{year:'numeric'})});
 return day+' · '+date.toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'});
}
export function ruleParts(rrule){
 const [start,rule='']=rrule.split(/\r?\n/);
 const date=start.split(':').at(-1).replace(/(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z?$/,'$1-$2-$3T$4:$5:$6');
 const fields=Object.fromEntries(rule.replace(/^RRULE:/,'').split(';').map(pair=>pair.split('=')));
 const {FREQ,COUNT,INTERVAL='1',BYDAY}=fields;
 const basic=Object.keys(fields).every(k=>['FREQ','INTERVAL','COUNT','BYDAY'].includes(k))&&
  (!BYDAY||BYDAY.split(',').every(d=>names[d]));
 // Describe the cadence, never infer token usage or successful deliveries.
 const daily=basic&&!COUNT&&!BYDAY&&FREQ==='MINUTELY'?1440/Number(INTERVAL):0;
 const once=COUNT==='1';
 const cadence=INTERVAL==='1'?({MINUTELY:'agent.everyMinute',HOURLY:'agent.hourly',DAILY:'agent.daily',WEEKLY:'agent.weekly',MONTHLY:'agent.monthly',YEARLY:'agent.yearly'})[FREQ]:
  repeats[FREQ]&&'agent.unit'+repeats[FREQ][0].toUpperCase()+repeats[FREQ].slice(1);
 const repeat=once?tr('agent.once'):!basic||!cadence?tr('agent.customSchedule'):[
  tr(cadence,INTERVAL==='1'?{}:{count:INTERVAL}),
  BYDAY&&BYDAY.split(',').map(day=>tr('agent.weekday'+names[day])).join(', '),COUNT&&tr('agent.occurrences',{count:COUNT}),
  daily>24&&Number.isInteger(daily)&&tr('agent.timesPerDay',{count:daily})
 ].filter(Boolean).join(' · ');
 const zone=start.match(/TZID=([^:]+)/)?.[1]||'UTC';
 return {date,zone,repeat,once,rule};
}
export function initialRule(zone,now=new Date()){
 const date=new Date(now.getTime()+3600000);
 const parts=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
  .formatToParts(date).map(({type,value})=>[type,value]));
 const start=parts.year+parts.month+parts.day+'T'+parts.hour+parts.minute+'00';
 return (zone==='UTC'?'DTSTART:'+start+'Z':'DTSTART;TZID='+zone+':'+start)+'\nRRULE:FREQ=DAILY;COUNT=1';
}
export function ruleEditor(task,field,esc){
 const {date,zone,rule,repeat}=ruleParts(task.rrule);
 const choices=[['RRULE:FREQ=DAILY;COUNT=1',tr('agent.once')],['RRULE:FREQ=HOURLY',tr('agent.hourly')],['RRULE:FREQ=DAILY',tr('agent.daily')],['RRULE:FREQ=WEEKLY',tr('agent.weekly')],['RRULE:FREQ=MONTHLY',tr('agent.monthly')]];
 if(!choices.some(([v])=>v===rule))choices.unshift([rule,tr('agent.scheduleKeepRule',{rule:repeat})]);
 return '<p class="aw-note">'+esc(tr('agent.scheduleNote'))+'</p>'+
   field(tr('agent.scheduleStarts'),'rule_start',date,{type:'datetime-local',extra:'required step="1"'})+
   '<div class="aw-grid">'+field(tr('agent.timezone'),'rule_zone',zone,{extra:'required'})+
   '<label>'+esc(tr('agent.scheduleRepeat'))+'<select aria-label="'+esc(tr('agent.scheduleRepeat'))+'" name="rule_repeat">'+choices.map(([value,label])=>'<option value="'+esc(value)+'" '+(rule===value?'selected':'')+'>'+esc(label)+'</option>').join('')+'</select></label></div>'+
   '<details><summary>'+esc(tr('agent.scheduleRule'))+'</summary><pre data-rule-preview>'+esc(task.rrule)+'</pre></details>';
}
export function readRule(fields){
 let date=fields.rule_start.value.replace(/[-:]/g,'');
 if(date.length===13)date+='00';
 const zone=fields.rule_zone.value.trim();
 return (zone==='UTC'?'DTSTART:'+date+'Z':'DTSTART;TZID='+zone+':'+date)+'\n'+fields.rule_repeat.value;
}
export function taskGroups(tasks){
 const groups=new Map(['Needs review','Upcoming','On new notes','Paused','Ended'].map(key=>[key,[]]));
 tasks.forEach((item,index)=>groups.get(item.ended?'Ended':item.pending_review?'Needs review':!item.enabled?'Paused':item.trigger==='note.created'?'On new notes':'Upcoming').push({item,index}));
 groups.get('Upcoming').sort((a,b)=>(a.item.next_run_at||'~').localeCompare(b.item.next_run_at||'~'));
 return [...groups].filter(([,items])=>items.length);
}
