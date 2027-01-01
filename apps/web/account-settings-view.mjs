import {profileCard,profileValue,portrait} from './account-profile.mjs';
import {settingText,languages,presentation,resolveLanguage,translator} from './interface-language.mjs';
import {icon} from './desktop-icons.mjs';
import {privacyMarkup,accountDeletionMarkup} from './account-privacy.mjs';
import {escapeHTML as esc} from './api.mjs';
import {devicesMarkup} from './account-devices.mjs';

export function noteCount(t,value,lang,review=false){
 const key=review?'prefs.reviewCountNote':'prefs.countNote';
 return t(key+(value===1?'':'s'),{count:Number(value).toLocaleString(lang)});
}
export function syncText(t,label,lang){
 const match=/^(\d+) records? (needs? review|waiting to sync)$/.exec(label);
 if(match&&lang!=='en')return t(match[2].startsWith('need')?'prefs.countRecordsNeedReview':'prefs.countRecordsWaitingToSync',{count:match[1]});
 const loading=/^Loading (.+) of (.+) notes$/.exec(label);
 return loading?t('prefs.loadingLoadedOfTotalNotes',{loaded:loading[1],total:loading[2]}):settingText(t,label);
}
function captureLabel(option,t){
 const match=/^Brief reply (from |· By )(.+)$/.exec(option.label);
 return match?t(match[1]==='from '?'prefs.briefReplyFromName':'prefs.briefReplyByName',{name:option.value==='tormie'?match[2].replace(/ \(Built-in\)$/,t('prefs.builtIn')):match[2]}):settingText(t,option.label);
}
const providerName=provider=>({email:'Email',google:'Google',apple:'Apple'})[provider]||provider;
const button=(text,attributes='',kind='')=>`<button type="button" class="${kind}" ${attributes}>${text}</button>`;
const row=(label,value='',description='',action='',descriptionAttribute='')=>`<div class="as-row"><div class="as-copy"><strong>${esc(label)}</strong>${description?`<p ${descriptionAttribute}>${esc(description)}</p>`:''}</div>${value||action?`<div class="as-control">${value?`<div class="as-value">${value}</div>`:''}${action}</div>`:''}</div>`;
const syncMarkup=(device,t,lang)=>row(t('prefs.synchronization'),`<span data-device-sync>${esc(syncText(t,device.syncLabel,lang)||t('prefs.statusUnavailable'))}</span>`,Number.isFinite(device.total)?noteCount(t,device.total,lang):'',button(t('prefs.syncNow'),'data-device-sync-now'),'data-device-total')+`<p class="as-note as-error" data-device-error ${device.error?'':'hidden'}>${esc(device.error)}</p>`+button(noteCount(t,device.needsReview||0,lang,true),'data-device-review '+(device.needsReview?'':'hidden'));
const descriptions=t=>({privacy:t('prefs.youDecideWhatTormieCanProcess'),developer:t('prefs.developerIntro'),advanced:t('prefs.advancedIntro')});

const switchFace=(checked,t)=>`<span class="as-switch" aria-hidden="true"></span><span class="as-switch-text">${checked?t('prefs.on'):t('prefs.off')}</span>`;
const sectionIcons={
 general:'settings', account:'person', security:'lock', capture:'clock', devices:'laptop',
 privacy:'shield', permissions:'agentSpace', library:'library', developer:'code', advanced:'sliders'
};

function libraryControls(state,t,access=true){
  const {enabled,agent_read_enabled,organization,loading:libraryLoading,error}=state;
  const organizationLabel=organization?t('prefs.organizeNewTextNotesWithTormie'):t('prefs.organizeText');
  const unavailable=organization&&!enabled&&(!organization.supported||!organization.ai_allowed);
  const organizationDetail=!organization?t('prefs.libraryScope')
    :!organization.supported?t('prefs.libraryNeedsProvider')
    :!organization.ai_allowed?t('prefs.allowAiProcessingInPrivacyToUse')
    :t('prefs.tormieSendsTextFromNewNotesTo',{provider:organization.provider});
  const control=typeof enabled==='boolean'?button(switchFace(enabled,t),`id="as-library-organize" data-library-organize role="switch" aria-checked="${enabled}" aria-label="${organizationLabel}" ${unavailable?'disabled':''}`):'';
  const agentControl=typeof enabled==='boolean'?button(switchFace(agent_read_enabled,t),`id="as-library-agent" data-library-agent role="switch" aria-checked="${!!agent_read_enabled}" aria-label="${t('prefs.useLibraryInAgentReplies')}"`):'';
  return row(organizationLabel,'',organizationDetail,control)+
    (access?row(t('prefs.useLibraryInAgentReplies'),'',t('prefs.libraryLookupHint'),agentControl):'')+
    (libraryLoading?`<p class="as-note" role="status">${t('prefs.readingLibrarySettings')}</p>`:'')+
    (error?`<p class="as-note as-error" role="status">${esc(settingText(t,error))}</p>${button(t('prefs.retryLibrarySettings'),'data-library-settings-retry')}`:'');
}

function automationsView({t,captureState,device,busy,onboarding,libraryState,libraryAvailable}){
  const {filter,agents,items,loading,error,supported}=captureState.automation;
  const selected=agents.find(a=>a.id===filter);
  const includeTormie=!filter||filter==='tormie';
  const mode=onboarding?.proactive;
  const held=mode?.configured&&!mode.enabled;
  const disabled=busy?'disabled':'';
  const options=captureState.options.map(option=>{
    const label=option.value?captureLabel(option,t):t('auto.none');
    return `<option value="${esc(option.value)}" ${option.value===captureState.value?'selected':''} ${option.disabled?'disabled':''}>${esc(label)}</option>`;
  }).join('');
  const picker=`<select id="as-capture-default" data-capture-default aria-label="${t('auto.reply')}" aria-describedby="as-capture-help" ${busy||captureState.error?'disabled':''}>${options}</select>`;
  const reply=!filter||filter===captureState.value||(!captureState.value&&includeTormie)
    ?row(t('auto.reply'),picker,'','')+`<p class="as-note" id="as-capture-help">${t('auto.scope',{device:device?'Mac':t('prefs.captureBrowser')})}</p>`:'';
  const filterPicker=agents.length>1||filter?`<select id="as-automation-filter" aria-label="${t('auto.filter')}" data-auto-filter ${disabled}>
    <option value="">${t('auto.all')}</option>
    ${agents.map(a=>`<option value="${esc(a.id)}" ${a.id===filter?'selected':''}>${esc(a.name)}</option>`).join('')}
  </select>`:'';
  const taskRows=onSave=>items.filter(({agent,item})=>(!filter||agent.id===filter)&&(item.trigger==='note.created')===onSave).map(({agent,item})=>{
    const state=item.ended?t('auto.ended'):item.pending_review?t('auto.review'):!item.enabled||held?t('auto.paused'):
      item.next_run_at?new Date(item.next_run_at).toLocaleString(undefined,{dateStyle:'short',timeStyle:'short'}):t('prefs.on');
    return `<button type="button" class="as-auto-task" data-auto-agent="${esc(agent.id)}" data-auto-task="${esc(item.id)}" ${disabled}>
      <span><strong>${esc(item.title)}</strong><small>${esc(agent.name)}</small></span><span>${esc(state)} ›</span></button>`;
  }).join('');
  const follow=taskRows(true),scheduled=taskRows(false);
  const manage=selected?.location==='mac'?`<p class="as-note">${t('auto.mac')}</p>`:button(t('auto.manage')+(!filter&&agents.length>1?' · '+esc(agents.find(a=>a.id==='tormie')?.name||'Tormie'):''),`data-auto-agent="${esc(filter||'tormie')}" ${disabled}`);
  const modeRow=mode&&includeTormie?row(t('mode.title'),'',t(held?'auto.pause':'auto.scopeMode'),
    button(switchFace(mode.enabled,t),`id="as-proactive" data-auto-mode role="switch" aria-checked="${mode.enabled}" aria-label="${t('mode.title')}" ${disabled}`)):'';
  const library=includeTormie&&libraryAvailable?libraryControls(libraryState,t,false):'';
  return `<div class="as-automations">
    ${filterPicker||modeRow||held?`<section class="as-group"><div class="as-auto-heading"><h3>${t('auto.account')}</h3>${filterPicker}</div>
      ${modeRow|| (held?`<p class="as-note">${t('auto.pause')}</p>`:'')}</section>` : ''}
    ${reply||library||follow?`<section class="as-group"><h3>${t('auto.after')}</h3>${reply}
      ${captureState.error?`<p class="as-note as-error" role="alert">${esc(settingText(t,captureState.error))}</p>`:''}
      ${library}${follow}</section>`:''}
    ${supported?`<section class="as-group"><div class="as-auto-heading"><h3>${t('auto.scheduled')}</h3>${manage}</div>
      ${scheduled}${loading?`<p role="status" class="as-note">${t('auto.loading')}</p>`:''}
      ${error?`<p role="alert" class="as-error">${t('auto.retry')} ${button(t('auth.retry'),'data-auto-retry')}</p>`:''}
      ${!scheduled&&!error&&!loading&&selected?.location!=='mac'?`<p class="as-note">${t('auto.empty')}</p>`:''}</section>`:''}
  </div>`;
}

export function settingsSections(device,libraryAvailable=false,developerAvailable=false,captureAvailable=false,permissionsAvailable=false){
 return [['account','Account'],['general','General'],['security','Security'],...(captureAvailable?[['capture','Automations']]:[]),['devices','Devices'],['privacy','Privacy'],...(permissionsAvailable?[['permissions','Saved permissions']]:[]),...(libraryAvailable?[['library','Library']]:[]),...(developerAvailable?[['developer','Developer access']]:[]),['advanced','Advanced']];
}

function developerWorkspace(t,user){
 return `<div class="as-grant-workspace">
   <div><span>${t('prefs.signedInWorkspace')}</span><strong>${esc(user.email)}</strong><code>${esc(user.id)}</code></div>
   ${button(t('prefs.copyWorkspaceId'),'id="as-developer-copy-id" data-developer-copy="workspace"')}
 </div>`;
}

function cliDeviceMarkup(t,{review,pending,message,error,approved}){
 const status=`<p id="as-cli-status" class="as-status ${error?'as-error':''}" role="status" aria-live="polite" tabindex="-1">${esc(settingText(t,message))}</p>`;
 const checking=pending==='inspect',approving=pending==='approve';
 return `<section class="as-group as-cli-pair" aria-labelledby="as-cli-title">
  <h3 id="as-cli-title">${t('prefs.cliSignIn')}</h3>
  ${approved?button(t('prefs.anotherTerminal'),'data-cli-again'):review?`<form data-cli-approve-form class="as-developer-form" aria-labelledby="as-cli-review-title" aria-busy="${approving}">
    <strong id="as-cli-review-title" tabindex="-1">${review.access==='write'?t('prefs.readAndWriteAccess'):t('prefs.readOnlyAccess')}</strong>
    <p class="as-note">${review.access==='write'?t('prefs.cliWriteScope'):t('prefs.cliReadScope')} ${t('prefs.yourLibraryExclusionsApply')}</p>
    <p class="as-note">${t('prefs.permissions')} · ${review.scopes.map(scope=>`<code>${esc(scope)}</code>`).join(' · ')}</p>
    <p class="as-note">${t('prefs.codeExpires')}<time datetime="${esc(review.expiresAt)}">${esc(new Date(review.expiresAt).toLocaleString())}</time></p>
    <p class="as-note">${t('prefs.cliApprovalWarning')}</p>
    <div class="as-form-actions">${button(t('prefs.cancel'),'data-cli-cancel '+(approving?'disabled':''))}<button type="submit" class="as-primary" ${approving?'disabled':''}>${approving?t('prefs.approving'):t('prefs.approveCliSignIn')}</button></div>
  </form>`:`<form data-cli-review-form aria-busy="${checking}">
    <label class="as-field"><span>${t('prefs.verificationCode')}</span><input id="as-cli-code" required maxlength="24" autocomplete="off" spellcheck="false" autocapitalize="characters" placeholder="XXXX-XXXX" aria-describedby="as-cli-code-help as-cli-status" ${checking?'disabled':''}></label>
    <button type="submit" class="as-primary" ${checking?'disabled':''}>${checking?t('prefs.reviewingAccess'):t('prefs.reviewAccess')}</button>
  </form>`}
  ${status}
  <div class="as-grant-guide" id="as-cli-code-help">
    <div><code>tormie auth login</code><span>${t('prefs.defaultNotesGrant')}</span></div>
    <div><code>tormie auth connect --access chat</code><span>${t('prefs.macChatGrant')}</span></div>
  </div>
 </section>`;
}

function grantName(token){
 // Hide generated suffixes in labels. The grant ID distinguishes terminals with the same name.
 return token.name.replace(/^(Tormie CLI(?: Chat)?) [a-f0-9-]{36}$/i,'$1').replace(/ · [a-f0-9-]{36}$/i,'')||token.id;
}

function grantScope(t,scopes){
 const exact=(...values)=>scopes.length===values.length&&values.every(value=>scopes.includes(value));
 if(exact('records:read'))return t('prefs.grantNotes');
 if(exact('records:read','records:write'))return t('prefs.grantWrite');
 if(exact('knowledge:read'))return t('prefs.grantKnowledge');
 if(exact('agentroom:connector'))return t('prefs.grantAgentRoom');
 if(exact('messages:read','messages:write','agent:run'))return t('prefs.grantChat');
 if(exact('messages:read','messages:write','agent:run','records:read','space:read'))return t('prefs.grantChatTools');
 if(exact('messages:read','records:read','space:read'))return t('prefs.grantMacRead');
 return scopes.join(', ')||t('prefs.scopesUnavailable');
}

function grantList(t,lang,{tokens,loading,busy}){
 const time = value => new Date(value).getTime();
 const now=Date.now(),active=[],history=[];
 for(const token of tokens||[])(token.revokedAt||(token.expiresAt!==null&&time(token.expiresAt)<=now)?history:active).push(token);
 active.sort((a,b)=>time(b.createdAt||0)-time(a.createdAt||0));
 history.sort((a,b)=>time(b.revokedAt||b.expiresAt)-time(a.revokedAt||a.expiresAt));
 const format=new Intl.DateTimeFormat(lang,{year:'numeric',month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
 const date=value=>`<time datetime="${esc(value)}">${esc(format.format(new Date(value)))}</time>`;
 const item=(token,ended)=>{
   const name=esc(grantName(token)),id=token.id;
   const state=token.revokedAt?t('prefs.grantRevoked'):ended?t('prefs.expired'):t('prefs.expires');
   const endedAt=token.revokedAt||token.expiresAt;
   const soon=!ended&&token.expiresAt!==null&&time(token.expiresAt)>now&&time(token.expiresAt)-now<=7*86400000;
   const unused=!ended&&token.createdAt&&now-time(token.lastUsedAt||token.createdAt)>=90*86400000;
   const line=(label,content)=>`<div><dt>${label}</dt><dd>${content}</dd></div>`;
   return `<div class="as-grant-row" data-grant-row="${id}">
    <details data-settings-disclosure="grant-${id}-${ended?'past':'current'}">
     <summary>
      <span class="as-grant-mark">${icon(ended?'history':token.scopes.includes('agent:run')?'laptop':'code',17)}</span>
      <span class="as-grant-copy"><span><strong>${name}</strong> <code class="as-grant-short">…${id.slice(-6)}</code></span>
       <span class="as-grant-scope">${esc(grantScope(t,token.scopes))}</span><span>${t('prefs.grantLastUsedValue',{value:token.lastUsedAt?date(token.lastUsedAt):t('prefs.grantNoActivity')})}</span>
       ${unused?`<span>${t('prefs.grantUnusedWarning')}</span>`:''}
       ${soon?`<span>${t('prefs.grantExpiryWarning',{count:Math.ceil((time(token.expiresAt)-now)/86400000)})}</span>`:''}
       <span class="as-grant-date${soon?' as-grant-soon':''}">${endedAt?`${state} ${date(endedAt)}`:t('prefs.grantNeverExpires')}</span>
      </span>
     </summary>
     <dl>
      ${token.createdAt?line(t('prefs.grantIssued'),date(token.createdAt)):''}
      ${line(t('prefs.grantLastUsed'),token.lastUsedAt?date(token.lastUsedAt):t('prefs.grantNoActivity'))}
      ${line(t('prefs.permissions'),token.scopes.map(value=>`<code>${esc(value)}</code>`).join(' · ')||t('prefs.scopesUnavailable'))}
      ${line(t('prefs.grantIdentifier'),`<code>${id}</code>`)}
     </dl>
    </details>
    ${soon&&!token.scopes.includes('profile:read')?button(t('prefs.renewCredential'),`data-developer-renew="${id}" ${loading||busy?'disabled':''}`):''}
    ${ended?'':button(t('prefs.revoke'),`id="as-developer-revoke-${id}" data-developer-revoke="${id}" aria-label="${t('prefs.revokeLabel')}${name} · ${id.slice(-6)}" ${loading?'disabled':''}`,'as-text-danger')}
   </div>`;
 };
 return `<section class="as-group as-grants" aria-label="${t('prefs.developerCredentials')}">
   <div class="as-developer-heading"><h3>${t('prefs.grantActive')}${tokens?` <span>${active.length}</span>`:''}</h3>${button(t('prefs.refresh'),'id="as-developer-refresh" data-developer-refresh '+(loading?'disabled':''))}</div>
   ${loading?`<p class="as-note" role="status">${t('prefs.checkingCredentials')}</p>`:''}
   ${tokens===null?'':active.length?`<div class="as-grant-list">${active.map(token=>item(token,false)).join('')}</div>`:`<p class="as-note">${t('prefs.grantEmpty')}</p>`}
   ${history.length?`<details data-settings-disclosure="grant-history" class="as-grant-history"><summary>${t('prefs.grantHistory')} (${history.length})</summary><div class="as-grant-list">${history.map(token=>item(token,true)).join('')}</div></details>`:''}
 </section>`;
}

function credentialDialog(t,state){
 const {knowledgeAvailable,connectorAvailable,tokens,loading,pending,issued,creating,draft,error,busy}=state;
 if(!knowledgeAvailable&&!connectorAvailable)return '';
 const defaultCapability=knowledgeAvailable?'knowledge':'connector';
 const capability=['knowledge','connector'].includes(draft?.capability)?draft.capability:defaultCapability;
 const requested=Number(draft?.days);
 const days=draft?.days==='never'?'never':([7,30,90,365].includes(requested)?requested:90);
 const validDays=capability==='connector'?(days==='never'?30:Math.min(days,30)):days;
 const locked=loading||tokens===null||pending||issued||busy;
 const expiry=[7,30,90,365].map(value=>`<option value="${value}" ${value===validDays?'selected':''} ${capability==='connector'&&value>30?'disabled':''}>${esc(t('prefs.days',{count:value}))}</option>`).join('')+`<option value="never" ${validDays==='never'?'selected':''} ${capability==='connector'?'disabled':''}>${t('prefs.grantNeverExpires')}</option>`;
 return `<dialog class="as-credential-dialog" data-developer-create-dialog aria-labelledby="as-developer-create-title">
  <form data-developer-form class="as-credential-form">
   <div class="as-credential-head">
    <h3 id="as-developer-create-title">${t('prefs.newCredential')}</h3>
    ${button('×',`data-developer-create-close aria-label="${esc(t('settings.close'))}"`,'as-dialog-close')}
   </div>
   <p class="as-note">${t('prefs.newCredentialIntro')}</p>
   <label class="as-field">${t('prefs.credentialName')}<input id="as-developer-name" name="label" required maxlength="60" autocomplete="off" placeholder="${esc(t('prefs.eGMyTerminal'))}" value="${esc(draft?.name||'')}"></label>
   <fieldset class="as-capability-group">
    <legend>${t('prefs.whatItCanDo')}<span>${t('prefs.chooseOne')}</span></legend>
    ${knowledgeAvailable?`<label class="as-capability-option">
     <input type="radio" id="as-capability-knowledge" name="capability" value="knowledge" ${capability==='knowledge'?'checked':''}>
     <span class="as-capability-copy"><strong>${t('prefs.capabilityReadNotes')}</strong><span class="as-note">${t('prefs.readOnlyScope')}</span></span>
    </label>`:''}
    ${connectorAvailable?`<label class="as-capability-option">
     <input type="radio" id="as-capability-connector" name="capability" value="connector" ${capability==='connector'?'checked':''}>
     <span class="as-capability-copy"><strong>${t('prefs.capabilityConnectAssistant')} <span class="as-tag">${t('prefs.maxThirtyDays')}</span></strong><span class="as-note">${t('prefs.agentRoomScope')}</span></span>
    </label>`:''}
   </fieldset>
   <label class="as-field">${t('prefs.expiresAfter')}<select id="as-developer-days" name="days" aria-label="${esc(t('prefs.expiresAfter'))}">${expiry}</select></label>
   <p class="as-note" data-developer-expiry-hint ${capability==='connector'?'':'hidden'}>${t('prefs.connectorExpiryHint')}</p>
   ${validDays==='never'?`<p class="as-note">${t('prefs.permanentCredentialWarning')}</p><label><input type="checkbox" name="acknowledged" ${draft?.acknowledged?'checked':''}> ${t('prefs.understandCredentialRisk')}</label>`:''}
   ${error?`<p class="as-note as-error" role="alert" data-developer-error>${esc(settingText(t,error))}</p>`:''}
   <p class="as-note as-credential-hint">${t('prefs.itIsShownOnceStoreItIn')}</p>
   <div class="as-form-actions">${button(t('prefs.cancel'),'data-developer-create-close')}<button id="as-developer-create" class="as-primary" type="submit" ${locked||(validDays==='never'&&!draft?.acknowledged)?'disabled':''}>${busy?t('prefs.creating'):t('prefs.createCredential')}</button></div>
  </form>
 </dialog>`;
}

function developerMarkup(t,lang,user,state){
 const {available,tokens,loading,pending,issued,confirming,cliDevice}=state;
 if(!available)return `<p class="as-note">${t('prefs.developerUnavailable')}</p>`;
 const signIn=cliDevice?cliDeviceMarkup(t,cliDevice):'';
 const unknown=tokens?.find(item=>!item.revokedAt&&item.name===pending);
 const recovery=pending?`<div class="as-developer-notice" role="status"><strong>${t('prefs.creationWasNotConfirmed')}</strong><p class="as-note">${unknown?t('prefs.credentialHidden'):tokens===null?t('prefs.credentialRefreshHint'):`${t('prefs.missingCredential',{name:esc(pending)})}`}</p>
   ${unknown?'':button(t('prefs.refreshCredentials'),'data-developer-refresh')}${tokens!==null&&!unknown?button(t('prefs.dismissAttempt'),'data-developer-dismiss'):''}</div>`:'';
 const newCredential=issued?`<div class="as-developer-notice" role="region" aria-label="${t('prefs.newDeveloperCredential')}"><strong>${t('prefs.saveThisTokenNow')}</strong><p class="as-note">${t('prefs.itIsShownOnceStoreItIn')}</p>
   <label class="as-field">${t('prefs.token')}<input id="as-developer-token" data-developer-token readonly autocomplete="off" spellcheck="false" autocapitalize="none" aria-describedby="as-developer-token-help"></label>
   <p class="as-note" id="as-developer-token-help">${t('prefs.useAReadOnlyCliTokenAs')}<code>TORMIE_TOKEN</code>. ${t('prefs.useAnAgentroomCredentialAs')}<code>api_token</code>${t('prefs.inTheConnector')}</p>
   <div class="as-form-actions">${button(t('prefs.copyToken'),'id="as-developer-copy-token" data-developer-copy="token"')}${button(t('prefs.done'),'id="as-developer-done" data-developer-done','as-primary')}</div></div>`:'';
 return `${developerWorkspace(t,user)}${recovery}${newCredential}${grantList(t,lang,state)}${signIn}${credentialDialog(t,state)}
 ${confirming?`<dialog class="as-delete-dialog" data-developer-confirm aria-labelledby="as-developer-confirm-title"><h3 id="as-developer-confirm-title">${t('prefs.revokeThisCredential')}</h3><p><strong>${esc(grantName(confirming))}</strong> · ${confirming.id.slice(-6)}<br>${esc(grantScope(t,confirming.scopes))}</p><p>${t('prefs.revokeImpact')}</p><div class="as-form-actions">${button(t('prefs.cancel'),'id="as-developer-cancel" data-developer-cancel')}${button(t('prefs.revokeCredential'),'data-developer-confirm-revoke','as-text-danger')}</div></dialog>`:''}`;
}

export function accountSettingsMarkup({profile=profileValue(),accountEmail,previousLanguage,hasPluginsPage,section,user,session,config,onboarding,busy,message,messageKind,canLink,embedded,hasSignOut,device,passwordOpen,guideOpen,hasDeviceTools,identity,loading,loadError,guideReady,devicesState,privacyState,deletionState,libraryAvailable,libraryState,developerAvailable=false,developerState,captureState,hasKeyboardShortcuts=false}){
 const {lang,choice,t}=presentation(identity),description=descriptions(t);
 const sections=settingsSections(device,libraryAvailable,developerAvailable,!!captureState,config?.capabilities?.action_permissions===true).map(([id])=>[id,t('settings.'+id)]),title=sections.find(([id])=>id===section)?.[1]||(section==='developer'?t('prefs.developerAccess'):t('prefs.account')),providers=user?.providers||[];
 const email=user?.email||accountEmail||'';
 const name=profile.name||email.split('@')[0]||t('prefs.yourAccount');
 const account=()=>profileCard({profile,name,email,user,t});
 const navItem=(id,label)=>id==='account'
   ?button(portrait(profile,name)+'<span class="ac-nav-copy"><strong>'+esc(name)+'</strong><span>'+esc(label)+'</span></span>',
     'id="as-nav-account" aria-label="'+esc(label)+'" data-settings-section="account" aria-current="'+(id===section?'page':'false')+'"')
   :button(icon(sectionIcons[id],17)+esc(label),`id="as-nav-${id}" data-settings-section="${id}" aria-current="${id===section?'page':'false'}"`);
 const retry=()=>button(t('prefs.retryAccountDetails'),'data-settings-retry');
 const localAccount=!user&&section==='account';
 let body='';
 if(localAccount){
  body=account()+`
   <div class="ac-recovery" role="status"><span>${loading?t('prefs.openingYourSettings'):t('prefs.accountUnavailable')}</span>${loading?'':retry()}</div>
   ${device?`<section class="as-group">${syncMarkup(device,t,lang)}</section>`:''}
   ${hasSignOut?`<footer class="as-account-footer">${button(t('prefs.signOut'),'data-settings-signout')}</footer>`:''}`;
 }else if(!user&&section!=='general'&&section!=='advanced'){
  body=`<div class="as-empty">${loading?`<div class="as-loading" aria-hidden="true"><span></span><span></span></div>`:''}<p>${loading?t('prefs.openingYourSettings'):t('prefs.accountUnavailable')}</p></div>${device?syncMarkup(device,t,lang):''}${hasSignOut?`<div class="as-account-footer">${button(t('prefs.signOut'),'data-settings-signout')}</div>`:''}`;
 }else if(section==='general'){
  const options={system:t('language.system')+' · '+languages[resolveLanguage('system')],...languages};
  const picker=`<select id="as-interface-language" aria-label="${esc(t('language.ui'))}" aria-describedby="as-language-scope" ${busy?'disabled':''}>
    ${Object.entries(options).map(([id,label])=>`<option value="${id}" lang="${id==='system'?lang:id}" ${id===choice?'selected':''}>${esc(label)}</option>`).join('')}
   </select>`;
  const undo=previousLanguage?button(esc(translator(previousLanguage.lang)('language.back')),`data-language-undo lang="${previousLanguage.lang}"`):'';
  const replies=device?`${row(t('language.reply'),`<select id="reply-language" data-device-language aria-label="${esc(t('language.reply'))}">${(device.languages||[]).map(v=>`<option value="${esc(v.code)}" ${v.code===device.replyLanguage?'selected':''}>${esc(v.code==='auto'?t('language.auto'):v.label)}</option>`).join('')}</select>`,t('language.scope'))}<p class="as-note">${esc(t('language.hint'))}</p>`:'';
  body=`<section class="as-group" lang="${lang}" aria-label="${esc(t('language.title'))}"><h3>${esc(t('language.title'))}</h3>
   ${row(t('language.ui'),picker,t('language.preview'),undo,'id="as-language-scope"')}${replies}</section>${hasKeyboardShortcuts?`<section class="as-group" aria-label="${esc(t('settings.keyboard'))}"><h3>${esc(t('settings.keyboard'))}</h3>${row(t('settings.shortcuts'),'',t('settings.shortcutHint'),button(esc(t('settings.open')),`data-keyboard-settings aria-label="${esc(t('settings.openShortcuts'))}"`))}</section>`:''}`;
 }else if(section==='account'){
  body=account()+`
   <section class="as-group" aria-label="${t('prefs.accountOverview')}"><h3>${t('prefs.yourAccount')}</h3>${row(t('prefs.signInMethods'),`<span>${esc(providers.map(p=>p==='email'?t('prefs.email'):providerName(p)).join(', ')||t('prefs.notReported'))}</span>`,'',button(t('prefs.manage'),'data-settings-section="security"'))}${device?syncMarkup(device,t,lang):''}</section>
   ${!hasPluginsPage&&config?.capabilities?.unified_capabilities?`<section class="as-group" aria-label="${t('prefs.workspace')}"><h3>${t('prefs.workspace')}</h3>${row(t('prefs.connectionsSkills'),'',t('prefs.agentToolsHint'),button(t('prefs.open'),`id="as-capabilities" data-capability-settings aria-label="${t('prefs.connectionsSkills')}"`))}</section>`:''}
   <section class="as-group" aria-label="${t('prefs.gettingStarted')}"><h3>${t('prefs.gettingStarted')}</h3>${config?.capabilities?.note_import?row(t('bring.title'),'',t('bring.local'),button(t('settings.open'),'data-guide-import aria-label="'+t('bring.title')+'"')):''}${row(t('prefs.yourGuide'),'',onboarding?.status==='active'?t('prefs.pickUpWhereYouLeftOff'):t('prefs.aLittleHelpWheneverYouNeedIt'),onboarding?.status==='active'?button(t('prefs.continue'),`data-guide-continue aria-label="${t('prefs.continueGettingStarted')}"`):button(t('prefs.restart'),`data-guide-restart aria-label="${t('prefs.restartGettingStarted')}" `+(!onboarding||!guideReady?'disabled':'')))}<details class="as-guide" ${guideOpen?'open':''} data-guide-details><summary>${t('prefs.guideOptions')}</summary><div>${onboarding?.status==='active'?button(t('prefs.restartGettingStarted'),'data-guide-restart '+(busy||!guideReady?'disabled':''))+button(t('prefs.skipGettingStarted'),'data-guide-skip '+(busy||!guideReady?'disabled':'')):''}<p class="as-note">${t('prefs.restartGuideHint')}</p></div></details></section>
   <section class="as-group" aria-label="${esc(t('nav.support'))}"><h3>${esc(t('nav.support'))}</h3>${row(t('feedback.title'),'',t('feedback.note'),button(t('prefs.open'),`data-product-feedback aria-label="${esc(t('feedback.title'))}"`))}</section>
   <footer class="as-account-footer" aria-label="${t('prefs.accountActions')}">${hasSignOut?button(t('prefs.signOut'),'data-settings-signout'):''}${button(t('prefs.deleteAccountAction'),'id="as-delete-open" data-account-delete-open','as-text-danger')}</footer>`;
 }else if(section==='capture'){
  body=automationsView({t,captureState,device,busy,onboarding,libraryState,libraryAvailable});
 }else if(section==='permissions'){
  body=`<p class="as-note">${t('approval.intro')}</p><section data-saved-permissions></section>`;
 }else if(section==='privacy'){
  body=privacyMarkup(privacyState,t);
 }else if(section==='devices'){
  body=(config?.capabilities?.phone_code_v1 ? '<p><a class="as-link" target="_blank" rel="noopener noreferrer" href="/pair/">'+t('settings.connectIphone')+'</a></p>' : '')+devicesMarkup(devicesState,t,lang);
 }else if(section==='developer'){
  body=developerMarkup(t,lang,user,developerState);
 }else if(section==='library'){
  body=`<section class="as-group">${libraryControls(libraryState,t)}
   ${captureState?button(t('settings.capture')+' ›','data-open-automations'):''}</section>`;
 }else if(section==='security'){
  body=`<section class="as-group" aria-label="${t('prefs.password')}"><h3>${t('prefs.password')}</h3>${row(t('prefs.emailAndPassword'),'',providers.includes('email')?t('prefs.updateThePasswordYouUseToSign'):t('prefs.addAPasswordForYourEmailAddress'),button(providers.includes('email')?t('prefs.changePassword'):t('prefs.addAPassword'),`id="as-password-toggle" data-password-toggle aria-expanded="${passwordOpen}"`))}${passwordOpen?`<form data-password-form class="as-password-form"><label>${t('prefs.newPassword')}<input name="password" type="password" autocomplete="new-password" minlength="6" maxlength="1024" aria-label="${t('prefs.newPassword')}" required></label><label>${t('prefs.confirmPassword')}<input name="confirmation" type="password" autocomplete="new-password" minlength="6" maxlength="1024" aria-label="${t('prefs.confirmPassword')}" required></label><p class="as-note">${t('prefs.passwordHint')}</p><div class="as-form-actions">${button(t('prefs.cancel'),'data-password-cancel')}<button class="as-primary" type="submit" ${busy?'disabled':''}>${busy?t('prefs.saving'):t('prefs.savePassword')}</button></div></form>`:''}</section>
   <section class="as-group" aria-label="${t('prefs.linkedSignInMethods')}"><h3>${t('prefs.signInMethods')}</h3>${providers.includes('email')?row(t('prefs.email'),`<span class="as-connected">${t('prefs.connected')}</span>`):''}${['google','apple'].map(provider=>providers.includes(provider)?row(providerName(provider),`<span class="as-connected">${t('prefs.connected')}</span>`):config?.auth?.providers?.[provider]?row(providerName(provider),'','',button(t('prefs.link')+providerName(provider),`data-link-provider="${provider}" ${busy||!canLink?'disabled':''}`)):'').join('')}<p class="as-note">${t('prefs.useTheSameVerifiedEmailToLink')}${esc(user.email)}.</p>${canLink?'':`<p class="as-note">${t('prefs.linkingUnavailable')}</p>`}</section>
   <section class="as-group">${row(t('prefs.currentSession'),`<span>${t('prefs.signedIn')}</span>`,'',button(t('prefs.viewDetails'),'data-settings-section="advanced"'))}</section>`;
 }else{
  body=`<section class="as-group as-technical" aria-label="${t('prefs.accountDetails')}"><h3>${t('prefs.accountDetails')}</h3>${row(t('prefs.emailVerification'),`<span>${user?.email_verified===true?t('prefs.verifiedEmail'):t('prefs.notConfirmedByTheService')}</span>`)}${row(t('prefs.accountId'),`<code>${esc(user?.id||identity?.userId||t('prefs.unavailable'))}</code>`)}${row(t('prefs.service'),`<span>${esc(session?.session?.realm||identity?.origin||t('prefs.notReported'))}</span>`)}${row(t('prefs.sessionExpires'),`<span>${session?.session?.expires_at?esc(new Date(session.session.expires_at).toLocaleString(lang)):t('prefs.notReported')}</span>`)}<p class="as-note">${t('prefs.sessionHint')}</p></section>
   <section class="as-group" aria-label="${t('prefs.guideDetails')}"><h3>${t('prefs.guideDetails')}</h3>${row(t('prefs.guideStatus'),`<span>${esc(settingText(t,onboarding?.status)||t('prefs.unavailable'))}</span>`)}${onboarding?row(t('prefs.progress'),`<span>${esc(settingText(t,onboarding.step))} · ${t('prefs.version')} ${esc(onboarding.version)}</span>`):''}</section>
   ${hasDeviceTools?`<section class="as-group"><h3>${t('prefs.dataAndSupport')}</h3>${row(t('prefs.dataOnThisDevice'),'',t('prefs.recoveryHint'),button(t('prefs.open'),`data-device-tools aria-label="${t('prefs.dataAndRecovery')}"`))}</section>`:''}`;
 }
 const developerLocked=!developerState||developerState.loading||developerState.tokens===null||developerState.pending||developerState.issued||busy;
 const developerAction=section==='developer'&&developerState?.available&&(developerState.knowledgeAvailable||developerState.connectorAvailable)?button(t('prefs.newCredential'),`id="as-developer-new" data-developer-create-open ${developerLocked?'disabled':''}`,'as-primary'):'';
 return `${embedded?'':`<header class="as-titlebar"><strong>${esc(t('nav.settings'))}</strong>${button(esc(t('settings.close')),`data-close-settings aria-label="${lang==='en'?'Close settings':esc(t('settings.close'))}"`)}</header>`}<div class="as-layout"><nav class="as-nav" aria-label="${esc(t('settings.sections'))}">${sections.map(([id,label])=>navItem(id,label)).join('')}</nav><div class="as-panel"><header class="as-header${developerAction?' as-header-action':''}"><h2 id="as-section-title" tabindex="-1">${esc(title)}</h2>${description[section]?`<p>${description[section]}</p>`:''}${developerAction}</header>${body}<p class="as-status ${messageKind==='error'?'as-error':''}" role="status" aria-live="polite" data-settings-status>${localAccount&&message===loadError?'':esc(settingText(t,message))}</p>${!localAccount&&!loading&&loadError?retry():''}${deletionState?accountDeletionMarkup(deletionState,t):''}</div></div>`;
}
