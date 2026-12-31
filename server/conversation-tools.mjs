import {conversationDefinitions,digest,historyQueryPlan,historyTextMatch,historyRangeBounds,historySearchScope,messagePreview,pageContext,preview,withinHistoryRange} from '../packages/conversation-tools/contract.mjs';
import {aliasQueryPlan,conceptQuery,matchConceptLayer} from './card-search.mjs';
import {ConversationEvidence,historyScopes,messageReference,contextAllows} from './conversation-evidence.mjs';
import {fail,validateID} from './store.mjs';
import {validTimeZone} from '../apps/web/retrieval-time.mjs';

export {conversationDefinitions};
export const CONVERSATION_CONNECTION_ID='tormie_conversations';
const names=conversationDefinitions.map(def=>def.name);
// An explicit action wins over a bare quantifier: "search every conversation
// record" is a search, not a list, so the specific intents come first.
const localizedHistoryIntents=[
 ['tormie_conversations_search',/查找|搜索|检索|找出|查询|找一下|找找|搜一下|查一下|查一查|查查|还在吗|还有吗|在不在|找不到|在哪|在哪儿|在哪里/u],
 ['tormie_conversations_read',/读取|读一下|打开|查看|翻看|翻一下|翻出来|翻翻|看一下|看看|回顾|回看|重温|聊到哪|说到哪|讲到哪|聊了什么|说了什么|讲了什么|聊了啥|说了啥|讲了啥|再说一遍|再讲一遍|复述|重复一遍/u],
 ['tormie_conversations_list',/列出|列表|有哪些|所有|全部/u],
];
// A Chinese request names its action in ordinary words, so the earlier
// conversations it refers to have to be recognised before the action is read.
// A bare reference without an action still discovers nothing.
const chineseHistory=/对话|会话|聊天记录|历史消息|历史记录|聊过|聊了|说过|讨论过|聊到|说到|讲到|提到|(?:之前|上次|刚才|以前)(?:说|聊|讨论|提|讲|的(?:消息|聊天|对话|会话|事|话|方案|数字|内容))/u;
export function resultReferences(result){
 return (result?.messages||result?.matches||result?.conversations||[]).filter(row=>row.message_hash||row.title_hash).map(row=>row.message_hash?
  {location:'account',conversation_id:row.conversation_id,message_id:row.message_id,message_hash:row.message_hash,offset:row.offset,length:Array.from(row.text).length,truncated:row.truncated}:
  {location:'account',conversation_id:row.conversation_id,title_hash:row.title_hash});
}
export class ConversationTools {
 constructor(store,agents,library=null){
  this.store=store;this.db=store.db;this.agents=agents;this.library=library;this.evidence=new ConversationEvidence(store,agents);
  // A single-column index includes rowid as its tie-breaker for bounded owner scans.
  this.db.exec('CREATE INDEX IF NOT EXISTS history_message_scan ON messages(user_id); CREATE INDEX IF NOT EXISTS history_title_scan ON conversations(user_id)');
  this.db.exec('CREATE TABLE IF NOT EXISTS agent_conversation_tool_policies(user_id TEXT NOT NULL REFERENCES users(id),agent_id TEXT NOT NULL,generation INTEGER NOT NULL,policy TEXT NOT NULL,PRIMARY KEY(user_id,agent_id))');
 }
 historyQueryPlans(user,query){
  const plans=[historyQueryPlan(query)];
  const library=this.library??this.store.library;
  if(!query||!library?.contacts||!library?.collections||library.collections.settings(user)?.mode==='off')return plans;
  const directory=library.contacts.identities(user);
  const alias=directory.length?aliasQueryPlan(query,directory):null;
  if(!alias?.query)return plans;
  const alternate=historyQueryPlan(alias.query);
  if(alternate.literal&&alternate.literal!==plans[0].literal)plans.push(alternate);
  return plans;
 }
 historyQueryMatch(text,plans){
  let best=null;
  for(const plan of plans){
   const match=historyTextMatch(text,plan);
   if(match&&(!best||match.position<best.position))best=match;
  }
  return best;
 }
 snapshot(user,agent='tormie'){
  this.agents.resolve(user,agent);
  const row=this.db.prepare('SELECT * FROM agent_conversation_tool_policies WHERE user_id=? AND agent_id=?').get(user,agent);
  return row?{...JSON.parse(row.policy),generation:row.generation}:{enabled:true,tools:[...names],auto_approved_tools:[...names],generation:0};
 }
 save(user,agent,input,key){
  this.agents.resolve(user,agent);
  const {tools,auto_approved_tools=[]}=input;
  if(!Number.isSafeInteger(input.expected_generation)||typeof input.enabled!=='boolean'||!Array.isArray(tools)||tools.length>3||tools.some(x=>!names.includes(x))||!Array.isArray(auto_approved_tools)||auto_approved_tools.length>3||auto_approved_tools.some(x=>!tools.includes(x)))
   fail(400,'invalid_history_grant','Choose specific history tools and a current generation.');
  return this.store.receipt(user,'conversation-tools:policy:'+agent,key,input,()=>{
   const {generation}=this.snapshot(user,agent);
   if(generation!==input.expected_generation)fail(409,'tool_permission_changed','History access changed. Reload its grant.');
   const policy={enabled:input.enabled,tools:[...new Set(tools)],auto_approved_tools:[...new Set(auto_approved_tools)]};
   this.db.prepare('INSERT INTO agent_conversation_tool_policies VALUES(?,?,?,?) ON CONFLICT(user_id,agent_id) DO UPDATE SET generation=excluded.generation,policy=excluded.policy').run(user,agent,generation+1,JSON.stringify(policy));
   this.capabilities?.legacyOverride(user,agent,'account-conversations');
   return {...policy,generation:generation+1};
  });
 }
 toolPolicy(user,agent,name,frozen){
  const live=this.snapshot(user,agent);
  if(!frozen||live.generation!==frozen.generation)fail(409,'tool_permission_changed','Conversation access changed. Start a new request.');
  if(this.capabilities&&!this.capabilities.allowsTool(user,agent,'account-conversations',name)||!live.enabled||!frozen.enabled||!live.tools.includes(name)||!frozen.tools.includes(name))fail(403,'history_tool_denied','This Agent does not have this history tool.');
  return {enabled:true,auto_approved:live.auto_approved_tools.includes(name)&&frozen.auto_approved_tools.includes(name),generation:live.generation,schema_hash:digest(JSON.stringify(conversationDefinitions.find(d=>d.name===name).inputSchema))};
 }
 searchTools(user,agent,query,limit,frozen){
  if(!frozen?.enabled)return [];
  const live=this.snapshot(user,agent);
  if(!live.enabled||live.generation!==frozen.generation)return [];
  const intent=query.trim().toLowerCase();
  const preferred=names.find(name=>name===intent)??(chineseHistory.test(intent)
   ?localizedHistoryIntents.find(([,pattern])=>pattern.test(intent))?.[0]:undefined);
  const englishHistory=/\b(?:conversations?|chats?|history|messages?)\b/u.test(intent)&&
   /\b(?:list|search|read|find|recall|retrieve|past|previous|history)\b/u.test(intent);
  const words=englishHistory?intent.match(/[a-z0-9]{3,}/gu)??[]:[];
  return conversationDefinitions.filter(d=>live.tools.includes(d.name)&&frozen.tools.includes(d.name))
   .map(d=>({d,preferred:d.name===preferred,score:words.reduce((s,w)=>s+(d.name.includes(w)?3:d.description.toLowerCase().includes(w)||'conversation history chat'.includes(w)?1:0),0)}))
   .filter(x=>x.preferred||x.score).sort((a,b)=>Number(b.preferred)-Number(a.preferred)||b.score-a.score).slice(0,limit)
   .map(({d})=>({...d,...this.toolPolicy(user,agent,d.name,frozen),function_name:d.name,connection_id:CONVERSATION_CONNECTION_ID,service:'Account conversations'}));
 }
 execute(user,name,args={}, {scopes=historyScopes,fence,generation=0,context}={}){
  if(!scopes.includes('messages:read'))fail(403,'scope_denied','Reading conversations requires history access.');
  if(typeof name==='string'&&name.endsWith('_search')&&args&&typeof args==='object'&&!Array.isArray(args)&&
    args.timezone===undefined&&typeof context?.dsh_timezone==='string'&&validTimeZone(context.dsh_timezone))
   args={...args,timezone:context.dsh_timezone};
  const searchScope=historySearchScope(args);
  let page;
  try{page=pageContext(user,name,args,'account',[...scopes].sort().join(',')+JSON.stringify([fence,generation,context?.context_revision,searchScope.query,searchScope.since??'',searchScope.until??'']));}
  catch(e){fail(e.status,e.code,e.message);}
  const {op,result,append,after}=page;
  const plans=this.historyQueryPlans(user,searchScope.query);
  const concept=searchScope.query?conceptQuery(searchScope.query):null;
  const matchQuery=text=>{
   const match=this.historyQueryMatch(text,plans);
   if(match)return match;
   if(!concept)return null;
   const conceptMatch=matchConceptLayer(String(text??''),[],concept);
   if(!conceptMatch)return null;
   const position=conceptMatch.matches?.[0]?.range_codepoints?.[0];
   return {position:Number.isInteger(position)?position:0,kind:'concept'};
  };
  const bounds=historyRangeBounds(searchScope), dated=bounds.since!==null||bounds.until!==null;
  const inRange=timestamp=>withinHistoryRange(timestamp,bounds);
  // Advance over rejected rows too so a sparse archive cannot monopolize a request.
  let remaining=128,lastScanned;
  function canScan(phase,seq) {
   if(remaining===0){page.resumeAfter(lastScanned);return false;}
   remaining--;lastScanned=[phase,seq];return true;
  }
  if(op!=='search'&&args.conversation_id)this.agents.contexts.get(user,validateID(args.conversation_id));
  if(args.message_id)validateID(args.message_id);
  if(op!=='read'&&(!after||after[0]===0)){
   const titles=this.db.prepare(`SELECT c.rowid AS seq,c.id,c.title,c.updated_at,x.kind FROM conversations c LEFT JOIN conversation_contexts x ON x.conversation_id=c.id AND x.user_id=c.user_id
    WHERE c.user_id=? AND c.rowid<? ORDER BY c.rowid DESC`);
   for(const row of titles.iterate(user,after?.[1]||Number.MAX_SAFE_INTEGER)){
    if(!canScan(0,row.seq))return result;
    if(dated||row.kind==='feedback'||searchScope.query&&!matchQuery(row.title)||context?.excluded_conversations?.includes(row.id))continue;
    let protectedTitle=false,sources=[];
    if(row.kind==='card'){
     try{if(scopes.includes('records:read'))sources=this.evidence.titleSources(user,row.id);else protectedTitle=true;}catch{protectedTitle=true;}
    }
    if(!contextAllows(context,sources)||protectedTitle&&op==='search')continue;
    const title=preview(protectedTitle?'Card discussion':row.title,120);
    if(!append([0,row.seq],{id:row.id,conversation_id:row.id,updated_at:row.updated_at,title:title.text,title_truncated:title.truncated,...(!protectedTitle?{title_hash:digest(row.title),sources}:{})}))return result;
   }
  }
  if(op==='list')return result;
  const where=['m.user_id=?','m.rowid<?'],params=[user,after?.[0]===1?after[1]:Number.MAX_SAFE_INTEGER];
  if(args.conversation_id){where.push('m.conversation_id=?');params.push(args.conversation_id);}
  if(args.message_id){where.push('m.id=?');params.push(args.message_id);}
  if(fence){where.push('(m.conversation_id!=? OR m.rowid<=?)');params.push(fence.conversation_id,fence.sequence);}
  const rows=this.db.prepare(`SELECT m.*,x.kind AS conversation_kind,m.rowid seq FROM messages m LEFT JOIN conversation_contexts x ON x.conversation_id=m.conversation_id AND x.user_id=m.user_id WHERE ${where.join(' AND ')} ORDER BY m.rowid DESC`);
  for(const row of rows.iterate(...params)){
   if(!canScan(1,row.seq))return result;
   if(dated&&!inRange(row.created_at))continue;
   let matchPosition=0;
   if(searchScope.query){
    const match=matchQuery(row.text);
    if(!match||row.status!=='complete'||row.conversation_kind==='feedback')continue;
    matchPosition=match.position;
   } else if(row.status!=='complete'||row.conversation_kind==='feedback')continue;
   if(context?.excluded_conversations?.includes(row.conversation_id))continue;
   const evidence=this.evidence.inspect(user,row,scopes,context);
   if(op==='search'&&evidence.state!=='eligible')continue;
   let value;
   try{value=evidence.state==='eligible'?messagePreview({...messageReference(row),role:row.role,created_at:row.created_at,
    ...(evidence.memory.length?{memory_manifest:evidence.memory}:{}),...(evidence.history.length?{conversation_sources:evidence.history}:{})},row.text,evidence.sources,args.query?Math.max(0,matchPosition-65):args.offset||0):
    {conversation_id:row.conversation_id,message_id:row.id,evidence_state:evidence.state};
   }catch(error){if(error.code==='invalid_excerpt_range')fail(error.status,error.code,error.message);throw error;}
   if(op==='search'&&value.evidence_state!=='eligible')continue;
   if(!append([1,row.seq],value))break;
  }
  if(args.message_id&&!result.messages.length)result.messages.push({conversation_id:args.conversation_id,message_id:args.message_id,evidence_state:'unavailable'});
  return result;
 }
 async handle(request,response,{path,method,session,json,data,key,reauth,cardTools}){
  const match=path.match(/^\/agents\/([^/]+)\/conversation-tools$/);
  if(!match&&!['/conversation-tools/call','/conversation-tools/validate'].includes(path))return false;
  if(match&&session.kind!=='session')fail(403,'session_required','Sign in to manage Agent conversation access.');
  if(match&&method==='GET'){json(response,200,{grant:this.snapshot(session.user_id,match[1]),tools:conversationDefinitions});return true;}
  if(method!==(match?'PATCH':'POST'))return false;
  const input=await data(request);const current=reauth();
  if(current.user_id!==session.user_id)fail(403,'user_context_mismatch','Your account changed.');
  if(match){json(response,200,{grant:this.save(current.user_id,match[1],input,key(request))});return true;}
  const granted=current.kind==='api'?current.scopes:historyScopes;
  const scopes=granted.filter(s=>!input.scope_ceiling||Array.isArray(input.scope_ceiling)&&input.scope_ceiling.includes(s));
  if(!scopes.includes('messages:read'))fail(403,'scope_denied','Reading conversations requires history access.');
  if(path.endsWith('/validate')){
   this.evidence.validate(current.user_id,input.conversation_sources,scopes);
   if(input.record_sources!==undefined){
    if(!scopes.includes('records:read'))fail(403,'scope_denied','Validating original text requires records access.');
    if(!Array.isArray(input.record_sources)||input.record_sources.length>100)fail(400,'invalid_card_reference','Validate at most 100 exact sources.');
    cardTools.validateReferences(current.user_id,{kind:'selected',refs:input.record_sources.map(ref=>({record_id:ref?.record_id,version:ref?.version}))},input.record_sources);
   }
   json(response,200,{valid:true});
  }else json(response,200,{result:this.execute(current.user_id,input.name,input.arguments,{scopes})});
  return true;
 }
}
