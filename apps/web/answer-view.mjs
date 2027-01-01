import {citationKey} from './card-citations.mjs';
import {translator,resolveLanguage} from './interface-language.mjs';

const make=(tag,css='',text)=>{
  const item=document.createElement(tag);
  if(css)item.className=css;
  if(text!==undefined)item.textContent=text;
  return item;
};
const button=(text,action,css)=>{
  const b=make('button',css,text);
  b.type='button'; b.onclick=action; return b;
};

function evaluate(value,read,depth=0){
  if(depth>=20)return NaN;
  if(typeof value==='number')return value;
  if(value?.$state)return read(value);
  if(!Array.isArray(value))return NaN;
  const [op,left,right]=value,a=evaluate(left,read,depth+1),b=evaluate(right,read,depth+1);
  return ({add:a+b,subtract:a-b,multiply:a*b,divide:b===0?NaN:a/b,min:Math.min(a,b),max:Math.max(a,b),
    ceil:Math.ceil(a),floor:Math.floor(a),round:Math.round(a)})[op];
}

// No evaluation of model code, remote resources, event names or markup.
export function renderAnswerView(message,{onSource,onDraft,onOption,answered=false,lang=resolveLanguage(),translate=translator(lang)}){
  const view=message?.answer_view;
  if(message?.role!=='assistant'||message.evidence_withheld||view?.version!==1)return null;
  try {
    const {spec,refs,dates}=view;
    const {elements}=spec;
    const sourceMap=new Map((message.citation_sources||[]).map(source=>[citationKey(source),source]));
    const source=k=>sourceMap.get(refs[k]);
    if(!Object.keys(refs).every(k=>refs[k]&&source(k)?.quote))return null;
    const t=k=>translate('view.'+k);
    const state={...spec.state},updates=[],seen=new Set();
    const read=b=>state[(b.$bindState??b.$state).slice(1)];
    const refresh=()=>updates.forEach(fn=>fn());
    const write=(binding,value)=>{state[binding.$bindState.slice(1)]=value; refresh();};
    const format=new Intl.NumberFormat(lang,{maximumFractionDigits:3});
    const date=new Intl.DateTimeFormat(lang,{month:'short',day:'numeric',year:'numeric'});
    const time=k=>Date.parse(dates[k])||0;
    const visible=n=>!n.visible||read(n.visible)===true;
    const groups=p=>p.groups.filter(g=>!p.selected||read(p.selected)==='all'||read(p.selected)===g.id);
    function handles(id){
      const node=elements[id],p=node.props;
      if(!visible(node))return [];
      const keys=p.ref?[p.ref]:p.groups?groups(p).flatMap(g=>g.refs):(node.children??[]).flatMap(handles);
      return [...new Set(keys)];
    }
    function passage(k,label=''){
      const ref=source(k);
      const card=button('',()=>onSource(ref,card),'av-note');
      if(label)card.append(make('span','av-passage-label',label));
      const info=[time(k)?date.format(time(k)):null,ref.coordinate==='derived_transcript'?t('transcript'):null].filter(Boolean);
      if(info.length)card.append(make('span','av-date',info.join(' · ')));
      card.append(make('span','av-quote',ref.quote));
      return card;
    }
    function appendDraft(keys,correct){
      const quotes=keys.map(k=>'“'+Array.from(source(k).quote).slice(0,90).join('')+'”');
      onDraft([t(correct?'revise':'follow'),...quotes,''].join('\n'));
    }
    function build(id,depth=1){
      if(seen.has(id)||depth>16||!Object.hasOwn(elements,id))throw Error('Invalid tree');
      seen.add(id);
      const node=elements[id],{type,props:p}=node;
      const level=type==='Heading'?p.level??2:0;
      const el=make(type==='Disclosure'?'details':type==='Heading'?['h2','h3','h4'][level-1]:type==='Checklist'?'fieldset':'div','av-'+type.toLowerCase());
      if(type==='Heading')el.dataset.level=String(level);
      if(type==='Columns')el.dataset.count=String(Math.min(4,node.children.length));
      if(type==='Disclosure'&&p.open)el.open=true;
      if(node.visible)updates.push(()=>{el.hidden=!visible(node);});
      switch(type){
        case 'Stack': case 'Columns':
          for(const child of node.children)el.append(build(child,depth+1));
          break;
        case 'Disclosure': {
          el.append(make('summary','',p.label));
          const body=make('div','av-disclosure-body');
          for(const child of node.children)body.append(build(child,depth+1));
          el.append(body);break;
        }
        case 'Text': case 'Heading': el.textContent=p.text;break;
        case 'Passage': el.append(passage(p.ref,p.label));break;
        case 'Timeline': case 'PassageList': case 'Chart': {
          let previous;
          updates.push(()=>{
            const selection=p.selected?read(p.selected):'all';
            if(previous===selection)return;
            previous=selection;
            if(type==='Chart'){
              const rows=groups(p).map(g=>({label:g.label,n:new Set(g.refs.map(k=>source(k).record_id)).size}));
              const max=Math.max(1,...rows.map(r=>r.n));
              el.replaceChildren();
              for(const {label,n} of rows){
                const row=make('div','av-bar'),bar=make('progress');
                bar.max=max;bar.value=n;bar.setAttribute('aria-hidden','true');
                row.append(make('span','',label),make('strong','',format.format(n)),bar);el.append(row);
              }
              el.append(make('span','av-hint',t('basis')));
            }else{
              const seenKeys=new Set(),sections=[];
              for(const group of groups(p)){
                const keys=[...new Set(group.refs)].filter(k=>!seenKeys.has(k));
                keys.forEach(k=>seenKeys.add(k));
                if(type==='Timeline')keys.sort((a,b)=>(time(a)||Infinity)-(time(b)||Infinity));
                if(!keys.length)continue;
                const section=make('div','av-group');
                section.append(make('span','av-group-label',group.label));
                const notes=make('div','av-group-notes');
                for(const k of keys)notes.append(passage(k));
                section.append(notes);sections.push(section);
              }
              el.replaceChildren(...sections);
            }
          });break;
        }
        case 'Metric':{
          el.append(make('span','av-caption',p.label),make('strong','av-metric-value',typeof p.value==='number'?format.format(p.value):String(p.value)));
          if(p.note)el.append(make('span','av-hint',p.note));
          break;
        }
        case 'Table':{
          const wrap=make('div','av-tablewrap'),table=make('table','av-table');
          if(p.label)table.append(make('caption','av-caption',p.label));
          const head=make('thead'),headRow=make('tr');
          for(const column of p.columns){
            const cell=make('th','',column.label);cell.scope='col';if(column.align==='end')cell.dataset.align='end';
            headRow.append(cell);
          }
          head.append(headRow);table.append(head);
          const body=make('tbody');
          for(const row of p.rows){
            const tr=make('tr');
            for(const [index,value] of row.entries()){
              const column=p.columns[index],cell=make('td','',typeof value==='number'?format.format(value):String(value));
              if(column.align==='end'||typeof value==='number')cell.dataset.align='end';
              tr.append(cell);
            }
            body.append(tr);
          }
          table.append(body);wrap.append(table);el.append(wrap);break;
        }
        case 'Choice':{
          const options=make('div','av-options');
          options.setAttribute('role','group');options.setAttribute('aria-label',p.label);
          el.append(make('span','av-caption',p.label),options);
          for(const option of p.options){
            const control=button(option.label,()=>write(p.value,option.id),'av-option');
            updates.push(()=>control.setAttribute('aria-pressed',String(read(p.value)===option.id)));
            options.append(control);
          }
          break;
        }
        case 'Checklist':{
          if(p.label)el.append(make('legend','av-caption',p.label));
          for(const item of p.items){
            const row=make('label','av-check'),input=make('input'),text=make('span','',item.label);
            input.type='checkbox';
            updates.push(()=>{input.checked=read(item.checked)===true;});
            input.onchange=()=>write(item.checked,input.checked);
            row.append(input,text);el.append(row);
          }
          break;
        }
        case 'Toggle': case 'Range':{
          const label=make('label'),value=make('span','av-value'),input=make('input');
          const toggle=type==='Toggle';
          input.type=toggle?'checkbox':'range';
          if(!toggle)Object.assign(input,{min:p.min,max:p.max,step:p.step});
          input.oninput=()=>write(p.value,toggle?input.checked:input.valueAsNumber);
          updates.push(()=>{
            const current=read(p.value);
            if(toggle)input.checked=current;
            else {
              input.value=current;value.textContent=format.format(current)+(p.unit?' '+p.unit:'');
              input.setAttribute('aria-valuetext',value.textContent);
            }
          });
          label.append(make('span','',p.label),value,input);el.append(label);break;
        }
        case 'Estimate':{
          const output=make('output');
          el.append(make('span','av-caption',t('estimate')+' · '+p.label),output);
          updates.push(()=>{
            const n=evaluate(p.formula,read);
            output.textContent=Number.isFinite(n)?format.format(n)+(p.unit?' '+p.unit:''):'—';
          });break;
        }
        case 'Draft':
          updates.push(()=>{el.hidden=!onDraft||!visible(node)||!handles(p.from).length;});
          el.append(button(t('ask'),()=>appendDraft(handles(p.from),false),'av-ask'),
            button(t('correct'),()=>appendDraft(handles(p.from),true),'av-correct'));
          break;
        case 'Replies':{
          // A bounded reply is the reader's own message, sent only by their tap.
          if(typeof onOption!=='function'||answered){el.hidden=true;break;}
          if(p.style==='prominent')el.dataset.style='prominent';
          if(p.label)el.append(make('span','av-caption',p.label));
          let busy=false,done=false,chosen=null;
          const replies=make('div','av-replylist');
          replies.setAttribute('role','group');replies.setAttribute('aria-label',p.label||t('replies'));
          for(const option of p.options){
            const control=button(option.text,()=>{},'av-reply');
            control.onclick=async()=>{
              if(busy||done)return;
              busy=true;chosen=option.id;refresh();
              let sent=false;
              try{sent=await onOption(option.text);}catch{sent=false;}
              if(!sent){busy=false;chosen=null;refresh();return;}
              busy=false;done=true;refresh();
            };
            updates.push(()=>{
              control.disabled=busy||done;
              control.setAttribute('aria-pressed',String(chosen===option.id));
              if(busy&&chosen===option.id)control.setAttribute('aria-busy','true');
              else control.removeAttribute('aria-busy');
              el.hidden=done;
            });
            replies.append(control);
          }
          el.append(replies);break;
        }
        default:throw Error('Unsupported view');
      }
      return el;
    }
    const root=make('section','answer-view');
    root.append(build(spec.root));
    if(seen.size!==Object.keys(elements).length)return null;
    if(Object.keys(state).length){
      const reset=button(t('reset'),()=>{Object.assign(state,spec.state);refresh();},'av-reset');
      updates.push(()=>{reset.disabled=Object.keys(state).every(k=>state[k]===spec.state[k]);});
      root.append(reset);
    }
    refresh();
    return root;
  } catch {return null;}
}
