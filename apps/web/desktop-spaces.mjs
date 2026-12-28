import {escapeHTML as esc} from './api.mjs';
import {icon} from './desktop-icons.mjs';
import {activeTranslator} from './interface-language.mjs';

const symbols={
  spaces:'<rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><path d="M14 17.5h7m-3.5-3.5v7"/>',
};
export const glyph=(key,size=18)=>`<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${symbols[key]}</svg>`;
export const motif=({title,format})=>/散步|步行|徒步|walking|walks?\b|hike|running/i.test(title)?'trail':
  /熟客|咖啡|café|coffee|旅途|远方|travel/i.test(title)?'cafe':format==='blocks'?'lists':'journal';
export const stamp=row=>`<i class="space-stamp" aria-hidden="true">${({cafe:'☕️',trail:'🥾',lists:'📋',journal:'📓'})[motif(row)]}</i>`;

// A shortcut is a reference to a Library item. Only pins belong below the divider.
export function spaceDirectory({nav,call,signal,current,visit,available,wordPin,onSelection}){
  const t=(key,args)=>activeTranslator()(key,args);
  const group=document.createElement('section');
  group.className='space-directory';
  group.setAttribute('aria-label',t('library.pinnedSpaces'));
  group.hidden=true;
  let active=false,selected='',serial=0,loading=false,rows=[],last='',moving=false,wordsPinned=false;
  const isSelected=()=>active&&(selected==='words'?wordsPinned:rows.some(row=>row.id===selected));
  function highlight(){
    for(const b of group.querySelectorAll('[data-space-id]')){
      b.setAttribute('aria-current',active&&b.dataset.spaceId===selected?'page':'false');
    }
  }
  function show(items){
    const data=items.filter(row=>row.pinned&&!row.deleted).map(({id,title,format,revision})=>({id,title,format,revision}));
    const key=JSON.stringify(data);
    if(key===last)return;
    const wasSelected=isSelected();
    last=key;
    rows=data;
    const focused=document.activeElement?.closest('.space-link')?.querySelector('[data-space-id]')?.dataset.spaceId;
    renderRows();
    highlight();
    if(focused){
      const target=group.querySelector('[data-space-id="'+CSS.escape(focused)+'"]') ||
        group.querySelector('[data-space-id]') || nav.querySelector('#sidebar-nav-library:not([hidden])') ||
        nav.querySelector('.desktop-more summary');
      target?.focus({preventScroll:true});
    }
    if(wasSelected!==isSelected())onSelection();
  }
  function renderRows(){
    const unpinLabel=t('library.unpinSidebar');
    const shortcuts=wordsPinned?[{id:'words',title:t('library.words')},...rows]:rows;
    group.innerHTML=shortcuts.map(row=>`<div class="space-link">
      <button type="button" data-space-id="${esc(row.id)}" title="${esc(row.title)}" aria-label="${esc(row.title)}">${row.id==='words'?'<i class="space-stamp" aria-hidden="true">Aa</i>':stamp(row)}<span>${esc(row.title)}</span></button>
      <button type="button" data-space-pin="${esc(row.id)}" aria-label="${esc(t('library.unpinSpaceAria',{title:row.title}))}" title="${esc(unpinLabel)}">${icon('pin',15)}</button>
    </div>`).join('');
  }
  window.addEventListener('tormie-interface-change',()=>{group.setAttribute('aria-label',t('library.pinnedSpaces'));renderRows();highlight();},{signal});
  async function refresh(force=false){
    if(!current()||!available()||signal.aborted||(!force&&(loading||document.hidden)))return;
    const token=++serial;
    loading=true;
    try{
      const items=[];
      let offset=0;
      do {
        const data=await call('/library/pages/list?pins=1',{method:'POST',body:{offset,limit:10},signal});
        if(!current()||token!==serial||!available()||signal.aborted)return;
        items.push(...data.items);
        offset=data.next_offset;
        if(data.items.some(row=>!row.pinned)||!data.items.length)break;
      }while(offset!=null);
      show([...new Map(items.map(item=>[item.id,item])).values()]);
    }catch(e){if(current()&&token===serial&&[401,403].includes(e.status))show([]);}
    finally{if(token===serial)loading=false;}
  }
  async function unpin(id){
    const row=rows.find(item=>item.id===id);
    if(moving||!row||!current()||!available())return;
    moving=true;
    try{
      const updated=await call('/library/pages/update',{method:'POST',body:{id,expected_revision:row.revision,pinned:false},idempotencyKey:crypto.randomUUID(),signal});
      if(current()&&!signal.aborted)nav.dispatchEvent(new CustomEvent('space-moved',{detail:updated}));
    }catch(error){if(!signal.aborted&&current())nav.dispatchEvent(new CustomEvent('space-error',{detail:error}));}
    finally{moving=false;void refresh(true);}
  }
  function sync(isActive,id){
    active=isActive;
    selected=id||'';
    const next=!!wordPin?.pinned;
    if(next!==wordsPinned){
      wordsPinned=next;
      renderRows();
    }
    if(!available()&&!wordsPinned&&!group.isConnected)return false;
    const more=nav.querySelector('.desktop-more');
    if(group.previousElementSibling!==more)more.after(group);
    const wasHidden=group.hidden;
    group.hidden=!available()&&!wordsPinned;
    if(!available()&&rows.length)show([]);
    if(group.hidden){
      if(!wasHidden){++serial;loading=false;show([]);}
      return false;
    }
    if(wasHidden)void refresh(true);
    highlight();
    return isSelected();
  }
  group.addEventListener('click',e=>{
    const b=e.target.closest('button');
    if(!b||!current()||group.hidden)return;
    e.stopPropagation();
    if(b.dataset.spacePin==='words'){
      wordPin.set(false);
      (group.querySelector('[data-space-id]')||nav.querySelector('#sidebar-nav-library:not([hidden])')||nav.querySelector('.desktop-more summary'))?.focus({preventScroll:true});
      return;
    }
    if(b.dataset.spacePin)return void unpin(b.dataset.spacePin);
    if(b.dataset.spaceId)visit({showPages:true,pageID:b.dataset.spaceId});
  },{signal});
  const poll=setInterval(()=>{if(!group.hidden)void refresh();},15000);
  signal.addEventListener('abort',()=>{clearInterval(poll);group.remove();},{once:true});
  return {sync,refresh,show};
}

// Small original vector covers. The inputs are title and format only.
export function spaceCover(row){
  const kind=motif(row);
  const id='cover-'+esc(row.id);
  const common=`<defs>
    <filter id="${id}-paper" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".64" numOctaves="3" stitchTiles="stitch"/></filter>
    <linearGradient id="${id}-sky" x2="0" y2="1"><stop stop-color="${kind==='trail'?'#8dc5cb':'#ffb579'}"/><stop offset="1" stop-color="#fff2c7"/></linearGradient>
  </defs>`;
  const birds=`<g stroke="#28463f" stroke-linecap="round" stroke-width="1.45" fill="none"><path d="M167 66q6-1 10 5 3-7 11-7M204 44q4 0 7 4 2-5 7-5M135 46q4 0 6 4 2-4 7-5"/></g>`;
  const pine=(x,y,h,color)=>`<path fill="${color}" transform="translate(${x} ${y}) scale(${h/100})" d="M-2 0v-11l-24 3 10-14-7 2 11-20-7 2 10-15-6 2 8-16-4 3L0-100l11 38-5-4 9 17-6-2 11 17-7-1 10 17-8-1 10 12-23-4V0Z"/>`;
  const trees=(x,y,n,scale,color)=>Array.from({length:n},(_,i)=>pine(x+i*scale*.21,y+Math.sin(i*2.3)*3,scale*(.52+.48*Math.abs(Math.sin(i*14.243))),color)).join('');
  const river=`<rect width="600" height="190" fill="url(#${id}-sky)"/>
    <circle cx="414" cy="83" r="45" fill="#fff6c9"/>
    <path fill="#fdf9e6" opacity=".68" d="M25 77q19-12 58-9 30-20 61 0l55 6 28 6H25M433 47q18-7 36-6 28-13 61-2l44 7Z"/>
    ${birds}
    <path fill="#81b1aa" d="M0 111 50 78l76 21 70 15 39-20 15 1 62-28 38 27 19-3 54 27 97-52 80 28v98H0"/>
    <path fill="#5f9993" d="M0 104q30-20 86-1t107 29q29-3 59-22t80-1l83 25 103-41 82-24v125H0"/>
    <path fill="#317770" d="M0 50q58 50 117 56t129 45H0M332 149q61-26 93-24t86-19l89-32v69Z"/>
    <path fill="#a3cebf" d="M0 148h600v119H0z"/>
    <path fill="#ffefb4" d="m369 151 64 1-38 4 42 3-73 1 28 2-35 3 50 3-36 4 52 3-71 1 32 4-29 6 46 1-60 6 78 4-111 2 59-9-40-4 29-7-31-4 50-7-37-1 45-5-32-5 50-1Z"/>
    <g stroke="#e8efd4" opacity=".72"><path d="M188 164h108m-45 7h64m-26 8h30m108-16h81m-65 10h98M322 155h46m-53 45h136m-244-16h59"/></g>
    <path d="M123 145q95-11 199 0t213-9M214 145v26m114-26v21m110-23v27" stroke="#3f6560" stroke-width="3" fill="none"/>
    <path d="M160 139q70-11 162 0t206-9" stroke="#3f6560" stroke-width="1" fill="none"/>
    ${trees(-8,159,28,34,'#255f51')}${trees(462,151,24,37,'#276154')}
    <path fill="#68976d" d="M0 129q56 23 181 29t129 16q-180 4 0 37l83 67H0"/>
    <path fill="#254f47" d="M600 108 496 174l-130 52-88 62h322Z"/>
    <path fill="#3e8065" d="M600 174q-105 0-161 22t-209 52v45h370Z"/>
    <path fill="#eeca8d" d="M216 165q104-1 20 15t13 37q133 33 107 66H202q65-36 0-60t16-45q74-13-2-13"/>
    <path fill="#356648" d="M0 160q25-11 98 29t151 101H0Z"/>
    ${trees(-30,226,9,102,'#215644')}${trees(524,217,7,96,'#14493e')}
    ${pine(30,263,240,'#123f38')}${pine(108,243,143,'#154338')}${pine(565,257,222,'#143d37')}
    <path fill="#143d37" d="M0 216q126 6 199 73H0M396 272q75-32 204-53v57Z"/>
    <g transform="translate(256 184)">
      <path d="m-2 19-6 18m12-18 4 12 5 4" stroke="#162f30" stroke-width="4" stroke-linecap="round" fill="none"/>
      <circle cy="1" r="5" fill="#212f29"/><path d="M-5 6q6-4 10-1l5 17H-7Z" fill="#f56b32"/>
      <rect x="-6" y="7" width="9" height="12" rx="3" fill="#753a26"/><path d="m7 8 5 8 4-2" stroke="#fc8f49" stroke-width="3" fill="none"/>
      <path d="m16 13 4 22" stroke="#143a34" stroke-width="1.4"/>
    </g>`;
  const cafe=`<rect width="600" height="280" fill="url(#${id}-sky)"/>
    <circle cx="217" cy="92" r="54" fill="#fff1bf"/>${birds}
    <path fill="#e99561" d="M0 77q79 58 146 44t102 3 97-21 75 8 180-34v122H0"/>
    <path fill="#ae6250" d="M0 94q60 47 134 51t123-1 95-29 90 14 158 13v58H0"/>
    <path fill="#f0a562" d="M0 152h600v63H0Z"/><path fill="#ffe3a0" d="m100 155 186-1-77 5 48 3-107 4 88 4-104 6 96 2-120 5 68-5-67-5 83-4-33-7 41-3Z"/>
    <g fill="#f7c389">${Array.from({length:12},(_,i)=>`<g transform="translate(${250+i*29} ${134-Math.sin(i)*13-i*2})"><path d="M0 0h29v60H0Z"/><path fill="#a85135" d="m-4 0 17-14L33 0Z"/><path fill="#824634" d="M7 10h5v9H7zm11 0h5v9h-5zM7 26h5v9H7zm11 0h5v9h-5z"/></g>`).join('')}</g>
    <path fill="#87432f" d="M361 145V76h28v69z"/><path fill="#683929" d="m357 78 18-48 18 48Z"/>
    <path stroke="#f1b676" stroke-width="4" d="M370 90v13m10-13v13"/>
    <path fill="#7e4531" d="M0 0h40v216H0zM461 0h20v212h-20zM0 180h600v17H0z"/>
    <path fill="#4b3026" d="M30 0v218H0V0m473 0h6v217h-6zM573 0h27v213h-27Z"/>
    <path fill="#b9693d" d="M0 191h600v95H0Z"/><path fill="#e59954" d="M107 193h295l133 95H0v-28Z"/>
    <path fill="#733b2b" opacity=".68" d="m429 191 27 1 111 83h-41zM61 193h6l80 80h-15z"/>
    <g transform="translate(330 161)">
      <ellipse cx="62" cy="75" rx="103" ry="13" fill="#87482f" opacity=".74"/>
      <ellipse cy="62" rx="89" ry="16" fill="#77432c"/><ellipse cy="58" rx="89" ry="16" fill="#f4cf9a"/><ellipse cy="57" rx="63" ry="10" fill="#ce8d5b"/>
      <path d="M47 11q43-11 33 15T39 45" fill="none" stroke="#ffdeab" stroke-width="10"/>
      <path fill="#fff0ce" d="M-54 0q3 62 54 62T54 0Z"/><path fill="#d59b6c" d="M10 61Q36 38 34 0h20q0 54-44 61"/>
      <ellipse rx="54" ry="12" fill="#fff2d0"/><ellipse rx="48" ry="9" fill="#6b3929"/><ellipse cy="2" rx="43" ry="6" fill="#945031"/>
      <path d="M-13-19c10-22-18-22-3-46M2-22c18-21-22-34 0-63M16-17c15-17-8-22 2-39" stroke="#fff3d2" opacity=".68" stroke-width="3" fill="none"/>
    </g>
    <g fill="#34382b"><path d="M564 207q-61-79-25-202M575 206Q547 117 439 81M557 192q-1-49 55-88" stroke="#34382b" stroke-width="5" fill="none"/>
      ${Array.from({length:12},(_,i)=>`<ellipse cx="0" cy="0" rx="38" ry="12" transform="translate(${520+33*Math.sin(i*2)} ${i*12+5}) rotate(${i%2===0?42:-55})"/>`).join('')}
      <path d="M505 157h116v110h-87zM0 0h190Q23 49 40 200H0Z"/>
    </g>
    <path d="m57 227 114-25 76 50-104 32-76-33Z" fill="#67372b"/><path d="m55 221 112-24 76 49-113 29Z" fill="#f8d99e"/><path d="m82 222 89-18m-79 24 89-18m-79 24 89-18m-79 24 89-18" stroke="#c88451" stroke-width="2"/>`;
  const journal=`<rect width="600" height="275" fill="${kind==='lists'?'#cfdeca':'#d5deef'}"/>
    <g transform="rotate(-10 300 155)"><rect x="168" y="42" width="279" height="297" rx="10" fill="#263f46" opacity=".18"/>
    <rect x="153" y="29" width="279" height="297" rx="10" fill="#fffbeb"/><path d="M192 27v254" stroke="#df9272"/>
    ${[75,109,143,177,211,245].map(y=>`<path d="M210 ${y}h182" stroke="#a7b9be" stroke-width="3"/><path d="M169 ${y-6}l6 6 11-13" fill="none" stroke="#2a6c57" stroke-width="3"/>`).join('')}</g>
    <path d="m440 39 20 10-90 178-17 11 1-22Z" fill="#df7d39"/><path d="m354 216 16 11-17 11Z" fill="#66412d"/>`;
  return `<svg class="space-cover" aria-hidden="true" viewBox="0 0 600 270" preserveAspectRatio="xMidYMid slice">${common}${kind==='trail'?river:kind==='cafe'?cafe:journal}<rect width="600" height="270" opacity=".17" filter="url(#${id}-paper)" style="mix-blend-mode:multiply"/></svg>`;
}
