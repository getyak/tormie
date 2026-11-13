import {mkdirSync,mkdtempSync,readFileSync,writeFileSync,existsSync,rmSync,lstatSync,realpathSync} from 'node:fs';
import {join,dirname,delimiter,resolve} from 'node:path';
import {homedir,tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';

const object=value=>value&&typeof value==='object'&&!Array.isArray(value);
const fail=(code,message)=>{throw Object.assign(new Error(message),{code,status:409});};
function json(path){if(!existsSync(path))return {};try{const value=JSON.parse(readFileSync(path,'utf8'));if(object(value))return value;}catch{}fail('remote_pi_config_unavailable','The selected Pi transport configuration could not be read safely.');}
function resolveValue(value,env){
 if(typeof value!=='string'||value.startsWith('!')||value.includes('\0')||value.length>16000)fail('remote_pi_auth_unsupported','Remote Pi supports API-key values and environment references; command-based credentials are unavailable.');
 const result=value.replace(/\$\$|\$!|\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/g,(match,braced,plain)=>{
  if(match==='$$')return '$';if(match==='$!')return '!';const resolved=env[braced||plain];if(typeof resolved!=='string'||!resolved)fail('remote_pi_auth_unavailable','The selected Pi credential is not available in this app session.');return resolved;
 });
 if(!result)fail('remote_pi_auth_unavailable','The selected Pi credential is unavailable.');return result;
}
function transportURL(value){
 if(typeof value!=='string')fail('remote_pi_config_unavailable','The selected Pi transport needs an explicit URL.');
 let url;try{url=new URL(value);}catch{fail('remote_pi_config_unavailable','The selected Pi transport URL is invalid.');}
 if(!['http:','https:'].includes(url.protocol)||url.username||url.password||[...url.searchParams.keys()].some(key=>/token|key|secret|password|authorization/i.test(key)))fail('remote_pi_auth_unsupported','Credentials in a Pi transport URL are unavailable in remote conversations.');return value;
}
function selectedTransport(provider,model,sourceAgentDir){
 if(typeof provider!=='string'||!provider||typeof model!=='string'||!model)fail('remote_pi_model_unavailable','Choose a configured Pi model before starting this remote conversation.');
 const models=json(join(sourceAgentDir,'models.json')),auth=json(join(sourceAgentDir,'auth.json')),configured=models.providers?.[provider],credential=auth[provider];
 if(Object.hasOwn(auth,provider)&&(!object(credential)||credential.type!=='api_key'))fail('remote_pi_auth_unsupported','This Pi sign-in type is unavailable in remote conversations. Use an API-key-backed model configured on the Mac.');
 if(configured!==undefined&&!object(configured))fail('remote_pi_config_unavailable','The selected Pi provider configuration is invalid.');
 if(configured?.models!==undefined&&!Array.isArray(configured.models))fail('remote_pi_config_unavailable','The selected Pi model catalog is invalid.');
 const selected=configured?.models?.find(item=>item.id===model);
 if(Array.isArray(configured?.models)&&!selected)fail('remote_pi_model_unavailable','The selected Pi model is no longer configured on the Mac.');
 return {configured,credential,selected};
}
function credentialAdapter(value,sourceAgentDir){
 const match=typeof value==='string'&&/^!([^\s"'`$;|&<>\\]+)\s+([A-Za-z0-9][A-Za-z0-9._:/-]{0,159})$/.exec(value),expected=resolve(sourceAgentDir,'bin','shared-credential');
 try{if(!match||match[1]!==expected||lstatSync(expected).isSymbolicLink()||!lstatSync(expected).isFile()||!(lstatSync(expected).mode&0o111)||(lstatSync(expected).mode&0o022))throw Error('unsupported');const path=realpathSync(expected);return {path,argument:match[2]};}catch{fail('remote_pi_auth_unsupported','Remote Pi supports only its configured shared credential adapter with one identifier; arbitrary credential commands are unavailable.');}
}
export function remotePiSupport({provider,model,sourceAgentDir=process.env.PI_CODING_AGENT_DIR||join(homedir(),'.pi','agent'),baseEnv=process.env}={}){
 try{const {configured,credential}=selectedTransport(provider,model,sourceAgentDir),value=credential?credential.key:configured?.apiKey;if(typeof value==='string'&&value.startsWith('!')){if(!credential)fail('remote_pi_auth_unsupported','Configured command authentication is unavailable.');credentialAdapter(value,sourceAgentDir);}else resolveValue(value,{...baseEnv,...(object(credential?.env)?credential.env:{})});return {supported:true,auth:'api_key'};}catch(error){return {supported:false,reason:error.code||'remote_pi_auth_unavailable'};}
}

/** Only the selected API-key transport enters a fresh task runtime. No global
 * settings, context, Skills, history or raw credential files are copied. */
export function createRemotePiRuntime({provider,model,sourceAgentDir=process.env.PI_CODING_AGENT_DIR||join(homedir(),'.pi','agent'),parentDirectory=tmpdir(),executable=process.execPath,baseEnv=process.env,credentialTimeoutMs=10000}={}){
 const {configured,credential,selected}=selectedTransport(provider,model,sourceAgentDir),value=credential?credential.key:configured?.apiKey;let key,credentialSource=credential?'stored_value':'provider_value';
 if(typeof value==='string'&&value.startsWith('!')){
  if(!credential)fail('remote_pi_auth_unsupported','Configured command authentication is unavailable.');const adapter=credentialAdapter(value,sourceAgentDir);credentialSource='configured_adapter';
  try{key=execFileSync(adapter.path,[adapter.argument],{shell:false,encoding:'utf8',timeout:Math.max(1,Math.min(10000,credentialTimeoutMs)),maxBuffer:16384,killSignal:'SIGKILL',stdio:['ignore','pipe','ignore'],env:{HOME:baseEnv.HOME||homedir(),PATH:[dirname(executable),dirname(process.execPath),'/usr/bin','/bin'].join(delimiter)}}).trim();if(!key||key.includes('\0'))throw Error('empty');}catch{fail('remote_pi_auth_unavailable','The selected Pi credential adapter did not return a bounded credential. Check its connection on the Mac.');}
 }else key=resolveValue(value,{...baseEnv,...(object(credential?.env)?credential.env:{})});
 mkdirSync(parentDirectory,{recursive:true,mode:0o700});const root=mkdtempSync(join(parentDirectory,'tormie-remote-pi-')),cwd=join(root,'workspace'),agentDir=join(root,'agent'),isolatedHome=join(root,'home');let env;
 const cleanup=()=>{if(env)for(const name of Object.keys(env))if(name.startsWith('TORMIE_REMOTE_PI_'))delete env[name];rmSync(root,{recursive:true,force:true});};
 try{
  for(const path of [cwd,agentDir,isolatedHome,join(root,'tmp'),join(root,'sessions')])mkdirSync(path,{mode:0o700});
  env={HOME:isolatedHome,PATH:[dirname(executable),dirname(process.execPath),'/usr/bin','/bin'].filter((value,index,array)=>array.indexOf(value)===index).join(delimiter),TMPDIR:join(root,'tmp'),PI_CODING_AGENT_DIR:agentDir,PI_CODING_AGENT_SESSION_DIR:join(root,'sessions'),PI_TELEMETRY:'0',PI_OFFLINE:'1',NO_COLOR:'1',DO_NOT_TRACK:'1',DISABLE_TELEMETRY:'1',TORMIE_REMOTE_PI_KEY:key};
  for(const name of ['HTTP_PROXY','HTTPS_PROXY','ALL_PROXY','NO_PROXY','http_proxy','https_proxy','all_proxy','no_proxy','LANG','LC_ALL','LC_CTYPE'])if(typeof baseEnv[name]==='string'&&baseEnv[name].length<=4000&&!baseEnv[name].includes('\0'))env[name]=baseEnv[name];
  let headerIndex=0;
  const headers=value=>{if(!object(value))fail('remote_pi_config_unavailable','The selected Pi transport headers are invalid.');return Object.fromEntries(Object.entries(value).map(([name,value])=>{if(!/^[A-Za-z0-9-]{1,120}$/.test(name))fail('remote_pi_config_unavailable','The selected Pi transport header name is invalid.');const variable='TORMIE_REMOTE_PI_HEADER_'+headerIndex++;env[variable]=resolveValue(value,baseEnv);return [name,'$'+variable];}));};
  const transport={apiKey:'$TORMIE_REMOTE_PI_KEY'};
  for(const field of ['name','api','authHeader'])if(configured?.[field]!==undefined)transport[field]=configured[field];
  if(configured?.baseUrl!==undefined)transport.baseUrl=transportURL(configured.baseUrl);
  if(configured?.headers!==undefined)transport.headers=headers(configured.headers);
  if(selected){const entry={};for(const field of ['id','name','api','reasoning','input','cost','contextWindow','maxTokens','compat','authHeader'])if(selected[field]!==undefined)entry[field]=selected[field];if(selected.baseUrl!==undefined)entry.baseUrl=transportURL(selected.baseUrl);if(selected.headers!==undefined)entry.headers=headers(selected.headers);transport.models=[entry];}
  writeFileSync(join(agentDir,'models.json'),JSON.stringify({providers:{[provider]:transport}}),{mode:0o600});
  writeFileSync(join(agentDir,'auth.json'),'{}',{mode:0o600});
  writeFileSync(join(agentDir,'settings.json'),JSON.stringify({defaultProvider:provider,defaultModel:model,cacheWarming:'off',compaction:{enabled:false},enableAnalytics:false,packages:[],extensions:[],skills:[],promptTemplates:[],themes:[]}),{mode:0o600});
  return {root,cwd,agentDir,env,cleanup,receipt:{auth:'api_key_in_memory',credential_source:credentialSource,provider,model,fresh_workspace:true,fresh_agent_directory:true,inherited_context:false,inherited_settings:false,cache_warming:'off',auto_compaction:false}};
 }catch(error){cleanup();throw error;}
}

export function bindRemotePiCleanup(rpc,runtime){
 rpc.on(event=>{if(event.type==='process_exit')runtime.cleanup();});const terminate=rpc.terminate.bind(rpc);rpc.terminate=async()=>{try{return await terminate();}finally{runtime.cleanup();}};rpc.close=()=>{void rpc.terminate().catch(()=>{});};return rpc;
}
