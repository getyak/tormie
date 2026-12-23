import {escapeHTML as esc} from './api.mjs';
import {icon} from './desktop-icons.mjs';
import {activeTranslator} from './interface-language.mjs';
const tr=(key,args={})=>activeTranslator()(key,args);

export const covers=['Eclipse','Rain','Summit','Noir','Forest','Summer','Portrait','Neon'];
export const statuses=['Want to watch','Watching','Watched'];
const statusKeys={'Want to watch':'film.statusWant',Watching:'film.statusWatching',Watched:'film.statusWatched'};
export function statusLabel(status){const key=statusKeys[status];return key?tr(key):status||'';}
const labelKeys=['film.allFilms','film.watchlist','film.statusWatching','film.statusWatched'];
const sorts=[['recent','film.sortRecent'],['title','film.sortTitle'],['rating','film.sortRating']];

function coverIndex(title,artwork){
  if(covers.includes(artwork))return covers.indexOf(artwork);
  // Stable, decorative artwork only. No inference about the film or the note.
  let hash=5381;
  for(const c of title.normalize('NFKC').trim().replace(/\s+/gu,' ').toLowerCase())hash=(hash*33+c.codePointAt(0))>>>0;
  return ((hash^(hash>>>16))>>>0)%covers.length;
}
function frame(index){
  return `<span aria-hidden="true" class="film-frame" style="background-position:${(index%4)*100/3}% ${index<4?0:100}%"></span>`;
}
export function poster(title,film,assetURL,caption=false){
  const cover=film?.cover;
  const src=cover?.image_id&&assetURL?.({id:cover.image_id},{id:cover.record_id,version:cover.version});
  const index=coverIndex(title,cover?.artwork);
  return `<span class="film-poster" title="${src?tr('film.fromNote'):tr('film.illustration')+' · '+covers[index]}">
    ${src?`<img alt="" loading="lazy" src="${esc(src)}">`:frame(index)}
    ${caption?`<strong>${esc(title)}</strong>`:''}</span>`;
}
export function stars(value){
  return Number.isInteger(value)&&value>0&&value<=5?
    `<span class="film-stars" role="img" aria-label="${tr('film.outOfFive',{value})}">${'★'.repeat(value)}<span>${'★'.repeat(5-value)}</span></span>`:'';
}
export function filmCard(item,i,assetURL,date){
  const {title,film}=item;
  return `<button type="button" data-collection="item" data-i="${i}" class="cl-card film-card" title="${esc(title)}">
    ${poster(title,film,assetURL,true)}
    <span class="film-info"><span>${film?.status==='Watched'?icon('check',14):''}${esc(film?.status?statusLabel(film.status):date(item.occurred_at))}</span>
    ${stars(film?.stars)||`<small>${item.count>1?esc(tr('collections.entryMany',{count:item.count})):''}</small>`}</span></button>`;
}
export function filmRow(item,i,assetURL,date){
  const {title,film,occurred_at,count}=item;
  return `<button type="button" data-collection="item" data-i="${i}" class="cl-card film-row">
    ${poster(title,film,assetURL)}
    <span><strong>${esc(title)}</strong><small>${date(occurred_at)} · ${esc(count===1?tr('collections.entryOne',{count}):tr('collections.entryMany',{count}))}</small></span>
    <span class="film-progress">${esc(statusLabel(film?.status))}</span>
    ${stars(film?.stars)||'<small>'+esc(tr('collections.unrated'))+'</small>'}${icon('right',14)}</button>`;
}
export function filmBar(counts,status,sort,layout){
  const list=layout==='list',toggle=list?tr('film.showPosters'):tr('film.showList');
  const grid='<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><rect width="7" height="7" rx="1"/><rect x="9" width="7" height="7" rx="1"/><rect y="9" width="7" height="7" rx="1"/><rect x="9" y="9" width="7" height="7" rx="1"/></svg>';
  return `<div class="film-bar"><nav aria-label="${esc(tr('film.viewingStatus'))}">
    ${['',...statuses].map((s,i)=>`<button type="button" data-collection="film-status" data-status="${s}" aria-pressed="${status===s}">${esc(tr(labelKeys[i]))}<small>${counts?.[s||'all']??0}</small></button>`).join('')}
    </nav><label>${icon('sliders',15)}<select aria-label="${esc(tr('film.sortFilms'))}" name="film-sort">
    ${sorts.map(([k,label])=>`<option value="${k}" ${k===sort?'selected':''}>${esc(tr(label))}</option>`).join('')}</select></label>
    ${layout==='timeline'?'':`<button type="button" data-collection="film-view" data-layout="${list?'gallery':'list'}" aria-label="${esc(toggle)}" title="${esc(toggle)}">${list?grid:icon('bulletList',18)}</button>`}</div>`;
}
export function filmDetail(title,data,assetURL,entries,back){
  return `${back}<section class="film-detail">
    <figure>${poster(title,data.film,assetURL)}<figcaption>${data.film?.cover?.image_id?esc(tr('film.fromNote')):esc(tr('film.coverIllustration')+' · '+covers[coverIndex(title,data.film?.cover?.artwork)])}</figcaption></figure>
    <div><header><div class="film-kicker">${icon('film',16)} ${esc(tr('library.filmPlural'))}</div>
    <h1>${esc(title)}</h1>
    <div class="film-byline">${data.film?.status?`<span>${esc(statusLabel(data.film.status))}</span>`:''}${stars(data.film?.stars)}
    <span>${esc(data.total===1?tr('collections.entryOne',{count:data.total}):tr('collections.entryMany',{count:data.total}))}</span></div>
    <button type="button" class="cl-primary" data-collection="new-entry">${icon('plus',16)}${esc(tr('film.logFilm'))}</button></header>
    <h2>${esc(tr('film.diary'))}</h2><div class="cl-items cl-detail">${entries}</div></div></section>`;
}
export function artworkPicker(name,value){
  return `<fieldset class="film-picker"><legend>${esc(tr('film.coverIllustration'))}</legend><div>
    ${['',...covers].map((art,i)=>`<label title="${esc(art||tr('ios.capabilityAutomatic'))}">
      <input type="radio" name="${name}" value="${art}" aria-label="${esc(art||tr('ios.capabilityAutomatic'))}" ${(value||'')===art?'checked':''}>
      ${i?frame(i-1):'<span>'+esc(tr('film.auto'))+'</span>'}</label>`).join('')}</div></fieldset>`;
}
