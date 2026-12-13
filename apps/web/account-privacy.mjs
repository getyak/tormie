import {escapeHTML as esc} from './api.mjs';

export function validatePrivacy(value,owner){
 if(value?.user_id!==owner||typeof value.ai_processing!=='boolean'||typeof value.voice_transcription!=='boolean'||!value.disclosure?.version||!value.disclosure?.ai?.provider||!value.disclosure?.voice?.provider)throw new Error('Privacy permissions were not confirmed for this account.');
 return value;
}

function permission({name,label,title,provider,description,checked,busy}){
 return `<div class="as-permission-row"><div class="as-copy"><label for="as-permission-${name}">${title}</label><p class="as-provider">${esc(provider)}</p><p>${description}</p></div><label class="as-switch-control" for="as-permission-${name}"><input class="as-switch" id="as-permission-${name}" name="${name}" type="checkbox" role="switch" aria-label="${label}" ${checked?'checked':''} ${busy?'disabled':''}></label></div>`;
}

export function privacyMarkup({data,draft,loading=false,error='',busy=false,dirty=false,reviewRequired=false}={}){
 const disclosure=data?.disclosure;
 return `${loading&&!data?'<div class="as-loading" role="status"><span></span><span></span>Loading privacy settings…</div>':''}${error?`<p class="as-inline-error" role="alert">${esc(error)}</p>`:''}${disclosure?`
  ${reviewRequired?'<p class="as-review-notice" role="status">Privacy information changed. Review the updated details before saving.</p>':''}
  <form data-privacy-form data-disclosure-version="${esc(disclosure.version)}">
   <section class="as-group as-permissions" aria-label="Processing permissions">
    ${permission({name:'ai',label:'Allow AI processing',title:'AI replies',provider:disclosure.ai.provider,description:disclosure.ai.image_tools?'Your message and selected sources. The Agent can inspect photos in this note and current attachments as needed.':'Your message, conversation context, selected sources and chosen images.',checked:draft?.ai??data.ai_processing,busy:busy||loading})}
    ${disclosure.ai.chat_models?.length?`<div class="as-permission-row"><div class="as-copy"><label for="as-chat-model">Chat model</label><p>Applies to chat and note insights on all devices. Switching stops active replies. Other AI features use DeepSeek.</p>
     <select id="as-chat-model" name="chat_model" ${busy||loading?'disabled':''}>${disclosure.ai.chat_models.map(m=>`<option value="${esc(m.id)}" ${m.id===(draft?.model??data.chat_model)?'selected':''}>${esc(m.label)}</option>`).join('')}</select></div></div>`:''}
    ${permission({name:'voice',label:'Allow audio transcription',title:'Audio transcription',provider:disclosure.voice.provider,description:'Selected audio for transcription or live captions. Your original audio is kept.',checked:draft?.voice??data.voice_transcription,busy:busy||loading})}
   </section>
   <p class="as-scope-note">Runs only when requested. Mac Agents use their own provider. Provider retention terms apply.</p>
   <details class="as-disclosure" data-settings-disclosure="processing"><summary>How your data is used</summary><div><h3>AI replies · ${esc(disclosure.ai.provider)}</h3><p>${esc(disclosure.ai.description)}</p><h3>Audio transcription · ${esc(disclosure.voice.provider)}</h3><p>${esc(disclosure.voice.description)}</p><p>${esc(disclosure.terms)}</p></div></details>
   <div class="as-save-bar"><span data-privacy-dirty>${dirty?'Unsaved changes':'Changes apply to this account.'}</span><button class="as-primary" type="submit" ${busy||loading||!dirty?'disabled':''}>${busy?'Saving…':'Save permissions'}</button></div>
  </form>`:!loading?'<div class="as-empty"><p>Privacy settings are unavailable right now.</p><button type="button" data-privacy-refresh>Retry privacy settings</button></div>':''}
  <footer class="as-help-links"><a href="https://tormie.com/app-privacy/" target="_blank" rel="noopener noreferrer">Privacy policy<span aria-hidden="true"> ↗</span></a><a href="https://tormie.com/support/" target="_blank" rel="noopener noreferrer">Contact support<span aria-hidden="true"> ↗</span></a></footer>`;
}

export function accountDeletionMarkup({busy=false,error=''}={}){
 return `<dialog class="as-delete-dialog" data-account-delete-dialog aria-labelledby="as-delete-title" aria-describedby="as-delete-description">
  <div class="as-delete-heading"><span class="as-delete-mark" aria-hidden="true">!</span><h3 id="as-delete-title">Delete your account?</h3></div>
  <p id="as-delete-description">This permanently removes your account, notes, original media, conversations and connected-service credentials from the live service. All Tormie sessions and API tokens are revoked.</p>
  <p class="as-note">Active work must finish or be canceled first. New production backups expire within 30 days; older private preview archives are handled separately under the <a href="https://tormie.com/app-privacy/" target="_blank" rel="noopener noreferrer">privacy policy</a>.</p>
  ${error?`<p class="as-inline-error" role="alert">${esc(error)}</p>`:''}
  <form data-account-delete-form><label class="as-field" for="as-delete-confirmation">Type DELETE to confirm<input id="as-delete-confirmation" name="confirmation" autocomplete="off" spellcheck="false" pattern="DELETE" required ${busy?'disabled':''}></label><div class="as-form-actions"><button type="button" id="as-delete-cancel" data-account-delete-cancel ${busy?'disabled':''}>Cancel</button><button type="submit" class="as-destructive" data-account-delete-submit disabled>${busy?'Deleting…':'Delete account'}</button></div></form>
 </dialog>`;
}
