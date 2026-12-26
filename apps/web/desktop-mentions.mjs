import {agentPortrait} from './agent-identity.mjs';
import {activeTranslator} from './interface-language.mjs';
const tr=(key,args={})=>activeTranslator()(key,args);
// Authored routing metadata is authority. Looking for @ in existing text never
// creates a recipient. This pure module is shared by editor and admission code.
const fail = key => { throw Object.assign(new Error(tr(key)), {status:400}); };
const empty = () => ({recipient_agent_ids:[],mentions:[],dispatch_mode:'none'});
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const word = char => !!char && /[\p{L}\p{N}_@.+-]/u.test(char);
const boundary = (text, offset) => !(offset > 0 && offset < text.length && /[\uD800-\uDBFF]/.test(text[offset-1]) && /[\uDC00-\uDFFF]/.test(text[offset]));

// Conservative Markdown exclusions. Unclosed fences/backticks stay excluded so
// an unfinished code fragment cannot accidentally become dispatch authority.
function protectedRanges(text) {
  const ranges=[]; let offset=0, fence=null, quote=false;
  for (const line of text.split(/(?<=\n)/)) {
    const match=line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (fence) {
      ranges.push([offset,offset+line.length]);
      if (match && match[1][0]===fence[0] && match[1].length>=fence.length && line.slice(match[0].length).trim()==='') fence=null;
    } else if(match) {fence=match[1];ranges.push([offset,offset+line.length]);}
    else if (/^ {0,3}>/.test(line)) {quote=true;ranges.push([offset,offset+line.length]);}
    else if(quote&&line.trim())ranges.push([offset,offset+line.length]);
    else if (/^(?: {4}|\t)/.test(line)) ranges.push([offset,offset+line.length]);
    if(!line.trim())quote=false;
    offset+=line.length;
  }
  for (const match of text.matchAll(/<(blockquote|code|pre)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi)) ranges.push([match.index,match.index+match[0].length]);
  for(let index=0;index<text.length;index++) {
    if(text[index]!=='`' || text[index-1]==='\\' || ranges.some(([start,end])=>index>=start&&index<end))continue;
    let count=1;while(text[index+count]==='`')count++;
    const marker='`'.repeat(count); let end=text.indexOf(marker,index+count);
    while(end>=0&&(text[end-1]==='`'||text[end+count]==='`'))end=text.indexOf(marker,end+count);
    ranges.push([index,end<0?text.length:end+count]);index=end<0?text.length:end+count-1;
  }
  return ranges;
}
function allowedRange(text,start,end) {
  if(word(text[start-1]) || text[start-1]==='\\' || word(text[end]))return false;
  return !protectedRanges(text).some(([from,to])=>start<to&&end>from);
}

export function validateMentionEnvelope(text, input = {}, ownedAgents = []) {
  if(typeof text!=='string' || !input || typeof input!=='object' || Array.isArray(input))fail('mention.invalidMessage');
  const ids=input.recipient_agent_ids ?? [], mentions=input.mentions ?? [];
  if(!Array.isArray(ids)||ids.length>16||!Array.isArray(mentions)||mentions.length>32)fail('mention.invalidRecipients');
  const owned=new Set(ownedAgents instanceof Map?ownedAgents.keys():ownedAgents instanceof Set?ownedAgents:[...ownedAgents].map(item=>typeof item==='string'?item:item.id));
  if(ids.some(id=>typeof id!=='string'||!owned.has(id))||new Set(ids).size!==ids.length)fail('mention.recipientUnavailable');
  const mode=input.dispatch_mode ?? (ids.length===0?'none':ids.length===1?'single':null);
  if((ids.length===0&&mode!=='none')||(ids.length===1&&mode!=='single')||(ids.length>1&&mode!=='separate'))fail('mention.askSeparatelyRequired');
  const normalized=mentions.map(mention=>{
    if(!mention||!ids.includes(mention.agent_id)||typeof mention.display!=='string'||!mention.display.trim()||mention.display.length>80||/[\r\n]/.test(mention.display))fail('mention.invalidSelection');
    const range=mention.range_utf16;
    if(!Array.isArray(range)||range.length!==2||range.some(value=>!Number.isSafeInteger(value))||range[0]<0||range[1]<=range[0]||range[1]>text.length||!boundary(text,range[0])||!boundary(text,range[1]))fail('mention.messageMismatch');
    if(text.slice(...range)!=='@'+mention.display||!allowedRange(text,...range))fail('mention.protectedText');
    return {agent_id:mention.agent_id,display:mention.display,range_utf16:[...range]};
  }).sort((a,b)=>a.range_utf16[0]-b.range_utf16[0]);
  if(normalized.some((mention,index)=>index>0&&mention.range_utf16[0]<normalized[index-1].range_utf16[1]))fail('mention.overlap');
  return {recipient_agent_ids:[...ids],mentions:normalized,dispatch_mode:mode};
}

// This returns a suggestion query, never a selected recipient. Call only for
// current trusted authored input; paste/drop/history/composition are excluded.
export function findMentionQuery(text, caret, {inputType='',isComposing=false} = {}) {
  if(isComposing||!['insertText','deleteContentBackward','deleteContentForward'].includes(inputType)||!Number.isInteger(caret)||caret<0||caret>text.length)return null;
  const match=text.slice(0,caret).match(/@([^\s@`<>]{0,80})$/u);
  if(!match)return null;
  const start=caret-match[0].length;
  if(!allowedRange(text,start,caret))return null;
  return {start,end:caret,query:match[1]};
}

export function reconcileMentions(previousText, text, input = empty()) {
  if(previousText===text)return {...input,recipient_agent_ids:[...(input.recipient_agent_ids||[])],mentions:(input.mentions||[]).map(item=>({...item,range_utf16:[...item.range_utf16]}))};
  let start=0;while(start<previousText.length&&start<text.length&&previousText[start]===text[start])start++;
  let oldEnd=previousText.length,newEnd=text.length;
  while(oldEnd>start&&newEnd>start&&previousText[oldEnd-1]===text[newEnd-1]){oldEnd--;newEnd--;}
  const shift=newEnd-oldEnd;
  const mentions=(input.mentions||[]).flatMap(item=>{
    const [from,to]=item.range_utf16;
    if(start<to&&oldEnd>from)return [];
    const range=oldEnd<=from?[from+shift,to+shift]:[from,to];
    return text.slice(...range)==='@'+item.display&&allowedRange(text,...range)?[{...item,range_utf16:range}]:[];
  });
  const lost=new Set((input.mentions||[]).filter(item=>!mentions.some(kept=>kept.agent_id===item.agent_id)).map(item=>item.agent_id));
  const ids=(input.recipient_agent_ids||[]).filter(id=>!lost.has(id));
  return {recipient_agent_ids:ids,mentions,dispatch_mode:ids.length===0?'none':ids.length===1?'single':input.dispatch_mode==='separate'?'separate':null};
}

export function selectMention(text, query, agent, input = empty()) {
  if(!query||text.slice(query.start,query.end)!=='@'+query.query||!allowedRange(text,query.start,query.end))fail('mention.typeAt');
  if(!agent?.id||!agent.name?.trim()||/[\r\n]/.test(agent.name))fail('mention.chooseAvailable');
  const token='@'+agent.name;
  const suffix=text.slice(query.end),consumed=/^[ \t]/.test(suffix)?1:0,replacement=token+' ';
  const nextText=text.slice(0,query.start)+replacement+suffix.slice(consumed);
  const next=reconcileMentions(text,nextText,input);
  const ids=(input.mentions||[]).length?next.recipient_agent_ids:[];
  if(!ids.includes(agent.id))ids.push(agent.id);
  return {text:nextText,recipient_agent_ids:ids,mentions:[...next.mentions,{agent_id:agent.id,display:agent.name,range_utf16:[query.start,query.start+token.length]}],dispatch_mode:ids.length===1?'single':null,caret:query.start+replacement.length,replacement,replace_end:query.end+consumed};
}
export function removeMentionRecipient(input, id) {
  const ids=(input.recipient_agent_ids||[]).filter(value=>value!==id);
  return {recipient_agent_ids:ids,mentions:(input.mentions||[]).filter(item=>item.agent_id!==id),dispatch_mode:ids.length===0?'none':ids.length===1?'single':input.dispatch_mode};
}


// Identity is decorative. Owned IDs and explicit selections remain the routing
// authority; a renamed contact keeps its tint without changing an old draft.
export function agentIdentityMarkup(agent = {}) {
  const key=String(agent.id||agent.kind||'agent');let value=2166136261;
  for(const point of key){value^=point.codePointAt(0);value=Math.imul(value,16777619);}
  const seed=value>>>0,tone=agent.kind==='tormie'?'sage':['sage','clay','ink','plum','sand'][seed%5];
  if(agent.kind==='tormie')return '<span class="agent-identity" data-tone="sage" data-kind="tormie" aria-hidden="true">'+agentPortrait(agent)+'</span>';
  const shapes=[
    'M12 4 28 3q9 0 9 10l-1 15q-1 9-10 9l-15-2q-8-1-8-10l1-12q0-7 8-9Z',
    'M10 6q9-7 19 0l6 7q7 11-3 20-10 8-22 1l-6-8q-5-10 6-20Z',
    'M15 3h10q6 0 8 6l4 12q2 7-5 11l-10 6q-7 3-12-5L4 23q-4-9 4-15Z',
    'M12 4h16q9 0 9 11v11q0 11-12 11H15Q3 37 3 25v-9q0-10 9-12Z',
    'M13 4q7-3 13 2l9 9q5 6 0 13l-8 8q-6 5-13 0l-9-8q-5-6-1-13Z'
  ];
  const shape=shapes[(seed>>>8)%shapes.length];
  // Separate parts of the stable ID choose visible paper folds and eye shapes,
  // so contacts sharing a tint/outline remain recognizable in the 32px rail.
  const folds=['m26 6 8 8-9-2Z','m8 8 7-3-4 10Z','m7 27 8 7-2-9Z','m26 33 8-7-9 2Z','m16 5 8 1-5 7Z'];
  const eyes=[
    '<rect x="13" y="15" width="4" height="8" rx="2"/><rect x="23" y="15" width="4" height="8" rx="2"/>',
    '<circle cx="15" cy="19" r="3"/><circle cx="25" cy="19" r="3"/>',
    '<rect x="12" y="17" width="6" height="4" rx="2"/><rect x="23" y="17" width="6" height="4" rx="2"/>',
    '<rect x="10" y="15" width="6" height="8" rx="3"/><rect x="25" y="15" width="6" height="8" rx="3"/>',
    '<rect x="14" y="14" width="3" height="10" rx="1.5"/><rect x="23" y="14" width="3" height="10" rx="1.5"/>'
  ];
  return '<span class="agent-identity is-glyph" data-tone="'+tone+'" data-kind="'+esc(agent.kind||'personal')+'" aria-hidden="true"><svg class="agent-glyph" viewBox="0 0 40 40" fill="none" focusable="false"><path d="'+shape+'" fill="currentColor"/><path d="'+folds[(seed>>>24)%folds.length]+'" fill="white" opacity=".6"/><g class="agent-glyph-eyes" fill="white">'+eyes[(seed>>>16)%eyes.length]+'</g></svg></span>';
}

export function recipientStripMarkup({recipients=[],envelope={},composer='capture',version}={}) {
  const chips=recipients.map(item=>'<span class="mention-recipient'+(item.unavailable?' is-unavailable':'')+'"><button type="button" class="mention-recipient-main" data-action="choose-recipient" data-composer="'+esc(composer)+'" data-id="'+esc(item.id)+'" aria-label="'+esc(tr('mention.changeRecipient',{name:item.name}))+'" aria-haspopup="listbox"><span class="mention-recipient-avatar">'+agentIdentityMarkup(item)+'</span><span class="mention-recipient-name">'+esc(item.name)+'</span>'+(item.unavailable?'<span class="mention-offline">'+esc(tr('plugins.stateUnavailable'))+'</span>':'')+'<svg class="mention-chevron" viewBox="0 0 12 12" aria-hidden="true"><path d="m3.5 4.5 2.5 2.5 2.5-2.5"/></svg></button><button type="button" class="mention-recipient-remove" data-action="remove-mention" data-composer="'+esc(composer)+'" data-id="'+esc(item.id)+'" aria-label="'+esc(tr('mention.removeRecipient',{name:item.name}))+'"><svg viewBox="0 0 12 12" aria-hidden="true"><path d="m3.5 3.5 5 5m0-5-5 5"/></svg></button></span>').join('');
  const context=composer==='reply'&&Number.isInteger(version)?'<span class="mention-source">'+esc(tr('mention.basedOnCard',{version}))+'</span>':'';
  const separately=recipients.length>1?'<button type="button" class="mention-separate '+(envelope.dispatch_mode==='separate'?'selected':'')+'" data-action="ask-separately" data-composer="'+esc(composer)+'" aria-pressed="'+(envelope.dispatch_mode==='separate')+'">'+(envelope.dispatch_mode==='separate'?'✓ ':'')+esc(tr('mention.askSeparately'))+'</button>':'';
  const saveOnly=composer==='capture'&&recipients.length?'<button type="button" class="mention-save-only" data-action="save-only">'+esc(tr('prefs.saveOnly'))+'</button>':'';
  return '<div class="mention-recipients" role="group" aria-label="'+esc(tr('mention.recipients'))+'">'+chips+(recipients.length?'':composer==='reply'?'<span class="mention-source">'+esc(tr('mention.chooseWithAt'))+'</span>':'')+separately+context+saveOnly+'</div>';
}

export function mentionPickerMarkup(agents,index=0,composer='capture',selectedIds=[]) {
  const rows=agents.map((agent,item)=>{
    const attention=agent.enabled===false||['failed','unavailable','attention','needs_setup'].includes(agent.availabilityTone);
    const status=agent.availability||(agent.enabled===false?tr('agent.groupsPaused'):'');
    const description=String(agent.description||agent.instructions||(agent.kind==='tormie'?tr('mention.tormieDescription'):tr('mention.macAgentDescription'))).replace(/\s+/gu,' ').trim().slice(0,140);
    const selected=selectedIds.includes(agent.id);
    return '<button type="button" role="option" aria-selected="'+(index===item)+'" class="mention-option '+(index===item?'highlighted':'')+'" data-current="'+selected+'" data-availability="'+(attention?'attention':'available')+'" data-action="select-mention" data-composer="'+esc(composer)+'" data-id="'+esc(agent.id)+'"><span class="mention-avatar">'+agentIdentityMarkup(agent)+'</span><span class="mention-copy"><span class="mention-heading"><span class="mention-name">'+esc(agent.name)+'</span><span class="mention-location">'+esc(agent.location||(agent.kind==='tormie'?tr('prefs.yourAccount'):tr('mention.onMyMac')))+'</span></span><span class="mention-description">'+esc(description)+'</span></span><span class="mention-option-end">'+(selected?'<span class="mention-current" aria-label="'+esc(tr('mention.currentRecipient'))+'">✓</span>':'')+(status?'<span class="mention-availability"><span class="mention-status-dot" aria-hidden="true"></span>'+esc(status)+'</span>':'')+'<kbd class="mention-enter" aria-hidden="true">↵</kbd></span></button>';
  }).join('');
  return '<div class="mention-picker" role="listbox" aria-label="'+esc(tr('mention.chooseAnAgent'))+'"><div class="mention-picker-heading" aria-hidden="true"><span>'+ (composer==='reply'?tr('mention.replyWith'):tr('card.askAgent'))+'</span><span>'+esc(agents.length===1?tr('mention.contactOne',{count:agents.length}):tr('mention.contactMany',{count:agents.length}))+'</span></div>'+(rows||'<div class="mention-empty"><strong>'+esc(tr('mention.noMatches'))+'</strong><span>'+esc(tr('mention.tryAnotherName'))+'</span></div>')+'<div class="mention-picker-footer" aria-hidden="true"><span><kbd>↑</kbd><kbd>↓</kbd> '+esc(tr('mention.navigate'))+'</span><span><kbd>↵</kbd> '+esc(tr('mention.pressChoose'))+'</span><span class="mention-escape"><kbd>esc</kbd> '+esc(tr('notes.close'))+'</span></div></div>';
}

export function changeRecipientSelection(text,previousId,agent,input=empty()) {
  if(!input.recipient_agent_ids?.includes(previousId)||!agent?.id||!agent.name?.trim()||/[\r\n]/.test(agent.name))fail('mention.reopenChoices');
  if(previousId===agent.id)return {...input,text,replacement:null};
  const ids=[...new Set(input.recipient_agent_ids.map(id=>id===previousId?agent.id:id))];
  const target=input.mentions?.find(item=>item.agent_id===previousId);
  let next={text,mentions:(input.mentions||[]).filter(item=>item.agent_id!==previousId),replacement:null};
  if(target) {
    const [start,end]=target.range_utf16;
    if(text.slice(start,end)!=='@'+target.display||!allowedRange(text,start,end))fail('mention.draftMismatch');
    const token='@'+agent.name,nextText=text.slice(0,start)+token+text.slice(end);
    const rebased=reconcileMentions(text,nextText,{...input,mentions:input.mentions.filter(item=>item.agent_id!==previousId)});
    next={...rebased,text:nextText,mentions:[...rebased.mentions,{agent_id:agent.id,display:agent.name,range_utf16:[start,start+token.length]}],replacement:token,replace_start:start,replace_end:end,caret:start+token.length};
  }
  return {...next,recipient_agent_ids:ids,dispatch_mode:ids.length===1?'single':input.dispatch_mode==='separate'?'separate':null};
}
