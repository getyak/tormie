import {activeTranslator} from './interface-language.mjs';
import {escapeHTML as esc} from './api.mjs';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Shared contract for editable conversation cards. A card module owns its
// domain fields and controls; the review shell, keyboard convention, status
// line, revision queue and update hook come from here so a new tool inherits
// the same interaction without copying per-card glue.
export const copyCard=value=>JSON.parse(JSON.stringify(value));
export const sameCard=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export const isCardId=value=>typeof value==='string'&&UUID.test(value);
export const cardText=(key,args={})=>activeTranslator()(key,args);

export function createCardRoot(className){
  const root=document.createElement('section');
  root.className=className;
  root.tabIndex=-1;
  return root;
}

// Escape leaves an inline editor only where the domain allows cancelling an
// edit; Cmd/Ctrl+Enter saves. Both stop propagation before the conversation
// handles keys, matching every editable card.
export function bindCardKeys(root,{busy=()=>false,canEscape=()=>false,escape,canSave=()=>false,save}={}){
  root.addEventListener('keydown',event=>{
    if(event.isComposing)return;
    if(event.key==='Escape'){
      if(!canEscape())return;
      event.preventDefault();event.stopPropagation();
      if(busy())return;
      escape?.();
      return;
    }
    if(event.key!=='Enter'||!(event.metaKey||event.ctrlKey)||busy()||!canSave())return;
    event.preventDefault();event.stopPropagation();
    save?.();
  });
}

export function bindCardSubmit(root,formSelector,saveSelector){
  root.addEventListener('submit',event=>{
    if(!event.target.matches?.(formSelector))return;
    event.preventDefault();
    root.querySelector(saveSelector)?.click();
  });
}

export function cardStatusMarkup(className,note='',noteError=false){
  return `<p${className?' class="'+className+'"':''} data-card-status role="status" aria-live="polite"${note?' data-error="'+(noteError?'true':'false')+'"':''}>${esc(note)}</p>`;
}

export function setCardStatus(root,selector,note='',noteError=false){
  const status=root.querySelector(selector);
  if(!status)return null;
  status.textContent=note;
  if(noteError)status.dataset.error='true';else delete status.dataset.error;
  return status;
}

export function cardErrorMessage(error,{conflictKey,conflictCodes=[],fallbackKey='contact.error',conflictStatus=409}={}){
  if(conflictKey&&(error?.status===conflictStatus||conflictCodes.includes(error?.code)))return cardText(conflictKey);
  return error?.message||cardText(fallbackKey);
}

// A mounted card survives background conversation refreshes. While the owner is
// busy, editing or resolving a conflict, hold the newest card revision until
// they leave that state; otherwise apply newer card data directly.
export function createCardUpdater({current,busy=()=>false,locked=()=>false,versionOf=()=>0,monotonic=false,same=sameCard,apply}){
  let queued=null;
  return {
    update(next){
      if(!next||next.id!==current().id)return;
      if(busy()||locked()){
        if(!queued||Number(versionOf(next)||0)>=Number(versionOf(queued)||0))queued=copyCard(next);
        return;
      }
      if(monotonic&&Number(versionOf(next)||0)<Number(versionOf(current())||0))return;
      if(same(current(),next))return;
      apply(copyCard(next));
    },
    queued(){return queued;},
    takeQueued(){const next=queued;queued=null;return next;},
    clearQueued(){queued=null;}
  };
}
