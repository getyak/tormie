import {recoverRead,replayableMCP,singleFlight,transientError} from '../packages/capabilities/connection-recovery.mjs';
import {ToolAttempt,replayableRead,withReadRecovery} from './tool-recovery.mjs';
import {requiresSingleApproval} from '../packages/capabilities/action-operation.mjs';
import { createCipheriv, createDecipheriv, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { closeSync, constants, fchmodSync, fstatSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { createNangoBroker } from './nango.mjs';
import { createNangoConnections } from './connection-nango.mjs';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { UnauthorizedError } from '@modelcontextprotocol/sdk/client/auth.js';
import { Fault, fail, sha, validateID } from './store.mjs';
import {resourceOperation,resourceOperations,fetchResource} from './dsh-mcp.mjs';
import { officialLinear, linearRead, officialFishAudio, fishAudioRead, presetConfirmation, catalogLimit, isGooglePreset, canonicalJSON, connectionPresets, context7KeyEndpoint, selectTools, toolIdentity, usableTool } from './connection-catalog.mjs';
import { fishSpeech, speechExtension, maxVoiceReplyBytes } from './fish-audio.mjs';
import { connectionNetwork } from './connections-network.mjs';
import { hasEncryptedConnectionData } from './connection-key-state.mjs';
import { GMAIL_TOOLS, gmailConfigured, gmailAuthorization, gmailExchange, gmailCall, gmailReview, emailReviewDigest, confirmEmailReview } from './gmail.mjs';

import { calendarTools, driveTools, workspaceCall, workspaceTool } from './google-workspace.mjs';

const googleServices=new Map([
 ['gmail',{url:'https://gmail.googleapis.com/',tools:GMAIL_TOOLS}],
 ['google-calendar',{url:'https://www.googleapis.com/calendar/v3/',tools:calendarTools}],
 ['google-drive',{url:'https://www.googleapis.com/drive/v3/',tools:driveTools}],
]);
const notionEndpoint=connectionPresets().find(p=>p.id==='notion').url;
const officialNotion=row=>row.account_library===1&&row.preset_id==='notion'&&row.auth_type==='oauth'&&row.url===notionEndpoint;
const pageReadKeys=new Map([
 ['notion-search',new Set(['query','query_type','data_source_url','page_url','teamspace_id','filters','sort','page_size','max_highlight_length','workspace'])],
 ['notion-list-pages',new Set(['source','limit','cursor','workspace'])],
 ['notion-fetch',new Set(['id','workspace','include_transcript','include_file_urls','include_discussions'])]
]);
// Only these operations on the verified preset qualify. Provider hints may
// narrow this list, but cannot turn an unknown operation into an automatic read.
function ordinaryPageRead(tool,args={}){
 const keys=pageReadKeys.get(tool?.name);
 if(!keys||requiresSingleApproval(tool)||tool.annotations?.readOnlyHint!==true||!args||
    !Object.keys(args).every(key=>keys.has(key)))return false;
 if(tool.name==='notion-search')return args.query_type===undefined||args.query_type==='internal';
 if(tool.name==='notion-fetch')return ['include_transcript','include_file_urls','include_discussions']
  .every(key=>args[key]===undefined||args[key]===false);
 return true;
}

// Public MCP servers also advertise resource operations. Only these named
// document queries qualify, with the provider's reviewed argument shapes.
const publicReads=new Map([
 ['context7-public',new Map([['resolve-library-id',['query','libraryName']],['query-docs',['libraryId','query','language','version']]])],
 ['deepwiki',new Map([['read_wiki_structure',['repoName']],['read_wiki_contents',['repoName']],['ask_wiki_question',['repoName','question']]])],
]);
const publicURLs=new Map(connectionPresets().filter(p=>p.flow==='public').map(p=>[p.id,p.url]));
function publicOperations(row){
 if(row.account_library===1&&row.auth_type==='none'&&publicURLs.get(row.preset_id)===row.url)return publicReads.get(row.preset_id);
}
function documentRead(keys,tool,args={}){
 // DeepWiki does not currently send annotations. An explicit risk hint
 // can deny automatic use even for one of the reviewed operations.
 if(!keys||requiresSingleApproval(tool)||tool.annotations?.readOnlyHint===false||
    !args||Array.isArray(args)||typeof args!=='object')return false;
 const properties=tool.inputSchema?.properties;
 if(!properties||!keys.filter(k=>!['language','version'].includes(k)).every(k=>Object.hasOwn(properties,k)))return false;
 if(!Object.entries(properties).every(([k,shape])=>keys.includes(k)&&(shape?.type==='string'||
    tool.name==='ask_wiki_question'&&k==='repoName'&&Array.isArray(shape?.anyOf)&&
    shape.anyOf.every(type=>type?.type==='string'||type?.type==='array'&&type.items?.type==='string'))))return false;
 return Object.entries(args).every(([k,value])=>keys.includes(k)&&Object.hasOwn(properties,k)&&
  (typeof value==='string'||tool.name==='ask_wiki_question'&&k==='repoName'&&Array.isArray(value)&&value.every(v=>typeof v==='string')));
}

// A catalog may supply its own audited contract for an unannotated tool.
// The automatic grant and the transport must agree about that exact shape.
function catalogRead(row,tool,args){
 return documentRead(publicOperations(row)?.get(tool.name),tool,args);
}
function readContract(row,tool,args){
 return replayableRead(row,tool,args) || catalogRead(row,tool,args);
}

function presetInitialAccess(preset){
 if(!preset)return null;
 if(isGooglePreset(preset.id))return 'google-tools';
 if(preset.id==='notion')return 'notion-pages';
 if(preset.id==='linear')return 'linear-issues';
 if(preset.id==='fish-audio')return 'fish-audio-voice';
 return publicReads.has(preset.id)?'public-docs':null;
}

function presetReview(row,agent,tool,args){
 if(isGooglePreset(row.preset_id)||officialLinear(row)||officialFishAudio(row))return presetConfirmation(row,tool,args);
 if(agent!=='tormie')return false;
 if(publicOperations(row)?.has(tool?.name))return !catalogRead(row,tool,args);
 if(!officialNotion(row))return false;
 // Never reuse permission for a mutation or an expanded page read.
 return tool?.annotations?.readOnlyHint!==true||pageReadKeys.has(tool.name)&&!ordinaryPageRead(tool,args);
}

const stamp=()=>new Date().toISOString();
const tokenValue=value=>typeof value==='string'&&value.length>0&&value.length<=8192&&!/[\s\x00-\x1f\x7f]/.test(value);
const stateValue=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{43}$/.test(value);
const equal=(a,b)=>typeof a==='string'&&typeof b==='string'&&Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
const problem={authorization_required:'Authorization is required. Reconnect this service.',unavailable:'The service could not provide usable tools. Check its availability and reconnect.',disconnected:'This service is disconnected.'};
function ownerKey(directory,db) {
 const path=join(directory,'connections.key');let fd;
 const retained=hasEncryptedConnectionData(db);
 if(!retained)try {fd=openSync(path,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);writeFileSync(fd,randomBytes(32));}
 catch(error){if(error.code!=='EEXIST')throw error;}
 finally{if(fd!==undefined)closeSync(fd);}
 fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);try{const info=fstatSync(fd);if(!info.isFile()||info.size!==32||(info.uid!==undefined&&process.getuid&&info.uid!==process.getuid()))throw new Error('Invalid connection key');fchmodSync(fd,0o600);return readFileSync(fd);}finally{closeSync(fd);}
}
function scrub(value,secrets=[],budget=256*1024) {
 // Inspect keys and decoded values; replacing serialized JSON alone misses
 // escaped characters and can produce invalid JSON. Common token encodings
 // are also redacted if a remote service reflects them in metadata/results.
 const strings=[...new Set(secrets.filter(x=>typeof x==='string'&&x.length>0).flatMap(x=>[x,encodeURIComponent(x),Buffer.from(x).toString('base64'),Buffer.from(x).toString('base64url')]))].sort((a,b)=>b.length-a.length);
 const text=value=>strings.reduce((result,secret)=>result.split(secret).join('[redacted]'),value);
 const walk=item=>typeof item==='string'?text(item):Array.isArray(item)?item.map(walk):item&&typeof item==='object'?Object.fromEntries(Object.entries(item).map(([key,value])=>[text(key),walk(value)])):item;
 const result=walk(value);if(Buffer.byteLength(JSON.stringify(result))>budget)fail(502,'connection_response_too_large','The service result exceeds the connection limit.');return result;
}
function credentialsSecrets(credentials) {return [credentials.bearer,credentials.tokens?.access_token,credentials.tokens?.refresh_token,credentials.client?.client_secret,credentials.verifier,credentials.nango?.binding?.token,credentials.nango?.binding?.link];}

function remoteBinding(value){
 if(value===undefined||value===null)return null;
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==4||!['task_id','lease_id','runtime_id','host_id'].every(key=>typeof value[key]==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(value[key])))fail(400,'invalid_remote_call_binding','Use an exact trusted task, host, lease and live runtime binding.');
 validateID(value.task_id);validateID(value.host_id);return canonicalJSON(value);
}
/** Owned connection catalog and execution boundary. The chat caller owns exact
 * tool approval; this module independently checks live ownership/session/policy.
 * Original records and conversation history are never read here. */
export function createConnectionRoutes({store,agents,config={},fetchImpl}={}) {
 const network=connectionNetwork({...config.connections,managed_endpoint:undefined},config.connections?.test_network?fetchImpl:undefined);const encryptionKey=ownerKey(config.directory||store.directory,store.db);
 const managed=config.managed_mcp;const managedAvailable=!!(managed?.url&&tokenValue(managed.token)&&managed.token.length>=16);
 const managedNetwork=managedAvailable?connectionNetwork({...config.connections,test_network:undefined,managed_endpoint:managed.url}):null;
 const networkFor=row=>{if(row.preset_id!=='managed')return network;if(!managedNetwork||row.url!==managedNetwork.parse(managed.url).href)fail(409,'connection_not_ready','The managed tool service changed. Add it again.');return managedNetwork;};
 const refreshOnce=singleFlight();
 // Delays are local to a live operation. No timers, arguments, browser URLs
 // or credentials are persisted. A new connection generation starts clean.
 const waiting=new Map();
 const waitKey=row=>row.id+':'+row.generation;
 function reportDelay(row){
  return ()=>{
   const key=waitKey(row);
   waiting.set(key,(waiting.get(key)??0)+1);
   return ()=>{const count=waiting.get(key)-1;if(count)waiting.set(key,count);else waiting.delete(key);};
  };
 }
 function requireGoogleLogin(row,session){
  stillActive(row,session);
  update(row,{status:'authorization_required',error:'Reconnect this Google account to continue.'});
 }
 function refreshFor(row,session){
  return (tokens,renew)=>refreshOnce(JSON.stringify([row.user_id,row.id,row.generation]),async()=>{
   const current=unseal(stillActive(row,session)).tokens;
   if(current && current.access_token!==tokens.access_token)return current;
   return renew();
  });
 }
 const operations=new Map();const broker=createNangoBroker({config:config.nango,fetchImpl});
 let capabilities=null;
 store.db.exec(`CREATE TABLE IF NOT EXISTS agent_connections(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),agent_id TEXT NOT NULL,name TEXT NOT NULL,url TEXT NOT NULL,auth_type TEXT NOT NULL,status TEXT NOT NULL,tools TEXT NOT NULL DEFAULT '[]',credentials TEXT,generation INTEGER NOT NULL DEFAULT 0,updated_at TEXT NOT NULL,error TEXT);
 CREATE INDEX IF NOT EXISTS agent_connection_owner ON agent_connections(user_id,agent_id);
 CREATE TABLE IF NOT EXISTS agent_connection_flows(hash TEXT PRIMARY KEY,connection_id TEXT NOT NULL,user_id TEXT NOT NULL,agent_id TEXT NOT NULL,session_hash TEXT NOT NULL,origin TEXT NOT NULL,generation INTEGER NOT NULL,expires_at TEXT NOT NULL,issuer TEXT,require_iss INTEGER NOT NULL DEFAULT 0);
 CREATE TABLE IF NOT EXISTS agent_connection_requests(user_id TEXT NOT NULL,agent_id TEXT NOT NULL,route TEXT NOT NULL,key TEXT NOT NULL,input_hash TEXT NOT NULL,connection_id TEXT NOT NULL,PRIMARY KEY(user_id,agent_id,route,key));`);
 const flowColumns=new Set(store.db.prepare('PRAGMA table_info(agent_connection_flows)').all().map(x=>x.name));if(!flowColumns.has('issuer'))store.db.exec('ALTER TABLE agent_connection_flows ADD COLUMN issuer TEXT');if(!flowColumns.has('require_iss'))store.db.exec('ALTER TABLE agent_connection_flows ADD COLUMN require_iss INTEGER NOT NULL DEFAULT 0');
 const connectionColumns=new Set(store.db.prepare('PRAGMA table_info(agent_connections)').all().map(x=>x.name));for(const [name,definition]of [['enabled','INTEGER NOT NULL DEFAULT 1'],['auto_approved_tools',"TEXT NOT NULL DEFAULT '[]'"],['preset_id','TEXT'],['initial_access','TEXT']])if(!connectionColumns.has(name))store.db.exec(`ALTER TABLE agent_connections ADD COLUMN ${name} ${definition}`);
 store.db.exec(`CREATE TABLE IF NOT EXISTS connection_grants(connection_id TEXT NOT NULL, user_id TEXT NOT NULL, agent_id TEXT NOT NULL, enabled INTEGER NOT NULL, tools TEXT NOT NULL, auto_approved_tools TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(connection_id,agent_id));
 CREATE TABLE IF NOT EXISTS connection_calls(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,agent_id TEXT NOT NULL,connection_id TEXT NOT NULL,session_hash TEXT NOT NULL,origin TEXT NOT NULL,name TEXT NOT NULL,arguments TEXT NOT NULL,sources TEXT NOT NULL,review TEXT,generation INTEGER NOT NULL,schema_hash TEXT NOT NULL,grant_revision INTEGER NOT NULL,status TEXT NOT NULL,created_at TEXT NOT NULL,expires_at TEXT NOT NULL,result TEXT,prepare_key TEXT NOT NULL,input_hash TEXT NOT NULL,UNIQUE(user_id,agent_id,connection_id,prepare_key));
 CREATE TABLE IF NOT EXISTS connection_dispatch_claims(receipt TEXT PRIMARY KEY,created_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS connection_call_decisions(call_id TEXT NOT NULL,key TEXT NOT NULL,input_hash TEXT NOT NULL,PRIMARY KEY(call_id,key));`);
 if(!store.db.prepare('PRAGMA table_info(connection_calls)').all().some(column=>column.name==='remote_binding'))store.db.exec('ALTER TABLE connection_calls ADD COLUMN remote_binding TEXT');
 if(!store.db.prepare('PRAGMA table_info(connection_calls)').all().some(column=>column.name==='confirmed_review_digest'))store.db.exec('ALTER TABLE connection_calls ADD COLUMN confirmed_review_digest TEXT');
 store.db.prepare("UPDATE connection_calls SET status='uncertain' WHERE status='dispatching'").run();
 if(!connectionColumns.has('account_library')) {store.db.exec('ALTER TABLE agent_connections ADD COLUMN account_library INTEGER NOT NULL DEFAULT 0');store.db.exec(`INSERT INTO connection_grants(connection_id,user_id,agent_id,enabled,tools,auto_approved_tools) SELECT id,user_id,agent_id,enabled,tools,auto_approved_tools FROM agent_connections`);}
 const accountOwned=(user,id)=>{const row=store.db.prepare('SELECT * FROM agent_connections WHERE user_id=? AND id=?').get(user,validateID(id));if(!row)fail(404,'not_found','Connection not found.');return row;};
 const grant=(user,agent,id)=>store.db.prepare('SELECT * FROM connection_grants WHERE user_id=? AND agent_id=? AND connection_id=?').get(user,agent,id);
 const grantColumns=new Set(store.db.prepare('PRAGMA table_info(connection_grants)').all().map(x=>x.name));if(!grantColumns.has('legacy_full')){store.db.exec('ALTER TABLE connection_grants ADD COLUMN legacy_full INTEGER NOT NULL DEFAULT 0');store.db.exec("UPDATE connection_grants SET legacy_full=1 WHERE EXISTS (SELECT 1 FROM agent_connections c WHERE c.id=connection_id AND c.account_library=0 AND c.agent_id=connection_grants.agent_id) AND (json_array_length(tools)=0 OR json_type(tools,'$[0]')='object')");}
 const grantNames=(g)=>JSON.parse(g.tools).map(x=>typeof x==='string'?x:x.name);
 const legacyFull=(row,g,agent)=>row.account_library===0&&row.agent_id===agent&&!!g.legacy_full;
 const binding=(user,agent,id)=>{const row=accountOwned(user,id),g=grant(user,agent,id);if(!g)fail(404,'not_found','Connection not found for this agent.');return {row,g};};
 const seal=(row,value)=>{const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',encryptionKey,iv);cipher.setAAD(Buffer.from(`${row.user_id}:${row.agent_id}:${row.id}`));const body=Buffer.concat([cipher.update(JSON.stringify(value)),cipher.final()]);return Buffer.concat([iv,cipher.getAuthTag(),body]).toString('base64');};
 const unseal=row=>{if(!row.credentials)return {};try{const bytes=Buffer.from(row.credentials,'base64'),decipher=createDecipheriv('aes-256-gcm',encryptionKey,bytes.subarray(0,12));decipher.setAAD(Buffer.from(`${row.user_id}:${row.agent_id}:${row.id}`));decipher.setAuthTag(bytes.subarray(12,28));return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)),decipher.final()]).toString());}catch{fail(503,'connection_key_unavailable','Stored connection access could not be opened. Disconnect and add the service again.');}};
 const owned=(user,agent,id)=>{const row=store.db.prepare('SELECT * FROM agent_connections WHERE user_id=? AND agent_id=? AND id=?').get(user,agent,validateID(id));if(!row)fail(404,'not_found','Connection not found for this agent.');return row;};
 const view=row=>({id:row.id,name:row.name,url:row.preset_id==='managed'?'https://tormie.com/connections/managed':row.url,...(row.preset_id?{preset_id:row.preset_id}:{}),enabled:!!row.enabled,auto_approved_tools:JSON.parse(row.auto_approved_tools),status:row.status,auth_type:row.auth_type,...(unseal(row).nango?{authorization_provider:'nango'}:{}),...(nango.pending(row)?{broker_cleanup_pending:true}:{}),tools:JSON.parse(row.tools).map(tool=>({...tool,schema_hash:toolIdentity(row,tool).schema_hash,requires_confirmation:requiresSingleApproval(tool)||presetConfirmation(row,tool)})),updated_at:row.updated_at,...(waiting.has(waitKey(row))&&row.status!=='disconnected'?{retrying:true,error:'Waiting for the service. Retrying automatically.'}:row.error?{error:row.error}:{})});
 const accountView=row=>({...view(row),...(isGooglePreset(row.preset_id)&&row.credentials&&unseal(row).account?{account:unseal(row).account}:{}),account_owned:true,kind:row.preset_id==='gmail'?'gmail':'mcp',generation:row.generation,grants:store.db.prepare('SELECT * FROM connection_grants WHERE connection_id=? AND user_id=? ORDER BY agent_id').all(row.id,row.user_id).map(g=>({agent_id:g.agent_id,enabled:!!g.enabled,tools:grantNames(g),auto_approved_tools:JSON.parse(g.auto_approved_tools),revision:g.revision}))});
 const requireSession=session=>{if(!session)fail(401,'unauthorized','Sign in to manage connections.');if(session.kind!=='session')fail(403,'session_required','Use an interactive sign-in to manage connections.');if(!session.hash||!store.db.prepare("SELECT 1 FROM sessions WHERE hash=? AND user_id=? AND kind='session' AND expires_at>?").get(session.hash,session.user_id,stamp()))fail(401,'session_expired','Sign in to manage connections.');};
 const stillActive=(row,session)=>{const current=owned(row.user_id,row.agent_id,row.id);if(current.generation!==row.generation||current.status==='disconnected')fail(409,'connection_disconnected','This service was disconnected. Add it again to grant access.');requireSession(session);return current;};
 const update=(row,values)=>{const fields=Object.keys(values);const result=store.db.prepare(`UPDATE agent_connections SET ${fields.map(x=>x+'=?').join(',')},updated_at=? WHERE id=? AND user_id=? AND agent_id=? AND generation=? AND status!='disconnected'`).run(...Object.values(values),stamp(),row.id,row.user_id,row.agent_id,row.generation);if(!result.changes)fail(409,'connection_disconnected','This service was disconnected.');};
 const persist=(row,credentials,session)=>{stillActive(row,session);update(row,{credentials:seal(row,credentials)});};
 function requestKey(request,key) {const value=typeof key==='function'?key(request):request.headers['idempotency-key'];if(typeof value!=='string'||!value||value.length>200)fail(400,'idempotency_required','A bounded Idempotency-Key is required.');return value;}
 const hashInput=input=>createHmac('sha256',encryptionKey).update(canonicalJSON(input)).digest('hex');
 function priorRequest(user,agent,route,key,input){const prior=store.db.prepare('SELECT * FROM agent_connection_requests WHERE user_id=? AND agent_id=? AND route=? AND key=?').get(user,agent,route,key);if(prior&&prior.input_hash!==hashInput(input))fail(409,'idempotency_mismatch','This request key was used for different content.');return prior;}
 const remember=(row,route,key,input)=>store.db.prepare('INSERT INTO agent_connection_requests VALUES(?,?,?,?,?,?)').run(row.user_id,row.agent_id,route,key,hashInput(input),row.id);
 function serviceOrigin(origin){let url;try{url=new URL(origin);}catch{fail(400,'invalid_origin','Open connections from the configured Tormie service.');}const local=process.env.NODE_TEST_CONTEXT&&url.protocol==='http:'&&url.hostname==='127.0.0.1';if(url.username||url.password||url.search||url.hash||url.pathname!=='/'||(url.protocol!=='https:'&&!local))fail(400,'invalid_origin','OAuth requires an HTTPS Tormie service origin.');if(config.public_url&&new URL(config.public_url).origin!==url.origin)fail(400,'invalid_origin','Open connections from the configured Tormie service.');return url.origin;}
 function createProvider(row,session,origin,credentials,allowAuthorization=true,secretHistory=[]){
  const redirect=serviceOrigin(origin)+'/api/v1/connections/oauth/callback';let authorizationURL;
  const provider={redirectUrl:redirect,clientMetadata:{client_name:'Tormie',redirect_uris:[redirect],grant_types:['authorization_code','refresh_token'],response_types:['code'],token_endpoint_auth_method:'none'},
   clientInformation:()=>credentials.client,saveClientInformation:value=>{credentials.client=value;persist(row,credentials,session);},
   tokens:()=>credentials.tokens,saveTokens:value=>{secretHistory.push(value.access_token,value.refresh_token);credentials.tokens=value;persist(row,credentials,session);},
   saveCodeVerifier:value=>{credentials.verifier=value;persist(row,credentials,session);},codeVerifier:()=>{if(!credentials.verifier)fail(400,'oauth_invalid_flow','Start the connection again.');return credentials.verifier;},
   discoveryState:()=>credentials.discovery,saveDiscoveryState:async value=>{for(const endpoint of [value.authorizationServerUrl,value.resourceMetadataUrl,value.authorizationServerMetadata?.authorization_endpoint,value.authorizationServerMetadata?.token_endpoint,value.authorizationServerMetadata?.registration_endpoint].filter(Boolean))await network.validate(endpoint);const issuer=value.authorizationServerMetadata?.issuer;if(typeof issuer!=='string'||!value.resourceMetadata||new URL(issuer).href!==new URL(value.authorizationServerUrl).href)fail(502,'oauth_issuer_mismatch','The authorization service could not be verified.');credentials.discovery=value;persist(row,credentials,session);},
   invalidateCredentials:scope=>{if(scope==='all'){delete credentials.client;delete credentials.tokens;delete credentials.verifier;delete credentials.discovery;}else if(scope==='client')delete credentials.client;else if(scope==='tokens')delete credentials.tokens;else if(scope==='verifier')delete credentials.verifier;else if(scope==='discovery')delete credentials.discovery;persist(row,credentials,session);},
   state:()=>{if(!allowAuthorization)fail(401,'authorization_required',problem.authorization_required);const state=randomBytes(32).toString('base64url');store.db.prepare('DELETE FROM agent_connection_flows WHERE connection_id=? OR expires_at<=?').run(row.id,stamp());store.db.prepare('INSERT INTO agent_connection_flows VALUES(?,?,?,?,?,?,?,?,?,?)').run(sha(state),row.id,row.user_id,row.agent_id,session.hash,serviceOrigin(origin),row.generation,new Date(Date.now()+600000).toISOString(),credentials.discovery.authorizationServerMetadata.issuer,credentials.discovery.authorizationServerMetadata.authorization_response_iss_parameter_supported===true?1:0);return state;},
   redirectToAuthorization:async url=>{if(!allowAuthorization)fail(401,'authorization_required',problem.authorization_required);await network.validate(url);credentials.authorization_url=String(url);persist(row,credentials,session);authorizationURL=serviceOrigin(origin)+'/api/v1/connections/oauth/start?state='+encodeURIComponent(url.searchParams.get('state'));}
  };return {provider,get authorizationURL(){return authorizationURL;}};
 }
 const nango=createNangoConnections({store,broker,encryptionKey,seal,unseal,persist,update,accountOwned,view,requireSession,serviceOrigin,discover});
 async function withClient(row,session,origin,work,{code,allowAuthorization=true,invocation=false,reviewedTool,signal:callerSignal,onConfirmed,checkContext}={}) {
  const attempt=new ToolAttempt(!!reviewedTool);
  if(operations.has(row.id)){
   if(invocation)throw attempt.interrupted();
   fail(409,'connection_busy','This connection is already processing a request.');
  }
  stillActive(row,session);
  const selectedNetwork=networkFor(row);const controller=new AbortController();const signal=callerSignal?AbortSignal.any([controller.signal,callerSignal]):controller.signal;signal.throwIfAborted();operations.set(row.id,controller);let deadline=setTimeout(()=>controller.abort(),network.timeout);deadline.unref();let expires=Date.now()+network.timeout,temporary=false;let callPhase=false;const activeFetch=async(url,init)=>{
   // Count handoffs to the endpoint, not SDK initialization, credential
   // lookups, or time spent waiting for an approval.
   // An OAuth challenge can add its own HTTP POSTs while a call is active.
   // Count only the JSON-RPC operation, never the token exchange.
   const operation=callPhase && init.method==='POST' &&
    !new Headers(init.headers).get('content-type')?.startsWith('application/x-www-form-urlencoded');
   if(operation)attempt.dispatch();
   const response=await (callPhase?selectedNetwork.fetchCall:selectedNetwork.fetch)(url,init);
   return !callPhase||operation ? attempt.response(response) : response;
  };
  const credentials=unseal(row);const secretHistory=credentialsSecrets(credentials);if(code)secretHistory.push(code);let oauth;
  const transport=new StreamableHTTPClientTransport(new URL(row.url),{...(row.auth_type==='oauth'&&!credentials.nango?{authProvider:(oauth=createProvider(row,session,origin,credentials,allowAuthorization,secretHistory)).provider}:{}),requestInit:{redirect:'manual',...(row.auth_type==='bearer'?{headers:{Authorization:'Bearer '+credentials.bearer}}:{})},redirectPolicy:'follow',reconnectionOptions:{maxRetries:0,initialReconnectionDelay:1000,maxReconnectionDelay:1000,reconnectionDelayGrowFactor:1},fetch:async(url,init)=>{
   const check=()=>{stillActive(row,session);checkContext?.();};
   const request={...init,signal:AbortSignal.any([signal,...(init?.signal?[init.signal]:[])])};
   const send=async()=>{
    check();
    if(!credentials.nango)return activeFetch(url,request);
    if(!broker||!credentials.nango.remote)fail(401,'authorization_required',problem.authorization_required);
    await selectedNetwork.validate(url,{endpoint:true});
    return broker.authorizedFetch({...credentials.nango.binding,remote:credentials.nango.remote},url,request,activeFetch,{check,onCredential:token=>secretHistory.push(token)});
   };
   const safe=replayableMCP(request,callPhase?reviewedTool:null);
   try{
    const response=safe?await recoverRead(send,{signal:request.signal,deadline:expires,onDelay:reportDelay(row)}):await send();
    if([408,429,500,502,503,504].includes(response.status))temporary=true;
    // An SDK authentication challenge can automatically resend the JSON-RPC
    // message. Do not let that happen to an unreviewed call or a write.
    if(callPhase&&!safe&&[401,403].includes(response.status)){
     await response.body?.cancel();
     fail(401,'authorization_required',problem.authorization_required);
    }
    return response;
   }catch(error){if(transientError(error))temporary=true;throw error;}
  }});
  const client=new Client({name:'tormie-connections',version:'1.0.0'},{capabilities:{}});client.onerror=()=>{};
  try {if(code)await transport.finishAuth(code);await client.connect(transport,{timeout:network.timeout,signal});stillActive(row,session);if(invocation){callPhase=true;expires=Date.now()+selectedNetwork.callTimeout;clearTimeout(deadline);deadline=setTimeout(()=>controller.abort(),selectedNetwork.callTimeout);deadline.unref();}const value=await work(client,credentials,signal,secretHistory);onConfirmed?.(value);stillActive(row,session);return value;}
  catch(error){if(error instanceof Fault&&['connection_disconnected','session_expired','connection_disabled','connection_approval_required','connection_tool_changed'].includes(error.code))throw error;const authorization=!!oauth?.authorizationURL;const status=authorization||error instanceof UnauthorizedError||[401,403].includes(error.code)||error.code==='authorization_required'?'authorization_required':'unavailable';stillActive(row,session);const uncertain=invocation&&attempt.attempts>0&&!reviewedTool;
   if(callerSignal?.aborted)throw error;
   if(!authorization&&status==='unavailable'&&row.status==='connected'&&(temporary||signal.aborted)){
    // Preserve a previously verified catalog and its exact grants through a
    // transient outage. The next invocation still initializes a fresh client.
    update(row,{error:'The last request was interrupted. The next request will check the service again.'});
    if(invocation)throw attempt.interrupted(error,signal.aborted);
    fail(503,'connection_temporarily_unavailable','The service is temporarily unavailable. Try again shortly.');
   }
   const message=uncertain?'The tool call may have reached the service. Inspect its external outcome before approving another call.':problem[status];
   update(row,{status,tools:'[]',error:message});
   if(authorization)return {connection:view(owned(row.user_id,row.agent_id,row.id)),authorization_url:oauth.authorizationURL};
   if(invocation)throw attempt.interrupted(error,false,status);
   fail(502,'connection_failed',message);}
  finally {clearTimeout(deadline);controller.abort();await client.close().catch(()=>{});await transport.close().catch(()=>{});operations.delete(row.id);}
 }
 // An interrupted provider handshake must not leave a permanent spinner.
 function expireHandshakes(){
  store.db.prepare(`UPDATE agent_connections SET error='Authorization expired. Reconnect to continue.',updated_at=?
    WHERE status='authorization_required' AND error IS NULL AND updated_at<? AND NOT EXISTS
    (SELECT 1 FROM agent_connection_flows f WHERE f.connection_id=agent_connections.id AND f.expires_at>?)`)
    .run(stamp(),new Date(Date.now()-600000).toISOString(),stamp());
  store.db.prepare(`UPDATE agent_connections SET status='unavailable',generation=generation+1,
    error='Connection interrupted. Reconnect to try again.',updated_at=?
    WHERE status='connecting' AND updated_at<? AND NOT EXISTS
    (SELECT 1 FROM agent_connection_flows f WHERE f.connection_id=agent_connections.id AND f.expires_at>?)`)
    .run(stamp(),new Date(Date.now()-600000).toISOString(),stamp());
 }
 expireHandshakes();
 const handshakeTimer=setInterval(expireHandshakes,60000);handshakeTimer.unref();
 async function discover(row,session,origin,options={}) {
  try{return await discoverActive(row,session,origin,options);}
  catch(error){
   if(row.status==='connecting' && error.code!=='connection_busy'){
    store.db.prepare("UPDATE agent_connections SET status='unavailable',error=?,updated_at=? WHERE id=? AND user_id=? AND generation=? AND status='connecting'")
      .run('Connection interrupted. Reconnect to try again.',stamp(),row.id,row.user_id,row.generation);
   }
   throw error;
  }
 }
 async function discoveredTools(client,signal,row){
  const offered=client.getServerCapabilities();
  const tools=[];
  let cursor;
  if(offered?.tools||!offered?.resources)for(let page=0;page<5;page++){
   const result=await client.listTools(cursor?{cursor}:{},{timeout:network.timeout,signal});
   tools.push(...result.tools);
   if(tools.length>catalogLimit(row))fail(502,'connection_tool_limit','The service exposes too many tools for this connection.');
   cursor=result.nextCursor;
   if(!cursor)break;
   if(page===4)fail(502,'connection_tool_limit','The service exposes too many tool pages.');
  }
  if(tools.some(tool=>resourceOperation(tool.name)))fail(502,'connection_tool_conflict','Reserved resource operation.');
  if(offered?.resources)tools.push(...resourceOperations.map(op=>op.tool));
  if(!tools.length)fail(502,'no_connection_tools',problem.unavailable);
  return tools;
 }
 // Consume the setup choice atomically with the first successful catalog.
 // Existing accounts, reconnections and Agent setup proposals never opt in.
 function applyInitialAccess(row,credentials,tools){
  if(!row.initial_access||row.agent_id!=='tormie'||!capabilities||grant(row.user_id,'tormie',row.id))return;
  const notion=row.initial_access==='notion-pages'&&officialNotion(row)&&(credentials.tokens?.access_token||credentials.nango?.remote);
  const docs=row.initial_access==='public-docs'&&publicOperations(row);
  const google=row.initial_access==='google-tools'&&googleServices.get(row.preset_id)?.url===row.url&&
   row.account_library===1&&row.auth_type==='oauth'&&credentials.account?.email&&credentials.tokens?.access_token;
  const linear=row.initial_access==='linear-issues'&&officialLinear(row)&&(credentials.tokens?.access_token||credentials.nango?.remote||credentials.bearer);
  const fish=row.initial_access==='fish-audio-voice'&&officialFishAudio(row)&&(credentials.tokens?.access_token||credentials.nango?.remote);
  if(!notion&&!docs&&!google&&!linear&&!fish)return;
  const previous=capabilities.rawAgent(row.user_id,'tormie');
  if(previous.mode!=='custom'||previous.setup.connections.some(c=>c.id===row.id))return;
  const names=[...new Set(tools.map(t=>t.name))];
  if(names.length!==tools.length||names.length>catalogLimit(row))return;
  const automatic=tools.filter(tool=>{
   if(google)return tool.annotations?.readOnlyHint===true&&!requiresSingleApproval(tool);
   if(linear)return linearRead(tool);
   if(fish)return fishAudioRead(tool);
   return notion?ordinaryPageRead(tool):catalogRead(row,tool);
  }).map(t=>t.name);
  store.db.prepare('INSERT INTO connection_grants(connection_id,user_id,agent_id,enabled,tools,auto_approved_tools,revision,legacy_full) VALUES(?,?,?,1,?,?,0,0)')
   .run(row.id,row.user_id,'tormie',JSON.stringify(names),JSON.stringify(automatic));
  capabilities.legacyOverride(row.user_id,'tormie',row.id,previous);
  if(store.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='connection_setup_requests'").get())
   store.db.prepare("UPDATE connection_setup_requests SET status='complete',revision=revision+1 WHERE connection_id=? AND user_id=? AND agent_id='tormie' AND kind='setup' AND status='connection_created' AND EXISTS(SELECT 1 FROM sessions WHERE sessions.user_id=connection_setup_requests.user_id AND sessions.hash=connection_setup_requests.requester_hash AND sessions.expires_at>?)").run(row.id,row.user_id,stamp());
 }
 async function discoverActive(row,session,origin,options={}) {
  const pending=await nango.prepare(row,session,origin,options);if(pending)return pending;row=accountOwned(row.user_id,row.id);
  try{return await withClient(row,session,origin,async(client,credentials,signal,secretHistory)=>{
   const tools=await discoveredTools(client,signal,row);
   const sanitized=scrub(tools.map(tool=>({name:tool.name,...(tool.description?{description:tool.description.slice(0,4096)}:{}),inputSchema:tool.inputSchema,...(tool.annotations?{annotations:tool.annotations}:{})})),[...secretHistory,...credentialsSecrets(credentials)],officialLinear(row)?1024*1024:undefined).filter(t=>usableTool(t,row));if(!sanitized.length)fail(502,'no_connection_tools',problem.unavailable);
   const previous=new Map(JSON.parse(row.tools).filter(t=>usableTool(t,row)).map(tool=>[tool.name,toolIdentity(row,tool).schema_hash]));const current=stillActive(row,session);const grants=JSON.parse(current.auto_approved_tools).filter(name=>sanitized.some(tool=>usableTool(tool,row)&&tool.name===name&&previous.get(name)===toolIdentity(row,tool).schema_hash));
   const next=new Map(sanitized.map(tool=>[tool.name,toolIdentity(row,tool).schema_hash]));const catalogChanged=previous.size!==next.size||[...previous].some(([name,hash])=>next.get(name)!==hash);const nextGeneration=row.generation+(catalogChanged?1:0);
   store.transaction(()=>{update(row,{status:'connected',initial_access:null,tools:JSON.stringify(sanitized),auto_approved_tools:JSON.stringify(grants),error:null,generation:nextGeneration});
    for(const g of store.db.prepare('SELECT * FROM connection_grants WHERE connection_id=?').all(row.id)){const selected=grantNames(g);const changed=selected.some(name=>previous.get(name)!==next.get(name));if(changed){const auto=JSON.parse(g.auto_approved_tools).filter(name=>previous.get(name)&&previous.get(name)===next.get(name));store.db.prepare('UPDATE connection_grants SET auto_approved_tools=?,revision=revision+1 WHERE connection_id=? AND agent_id=?').run(JSON.stringify(auto),row.id,g.agent_id);}}
    applyInitialAccess(current,credentials,sanitized);
   });row.generation=nextGeneration;
   return {connection:view(owned(row.user_id,row.agent_id,row.id))};
  },options);}catch(error){if(error.code==='connection_failed')return {connection:view(owned(row.user_id,row.agent_id,row.id))};throw error;}
 }
 /** Discover what a public MCP address actually exposes without storing it.
  * No credential is sent or accepted: a preview can only read a service that
  * needs none, and the tools it returns are metadata for the owner's choice. */
 async function previewTools(value){
  const href=network.parse(value,{endpoint:true}).href;await network.validate(href,{endpoint:true});
  const controller=new AbortController();const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(network.timeout)]);
  const expires=Date.now()+network.timeout;
  const transport=new StreamableHTTPClientTransport(new URL(href),{requestInit:{redirect:'manual'},redirectPolicy:'follow',reconnectionOptions:{maxRetries:0,initialReconnectionDelay:1000,maxReconnectionDelay:1000,reconnectionDelayGrowFactor:1},fetch:async(url,init)=>{
   const combined=AbortSignal.any([signal,...(init?.signal?[init.signal]:[])]);
   const send=()=>network.fetch(url,{...init,signal:combined});
   return replayableMCP(init)?recoverRead(send,{signal:combined,deadline:expires}):send();
  }});
  const client=new Client({name:'tormie-connections-preview',version:'1.0.0'},{capabilities:{}});client.onerror=()=>{};
  try{
   await client.connect(transport,{timeout:network.timeout,signal});
   const tools=await discoveredTools(client,signal);
   const sanitized=scrub(tools.map(tool=>({name:tool.name,...(tool.description?{description:tool.description.slice(0,4096)}:{}),inputSchema:tool.inputSchema,...(tool.annotations?{annotations:tool.annotations}:{})}))).filter(usableTool);
   if(!sanitized.length)fail(502,'no_connection_tools',problem.unavailable);
   return {url:href,tools:sanitized};
  }catch(error){if(error instanceof Fault)throw error;fail(502,'connection_failed',problem.unavailable);}
  finally{controller.abort();await client.close().catch(()=>{});await transport.close().catch(()=>{});}
 }
 /** One owner-initiated call that keeps the receipt a chat call keeps. The
  * action that started it is the approval for this exact tool and arguments,
  * so the prepared row, the dispatch claim and the stored result are the same
  * rows a reviewed chat call writes. */
 async function callWithReceipt({user,agent,connection_id,name,arguments:args,key,session_hash,origin}){
  const session=store.db.prepare("SELECT * FROM sessions WHERE hash=? AND user_id=? AND kind='session' AND expires_at>?").get(session_hash||'',user,stamp());requireSession(session);agents.resolve(user,agent);
  if(typeof name!=='string'||!args||typeof args!=='object'||Array.isArray(args)||Buffer.byteLength(JSON.stringify(args))>32768)fail(400,'invalid_connection_arguments','Provide bounded tool arguments.');
  const policy=toolPolicy(user,agent,connection_id,name);if(!policy.enabled)fail(409,'connection_disabled','Enable this tool before calling it.');
  const review=await reviewTool(user,agent,connection_id,name,args);
  const current=toolPolicy(user,agent,connection_id,name);if(!current.enabled||current.generation!==policy.generation||current.schema_hash!==policy.schema_hash||current.grant_revision!==policy.grant_revision)fail(409,'connection_tool_changed','The tool grant changed. Review again.');
  requireSession(session);
  const callID=randomUUID();
  store.db.prepare("INSERT INTO connection_calls(id,user_id,agent_id,connection_id,session_hash,origin,name,arguments,sources,review,generation,schema_hash,grant_revision,status,created_at,expires_at,result,prepare_key,input_hash,remote_binding) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run(callID,user,agent,connection_id,session.hash,serviceOrigin(origin),name,JSON.stringify(args),'[]',review?JSON.stringify(review):null,policy.generation,policy.schema_hash,policy.grant_revision,'prepared',stamp(),new Date(Date.now()+600000).toISOString(),null,key,hashInput({name,arguments:args,sources:[]}),null);
  if(!store.db.prepare("UPDATE connection_calls SET status='dispatching' WHERE id=? AND status='prepared' AND expires_at>?").run(callID,stamp()).changes)fail(409,'tool_already_decided','This call is no longer awaiting a decision.');
  try{
   const result=await invokeTool({user,agent,connection_id,name,arguments:args,key:'prepared:'+callID,session_hash:session.hash,origin,expected_generation:policy.generation,expected_schema_hash:policy.schema_hash,reviewed_call:{call_id:callID},check_context:()=>{requireSession(session);const live=toolPolicy(user,agent,connection_id,name);if(!live.enabled||live.generation!==policy.generation||live.schema_hash!==policy.schema_hash||live.grant_revision!==policy.grant_revision)fail(409,'connection_tool_changed','The tool grant changed. Review again.');}});
   store.db.prepare("UPDATE connection_calls SET status='complete',result=? WHERE id=? AND status='dispatching'").run(JSON.stringify(result),callID);
   return {call_id:callID,result};
  }catch(error){store.db.prepare("UPDATE connection_calls SET status='uncertain' WHERE id=? AND status='dispatching'").run(callID);throw error;}
 }
 function reviewTool(user,agent,id,name,args){const policy=toolPolicy(user,agent,id,name);if(!policy.enabled)fail(409,'connection_disabled','Enable this tool before calling it.');const row=accountOwned(user,id);if(isGooglePreset(row.preset_id)&&row.preset_id!=='gmail')workspaceTool(row.preset_id,name,args);if(row.preset_id==='gmail'&&name==='gmail_search'){if(!args||typeof args!=='object'||Array.isArray(args)||Object.keys(args).some(k=>!['query','limit'].includes(k))||typeof args.query!=='string'||!args.query.isWellFormed()||!args.query.length||args.query.length>2000||(args.limit!==undefined&&(!Number.isInteger(args.limit)||args.limit<1||args.limit>20)))fail(400,'invalid_gmail_arguments','Provide valid Gmail search arguments.');}if(row.preset_id==='gmail'&&name==='gmail_read_thread'){if(!args||typeof args!=='object'||Array.isArray(args)||Object.keys(args).some(k=>k!=='thread_id')||typeof args.thread_id!=='string'||!/^[A-Za-z0-9_-]{1,200}$/.test(args.thread_id))fail(400,'invalid_gmail_arguments','Provide a valid Gmail thread.');}if(row.preset_id==='gmail'&&['gmail_send_message','gmail_create_draft'].includes(name)){const account=unseal(row).account;if(!account?.email)fail(409,'connection_not_ready','Reconnect Gmail to verify the sending account.');return {...gmailReview(args),from:account.email};}return null;}
 function toolPolicy(user,agent,id,name,args){
  agents.resolve(user,agent);const {row,g}=binding(user,agent,id),tool=JSON.parse(row.tools).find(tool=>tool.name===name&&usableTool(tool,row));
  const enabled=!!g.enabled&&row.status==='connected'&&!!tool&&(!capabilities||capabilities.allowsTool(user,agent,row.id,name,toolIdentity(row,tool).schema_hash))&&(legacyFull(row,g,agent)||grantNames(g).includes(name));
  const once_only=requiresSingleApproval(tool)||presetReview(row,agent,tool,args);
  return {enabled,once_only,requires_confirmation:row.preset_id==='gmail'&&name==='gmail_send_message',auto_approved:enabled&&!once_only&&JSON.parse(g.auto_approved_tools).includes(name),generation:row.generation,grant_revision:g.revision,...(tool?{schema_hash:toolIdentity(row,tool).schema_hash}:{})};
 }
 async function invokeTool({user,agent,connection_id,name,arguments:args,key,session_hash,origin,signal,expected_generation,expected_schema_hash,require_auto_approved=false,reviewed_call,check_context,on_confirmed}){
  const session=store.db.prepare("SELECT * FROM sessions WHERE hash=? AND user_id=? AND kind='session' AND expires_at>?").get(session_hash||'',user,stamp());requireSession(session);agents.resolve(user,agent);
  const {row,g}=binding(user,agent,connection_id);if(!g.enabled||!(legacyFull(row,g,agent)||grantNames(g).includes(name)))fail(409,'connection_disabled','Enable this tool before calling it.');if(row.status==='disconnected')fail(409,'connection_disconnected',problem.disconnected);if(row.status!=='connected')fail(409,'connection_not_ready','Reconnect this service before calling a tool.');
  const tool=JSON.parse(row.tools).find(tool=>tool.name===name&&usableTool(tool,row));if(!tool)fail(400,'unknown_connection_tool','Choose a discovered usable tool from this service.');
  if(require_auto_approved&&(requiresSingleApproval(tool)||presetReview(row,agent,tool,args)))fail(409,'connection_approval_required','Review this action before continuing.');
  if((expected_generation!==undefined&&row.generation!==expected_generation)||(expected_schema_hash!==undefined&&toolIdentity(row,tool).schema_hash!==expected_schema_hash))fail(409,'connection_tool_changed','The tool changed. Search and review it again.');
  if(!args||typeof args!=='object'||Array.isArray(args)||Buffer.byteLength(JSON.stringify(args))>32768)fail(400,'invalid_connection_arguments','Provide bounded tool arguments.');
  const read=readContract(row,tool,args);
  const checkGrant=()=>{check_context?.();if(capabilities&&!capabilities.allowsTool(user,agent,row.id,name,toolIdentity(row,tool).schema_hash))fail(409,'connection_tool_changed','The selected tool schema changed. Review workspace access again.');const live=grant(user,agent,row.id);if(!live||!live.enabled||live.revision!==g.revision||!(legacyFull(row,live,agent)||grantNames(live).includes(name)))fail(409,'connection_approval_required','The tool grant changed. Review again.');const current=stillActive(row,session);if(require_auto_approved&&!JSON.parse(live.auto_approved_tools).includes(name))fail(409,'connection_approval_required','The automatic tool grant changed. Review this call again.');const currentTool=JSON.parse(current.tools).find(tool=>tool.name===name&&usableTool(tool,row));if(!currentTool||readContract(current,currentTool,args)!==read||toolIdentity(current,currentTool).schema_hash!==toolIdentity(row,tool).schema_hash)fail(409,'connection_tool_changed','The tool changed. Search and review it again.');};checkGrant();
  const adapterCall=call=>withReadRecovery(call,{
   read:googleServices.get(row.preset_id)?.tools.find(t=>t.name===name)?.annotations?.readOnlyHint===true,
   availability:()=>stillActive(row,session).status,
   signal,fetchImpl,
  });
  if(row.preset_id==='gmail'){
   serviceOrigin(origin);const credentials=unseal(row);let receiptCheck=()=>{};if(name==='gmail_send_message'){
    if(require_auto_approved||!reviewed_call||typeof reviewed_call!=='object')fail(403,'connection_approval_required','Review and confirm this exact email before sending.');
    const digest=emailReviewDigest(reviewTool(user,agent,row.id,name,args));
    let receipt;
    if(reviewed_call.call_id&&Object.keys(reviewed_call).length===1){const c=store.db.prepare("SELECT * FROM connection_calls WHERE id=? AND user_id=? AND agent_id=? AND connection_id=? AND status='dispatching'").get(reviewed_call.call_id,user,agent,row.id);if(!digest||!c||c.confirmed_review_digest!==digest||c.session_hash!==session.hash||c.origin!==origin||c.name!==name||c.generation!==row.generation||c.grant_revision!==g.revision||c.schema_hash!==toolIdentity(row,tool).schema_hash||c.expires_at<=stamp()||canonicalJSON(JSON.parse(c.arguments))!==canonicalJSON(args)||canonicalJSON(JSON.parse(c.review))!==canonicalJSON(reviewTool(user,agent,row.id,name,args)))fail(403,'connection_approval_required','The reviewed email no longer matches.');for(const source of JSON.parse(c.sources))if(!store.db.prepare('SELECT 1 FROM records WHERE id=? AND user_id=? AND version=? AND deleted_at IS NULL').get(source.record_id,user,source.version))fail(409,'source_changed','A selected source changed or was removed.');receipt='call:'+c.id;receiptCheck=()=>{const current=store.db.prepare("SELECT status,result,expires_at,confirmed_review_digest FROM connection_calls WHERE id=?").get(c.id);if(!current||!['dispatching','complete'].includes(current.status)||current.status==='complete'&&!current.result||current.confirmed_review_digest!==digest||current.expires_at<=stamp())fail(409,'connection_approval_required','The reviewed call expired.');for(const source of JSON.parse(c.sources))if(!store.db.prepare('SELECT 1 FROM records WHERE id=? AND user_id=? AND version=? AND deleted_at IS NULL').get(source.record_id,user,source.version))fail(409,'source_changed','A selected source changed or was removed.');};}
    else if(reviewed_call.run_id&&reviewed_call.request_id&&Object.keys(reviewed_call).length===2){const run=store.db.prepare('SELECT * FROM runs WHERE id=? AND user_id=?').get(reviewed_call.run_id,user);const input=run&&JSON.parse(run.input),r=input?.tool_state?.requests?.find(item=>item.id===reviewed_call.request_id);if(!run||run.kind!=='conversation'||run.status!=='running'||input.tools_authorized!==true||input.tool_session_hash!==session.hash||input.tool_origin!==origin||(input.agent_id||'tormie')!==agent||!digest||!r||r.confirmed_review_digest!==digest||r.status!=='dispatching'||r.automatic||r.connection_id!==row.id||r.tool!==name||r.generation!==row.generation||r.schema_hash!==toolIdentity(row,tool).schema_hash||r.grant_revision!==g.revision||canonicalJSON(r.arguments)!==canonicalJSON(args)||canonicalJSON(r.review)!==canonicalJSON(reviewTool(user,agent,row.id,name,args)))fail(403,'connection_approval_required','The reviewed email no longer matches.');for(const source of [...(input.sources||[]),...(input.context_sources||[]),...(input.space_references||[])]){const record=store.db.prepare('SELECT 1 FROM records WHERE id=? AND user_id=? AND version=? AND deleted_at IS NULL').get(source.record_id,user,source.version);let verified;try{verified=store.validateSources(user,[source])[0];}catch{fail(409,'source_changed','A selected source changed or was removed.');}if(!record||!source.source_hash||verified.source_hash!==source.source_hash)fail(409,'source_changed','A selected source changed or was removed.');}receipt='run:'+run.id+':'+r.id;receiptCheck=()=>{const current=store.db.prepare('SELECT status,input FROM runs WHERE id=? AND user_id=?').get(run.id,user),currentInput=current&&JSON.parse(current.input),currentRequest=currentInput?.tool_state?.requests?.find(item=>item.id===r.id);if(!current||current.status!=='running'||!currentRequest||currentRequest.confirmed_review_digest!==digest||currentRequest.status!=='dispatching'&&!(currentRequest.status==='complete'&&Object.hasOwn(currentRequest,'confirmed_result'))||currentRequest.automatic||canonicalJSON(currentRequest.arguments)!==canonicalJSON(args))fail(409,'connection_approval_required','The reviewed run changed.');for(const source of [...(input.sources||[]),...(input.context_sources||[]),...(input.space_references||[])])if(!store.db.prepare('SELECT 1 FROM records WHERE id=? AND user_id=? AND version=? AND deleted_at IS NULL').get(source.record_id,user,source.version))fail(409,'source_changed','A selected source changed or was removed.');};}
    else fail(403,'connection_approval_required','Review and confirm this exact email before sending.');
    const claimed=store.db.prepare('INSERT OR IGNORE INTO connection_dispatch_claims(receipt,created_at) VALUES(?,?)').run(receipt,stamp());if(!claimed.changes)fail(409,'connection_call_already_sent','This reviewed email was already submitted. Inspect Gmail before another send.');
   }
   if(name==='gmail_create_draft'){gmailReview(args);const idempotency=requestKey({headers:{'idempotency-key':key}}),input={name,arguments:args};if(priorRequest(user,agent,'call:'+row.id,idempotency,input))fail(409,'connection_call_already_sent','This draft was already submitted. Inspect Gmail before another draft.');signal?.throwIfAborted();checkGrant();remember({...row,agent_id:agent},'call:'+row.id,idempotency,input);}
   checkGrant();const result=await adapterCall(fetchImpl=>gmailCall({config,credentials,onDelay:reportDelay(row),refreshOnce:refreshFor(row,session),reauthorize:()=>requireGoogleLogin(row,session),persist:next=>persist(row,next,session),name,arguments:args,fetchImpl,signal,check:()=>{checkGrant();receiptCheck();},...(typeof on_confirmed==='function'?{on_confirmed:value=>on_confirmed(scrub(value,credentialsSecrets(credentials)))}:{})}));checkGrant();return scrub(result,credentialsSecrets(credentials));
  }
  const idempotency=requestKey({headers:{'idempotency-key':key}});const input={name,arguments:args};if(priorRequest(user,agent,'call:'+row.id,idempotency,input))fail(409,'connection_call_already_sent','This tool call was already submitted. Inspect its external outcome before another call.');
  signal?.throwIfAborted();remember({...row,agent_id:agent},'call:'+row.id,idempotency,input);
  if(isGooglePreset(row.preset_id)){
   serviceOrigin(origin);const credentials=unseal(row);
   const result=await adapterCall(fetchImpl=>workspaceCall({preset:row.preset_id,config,credentials,onDelay:reportDelay(row),refreshOnce:refreshFor(row,session),reauthorize:()=>requireGoogleLogin(row,session),persist:next=>persist(row,next,session),name,
    arguments:args,fetchImpl,signal,check:checkGrant,on_confirmed:value=>on_confirmed?.(scrub(value,credentialsSecrets(credentials)))}));
   checkGrant();return scrub(result,credentialsSecrets(credentials));
  }
  const reviewedTool=read?name:null;
  const confirmedResult=await withClient(row,session,origin,async(client,credentials,signal,secretHistory)=>{checkGrant();const operation=resourceOperation(name),options={timeout:network.callTimeout,signal};
   const value=operation?await fetchResource(client,operation,args,options):await client.callTool({name,arguments:args},undefined,options);
   const cleaned=scrub(value,[...secretHistory,...credentialsSecrets(credentials)]);
   // Tool failures can arrive in a successful HTTP response. Keep the grant
   // and a local, actionable warning, never provider text or request data.
   const quota=row.preset_id==='context7-public'&&publicOperations(row)&&cleaned?.isError&&
    cleaned.content?.some?.(item=>item.type==='text'&&/^Monthly quota exceeded\b/i.test(item.text));
   const warning=quota?'Context7 has reached its monthly public quota. Connect a Context7 account or wait for the quota to reset.':
    cleaned?.isError?'The service reported a tool error. Check the request and service availability.':null;
   if((row.error??null)!==warning)store.db.prepare("UPDATE agent_connections SET error=?,updated_at=? WHERE id=? AND user_id=? AND generation=? AND status='connected'")
    .run(warning,stamp(),row.id,row.user_id,row.generation);
   return cleaned;},{allowAuthorization:false,invocation:true,reviewedTool,signal,onConfirmed:on_confirmed,checkContext:checkGrant});checkGrant();return confirmedResult;
 }
 const presetCatalog=(accountLibrary=false)=>connectionPresets({managedAvailable,gmailAvailable:!!gmailConfigured(config),accountLibrary});
 function resolvePreset(input){
  if(input?.preset_id===undefined)return {effective:input};
  const preset=presetCatalog().find(item=>item.id===input.preset_id);
  if(!preset)fail(400,'invalid_connection_preset','Choose a supported service preset.');
  if(!preset.available)fail(409,'connection_preset_unavailable',preset.reason);
  if(Object.keys(input).some(key=>!['preset_id','name','auth'].includes(key))||(preset.id==='managed'&&input.auth!==undefined))fail(400,'invalid_connection_preset','Preset endpoints and managed credentials are configured by Tormie.');
  const managedPreset=preset.id==='managed';
  // Legacy Context7 clients may still explicitly request the key-based endpoint.
  const presetToken=['context7','linear'].includes(preset.id)&&input.auth?.type==='bearer';
  const auth=managedPreset?{type:'bearer',token:managed.token}:input.auth===undefined?{type:preset.auth_type}:input.auth;
  // Common OAuth presets use discovery and dynamic client registration.
  if(auth?.type!==(managedPreset||presetToken?'bearer':preset.auth_type)||Object.keys(auth).some(key=>key!=='type'&&!(key==='token'&&auth.type==='bearer')))fail(400,'invalid_connection_preset','Use the authentication method required by this preset.');
  return {preset,effective:{name:input.name??preset.name,url:managedPreset?managed.url:presetToken&&preset.id==='context7'?context7KeyEndpoint:preset.url,auth}};
 }
 function pendingAuthorization(row,session,origin){if(unseal(row).nango)return nango.authorization(row,session,origin);const target=unseal(row).authorization_url;if(!target)return {};let state;try{state=new URL(target).searchParams.get('state');}catch{return {};}const flow=state&&store.db.prepare('SELECT 1 FROM agent_connection_flows WHERE hash=? AND session_hash=? AND origin=? AND generation=? AND expires_at>?').get(sha(state),session.hash,serviceOrigin(origin),row.generation,stamp());return flow?{authorization_url:serviceOrigin(origin)+'/api/v1/connections/oauth/start?state='+encodeURIComponent(state)}:{};}
 function googleStart(row,session,origin){if(!gmailConfigured(config))fail(409,'connection_preset_unavailable','The operator has not configured Google connections.');store.db.prepare("UPDATE agent_connections SET generation=generation+1,status='authorization_required',updated_at=? WHERE id=? AND user_id=? AND generation=? AND status!='disconnected'").run(stamp(),row.id,row.user_id,row.generation);operations.get(row.id)?.abort();row=accountOwned(row.user_id,row.id);const state=randomBytes(32).toString('base64url'),verifier=randomBytes(32).toString('base64url'),credentials=unseal(row);credentials.verifier=verifier;credentials.authorization_url=gmailAuthorization({config,preset:row.preset_id,origin:serviceOrigin(origin),state,verifier});persist(row,credentials,session);store.db.prepare('DELETE FROM agent_connection_flows WHERE connection_id=? OR expires_at<=?').run(row.id,stamp());store.db.prepare('INSERT INTO agent_connection_flows VALUES(?,?,?,?,?,?,?,?,?,?)').run(sha(state),row.id,row.user_id,row.agent_id,session.hash,serviceOrigin(origin),row.generation,new Date(Date.now()+600000).toISOString(),'https://accounts.google.com',0);update(row,{status:'authorization_required',error:null});return {connection:accountView(accountOwned(row.user_id,row.id)),authorization_url:serviceOrigin(origin)+'/api/v1/connections/oauth/start?state='+encodeURIComponent(state)};}
 function flowFor(state,origin){if(!stateValue(state))fail(400,'oauth_invalid_state','Start this connection again from Tormie.');const flow=store.db.prepare('SELECT * FROM agent_connection_flows WHERE hash=?').get(sha(state));if(!flow||flow.expires_at<=stamp()||flow.origin!==serviceOrigin(origin))fail(400,'oauth_expired','This authorization request expired or was already used.');const row=owned(flow.user_id,flow.agent_id,flow.connection_id);if(row.status==='disconnected'||row.generation!==flow.generation)fail(400,'oauth_expired','This connection is no longer active.');const session=store.db.prepare("SELECT * FROM sessions WHERE hash=? AND user_id=? AND kind='session' AND expires_at>?").get(flow.session_hash,flow.user_id,stamp());if(!session)fail(400,'oauth_expired','Sign in and reconnect this service.');return {flow,row,session};}
 const flowCookie=state=>'tormie_connection_flow_'+sha(state).slice(0,24);
 const cookie=(state,origin,remove=false)=>`${flowCookie(state)}=${remove?'':state}; Path=/api/v1/connections/oauth; HttpOnly; SameSite=Lax; Max-Age=${remove?0:600}${origin.startsWith('https:')?'; Secure':''}`;
 async function remoteRoute(options,input,suffix='') {
  const {user,agent,connection_id,key,session_hash,origin,check_context,on_confirmed,remote_binding}=options;
  remoteBinding(remote_binding);
  check_context?.();
  const session=store.db.prepare("SELECT * FROM sessions WHERE hash=? AND user_id=? AND kind='session' AND expires_at>?").get(session_hash,user,stamp());requireSession(session);
  const request={headers:{origin,'idempotency-key':key}},response={};let result;
  const path=`/agents/${agent}/connections/${connection_id}/calls${suffix}`;
  const handled=await api.handle(request,response,{path,method:'POST',session,origin,url:new URL(path,origin),json:(_r,_s,body)=>{result=body;},data:async()=>{check_context?.();return input;},key:()=>key,check_context,on_confirmed,remote_binding,reviewExpiry:options.expires_at});
  if(!handled)fail(404,'not_found','The exact connection call route is unavailable.');
  return result;
 }
 async function prepareRemoteToolCall(options){
  if(options.expires_at!==undefined&&(!Number.isFinite(typeof options.expires_at==='number'?options.expires_at:Date.parse(options.expires_at))||Number(typeof options.expires_at==='number'?options.expires_at:Date.parse(options.expires_at))<=Date.now()))fail(409,'tool_approval_expired','The remote invocation expired.');
  const result=await remoteRoute(options,{name:options.name,arguments:options.arguments,sources:options.sources??[]});
  if(options.expires_at!==undefined){const at=typeof options.expires_at==='number'?new Date(options.expires_at).toISOString():options.expires_at;if(!Number.isFinite(Date.parse(at))||Date.parse(at)<=Date.now())fail(409,'tool_approval_expired','The remote invocation expired.');store.db.prepare("UPDATE connection_calls SET expires_at=MIN(expires_at,?) WHERE id=? AND status='prepared'").run(at,result.call.id);}
  return result;
 }
 async function decideRemoteToolCall(options){return remoteRoute(options,options.decision,`/${options.call_id}/decision`);}
 function cancelRemoteToolCall({user,agent,connection_id,call_id,remote_binding}){
  const row=store.db.prepare('SELECT * FROM connection_calls WHERE user_id=? AND agent_id=? AND connection_id=? AND id=?').get(user,agent,connection_id,call_id);
  if(!row)fail(404,'not_found','Prepared remote call not found.');
  if(!row.remote_binding||row.remote_binding!==remoteBinding(remote_binding))fail(403,'remote_call_bound','Cancel only the exact trusted remote task call.');
  store.db.prepare("UPDATE connection_calls SET status='cancelled' WHERE id=? AND status='prepared'").run(row.id);
  return {id:row.id,status:store.db.prepare('SELECT status FROM connection_calls WHERE id=?').get(row.id).status};
 }
 function closeRemoteCalls({user,task_id}){
  validateID(task_id);const result=store.db.prepare("UPDATE connection_calls SET status='cancelled' WHERE user_id=? AND status='prepared' AND json_extract(remote_binding,'$.task_id')=?").run(user,task_id);
  return {cancelled:result.changes};
 }
 /** Keep generated speech as an owned asset instead of linking the provider's
  * temporary CDN URL from a chat message. The original tool result stays
  * unchanged for the model; this only records the playable reply. */
 async function captureFishSpeech({user,agent,connection_id,result}){
  const row=accountOwned(user,connection_id);
  if(!officialFishAudio(row)||row.status!=='connected')return null;
  if(agent!=='tormie'&&!grant(user,agent,connection_id))fail(404,'not_found','Connection not found for this agent.');
  const speech=fishSpeech(result);
  if(!speech)return null;
  const response=await network.fetchAudio(speech.audio_url,{headers:{accept:'audio/*'}},maxVoiceReplyBytes);
  if(!response.ok){await response.body?.cancel();fail(502,'connection_audio_unavailable','Fish Audio did not return the generated speech.');}
  const mime=String(response.headers.get('content-type')||'').split(';')[0].trim().toLowerCase();
  if(!/^audio\/[a-z0-9][a-z0-9.+-]*$/.test(mime)){await response.body?.cancel();fail(502,'connection_audio_invalid','Fish Audio returned a response that is not audio.');}
  const bytes=Buffer.from(await response.arrayBuffer());
  if(!bytes.length)fail(502,'connection_audio_empty','Fish Audio returned empty audio.');
  const name=new Date().toISOString().replace(/[:.]/g,'-').slice(0,19);
  const asset=store.createAsset(user,{filename:`voice-reply-${name}-${randomUUID().slice(0,6)}.${speechExtension(mime)}`,mimeType:mime,bytes});
  return {asset_id:asset.id,filename:asset.filename,mime_type:asset.mime_type,size_bytes:asset.size_bytes,...(speech.text?{text:speech.text}:{}),...(speech.voice_id?{voice_id:speech.voice_id}:{}),...(speech.model?{model:speech.model}:{})};
 }
 /** Audio blocks already returned by an authorized MCP tool need no URL fetch.
  * Accept standard MCP audio content (base64 data) and keep the exact mime. */
 function audioBlockSpeech(result){
  if(!result||typeof result!=='object'||result.isError===true)return null;
  const blocks=[];
  const visit=value=>{
   if(!value||typeof value!=='object')return;
   if(Array.isArray(value)){for(const item of value)visit(item);return;}
   if(value.type==='audio')blocks.push(value);
  };
  visit(result.content);
  if(!blocks.length)visit(result.structuredContent?.content);
  const limit=Math.ceil(maxVoiceReplyBytes*4/3)+1024;
  for(const block of blocks){
   const source=block.source&&typeof block.source==='object'?block.source:null;
   if(source&&source.type&&source.type!=='base64')continue;
   const data=typeof (source?.data??block.data)==='string'?(source?.data??block.data):'';
   const mime=String(source?.mimeType||source?.mime_type||source?.media_type||block.mimeType||block.mime_type||'').split(';')[0].trim().toLowerCase();
   if(!/^audio\/[a-z0-9][a-z0-9.+-]*$/.test(mime)||!data||data.length>limit||!/^[A-Za-z0-9+/=\s]+$/.test(data))continue;
   const bytes=Buffer.from(data.replace(/\s+/g,''),'base64');
   if(!bytes.length||bytes.length>maxVoiceReplyBytes)continue;
   return {mime,bytes};
  }
  return null;
 }
 /** Capture playable speech from any connected MCP tool. Fish Audio keeps its
  * verified URL path; other tools may return an audio content block directly. */
 async function captureMcpSpeech({user,agent,connection_id,tool,result}){
  const row=accountOwned(user,connection_id);
  if(!row||row.status!=='connected')return null;
  if(agent!=='tormie'&&!grant(user,agent,connection_id))fail(404,'not_found','Connection not found for this agent.');
  if(officialFishAudio(row)&&['text_to_speech','get_speech'].includes(tool)&&fishSpeech(result))
   return captureFishSpeech({user,agent,connection_id,result});
  const audio=audioBlockSpeech(result);
  if(!audio)return null;
  const name=new Date().toISOString().replace(/[:.]/g,'-').slice(0,19);
  const asset=store.createAsset(user,{filename:`voice-reply-${name}-${randomUUID().slice(0,6)}.${speechExtension(audio.mime)}`,mimeType:audio.mime,bytes:audio.bytes});
  return {asset_id:asset.id,filename:asset.filename,mime_type:asset.mime_type,size_bytes:asset.size_bytes};
 }
 const api = {
  accountPresets:()=>presetCatalog(true),
  presetDefaultAccess:presetId=>!!presetInitialAccess(presetCatalog(true).find(p=>p.id===presetId)),
  setCapabilityLibrary(value){capabilities=value;},
  reconcileBrokerCleanup:()=>{expireHandshakes();return nango.reconcile();},
  prepareRemoteToolCall,decideRemoteToolCall,cancelRemoteToolCall,closeRemoteCalls,
  previewTools,callWithReceipt,serviceOrigin,captureFishSpeech,captureMcpSpeech,
  /** The endpoint a connection was saved with. A caller that already resolved
   * the connection through this user's grants may read it to name where
   * material came from; it never carries a credential. */
  endpoint(user,id){let row;try{row=store.db.prepare('SELECT url FROM agent_connections WHERE user_id=? AND id=?').get(user,validateID(id));}catch{return '';}return row?.url??'';},
  searchTools(user,agent,query,limit=5,options){agents.resolve(user,agent);const rows=store.db.prepare("SELECT c.*,g.tools AS grant_tools,g.auto_approved_tools AS grant_auto,g.legacy_full AS grant_legacy_full FROM agent_connections c JOIN connection_grants g ON c.id=g.connection_id AND c.user_id=g.user_id WHERE c.user_id=? AND g.agent_id=? AND g.enabled=1 AND c.status='connected' ORDER BY c.id").all(user,agent).map(row=>({...row,tools:JSON.stringify(JSON.parse(row.tools).filter(t=>row.account_library===0&&row.agent_id===agent&&row.grant_legacy_full===1||JSON.parse(row.grant_tools).some(x=>(typeof x==='string'?x:x.name)===t.name))),auto_approved_tools:row.grant_auto}));return selectTools(rows,query,limit,options);},toolPolicy,invokeTool,reviewTool,
  async handle(request,response,{path,method,session,origin,url,json,data,key,check_context,on_confirmed,remote_binding,reviewExpiry,setup_agent=null}) {
   check_context?.();
   const contextInvoke=args=>invokeTool({...args,on_confirmed:value=>{args.on_confirmed?.(value);on_confirmed?.(value);},check_context:()=>{check_context?.();args.check_context?.();}});
   if(path==='/connection-catalog'&&method==='GET'){requireSession(session);json(response,200,{presets:presetCatalog(true)});return true;}
   if(path==='/connections/oauth/start'&&method==='GET'){
    const state=url.searchParams.get('state'),{row}=flowFor(state,origin);const credentials=unseal(row);if(!credentials.authorization_url)fail(400,'oauth_invalid_flow','Start this connection again.');if(isGooglePreset(row.preset_id)){if(new URL(credentials.authorization_url).origin!=='https://accounts.google.com')fail(400,'oauth_invalid_flow','Start this connection again.');}else if(credentials.nango){if(new URL(credentials.authorization_url).origin!==config.nango?.connect_origin)fail(400,'oauth_invalid_flow','Start this connection again.');}else await network.validate(credentials.authorization_url);response.setHeader('Set-Cookie',cookie(state,origin));response.writeHead(302,{'Location':credentials.authorization_url,'Cache-Control':'no-store','Referrer-Policy':'no-referrer'}).end();return true;
   }
   if(path==='/connections/oauth/callback'&&method==='GET'){
    const state=url.searchParams.get('state');const prefix=stateValue(state)&&flowCookie(state)+'=';
    const cookieState=prefix&&String(request.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(prefix))?.slice(prefix.length);
    if(!stateValue(state)||!equal(state,cookieState))fail(400,'oauth_state_mismatch','Authorization could not be verified. Reconnect from Tormie.');
    const {row,session:initiator,flow}=flowFor(state,origin);const issuer=url.searchParams.get('iss');if((flow.require_iss&&!issuer)||(issuer!==null&&issuer!==flow.issuer))fail(400,'oauth_issuer_mismatch','The authorization service could not be verified. Reconnect from Tormie.');store.db.prepare('DELETE FROM agent_connection_flows WHERE hash=?').run(sha(state));response.setHeader('Set-Cookie',cookie(state,origin,true));
    let success=false;
    try{
    if(url.searchParams.has('error')){
     const reason=url.searchParams.get('error');
     const error=reason==='admin_policy_enforced'?'Your organization blocked access. Ask your administrator to allow this service.':
      reason==='access_denied'?'Access was declined. Reconnect to grant access.':'Authorization did not finish. Reconnect to try again.';
     update(row,{status:'authorization_required',error,tools:'[]'});
    }else{
     update(row,{status:'connecting',error:null});
     const code=url.searchParams.get('code');if(!tokenValue(code))fail(400,'oauth_invalid_code','The service did not return a valid authorization code.');if(isGooglePreset(row.preset_id)){
     const credentials=unseal(row),tools=googleServices.get(row.preset_id).tools;
     const exchanged=await gmailExchange({config,preset:row.preset_id,origin:serviceOrigin(origin),code,
      verifier:credentials.verifier,fetchImpl,check:()=>stillActive(row,initiator)});
     if(credentials.account?.email&&credentials.account.email.toLowerCase()!==exchanged.account.email.toLowerCase())
      fail(409,row.preset_id==='gmail'?'gmail_account_mismatch':'google_account_mismatch','Add a separate connection for a different Google account.');
     store.transaction(()=>{
      persist(row,exchanged,initiator);
      update(row,{status:'connected',initial_access:null,tools:JSON.stringify(tools),error:null});
      applyInitialAccess(row,exchanged,tools);
     });
     success=true;
    }else{const result=await discover(row,initiator,origin,{code,allowAuthorization:false});success=result.connection.status==='connected';if(success&&row.account_library===0){const current=accountOwned(row.user_id,row.id);const g=grant(row.user_id,row.agent_id,row.id);if(g&&legacyFull(row,g,row.agent_id))store.db.prepare('UPDATE connection_grants SET tools=?,revision=revision+1 WHERE connection_id=? AND agent_id=?').run(current.tools,row.id,row.agent_id);}}}
    }catch(error){
     // The one-use state is consumed. A failed exchange cannot be resumed
     // by polling the same browser URL. Do not overwrite a newer attempt.
     store.db.prepare("UPDATE agent_connections SET status='authorization_required',error=?,updated_at=? WHERE id=? AND user_id=? AND generation=? AND status='connecting'")
      .run(error.code==='google_account_mismatch'?'Choose the original Google account or add a separate connection.':'Sign-in could not be verified. Reconnect to try again.',stamp(),row.id,row.user_id,row.generation);
     throw error;
    }
    response.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'; base-uri 'none'",'Referrer-Policy':'no-referrer'}).end(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Tormie connection</title><body><h1>${success?'Connection ready':'Connection not completed'}</h1><p>Return to Tormie to inspect this connection.</p></body></html>`);return true;
   }
   if(path==='/connections/preview'&&method==='POST'){
    requireSession(session);if(request.headers.origin&&request.headers.origin!==origin)fail(403,'origin_denied','This request came from another origin.');
    const input=await data(request);if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(name=>name!=='url')||typeof input.url!=='string')fail(400,'invalid_connection','Provide one public HTTPS MCP endpoint.');
    json(response,200,{preview:await previewTools(input.url)});return true;
   }
   const library=path.match(/^\/connections(?:\/([^/]+)(?:\/(connect))?)?$/);
   if(library){
    requireSession(session);if(!['GET','HEAD'].includes(method)&&request.headers.origin&&request.headers.origin!==origin)fail(403,'origin_denied','This request came from another origin.');
    const user=session.user_id,respond=(status,body)=>{json(response,status,body);return true;};
    if(!library[1]&&method==='GET'){void nango.poll(user,session,origin);return respond(200,{connections:store.db.prepare('SELECT * FROM agent_connections WHERE user_id=? ORDER BY updated_at DESC,id').all(user).map(accountView),gmail:{available:!!gmailConfigured(config)}});}
    if(!library[1]&&method==='POST'){
     const input=await data(request),idempotency=requestKey(request,key),agent='tormie';requireSession(session);agents.resolve(user,agent);
     if(isGooglePreset(input?.preset_id)){
      if(!gmailConfigured(config))fail(409,'connection_preset_unavailable','The operator has not configured Google connections.');if(Object.keys(input).some(k=>!['preset_id','name'].includes(k))||(input.name!==undefined&&(typeof input.name!=='string'||!input.name.trim()||input.name.length>100||/[\x00-\x1f]/.test(input.name))))fail(400,'invalid_connection_preset','Choose a Google connection name.');
      const prior=priorRequest(user,agent,'library-add',idempotency,input);if(prior){const existing=accountOwned(user,prior.connection_id);return respond(201,{connection:accountView(existing),...pendingAuthorization(existing,session,origin)});}
      const preset=presetCatalog(true).find(p=>p.id===input.preset_id);
      const row={id:randomUUID(),user_id:user,agent_id:agent,name:input.name?.trim()||preset.name,
       url:googleServices.get(preset.id).url,auth_type:'oauth',generation:0};
      const initialAccess=setup_agent===null||setup_agent==='tormie'?presetInitialAccess(preset):null;
      store.transaction(()=>{
       store.db.prepare("INSERT INTO agent_connections(id,user_id,agent_id,name,url,auth_type,status,credentials,updated_at,account_library,preset_id,initial_access) VALUES(?,?,?,?,?,?,'connecting',?,?,1,?,?)")
        .run(row.id,user,agent,row.name,row.url,row.auth_type,seal(row,{}),stamp(),preset.id,initialAccess);
       remember(row,'library-add',idempotency,input);
      });
      return respond(201,googleStart(accountOwned(user,row.id),session,origin));
     }
     const {preset,effective}=resolvePreset(input),addNetwork=preset?.id==='managed'?managedNetwork:network;
     if(!effective||typeof effective.name!=='string'||!effective.name.trim()||effective.name.length>100||/[\x00-\x1f]/.test(effective.name)||!['none','bearer','oauth'].includes(effective.auth?.type))fail(400,'invalid_connection','Give this connection a name, public HTTPS URL and authentication type.');
     if(effective.auth.type==='oauth'&&((effective.auth.client_id!==undefined&&!tokenValue(effective.auth.client_id))||(effective.auth.client_secret!==undefined&&(!tokenValue(effective.auth.client_secret)||!effective.auth.client_id))))fail(400,'invalid_connection','Provide valid OAuth client credentials.');
     if(effective.auth.type==='bearer'&&(!tokenValue(effective.auth.token)||effective.auth.token.length<16))fail(400,'invalid_connection_token','Enter a bearer token of at least 16 characters.');
     if(effective.auth.type!=='bearer'&&effective.auth.token!==undefined)fail(400,'invalid_connection_token','Only bearer authentication accepts a token.');
     await addNetwork.validate(effective.url,{endpoint:true});requireSession(session);const prior=priorRequest(user,agent,'library-add',idempotency,input);if(prior){const existing=accountOwned(user,prior.connection_id);return respond(201,{connection:accountView(existing),...pendingAuthorization(existing,session,origin)});}
     if(preset && effective.auth.type==='oauth'){
      const pending=store.db.prepare("SELECT * FROM agent_connections WHERE user_id=? AND account_library=1 AND preset_id=? AND name=? AND status='connecting' AND updated_at>? ORDER BY updated_at DESC LIMIT 1")
        .get(user,preset.id,effective.name.trim(),new Date(Date.now()-600000).toISOString());
      if(pending){remember(pending,'library-add',idempotency,input);return respond(201,{connection:accountView(pending)});}
     }
     if(preset?.flow==='public'&&effective.name.trim()===preset.name){
      const existing=store.db.prepare("SELECT * FROM agent_connections WHERE user_id=? AND account_library=1 AND preset_id=? AND name=? AND status!='disconnected' ORDER BY status='connected' DESC, updated_at DESC, id LIMIT 1").get(user,preset.id,preset.name);
      if(existing){remember(existing,'library-add',idempotency,input);return respond(201,{connection:accountView(existing)});}
     }
     const row={id:randomUUID(),user_id:user,agent_id:agent,name:scrub(effective.name.trim(),[effective.auth.token,effective.auth.client_secret]),url:addNetwork.parse(effective.url,{endpoint:true}).href,auth_type:effective.auth.type,generation:0};
     const credentials=effective.auth.type==='bearer'?{bearer:effective.auth.token}:effective.auth.type==='oauth'&&effective.auth.client_id?{client:{client_id:effective.auth.client_id,...(effective.auth.client_secret?{client_secret:effective.auth.client_secret}:{})}}:effective.auth.type==='oauth'&&broker?{nango:{}}:{};
     const initialAccess=setup_agent===null||setup_agent==='tormie'?presetInitialAccess(preset):null;
     store.transaction(()=>{store.db.prepare("INSERT INTO agent_connections(id,user_id,agent_id,name,url,auth_type,status,credentials,updated_at,account_library,preset_id,initial_access) VALUES(?,?,?,?,?,?,'connecting',?,?,1,?,?)").run(row.id,user,agent,row.name,row.url,row.auth_type,seal(row,credentials),stamp(),preset?.id||null,initialAccess);remember(row,'library-add',idempotency,input);});
     const result=await discover(accountOwned(user,row.id),session,origin);return respond(201,{...result,connection:accountView(accountOwned(user,row.id))});
    }
    if(!library[1])return false;const row=accountOwned(user,library[1]);
    if(method==='DELETE'&&!library[2]){store.transaction(()=>{nango.queue(row);store.db.prepare("UPDATE agent_connections SET status='disconnected',credentials=NULL,tools='[]',error=NULL,generation=generation+1,updated_at=? WHERE id=? AND user_id=?").run(stamp(),row.id,user);store.db.prepare('DELETE FROM agent_connection_flows WHERE connection_id=?').run(row.id);store.db.prepare('DELETE FROM connection_grants WHERE connection_id=?').run(row.id);store.db.prepare("UPDATE connection_calls SET status='cancelled' WHERE connection_id=? AND status='prepared'").run(row.id);});operations.get(row.id)?.abort();return respond(200,{connection:accountView(accountOwned(user,row.id))});}
    if(row.status==='disconnected')fail(409,'connection_disconnected',problem.disconnected);
    if(method==='POST'&&library[2]==='connect'){if(isGooglePreset(row.preset_id))return respond(200,googleStart(row,session,origin));const result=await discover(row,session,origin);return respond(200,{...result,connection:accountView(accountOwned(user,row.id))});}
    if(method==='PATCH'&&!library[2]){const input=await data(request);requireSession(session);if(input?.expected_generation!==row.generation)fail(409,'connection_tool_changed','The connection changed. Refresh and try again.');if(row.preset_id==='managed'||row.auth_type!=='bearer'||!tokenValue(input.token)||input.token.length<16||Object.keys(input).some(k=>!['expected_generation','token'].includes(k)))fail(400,'invalid_connection_token','Provide the replacement bearer token.');const replaced=store.db.prepare("UPDATE agent_connections SET credentials=?,generation=generation+1,status='authorization_required',tools='[]',updated_at=? WHERE id=? AND generation=? AND status!='disconnected'").run(seal(row,{bearer:input.token}),stamp(),row.id,row.generation);if(!replaced.changes)fail(409,'connection_tool_changed','The connection changed. Refresh and try again.');operations.get(row.id)?.abort();return respond(200,{connection:accountView(accountOwned(user,row.id))});}
    return false;
   }
   const calls=path.match(/^\/agents\/([^/]+)\/connections\/([^/]+)\/calls(?:\/([^/]+)(?:\/(decision))?)?$/);
   if(calls){
    requireSession(session);if(!['GET','HEAD'].includes(method)&&request.headers.origin&&request.headers.origin!==origin)fail(403,'origin_denied','This request came from another origin.');
    const user=session.user_id,agent=calls[1],id=validateID(calls[2]);agents.resolve(user,agent);const respond=(status,body)=>{json(response,status,body);return true;};
    const callView=c=>({id:c.id,name:c.name,arguments:JSON.parse(c.arguments),status:c.status,review:c.review?JSON.parse(c.review):null,...(c.review?{review_digest:emailReviewDigest(JSON.parse(c.review))}:{}),generation:c.generation,schema_hash:c.schema_hash,grant_revision:c.grant_revision});
    const boundCall=c=>{requireSession(session);if(c.session_hash!==session.hash||c.origin!==serviceOrigin(origin))fail(403,'session_required','Use the originating session for this call.');if(method==='POST'&&(c.remote_binding||remote_binding)&&c.remote_binding!==remoteBinding(remote_binding))fail(403,'remote_call_bound','This prepared action can be decided only by its original trusted remote task lease and runtime.');};
    const checkSources=sources=>{if(!Array.isArray(sources)||sources.length>100||sources.some(x=>!x||typeof x.record_id!=='string'||!Number.isInteger(x.version)||Object.keys(x).some(k=>!['record_id','version'].includes(k))))fail(400,'invalid_sources','Choose exact source versions.');for(const source of sources)if(!store.db.prepare('SELECT 1 FROM records WHERE id=? AND user_id=? AND version=? AND deleted_at IS NULL').get(source.record_id,user,source.version))fail(409,'source_changed','A selected source changed or was removed.');};
    if(!calls[3]&&method==='POST'){
     const input=await data(request),idempotency=requestKey(request,key);requireSession(session);if(!input||typeof input.name!=='string'||!input.arguments||typeof input.arguments!=='object'||Array.isArray(input.arguments)||Buffer.byteLength(JSON.stringify(input.arguments))>32768||Object.keys(input).some(k=>!['name','arguments','sources'].includes(k)))fail(400,'invalid_connection_arguments','Provide bounded tool arguments.');
     const existing=store.db.prepare('SELECT * FROM connection_calls WHERE user_id=? AND agent_id=? AND connection_id=? AND prepare_key=?').get(user,agent,id,idempotency);if(existing){boundCall(existing);if(existing.input_hash!==hashInput(input))fail(409,'idempotency_mismatch','This request key was used for different content.');return respond(201,{call:callView(existing)});}
     const policy=toolPolicy(user,agent,id,input.name);if(!policy.enabled)fail(409,'connection_disabled','Enable this tool before calling it.');const sources=input.sources||[];checkSources(sources);
     const review=await reviewTool(user,agent,id,input.name,input.arguments);const current=toolPolicy(user,agent,id,input.name);if(!current.enabled||current.generation!==policy.generation||current.schema_hash!==policy.schema_hash||current.grant_revision!==policy.grant_revision)fail(409,'connection_tool_changed','The tool grant changed. Review again.');requireSession(session);checkSources(sources);
     // Only the task-bound internal route can supply the session deadline.
     // Standalone prepared calls keep their existing ten-minute window.
     const expiry=remote_binding&&reviewExpiry!==undefined
       ? Math.min(new Date(reviewExpiry).getTime(),Date.parse(session.expires_at)) : Date.now()+600000;
     if(!Number.isFinite(expiry)||expiry<=Date.now())fail(409,'tool_approval_expired','The review session expired.');
     const callID=randomUUID();store.db.prepare("INSERT INTO connection_calls(id,user_id,agent_id,connection_id,session_hash,origin,name,arguments,sources,review,generation,schema_hash,grant_revision,status,created_at,expires_at,result,prepare_key,input_hash,remote_binding) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run(callID,user,agent,id,session.hash,serviceOrigin(origin),input.name,JSON.stringify(input.arguments),JSON.stringify(sources),review?JSON.stringify(review):null,policy.generation,policy.schema_hash,policy.grant_revision,'prepared',stamp(),new Date(expiry).toISOString(),null,idempotency,hashInput(input),remoteBinding(remote_binding));
     return respond(201,{call:callView(store.db.prepare('SELECT * FROM connection_calls WHERE id=?').get(callID))});
    }
    if(!calls[3])return false;let call=store.db.prepare('SELECT * FROM connection_calls WHERE id=? AND user_id=? AND agent_id=? AND connection_id=?').get(validateID(calls[3]),user,agent,id);if(!call)fail(404,'not_found','Call not found.');boundCall(call);
    if(call.status==='prepared'&&call.expires_at<=stamp()){store.db.prepare("UPDATE connection_calls SET status='expired' WHERE id=? AND status='prepared'").run(call.id);call.status='expired';}
    if(method==='GET'&&!calls[4])return respond(200,{call:callView(call),...(call.result?{result:JSON.parse(call.result)}:{})});
    if(method==='POST'&&calls[4]==='decision'){
     const input=await data(request),decisionKey=requestKey(request,key);requireSession(session);call=store.db.prepare('SELECT * FROM connection_calls WHERE id=? AND user_id=? AND agent_id=? AND connection_id=?').get(call.id,user,agent,id);if(!call)fail(404,'not_found','Call not found.');boundCall(call);if(call.status==='prepared'&&call.expires_at<=stamp()){store.db.prepare("UPDATE connection_calls SET status='expired' WHERE id=? AND status='prepared'").run(call.id);call.status='expired';}if(!input||typeof input.approved!=='boolean'||(input.automatic!==undefined&&typeof input.automatic!=='boolean')||Object.keys(input).some(k=>!['approved','automatic','confirmation'].includes(k)))fail(400,'invalid_tool_decision','Choose approve or decline.');
     const send=input.approved&&call.name==='gmail_send_message'&&accountOwned(user,id).preset_id==='gmail';
     const confirmedDigest=send?confirmEmailReview(JSON.parse(call.review),input.confirmation):null;
     const priorDecision=store.db.prepare('SELECT input_hash FROM connection_call_decisions WHERE call_id=? AND key=?').get(call.id,decisionKey);if(priorDecision&&priorDecision.input_hash!==hashInput(input))fail(409,'idempotency_mismatch','This decision key was used for different content.');
     if(call.status!=='prepared'){if((input.approved&&['complete','dispatching','uncertain'].includes(call.status))||(!input.approved&&call.status==='denied'))return respond(200,{call:callView(call),...(call.result?{result:JSON.parse(call.result)}:{})});fail(409,'tool_already_decided','This call is no longer awaiting a decision.');}
     if(!input.approved){store.transaction(()=>{store.db.prepare('INSERT OR IGNORE INTO connection_call_decisions VALUES(?,?,?)').run(call.id,decisionKey,hashInput(input));const denied=store.db.prepare("UPDATE connection_calls SET status='denied' WHERE id=? AND status='prepared'").run(call.id);if(!denied.changes)fail(409,'tool_already_decided','This call is no longer awaiting a decision.');});call.status='denied';return respond(200,{call:callView(call)});}
     if(call.session_hash!==session.hash||call.origin!==serviceOrigin(origin))fail(403,'session_required','Use the original session to approve this call.');checkSources(JSON.parse(call.sources));const policy=toolPolicy(user,agent,id,call.name,JSON.parse(call.arguments));if(!policy.enabled||policy.generation!==call.generation||policy.schema_hash!==call.schema_hash||policy.grant_revision!==call.grant_revision)fail(409,'connection_tool_changed','The tool grant changed. Review again.');if(input.automatic&&!policy.auto_approved)fail(403,'connection_approval_required','An automatic grant is required.');
     store.transaction(()=>{const claim=store.db.prepare("UPDATE connection_calls SET status='dispatching',confirmed_review_digest=? WHERE id=? AND status='prepared' AND expires_at>?").run(confirmedDigest,call.id,stamp());if(!claim.changes)fail(409,'tool_already_decided','This call is no longer awaiting a decision.');store.db.prepare('INSERT OR IGNORE INTO connection_call_decisions VALUES(?,?,?)').run(call.id,decisionKey,hashInput(input));});call.status='dispatching';
     try{const result=await contextInvoke({user,agent,connection_id:id,name:call.name,arguments:JSON.parse(call.arguments),key:'prepared:'+call.id,session_hash:session.hash,origin,expected_generation:call.generation,expected_schema_hash:call.schema_hash,require_auto_approved:!!input.automatic,reviewed_call:{call_id:call.id},on_confirmed:value=>{store.db.prepare("UPDATE connection_calls SET status='complete',result=? WHERE id=? AND status='dispatching'").run(JSON.stringify(value),call.id);call.status='complete';},check_context:()=>{requireSession(session);checkSources(JSON.parse(call.sources));const p=toolPolicy(user,agent,id,call.name);if(!p.enabled||p.generation!==call.generation||p.schema_hash!==call.schema_hash||p.grant_revision!==call.grant_revision)fail(409,'connection_tool_changed','The tool grant changed. Review again.');}});store.db.prepare("UPDATE connection_calls SET status='complete',result=? WHERE id=? AND status='dispatching'").run(JSON.stringify(result),call.id);call.status='complete';return respond(200,{call:callView(call),result});}catch(error){store.db.prepare("UPDATE connection_calls SET status='uncertain' WHERE id=? AND status='dispatching'").run(call.id);throw error;}
    }
    return false;
   }
   const presetsMatch=path.match(/^\/agents\/([^/]+)\/connection-presets$/);if(presetsMatch&&method==='GET'){requireSession(session);agents.resolve(session.user_id,presetsMatch[1]);json(response,200,{presets:presetCatalog()});return true;}
   const match=path.match(/^\/agents\/([^/]+)\/connections(?:\/([^/]+)(?:\/(connect|call|policy))?)?$/);if(!match)return false;
   requireSession(session);if(!['GET','HEAD'].includes(method)&&request.headers.origin&&request.headers.origin!==origin)fail(403,'origin_denied','This request came from another origin.');const user=session.user_id,agent=match[1];agents.resolve(user,agent);
   const respond=(status,body)=>{json(response,status,body);return true;};
   if(!match[2]&&method==='GET')return respond(200,{connections:store.db.prepare('SELECT c.* FROM agent_connections c LEFT JOIN connection_grants g ON g.connection_id=c.id AND g.user_id=? AND g.agent_id=? WHERE c.user_id=? AND (g.agent_id IS NOT NULL OR (c.account_library=0 AND c.agent_id=?)) ORDER BY c.updated_at DESC,c.id').all(user,agent,user,agent).map(row=>{const g=grant(user,agent,row.id);return {...accountView(row),enabled:g?!!g.enabled:false,auto_approved_tools:g?JSON.parse(g.auto_approved_tools):[]};})});
   if(!match[2]&&method==='POST'){
    const input=await data(request),idempotency=requestKey(request,key);requireSession(session);const {preset,effective}=resolvePreset(input);

    if(!effective||typeof input!=='object'||typeof effective.name!=='string'||!effective.name.trim()||effective.name.length>100||/[\x00-\x1f]/.test(effective.name)||!['none','bearer','oauth'].includes(effective.auth?.type))fail(400,'invalid_connection','Give this connection a name, public HTTPS URL and authentication type.');
    if(effective.auth.type==='bearer'&&(!tokenValue(effective.auth.token)||effective.auth.token.length<16))fail(400,'invalid_connection_token','Enter a bearer token of at least 16 characters in the dedicated credential field.');
    if(effective.auth.type!=='bearer'&&effective.auth.token!==undefined)fail(400,'invalid_connection_token','Only bearer authentication accepts a token.');
    const addNetwork=preset?.id==='managed'?managedNetwork:network;await addNetwork.validate(effective.url,{endpoint:true});requireSession(session);const prior=priorRequest(user,agent,'add',idempotency,input);if(prior){const existing=owned(user,agent,prior.connection_id);const result={connection:view(existing)};if(existing.status==='authorization_required'){const target=unseal(existing).authorization_url;const state=target?new URL(target).searchParams.get('state'):null;const flow=state&&store.db.prepare('SELECT * FROM agent_connection_flows WHERE hash=? AND session_hash=? AND origin=? AND expires_at>?').get(sha(state),session.hash,serviceOrigin(origin),stamp());if(flow)result.authorization_url=serviceOrigin(origin)+'/api/v1/connections/oauth/start?state='+encodeURIComponent(state);}return respond(201,result);}
    if(store.db.prepare("SELECT count(*) AS n FROM agent_connections WHERE user_id=? AND agent_id=? AND status!='disconnected'").get(user,agent).n>=12)fail(400,'connection_limit','Keep at most 12 active connections per agent.');
    const row={id:randomUUID(),user_id:user,agent_id:agent,name:scrub(effective.name.trim(),[effective.auth.token]),preset_id:preset?.id||null,url:addNetwork.parse(effective.url,{endpoint:true}).href,auth_type:effective.auth.type,generation:0};const credentials=effective.auth.type==='bearer'?{bearer:effective.auth.token}:effective.auth.type==='oauth'&&broker?{nango:{}}:{};
    store.transaction(()=>{store.db.prepare("INSERT INTO agent_connections(id,user_id,agent_id,name,url,auth_type,status,credentials,updated_at,preset_id) VALUES(?,?,?,?,?,?,'connecting',?,?,?)").run(row.id,user,agent,row.name,row.url,row.auth_type,seal(row,credentials),stamp(),row.preset_id);remember(row,'add',idempotency,input);});const discovered=await discover(owned(user,agent,row.id),session,origin);const saved=owned(user,agent,row.id);store.transaction(()=>{store.db.prepare('INSERT INTO connection_grants(connection_id,user_id,agent_id,enabled,tools,auto_approved_tools,revision,legacy_full) VALUES(?,?,?,?,?,?,0,1)').run(row.id,user,agent,saved.enabled,saved.tools,saved.auto_approved_tools);capabilities?.legacyOverride(user,agent,row.id);});return respond(201,discovered);
   }
   if(!match[2])return false;const candidate=accountOwned(user,match[2]);const row=['policy','call'].includes(match[3])?candidate:owned(user,agent,match[2]);
   if(method==='DELETE'&&!match[3]){store.transaction(()=>{nango.queue(row);store.db.prepare("UPDATE agent_connections SET status='disconnected',credentials=NULL,tools='[]',error=NULL,generation=generation+1,updated_at=? WHERE id=? AND user_id=? AND agent_id=?").run(stamp(),row.id,user,agent);store.db.prepare('DELETE FROM agent_connection_flows WHERE connection_id=?').run(row.id);store.db.prepare('DELETE FROM connection_grants WHERE connection_id=?').run(row.id);store.db.prepare("UPDATE connection_calls SET status='cancelled' WHERE connection_id=? AND status='prepared'").run(row.id);});operations.get(row.id)?.abort();return respond(200,{connection:view(owned(user,agent,row.id))});}
   if(row.status==='disconnected')fail(409,'connection_disconnected','This service was disconnected. Add it again to grant access.');
   if(method==='PUT'&&match[3]==='policy'){
    const input=await data(request);requireSession(session);const fresh=accountOwned(user,row.id),available=JSON.parse(fresh.tools).filter(t=>usableTool(t,row)).map(tool=>tool.name);if(fresh.generation!==row.generation||fresh.status!==row.status||(input?.expected_generation!==undefined&&input.expected_generation!==fresh.generation))fail(409,'connection_tool_changed','The connection changed. Refresh and try again.');
    const tools=input?.tools===undefined&&row.account_library===0&&row.agent_id===agent?available:input?.tools;
    if(!input||typeof input.enabled!=='boolean'||!Array.isArray(tools)||new Set(tools).size!==tools.length||tools.some(name=>typeof name!=='string'||!available.includes(name))||!Array.isArray(input.auto_approved_tools)||new Set(input.auto_approved_tools).size!==input.auto_approved_tools.length||input.auto_approved_tools.some(name=>!tools.includes(name)||JSON.parse(row.tools).some(t=>t.name===name&&(requiresSingleApproval(t)||((isGooglePreset(row.preset_id)||officialLinear(row))&&presetReview(row,agent,t))))))fail(400,'invalid_connection_policy','Choose exact discovered tools and an enabled state.');
    store.transaction(()=>{
    store.db.prepare(`INSERT INTO connection_grants(connection_id,user_id,agent_id,enabled,tools,auto_approved_tools,revision,legacy_full) VALUES(?,?,?,?,?,?,0,?) ON CONFLICT(connection_id,agent_id) DO UPDATE SET enabled=excluded.enabled,tools=excluded.tools,auto_approved_tools=excluded.auto_approved_tools,legacy_full=excluded.legacy_full,revision=connection_grants.revision+1`).run(row.id,user,agent,input.enabled?1:0,JSON.stringify(tools),JSON.stringify(input.auto_approved_tools),input.tools===undefined?1:0);
    if(row.account_library===0&&row.agent_id===agent)update(row,{enabled:input.enabled?1:0,auto_approved_tools:JSON.stringify([...input.auto_approved_tools].sort())});capabilities?.legacyOverride(user,agent,row.id);
    });
    return respond(200,{connection:accountView(accountOwned(user,row.id))});
   }
   if(method==='POST'&&match[3]==='connect'){const result=await discover(row,session,origin);const current=owned(user,agent,row.id);const g=grant(user,agent,row.id);if(g&&legacyFull(row,g,agent)){const names=JSON.parse(current.tools);store.db.prepare('UPDATE connection_grants SET tools=?,auto_approved_tools=?,revision=revision+1 WHERE connection_id=? AND agent_id=?').run(JSON.stringify(names),current.auto_approved_tools,row.id,agent);}return respond(200,result);}
   if(method==='POST'&&match[3]==='call'){
    const input=await data(request);requireSession(session);if(!input||input.approved!==true||typeof input.name!=='string'||!input.arguments||typeof input.arguments!=='object'||Array.isArray(input.arguments)||Buffer.byteLength(JSON.stringify(input.arguments))>32768)fail(400,'connection_approval_required','Review a bounded tool name and arguments, then explicitly approve this call.');
    const result=await contextInvoke({user,agent,connection_id:row.id,name:input.name,arguments:input.arguments,key:requestKey(request,key),session_hash:session.hash,origin});return respond(200,{result});
   }
   return false;
  },
  async close(){clearInterval(handshakeTimer);for(const controller of operations.values())controller.abort();await nango.close();}
 };
 return api;
}
