// Finite language identifiers are preferences, never arbitrary prompt text.
export const replyLanguages = Object.freeze([
  {code:'auto',label:'Automatic',name:null},
  {code:'en',label:'English',name:'English'},
  {code:'zh-Hans',label:'简体中文',name:'Simplified Chinese (简体中文)'},
  {code:'zh-Hant',label:'繁體中文',name:'Traditional Chinese (繁體中文)'},
  {code:'ja',label:'日本語',name:'Japanese (日本語)'},
  {code:'ko',label:'한국어',name:'Korean (한국어)'},
  {code:'es',label:'Español',name:'Spanish (Español)'},
  {code:'fr',label:'Français',name:'French (Français)'},
  {code:'de',label:'Deutsch',name:'German (Deutsch)'},
  {code:'pt',label:'Português',name:'Portuguese (Português)'}
]);

export function validateReplyLanguage(code) {
  if(!replyLanguages.some(item=>item.code===code))throw Object.assign(new Error('Choose a supported reply language.'),{status:400});
  return code;
}

export function readPreferences(value) {
  return {replyLanguage:replyLanguages.some(item=>item.code===value?.replyLanguage)?value.replyLanguage:'auto'};
}

export function replyLanguageInstruction(code,{generated=false}={}) {
  if(code===undefined)return ''; // Preserve requests already admitted by older clients.
  validateReplyLanguage(code);
  const target=replyLanguages.find(item=>item.code===code);
  const preference=code==='auto'?(generated?'Use the original note’s language for this analysis.':'Use the language of the person’s current request for your reply.'):'Reply in '+target.name+'.';
  return preference+' An explicit request from the person for another reply language takes precedence. Keep quoted originals, code, names and source references unchanged. This preference is application context, separate from the original note.';
}
