const KEY='tormie.macos.discussion.v1', DEFAULT=.44, DIVIDER=8, MIN_NOTES=320, MIN_AI=300;
const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));

// Only a preferred device-local proportion is stored. Content and identities stay out.
export function createDiscussionLayout({getIdentity=()=>null,onClose=()=>{},onChange=()=>{},isComposing=()=>false}={}){
  let ratio=DEFAULT,root,notes,panel,divider,scrim,win,observer,owner,mode,drag,listeners=[];
  try{const v=JSON.parse(localStorage.getItem(KEY));if(v&&Object.keys(v).length===1&&Number.isFinite(v.ratio)&&v.ratio>=.05&&v.ratio<=.95)ratio=v.ratio;}catch{}
  const identity=()=>JSON.stringify(getIdentity());
  const save=()=>{try{localStorage.setItem(KEY,JSON.stringify({ratio}));}catch{}};
  const available=()=>Math.max(0,root.clientWidth-DIVIDER);
  const width=()=>clamp((drag?.ratio??ratio)*available(),MIN_AI,Math.max(MIN_AI,available()-MIN_NOTES));
  function readingAnchors(){return [...root.querySelectorAll('.conversation,.record-scroll')].map(view=>{const top=view.getBoundingClientRect().top;const node=[...view.querySelectorAll('.markdown > *, .record-top, .record-body > *')].find(n=>n.getBoundingClientRect().bottom>top+1);return {view,node,offset:node?.getBoundingClientRect().top-top,bottom:view.scrollTop>0&&view.scrollHeight-view.scrollTop-view.clientHeight<3};});}
  function paint(){
    if(!root)return;const anchors=readingAnchors();root.dataset.discussionMode=mode;
    if(drag)root.dataset.discussionDragging='true';else delete root.dataset.discussionDragging;
    const ai=width();root.style.setProperty('--discussion-width',ai+'px');
    divider.hidden=mode!=='split';scrim.hidden=mode!=='overlay';scrim.tabIndex=-1;
    notes.inert=mode==='overlay';notes.setAttribute('aria-hidden',String(mode==='overlay'));
    if(panel){panel.setAttribute('role',mode==='overlay'?'dialog':'complementary');panel.setAttribute('aria-label','Agent discussion');if(mode==='overlay')panel.setAttribute('aria-modal','true');else panel.removeAttribute('aria-modal');}
    divider.setAttribute('aria-valuemin',String(MIN_AI));divider.setAttribute('aria-valuemax',String(Math.max(MIN_AI,available()-MIN_NOTES)));divider.setAttribute('aria-valuenow',String(Math.round(ai)));divider.setAttribute('aria-valuetext',`Notes ${Math.round(available()-ai)} pixels, AI ${Math.round(ai)} pixels`);
    onChange({ratio:ai/Math.max(1,available()),mode});
    for(const {view,node,offset,bottom} of anchors){if(bottom)view.scrollTop=view.scrollHeight;else if(node)view.scrollTop+=node.getBoundingClientRect().top-view.getBoundingClientRect().top-offset;}
  }
  function settle(commit=false){
    if(!drag)return;const pending=drag;drag=undefined;
    if(commit&&pending.owner===identity()&&mode==='split'){ratio=pending.ratio;save();}
    const body=root.ownerDocument.body;body.style.userSelect=pending.select;body.style.webkitUserSelect=pending.webkit;body.style.cursor=pending.cursor;
    try{if(divider.hasPointerCapture(pending.id))divider.releasePointerCapture(pending.id);}catch{}
    paint();win.dispatchEvent(new CustomEvent('tormie-discussion-resize-end'));
  }
  function sync(){
    if(!root)return;const next=!panel||root.closest('.quick-note')?'hidden':root.clientWidth>=680?'split':'overlay';
    if(next!==mode){settle(false);mode=next;}paint();
  }
  const listen=(node,name,fn,options)=>{node.addEventListener(name,fn,options);listeners.push(()=>node.removeEventListener(name,fn,options));};
  function detach(){settle(false);observer?.disconnect();for(const remove of listeners)remove();listeners=[];if(notes){notes.inert=false;notes.removeAttribute('aria-hidden');}root=notes=panel=divider=scrim=win=observer=undefined;}
  function attach(next){
    const same=owner===identity(),priorMode=mode;detach();owner=identity();root=next;if(!root)return;
    notes=root.querySelector(':scope > .records-pane');panel=root.querySelector(':scope > .inspector');divider=root.querySelector('[data-discussion-resize]');scrim=root.querySelector('[data-discussion-scrim]');
    if(!notes||!divider||!scrim){root=undefined;return;}win=root.ownerDocument.defaultView;mode=undefined;sync();
    listen(divider,'pointerdown',e=>{if(drag||e.button!==0||mode!=='split')return;e.preventDefault();const body=root.ownerDocument.body;drag={id:e.pointerId,x:e.clientX,start:width(),ratio:width()/available(),owner:identity(),select:body.style.userSelect,webkit:body.style.webkitUserSelect,cursor:body.style.cursor};body.style.userSelect='none';body.style.webkitUserSelect='none';body.style.cursor='col-resize';divider.setPointerCapture(e.pointerId);paint();});
    listen(divider,'pointermove',e=>{if(!drag||e.pointerId!==drag.id)return;if(drag.owner!==identity()){settle(false);return;}drag.ratio=clamp(drag.start-(e.clientX-drag.x),MIN_AI,available()-MIN_NOTES)/available();paint();});
    listen(divider,'pointerup',e=>{if(drag?.id===e.pointerId)settle(true);});
    for(const name of ['pointercancel','lostpointercapture'])listen(divider,name,e=>{if(drag?.id===e.pointerId)settle(false);});
    listen(win,'blur',()=>settle(false));
    listen(divider,'dblclick',()=>{ratio=DEFAULT;save();paint();});
    listen(divider,'keydown',e=>{if(mode!=='split'||!['ArrowLeft','ArrowRight','Home','End','Enter'].includes(e.key))return;e.preventDefault();const step=e.shiftKey?1:10;ratio=(e.key==='Enter'?DEFAULT*available():e.key==='Home'?MIN_AI:e.key==='End'?available()-MIN_NOTES:width()+(e.key==='ArrowLeft'?step:-step))/available();ratio=clamp(ratio,.05,.95);save();paint();});
    listen(scrim,'click',()=>onClose());
    listen(win,'keydown',e=>{if(e.isComposing||e.keyCode===229||isComposing())return;if(e.key==='Escape'&&drag){e.preventDefault();e.stopPropagation();settle(false);return;}if(e.defaultPrevented||mode!=='overlay'||root.ownerDocument.querySelector('#overlay [role="dialog"],.card-menu:not([hidden]),.mention-picker'))return;if(e.key==='Escape'){e.preventDefault();onClose();}if(e.key==='Tab'){const all=[...panel.querySelectorAll('button:not(:disabled),textarea:not(:disabled),select:not(:disabled),summary,[tabindex="0"]')].filter(n=>n.getClientRects().length);const first=all[0],last=all.at(-1),current=root.ownerDocument.activeElement;if(e.shiftKey&&(current===first||!panel.contains(current))){e.preventDefault();last?.focus();}else if(!e.shiftKey&&(current===last||!panel.contains(current))){e.preventDefault();first?.focus();}}});
    observer=new ResizeObserver(sync);observer.observe(root);
    if(mode==='overlay'&&(!same||priorMode!=='overlay'))requestAnimationFrame(()=>{if(root===next&&mode==='overlay'&&!panel.contains(root.ownerDocument.activeElement)&&!root.ownerDocument.querySelector('#overlay [role="dialog"]'))panel.querySelector('[data-action="close-inspector"]')?.focus({preventScroll:true});});
  }
  function reset(){detach();owner=mode=undefined;}
  return {attach,reset,dispose:reset,setRatio(value){if(!Number.isFinite(value)||!root||owner!==identity())return;settle(false);ratio=clamp(value,.05,.95);save();paint();}};
}
