import {exactSearchText,inlineNoteSearch} from './citation-sources.mjs';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {segmentNoteQuery} from '../apps/web/note-filter-terms.mjs';
import {replyLanguage} from './reply-language.mjs';

// A versioned product Skill, independent of owner-installed instructions and grants.
// Never resolve a resource name supplied by a client, model or saved note.
const read = path => readFileSync(new URL('../packages/knowledge/tormie-notes-research/'+path,import.meta.url),'utf8').trim();
const core=read('SKILL.md').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/,'').trim();
const modules=[
  ['people',/谁|誰|哪些人|什么人|人物|名字|观察|觀察|朋友|同事|人との|どんな人|どの人|だれ|\b(who|people|person|met|observe\w*|friends?)\b/iu],
  ['time',/时间|時間|日期|什么时候|何时|哪天|变化|上周|去年|个月|個月|最早|最初|后来|以前|之后|最近|いつ|\b(when|before|since|after|last|timeline|changed?)\b/iu],
  ['exact',/原话|原話|原文|原句|引用|逐字|「|“|"|\b(literal|verbatim|exact|quotes?)\b/iu],
  ['synthesis',/总结|總結|分析|梳理|所有|哪些|全部|比较|比較|变化|傾向|要約|まとめ|すべて|総括|整理|\b(all|summari\w*|compare|patterns?|every)\b/iu]
].map(([name,pattern])=>({name,pattern,text:read('references/'+name+'.md')}));
const version=createHash('sha256').update(JSON.stringify([core,...modules.map(({name,pattern,text})=>[name,String(pattern),text])])).digest('hex').slice(0,16);
export const researchTools=new Set(['search','list','read','on_date','terms','related','stats','words','word_cards','word_links'].map(s=>'tormie_notes_'+s));
export const agentSearch=input=>input?.note_research_session===true && input.note_research_scope?.mode==='question';
export const searchBinding=({q,tag,kind,captured_from,captured_before,match,mode}={})=>
  JSON.stringify([mode,q,tag,kind,captured_from,captured_before,match??'keywords']);
// Only expand open-ended observation queries. Named subjects, quoted
// phrases, exact lookups and ordinary Notes search keep their own anchors.
const observations=/^(?:我(?:曾经|曾經)?(?:观察|觀察|看到|看见|看見|留意|注意到|见到|見到)(?:过|過|了)?(?:谁|誰|哪些人|什么人|哪些人物)|(?:who|which people) (?:have i (?:observed|noticed|seen|watched)|did i (?:observe|notice|see|watch))|(?:私は|僕は)?(?:誰|だれ|どんな人|どの人)(?:を|に)(?:観察|見かけ|見|会|出会|遭遇)(?:ました|た|ています|ている|いました|いた|います|いる|たこと)(?:があります|はあります)?(?:か|の)?)[？?。!！]*$/iu;
const allNotes=/^(?:总结|回顾|梳理|總結|回顧|梳理|要約|まとめ|振り返り|整理|summari[sz]e )?(?:所有笔记|全部笔记|所有筆記|全部筆記|所有记录|全部记录|所有記錄|全部記錄|すべてのノート|全部のノート|全てのノート|すべての記録|全部の記録|all my notes)[？?。!！]*$/iu;
const summarizeAllNotes=/^(?:すべての|全部の|全ての)?(?:ノート|記録)を(?:すべて|全部)?(?:要約|まとめ|振り返り)(?:して)?[？?。!！]*$/u;
export const broadNotesQuestion=q=>observations.test(q.trim())||allNotes.test(q.trim())||summarizeAllNotes.test(q.trim());
// Reuse Notes' question segmentation when there is one unambiguous subject.
// Leave competing terms and exact-quote requests to the Agent.
export function researchTopic(seed,skill){
  const query=seed.trim().normalize('NFKC').toLowerCase();
  if(!skill || skill.modules.includes('exact') || broadNotesQuestion(query))return;
  const terms=segmentNoteQuery(query);
  if(terms.length!==1)return;
  const topic=terms[0];
  if(topic.length<=100 && /^(?:\p{Script=Han}+|\p{Script=Latin}[\p{Script=Latin}\p{M}\d]*)$/u.test(topic))return topic;
}
export function observationConcept(q){
  if(!observations.test(q.trim()))return null;
  const language=replyLanguage(q);
  const cues=language==='ja'?
    ['観察した','観察して','気づいた','気づいて','見かけた','見かけて','会った','出会った','遭遇した','いつも']:
    language==='en'?
    ['i observed','i noticed','i saw','i watched','i met','i kept seeing']:
    ['我观察','我觀察','我注意到','我留意到','我看到','我看见','我看見','我遇见','我碰到','亲眼','親眼','总会','總會'];
  return {groups:[cues],anchors:[],primary:[]};
}
export function researchSkill(seed,question){
  const selected=modules.filter(({pattern})=>pattern.test(seed)||pattern.test(question));
  if(!selected.length)selected.push(modules.at(-1));
  return {name:'tormie-notes-research',version,modules:selected.map(m=>m.name)};
}
export function researchInstructions(skill,hasEvidence){
  const rules=hasEvidence ? 'This turn has an evidence packet. Use it directly and respect its coverage.' :
    'Use the supplied read-only Notes tools autonomously. Inspect recorded receipts first. A first page of seed matches does not establish topic coverage. Use exact_text=true previews directly as full verified text. Read gaps in truncated results if needed. Check truncation, missing versions and next_requests. Read exact versions with the returned arguments. Do not stop at a plan, a preview or an empty initial probe.';
  return ['Notes research · '+skill.version,core,'Question mode. The opening question is a search seed, not a required substring. Apply the selected filters to Notes. Other granted tools can support the request. Distinguish personal evidence from public sources and never export private terms.',rules,
    ...modules.filter(m=>skill.modules.includes(m.name)).map(m=>m.text)].join('\n');
}

// Compact only the model's view. The ledger retains the complete tool
// responses for authorisation, citation checks, inspection and recovery.
export function researchReceipts(receipts){
  const ranges=new Map();
  const key=ref=>JSON.stringify([ref.record_id,ref.version,ref.coordinate,ref.source_hash]);
  for(const {tool,status,result} of receipts){
    if(tool!=='tormie_notes_read'||status!=='complete')continue;
    for(const item of result?.items??[result]){
      if(!item?.text||!item.ref||!item.range_codepoints)continue;
      const id=key(item.ref);
      if(!ranges.has(id))ranges.set(id,[]);
      ranges.get(id).push(item.range_codepoints);
    }
  }
  return receipts.map(receipt=>{
    const {tool,result}=receipt;
    if(!Array.isArray(result?.items) || !['tormie_notes_search','tormie_notes_word_links'].includes(tool))return receipt;
    const items=result.items.map(item=>{
      // A read covering just the hit does not supersede the opening or ending.
      if(!item.ref || !item.range_codepoints || item.opening || item.ending)return item;
      const [start,end]=item.range_codepoints;
      if(!ranges.get(key(item.ref))?.some(([a,b])=>a<=start&&end<=b))return item;
      const {ref,matched_terms,match_kind,via}=item;
      return {ref,matched_terms,match_kind,via,preview_in_exact_read:true};
    });
    return {...receipt,result:{...result,items}};
  });
}
export function researchProgress(input){
  if(!input.research_skill)return {};
  const found=new Set(),read=new Set();
  let searches=0,reads=0,failed=0;
  for(const r of input.tool_state?.requests??[]){
    if(!researchTools.has(r.tool))continue;
    if(r.status==='failed'||r.status==='denied'){failed++;continue;}
    if(r.status!=='complete'||!r.result)continue;
    const reading=r.tool==='tormie_notes_read';
    if(reading)reads++;else searches++;
    for(const item of r.result.items??[r.result]){
      const origin=item?.via?.ref;
      if(origin?.record_id)found.add(origin.record_id+'/'+origin.version);
      const ref=item?.ref;
      if(!ref?.record_id)continue;
      const key=ref.record_id+'/'+ref.version;
      found.add(key);
      if(!r.evidence_withheld && (reading&&item.text?.length || inlineNoteSearch(r.tool)&&exactSearchText(item)))read.add(key);
    }
  }
  return {research_progress:{...input.research_skill,searches,reads,failed,candidates:found.size,inspected:read.size}};
}
