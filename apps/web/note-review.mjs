import {icon} from './desktop-icons.mjs';
import {agentNoteCard} from './agent-note-card.mjs';

// Drop common edges before aligning lines. For very large rewrites show
// the whole changed region without building a quadratic alignment table.
export function compareNoteLines(original, revision) {
  const a=original.split('\n'), b=revision.split('\n');
  let start=0, endA=a.length, endB=b.length;
  while(start<endA && start<endB && a[start]===b[start])start++;
  while(endA>start && endB>start && a[endA-1]===b[endB-1]){ endA--; endB--; }
  const width=endB-start+1, size=width*(endA-start+1);
  const table=size<=1000000 && width>1 && endA>start ? new Uint32Array(size) : null;
  const at=(i,j)=>(i-start)*width+j-start;
  if(table)for(let i=endA-1;i>=start;i--)for(let j=endB-1;j>=start;j--){
    table[at(i,j)]=a[i]===b[j]?1+table[at(i+1,j+1)]:Math.max(table[at(i+1,j)],table[at(i,j+1)]);
  }
  let i=0,j=0,added=0,removed=0;
  const groups=[];
  function push(kind,lines){
    if(!lines.length)return;
    groups.push({kind,lines,oldLine:i+1,newLine:j+1});
    if(kind!=='add')i+=lines.length;
    if(kind!=='remove')j+=lines.length;
    if(kind==='add')added+=lines.length;
    if(kind==='remove')removed+=lines.length;
  }
  push('same',a.slice(0,start));
  while(i<endA||j<endB){
    if(!table){
      push('remove',a.slice(i,endA));
      push('add',b.slice(j,endB));
      break;
    }
    let x=i,y=j;
    while(x<endA && y<endB && a[x]===b[y]){ x++; y++; }
    push('same',a.slice(i,x));
    while(x<endA||y<endB){
      if(x<endA && y<endB && a[x]===b[y])break;
      if(y===endB || (x<endA && table[at(x+1,y)]>=table[at(x,y+1)]))x++;
      else y++;
    }
    push('remove',a.slice(i,x));
    push('add',b.slice(j,y));
  }
  push('same',a.slice(endA));
  return {groups,added,removed};
}

function node(tag,cls,text){
  const el=document.createElement(tag);
  if(cls)el.className=cls;
  if(text!==undefined)el.textContent=text;
  return el;
}

const segmenter=typeof Intl.Segmenter==='function' ? new Intl.Segmenter(undefined,{granularity:'grapheme'}) : null;
const graphemes=text=>segmenter ? Array.from(segmenter.segment(text),part=>part.segment) : Array.from(text);

function highlight(text,other){
  const words=node('span','nr-words');
  words.textContent=text;
  if(!text || !other || text.length+other.length>6000)return words;
  const a=graphemes(text),b=graphemes(other);
  let left=0,right=0;
  while(left<a.length && a[left]===b[left])left++;
  while(right<a.length-left && a.at(-1-right)===b.at(-1-right))right++;
  if(left+right>0 && left+right<a.length)
    words.replaceChildren(a.slice(0,left).join(''),node('mark','',a.slice(left,a.length-right).join('')),a.slice(a.length-right).join(''));
  return words;
}

function changes(diff,t){
  const view=node('div','nr-diff');
  diff.groups.forEach(({kind,lines,oldLine,newLine},index)=>{
    const pair=kind==='add'?diff.groups[index-1]:kind==='remove'?diff.groups[index+1]:null;
    const paired=pair && pair.kind!=='same' && pair.lines.length===lines.length;
    function rows(from,to){
      const fragment=document.createDocumentFragment();
      for(let n=from;n<to;n++){
        const line=node('div','nr-line nr-'+kind);
        const gutter=node('span','nr-number',String((kind==='remove'?oldLine:newLine)+n));
        gutter.setAttribute('aria-hidden','true');
        const sign=node('span','nr-sign',kind==='same'?'':kind==='add'?'+':'−');
        if(kind!=='same'){
          sign.setAttribute('role','img');
          sign.setAttribute('aria-label',t(kind==='add'?'notes.addition':'notes.deletion'));
        }
        line.append(gutter,sign,highlight(lines[n],paired?pair.lines[n]:null));
        fragment.append(line);
      }
      return fragment;
    }
    const first=index===0?0:2, last=lines.length-(index===diff.groups.length-1?0:2);
    if(kind!=='same' || last-first<3){view.append(rows(0,lines.length));return;}
    const expand=node('button','nr-expand',t('notes.unchanged',{count:last-first}));
    expand.type='button';
    expand.onclick=()=>expand.replaceWith(rows(first,last));
    view.append(rows(0,first),expand,rows(last,lines.length));
  });
  return view;
}

// Keep both sides of a rewrite visible even if the deletion is long.
// Blank separators and Markdown fences still count in the complete diff.
export function noteEditExcerpt(diff){
  const sample=[],seen={add:0,remove:0};
  const both=diff.added && diff.removed;
  for(const [index,group] of diff.groups.entries()){
    const {kind,lines}=group;
    if(kind==='same')continue;
    const pair=diff.groups[index+(kind==='add'?-1:1)];
    const limit=both ? (kind==='remove'?2:3) : 4;
    for(let i=0;i<lines.length&&seen[kind]<limit;i++){
      const text=lines[i];
      if(!text.trim() || /^\s*(?:`{3,}|~{3,})[\w+.-]*\s*$/.test(text))continue;
      seen[kind]++;
      sample.push({kind,text,other:pair && pair.kind!=='same' && lines.length===pair.lines.length?pair.lines[i]:null});
    }
  }
  return sample;
}

function totals(diff,t){
  const summary=node('div','nr-totals');
  for(const [kind,key,sign,count] of [['add','notes.addedLines','+',diff.added],['remove','notes.removedLines','−',diff.removed]]){
    const value=node('span','nr-'+kind,sign+count);
    value.title=t(key,{count});
    value.setAttribute('aria-label',value.title);
    summary.append(value);
  }
  return summary;
}

export function noteReviewCard({t,load,save,open,update}){
  const card=node('section','nr-card');
  card.setAttribute('aria-label',t('notes.editPreview'));
  const header=node('div','nr-card-head'),sample=node('div','nr-sample'),footer=node('div','nr-card-foot');
  const title=node('span','nr-title');
  title.innerHTML=icon('edit',14);
  title.append(t('notes.editPreview'));
  header.append(title);
  const status=node('div','nr-feedback');
  status.setAttribute('role','status');
  const expand=node('button','conversation-note-edit',t('notes.fullDiff'));
  expand.type='button';
  expand.setAttribute('aria-label',t('notes.review'));
  expand.insertAdjacentHTML('beforeend',icon('expand',13));
  expand.onclick=async()=>{
    expand.disabled=true;
    try{await open(expand,show);}
    catch(error){status.textContent=error.message;}
    finally{expand.disabled=false;}
  };
  const apply=node('button','nr-save');
  apply.type='button';
  card.append(header,sample,status,footer);
  function show(proposal){
    if(!card.isConnected)return;
    const original=proposal.base_text??proposal.current_text;
    const diff=compareNoteLines(original,proposal.text);
    const saved=proposal.applied_version,stale=!saved && proposal.current_version!==proposal.base_version;
    update(()=>{
      header.replaceChildren(title);
      sample.replaceChildren();
      footer.replaceChildren(expand);
      status.textContent='';
      if(stale){status.textContent=t('notes.outdated');return;}
      if(saved && proposal.base_text===undefined){status.textContent=t('notes.savedVersion',{version:saved});return;}
      if(!diff.added&&!diff.removed){status.textContent=t('notes.unchangedNote');return;}
      header.append(totals(diff,t));
      for(const {kind,text,other} of noteEditExcerpt(diff)){
        const row=node('div','nr-preview-line nr-'+kind);
        const sign=node('span','nr-symbol',kind==='add'?'+':'−');
        sign.setAttribute('aria-label',t(kind==='add'?'notes.addition':'notes.deletion'));
        row.append(sign,highlight(text,other));
        sample.append(row);
      }
      if(!sample.childElementCount)sample.append(node('div','nr-format',t('notes.formatOnly')));
      if(saved){
        const receipt=node('span','nr-saved');
        receipt.innerHTML=icon('check',15);
        receipt.append(t('notes.applied',{version:saved}));
        footer.append(receipt);
        return;
      }
      apply.disabled=false;
      apply.textContent=t('notes.applyEdit');
      footer.append(apply);
      apply.onclick=async()=>{
        if(apply.disabled)return;
        expand.disabled=apply.disabled=true;
        apply.textContent=t('notes.saving');
        status.textContent='';
        try{
          const record=await save(proposal);
          show({...proposal,base_text:original,applied_version:record.version});
        }catch(error){
          if(error.status===409){await refresh();return;}
          status.textContent=error.message||t('notes.unconfirmed');
          apply.textContent=t('notes.applyEdit');
          apply.disabled=false;
        }finally{expand.disabled=false;}
      };
    });
  }
  async function refresh(){
    try{show(await load());}
    catch(error){
      if(!card.isConnected)return;
      const retry=node('button','conversation-note-edit',t('auth.retry'));
      retry.type='button';
      retry.onclick=async()=>{retry.disabled=true;await refresh();};
      status.textContent=error.message;
      footer.replaceChildren(retry);
    }
  }
  return {card,refresh};
}

export function noteReviewDialog({proposal,t,save,close,restart}){
  const dialog=node('dialog','note-review');
  const title=t('notes.review');
  dialog.setAttribute('aria-label',title);
  const control=(label,cls,action)=>{
    const b=node('button',cls,label);
    b.type='button';
    b.onclick=action;
    return b;
  };
  const header=node('header','nr-head'), tools=node('div','nr-tools');
  const dismiss=control('','nr-close',close);
  dismiss.title=t('settings.close');
  dismiss.setAttribute('aria-label',dismiss.title);
  dismiss.innerHTML=icon('close',17);
  const file=node('span','nr-file');
  file.innerHTML=icon('edit',18);
  const label=node('h2','',title);
  const version=node('span','nr-version','v'+proposal.base_version);
  header.append(file,label,version,dismiss);
  const comparison=node('div','discussion-note-edit-comparison');
  const footer=node('footer','nr-foot');
  const notice=node('span','nr-notice');
  notice.setAttribute('role','status');
  const cancel=control(t('auth.cancel'),'nr-cancel',close);
  const apply=control(t('notes.saveVersion'),'nr-apply',async()=>{
    apply.disabled=cancel.disabled=dismiss.disabled=true;
    notice.textContent=t('notes.saving');
    try{
      const record=await save();
      if(dialog.isConnected)saved(record.version);
    }catch(error){
      notice.textContent=error.message;
      apply.disabled=cancel.disabled=dismiss.disabled=false;
    }
  });
  function saved(number){
    dismiss.disabled=false;
    version.textContent+=' → v'+number;
    notice.textContent=t('notes.savedVersion',{version:number});
    footer.replaceChildren(notice,control(t('prefs.done'),'nr-apply',close));
    footer.lastChild.focus();
  }
  dialog.append(header,tools,comparison,footer);
  dialog.oncancel=event=>{event.preventDefault();if(!dismiss.disabled)close();};
  dialog.onkeydown=event=>{if(event.key==='Escape')event.stopPropagation();};
  const original=proposal.base_text??proposal.current_text;
  const diff=compareNoteLines(original,proposal.text);
  const tabs=node('div','nr-modes');
  tabs.setAttribute('role','group');
  tabs.setAttribute('aria-label',title);
  function mode(key,content){
    const select=control(t(key),'',()=>{
      for(const b of tabs.children)b.setAttribute('aria-pressed',String(b===select));
      for(const item of comparison.children)item.inert=item!==content;
    });
    tabs.append(select);
    comparison.append(content);
  }
  mode('notes.changes',changes(diff,t));
  for(const [key,text,symbol] of [['chat.originalText',original,'records'],['notes.revised',proposal.text,'edit']]){
    const card=agentNoteCard(text,t(key),{symbol});
    const source=node('details','agent-note-source');
    source.append(node('summary','',t('notes.markdown')),node('pre','',text));
    card.firstElementChild.append(source);
    mode(key,card);
  }
  tabs.firstChild.click();
  tools.append(tabs,totals(diff,t));
  const history=node('span','nr-history');
  history.innerHTML=icon('history',15);
  history.append(t('notes.historyKept'));
  notice.append(history);
  footer.append(notice,cancel,apply);
  if(proposal.applied_version){
    if(proposal.base_text===undefined){tools.remove();comparison.remove();}
    saved(proposal.applied_version);
  }else if(proposal.current_version!==proposal.base_version){
    notice.textContent=t('notes.stale',{version:proposal.current_version});
    apply.remove();
    if(restart)footer.append(control(t('notes.redraft'),'nr-apply',restart));
  }else if(!diff.added && !diff.removed){
    notice.textContent=t('notes.unchangedNote');
    apply.remove();
  }
  return dialog;
}
