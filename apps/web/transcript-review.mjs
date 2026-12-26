import {spokenParagraphs} from './record-text-layer.mjs';
import {activeTranslator} from './interface-language.mjs';

// A saved assistant turn owns the decision. Opening history only reads the
// proposal, even if a later edit invalidated it or the model was unavailable.
export function reviewTranscript({view,action,current,request,onRecord,refresh,reveal}) {
  const t=activeTranslator(),{record_id,job_id}=action;
  const path='/records/'+encodeURIComponent(record_id)+'/transcript-review';
  const status=document.createElement('p'),preview=document.createElement('p'),actions=document.createElement('div');
  status.setAttribute('role','status');
  preview.className='transcript-preview';
  actions.className='transcript-review-actions';
  view.append(status,preview,actions);
  function button(label,run){
    const el=document.createElement('button');
    el.type='button';el.textContent=label;
    el.onclick=()=>{if(current())void run();};
    actions.append(el);
  }
  function busy(text){
    status.textContent=text;
    preview.textContent='';
    actions.replaceChildren();
  }
  async function submit(command,proposalID,key=crypto.randomUUID()){
    const decision=command==='apply'||command==='keep';
    busy(decision?t('notes.saving'):command==='inspect'?t('transcript.loadingSuggestion'):t('transcript.checkingEdits'));
    try{
      const result=await request(path,{method:'POST',idempotencyKey:key,body:{action:command,job_id,proposal_id:proposalID}});
      if(!current())return;
      if(result.record?.id===record_id)onRecord(result.record);
      if(decision){
        busy(result.applied?t('transcript.updated'):t('transcript.kept'));
        void refresh();
        return;
      }
      const proposal=result.proposal;
      if(!proposal){
        busy(t('transcript.changedOrCheckFailed'));
        button(t('transcript.checkLatestEdits'),()=>submit('prepare'));
      }else if(proposal.unchanged){
        busy(t('transcript.alreadyMatches'));
      }else{
        busy('');
        preview.textContent=spokenParagraphs(proposal.text,{edited:true});
        preview.tabIndex=0;
        button(t('transcript.accept'),()=>submit('apply',proposal.id));
      }
      button(proposal?.unchanged?t('ios.done'):t('transcript.keepCurrent'),()=>submit('keep'));
      reveal();
    }catch(error){
      if(!current())return;
      if(error.code==='version_conflict')return submit('prepare');
      if(error.code==='review_unavailable'){
        busy(t('transcript.ended'));
        void refresh();
        return;
      }
      busy(error.code==='ai_consent_required'?t('transcript.aiConsent'):
        t('transcript.unconfirmed'));
      button(t('auth.retry'),()=>submit(command,proposalID,key));
      if(!decision)button(t('transcript.keepCurrent'),()=>submit('keep'));
    }
  }
  void submit('inspect');
}
