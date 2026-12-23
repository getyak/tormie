import catalog from './interface-catalog.mjs';
import {workspaceIdentity} from './workspace-drafts.mjs';

export const languages=Object.freeze({en:'English','zh-Hans':'简体中文','zh-Hant':'繁體中文',ja:'日本語'});
const codes=Object.keys(languages);

export function resolveLanguage(choice,candidates=globalThis.navigator?.languages||[]){
 if(codes.includes(choice))return choice;
 for(const tag of candidates){
  if(typeof tag!=='string')continue;
  let locale;
  try{locale=new Intl.Locale(tag);}catch{continue;}
  const {language,script,region}=locale;
  if(language==='en'||language==='ja')return language;
  if(language!=='zh')continue;
  if(script&&script!=='Hant'&&script!=='Hans')continue;
  return script?'zh-'+script:['TW','HK','MO'].includes(region)?'zh-Hant':'zh-Hans';
 }
 return 'en';
}

export function languageKey(value){
 const identity=workspaceIdentity(value);
 return identity&&'tormie.interface.v1.'+JSON.stringify([identity.origin,identity.userId,identity.workspaceKey]);
}

export function coarsePointer(){
 return typeof matchMedia==='function'&&matchMedia('(pointer: coarse)').matches;
}

export function presentation(identity){
 const key=languageKey(identity);
 let choice='system';
 try{
  const stored=key&&localStorage.getItem(key);
  if(codes.includes(stored))choice=stored;
 }catch{/* Unavailable storage still permits system language. */}
 const lang=resolveLanguage(choice);
 return {choice,lang,t:translator(lang)};
}

export function translator(lang){
 const column=codes.indexOf(lang);
 return (key,args={})=>{
  const text=catalog[key]?.[column];
  if(!text)throw Error('Unknown interface message: '+key);
  return text.replace(/\{([a-zA-Z]+)\}/g,(_,name)=>{
   if(!Object.hasOwn(args,name))throw Error('Missing argument: '+name);
   return String(args[name]);
  });
 };
}

export function documentLanguage(doc=globalThis.document){
 const lang=doc?.documentElement?.lang;
 return codes.includes(lang)?lang:'en';
}

export function activeTranslator(doc=globalThis.document){
 return translator(documentLanguage(doc));
}

export function saveLanguage(identity,choice){
 const key=languageKey(identity);
 if(!key||!(choice==='system'||codes.includes(choice)))throw Error('Invalid language preference');
 localStorage.setItem(key,choice);
 document.documentElement.lang=presentation(identity).lang;
 window.dispatchEvent(new Event('tormie-interface-change'));
}

// Update icon buttons and sections whose accessible label is a catalog key.
export function updateInterfaceLabels(root,t){
 for(const element of root.querySelectorAll('[data-interface-label]')){
  const key=element.getAttribute('data-interface-label');
  if(!key||!catalog[key])continue;
  const text=t(key);
  element.setAttribute('aria-label',text);
  if(element.hasAttribute('title'))element.title=element.getAttribute('data-interface-title')?t(element.getAttribute('data-interface-title')):text;
 }
}
// Bind only known product controls. Never scan text, editor descendants or note content.
export function mountLanguage(root,host,current,signal,refreshCapture){
 const identity=host.getIdentity(),key=languageKey(identity);
 let composing=false,pending=false;
 const update=()=>{
  if(!current())return;
  if(composing){pending=true;return;}
  pending=false;
  const {lang,t}=presentation(identity);
  root.lang=lang;
  document.documentElement.lang=lang;
  function control(selector,id,child){
   const node=root.querySelector(selector);
   if(!node)return;
   const text=t(id);
   if(child)node.querySelector(child).textContent=text;
   if(node.hasAttribute('aria-label'))node.setAttribute('aria-label',text);
   if(node.hasAttribute('title'))node.title=text;
  }
  for(const route of ['notes','conversation','calendar-page','library','tags','plugins','capture','drafts','references','agent','places','spaces','settings','trash','local','local-notes','recovery'])
  {
   const label=route==='calendar-page'?'nav.calendar':route==='recovery'?'prefs.dataOnThisDevice':'nav.'+route;
   control('[data-sidebar-item="'+route+'"]',label,':scope > span');
   control('[data-more-route="'+route+'"]',label,':scope > span');
   control('[data-pin="'+route+'"]',label);
  }
  for(const node of root.querySelectorAll('[data-sidebar-item="recovery"],[data-more-route="recovery"]')){
   const count=node.dataset.recoveryCount;
   if(count&&count!=='0')node.querySelector(':scope > span').textContent=t('nav.localWaiting',{count});
  }
  control('[data-pin="calendar"]','calendar.title','span');
  for(const [selector,id] of [['[data-sidebar-heading]','nav.visibility'],['[data-reset-sidebar]','nav.reset']]){
   const node=root.querySelector(selector);
   if(node)node.textContent=t(id);
  }
  control('#sidebar-more-toggle','nav.more','span');
  control('#desktop-more-menu','nav.more');
  control('[data-web-support]','nav.support','span');
  const account=root.querySelector('#accountButton');
  if(account?.hasAttribute('aria-label'))account.setAttribute('aria-label',t('nav.open'));
  const hidden=account?.querySelector('.sr-only');
  if(hidden)hidden.textContent=t('nav.open');
  for(const element of root.querySelectorAll('[data-interface]')){
   const key=element.getAttribute('data-interface');
   if(!key||!catalog[key])continue;
   const text=t(key);
   element.textContent=text;
   if(element.hasAttribute('title'))element.title=text;
  }
  updateInterfaceLabels(root,t);
  control('[data-writing-ai]','notes.ask','span');
  const search=root.querySelector('.desktop-notes-search input');
  if(search){
   const touch=coarsePointer(),mac=host.source==='macos';
   search.setAttribute('aria-label',t('notes.search'));
   search.title=t('notes.search')+(touch?'':mac?' (⌘K / ⌘F)':' (⌘K)');
   if(mac||touch)search.placeholder=t('notes.placeholder');
  }
  control('[data-clear-search]','notes.clear');
  const toggle=root.querySelector('[data-note-filter-toggle]');
  if(toggle){
   const title=t('nav.notes');
   toggle.querySelector('.wordmark').textContent=title;
   toggle.setAttribute('aria-label',title+(lang==='en'?', filter notes':' · '+t('notes.filter')));
  }
  const panel=root.querySelector('.desktop-note-filters');
  if(panel){
   panel.setAttribute('aria-label',t('notes.filter'));
   for(const [selector,id] of Object.entries({
    '[data-all-notes]':'all','[data-clear-scope]':'clearTag','.desktop-note-order':'sort',
    '[value="newest"]':'newest','[value="oldest"]':'oldest','.desktop-note-order-hint':'pins',
    'legend':'date','label:has([name="start"])':'from','label:has([name="end"])':'to',
    '[data-clear-date]':'clearDate','[type="submit"]':'apply','.desktop-reply-setting':'showReplies'
   })){
    const node=panel.querySelector(selector)?.firstChild;
    if(node?.nodeType===3)node.data=t('notes.'+id);
   }
   panel.querySelector('.desktop-note-order select')?.setAttribute('aria-label',t('notes.noteOrder'));
  }
  refreshCapture(t);
 };
 const options={signal};
 root.addEventListener('compositionstart',()=>{composing=true;},options);
 root.addEventListener('compositionend',()=>{composing=false;if(pending)queueMicrotask(update);},options);
 window.addEventListener('languagechange',update,options);
 window.addEventListener('tormie-interface-change',update,options);
 window.addEventListener('storage',event=>{if(event.key===key||event.key===null)update();},options);
 const prior=root.getAttribute('lang'),priorDocumentLang=document.documentElement.getAttribute('lang');
 signal.addEventListener('abort',()=>{if(prior===null)root.removeAttribute('lang');else root.lang=prior;if(priorDocumentLang===null)document.documentElement.removeAttribute('lang');else document.documentElement.lang=priorDocumentLang;},{once:true});
 update();
}

// Match independently supplied service and device labels exactly.
const settingKeys=new Map(Object.entries(catalog).filter(([key])=>key.startsWith('prefs.')).map(([key,row])=>[row[0],key]));
export function settingText(t,value){
 const key=settingKeys.get(value);
 return key&&!value.includes('{')?t(key):value;
}
