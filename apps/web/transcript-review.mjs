import {spokenParagraphs} from './record-text-layer.mjs';

// A saved assistant turn owns the decision. Opening history only reads the
// proposal, even if a later edit invalidated it or the model was unavailable.
export function reviewTranscript({view,action,current,request,onRecord,refresh,reveal}) {
  const {record_id,job_id}=action;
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
    busy(decision?'Saving…':command==='inspect'?'Loading suggestion…':'Checking your latest edits…');
    try{
      const result=await request(path,{method:'POST',idempotencyKey:key,body:{action:command,job_id,proposal_id:proposalID}});
      if(!current())return;
      if(result.record?.id===record_id)onRecord(result.record);
      if(decision){
        busy(result.applied?'Transcript updated.':'Saved transcript kept.');
        void refresh();
        return;
      }
      const proposal=result.proposal;
      if(!proposal){
        busy('The saved text changed or the check didn’t finish.');
        button('Check latest edits',()=>submit('prepare'));
      }else if(proposal.unchanged){
        busy('Your saved transcript already matches.');
      }else{
        busy('');
        preview.textContent=spokenParagraphs(proposal.text,{edited:true});
        preview.tabIndex=0;
        button('Accept',()=>submit('apply',proposal.id));
      }
      button(proposal?.unchanged?'Done':'Keep current',()=>submit('keep'));
      reveal();
    }catch(error){
      if(!current())return;
      if(error.code==='version_conflict')return submit('prepare');
      if(error.code==='review_unavailable'){
        busy('This review has ended.');
        void refresh();
        return;
      }
      busy(error.code==='ai_consent_required'?'Enable AI processing in Settings to check your edits.':
        'Couldn’t confirm the result. Your recording is safe.');
      button('Try again',()=>submit(command,proposalID,key));
      if(!decision)button('Keep current',()=>submit('keep'));
    }
  }
  void submit('inspect');
}
