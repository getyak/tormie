// The UI and admission parser share one owning implementation.
let shared;
if(typeof window!=='undefined')shared=await import('/desktop-mentions.mjs');
else {try{shared=await import('./desktop-mentions.mjs');}catch(error){if(error.code!=='ERR_MODULE_NOT_FOUND')throw error;shared=await import('../../web/desktop-mentions.mjs');}}
export const {validateMentionEnvelope,findMentionQuery,reconcileMentions,selectMention,removeMentionRecipient,agentIdentityMarkup,recipientStripMarkup,mentionPickerMarkup,changeRecipientSelection}=shared;
