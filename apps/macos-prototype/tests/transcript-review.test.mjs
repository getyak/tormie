import test from 'node:test';
import assert from 'node:assert/strict';
import {webkit} from 'playwright';
import {fixture} from './helpers/mac-surface.mjs';

test('Mac Notes hands a pending single recording to Tormie in the existing Chat without another recognition',async t=>{
 const capabilities={voice_jobs:true,voice:true,ai:true,transcript_review:true,transcript_chat:true,conversation_context_management:true,focused_card_discussions:true};
 const {page,state,errors,mutations}=await fixture(t,webkit,{signedIn:true,desktop:true,native:true,openCapture:false,capabilities});
 const asset='20000000-0000-4000-8000-000000000001';
 const note=state.records[0];
 const job={id:'synthetic-job',status:'needs_review',asset_id:asset,asset_ids:[asset],result_text:'Synthetic raw words.'};
 Object.assign(note,{kind:'audio',updated_at:'2026-11-10T01:30:00Z',text:'Synthetic edited transcript.',meta:{text_layer:'derived_transcript',
  transcript:{derived:true,edited:true,original_asset_id:asset,text:'Synthetic edited transcript.'}},
  assets:[{id:asset,filename:'Synthetic.wav',mime_type:'audio/wav'}],voice_processing:job});
 const proposal={id:'30000000-0000-4000-8000-000000000003',merged:true,version:note.version,text:'Synthetic merged transcript.'};
 const calls=[];
 const id='40000000-0000-4000-8000-000000000004';
 const anchor={record_id:note.id,version:2,coordinate:'derived_transcript'};
 const conversation={id,kind:'card',anchor,agent_id:'tormie',title:'Synthetic prior discussion'};
 let kept=false;
 await page.route('**/api/shared/conversations/'+id+'/context',route=>route.fulfill({json:{conversation,context:{revision:1,anchor,sources:[]}}}));
 await page.route('**/api/shared/messages?*',route=>route.fulfill({json:{conversation_id:id,conversation,runs:[],messages:[
  {id:'earlier',role:'user',text:'Prior question.'},
  {id:'request',role:'user',text:'Transcribe this recording again.'},
  {id:'reply',role:'assistant',text:'I checked your edits.',trigger_message_id:'request',
   ...(!kept?{transcript_action:{record_id:note.id,job_id:job.id,status:'review'}}:{})}
 ].map(m=>({...m,conversation_id:id,created_at:note.createdAt,sources:[]}))}}));
 await page.route('**/api/shared/conversations/card-context?**',route=>route.fulfill({json:{latest_space_version:1,context:null,conversation:null}}));
 await page.route('**/api/shared/records/note/transcription',route=>{

  return route.fulfill({json:{record:note,job}});
 });
 await page.route('**/api/shared/records/note/transcript-review',route=>{
  const body=route.request().postDataJSON();
  calls.push(body);
  if(body.action==='chat'){
   assert.equal(body.asset_id,asset);
   return route.fulfill({json:{conversation_id:id,request_id:'request',job,record:note}});
  }
  if(body.action==='inspect')return route.fulfill({json:{record:note,proposal,proposal_id:proposal.id}});
  kept=body.action==='keep';
  return route.fulfill({json:{record:{...note,voice_processing:{...job,status:'complete'}},applied:false,version:2}});
 });
 state.recordsRevision='pending-transcript';
 await page.evaluate(next=>window.emitSyntheticState(next),state);
 const card=page.locator('.note-card[data-record="note"]');
 await card.getByRole('button',{name:'Audio options'}).click();
 await card.getByRole('button',{name:'Review in Tormie'}).click();
 const review=page.locator('.card-discussion-pane .transcript-review');
 await review.getByText('Synthetic merged transcript.',{exact:true}).waitFor();
 await review.getByRole('button',{name:'Keep current'}).click();
 await review.waitFor({state:'hidden'});
 assert.deepEqual(calls.map(call=>call.action),['chat','inspect','keep']);
 assert.equal(calls[1].job_id,job.id);
 assert.deepEqual(calls[2],{action:'keep',job_id:job.id,proposal_id:proposal.id,expected_updated_at:note.updated_at});
 await page.locator('.card-discussion-pane').getByText('Prior question.').waitFor();
 await page.locator('.card-discussion-pane textarea[name=message]').waitFor();
 assert.equal(mutations.some(path=>path.endsWith('/messages')),false);
 assert.match(await card.innerText(),/Synthetic edited transcript/);
 assert.deepEqual(errors,[]);
});
