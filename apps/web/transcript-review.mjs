import {derivedRecordBody,spokenParagraphs} from './record-text-layer.mjs';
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
    preview.removeAttribute('tabindex');
    preview.scrollTop=0;
    actions.replaceChildren();
  }
  let observed, inspectedID;
  async function submit(command,proposalID,key=crypto.randomUUID(),stamp=observed){
    const decision=command==='apply'||command==='keep';
    busy(decision?t('notes.saving'):command==='inspect'?t('transcript.loadingSuggestion'):t('transcript.checkingEdits'));
    try{
      const result=await request(path,{method:'POST',idempotencyKey:key,body:{action:command,job_id,proposal_id:proposalID,
        ...(stamp && ['keep','prepare'].includes(command)?{expected_updated_at:stamp}:{})}});
      if(!current())return;
      if(command==='inspect'){
        if(result.record?.id!==record_id)throw new Error(t('transcript.unconfirmed'));
        observed=result.record?.updated_at;
        inspectedID=result.proposal_id;
      }
      if(result.record?.id===record_id)onRecord(result.record);
      if(decision){
        busy(result.applied?t('transcript.updated'):t('transcript.kept'));
        void refresh();
        return;
      }
      const proposal=result.proposal;
      if(proposal?.id)inspectedID=proposal.id;
      if(!proposal){
        const record=result.record;
        const words=record?.id===record_id && (derivedRecordBody(record)?record.text:record.meta?.transcript?.text);
        busy(t(words?'transcript.latestSaved':'transcript.changedOrCheckFailed'));
        if(words){
          preview.textContent=spokenParagraphs(words,{edited:true});
          preview.tabIndex=0;
        }
        button(t('transcript.checkLatestEdits'),()=>submit('prepare'));
      }else if(proposal.unchanged){
        busy(t('transcript.alreadyMatches'));
      }else{
        busy('');
        preview.textContent=spokenParagraphs(proposal.text,{edited:true});
        preview.tabIndex=0;
        button(t('transcript.accept'),()=>submit('apply',proposal.id));
      }
      button(proposal?.unchanged?t('ios.done'):t('transcript.keepCurrent'),()=>submit('keep',inspectedID));
      reveal();
    }catch(error){
      if(!current())return;
      if(error.code==='version_conflict'||error.code==='voice_source_changed'){
        // Inspect once. Only an explicit action can send the newer version
        // for comparison. A repeated conflict never starts a request loop.
        if(command!=='inspect')return submit('inspect');
        busy(t('transcript.changedOrCheckFailed'));
        button(t('transcript.checkLatestEdits'),()=>submit('inspect'));
        reveal();
        return;
      }
      if(error.code==='review_unavailable'){
        busy(t('transcript.ended'));
        void refresh();
        return;
      }
      busy(error.code==='ai_consent_required'?t('transcript.aiConsent'):
        t('transcript.unconfirmed'));
      button(t('auth.retry'),()=>submit(command,proposalID,key,stamp));
      if(!decision&&command!=='inspect')button(t('transcript.keepCurrent'),()=>submit('keep',inspectedID));
    }
  }
  void submit('inspect');
}
