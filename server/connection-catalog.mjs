import { sha } from './store.mjs';
import { queryTerms } from './tool-query.mjs';

// Presets describe setup entry points. Tool discovery and Agent grants own execution.
export const context7KeyEndpoint = 'https://mcp.context7.com/mcp';

const presets = [
 {id:'notion',name:'Notion',icon:'notion',mark:'N',category:'productivity',flow:'browser',recommended:true,
  description:'Find project notes and decisions in your Notion workspace.',
  access_summary:'Find and read selected pages. Approved tools may update pages.',
  url:'https://mcp.notion.com/mcp',auth_type:'oauth',source:'https://developers.notion.com/guides/mcp/build-mcp-client'},
 {id:'linear',name:'Linear',icon:'linear',mark:'L',category:'productivity',flow:'browser',recommended:true,
  description:'Look up issues, projects, and what your team is working on.',
  access_summary:'Search issues and projects. Approved tools may change issues.',
  url:'https://mcp.linear.app/mcp',auth_type:'oauth',source:'https://linear.app/docs/mcp'},
 {id:'gmail',name:'Gmail',icon:'gmail',mark:'M',category:'productivity',flow:'browser',recommended:true,
  description:'Find an email thread or prepare a reply.',
  access_summary:'Read mail and create drafts. Every send requires confirmation.',
  auth_type:'oauth'},
 {id:'context7-public',name:'Context7 Docs',icon:'context7',mark:'C7',category:'development',flow:'public',recommended:true,
  description:'Look up public library documentation and code examples.',
  access_summary:'Reads public documentation. No account required.',
  url:context7KeyEndpoint,auth_type:'none',source:'https://github.com/upstash/context7-vscode-extension'},
 {id:'context7',name:'Context7 account',icon:'context7',mark:'C7',category:'development',flow:'browser',recommended:false,
  description:'Use your Context7 account for private libraries and account limits.',
  access_summary:'Search documentation your Context7 account can access.',
  url:context7KeyEndpoint+'/oauth',auth_type:'oauth',source:'https://context7.com/docs/howto/oauth'},
 {id:'deepwiki',name:'DeepWiki',icon:'deepwiki',mark:'DW',category:'development',flow:'public',recommended:true,
  description:'Ask how a public repository is organized or how its code works.',
  access_summary:'Reads public repository documentation. No account required.',
  url:'https://mcp.deepwiki.com/mcp',auth_type:'none',source:'https://docs.devin.ai/work-with-devin/deepwiki-mcp'},
 {id:'github',name:'GitHub',icon:'github',mark:'GH',category:'development',flow:'credential',recommended:false,
  description:'Work with GitHub repositories, issues, and pull requests.',
  access_summary:'Uses a personal access token with the repository permissions you choose.',
  url:'https://api.githubcopilot.com/mcp/',auth_type:'bearer',source:'https://github.com/github/github-mcp-server/blob/main/docs/host-integration.md'},
 {id:'managed',name:'Tormie tools',icon:'managed',mark:'T',category:'other',flow:'managed',recommended:false,
  description:'Use tools configured by your Tormie operator.',
  access_summary:'Uses credentials managed by the operator.'}
];

export function connectionPresets({managedAvailable=false,gmailAvailable=false,accountLibrary=false}={}) {
 return presets.filter(preset=>accountLibrary || preset.id!=='gmail').map(preset=>{
  if(preset.flow==='managed')return {...preset,auth_type:'managed',available:managedAvailable,...(!managedAvailable?{reason:'Your Tormie operator needs to set up these tools.'}:{})};
  if(preset.id==='gmail')return {...preset,available:gmailAvailable,...(!gmailAvailable?{reason:'Your Tormie operator needs to set up Google authorization.'}:{})};
  return {...preset,available:true};
 });
}

// Sorting object keys makes invocation identities independent of JSON key order.
export function canonicalJSON(value) {
 if(Array.isArray(value))return '['+value.map(canonicalJSON).join(',')+']';
 if(value&&typeof value==='object')return '{'+Object.keys(value).sort().map(key=>JSON.stringify(key)+':'+canonicalJSON(value[key])).join(',')+'}';
 return JSON.stringify(value);
}
export function usableTool(tool) {
 if(!tool||typeof tool.name!=='string'||!tool.name||tool.name.length>200||/[\x00-\x1f\x7f]/.test(tool.name)||!tool.inputSchema||Array.isArray(tool.inputSchema)||tool.inputSchema.type!=='object')return false;
 if(Buffer.byteLength(JSON.stringify(tool.inputSchema))>8192)return false;
 let nodes=0;
 const safe=(value,depth=0)=>{
  if(++nodes>1500||depth>20)return false;
  if(!value||typeof value!=='object')return true;
  return Object.entries(value).every(([key,item])=>!['__proto__','prototype','constructor'].includes(key)&&(!(key==='$ref'||key==='$dynamicRef')||(typeof item==='string'&&item.startsWith('#')))&&safe(item,depth+1));
 };
 const object=value=>!!value&&typeof value==='object'&&!Array.isArray(value);
 const schema=value=>{
  if(typeof value==='boolean')return true;if(!object(value))return false;
  if(value.type!==undefined){const types=Array.isArray(value.type)?value.type:[value.type];if(!types.length||types.some(type=>!['object','array','string','number','integer','boolean','null'].includes(type)))return false;}
  if(value.required!==undefined&&(!Array.isArray(value.required)||value.required.some(name=>typeof name!=='string')||new Set(value.required).size!==value.required.length))return false;
  for(const key of ['properties','patternProperties','$defs','definitions','dependentSchemas'])if(value[key]!==undefined&&(!object(value[key])||!Object.values(value[key]).every(schema)))return false;
  for(const key of ['allOf','anyOf','oneOf','prefixItems'])if(value[key]!==undefined&&(!Array.isArray(value[key])||!value[key].length||!value[key].every(schema)))return false;
  for(const key of ['additionalProperties','unevaluatedProperties','not','if','then','else','contains','propertyNames'])if(value[key]!==undefined&&!schema(value[key]))return false;
  if(value.items!==undefined&&!(Array.isArray(value.items)?value.items.every(schema):schema(value.items)))return false;
  return true;
 };
 return safe(tool.inputSchema)&&schema(tool.inputSchema);
}
export function toolIdentity(row,tool) {
 return {function_name:'mcp_'+tool.name.replace(/[^A-Za-z0-9_-]/g,'_').slice(0,24)+'_'+sha(row.id+'\0'+tool.name).slice(0,32),generation:row.generation,schema_hash:sha(canonicalJSON({name:tool.name,inputSchema:tool.inputSchema}))};
}
const escapeRegExp=value=>value.replace(/[.*+?^${}()|[\]\\]/gu,'\\$&');
// A bridged word must match a whole word: "all" is not part of "install_app"
// and "read" is not part of "thread_reply". Camel case is split first so a
// name like "searchPages" still matches "search". An ordinary English
// inflection still counts, so "page" reaches "pages" and "list" reaches
// "listing"; the look-around rules above stay in force for every form.
const wordPattern=word=>new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(word)}(?:s|es|ed|ing)?(?![A-Za-z0-9])`,'u');
const normalize=text=>text.replace(/([a-z0-9])([A-Z])/gu,'$1_$2').toLowerCase();

export function selectTools(rows,query,limit=5) {
 if(typeof query!=='string'||query.length>1000)return [];
 const words=queryTerms(query);
 if(!words.length)return [];
 const patterns=words.map(wordPattern);
 const results=[];
 for(const row of rows)for(const tool of JSON.parse(row.tools).filter(usableTool)){
  const name=normalize(tool.name),description=normalize(String(tool.description||'')),service=normalize(row.name);
  const score=words.reduce((sum,word,index)=>sum+(name===word?12:patterns[index].test(name)?7:name.includes(word)&&word.length>=5?3:0)+(patterns[index].test(description)?2:description.includes(word)&&word.length>=5?1:0)+(patterns[index].test(service)?1:0),0);
  if(score)results.push({score,tool:{connection_id:row.id,service:row.name,name:tool.name,...toolIdentity(row,tool),description:String(tool.description||'').slice(0,1024),inputSchema:tool.inputSchema,requires_confirmation:row.preset_id==='gmail'&&tool.name==='gmail_send_message',auto_approved:!(row.preset_id==='gmail'&&tool.name==='gmail_send_message')&&JSON.parse(row.auto_approved_tools).includes(tool.name)}});
 }
 results.sort((a,b)=>b.score-a.score||a.tool.function_name.localeCompare(b.tool.function_name));
 const selected=[];let bytes=0;
 for(const {tool}of results){const size=Buffer.byteLength(JSON.stringify(tool));if(bytes+size>24576)continue;selected.push(tool);bytes+=size;if(selected.length>=Math.min(5,Math.max(1,Number.isInteger(limit)?limit:5)))break;}
 return selected;
}
