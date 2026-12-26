import {randomUUID} from 'node:crypto';
import {grantSyntheticProcessing} from '../../../tests/helpers/privacy.mjs';
import {createServer} from 'node:http';
import {writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {StreamableHTTPServerTransport} from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {z} from 'zod';
import {createApplication} from '../../../server/http.mjs';
import {configuration} from '../../../server/config.mjs';

// Disposable loopback fixture with no real account, provider or third-party data.
if(!process.env.NODE_TEST_CONTEXT)throw new Error('Run this fixture with the explicit native test context.');
const directory=mkdtempSync(join(tmpdir(),'tormie-native-onboarding-'));
let calls=0;
let dropNextCall=false;
let changedSchema=false;
const remote=createServer(async(req,res)=>{
 if(req.url!='/mcp'||req.method!=='POST'){res.writeHead(405).end();return;}
 const server=new McpServer({name:'synthetic-native-service',version:'1.0.0'});
 server.registerTool('echo',{description:'Returns the synthetic value you supply.',inputSchema:changedSchema?{value:z.string(),synthetic_extra:z.string().optional()}:{value:z.string()}},async({value})=>{calls++;return {content:[{type:'text',text:value}]};});
 const transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});
 res.on('close',()=>{transport.close();server.close();});
 try{await server.connect(transport);await transport.handleRequest(req,res);}catch{if(!res.headersSent)res.writeHead(500).end();}
});
await new Promise(resolve=>remote.listen(0,'127.0.0.1',resolve));
const remoteURL=`http://127.0.0.1:${remote.address().port}/mcp`;
const discussionTest=process.argv.includes('--discussion');
const app=createApplication({startBackgroundWork:false,fetchImpl:async(url,options)=>new URL(url).hostname==='127.0.0.1'?fetch(url,options):Response.json({choices:[{
 message:{content:JSON.stringify({decision:'send',text:'Synthetic note connection.',sources:[1]})},finish_reason:'stop'
}]}),config:{...configuration({TORMIE_DATA_DIR:directory,...(discussionTest?{DEEPSEEK_API_KEY:'synthetic'}:{TORMIE_AI_PROVIDER:'none'})}),connections:{timeout_ms:2000,test_network:{allow_loopback:true}}}});
app.store.createUser('native@synthetic.invalid','synthetic-only-pass');
let offlineDiscussion=false;
const server=createServer(async(req,res)=>{
 if(discussionTest&&req.url.startsWith('/api/v1/__fixture_discussion_link/')){
  offlineDiscussion=req.url.endsWith('/offline');
  res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({offline:offlineDiscussion}));return;
 }
 if(offlineDiscussion){res.writeHead(503,{'Content-Type':'application/json'}).end('{}');return;}
 if(discussionTest&&req.url==='/api/v1/__fixture_discussion'){
  const {user_id:user}=app.store.authenticate(String(req.headers.authorization||'').replace(/^Bearer /,''));
  grantSyntheticProcessing(app,user);
  const note=app.store.createRecord(user,{text:'Synthetic note for discussion',task_capture:'new'},randomUUID(),{interactive:true});
  app.tasks.tick();
  while(app.store.db.prepare("SELECT 1 FROM runs WHERE user_id=? AND status IN ('pending','running')").get(user))
   await new Promise(done=>setTimeout(done,10));
  res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({record_id:note.id}));return;
 }
 if(['/api/v1/__fixture_register_host','/api/v1/__fixture_advance_host_catalog'].includes(req.url)){
  const session=app.store.authenticate(String(req.headers.authorization||'').replace(/^Bearer /,''));
  const advancing=req.url.endsWith('advance_host_catalog'),revision=advancing?2:1;
  const capability_catalog={revision,hash:(advancing?'4':'1').repeat(64),connections:[{id:'synthetic-local',name:'Synthetic local capabilities',catalogHash:(advancing?'5':'2').repeat(64),status:'connected',tools:[{name:'search',schemaHash:'3'.repeat(64),requiresConfirmation:false},...(advancing?[{name:'new_search',schemaHash:'6'.repeat(64),requiresConfirmation:false}]:[])]}]};
  if(advancing)app.agentTools.heartbeatHost(session.user_id,session.hash,'00000000-0000-4000-8000-000000000010',{capability_catalog});
  else app.agentTools.registerHost(session.user_id,session.hash,{host_id:'00000000-0000-4000-8000-000000000010',installation_id:'00000000-0000-4000-8000-000000000011',name:'Synthetic registered Mac',capability_catalog,agents:[{id:'00000000-0000-4000-8000-000000000012',name:'Synthetic local Agent',kind:'pi',revision:1,enabled:true,busy:false}]});
  res.writeHead(200,{'Content-Type':'application/json'}).end('{"ok":true}');return;
 }
 if(req.url==='/api/v1/__fixture_info'){res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({remote_url:remoteURL,calls}));return;}
 if(req.url==='/api/v1/__fixture_change_schema'){changedSchema=true;res.writeHead(200,{'Content-Type':'application/json'}).end('{"ok":true}');return;}
 if(req.url==='/api/v1/__fixture_drop_next_call'){dropNextCall=true;res.writeHead(200,{'Content-Type':'application/json'}).end('{"ok":true}');return;}
 if(dropNextCall&&req.url.endsWith('/call')){dropNextCall=false;res.end=()=>{res.destroy();return res;};}
 const send=()=>app.handle(req,res);
 if(req.headers['x-synthetic-delay'])setTimeout(send,150);else void send();
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
writeFileSync(process.argv[2],String(server.address().port));
async function close(){server.closeAllConnections();remote.closeAllConnections();await Promise.all([new Promise(r=>server.close(r)),new Promise(r=>remote.close(r))]);await app.close();rmSync(directory,{recursive:true,force:true});process.exit(0);}
process.on('SIGTERM',close);process.on('SIGINT',close);
