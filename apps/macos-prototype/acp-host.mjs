import {ACPClient} from './acp-client.mjs';
import {randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {accessSync,constants,copyFileSync,existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,realpathSync,renameSync,rmSync,statSync} from 'node:fs';
import {basename,dirname,isAbsolute,join} from 'node:path';
import {homedir} from 'node:os';
import {fileURLToPath} from 'node:url';

// Curated ACP Registry entries. Never run commands or resolve versions supplied by a web page.
const catalog=fileURLToPath(new URL('./acp-catalog/',import.meta.url));
const packages=new Map([['codex-acp','Codex'],['claude-agent-acp','Claude Code']]);
const fail=message=>Object.assign(new Error(message),{status:409});
function executable(path){
  try{if(isAbsolute(path)&&statSync(path).isFile()){accessSync(path,constants.X_OK);return realpathSync(path);}}catch{}
}
function bins(){
  const nvm=join(homedir(),'.nvm/versions/node');
  let versions=[];
  try{versions=readdirSync(nvm).filter(name=>/^v\d+\.\d+\.\d+$/.test(name)).sort((a,b)=>b.localeCompare(a,'en',{numeric:true})).slice(0,16);}catch{}
  return [dirname(process.execPath),join(homedir(),'.local/bin'),'/opt/homebrew/bin','/usr/local/bin',
    ...versions.map(name=>join(nvm,name,'bin')),'/usr/bin','/bin'];
}
function find(name){return bins().map(bin=>executable(join(bin,name))).find(Boolean);}
function version(id){
  return JSON.parse(readFileSync(join(catalog,id,'package.json'),'utf8')).dependencies['@agentclientprotocol/'+id];
}
export class ACPHost {
  sessions=new Map();
  clients=new Set();
  // A conversation has at most one active model session per authorized
  // responder. These handles are never addressable by the temporary chat API.
  accountSessions=new Map();
  claimConversation(owner,run,options){
    const task=run.remoteChat;
    if(!owner?.id||!owner.origin||!task?.id||!run.agentId)throw fail('The conversation identity is incomplete.');
    const key=JSON.stringify([owner.origin,owner.id,task.conversationID||task.id,run.agentId]);
    if(this.accountSessions.has(key))throw fail('This Agent is already replying in this conversation.');
    const client=this.createClient(options);
    this.accountSessions.set(key,client);
    client.exited.then(()=>{if(this.accountSessions.get(key)===client)this.accountSessions.delete(key);});
    return client;
  }
  createClient(options){
    const client=new ACPClient(options);
    this.clients.add(client);
    client.exited.then(()=>this.clients.delete(client));
    return client;
  }
  installing=new Set();
  failures=new Map();
  constructor(root){this.root=join(root,'acp');}
  target(id){return join(this.root,id+'-'+version(id));}
  entry(id){return join(this.target(id),'node_modules/@agentclientprotocol',id,'dist/index.js');}
  list(){
    const agents=[...packages].map(([id,name])=>({id,name,version:version(id),
      installed:existsSync(this.entry(id))||!!find(id),installing:this.installing.has(id),error:this.failures.get(id)}));
    if(find('pi-acp'))agents.push({id:'pi-acp',name:'Pi',installed:true});
    return {agents,canInstall:!!find('npm')};
  }
  async install(id){
    if(!packages.has(id)||this.installing.has(id))throw fail('Choose an available adapter.');
    if(existsSync(this.entry(id)))return {ok:true};
    const npm=find('npm');
    if(!npm)throw fail('Install Node.js with npm, then check again.');
    mkdirSync(this.root,{recursive:true,mode:0o700});
    const staging=mkdtempSync(join(this.root,'.install-'));
    this.installing.add(id);
    try{
      for(const file of ['package.json','package-lock.json'])copyFileSync(join(catalog,id,file),join(staging,file));
      await promisify(execFile)(npm,['ci','--prefer-offline','--ignore-scripts','--no-audit','--no-fund','--registry=https://registry.npmjs.org','--fetch-retries=1','--fetch-timeout=900000','--no-update-notifier'],{
        cwd:staging,timeout:1200000,killSignal:'SIGKILL',env:{PATH:bins().join(':'),HOME:staging,NPM_CONFIG_USERCONFIG:'/dev/null',NPM_CONFIG_CACHE:join(homedir(),'.npm')}});
      const entry=join(staging,'node_modules/@agentclientprotocol',id,'dist/index.js');
      if(!statSync(entry).isFile())throw fail('Incomplete adapter.');
      if(process.platform==='darwin'){
        const dependency=id==='codex-acp'?'@openai/codex':'@anthropic-ai/claude-agent-sdk';
        if(!existsSync(join(staging,'node_modules',dependency+'-darwin-'+process.arch,'package.json')))throw fail('Missing runtime.');
      }
      renameSync(staging,this.target(id));
      return {ok:true};
    }catch{throw fail('Installation did not finish. Check npm and your network, then try again.');}
    finally{this.installing.delete(id);rmSync(staging,{recursive:true,force:true});}
  }
  resolveAdapter(id){
    if(packages.has(id)&&existsSync(this.entry(id)))return realpathSync(this.entry(id));
    if(packages.has(id)||id==='pi-acp')return find(id);
  }
  async open(id,path){
    const managed=packages.has(id)&&existsSync(this.entry(id));
    const resolved=id==='custom'?executable(path):this.resolveAdapter(id);
    if(!resolved||path!==resolved)throw fail('Agent location changed. Check the installation and reconnect.');
    const binary=managed?process.execPath:resolved;
    if(!binary)throw fail('This executable is unavailable. Check its installation and permissions.');
    if(this.sessions.size>=4)throw fail('Close another Agent chat first.');
    const env={PATH:bins().join(':'),HOME:homedir(),LANG:'en_US.UTF-8',NO_BROWSER:'1',DISABLE_TELEMETRY:'1'};
    if(id==='codex-acp')env.INITIAL_AGENT_MODE='read-only';
    if(id==='claude-agent-acp')env.CLAUDE_AGENT_ACP_PROTOCOL='v1';
    const client=this.createClient({executable:binary,args:managed?[resolved]:[],env,timeout:42000});
    const key=randomUUID();
    this.sessions.set(key,client);
    client.onClose=()=>{const cleanup=setTimeout(()=>this.sessions.delete(key),30000);cleanup.unref();};
    try{
      await client.connect();
      if(client.closed||!this.sessions.has(key))throw fail('This session was closed.');
      return {key,name:packages.get(id)||(id==='pi-acp'?'Pi':basename(path))};
    }catch(error){this.sessions.delete(key);client.close();throw error;}
  }
  async handle(action,input,native){
    if(action==='list')return this.list();
    if(['open','install','resolve'].includes(action)){
      if(!native)throw Object.assign(fail('Confirm this action in Tormie for Mac.'),{status:403});
      if(action==='resolve')return {path:this.resolveAdapter(input.id)};
      if(action==='open')return this.open(input.id,input.path);
      if(!packages.has(input.id)||this.installing.has(input.id))throw fail('Choose an available adapter.');
      this.failures.delete(input.id);
      void this.install(input.id).catch(error=>this.failures.set(input.id,error.status?error.message:'Could not install this adapter.'));
      return {ok:true};
    }
    const client=this.sessions.get(input.key);
    if(!client)throw fail('This session has ended. Connect again.');
    if(action==='close'){this.sessions.delete(input.key);client.close();return {ok:true};}
    if(action==='send')client.prompt(input.message);
    else if(action!=='read')throw fail('Unknown chat action.');
    return client.snapshot();
  }
  close(){for(const client of this.clients)client.close();this.sessions.clear();this.accountSessions.clear();}
}
