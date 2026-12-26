import {z} from 'zod';
import {TormieClient,ApiError,apiOrigin} from '../../../packages/cli/client.mjs';
import {workspaceStatus} from '../../../packages/cli/workspace.mjs';
import {CliError,globals,aliases,discovery,help,schemaFor} from './catalog.mjs';
import {memoryRead} from './memory.mjs';
import {readAttachments} from './attachments.mjs';
import {withLibraryStatsCompatibility} from '../../../packages/knowledge/library-stats.mjs';
import {callLibraryClient} from '../../../packages/knowledge/library-tools.mjs';
const modernRoots=new Set(['search','read','related','on-date','terms','stats','context','memory','library','attachments','schema','help']);
const booleanFlags=new Set(['help','json','input-stdin','token-stdin','metadata-only','include-memory']);
const bad=()=>new CliError('invalid_arguments','Invalid, unknown or conflicting command arguments.','Run tormie help COMMAND or tormie schema COMMAND; use the documented fields.');
export function parseKnowledgeArgs(argv){
 const words=[],flags=Object.create(null);
 for(let i=0;i<argv.length;i++){
  const arg=argv[i];if(!arg.startsWith('--')){words.push(arg);continue;}
  const eq=arg.indexOf('='),key=arg.slice(2,eq<0?undefined:eq);
  if(!key||Object.hasOwn(flags,key))throw bad();
  if(booleanFlags.has(key)){if(eq>=0)throw bad();flags[key]=true;}
  else{const value=eq>=0?arg.slice(eq+1):argv[++i];if(value===undefined||value.startsWith('--'))throw bad();flags[key]=value;}
 }
 return {words,flags};
}
async function inputBytes(stdin){
 let bytes=0;const chunks=[];
 for await(const chunk of stdin){const buffer=Buffer.from(chunk);bytes+=buffer.length;if(bytes>65536)throw bad();chunks.push(buffer);}
 return Buffer.concat(chunks).toString('utf8');
}
function argumentObject(raw){try{if(Buffer.byteLength(raw)>65536)throw Error();const object=JSON.parse(raw);if(!object||typeof object!=='object'||Array.isArray(object))throw Error();return object;}catch{throw bad();}}
function validate(schema,args){const parsed=z.fromJSONSchema(schema).safeParse(args);if(!parsed.success)throw bad();return parsed.data;}
function flagsFor(def){
 const result={...globals};for(const [key,schema]of Object.entries(def.input_schema.properties))result[key.replaceAll('_','-')]=schema;
 if(def.command.startsWith('attachments '))result.id=def.input_schema.properties.record_id;
 if(def.tool==='tormie_notes_read')Object.assign(result,{id:def.input_schema.properties.record_id,...Object.fromEntries(Object.entries(aliases).filter(([,field])=>field in def.input_schema.properties).map(([flag,field])=>[flag,def.input_schema.properties[field]]))});
 if(['search','on-date','related','notes browse','context get','stats'].includes(def.command))Object.assign(result,{tag:{type:'string'},since:{type:'string'},until:{type:'string'}});
 return result;
}
export async function runKnowledgeCli(argv,{client,stdin=process.stdin,legacyHelp,profile}={}){
 let route=0;
 while(argv[route]?.startsWith('--')){const option=argv[route].slice(2);route+=option.includes('=')||['help','json'].includes(option)?1:2;}
 const root=argv[route],child=argv[route+1];
 const isModern=argv.length===0||argv.includes('--help')||modernRoots.has(root)||root==='notes'&&child==='browse'||root==='agent'&&child==='guide';
 if(!isModern)return {handled:false};
 const {words,flags}=parseKnowledgeArgs(argv);
 let name=words.join(' '),discover=false,jsonSchema=false;
 if(words[0]==='help'||words[0]==='schema'){discover=true;jsonSchema=words[0]==='schema';name=words.slice(1).join(' ');}
 else if(!words.length||flags.help)discover=true;
 if(name==='agent guide'){discover=true;name='';flags.json=true;}
 if(discover){
  if(Object.keys(flags).some(key=>!['help','json'].includes(key)))throw bad();
  if(!jsonSchema&&(name==='legacy'||['auth','notes','conversations','messages','agent','runs','connections','tools','tokens','import','export','harness','config','sync'].includes(name.split(' ')[0])&&!name.startsWith('notes browse')&&!['auth','auth connect','auth status','auth disconnect'].includes(name)))return {handled:true,result:{help:legacyHelp}};
  return {handled:true,result:jsonSchema||flags.json?discovery(name||undefined):{help:help(name||undefined)}};
 }
 if(name==='context')name='context get';
 const def=schemaFor(name),allowed=flagsFor(def);
 if(Object.keys(flags).some(key=>!Object.hasOwn(allowed,key)))throw bad();
 const inputFlags=Object.keys(flags).filter(key=>!Object.hasOwn(globals,key));
 if(flags.filters!==undefined&&['tag','since','until'].some(key=>flags[key]!==undefined))throw bad();
 if(flags.input!==undefined&&flags['input-stdin']||flags['token-stdin']&&flags['input-stdin']||inputFlags.length&&(flags.input!==undefined||flags['input-stdin']))throw bad();
 let args=flags.input!==undefined?argumentObject(flags.input):flags['input-stdin']?argumentObject(await inputBytes(stdin)):{};
 for(const key of inputFlags){
  let field=aliases[key]??key.replaceAll('-','_');if((name.startsWith('memory ')||name.startsWith('library '))&&key==='id')field='id';
  const schema=allowed[key];let value=flags[key];
  if(schema.type==='integer'){if(!/^\d+$/.test(value))throw bad();value=Number(value);}
  else if(schema.type==='array'||schema.type==='object')value=argumentValue(value);
  if(['tag','since','until'].includes(key)){
   args.filters??={};if(key==='tag')args.filters.tags=[value];else{args.filters.captured_at??={};args.filters.captured_at[key==='since'?'gte':'lt']=value;}
  }else{if(Object.hasOwn(args,field))throw bad();args[field]=value;}
 }
 // Agent is transport selection, not a JSON tool argument. Memory read_args
 // carries it so callers can replay an exact discovery result without guessing.
 let agent=flags.agent;
 if(args.agent!==undefined){if(agent&&agent!==args.agent)throw bad();agent=args.agent;delete args.agent;}
 if(agent!==undefined&&(typeof agent!=='string'||!/^(?:tormie|[0-9a-f]{8}-[0-9a-f-]{27})$/i.test(agent)))throw bad();
 if(name.startsWith('attachments ')&&agent!==undefined)throw bad();
 args=validate(def.input_schema,args);
 if(name==='read'&&(!args.requests&&(!args.record_id||!args.version)||args.requests&&(args.record_id!==undefined||args.version!==undefined)))throw bad();
 if(name==='read'&&args.requests&&(Object.keys(args).some(key=>key!=='requests')||args.requests.some(x=>!x.record_id||!x.version)))throw bad();
 let token=process.env.TORMIE_TOKEN;if(flags['token-stdin'])token=(await inputBytes(stdin)).trim();
 if(!client){const authority=await profile.authority({baseUrl:flags['base-url']??process.env.TORMIE_API_URL,token});client=new TormieClient(authority);client.expectedEmail=authority.expectedEmail;}
 else if(flags['token-stdin']||flags['base-url']!==undefined&&apiOrigin(flags['base-url'])!==client.origin)throw bad();
 const state=await workspaceStatus(client,{expectedUserId:flags['expected-user-id']??process.env.TORMIE_EXPECTED_USER_ID??client.expectedUserId,expectedEmail:flags['expected-email']??process.env.TORMIE_EXPECTED_EMAIL??client.expectedEmail});
 const pinned=Object.assign(Object.create(Object.getPrototypeOf(client)),client,{expectedUserId:state.account.id});
 for(const scope of [...def.required_scopes,...(args.include_memory?['space:read']:[])])if(state.effective_scopes&&!state.effective_scopes.includes(scope))throw new ApiError(403,'scope_denied');
 if (name.startsWith('attachments ')) {
  if (state.authentication.kind !== 'api') throw new CliError('api_token_required','Attachment reads require a scoped API token.','Use the linked read-only CLI profile.',403);
  return {handled:true,result:await readAttachments(pinned,args)};
 }
 if (name.startsWith('library ')) {
  if (agent !== undefined) throw new CliError('invalid_arguments','Library is shared across the account. Omit the Agent selector.');
  if (state.capabilities.shared_library !== true) throw new CliError('capability_unavailable','This service does not advertise the shared Library.');
  return {handled:true,result:await callLibraryClient(pinned,def.tool,args)};
 }
 if(name.startsWith('memory ')){
  if(state.capabilities.agent_space!==true)throw new CliError('capability_unavailable','This service does not advertise Agent Space.','Use a service supporting curated Memory reads.',503);
  return {handled:true,result:await memoryRead(pinned,name.split(' ')[1],args,agent)};
 }
 if(state.capabilities.card_tools!==true)throw new CliError('capability_unavailable','This service does not advertise shared card tools.','Inspect agent status; update the service before using rich knowledge commands.',503);
 const call=async(tool,input)=>(await withLibraryStatsCompatibility({name:tool,args:input,libraryAllowed:!agent,call:()=>pinned.callCardTool(tool,input,{...(agent?{agent}:{}),...(!agent&&state.authentication.kind==='session'?{scope:{kind:'library'}}:{})}),readMetadata:()=>pinned.notes({limit:1})})).result;
 if(def.tool)return {handled:true,result:await call(def.tool,args)};
 const {include_memory,byte_budget=12000,task='',...searchArgs}=args;
 const found=await call('tormie_notes_search',searchArgs);
 const pack=await call('tormie_context_build',{task,refs:found.items.map(x=>x.ref),byte_budget:Math.min(byte_budget-1024,4000)});
 const result={schema_version:1,kind:'tormie_context',context:pack,search:{coverage:found.coverage,next_cursor:found.next_cursor,recovery:{command:'search',argv:['search','--base-url',pinned.origin,'--expected-user-id',state.account.id,'--input-stdin'],input:{...searchArgs,...(agent?{agent}:{})}},effective_mode:found.effective_mode,semantic_available:found.semantic_available},byte_budget,known_gaps:['One bounded search page; previews are partial evidence.','Attachments are not read.']};
 if(include_memory){
  if(state.effective_scopes&&!state.effective_scopes.includes('space:read'))throw new ApiError(403,'scope_denied');
  if(state.capabilities.agent_space!==true)throw new CliError('capability_unavailable','Curated Memory is unavailable on this service.');
  result.memory=await memoryRead(pinned,'search',{limit:8},agent);
 }
 while(Buffer.byteLength(JSON.stringify(result))+1>byte_budget&&result.memory?.items.length){result.memory.items.pop();result.memory.coverage.returned=result.memory.items.length;result.memory.truncated=true;result.memory.restart_required=true;delete result.memory.next_cursor;}
 if(result.memory?.restart_required)result.known_gaps.push('Memory omitted for the total byte budget; run memory list/search separately.');
 if(Buffer.byteLength(JSON.stringify(result))+1>byte_budget)throw new CliError('output_budget_exceeded','The structured context metadata exceeds this byte budget.','Increase --byte-budget or reduce --limit.',413);
 return {handled:true,result};
}
function argumentValue(raw){try{return JSON.parse(raw);}catch{throw bad();}}
