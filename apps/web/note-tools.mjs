import {icon} from './desktop-icons.mjs';
import {createCapturePlace} from './desktop-capture-place.mjs';
import {noteFormattingTools} from './writing-editor.mjs';

// One tool order and disclosure for both Mac note surfaces.
export function mountNoteTools({tools,locationRow,inputID,host,identity,canChangePlace,onPlaceChange}) {
 const mac=host.source==='macos';
 const mediaTools=document.createElement('div');
 mediaTools.className='capture-media-tools';
 mediaTools.setAttribute('role','group');
 mediaTools.setAttribute('aria-label','Media');
 const compactMac=mac&&host.shortcutCapture;
 const recordingOptions=mac&&!compactMac;
 const more=document.createElement('details');
 const secondaryMedia=recordingOptions?null:document.createElement('div');
 const formatting=document.createElement('div');
 const captionTools=mac?document.createElement('div'):null;
 const locationTools=compactMac?document.createElement('div'):tools;
 const moreEvents=new AbortController();
 let moreObserver,placePicker;
 if(mac){
  formatting.className='capture-format-tools';
  formatting.setAttribute('role','group');
  formatting.setAttribute('aria-label','Formatting');
  if(!compactMac)tools.append(formatting,mediaTools);
  tools.addEventListener('keydown',event=>{
   if(event.key!=='ArrowLeft'&&event.key!=='ArrowRight')return;
   const buttons=[...tools.querySelectorAll('button:enabled, summary')].filter(button=>button.getClientRects().length);
   const index=buttons.indexOf(event.target);
   if(index<0)return;
   const step=event.key==='ArrowLeft'?-1:1;
   event.preventDefault();
   buttons[(index+step+buttons.length)%buttons.length].focus();
  });
  captionTools.className='capture-caption-tools';
 }
 if(more){
  more.className='capture-more-tools';
  more.toggleAttribute('data-recording-options',recordingOptions);
  more.innerHTML=recordingOptions
   ? '<summary aria-label="Recording options" title="Recording options">'+icon('down',14)+'</summary>'
   : compactMac
    ? '<summary aria-label="More tools" title="More tools">'+icon('more',18)+'</summary>'
    : '<summary>More tools</summary>';
  const panel=document.createElement('div');
  panel.className='capture-more-panel';
  panel.popover='manual';
  if(secondaryMedia){
   secondaryMedia.className='capture-secondary-media';
   panel.append(formatting,secondaryMedia);
  }
  if(compactMac)panel.append(locationTools);
  if(captionTools)panel.append(captionTools);
  more.append(panel);
  if(recordingOptions)tools.append(more);
  else tools.append(mediaTools,more);
  const summary=more.querySelector('summary');
  // Position the disclosure above the viewport clip even in a short window.
  function positionTools(){
   if(!panel.matches(':popover-open'))return;
   const view=window.visualViewport,margin=8,gap=4;
   const left=(view?.offsetLeft||0)+margin,top=(view?.offsetTop||0)+margin;
   const right=left+(view?.width||innerWidth)-margin*2,bottom=top+(view?.height||innerHeight)-margin*2;
   panel.style.maxWidth=Math.max(0,right-left)+'px';
   panel.style.maxHeight=Math.max(0,bottom-top)+'px';
   const anchor=summary.getBoundingClientRect(),box=panel.getBoundingClientRect();
   const below=anchor.bottom+gap;
   panel.style.left=Math.max(left,Math.min(anchor.left,right-box.width))+'px';
   panel.style.top=Math.max(top,Math.min(below+box.height<=bottom?below:anchor.top-gap-box.height,bottom-box.height))+'px';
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
  document.addEventListener('keydown',event=>{
   if(event.defaultPrevented||!more.open||event.key!=='Escape'||event.isComposing||(!compactMac&&document.querySelector('dialog[open]')))return;
   event.preventDefault();event.stopPropagation();
   more.open=false;syncTools();summary.focus({preventScroll:true});
  },{signal:moreEvents.signal});
  panel.addEventListener('beforetoggle',event=>{
   if(event.newState==='closed')more.open=false;
  });
  window.addEventListener('resize',positionTools,{signal:moreEvents.signal});
  document.addEventListener('scroll',positionTools,{capture:true,signal:moreEvents.signal});
  window.visualViewport?.addEventListener('resize',positionTools,{signal:moreEvents.signal});
  window.visualViewport?.addEventListener('scroll',positionTools,{signal:moreEvents.signal});
  moreObserver=new ResizeObserver(positionTools);
  moreObserver.observe(panel);moreObserver.observe(summary);
 }
 if(mac||host.source==='web'){
  placePicker=createCapturePlace({tools:locationTools,row:locationRow,id:inputID+'-place',platform:host.platformActions,
   placeRecords:host.placeRecords,searchPlaces:()=>host.capabilities?.()?.note_places===true,
   request:(path,options)=>host.request(path,{...options,identity}),
   openExternal:host.openExternal,canChange:canChangePlace,onChange:onPlaceChange});
 }

 return {formatting,placePicker,mediaTools,secondaryMedia,captionTools,
  onSecondaryRecording:()=>{more.open=false;},
  dispose(){placePicker?.dispose();moreEvents.abort();moreObserver?.disconnect();}
 };
}

export function mountNoteFormatting(formatting,getEditor,{inline=false,iconButton=false,sourceToggle=false}={}){
 const tools=sourceToggle?[...noteFormattingTools,['Markdown source','markdown','source']]:noteFormattingTools;
 for(const [label,symbol,kind] of tools){
  const button=document.createElement('button');
  button.type='button';
  if(iconButton)button.className='icon-button';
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
 return {liveCaptions,captureVoice:{root,available:()=>{
  const values=host.capabilities?.();
  return values?.voice_jobs===true&&(values.voice===true||liveCaptions()?.enabled===true);
 }}};
}
