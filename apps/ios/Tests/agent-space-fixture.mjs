import {grantSyntheticProcessing} from '../../../tests/helpers/privacy.mjs';
import {createServer} from 'node:http';
import {writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {createApplication} from '../../../server/http.mjs';
import {configuration} from '../../../server/config.mjs';
import {sha} from '../../../server/store.mjs';

// Disposable localhost fixture. All credentials/content here are synthetic.
const directory=mkdtempSync(join(tmpdir(),'tormie-agent-fixture-'));
let providerCalls=0;
let slowTaskRequests=0;
let slowDocumentRequests=0;
let slowDirectoryRequests=0;
const app=createApplication({config:configuration({TORMIE_DATA_DIR:directory,TORMIE_AI_PROVIDER:'openrouter',OPENROUTER_API_KEY:'synthetic',TORMIE_AI_MODEL:'synthetic-agent'}),fetchImpl:async()=>{
 providerCalls++;
 return new Response(JSON.stringify({choices:[{message:{content:'Synthetic task result. Your originals have not changed.'},finish_reason:'stop'}],usage:{prompt_tokens:100,completion_tokens:12,total_tokens:112}}),{headers:{'Content-Type':'application/json'}});
}});
const users=['owner','peer'].map(name=>app.store.createUser(`${name}@synthetic.invalid`,'synthetic-password'));
grantSyntheticProcessing(app,users[0]);
for(const [index,user] of users.entries()){
 const tokens=index===0?['tms_synthetic-space-session','tms_synthetic-slow-session','tms_synthetic-directory-failure','tms_synthetic-activity-failure','tms_synthetic-directory-slow','tms_synthetic-tasks-slow','tms_synthetic-document-slow']:['tms_synthetic-peer-session'];
 for(const token of tokens)app.store.db.prepare('INSERT INTO sessions VALUES(?,?,?,?,?,?,?)').run(sha(token),user.id,'session','["*"]',new Date(Date.now()+3600000).toISOString(),'Synthetic fixture',new Date().toISOString());
 const space=app.agents.readSpace(user.id);
 app.agents.writeSpace(user.id,{...space,profile:{...space.profile,tagline:index===0?'A little room to think, together.':'A separate synthetic workspace.'},soul:index===0?'Be curious, candid and unhurried. Keep room for uncertainty. Preserve the original words.':'PEER_ONLY_SOUL',prompt:'Keep simple replies brief. Go deeper when asked.',skills:index===0?[{id:randomUUID(),name:'Quiet reflection',instructions:'Offer one specific observation before asking a question.',enabled:true}]:[],expected_version:0},'seed');
}
const original=app.store.createRecord(users[0].id,{text:'Synthetic original: leave a little room before making a plan.'},'source');
let current=app.agents.readSpace(users[0].id);
app.agents.writeSpace(users[0].id,{...current,memory:[{id:randomUUID(),title:'Room before a plan',text:'I prefer a little reflection before jumping into a plan.',enabled:true,sources:[{record_id:original.id,version:1,quote:'leave a little room before making a plan.'}]}],links:[{id:randomUUID(),label:'Tormie',url:'https://tormie.com/'}],expected_version:current.version},'curated');
const custom=app.agents.create(users[0].id,{name:'Writing companion'},'writing');
app.tasks.save(users[0].id,{id:randomUUID(),title:'An evening thought',prompt:'Offer one gentle writing prompt. Do not infer any private history.',hour:20,minute:30,timezone:'Asia/Singapore',weekdays:[1,2,3,4,5,6,7]},'task');
const server=createServer((req,res)=>{
 if(req.url==='/api/v1/__fixture_counts'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({provider_calls:providerCalls,slow_task_requests:slowTaskRequests,slow_document_requests:slowDocumentRequests,slow_directory_requests:slowDirectoryRequests}));return;}
 const token=req.headers.authorization;
 if(token==='Bearer tms_synthetic-tasks-slow' && req.method==='GET' && req.url.endsWith('/tasks')){
  const snapshot=JSON.stringify({tasks:app.tasks.list(users[0].id,'tormie')});slowTaskRequests++;
  setTimeout(()=>{res.writeHead(200,{'Content-Type':'application/json'});res.end(snapshot);},500);return;
 }
 if((token==='Bearer tms_synthetic-directory-failure' && req.url==='/api/v1/agents') || (token==='Bearer tms_synthetic-activity-failure' && req.url.endsWith('/tasks'))){res.writeHead(503,{'Content-Type':'application/json'});res.end(JSON.stringify({error:{code:'unavailable',message:'Synthetic auxiliary failure.',retryable:true}}));return;}
 if(token==='Bearer tms_synthetic-document-slow' && req.method==='GET' && req.url==='/api/v1/agents/tormie/space'){
  const snapshot=JSON.stringify({space:app.agents.readSpace(users[0].id)});slowDocumentRequests++;
  const delay=slowDocumentRequests % 2 === 1 ? 350 : 650;
  setTimeout(()=>{res.writeHead(200,{'Content-Type':'application/json'});res.end(snapshot);},delay);return;
 }
 const send=()=>app.handle(req,res);
 if(token==='Bearer tms_synthetic-directory-slow' && req.url==='/api/v1/agents'){slowDirectoryRequests++;setTimeout(send,500);return;}
 if(req.headers.authorization==='Bearer tms_synthetic-slow-session')setTimeout(send,250);else void send();
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
writeFileSync(process.argv[2],String(server.address().port));
if(process.argv[3])writeFileSync(process.argv[3],JSON.stringify({owner:users[0].id,peer:users[1].id,custom_agent:custom.id,pid:process.pid}));
async function close(){server.close();await app.close();rmSync(directory,{recursive:true,force:true});process.exit(0);}
process.on('SIGTERM',close);process.on('SIGINT',close);
