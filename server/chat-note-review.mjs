import {fail,sha} from './store.mjs';

export const NOTE_REVIEW_CONNECTION='tormie-note-review';
export const noteReviewTool={type:'function',function:{name:'tormie_create_note',
  description:'Offer a new text note only when the person asks to create a note. Supply the entire draft. The person can edit, save or cancel it. A draft has not been saved. Only the confirmed result means a note exists.',
  parameters:{type:'object',properties:{text:{type:'string',maxLength:16384}},required:['text'],additionalProperties:false}}};
export const noteReviewSchema=sha(JSON.stringify(noteReviewTool.function));

function noteText(text){
  if(typeof text!=='string'||!text.trim()||Buffer.byteLength(text)>16384)fail(400,'invalid_note_draft','Use nonempty note text up to 16 KiB.');
  return text;
}
export function proposedNote(args){
  if(Object.keys(args).length!==1)fail(400,'invalid_note_draft','Use the complete proposed note text.');
  return {text:noteText(args.text)};
}
export function reviewedNote(confirmation){
  if(confirmation?.type!=='note_create'||Object.keys(confirmation).length!==2)
    fail(400,'note_review_required','Review the exact note text before saving.');
  return noteText(confirmation.text);
}
