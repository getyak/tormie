import {escapeHTML as esc} from './api.mjs';
import {icon} from './desktop-icons.mjs';
import {pluginMark} from './plugin-art.mjs';
import {activeTranslator} from './interface-language.mjs';

const tr=(key,args={})=>activeTranslator()(key,args);
const recommended = ['notion', 'deepwiki', 'gmail', 'context7-public'];
const recommendationKeys = {
 notion:'plugins.recNotion',
 deepwiki:'plugins.recDeepWiki',
 gmail:'plugins.recGmail',
 'context7-public':'plugins.recContext',
};
const recommendations = {
 notion:'Bring project notes into a conversation.',
 deepwiki:'Find context for a repository you’re reading.',
 gmail:'Find a thread behind a note or draft.',
 'context7-public':'Check library documentation while writing.',
};
const catalogKeys = {
 notion:['plugins.catalogNotionDesc','plugins.catalogNotionAccess'],
 linear:['plugins.catalogLinearDesc','plugins.catalogLinearAccess'],
 gmail:['plugins.catalogGmailDesc','plugins.catalogGmailAccess'],
 'google-calendar':['plugins.catalogCalendarDesc','plugins.catalogCalendarAccess'],
 'google-drive':['plugins.catalogDriveDesc','plugins.catalogDriveAccess'],
 'context7-public':['plugins.catalogContextDesc','plugins.catalogContextAccess'],
 context7:['plugins.catalogContextAccountDesc','plugins.catalogContextAccountAccess'],
 deepwiki:['plugins.catalogDeepwikiDesc','plugins.catalogDeepwikiAccess'],
 github:['plugins.catalogGithubDesc','plugins.catalogGithubAccess'],
 managed:['plugins.catalogManagedDesc','plugins.catalogManagedAccess'],
};
function catalogText(preset, field) {
 const pair = catalogKeys[preset.id];
 return pair ? tr(pair[field === 'access_summary' ? 1 : 0]) : preset[field];
}
// Local first paint. These entries describe apps only, never server support.
export const starterDirectory = [
 ['notion','Notion','N'],['deepwiki','DeepWiki','DW'],['gmail','Gmail','M'],['context7-public','Context7 Docs','C7']
].map(([id,name,mark])=>({id,name,mark,icon:id,description:recommendations[id],descriptionKey:recommendationKeys[id],flow:'public',available:true}));


export const connectionStates = {
 connected:'Connected',
 authorization_required:'Needs authorization',
 connecting:'Connecting',
 disconnected:'Disconnected',
 unavailable:'Unavailable',
};
const stateKeys = {
 connected:'prefs.connected',
 authorization_required:'plugins.stateAuthorizationRequired',
 connecting:'plugins.stateConnecting',
 disconnected:'plugins.stateDisconnected',
 unavailable:'plugins.stateUnavailable',
};
export function connectionStateText(status){
 return stateKeys[status]?tr(stateKeys[status]):'';
}

function hasAgentAccess(account){
 return account?.status==='connected'&&Array.isArray(account.grants)&&account.grants.some(g=>g.enabled&&g.tools?.length);
}

function setupForm(preset, busy, additional = false) {
 const name=esc(preset.name);
 const verb=preset.flow==='public'?tr('ios.capabilityAdd'):tr('ios.appsConnect');
 const credential=preset.flow==='credential'? `<label>${tr('plugins.accessTokenNamed',{name})}<input name="token" type="password" autocomplete="off" spellcheck="false" required></label>`:'';
 const label=additional?tr('ios.appsAddAnotherAccount'):verb;
 const aria=additional?tr('plugins.addAnotherAccountFor',{name}):tr('plugins.actionNamed',{action:verb,name});
 return `<form data-create-preset="${esc(preset.id)}">${credential}<button type="submit" aria-label="${aria}" ${busy?'disabled':''}>${label}</button></form>`;
}

export function accessCaption(account){
 if(account?.status!=='connected'||!Array.isArray(account.grants))return '';
 if(!hasAgentAccess(account))return tr('plugins.accessNone');
 const main=account.grants.find(g=>g.agent_id==='tormie'&&g.enabled&&g.tools?.length);
 if(!main)return '';
 const automatic=main.auto_approved_tools?.length||0;
 return automatic?tr('plugins.accessAutomatic',{automatic,total:main.tools.length}):tr('plugins.accessApproval');
}

function card(entry, busy, featured = false) {
 const {preset, accounts, preview}=entry;
 const name=esc(preset.name), id=esc(preset.id);
 const connected=accounts.some(item=>item.status==='connected');
 const pending=accounts.some(item=>item.status==='authorization_required');
 const unassigned=connected&&accounts.filter(item=>item.status==='connected').every(item=>!hasAgentAccess(item));
 const label=accounts.some(item=>item.error)?tr('watch.check'):unassigned?tr('plugins.connectedNoAccess'):connected?tr('prefs.connected'):pending?tr('plugins.stateAuthorizationRequired'):accounts.length?tr('watch.check'):preset.available?null:tr('ios.appsUnavailable');
 const manage=accounts.length?tr('prefs.manage'):tr('plugins.view');
 const description=preset.flow==='public'&&preset.access_summary?catalogText(preset,'access_summary'):featured&&recommendationKeys[preset.id]?tr(recommendationKeys[preset.id]):preset.descriptionKey?tr(preset.descriptionKey):catalogText(preset,'description');
 if(preview)return `<article class="unified-app-row" data-catalog-app="${id}">${pluginMark(preset)}
  <div class="unified-app-info"><h4>${name}</h4><p>${esc(description)}</p></div>
  <div class="unified-app-footer" aria-hidden="true"></div>
 </article>`;
 const action=accounts.length||preset.flow==='credential'||!preset.available
  ?`<button type="button" data-app-detail="${id}" aria-label="${tr('plugins.actionNamed',{action:manage,name})}" ${busy?'disabled':''}>${manage}${icon('right',14)}</button>`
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
  const category=preset.category==='development'?tr('plugins.developerTools'):preset.category;
  const searchable=[preset.name,preset.description,preset.access_summary,catalogText(preset,'description'),catalogText(preset,'access_summary'),category,preset.category,
   ...accounts.map(account=>account.account?.email||account.name)].filter(Boolean).join(' ').toLocaleLowerCase();
  return terms.every(term=>searchable.includes(term));
 });
 const search=`<div class="unified-catalog-controls"><label class="unified-app-search">${icon('search',18)}<input type="search" aria-label="${tr('plugins.searchApps')}" placeholder="${tr('plugins.searchPlugins')}" data-app-query value="${esc(query)}"></label>
  <div class="unified-catalog-filters" aria-label="${tr('plugins.filterPlugins')}" role="group">
   <button type="button" data-app-filter="all" aria-pressed="${filter==='all'}">${tr('library.all')}</button>
   <button type="button" data-app-filter="connected" ${preview?'disabled':''} aria-pressed="${filter==='connected'}">${tr('prefs.connected')}</button>
  </div></div>`;
 if(terms.length||filter==='connected'){
  const results=group(terms.length?tr('notes.results'):tr('ios.appsConnectedTitle'),matched,busy);
  const custom=connections.filter(account=>!directory.some(preset=>preset.id===account.preset_id)&&account.status==='connected'&&terms.every(term=>account.name?.toLocaleLowerCase().includes(term)));
  const customGroup=custom.length?`<section class="unified-app-group"><h3>${tr('plugins.customMcp')}</h3>${custom.map(account=>`<div class="unified-builtin">${pluginMark({name:account.name})}<div><strong>${esc(account.name||tr('plugins.remoteMcp'))}</strong><p>${tr('prefs.connected')}</p></div><button type="button" data-review-app-tools="${esc(account.id)}">${tr('plugins.reviewTools')}</button></div>`).join('')}</section>`:'';
  return search+(results+customGroup||`<p class="unified-catalog-empty">${preview?tr('plugins.checkingDirectory'):terms.length?tr('plugins.noMatchingPlugins'):tr('plugins.connectedAppsHere')}</p>`);
 }
 const featured=recommended.map(id=>matched.find(({preset,accounts})=>preset.id===id&&(preset.available||accounts.length))).filter(Boolean).slice(0,3);
 const remaining=matched.filter(entry=>!featured.includes(entry));
 const isConnector=({preset})=>['browser','public'].includes(preset.flow);
 return search+group(tr('plugins.recommendedFor'),featured,busy,true)
  +group(tr('plugins.moreConnectors'),remaining.filter(isConnector),busy)
  +(remaining.some(entry=>!isConnector(entry))?`<details class="unified-catalog-advanced" data-catalog-advanced ${advancedOpen?'open':''}><summary>${tr('ios.appsGroupAdvanced')}</summary>${group(null,remaining.filter(entry=>!isConnector(entry)),busy)}</details>`:'');
}

export function pluginDetailsMarkup({preset, accounts, busy, pending}) {
 const name=esc(preset.name);
 const connecting=pending&&accounts.some(account=>account.id===pending.id&&account.status==='authorization_required');
 const canAdd=preset.available&&(!accounts.length||preset.flow==='browser'&&accounts.every(account=>account.status==='connected'));
 return `<section class="unified-plugin-detail" aria-labelledby="plugin-detail-name">
  <button type="button" data-app-back>${icon('left',16)} ${tr('plugins.browsePlugins')}</button>
  <header>${pluginMark(preset)}<div><h3 tabindex="-1" id="plugin-detail-name">${name}</h3><p>${esc(catalogText(preset,'description'))}</p></div></header>
  <section class="unified-plugin-access"><h4>${tr('plugins.whatItCanAccess')}</h4><p>${esc(preset.access_summary?catalogText(preset,'access_summary'):tr('plugins.reviewToolsAfter'))}</p></section>
  ${!preset.available&&preset.reason?`<p class="unified-warning">${esc(preset.reason)}</p>`:''}
  ${accounts.length?`<section class="unified-plugin-accounts"><h4>${preset.flow==='public'?tr('plugins.connectionFallback'):tr('plugins.accounts')}</h4>${accounts.map(account=>{
    const connected=account.status==='connected', waiting=account.status==='authorization_required', id=esc(account.id);
    const active=waiting&&connecting&&pending.id===account.id;
    const retry=account.status==='connecting'||account.status==='unavailable';
    const caption=account.account?.email||account.name||preset.name,access=accessCaption(account);
    return `<article><div><strong>${esc(caption)}</strong><p>${connectionStateText(account.status)||tr('watch.check')}${connected&&Array.isArray(account.tools)?' · '+esc(tr('plugins.toolsCount',{count:account.tools.length})):''}</p>${access?`<p>${esc(access)}</p>`:''}${account.error?`<p class="unified-warning">${esc(account.error)}</p>`:''}</div>
      <div class="unified-plugin-account-actions">${active?authorizationActions(pending):waiting||retry?`<button type="button" data-connect="${id}" ${busy?'disabled':''}>${waiting?tr('plugins.resumeAuthorization'):tr('plugins.retryConnection')}</button>`:''}
      <button type="button" data-review-app-tools="${id}" ${busy?'disabled':''}>${connected?tr('plugins.reviewTools'):tr('plugins.manageConnection')}</button></div></article>`;
   }).join('')}</section>`:''}
  ${canAdd?`<div class="unified-plugin-connect">${setupForm(preset,busy,accounts.length>0)}</div>`:''}
 </section>`;
}

export function authorizationActions(pending) {
 return `<a data-continue-authorization href="${esc(pending.url)}" target="_blank" rel="noopener noreferrer">${tr('agent.continueAuthorization')}</a><button type="button" data-check-authorization>${tr('watch.check')}</button>`;
}
