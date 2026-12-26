import {createHash} from 'node:crypto';
import {CliError} from './catalog.mjs';
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const revision=item=>hash([item.id,item.title,item.text,item.sources||[]]);
const fold=value=>String(value).normalize('NFKC').toLowerCase();
const sourceRefs=item=>(item.sources||[]).map(({record_id,version,source_hash,coordinate})=>({record_id,version,source_hash,coordinate}));
const keyFor=(agent,item)=>({agent,id:item.id,revision:revision(item)});
const shape=(agent,space,item)=>({id:item.id,title:item.title,agent_id:agent,space_version:space.version,revision:revision(item),sources:sourceRefs(item),read_args:keyFor(agent,item)});
const unavailable=()=>new CliError('memory_unavailable','This Memory is disabled, missing, or has an unavailable source.','Rediscover eligible Memory; do not reuse cached interpretation.',404);
export async function memoryRead(client,mode,args={},agent='tormie'){
 const response=await client.request(`/agents/${encodeURIComponent(agent)}/space`);
 const space=response.space;
 if(!space||!Array.isArray(space.memory)||!Number.isSafeInteger(space.version))throw new CliError('memory_unavailable','This Agent does not advertise readable curated Memory.','Inspect the Agent and its service capabilities.',503);
 const eligible=space.memory.filter(item=>item.enabled===true&&item.source_available===true);
 const base={schema_version:1,layer:'curated_memory',derived:true,agent_id:agent,space_version:space.version,omitted_unavailable:space.memory.length-eligible.length};
 if(mode==='read'){
  const item=eligible.find(x=>x.id===args.id);if(!item)throw unavailable();
  if(revision(item)!==args.revision)throw new CliError('memory_revision_changed','The requested Memory revision is no longer current.','List/search again and inspect the new revision.',409);
  const points=[...item.text],offset=args.offset??0;
  if(offset>points.length)throw new CliError('invalid_arguments','Memory offset exceeds the current text length.');
  let length=Math.min(args.length??6000,points.length-offset);
  const result={...base,...shape(agent,space,item),sources:item.sources,text:'',offset,total_chars:points.length,next_offset:null,text_truncated:false};
  const update=()=>{result.text=points.slice(offset,offset+length).join('');result.next_offset=offset+length<points.length?offset+length:null;result.text_truncated=result.next_offset!==null;};
  update();while(Buffer.byteLength(JSON.stringify(result))>32767&&length>0){length=Math.floor(length*.7);update();}
  if(Buffer.byteLength(JSON.stringify(result))>32767||length===0&&offset<points.length)throw new CliError('output_budget_exceeded','Memory source metadata exceeds the output budget.','Inspect fewer source references through the app.',413);
  return result;
 }
 const terms=fold(args.query??'').split(/\s+/u).filter(Boolean);
 const items=eligible.filter(item=>terms.every(term=>fold(`${item.title}\n${item.text}`).includes(term)));
 const signature=hash([client.expectedUserId,agent,space.version,eligible.map(item=>[item.id,revision(item)]),mode,terms]);
 let offset=0;
 if(args.cursor){
  try{if(args.cursor.length>2048)throw Error();const cursor=JSON.parse(Buffer.from(args.cursor,'base64url').toString());if(cursor.signature!==signature||!Number.isSafeInteger(cursor.offset)||cursor.offset<0||cursor.offset>items.length)throw Error();offset=cursor.offset;}
  catch{throw new CliError('cursor_stale','This Memory cursor does not match the current account, selection or revisions.','Restart the same list/search without a cursor.',409);}
 }
 const result={...base,items:[],total:items.length,next_cursor:null,coverage:{eligible:eligible.length,matched:items.length,returned:0},matching:mode==='search'?'normalized_literal':'metadata_only'};
 const limit=args.limit??8;
 for(const item of items.slice(offset,offset+limit)){
  const view=shape(agent,space,item);
  if(mode==='search'){
   const points=[...item.text];let start=0;
   // Literal preview remains an exact substring; normalization is only used for matching.
   const hit=terms.length?fold(item.text).indexOf(terms[0]):-1;
   if(hit>=0&&fold(item.text)===item.text.toLowerCase())start=Math.max(0,[...item.text.slice(0,hit)].length-60);
   view.preview=points.slice(start,start+240).join('');view.range_codepoints=[start,start+[...view.preview].length];view.text_truncated=start>0||start+240<points.length;
  }
  result.items.push(view);
  if(Buffer.byteLength(JSON.stringify(result))>29000){result.items.pop();break;}
 }
 const next=offset+result.items.length;
 result.next_cursor=next<items.length?Buffer.from(JSON.stringify({signature,offset:next})).toString('base64url'):null;
 result.coverage.returned=result.items.length;
 return result;
}
