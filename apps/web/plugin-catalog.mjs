import {escapeHTML as esc} from './api.mjs';
import {icon} from './desktop-icons.mjs';
import {pluginMark} from './plugin-art.mjs';

const recommended = ['notion', 'deepwiki', 'gmail', 'context7-public'];
const recommendations = {
 notion:'Bring project notes into a conversation.',
 deepwiki:'Find context for a repository you’re reading.',
 gmail:'Find a thread behind a note or draft.',
 'context7-public':'Check library documentation while writing.',
};
// Local first paint. These entries describe apps only, never server support.
export const starterDirectory = [
 ['notion','Notion','N'],['deepwiki','DeepWiki','DW'],['gmail','Gmail','M'],['context7-public','Context7 Docs','C7']
].map(([id,name,mark])=>({id,name,mark,icon:id,description:recommendations[id],flow:'public',available:true}));


export const connectionStates = {
 connected:'Connected',
 authorization_required:'Needs authorization',
 connecting:'Connecting',
 disconnected:'Disconnected',
 unavailable:'Unavailable',
};

function setupForm(preset, busy, additional = false) {
 const name=esc(preset.name);
 const verb=preset.flow==='public'?'Add':'Connect';
 const credential=preset.flow==='credential'? `<label>${name} access token<input name="token" type="password" autocomplete="off" spellcheck="false" required></label>`:'';
 const label=additional?'Add another account':verb;
 return `<form data-create-preset="${esc(preset.id)}">${credential}<button type="submit" aria-label="${label}${additional?' for ': ' '}${name}" ${busy?'disabled':''}>${label}</button></form>`;
}

export function accessCaption(account){
 if(account?.status!=='connected'||!Array.isArray(account.grants))return '';
 if(!account.grants.some(g=>g.enabled&&g.tools?.length))return 'No Agent access';
 const main=account.grants.find(g=>g.agent_id==='tormie'&&g.enabled&&g.tools?.length);
 if(!main)return '';
 const automatic=main.auto_approved_tools?.length||0;
 return automatic?`Tormie · ${automatic} of ${main.tools.length} tools can run without asking`:'Tormie · Approval required';
}

function card(entry, busy, featured = false) {
 const {preset, accounts, preview}=entry;
 const name=esc(preset.name), id=esc(preset.id);
 const connected=accounts.some(item=>item.status==='connected');
 const pending=accounts.some(item=>item.status==='authorization_required');
 const unassigned=connected&&accounts.filter(item=>item.status==='connected').every(item=>accessCaption(item)==='No Agent access');
 const label=accounts.some(item=>item.error)?'Check connection':unassigned?'Connected · No Agent access':connected?'Connected':pending?'Needs authorization':accounts.length?'Check connection':preset.available?null:'Unavailable';
 const manage=accounts.length?'Manage':'View';
 const description=preset.flow==='public'&&preset.access_summary?preset.access_summary:featured?recommendations[preset.id]:preset.description;
 if(preview)return `<article class="unified-app-row" data-catalog-app="${id}">${pluginMark(preset)}
  <div class="unified-app-info"><h4>${name}</h4><p>${esc(description)}</p></div>
  <div class="unified-app-footer" aria-hidden="true"></div>
 </article>`;
 const action=accounts.length||preset.flow==='credential'||!preset.available
  ?`<button type="button" data-app-detail="${id}" aria-label="${manage} ${name}" ${busy?'disabled':''}>${manage}${icon('right',14)}</button>`
  :setupForm(preset,busy);
 return `<article class="unified-app-row" data-catalog-app="${id}">${pluginMark(preset)}
  <div class="unified-app-info"><h4><button type="button" data-app-detail="${id}">${name}</button></h4>
  <p>${esc(description)}</p></div>
  <div class="unified-app-footer">${label?`<p class="unified-meta"><span class="unified-app-state" data-connected="${connected}">${label}</span></p>`:''}
  <div class="unified-app-action">${action}</div></div>
 </article>`;
}

function group(label, entries, busy, featured = false) {
 if(!entries.length)return '';
 return `<section class="unified-app-group${featured?' unified-app-featured':''}">${label?`<h3>${label}</h3>`:''}<div class="unified-app-grid">${entries.map(entry=>card(entry,busy,featured)).join('')}</div></section>`;
}

export function pluginCatalogMarkup({directory, connections, query, filter, busy, advancedOpen, preview=false}) {
 const terms=query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
 const entries=directory.map(preset=>({preset,preview,accounts:connections.filter(account=>account.preset_id===preset.id&&account.status!=='disconnected')}));
 const matched=entries.filter(({preset,accounts})=>{
  if(filter==='connected'&&!accounts.some(account=>account.status==='connected'))return false;
  const category=preset.category==='development'?'Developer tools':preset.category;
  const searchable=[preset.name,preset.description,preset.access_summary,category,preset.category,
   ...accounts.map(account=>account.account?.email||account.name)].filter(Boolean).join(' ').toLocaleLowerCase();
  return terms.every(term=>searchable.includes(term));
 });
 const search=`<div class="unified-catalog-controls"><label class="unified-app-search">${icon('search',18)}<input type="search" aria-label="Search apps" placeholder="Search plugins" data-app-query value="${esc(query)}"></label>
  <div class="unified-catalog-filters" aria-label="Filter plugins" role="group">
   <button type="button" data-app-filter="all" aria-pressed="${filter==='all'}">All</button>
   <button type="button" data-app-filter="connected" ${preview?'disabled':''} aria-pressed="${filter==='connected'}">Connected</button>
  </div></div>`;
 if(terms.length||filter==='connected'){
  const results=group(terms.length?'Search results':'Connected apps',matched,busy);
  const custom=connections.filter(account=>!directory.some(preset=>preset.id===account.preset_id)&&account.status==='connected'&&terms.every(term=>account.name?.toLocaleLowerCase().includes(term)));
  const customGroup=custom.length?`<section class="unified-app-group"><h3>Custom MCP connections</h3>${custom.map(account=>`<div class="unified-builtin">${pluginMark({name:account.name})}<div><strong>${esc(account.name||'Remote MCP')}</strong><p>Connected</p></div><button type="button" data-review-app-tools="${esc(account.id)}">Review tools</button></div>`).join('')}</section>`:'';
  return search+(results+customGroup||`<p class="unified-catalog-empty">${preview?'Checking the full directory…':terms.length?'No matching plugins.':'Connected apps will appear here.'}</p>`);
 }
 const featured=recommended.map(id=>matched.find(({preset,accounts})=>preset.id===id&&(preset.available||accounts.length))).filter(Boolean).slice(0,3);
 const remaining=matched.filter(entry=>!featured.includes(entry));
 const isConnector=({preset})=>['browser','public'].includes(preset.flow);
 return search+group('Recommended for Tormie',featured,busy,true)
  +group('More connectors',remaining.filter(isConnector),busy)
  +(remaining.some(entry=>!isConnector(entry))?`<details class="unified-catalog-advanced" data-catalog-advanced ${advancedOpen?'open':''}><summary>Advanced setup</summary>${group(null,remaining.filter(entry=>!isConnector(entry)),busy)}</details>`:'');
}

export function pluginDetailsMarkup({preset, accounts, busy, pending}) {
 const name=esc(preset.name);
 const connecting=pending&&accounts.some(account=>account.id===pending.id&&account.status==='authorization_required');
 const canAdd=preset.available&&(!accounts.length||preset.flow==='browser'&&accounts.every(account=>account.status==='connected'));
 return `<section class="unified-plugin-detail" aria-labelledby="plugin-detail-name">
  <button type="button" data-app-back>${icon('left',16)} Browse plugins</button>
  <header>${pluginMark(preset)}<div><h3 tabindex="-1" id="plugin-detail-name">${name}</h3><p>${esc(preset.description)}</p></div></header>
  <section class="unified-plugin-access"><h4>What it can access</h4><p>${esc(preset.access_summary||'Review the tools exposed by this service after connecting.')}</p></section>
  ${!preset.available&&preset.reason?`<p class="unified-warning">${esc(preset.reason)}</p>`:''}
  ${accounts.length?`<section class="unified-plugin-accounts"><h4>${preset.flow==='public'?'Connection':'Accounts'}</h4>${accounts.map(account=>{
    const connected=account.status==='connected', waiting=account.status==='authorization_required', id=esc(account.id);
    const active=waiting&&connecting&&pending.id===account.id;
    const retry=account.status==='connecting'||account.status==='unavailable';
    const caption=account.account?.email||account.name||preset.name,access=accessCaption(account);
    return `<article><div><strong>${esc(caption)}</strong><p>${connectionStates[account.status]||'Check connection'}${connected&&Array.isArray(account.tools)?` · ${account.tools.length} tools`:''}</p>${access?`<p>${esc(access)}</p>`:''}${account.error?`<p class="unified-warning">${esc(account.error)}</p>`:''}</div>
      <div class="unified-plugin-account-actions">${active?authorizationActions(pending):waiting||retry?`<button type="button" data-connect="${id}" ${busy?'disabled':''}>${waiting?'Resume authorization':'Retry connection'}</button>`:''}
      <button type="button" data-review-app-tools="${id}" ${busy?'disabled':''}>${connected?'Review tools':'Manage connection'}</button></div></article>`;
   }).join('')}</section>`:''}
  ${canAdd?`<div class="unified-plugin-connect">${setupForm(preset,busy,accounts.length>0)}</div>`:''}
 </section>`;
}

export function authorizationActions(pending) {
 return `<a data-continue-authorization href="${esc(pending.url)}" target="_blank" rel="noopener noreferrer">Continue authorization</a><button type="button" data-check-authorization>Check connection</button>`;
}
