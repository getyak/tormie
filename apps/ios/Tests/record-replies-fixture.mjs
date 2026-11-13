import {createServer} from 'node:http';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApplication} from '../../../server/http.mjs';
import {configuration} from '../../../server/config.mjs';

const directory=mkdtempSync(join(tmpdir(),'tormie-reply-simulator-'));
const app=createApplication({config:configuration({TORMIE_DATA_DIR:directory,TORMIE_AI_PROVIDER:'none'})});
let writes=0,gate=null,release=null,replyStarted=false;
const server=createServer(async(request,response)=>{
  const path=new URL(request.url,'http://127.0.0.1').pathname;
  if(path==='/qa/status') {response.setHeader('Content-Type','application/json');response.end(JSON.stringify({writes,reply_started:replyStarted,ai_runs:app.store.db.prepare('SELECT count(*) AS n FROM runs').get().n}));return;}
  if(path==='/qa/gate') {replyStarted=false;gate=new Promise(resolve=>{release=resolve;});response.end('{}');return;}
  if(path==='/qa/release') {release?.();gate=null;response.end('{}');return;}
  if(request.method==='GET'&&path.endsWith('/replies')&&gate) {replyStarted=true;await gate;}
  if(request.method==='POST'&&path==='/api/v1/messages')writes++;
  await app.handle(request,response);
});
server.listen(4218,'127.0.0.1',async()=>{
  const user=app.store.createUser('synthetic-reply-ui@example.invalid','synthetic-reply-preview');
  app.onboarding.save(user.id,{expected_version:0,status:'skipped'},'skip-fixture-guide');
  const token=app.store.issueSession(user.id).token;
  const image=await fetch('http://127.0.0.1:4218/api/v1/assets',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'image/png','X-Filename':'synthetic-pixel.png'},body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j2X0AAAAASUVORK5CYII=','base64')}).then(r=>r.json());
  if(!image.asset?.id)throw new Error('Synthetic image upload failed.');
  const record=app.store.createRecord(user.id,{text:'Coffee, an open window, and ten minutes with nothing to finish.',kind:'image',assets:[image.asset.id],captured_at:'2026-11-11T01:42:00Z'},'morning');
  const voice=app.store.createRecord(user.id,{text:'Walk the longer way home today.',captured_at:'2026-11-11T00:16:00Z'},'walking');
  app.store.createRecord(user.id,{text:'The café on the corner stays open late on Thursdays.',captured_at:'2026-11-10T13:08:00Z'},'cafe');
  const conversation=app.store.primaryConversation(user.id);
  const replies=[];
  for(const text of ['Maybe keep those ten minutes unplanned tomorrow.','What would you like to keep from this morning?']) {
    replies.push(app.store.insertMessage(user.id,{conversation_id:conversation.id,text,sources:[{record_id:record.id,version:1,purpose:'attachment'}]},'assistant'));
  }
  app.store.insertMessage(user.id,{conversation_id:conversation.id,text:'A little more time outside sounds worth keeping.',sources:[{record_id:voice.id,version:1}]},'assistant');
  app.store.updateRecord(user.id,record.id,{text:'A quieter morning. Coffee, an open window, and ten minutes with nothing to finish.',expected_version:1},'morning-edit');
  for(let i=0;i<65;i++)app.store.insertMessage(user.id,{text:'Synthetic later conversation '+i});
  app.store.revoke(token);
  if(process.argv[2])writeFileSync(process.argv[2],JSON.stringify({ready:true,origin:'http://127.0.0.1:4218',record_id:record.id,reply_ids:replies.map(m=>m.id),synthetic:true}),{mode:0o600});
  console.log('Ready: synthetic reply fixture on loopback port 4218; AI disabled.');
});
server.on('error',async error=>{console.error(error.code==='EADDRINUSE'?'Fixture port is already owned; existing process was left untouched.':'Synthetic fixture failed.');await app.close();rmSync(directory,{recursive:true,force:true});process.exit(1);});
async function close(){release?.();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await app.close();rmSync(directory,{recursive:true,force:true});process.exit(0);}
process.once('SIGINT',close);process.once('SIGTERM',close);
