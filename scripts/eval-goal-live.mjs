// Explicit, separate live evaluation. No production workspace, account or notes.
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {configuration} from '../server/config.mjs';
import {createApplication} from '../server/http.mjs';
import {grantSyntheticProcessing} from '../tests/helpers/privacy.mjs';

const env=process.env;
if(env.TORMIE_EVAL_LIVE!=='1'||!env.DEEPSEEK_API_KEY||!env.TORMIE_EVAL_DSH_BIN)
  throw Error('Live evaluation requires explicit TORMIE_EVAL_LIVE=1, a DeepSeek key and the evaluation SDK.');
const dir=await mkdtemp(join(tmpdir(),'tormie-goal-eval-'));
let app,server;
try{
  const config=configuration({TORMIE_DATA_DIR:dir,TORMIE_AI_PROVIDER:'deepseek',
    DEEPSEEK_API_KEY:env.DEEPSEEK_API_KEY,TORMIE_DSH_NODE:env.TORMIE_EVAL_DSH_NODE,
    TORMIE_DSH_BIN:env.TORMIE_EVAL_DSH_BIN,TORMIE_DSH_SCRATCH:env.TORMIE_EVAL_DSH_ARTIFACT,
    TORMIE_AI_TIMEOUT_MS:'90000'});
  app=createApplication({config});
  server=createServer(app.handle);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const user=app.store.createUser('goal@example.invalid',randomUUID()).id;
  grantSyntheticProcessing(app,user);
  const token=app.store.issueSession(user).token;
  async function request(path,body){
    const response=await fetch('http://127.0.0.1:'+server.address().port+'/api/v1'+path,{
      method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',
        'Idempotency-Key':randomUUID(),'X-Tormie-Chat-Tools':'1'},body:body&&JSON.stringify(body)});
    if(!response.ok)throw Error('Evaluation request failed with HTTP '+response.status);
    return response.json();
  }
  const note=app.store.createRecord(user,{text:'Synthetic itinerary. Train K739 leaves at 14:25. The old 11:30 booking was cancelled.'},randomUUID());
  const started=Date.now();
  const {run}=await request('/messages',{conversation_id:app.agents.sharedConversation(user).id,
    sources:[{record_id:note.id,version:note.version}],dsh_interactive:true,
    text:'/goal Use a plan. Check the active train against the selected note. Delegate an independent review of the departure time, mark finished steps complete and return just the train number and active time.'});
  const path='/runs/'+run.id;
  for(;;){
    const {run:result}=await request(path);
    if(result.status==='complete'){
      const checks={train:/K739/i.test(result.partial_text),time:/14:25/.test(result.partial_text),
        excludesCancelled:!result.partial_text.includes('11:30'),plan:result.goal?.state==='completed',
        review:result.goal?.events.some(event=>event.kind==='review_complete')===true};
      console.log(JSON.stringify({checks,elapsed_ms:Date.now()-started,requests:result.metrics.provider_requests}));
      if(!Object.values(checks).every(Boolean))process.exitCode=1;
      break;
    }
    if(result.question||!['pending','running'].includes(result.status)||Date.now()-started>120000){
      await request(path+'/cancel',{});
      throw Error('Evaluation stopped without a complete report.');
    }
    await new Promise(resolve=>setTimeout(resolve,400));
  }
}finally{
  if(server)await new Promise(resolve=>server.close(resolve));
  await app?.close();
  await rm(dir,{recursive:true,force:true});
}
