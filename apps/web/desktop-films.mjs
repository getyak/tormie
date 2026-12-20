import {escapeHTML as esc} from './api.mjs';
import {icon} from './desktop-icons.mjs';

export const covers=['Eclipse','Rain','Summit','Noir','Forest','Summer','Portrait','Neon'];
export const statuses=['Want to watch','Watching','Watched'];
const labels=['All films','Watchlist','Watching','Watched'];
const sorts=[['recent','Recent activity'],['title','Title A–Z'],['rating','Highest rated']];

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
  return `<span class="film-poster" title="${src?'From your note':'Illustration · '+covers[index]}">
    ${src?`<img alt="" loading="lazy" src="${esc(src)}">`:frame(index)}
    ${caption?`<strong>${esc(title)}</strong>`:''}</span>`;
}
export function stars(value){
  return Number.isInteger(value)&&value>0&&value<=5?
    `<span class="film-stars" role="img" aria-label="${value} out of 5 stars">${'★'.repeat(value)}<span>${'★'.repeat(5-value)}</span></span>`:'';
}
export function filmCard(item,i,assetURL,date){
  const {title,film}=item;
  return `<button type="button" data-collection="item" data-i="${i}" class="cl-card film-card" title="${esc(title)}">
    ${poster(title,film,assetURL,true)}
    <span class="film-info"><span>${film?.status==='Watched'?icon('check',14):''}${esc(film?.status||date(item.occurred_at))}</span>
    ${stars(film?.stars)||`<small>${item.count>1?item.count+' entries':''}</small>`}</span></button>`;
}
export function filmRow(item,i,assetURL,date){
  const {title,film,occurred_at,count}=item;
  return `<button type="button" data-collection="item" data-i="${i}" class="cl-card film-row">
    ${poster(title,film,assetURL)}
    <span><strong>${esc(title)}</strong><small>${date(occurred_at)} · ${count} ${count===1?'entry':'entries'}</small></span>
    <span class="film-progress">${esc(film?.status||'')}</span>
    ${stars(film?.stars)||'<small>Unrated</small>'}${icon('right',14)}</button>`;
}
export function filmBar(counts,status,sort,layout){
  const list=layout==='list',toggle=list?'Show posters':'Show list';
  const grid='<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><rect width="7" height="7" rx="1"/><rect x="9" width="7" height="7" rx="1"/><rect y="9" width="7" height="7" rx="1"/><rect x="9" y="9" width="7" height="7" rx="1"/></svg>';
  return `<div class="film-bar"><nav aria-label="Viewing status">
    ${['',...statuses].map((s,i)=>`<button type="button" data-collection="film-status" data-status="${s}" aria-pressed="${status===s}">${labels[i]}<small>${counts?.[s||'all']??0}</small></button>`).join('')}
    </nav><label>${icon('sliders',15)}<select aria-label="Sort films" name="film-sort">
    ${sorts.map(([k,label])=>`<option value="${k}" ${k===sort?'selected':''}>${label}</option>`).join('')}</select></label>
    ${layout==='timeline'?'':`<button type="button" data-collection="film-view" data-layout="${list?'gallery':'list'}" aria-label="${toggle}" title="${toggle}">${list?grid:icon('bulletList',18)}</button>`}</div>`;
}
export function filmDetail(title,data,assetURL,entries,back){
  return `${back}<section class="film-detail">
    <figure>${poster(title,data.film,assetURL)}<figcaption>${data.film?.cover?.image_id?'From your note':'Cover illustration · '+covers[coverIndex(title,data.film?.cover?.artwork)]}</figcaption></figure>
    <div><header><div class="film-kicker">${icon('film',16)} Films</div>
    <h1>${esc(title)}</h1>
    <div class="film-byline">${data.film?.status?`<span>${esc(data.film.status)}</span>`:''}${stars(data.film?.stars)}
    <span>${data.total} ${data.total===1?'entry':'entries'}</span></div>
    <button type="button" class="cl-primary" data-collection="new-entry">${icon('plus',16)}Log film</button></header>
    <h2>Film diary</h2><div class="cl-items cl-detail">${entries}</div></div></section>`;
}
export function artworkPicker(name,value){
  return `<fieldset class="film-picker"><legend>Cover illustration</legend><div>
    ${['',...covers].map((art,i)=>`<label title="${art||'Automatic'}">
      <input type="radio" name="${name}" value="${art}" aria-label="${art||'Automatic'}" ${(value||'')===art?'checked':''}>
      ${i?frame(i-1):'<span>Auto</span>'}</label>`).join('')}</div></fieldset>`;
}
