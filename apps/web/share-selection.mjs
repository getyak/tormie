import {derivedRecordBody} from './record-text-layer.mjs';

// Only one visible note body or one saved chat message. Never include a reply's
// source card, controls, hidden fields, URLs behind a link or nearby media.
export function installShareSelection({root,host,signal,current,records,t,notify}) {
  const selector='[data-record] .record-body, .message[data-message-id] .message-body, .user[data-message-id] .aui-message-content';
  const tool=document.createElement('div');
  tool.className='share-excerpt-bar';
  tool.setAttribute('role','toolbar');
  tool.hidden=true;
  document.body.append(tool);
  let entry, clips=[];
  const button=(title,work)=>{
    const node=document.createElement('button');node.type='button';node.textContent=t(title);
    node.onmousedown=event=>event.preventDefault();
    node.onclick=()=>{if(current())work();};
    tool.append(node);return node;
  };
  const copy=async words=>{
    try {await host.copyText(words);notify(t('share.copiedSelectedText'));}
    catch{notify(t('chat.copyFailed'));}
  };
  const single=button('chat.copy',()=>copy(entry.text));
  const quote=button('share.quote',()=>copy(entry.text.split('\n').map(line=>'> '+line).join('\n')));
  const add=button('share.clip',()=>{
    clips.push(entry);entry=null;window.getSelection()?.removeAllRanges();display();
  });
  const send=button('share.title',()=>{
    if(clips.length) {
      const selected=clips.map((clip,i)=>({id:String(i),role:clip.role,text:clip.text,agent_name:clip.name,derived:clip.derived}));
      host.shareMessages(selected,new Set(selected.map(item=>item.id)));
    } else if(entry.note) host.shareNote({text:entry.text,derivedTranscript:entry.derived});
    else host.shareMessages([{id:'selection',role:entry.role,agent_name:entry.name,text:entry.text}],new Set(['selection']));
    reset();
  });
  const clear=button('share.close',reset);
  function reset(){
    clips=[];entry=null;tool.hidden=true;
  }
  function display(){
    tool.hidden=!entry&&!clips.length;
    single.hidden=quote.hidden=add.hidden=!entry;
    clear.hidden=!clips.length;
    send.textContent=t('share.title')+(clips.length?' · '+clips.length:'');
  }
  function update() {
    if(!current()||document.querySelector('dialog[open]'))return reset();
    const selection=document.getSelection();
    const range=selection?.rangeCount===1&&!selection.isCollapsed&&selection.getRangeAt(0);
    const element=node=>node?.nodeType===1?node:node?.parentElement;
    const body=range&&element(range.startContainer)?.closest(selector);
    entry=null;
    if(body && root.contains(body) && body===element(range.endContainer)?.closest(selector) &&
       !body.closest('.note-reflection, [contenteditable],.record-media') && ![...body.querySelectorAll('.record-media,button,textarea,input,[contenteditable],.tool-card,.source-card')].some(node=>range.intersectsNode(node))){
      const text=selection.toString();
      const note=body.closest('[data-record]'), message=body.closest('.message[data-message-id]');
      const source=note&&records().find(item=>item.id===note.dataset.record);
      if(text.trim()&&(source||message)){
        entry={text,note:!!source,role:message?.classList.contains('assistant')?'assistant':'user',
          name:message?.querySelector('.aui-message-author span:last-child')?.textContent||'Agent',derived:source&&derivedRecordBody(source)};
      }
    }
    display();
    if(entry){
      const box=range.getBoundingClientRect();
      tool.style.left=Math.max(8,Math.min(window.innerWidth-tool.offsetWidth-8,box.left+box.width/2-tool.offsetWidth/2))+'px';
      tool.style.top=Math.max(8,Math.min(window.innerHeight-tool.offsetHeight-8,box.top>tool.offsetHeight+12?box.top-tool.offsetHeight-8:box.bottom+8))+'px';
    }
  }
  document.addEventListener('selectionchange',update,{signal});
  root.addEventListener('scroll',()=>{if(!clips.length)reset();},{capture:true,signal});
  document.addEventListener('keydown',e=>{if(e.key==='Escape')reset();},{signal});
  signal.addEventListener('abort',()=>{reset();tool.remove();},{once:true});
  return reset;
}
