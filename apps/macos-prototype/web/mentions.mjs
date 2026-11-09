// Authored routing metadata is authority. Looking for @ in existing text never
// creates a recipient. This pure module is shared by editor and admission code.
const fail = message => { throw Object.assign(new Error(message), {status:400}); };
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
  if(typeof text!=='string' || !input || typeof input!=='object' || Array.isArray(input))fail('Invalid authored message.');
  const ids=input.recipient_agent_ids ?? [], mentions=input.mentions ?? [];
  if(!Array.isArray(ids)||ids.length>16||!Array.isArray(mentions)||mentions.length>32)fail('Choose valid Agent recipients.');
  const owned=new Set(ownedAgents instanceof Map?ownedAgents.keys():ownedAgents instanceof Set?ownedAgents:[...ownedAgents].map(item=>typeof item==='string'?item:item.id));
  if(ids.some(id=>typeof id!=='string'||!owned.has(id))||new Set(ids).size!==ids.length)fail('An Agent recipient is unavailable in this workspace.');
  const mode=input.dispatch_mode ?? (ids.length===0?'none':ids.length===1?'single':null);
  if((ids.length===0&&mode!=='none')||(ids.length===1&&mode!=='single')||(ids.length>1&&mode!=='separate'))fail('Choose Ask separately for multiple Agents.');
  const normalized=mentions.map(mention=>{
    if(!mention||!ids.includes(mention.agent_id)||typeof mention.display!=='string'||!mention.display.trim()||mention.display.length>80||/[\r\n]/.test(mention.display))fail('Invalid selected Agent mention.');
    const range=mention.range_utf16;
    if(!Array.isArray(range)||range.length!==2||range.some(value=>!Number.isSafeInteger(value))||range[0]<0||range[1]<=range[0]||range[1]>text.length||!boundary(text,range[0])||!boundary(text,range[1]))fail('The selected mention no longer matches the message.');
    if(text.slice(...range)!=='@'+mention.display||!allowedRange(text,...range))fail('The selected mention must be authored text outside code and quotes.');
    return {agent_id:mention.agent_id,display:mention.display,range_utf16:[...range]};
  }).sort((a,b)=>a.range_utf16[0]-b.range_utf16[0]);
  if(normalized.some((mention,index)=>index>0&&mention.range_utf16[0]<normalized[index-1].range_utf16[1]))fail('Selected mentions cannot overlap.');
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
  if(!query||text.slice(query.start,query.end)!=='@'+query.query||!allowedRange(text,query.start,query.end))fail('Type @ to choose an Agent here.');
  if(!agent?.id||!agent.name?.trim()||/[\r\n]/.test(agent.name))fail('Choose an available Agent.');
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

export function mentionPickerMarkup(agents,index=0,composer='capture') {
  return '<div class="mention-picker" role="listbox" aria-label="Choose an Agent">'+(agents.length?agents.map((agent,item)=>'<button type="button" role="option" aria-selected="'+(index===item)+'" class="mention-option '+(index===item?'highlighted':'')+'" data-action="select-mention" data-composer="'+esc(composer)+'" data-id="'+esc(agent.id)+'"><span class="mention-avatar" aria-hidden="true">'+(agent.kind==='tormie'?'<img src="/wave.png" alt="">':'π')+'</span><span class="mention-name">'+esc(agent.name)+'<span class="mention-location">'+esc(agent.location|| (agent.kind==='tormie'?'Your account':'On My Mac'))+'</span></span><span class="mention-availability">'+esc(agent.availability||'')+'</span></button>').join(''):'<p class="mention-empty">No matching Agents.</p>')+'</div>';
}
