import MarkdownIt from 'markdown-it';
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

// This tool can only draft a change to the discussion anchor. It accepts no
// account, note ID, version or approval from the model.
export const editNoteTool={type:'function',function:{
  name:'tormie_edit_note',
  description:'When the person asks you to add to or edit this note, propose the change here for review. Only the current user request can authorize a proposal. Preserve the original Markdown, spacing, list markers, links, code fences and language unless asked to change them. For a parallel version use append with only the new content. If the body is a fenced block, send its contents without fences and the service will wrap the new block to match. Use replace for one unique literal passage or rewrite for a full revision. Each proposal starts from the original and supersedes the previous proposal in this turn. After pending_review, briefly describe the change. The chat displays the diff and apply button. Do not repeat the draft or explain the controls. Never say it is saved.',
  parameters:{type:'object',properties:{
    action:{type:'string',enum:['append','replace','rewrite']},
    text:{type:'string',description:'Exact Markdown to insert. Empty only to remove a passage.'},
    append_style:{type:'string',enum:['match','verbatim'],description:'Append only. Default match. Choose verbatim only if the user requests different formatting, for example plain text outside the original block.'},
    before:{type:'string',description:'For replace only, exact unique text to replace.'}
  },required:['action','text'],additionalProperties:false}
}};

const markdown=new MarkdownIt({html:false});
// A title followed by a fenced body is common for pasted profiles. Do not
// infer a whole-note style from a code example in a longer document.
function bodyFence(text){
  if(!/^(?: {0,3})(?:`{3,}|~{3,})/m.test(text))return;
  const tokens=markdown.parse(text,{});
  const block=tokens.at(-1);
  if(block?.type!=='fence'||block.level!==0)return;
  if(tokens.length!==1 && !(tokens.length===4 && tokens[1].type==='inline' &&
      tokens[1].map[1]-tokens[1].map[0]===1))return;
  const lines=text.split(/\r?\n/);
  const [start,end]=block.map;
  const closing=lines[end-1]?.trim();
  if(end<=start+1 || !closing?.startsWith(block.markup) || [...closing].some(c=>c!==block.markup[0]))return;
  return {open:lines[start],close:lines[end-1],marker:block.markup};
}

function appendText(original,text,style){
  const newline=original.includes('\r\n')?'\r\n':'\n';
  const gap=original.endsWith(newline+newline)?'':original.endsWith(newline)?newline:newline+newline;
  let addition=style==='verbatim'?text:text.replace(/^(?:[ \t]*\r?\n)+/,'');
  const fence=style==='verbatim'?null:bodyFence(original);
  if(fence && !markdown.parse(addition,{}).some(token=>token.type==='fence')){
    // A delimiter in literal content must never close the new block early.
    const {open,close,marker}=fence;
    if(!addition.split(/\r?\n/).some(line=>line.trimStart().startsWith(marker)))
      addition=open+newline+addition+(addition.endsWith('\n')?'':newline)+close;
  }
  return original+gap+addition;
}

export function draftCardEdit(store,user,source,args,complete){
  const reject=reason=>({status:'not_applied',saved:false,reason});
  const {record_id,version,coordinate,source_hash,quote}=source;
  const current=store.getCurrentRecord(user,record_id);
  if(current.version!==version)return reject('The note changed. Reopen it before drafting an update.');
  if(!complete || coordinate!=='original_text' || current.text!==quote)
    return reject('This turn does not contain the full original. Request the complete written note.');
  const {action,text,before}=args;
  if(typeof text!=='string'||!text.isWellFormed()||Object.keys(args).some(key=>!['action','text','before','append_style'].includes(key))||
      (args.append_style!==undefined && (action!=='append'||!['match','verbatim'].includes(args.append_style)))||
      (action!=='replace' && (before!==undefined||!text.trim())))return reject('Check the action and text.');
  let next;
  if(action==='append'){
    next=appendText(quote,text,args.append_style);
  }else if(action==='replace'){
    if(typeof before!=='string'||!before||!before.isWellFormed()||!quote.includes(before)||quote.indexOf(before)!==quote.lastIndexOf(before))
      return reject('Provide one exact, unique passage in before.');
    next=quote.replace(before,()=>text);
  }else if(action==='rewrite')next=text;
  else return reject('Choose append, replace or rewrite.');
  if(!next.trim()||next===quote)return reject('The proposed note is empty or unchanged.');
  if(Buffer.byteLength(next)>1024*1024)return reject('The revised note exceeds 1 MiB.');
  return {target:{record_id,version,coordinate,source_hash,quote_bytes:Buffer.byteLength(quote)},text:next};
}
