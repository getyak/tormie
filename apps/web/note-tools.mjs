import {icon} from './desktop-icons.mjs';
import {activeTranslator} from './interface-language.mjs';
import {createCapturePlace} from './desktop-capture-place.mjs';
import {noteFormattingTools} from './writing-editor.mjs';

// The flex item already excludes Save, the count and (during edits) Cancel.
// Move the original buttons so their selection, permissions and handlers survive.
function fitNoteTools({tools,formatting,mediaTools,more,summary,panel,captionTools,positionTools}){
 const overflow=document.createElement('div');
 overflow.className='capture-overflow-tools';
 panel.prepend(overflow);
 const place=tools.querySelector('.capture-location-tool');
 let formats=[],media=[];
 function layout(){
  const width=tools.getBoundingClientRect().width;
  if(!width||mediaTools.querySelector('[data-active]'))return;
  const style=getComputedStyle(tools);
  const size=parseFloat(style.getPropertyValue('--note-tool-size'));
  if(!size)return;
  const gap=parseFloat(style.columnGap);
  const separator=parseFloat(style.getPropertyValue('--note-tool-divider'));
  const visibleFormats=formatting.hidden?[]:formats.filter(button=>!button.hidden);
  const [files,mic,...extra]=media;
  const priority=(!formatting.hidden&&visibleFormats.length?[...visibleFormats,mic,files,...extra,place]:[mic,files,...visibleFormats,...extra,place]).filter(Boolean);
  const capacity=space=>Math.floor((space+gap)/(size+gap));
  // Files, microphone and More fit together without the formatting divider.
  const slots=mic&&visibleFormats.length
   ?Math.max(capacity(width-separator),Math.min(3,capacity(width)))
   :capacity(width);
  const hasOptions=captionTools.childElementCount>0;
  const folded=slots<priority.length+Number(hasOptions);
  const visible=new Set(priority.slice(0,folded?Math.max(1,slots-1):priority.length));
  const active=document.activeElement;
  const inMenu=panel.contains(active);
  const hidden=[];
  function distribute(group,items){
   if(group===formatting&&formatting.hidden)return;
   for(const [index,item] of items.entries()){
    if(!item.hidden&&!visible.has(item))hidden.push(item);
    else if(item.parentNode!==group){
     const next=items.slice(index+1).find(other=>other.parentNode===group);
     group.insertBefore(item,next||null);
    }
   }
  }
  distribute(formatting,formats);
  distribute(mediaTools,media);
  if(place)distribute(tools,[place]);
  hidden.forEach((button,index)=>{
   if(overflow.children[index]!==button)overflow.insertBefore(button,overflow.children[index]||null);
  });
  if(more.hasAttribute('data-overflow')!==folded){
   // The wide toolbar opens recording choices directly. Do not strand focus
   // on a page that disappears when the toolbar changes width.
   if(more.open)more.open=false;
   if(inMenu)summary.focus({preventScroll:true});
   more.toggleAttribute('data-overflow',folded);
   summary.dataset.interfaceLabel=folded?'desktop.moreTools':'capture.recordingOptions';
   summary.title=activeTranslator()(summary.dataset.interfaceLabel);
   summary.setAttribute('aria-label',summary.title);
   summary.innerHTML=folded?icon('more',18):icon('down',14);
  }
  const formatToggle=tools.querySelector('.capture-format-toggle');
  if(formatToggle){
   if(window.innerWidth<=350){
    if(formatToggle.parentNode!==overflow)overflow.append(formatToggle);
   }else if(formatToggle.parentNode===overflow){
    tools.insertBefore(formatToggle,more);
   }
  }
  if(!folded&&!hasOptions){
   more.open=false;
   if(active===summary)priority.at(-1)?.focus({preventScroll:true});
  }
  if(inMenu&&visible.has(active)){
   more.open=false;
   active.focus({preventScroll:true});
  }else if(hidden.includes(active)){
   (inMenu?active:summary).focus({preventScroll:true});
  }
  if(more.open)positionTools();
  // Ignore the moves above. Media renders replace their buttons as a group.
  changes.takeRecords();
 }
 const changes=new MutationObserver(records=>{
  if(records.some(r=>r.type==='childList'&&r.target===formatting))formats=[...formatting.children];
  if(records.some(r=>r.type==='childList'&&r.target===mediaTools)){
   for(const node of media)if(node.parentNode===overflow)node.remove();
   media=[...mediaTools.children];
  }
  layout();
 });
 changes.observe(formatting,{childList:true,attributes:true,attributeFilter:['hidden']});
 changes.observe(mediaTools,{childList:true});
 changes.observe(captionTools,{childList:true});
 changes.observe(tools,{subtree:true,attributes:true,attributeFilter:['hidden']});
 const resize=new ResizeObserver(layout);
 resize.observe(tools);
 // Opening More must preserve the editor selection for a formatting command.
 summary.addEventListener('mousedown',event=>{if(!event.button)event.preventDefault();});
 overflow.addEventListener('click',event=>{
  if(event.target.closest('button'))more.open=false;
 });
 return ()=>{changes.disconnect();resize.disconnect();};
}

// One tool order and disclosure for capture and inline edits.
export function mountNoteTools({tools,locationRow,inputID,host,identity,canChangePlace,onPlaceChange}) {
 const mediaTools=document.createElement('div');
 mediaTools.className='capture-media-tools';
 mediaTools.setAttribute('role','group');
 mediaTools.dataset.interfaceLabel='desktop.media';
 mediaTools.setAttribute('aria-label',activeTranslator()('desktop.media'));
 const compactMac=host.source==='macos'&&host.shortcutCapture;
 const recordingOptions=!compactMac;
 const more=document.createElement('details');
 const secondaryMedia=recordingOptions?null:document.createElement('div');
 const formatting=document.createElement('div');
 const captionTools=document.createElement('div');
 const locationTools=compactMac?document.createElement('div'):tools;
 const moreEvents=new AbortController();
 let moreObserver,placePicker;
 formatting.className='capture-format-tools';
 formatting.id='capture-format-tools-'+inputID;
 formatting.setAttribute('role','group');
 formatting.dataset.interfaceLabel='capture.formattingLabel';
 formatting.setAttribute('aria-label',activeTranslator()('capture.formattingLabel'));
 const formatToggle=document.createElement('button');
 formatToggle.type='button';
 formatToggle.className='icon-button capture-format-toggle';
 formatToggle.dataset.interfaceLabel='capture.formattingLabel';
 formatToggle.setAttribute('aria-label',activeTranslator()('capture.formattingLabel'));
 formatToggle.title=activeTranslator()('capture.formattingLabel');
 formatToggle.textContent='Aa';
 formatToggle.setAttribute('aria-expanded','false');
 formatToggle.setAttribute('aria-controls',formatting.id);
 let formatPanel=null;
 if(!compactMac){
  // Keep the first frame quiet: plain writing, voice and save are visible;
  // formatting opens on request from the Aa control in a compact popover.
  formatting.hidden=true;
  formatPanel=document.createElement('div');
  formatPanel.className='capture-format-panel';
  formatPanel.popover='manual';
  formatPanel.append(formatting);
  const closeFormatPanel=()=>{
   if(formatPanel.matches(':popover-open'))formatPanel.hidePopover();
  };
  formatToggle.onclick=()=>{
   const opening=!formatPanel.matches(':popover-open');
   if(opening){more.open=false;formatPanel.showPopover();positionFormatPanel();}
   else formatPanel.hidePopover();
   formatToggle.setAttribute('aria-expanded',String(opening));
   formatToggle.classList.toggle('is-active',opening);
  };
  formatPanel.addEventListener('beforetoggle',event=>{
   if(event.newState==='closed'){
    formatToggle.setAttribute('aria-expanded','false');
    formatToggle.classList.remove('is-active');
    if(formatting.contains(document.activeElement))formatToggle.focus({preventScroll:true});
   }
  });
  document.addEventListener('pointerdown',event=>{
   if(formatPanel.matches(':popover-open')&&!formatPanel.contains(event.target)&&!formatToggle.contains(event.target))closeFormatPanel();
  },{capture:true,signal:moreEvents.signal});
  document.addEventListener('keydown',event=>{
   if(!formatPanel.matches(':popover-open')||event.defaultPrevented||event.key!=='Escape'||event.isComposing||event.keyCode===229)return;
   event.preventDefault();event.stopPropagation();closeFormatPanel();formatToggle.focus({preventScroll:true});
  },{capture:true,signal:moreEvents.signal});
  window.addEventListener('resize',()=>positionFormatPanel(),{signal:moreEvents.signal});
  document.addEventListener('scroll',event=>{if(!formatPanel.contains(event.target))positionFormatPanel();},{capture:true,signal:moreEvents.signal});
  tools.append(formatToggle,formatPanel,mediaTools);
 }else tools.append(formatting,mediaTools);
 tools.addEventListener('keydown',event=>{
  if(event.key!=='ArrowLeft'&&event.key!=='ArrowRight')return;
  const buttons=[...tools.querySelectorAll('button:enabled, summary')].filter(button=>!button.closest('[inert]')&&button.getClientRects().length);
  const index=buttons.indexOf(event.target);
  if(index<0)return;
  const step=event.key==='ArrowLeft'?-1:1;
  event.preventDefault();
  buttons[(index+step+buttons.length)%buttons.length].focus();
 });
 captionTools.className='capture-caption-tools';
 more.className='capture-more-tools';
 more.toggleAttribute('data-recording-options',recordingOptions);
 more.toggleAttribute('data-overflow',compactMac);
 more.innerHTML=recordingOptions
  ? '<summary data-interface-label="capture.recordingOptions" aria-label="'+activeTranslator()('capture.recordingOptions')+'" title="'+activeTranslator()('capture.recordingOptions')+'">'+icon('down',14)+'</summary>'
  : '<summary data-interface-label="desktop.moreTools" aria-label="'+activeTranslator()('desktop.moreTools')+'" title="'+activeTranslator()('desktop.moreTools')+'">'+icon('more',18)+'</summary>';
 const panel=document.createElement('div');
 panel.className='capture-more-panel';
 panel.popover='manual';
 if(secondaryMedia){
  secondaryMedia.className='capture-secondary-media';
  panel.append(formatting,secondaryMedia);
 }
 if(compactMac){
  locationTools.className='capture-location-tools';
  panel.append(locationTools);
 }
 const modes=document.createElement('button'),back=document.createElement('button');
 modes.type=back.type='button';
 modes.className='capture-options-next';
 modes.innerHTML=icon('sliders',18)+activeTranslator()('capture.recordingOptions')+icon('right',14);
 back.className='capture-options-back';
 back.innerHTML=icon('left',16)+activeTranslator()('capture.recordingOptions');
 back.setAttribute('aria-label',activeTranslator()('desktop.backToMoreTools'));
 panel.append(modes,back,captionTools);
 more.append(panel);
 if(recordingOptions)tools.append(more);
 else tools.append(mediaTools,more);
 const summary=more.querySelector('summary');
 function showModes(open){
  panel.toggleAttribute('data-modes',open);
  panel.scrollTop=0;
  positionTools();
  (open?captionTools.querySelector('button:enabled')||back:modes).focus({preventScroll:true});
 }
 modes.onclick=()=>showModes(true);
 back.onclick=()=>showModes(false);
 panel.addEventListener('keydown',event=>{
  if(event.isComposing||event.keyCode===229)return;
  if(event.key==='ArrowRight'&&event.target===modes)showModes(true);
  else if(event.key==='ArrowLeft'&&panel.hasAttribute('data-modes'))showModes(false);
  else if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)){
   const choices=[...panel.querySelectorAll('button:enabled')].filter(node=>node.getClientRects().length);
   const index=choices.indexOf(event.target);
   const next=event.key==='Home'?0:event.key==='End'?choices.length-1:index+(event.key==='ArrowDown'?1:-1);
   choices.at(next%choices.length)?.focus();
  }else return;
  event.preventDefault();event.stopPropagation();
 });
 // Position the disclosure above the viewport clip even in a short window.
 function positionTools(){
  if(!panel.matches(':popover-open'))return;
  const view=window.visualViewport,margin=8,gap=4;
  const left=(view?.offsetLeft||0)+margin,top=(view?.offsetTop||0)+margin;
  const right=left+(view?.width||innerWidth)-margin*2,bottom=top+(view?.height||innerHeight)-margin*2;
  panel.style.maxWidth=Math.max(0,right-left)+'px';
  panel.style.maxHeight=Math.max(0,bottom-top)+'px';
  const anchor=summary.getBoundingClientRect(),box=panel.getBoundingClientRect();
  const below=anchor.bottom+gap,above=anchor.top-gap;
  let x=anchor.left,y=below;
  if(below+box.height>bottom){
   if(above-box.height>=top)y=above-box.height;
   else if(anchor.left-gap-box.width>=left||anchor.right+gap+box.width<=right){
    // Short windows can fit the full list beside the writing toolbar.
    x=anchor.left-gap-box.width>=left?anchor.left-gap-box.width:anchor.right+gap;
    y=anchor.bottom-box.height;
   }else if(compactMac){
    // The global shortcut can be just 178 pt tall, with the footer occupying
    // a third of it. Let the list use the viewport and scroll independently.
    y=top;
   }else{
    const up=above-top>bottom-below;
    panel.style.maxHeight=Math.max(0,up?above-top:bottom-below)+'px';
    y=up?top:below;
   }
  }
  panel.style.left=Math.max(left,Math.min(x,right-box.width))+'px';
  panel.style.top=Math.max(top,Math.min(y,bottom-panel.getBoundingClientRect().height))+'px';
 }
 function positionFormatPanel(){
  if(!formatPanel?.matches(':popover-open'))return;
  const margin=8,toggle=formatToggle.getBoundingClientRect(),box=formatPanel.getBoundingClientRect();
  const left=Math.max(margin,Math.min(toggle.left,innerWidth-margin-box.width));
  // Narrow screens place the palette below the toolbar so the text being
  // edited stays visible; wider windows keep it above the controls.
  const below=innerWidth<=480;
  let top=below?toggle.bottom+6:toggle.top-box.height-6;
  if(below&&top+box.height>innerHeight-margin)top=toggle.top-box.height-6;
  if(!below&&top<margin)top=toggle.bottom+6;
  formatPanel.style.left=left+'px';formatPanel.style.top=Math.max(margin,Math.min(top,innerHeight-margin-box.height))+'px';
 }
 function syncTools(){
  if(!more.isConnected)return;
  if(more.open){
   if(!panel.matches(':popover-open'))panel.showPopover();
   positionTools();
  }else if(panel.matches(':popover-open'))panel.hidePopover();
 }
 summary.addEventListener('click',event=>{
  event.preventDefault();more.open=!more.open;syncTools();
 });
 more.addEventListener('toggle',syncTools);
 document.addEventListener('pointerdown',event=>{
  if(more.open&&!more.contains(event.target)){more.open=false;syncTools();}
 },{signal:moreEvents.signal});
 // A mouse-opened toolbar can leave focus in the editor, which also handles Escape.
 document.addEventListener('keydown',event=>{
  if(event.defaultPrevented||!more.open||event.key!=='Escape'||event.isComposing||event.keyCode===229||(!compactMac&&document.querySelector('dialog[open]')))return;
  event.preventDefault();event.stopPropagation();
  if(panel.hasAttribute('data-modes'))return showModes(false);
  more.open=false;syncTools();summary.focus({preventScroll:true});
 },{capture:true,signal:moreEvents.signal});
 panel.addEventListener('beforetoggle',event=>{
  if(event.newState==='closed'){
   panel.removeAttribute('data-modes');
   more.open=false;
  }
 });
 window.addEventListener('resize',positionTools,{signal:moreEvents.signal});
 document.addEventListener('scroll',event=>{
  if(!panel.contains(event.target))positionTools();
 },{capture:true,signal:moreEvents.signal});
 window.visualViewport?.addEventListener('resize',positionTools,{signal:moreEvents.signal});
 window.visualViewport?.addEventListener('scroll',positionTools,{signal:moreEvents.signal});
 moreObserver=new ResizeObserver(positionTools);
 moreObserver.observe(panel);moreObserver.observe(summary);
 if(host.source==='macos'||host.source==='web'){
  placePicker=createCapturePlace({tools:locationTools,row:locationRow,id:inputID+'-place',platform:host.platformActions,
   placeRecords:host.placeRecords,searchPlaces:()=>host.capabilities?.()?.note_places===true,
   request:(path,options)=>host.request(path,{...options,identity}),
   openExternal:host.openExternal,canChange:canChangePlace,onChange:onPlaceChange});
 }

 const stopLayout=!compactMac&&fitNoteTools({tools,formatting,mediaTools,more,summary,panel,captionTools,positionTools});
 return {formatting,placePicker,mediaTools,secondaryMedia,captionTools,
  onSecondaryRecording:()=>{more.open=false;},
  dispose(){if(stopLayout)stopLayout();placePicker?.dispose();moreEvents.abort();moreObserver?.disconnect();}
 };
}

const formatLabelKeys={'Add a tag':'desktop.addTag','Bold':'capture.bold','Italic':'desktop.italic','Strikethrough':'desktop.strikethrough','Bulleted list':'desktop.bulletedList','Numbered list':'desktop.numberedList','Quote':'capture.quote','Code block':'desktop.codeBlock','Markdown source':'notes.markdown'};
export function mountNoteFormatting(formatting,getEditor,{inline=false,iconButton=false,sourceToggle=false}={}){
 const tools=sourceToggle?[...noteFormattingTools,['Markdown source','markdown','source']]:noteFormattingTools;
 const tr=activeTranslator();
 for(const [raw,symbol,kind] of tools){
  const key=formatLabelKeys[raw],label=key?tr(key):raw;
  const button=document.createElement('button');
  button.type='button';
  if(iconButton)button.className='icon-button';
  if(key)button.dataset.interfaceLabel=key;
  button.setAttribute('aria-label',label);
  button.title=label;
  button.innerHTML=icon(symbol,18);
  // Keep the editor's selection until the formatting command consumes it.
  button.onmousedown=event=>{if(event.button===0)event.preventDefault();};
  if(inline)button.dataset.inlineFormat=kind;
  if(kind==='source')button.dataset.source='';
  button.onclick=()=>kind==='source'?getEditor().toggleSource():getEditor().insert(kind);
  formatting.append(button);
 }
 return formatting.querySelector('[data-source]');
}

export function noteVoiceTools(host,root){
 const liveCaptions=()=>typeof host.liveCaptions==='function'?host.liveCaptions():host.liveCaptions;
 return {liveCaptions,captureVoice:{root,mac:host.source==='macos',available:()=>{
  const values=host.capabilities?.();
  return values?.voice_jobs===true&&(values.voice===true||liveCaptions()?.enabled===true);
 }}};
}
