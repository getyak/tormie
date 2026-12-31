import {activeTranslator} from './interface-language.mjs';
import {escapeHTML as esc} from './api.mjs';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const t=(key,args={})=>activeTranslator()(key,args);
const copy=value=>JSON.parse(JSON.stringify(value));
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const pin='<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s7-5.4 7-11a7 7 0 1 0-14 0c0 5.6 7 11 7 11Z"/><circle cx="12" cy="10" r="2.5"/></svg>';
const dateText=value=>{const date=new Date(value);return Number.isFinite(date.getTime())?date.toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'}):'';};
export function renderPlaceCard(card,{onOpen}={}){
  if(!UUID.test(card?.id||'')||!Array.isArray(card.places)||!card.places.length)return null;
  const root=document.createElement('section');
  root.className='place-card';
  let current=copy(card);
  function draw(){
    root.dataset.placeCardId=current.id;
    const open=new Set([...root.querySelectorAll('details.place-row[open]')].map(item=>item.dataset.placeId));
    const rows=current.places.map(place=>{
      const notes=(place.notes||[]).map(note=>{
        const title=esc(note.title||t('places.untitledNote'));
        const date=esc(dateText(note.captured_at));
        const openable=typeof onOpen==='function'&&Number.isSafeInteger(note.version)&&note.version>0;
        const content='<span>'+title+'</span><small>'+date+'</small>';
        return openable
          ? '<li><button type="button" class="place-note" data-place-note-id="'+esc(note.id)+'" data-place-note-version="'+note.version+'">'+content+'</button></li>'
          : '<li>'+content+'</li>';
      }).join('');
      return '<details class="place-row" data-place-id="'+esc(place.id)+'"'+(open.has(place.id)?' open':'')+'>'+
        '<summary><span class="place-pin">'+pin+'</span><span class="place-title"><strong>'+esc(place.label)+'</strong>'+
        '<small>'+esc([place.category,place.detail].filter(Boolean).join(' · '))+'</small></span>'+
        '<span class="place-count">'+esc(t(place.count===1?'places.noteOne':'places.noteMany',{count:place.count}))+'</span></summary>'+
        '<ul>'+notes+'</ul>'+
      '</details>';
    }).join('');
    root.innerHTML='<div class="place-body">'+
      '<header class="place-head"><span class="place-icon" aria-hidden="true">'+pin+'</span><div><small>'+esc(current.query||t(current.places.length===1?'places.placeOne':'places.placeMany',{count:current.places.length}))+'</small><strong>'+esc(t('nav.places'))+'</strong></div></header>'+
      '<div class="place-list">'+rows+'</div>'+
    '</div>';
  }
  draw();
  if(typeof onOpen==='function')root.addEventListener('click',event=>{
    const control=event.target.closest?.('[data-place-note-id]');if(!control)return;
    const note=(current.places||[]).flatMap(place=>place.notes||[]).find(item=>item.id===control.dataset.placeNoteId&&item.version===Number(control.dataset.placeNoteVersion));
    if(!note)return;
    onOpen({record_id:note.id,version:note.version,quote:note.quote||'',...(note.coordinate?{coordinate:note.coordinate}:{})});
  });
  root.updateCard=next=>{
    if(!next||next.id!==current.id||same(current,next))return;
    current=copy(next);draw();
  };
  return root;
}
