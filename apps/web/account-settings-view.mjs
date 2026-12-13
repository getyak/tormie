import {languages,presentation,resolveLanguage,translator} from './interface-language.mjs';
import {icon} from './desktop-icons.mjs';
import {privacyMarkup,accountDeletionMarkup} from './account-privacy.mjs';
import {escapeHTML as esc} from './api.mjs';
import {devicesMarkup} from './account-devices.mjs';

const providerName=provider=>({email:'Email',google:'Google',apple:'Apple'})[provider]||provider;
const button=(text,attributes='',kind='')=>`<button type="button" class="${kind}" ${attributes}>${text}</button>`;
const row=(label,value='',description='',action='',descriptionAttribute='')=>`<div class="as-row"><div class="as-copy"><strong>${esc(label)}</strong>${description?`<p ${descriptionAttribute}>${esc(description)}</p>`:''}</div>${value||action?`<div class="as-control">${value?`<div class="as-value">${value}</div>`:''}${action}</div>`:''}</div>`;
const syncMarkup=device=>row('Synchronization',`<span data-device-sync>${esc(device.syncLabel||'Status unavailable')}</span>`,Number.isFinite(device.total)?Number(device.total).toLocaleString()+(device.total===1?' note':' notes'):'',button('Sync now','data-device-sync-now'),'data-device-total')+`<p class="as-note as-error" data-device-error ${device.error?'':'hidden'}>${esc(device.error)}</p>`+button('Review '+Number(device.needsReview||0)+(device.needsReview===1?' note':' notes'),'data-device-review '+(device.needsReview?'':'hidden'));
const description={capture:'Defaults for new notes in this account on this device.',privacy:'You decide what Tormie can process.',advanced:'Connection details and tools for this device.'};

const switchFace=checked=>`<span class="as-switch" aria-hidden="true"></span><span class="as-switch-text">${checked?'On':'Off'}</span>`;
const sectionIcons={
 general:'settings', account:'person', security:'lock', capture:'compose', devices:'laptop',
 privacy:'shield', library:'library', developer:'code', advanced:'sliders'
};

export function settingsSections(device,libraryAvailable=false,developerAvailable=false,captureAvailable=false){
 return [['general','General'],['account','Account'],['security','Security'],...(captureAvailable?[['capture','Capture']]:[]),['devices','Devices'],['privacy','Privacy'],...(libraryAvailable?[['library','Library']]:[]),...(developerAvailable?[['developer','Developer access']]:[]),['advanced','Advanced']];
}

function developerWorkspace(user,canCopy){
 const copy=canCopy?button('Copy workspace ID','id="as-developer-copy-id" data-developer-copy="workspace"'):'';
 return `${row(user.email,'','',copy)}<p class="as-note"><code>${esc(user.id)}</code>${canCopy?' · Use as <code>TORMIE_EXPECTED_USER_ID</code>.':''}</p>`;
}

function cliDeviceMarkup(user,{review,pending,message,error,approved},canCopy){
 const status=`<p id="as-cli-status" class="as-status ${error?'as-error':''}" role="status" aria-live="polite" tabindex="-1">${esc(message)}</p>`;
 const checking=pending==='inspect',approving=pending==='approve';
 return `<section class="as-group" aria-labelledby="as-cli-title">
  <h3 id="as-cli-title">CLI sign-in</h3>
  <p class="as-note">Signed-in workspace</p>
  ${developerWorkspace(user,canCopy)}
  ${approved?'':review?`<form data-cli-approve-form class="as-developer-form" aria-labelledby="as-cli-review-title" aria-busy="${approving}">
    <strong id="as-cli-review-title" tabindex="-1">${review.access==='write'?'Read and write access':'Read-only access'}</strong>
    <p class="as-note">${review.access==='write'?'This grant can read, create, update, and delete notes and access and upload attachments.':'This grant can read and search notes and access attachments.'} Your Library exclusions apply.</p>
    <p class="as-note">Permissions · ${review.scopes.map(scope=>`<code>${esc(scope)}</code>`).join(' · ')}</p>
    <p class="as-note">Code expires <time datetime="${esc(review.expiresAt)}">${esc(new Date(review.expiresAt).toLocaleString())}</time>.</p>
    <p class="as-note">Approve only for the workspace and terminal you intend to connect.</p>
    <div class="as-form-actions">${button('Cancel','data-cli-cancel '+(approving?'disabled':''))}<button type="submit" class="as-primary" ${approving?'disabled':''}>${approving?'Approving…':'Approve CLI sign-in'}</button></div>
  </form>`:`<form data-cli-review-form class="as-developer-form" aria-busy="${checking}">
    <label class="as-field">Verification code<input id="as-cli-code" required maxlength="24" autocomplete="off" spellcheck="false" autocapitalize="characters" aria-describedby="as-cli-code-help as-cli-status" ${checking?'disabled':''}></label>
    <p class="as-note" id="as-cli-code-help">Enter the code from <code>tormie-native auth login</code>. The default is read-only access.</p>
    <button type="submit" class="as-primary" ${checking?'disabled':''}>${checking?'Reviewing access…':'Review access'}</button>
  </form>`}${status}
 </section>`;
}

function developerMarkup(user,{available,knowledgeAvailable,agentRoomAvailable,tokens,loading,pending,issued,confirming,cliDevice}){
 const signIn=cliDevice?cliDeviceMarkup(user,cliDevice,available):'';
 if(!available)return signIn||'<p class="as-note">Developer access is unavailable on this service.</p>';
 const unknown=tokens?.find(item=>item.name===pending);
 const activeToken=(name,token)=>row(name,'',`${token.scopes.join(', ') || 'Scopes unavailable'} · ${Date.parse(token.expiresAt)>Date.now()?'Expires':'Expired'} ${new Date(token.expiresAt).toLocaleString()}`,
    button('Revoke…',`id="as-developer-revoke-${token.id}" data-developer-revoke="${token.id}" aria-label="Revoke ${esc(name)}"`));
 const recovery=pending?`<div class="as-developer-notice"><strong>Creation was not confirmed.</strong><p class="as-note">${unknown?'The credential was created, but its token can no longer be shown. Revoke it below before creating a replacement.':tokens===null?'Refresh credentials to see whether a token was created.':`No credential named ${esc(pending)} appeared in the latest list. Refresh again if the request may still be in progress.`}</p>
   ${unknown?'':button('Refresh credentials','data-developer-refresh')}${tokens!==null&&!unknown?button('Dismiss attempt','data-developer-dismiss'):''}</div>`:'';
 const newCredential=issued?`<div class="as-developer-notice" aria-label="New developer credential"><strong>Save this token now</strong><p class="as-note">It is shown once. Store it in your terminal or MCP host’s secret store.</p>
   <label class="as-field">Token<input id="as-developer-token" data-developer-token readonly autocomplete="off" spellcheck="false" autocapitalize="none" aria-describedby="as-developer-token-help"></label>
   <p class="as-note" id="as-developer-token-help">Use a read-only CLI token as <code>TORMIE_TOKEN</code>. Use an AgentRoom credential as <code>api_token</code> in the connector.</p>
   <div class="as-form-actions">${button('Copy token','id="as-developer-copy-token" data-developer-copy="token"')}${button('Done','id="as-developer-done" data-developer-done','as-primary')}</div></div>`:'';
 const cliTokens=tokens?.filter(item=>item.scopes.length===1&&item.scopes[0]==='knowledge:read')||[];
 const otherTokens=tokens?.filter(item=>!cliTokens.includes(item))||[];
 return `${signIn}<section class="as-group" aria-label="CLI access">
   ${signIn?'':`<h3>Account</h3>${developerWorkspace(user,true)}`}
   <form data-developer-form class="as-developer-form">
     <label class="as-field">Credential name<input id="as-developer-name" name="label" required maxlength="60" autocomplete="off" placeholder="e.g. My terminal"></label>
     ${knowledgeAvailable?`<p class="as-note">Read-only access covers eligible notes and transcripts. Each credential lasts 30 days.</p>
     <button id="as-developer-create" class="as-primary" type="submit" value="knowledge" ${loading||tokens===null||pending||issued?'disabled':''}>Create read-only credential</button>`:''}
     ${agentRoomAvailable?`<p class="as-note">AgentRoom can chat with Tormie in a dedicated conversation, ask about eligible notes and submit note drafts for your review. This credential lasts 30 days.</p>
     <button id="as-developer-create-agentroom" class="as-primary" type="submit" value="agentroom" ${loading||tokens===null||pending||issued?'disabled':''}>Create AgentRoom credential</button>`:''}
   </form>${recovery}${newCredential}
 </section>
 <section class="as-group" aria-label="Developer credentials">
   <div class="as-developer-heading"><h3>CLI credentials</h3>${button('Refresh','id="as-developer-refresh" data-developer-refresh '+(loading?'disabled':''))}</div>
   ${loading?'<p class="as-note" role="status">Checking credentials…</p>':''}
   ${tokens===null?'':cliTokens.length?cliTokens.map(token=>activeToken(token.name,token)).join(''):'<p class="as-note">No CLI credentials yet.</p>'}
   ${otherTokens.length?`<details data-settings-disclosure="developer-other" class="as-guide"><summary>Other API credentials (${otherTokens.length})</summary><div>${otherTokens.map(token=>activeToken(token.name,token)).join('')}</div></details>`:''}
 </section>
 ${confirming?`<dialog class="as-delete-dialog" data-developer-confirm aria-labelledby="as-developer-confirm-title"><h3 id="as-developer-confirm-title">Revoke this credential?</h3><p>${esc(confirming.name)} will lose its access to this workspace.</p><div class="as-form-actions">${button('Cancel','id="as-developer-cancel" data-developer-cancel')}${button('Revoke credential','data-developer-confirm-revoke','as-text-danger')}</div></dialog>`:''}`;
}

export function accountSettingsMarkup({previousLanguage,hasPluginsPage,section,user,session,config,onboarding,busy,message,messageKind,canLink,embedded,hasSignOut,device,passwordOpen,guideOpen,hasDeviceTools,identity,loading,loadError,guideReady,devicesState,privacyState,deletionState,libraryAvailable,libraryState,developerAvailable=false,developerState,captureState,hasKeyboardShortcuts=false}){
 const {lang,choice,t}=presentation(identity);
 const sections=settingsSections(device,libraryAvailable,developerAvailable,!!captureState).map(([id])=>[id,t('settings.'+id)]),title=sections.find(([id])=>id===section)?.[1]||(section==='developer'?'Developer access':'Account'),providers=user?.providers||[];
 let body='';
 if(!user&&section!=='general'&&section!=='advanced'){
  body=`<div class="as-empty">${loading?'<div class="as-loading" aria-hidden="true"><span></span><span></span></div>':''}<p>${loading?'Opening your settings…':'Account details are unavailable right now.'}</p></div>${device?syncMarkup(device):''}${hasSignOut?`<div class="as-account-footer">${button('Sign out','data-settings-signout')}</div>`:''}`;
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
  body=`<div class="as-profile"><span class="as-avatar" aria-hidden="true">${esc((user.email||'T')[0].toUpperCase())}</span><div><h3>${esc(user.email)}</h3><p class="${user.email_verified===true?'as-verified':''}">${user.email_verified===true?'Verified email':'Signed in'}</p></div></div>
   <section class="as-group" aria-label="Account overview"><h3>Your account</h3>${row('Sign-in methods',`<span>${esc(providers.map(providerName).join(', ')||'Not reported')}</span>`,'',button('Manage','data-settings-section="security"'))}${device?syncMarkup(device):''}</section>
   ${!hasPluginsPage&&config?.capabilities?.unified_capabilities?`<section class="as-group" aria-label="Workspace"><h3>Workspace</h3>${row('Connections & Skills','','Tools and methods available to your Agents.',button('Open','id="as-capabilities" data-capability-settings aria-label="Connections & Skills"'))}</section>`:''}
   <section class="as-group" aria-label="Getting started"><h3>Getting started</h3>${row('Your guide','',onboarding?.status==='active'?'Pick up where you left off.':'A little help, whenever you need it.',onboarding?.status==='active'?button('Continue','data-guide-continue aria-label="Continue getting started"'):button('Restart','data-guide-restart aria-label="Restart getting started" '+(!onboarding||!guideReady?'disabled':'')))}<details class="as-guide" ${guideOpen?'open':''} data-guide-details><summary>Guide options</summary><div>${onboarding?.status==='active'?button('Restart getting started','data-guide-restart '+(busy||!guideReady?'disabled':''))+button('Skip getting started','data-guide-skip '+(busy||!guideReady?'disabled':'')):''}<p class="as-note">Restarting opens the guide again. Your saved notes stay intact.</p></div></details></section>
   <footer class="as-account-footer" aria-label="Account actions">${hasSignOut?button('Sign out','data-settings-signout'):''}${button('Delete account…','id="as-delete-open" data-account-delete-open','as-text-danger')}</footer>`;
 }else if(section==='capture'){
  body=`<section class="as-group" aria-label="Capture defaults"><h3>After saving</h3>
   <label class="as-field" for="as-capture-default">Default after saving<select id="as-capture-default" data-capture-default aria-describedby="as-capture-help" ${busy||captureState.error?'disabled':''}>${captureState.options.map(option=>`<option value="${esc(option.value)}" ${option.value===captureState.value?'selected':''} ${option.disabled?'disabled':''}>${esc(option.label)}</option>`).join('')}</select></label>
   <p class="as-note" id="as-capture-help">Your original is saved first. A brief Agent reply stays separate. This preference applies to new notes for this account on this ${device?'Mac':'browser'}.</p>
   <p class="as-note">Type @ in a note to choose an Agent for that note or select Save only. Existing explicit draft choices are kept.</p>
   ${captureState.error?`<p class="as-note as-error" role="status">${esc(captureState.error)}</p>`:''}</section>`;
 }else if(section==='privacy'){
  body=privacyMarkup(privacyState);
 }else if(section==='devices'){
  body=devicesMarkup(devicesState);
 }else if(section==='developer'){
  body=developerMarkup(user,developerState);
 }else if(section==='library'){
  const {enabled,agent_read_enabled,organization,loading:libraryLoading,error}=libraryState;
  const organizationLabel=organization?'Organize new text notes with Tormie':'Automatically organize new text notes';
  const unavailable=organization&&!enabled&&(!organization.supported||!organization.ai_allowed);
  const organizationDetail=!organization?'Applies to new text notes saved to this account.'
    :!organization.supported?'Library organization needs an AI provider.'
    :!organization.ai_allowed?'Allow AI processing in Privacy to use Library organization.'
    :'Tormie sends text from new notes to '+organization.provider+' to find Library entries.';
  const control=typeof enabled==='boolean'?button(switchFace(enabled),`id="as-library-organize" data-library-organize role="switch" aria-checked="${enabled}" aria-label="${organizationLabel}" ${unavailable?'disabled':''}`):'';
  const agentControl=typeof enabled==='boolean'?button(switchFace(agent_read_enabled),`id="as-library-agent" data-library-agent role="switch" aria-checked="${!!agent_read_enabled}" aria-label="Use Library in Agent replies"`):'';
  body=`<section class="as-group">${row(organizationLabel,'',organizationDetail,control)}${row('Use Library in Agent replies','','Agents can look up organized entries when they answer.',agentControl)}${libraryLoading?'<p class="as-note" role="status">Reading Library settings…</p>':''}${error?`<p class="as-note as-error" role="status">${esc(error)}</p>${button('Retry Library settings','data-library-settings-retry')}`:''}</section>`;
 }else if(section==='security'){
  body=`<section class="as-group" aria-label="Password"><h3>Password</h3>${row('Email and password','',providers.includes('email')?'Update the password you use to sign in.':'Add a password for your email address.',button(providers.includes('email')?'Change password':'Add a password',`id="as-password-toggle" data-password-toggle aria-expanded="${passwordOpen}"`))}${passwordOpen?`<form data-password-form class="as-password-form"><label>New password<input name="password" type="password" autocomplete="new-password" minlength="6" maxlength="1024" aria-label="New password" required></label><label>Confirm password<input name="confirmation" type="password" autocomplete="new-password" minlength="6" maxlength="1024" aria-label="Confirm password" required></label><p class="as-note">At least 6 characters. Passwords are never saved in local drafts.</p><div class="as-form-actions">${button('Cancel','data-password-cancel')}<button class="as-primary" type="submit" ${busy?'disabled':''}>${busy?'Saving…':'Save password'}</button></div></form>`:''}</section>
   <section class="as-group" aria-label="Linked sign-in methods"><h3>Sign-in methods</h3>${providers.includes('email')?row('Email','<span class="as-connected">Connected</span>'):''}${['google','apple'].map(provider=>providers.includes(provider)?row(providerName(provider),'<span class="as-connected">Connected</span>'):config?.auth?.providers?.[provider]?row(providerName(provider),'','',button('Link '+providerName(provider),`data-link-provider="${provider}" ${busy||!canLink?'disabled':''}`)):'').join('')}<p class="as-note">Use the same verified email to link a method: ${esc(user.email)}.</p>${canLink?'':'<p class="as-note">Linking is unavailable in this client or service configuration.</p>'}</section>
   <section class="as-group">${row('Current session','<span>Signed in</span>','',button('View details','data-settings-section="advanced"'))}</section>`;
 }else{
  body=`<section class="as-group as-technical" aria-label="Account details"><h3>Account details</h3>${row('Email verification',`<span>${user?.email_verified===true?'Verified email':'Not confirmed by the service'}</span>`)}${row('Account ID',`<code>${esc(user?.id||identity?.userId||'Unavailable')}</code>`)}${row('Service',`<span>${esc(session?.session?.realm||identity?.origin||'Not reported')}</span>`)}${row('Session expires',`<span>${session?.session?.expires_at?esc(new Date(session.session.expires_at).toLocaleString()):'Not reported'}</span>`)}<p class="as-note">Session duration and renewal are managed by your service.</p></section>
   <section class="as-group" aria-label="Guide details"><h3>Guide details</h3>${row('Guide status',`<span>${esc(onboarding?.status||'Unavailable')}</span>`)}${onboarding?row('Progress',`<span>${esc(onboarding.step)} · version ${esc(onboarding.version)}</span>`):''}</section>
   ${hasDeviceTools?`<section class="as-group"><h3>Data and support</h3>${row('Data on this device','','Queued notes, uploaded originals and recovery tools.',button('Open','data-device-tools aria-label="Data and recovery"'))}</section>`:''}`;
 }
 return `${embedded?'':`<header class="as-titlebar"><strong>${esc(t('nav.settings'))}</strong>${button(esc(t('settings.close')),`data-close-settings aria-label="${lang==='en'?'Close settings':esc(t('settings.close'))}"`)}</header>`}<div class="as-layout"><nav class="as-nav" aria-label="${esc(t('settings.sections'))}">${sections.map(([id,label])=>button(icon(sectionIcons[id],17)+esc(label),`id="as-nav-${id}" data-settings-section="${id}" aria-current="${id===section?'page':'false'}"`)).join('')}</nav><div class="as-panel"><header class="as-header"><h2 id="as-section-title" tabindex="-1">${esc(title)}</h2>${description[section]?`<p>${description[section]}</p>`:''}</header>${body}<p class="as-status ${messageKind==='error'?'as-error':''}" role="status" aria-live="polite" data-settings-status>${esc(message)}</p>${!loading&&loadError?button('Retry account details','data-settings-retry'):''}${deletionState?accountDeletionMarkup(deletionState):''}</div></div>`;
}
