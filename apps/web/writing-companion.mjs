import {presentation} from './interface-language.mjs';

const path='/writing-companion';
const button=(label,click)=>{
 const el=document.createElement('button');
 el.type='button';el.textContent=label;el.onclick=click;
 return el;
};

// A single foreground Notes editor owns observations. The client coalesces input
// and enforces consent & freshness. The Agent chooses the next event or delay.
export function createWritingCompanion({host,editor,entry,current,foreground,read,caret,draftButton,draftID,unread,setUnread,attachmentCount}){
 const identity=host.getIdentity();
 const events=new AbortController(),{signal}=events;
 let state,revision=0,epoch=0,timer,request,previous,wake,offer,paused=false,composing=false;
 let lastText='',lastSelection='',lastChange=Date.now(),visible=false,view,error=false,opened=false,shown=false;
 const copy=()=>presentation(identity).t;
 function clear(editing=false){
  interrupt();
  // Preserve the pause control, its focus and the history layout during typing.
  if(editing&&!offer&&!error)return;
  const hadMessage=offer?.message_id;
  offer=null;error=false;render();
  if(hadMessage)view?.changed?.();
 }
 function reset(){
  paused=false;shown=false;previous=wake=null;lastText=lastSelection='';revision++;clear();
 }
 function allowed(){
  return current()&&opened&&!paused&&state?.enabled&&state.ready;
 }
 function attentive(){
  return allowed()&&!composing&&foreground()&&!document.hidden&&document.hasFocus()&&editor.contains(document.activeElement);
 }
 function dismiss(){
  previous={decision:'dismissed',topic:offer.topic||offer.anchor};wake=null;
  clear();entry.focus({preventScroll:true});
 }
 function render(){
  const t=copy();
  if(draftButton){
   const pending=!!draftID?.()&&!!unread?.();
   const label=t(pending?'writing.unread':'writing.draft');
   draftButton.setAttribute('aria-label',label);
   draftButton.title=label;
   draftButton.toggleAttribute('data-unread',pending);
  }
  entry.toggleAttribute('data-writing-error',error);
  if(offer&&!visible)entry.setAttribute('aria-description',t('writing.name'));
  else entry.removeAttribute('aria-description');
  entry.toggleAttribute('data-discovery',!!offer&&!visible&&!draftID?.());
  if(!view)return;
  const {node,open,discuss}=view;
  const files=draftID?.()?attachmentCount?.():0;
  const reviewing=state?.enabled&&state.ready;
  node.hidden=!opened||(!reviewing&&!files);
  node.replaceChildren();
  if(node.hidden)return;
  if(files){
   const status=document.createElement('small');
   status.textContent=t('writing.files',{count:files});
   node.append(status);
  }
  if(!reviewing)return;
  const heading=document.createElement('div');
  const title=document.createElement('strong');
  title.textContent=t('writing.name');
  heading.append(title,button(t(paused?'writing.resume':'writing.pause'),()=>{
   paused=!paused;
   revision++;wake=previous=null;clear();
   if(!paused)editor.querySelector('textarea,[contenteditable=true]')?.focus({preventScroll:true});
  }));
  node.append(heading);
  if(error){
   const status=document.createElement('p');status.textContent=t('writing.error');
   node.append(status,button(t('auth.retry'),()=>{editor.querySelector('textarea,[contenteditable=true]')?.focus();void refresh();}));
  }
  if(!offer||!visible)return;
  shown=true;
  const item=offer;
  for(const source of item.sources){
   const link=source.record_id?button('',()=>open(source,link)):document.createElement('div');
   const quote=document.createElement('blockquote');
   quote.textContent=source.quote;
   const date=document.createElement('small');
   date.textContent=source.memory_id?t('writing.memory')+' · '+source.title:
     new Date(source.captured_at).toLocaleDateString()+' · '+(source.record_id?t('writing.source')+' ↗':t('writing.chat')+' · '+source.role);
   link.className='writing-source';link.append(quote,date);node.append(link);
  }
  if(item.content){
   const text=document.createElement('p');text.textContent=item.content;node.append(text);
  }
  const actions=document.createElement('div');
  actions.append(button(t('writing.discuss'),()=>discuss([item.content,...item.sources.map(s=>s.quote)].filter(Boolean).join('\n'))),
    button(t('writing.dismiss'),dismiss));
  if(item.tools?.length){
   const details=document.createElement('details'),summary=document.createElement('summary');
   summary.textContent=t('writing.tools');details.append(summary,document.createTextNode(item.tools.join(', ')));node.append(details);
  }
  node.append(actions);
 }
 function schedule(event,delay,selection){
  clearTimeout(timer);
  const stamp=revision;
  timer=setTimeout(()=>{
   if(stamp!==revision||!attentive()||!read().trim()||request)return;
   void decide(event,selection);
  },delay);
 }
 async function decide(event,selection,position=caret?.()){
  const draft=read(),id=draftID?.(),stamp=revision,controller=request=new AbortController();
  try{
   const answer=await host.request(path,{identity,method:'POST',signal:controller.signal,body:{
     ...(id?{draft_id:id,attachment_count:attachmentCount?.()||0}:{}),
     epoch:state.epoch,revision:stamp,event,draft,caret:position,idle_ms:Date.now()-lastChange,
     ...(selection?{selection}:{}),...(previous?{previous}:{})
   }});
   if(id!==draftID?.()||controller.signal.aborted||!attentive()||stamp!==revision||answer.revision!==stamp||draft!==read())return;
   error=false;wake=answer.wake;
   if(answer.decision==='offer'){
    if(!draft.includes(answer.anchor))return;
    previous={decision:'offer',topic:answer.topic||answer.anchor};
    offer=answer;
    if(id&&answer.message_id){
     shown=true;
     setUnread?.(!(visible&&view?.node?.isConnected));
    }
   }else{
    offer=null;
    previous=answer.decision==='wait'?{decision:'wait',topic:answer.topic,condition:answer.condition}:undefined;
   }
   render();
   if(id&&visible&&view)view.changed?.();
   if(wake?.idle_ms)schedule('idle',wake.idle_ms);
  }catch(e){
   if(controller.signal.aborted||stamp!==revision||!allowed())return;
   if([401,403,409].includes(e.status)){state=null;clear();void refresh(false);}
   else{error=true;render();}
  }finally{if(request===controller)request=null;}
 }
 function changed(event){
  if(!allowed()||composing)return;
  const text=read();
  if(!text.trim()){reset();return;}
  if(text===lastText&&!event)return;
  if(event==='attachment')event='edit';
  const rewrite=lastText&&(!text.startsWith(lastText)||text.length<lastText.length);
  lastText=text;lastChange=Date.now();lastSelection='';revision++;clear(true);
  // Mapping a rich caret to Markdown serializes a marked copy of the document.
  // Do it only after input settles, and reuse the position for this review.
  const stamp=revision;
  const first=wake?.settle_ms??1500;
  timer=setTimeout(()=>{
   if(stamp!==revision||!attentive()||request||text!==read())return;
   const position=caret?.();
   const prefix=text.slice(0,position??text.length);
   const paragraph=/\n\s*$/.test(prefix),sentence=/[。！？.!?][”’"']?\s*$/u.test(prefix);
   const kinds=event?[event]:[...(rewrite?['rewrite']:[]),...(paragraph?['paragraph']:[]),...(sentence?['sentence']:[]),'edit'];
   const match=kinds.find(k=>!wake||wake.events?.includes(k));
   const delay=match?(wake?.settle_ms??(paragraph||sentence?1500:3000)):wake?.idle_ms;
   if(delay==null)return;
   const remaining=delay-(Date.now()-lastChange);
   if(remaining>0)schedule(match||'idle',remaining);
   else void decide(match||'idle',undefined,position);
  },Math.min(first,wake?.idle_ms??first));
 }
 async function refresh(resume=true){
  if(!current()||!opened)return;
  const token=++epoch;
  try{
   const next=await host.request(path,{identity,signal});
   if(!current()||token!==epoch||!opened)return;
   if(state?.epoch!==next.epoch){previous=wake=undefined;revision++;clear();}
   state=next;render();
   if(resume&&attentive()&&read().trim())changed('resume');
  }catch{
   if(token===epoch){state=null;clear();}
  }
 }
 function interrupt(){clearTimeout(timer);request?.abort();request=null;}
 function resume(){
  if(!opened||!current()||!editor.contains(document.activeElement)||!document.hasFocus())return;
  if(!state){void refresh();return;}
  if(allowed()&&read()!==lastText)changed();
  else if(allowed()&&!offer&&read().trim()&&wake?.events?.includes('resume'))changed('resume');
  else if(allowed()&&wake?.idle_ms)schedule('idle',wake.idle_ms);
 }
 document.addEventListener('visibilitychange',()=>document.hidden?interrupt():resume(),{signal});
 editor.addEventListener('compositionstart',()=>{composing=true;revision++;clear(true);},{signal});
 editor.addEventListener('compositionend',()=>{composing=false;queueMicrotask(()=>changed());},{signal});
 editor.addEventListener('focusin',resume,{signal});
 editor.addEventListener('focusout',interrupt,{signal});
 window.addEventListener('blur',interrupt,{signal});
 window.addEventListener('focus',resume,{signal});
 window.addEventListener('writing-stop',()=>{epoch++;state=null;revision++;clear();},{signal});
 window.addEventListener('writing-settings',()=>{state=null;revision++;clear();void refresh();},{signal});
 document.addEventListener('selectionchange',()=>{
  if(!attentive())return;
  const el=document.activeElement;
  const range=window.getSelection();
  const text=el instanceof HTMLTextAreaElement?el.value.slice(el.selectionStart,el.selectionEnd):
    range&&editor.contains(range.anchorNode)&&editor.contains(range.focusNode)?range.toString():'';
  if(!text.trim()){
   if(lastSelection){lastSelection='';revision++;interrupt();}
   return;
  }
  if(text===lastSelection||!read().includes(text)||wake&&!wake.events?.includes('selection'))return;
  lastSelection=text;revision++;clear(true);schedule('selection',wake?.settle_ms??1500,text);
 },{signal});
 return {
  edit:event=>queueMicrotask(()=>{
   changed(event);
   if(event==='attachment'&&view)render();
  }),reset,
  shownMessage:()=>visible&&view?offer?.message_id:null,
  saving(){revision++;clear();return shown;},
  setOpen(value){
   if(opened===value)return;
   opened=value;epoch++;state=null;revision++;clear();
   if(value)void refresh();
  },
  show(value){visible=value;if(!value)view=null;render();},
  mount({node,open,discuss,changed}){
   view={node,open,discuss,changed};
   render();
  },
  readDiscussion(){
   if(visible&&view?.node?.isConnected&&unread?.()){setUnread(false);render();}
  },
  dispose(){epoch++;opened=false;clear();events.abort();}
 };
}
