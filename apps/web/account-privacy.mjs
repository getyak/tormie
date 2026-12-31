import {translator,settingText} from './interface-language.mjs';
import {escapeHTML as esc} from './api.mjs';

// Keep unknown service wording intact when disclosures change.
function disclosureText(t,text){
 return text?.split(/ (?=For follow-up replies,|Your selected model receives )/).map(part=>settingText(t,part)).join(' ');
}

export function validatePrivacy(value,owner){
 if(value?.user_id!==owner||typeof value.ai_processing!=='boolean'||typeof value.voice_transcription!=='boolean'||!value.disclosure?.version||!value.disclosure?.ai?.provider||!value.disclosure?.voice?.provider)throw new Error('Privacy permissions were not confirmed for this account.');
 return value;
}

function permission(t,{name,label,title,provider,description,checked,busy}){
 return `<div class="as-permission-row"><div class="as-copy"><label for="as-permission-${name}">${title}</label><p class="as-provider">${esc(settingText(t,provider))}</p><p>${description}</p></div><label class="as-switch-control" for="as-permission-${name}"><input class="as-switch" id="as-permission-${name}" name="${name}" type="checkbox" role="switch" aria-label="${label}" ${checked?'checked':''} ${busy?'disabled':''}></label></div>`;
}

export function privacyMarkup({data,draft,loading=false,error='',busy=false,dirty=false,reviewRequired=false}={},t=translator('en')){
 const disclosure=data?.disclosure;
 return `${loading&&!data?`<div class="as-loading" role="status"><span></span><span></span>${t('prefs.loadingPrivacySettings')}</div>`:''}${error?`<p class="as-inline-error" role="alert">${esc(settingText(t,error))}</p>`:''}${disclosure?`
  ${reviewRequired?`<p class="as-review-notice" role="status">${t('prefs.reviewPrivacy')}</p>`:''}
  <form data-privacy-form data-disclosure-version="${esc(disclosure.version)}">
   <section class="as-group as-permissions" aria-label="${t('prefs.processingPermissions')}">
    ${permission(t,{name:'ai',label:t('prefs.allowAiProcessing'),title:t('prefs.aiReplies'),provider:disclosure.ai.provider,description:(disclosure.ai.image_tools?t('prefs.aiImageScope'):t('prefs.aiTextScope'))+(data.agent_defaults?' '+t('prefs.agentDefaults'):''),checked:draft?.ai??data.ai_processing,busy:busy||loading})}
    ${disclosure.ai.chat_models?.length?`<div class="as-permission-row"><div class="as-copy"><label for="as-chat-model">${t('prefs.chatModel')}</label><p>${t('prefs.modelScope')}</p>
     <select id="as-chat-model" name="chat_model" ${busy||loading?'disabled':''}>${disclosure.ai.chat_models.map(m=>`<option value="${esc(m.id)}" ${m.id===(draft?.model??data.chat_model)?'selected':''}>${esc(m.label)}</option>`).join('')}</select></div></div>`:''}
    ${permission(t,{name:'voice',label:t('prefs.allowAudioTranscription'),title:t('prefs.audioTranscription'),provider:disclosure.voice.provider,description:t('prefs.voiceScope'),checked:draft?.voice??data.voice_transcription,busy:busy||loading})}
   </section>
   <p class="as-scope-note">${t('prefs.providerTerms')}</p>
   <details class="as-disclosure" data-settings-disclosure="processing"><summary>${t('prefs.howYourDataIsUsed')}</summary><div><h3>${t('prefs.aiReplies')} · ${esc(settingText(t,disclosure.ai.provider))}</h3><p>${esc(disclosureText(t,disclosure.ai.description))}</p><h3>${t('prefs.audioTranscription')} · ${esc(settingText(t,disclosure.voice.provider))}</h3><p>${esc(settingText(t,disclosure.voice.description))}</p><p>${esc(settingText(t,disclosure.terms))}</p></div></details>
   <div class="as-save-bar"><span data-privacy-dirty>${dirty?t('prefs.unsavedChanges'):t('prefs.changesApplyToThisAccount')}</span><button class="as-primary" type="submit" ${busy||loading||!dirty?'disabled':''}>${busy?t('prefs.saving'):t('prefs.savePermissions')}</button></div>
  </form>`:!loading?`<div class="as-empty"><p>${t('prefs.privacyUnavailable')}</p><button type="button" data-privacy-refresh>${t('prefs.retryPrivacySettings')}</button></div>`:''}
  <footer class="as-help-links"><a href="https://tormie.com/app-privacy/" target="_blank" rel="noopener noreferrer">${t('prefs.privacyPolicy')}<span aria-hidden="true"> ↗</span></a><a href="https://tormie.com/support/" target="_blank" rel="noopener noreferrer">${t('prefs.contactSupport')}<span aria-hidden="true"> ↗</span></a></footer>`;
}

export function accountDeletionMarkup({busy=false,error=''}={},t=translator('en')){
 return `<dialog class="as-delete-dialog" data-account-delete-dialog aria-labelledby="as-delete-title" aria-describedby="as-delete-description">
  <div class="as-delete-heading"><span class="as-delete-mark" aria-hidden="true">!</span><h3 id="as-delete-title">${t('prefs.deleteYourAccount')}</h3></div>
  <p id="as-delete-description">${t('prefs.deletionImpact')}</p>
  <p class="as-note">${t('prefs.deletionBackups')}<a href="https://tormie.com/app-privacy/" target="_blank" rel="noopener noreferrer">${t('prefs.privacyPolicy')}</a>.</p>
  ${error?`<p class="as-inline-error" role="alert">${esc(settingText(t,error))}</p>`:''}
  <form data-account-delete-form><label class="as-field" for="as-delete-confirmation">${t('prefs.typeDeleteToConfirm')}<input id="as-delete-confirmation" name="confirmation" autocomplete="off" spellcheck="false" pattern="DELETE" required ${busy?'disabled':''}></label><div class="as-form-actions"><button type="button" id="as-delete-cancel" data-account-delete-cancel ${busy?'disabled':''}>${t('prefs.cancel')}</button><button type="submit" class="as-destructive" data-account-delete-submit disabled>${busy?t('prefs.deleting'):t('prefs.deleteAccount')}</button></div></form>
 </dialog>`;
}
