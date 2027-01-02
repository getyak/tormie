import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createApplication} from '../../server/http.mjs';
import {configuration} from '../../server/config.mjs';
import {grantSyntheticProcessing} from '../helpers/privacy.mjs';

const cli=process.env.TORMIE_CHAT_SMOKE_BIN;
const terminalScopes=['messages:write','messages:read','agent:run','records:read','space:read'];
const response=message=>Response.json({choices:[{message,finish_reason:message.tool_calls?'tool_calls':'stop'}]});
const ptyDriver=String.raw`
import errno, fcntl, os, pty, select, struct, subprocess, sys, termios
master, slave = pty.openpty()
fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", 32, 120, 0, 0))
child = subprocess.Popen(sys.argv[1:], stdin=slave, stdout=slave, stderr=slave, close_fds=True)
os.close(slave)
try:
    while True:
        readers, _, _ = select.select([master, sys.stdin], [], [], .1)
        if master in readers:
            try: data = os.read(master, 65536)
            except OSError as error:
                if error.errno == errno.EIO: break
                raise
            if not data: break
            sys.stdout.buffer.write(data)
            sys.stdout.buffer.flush()
        if sys.stdin in readers:
            data = os.read(sys.stdin.fileno(), 65536)
            if not data: break
            os.write(master, data)
finally:
    if child.poll() is None:
        try: child.wait(timeout=.5)
        except subprocess.TimeoutExpired: child.terminate()
    os.close(master)
sys.exit(child.wait(timeout=2))
`;
async function until(predicate,description,{attempts=240,delay=25}={}){
 for(let i=0;i<attempts;i++){
  const value=await predicate();
  if(value)return value;
  await new Promise(resolve=>setTimeout(resolve,delay));
 }
 assert.fail('Timed out waiting for '+description);
}
function terminalScreen(){
 const height=32,width=120;
 const lines=Array.from({length:height},()=>Array(width).fill(' '));
 let row=0,column=0,remainder='';
 return {
  write(chunk){
   chunk=chunk.replace(/\x1b\][^\x07]*(?:\x07|\x1b\\)/g,'');
   const segments=(remainder+chunk).split(/(\x1b\[[0-?]*[ -/]*[@-~])/g);
   remainder='';
   for(let index=0;index<segments.length;index++){
    const segment=segments[index];
    if(index%2){
     const position=/^\x1b\[(\d*);?(\d*)[Hf]$/.exec(segment);
     if(position){row=(Number(position[1])||1)-1;column=(Number(position[2])||1)-1;}
     if(segment==='\x1b[2J')for(const line of lines)line.fill(' ');
     continue;
    }
    const escape=segment.indexOf('\x1b');
    if(escape!==-1)remainder=segment.slice(escape);
    for(const character of escape===-1?segment:segment.slice(0,escape)){
     if(character==='\r')column=0;
     else if(character==='\n'){row++;column=0;}
     else if(character>=' '&&row<height&&column<width)lines[row][column++]=character;
    }
   }
  },
  contains(text){return lines.some(line=>line.join('').includes(text));},
  text(){return lines.map(line=>line.join('')).join('\n').replace(/\s+/g,' ').trim();},
  line(row){return lines[row-1].join('').trim();}
 };
}
async function fixture(t,provider,intercept){
 const directory=await mkdtemp(join(tmpdir(),'tormie-cli-reply-'));
 const config=configuration({TORMIE_DATA_DIR:directory});
 Object.assign(config.ai,{enabled:true,key:'synthetic',model:'synthetic',base_url:'https://model.invalid'});
 const app=createApplication({config,fetchImpl:async(url,{body})=>{
  assert.equal(String(url),'https://model.invalid/chat/completions');
  return provider(JSON.parse(body));
 }});
 const server=createServer((request,response)=>{
  if(!intercept?.(request,response))return app.handle(request,response);
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await app.close();await rm(directory,{recursive:true,force:true});});
 const user=app.store.createUser('cli-reply-visibility@example.invalid','synthetic-password').id;
 grantSyntheticProcessing(app,user);
 const issue=(scopes=terminalScopes,kind='api')=>app.store.issueSession(user,{kind,scopes}).token;
 const token=issue(),main=app.agents.sharedConversation(user).id;
 async function request(path,{credential=token,method='GET',body,key=randomUUID()}={}){
  const result=await fetch('http://127.0.0.1:'+server.address().port+'/api/v1'+path,{method,
   headers:{Authorization:'Bearer '+credential,'X-Tormie-User-ID':user,'Content-Type':'application/json',Connection:'close',
    'Idempotency-Key':key},body:body?JSON.stringify(body):undefined});
  return {status:result.status,...await result.json()};
 }
 return {app,user,main,token,issue,request,origin:'http://127.0.0.1:'+server.address().port};
}
function terminal(t,fixture,options=[]){
 const process=spawn('python3',['-c',ptyDriver,cli,'chat',...options],{
  env:{PATH:'/usr/bin:/bin:/opt/homebrew/bin',TERM:'xterm-256color',
   TORMIE_API_URL:fixture.origin,TORMIE_EXPECTED_USER_ID:fixture.user,TORMIE_TOKEN:fixture.token},
  stdio:['pipe','pipe','ignore']
 });
 const screen=terminalScreen();
 const exited=once(process,'exit');
 let raw='';
 process.stdin.on('error',()=>{});
 process.stdout.setEncoding('utf8').on('data',chunk=>{raw+=chunk;screen.write(chunk);});
 t.after(()=>{if(process.exitCode===null && process.signalCode===null)process.stdin.end();});
 return {key:sequence=>process.stdin.write(sequence),send:text=>process.stdin.write(text+'\r'),
  sees:text=>screen.contains(text),text:()=>screen.text(),line:row=>screen.line(row),
  allText:text=>screen.text().includes(text),
  raw:()=>raw,clearRaw:()=>{raw='';},
  visible:(text,options)=>until(()=>screen.text().includes(text),text,options),
  async exit(sequence='/exit\r'){process.stdin.write(sequence);assert.deepEqual(await exited,[0,null]);}};
}

test('CLI new question, refresh, reopen and copy keep the full saved reply',{skip:!cli,timeout:45000},async t=>{
 const question='SYNTHETIC_FULL_REPLY_QUESTION';
 const reply='SYNTHETIC_FULL_REPLY_BODY';
 let modelCalls=0,historyReads=0;
 const f=await fixture(t,async body=>{
  modelCalls++;
  assert.ok(body.messages.some(message=>message.role==='user'&&message.content===question));
  return response({content:reply});
 },(request,response)=>{
  if(request.url.startsWith('/api/v1/messages?')&&request.headers.accept==='application/json')
   response.once('finish',()=>{historyReads++;});
  return false;
 });
 const session=terminal(t,{...f},['--new']);
 await session.visible('Ready');
 session.send(question);
 await session.visible(reply,{attempts:400});
 await session.visible('Reply saved.',{attempts:400});
 const conversation=await until(()=>f.app.store.db.prepare('SELECT id FROM conversations WHERE user_id=? AND id<>?').get(f.user,f.main),'created conversation');
 const saved=await until(async()=>{
  const page=await f.request('/messages?conversation_id='+conversation.id);
  return page.messages.find(message=>message.role==='assistant'&&message.text===reply);
 },'saved reply');
 assert.equal(saved.status,'complete');
 const beforeRefresh=historyReads;
 session.key('\x1b[15~');
 await until(()=>historyReads>beforeRefresh,'F5 conversation refresh');
 await session.visible(reply);
 session.clearRaw();
 session.send('/copy');
 await session.visible('Clipboard request sent to your terminal.');
 assert.ok(session.raw().includes(Buffer.from(reply).toString('base64')),'copy emits the exact saved reply over OSC 52');
 await session.exit();
 const reopened=terminal(t,{...f},['--conversation-id',conversation.id]);
 await reopened.visible(reply,{attempts:400});
 await reopened.visible('Reply saved.');
 await reopened.exit();
 assert.equal(modelCalls,1);
});

test('CLI history with a withheld reply explains where it is saved and never copies another reply',{skip:!cli,timeout:45000},async t=>{
 const question='Synthetic history question.';
 const older='SYNTHETIC_OLDER_VISIBLE_REPLY';
 const secret='SYNTHETIC_WITHHELD_HISTORY_BODY';
 let modelCalls=0,historyReads=0;
 const f=await fixture(t,()=>{modelCalls++;assert.fail('History verification must not call a model.');},(request,response)=>{
  if(request.url.startsWith('/api/v1/messages?'))response.once('finish',()=>{historyReads++;});
  return false;
 });
 const note=f.app.store.createRecord(f.user,{text:'SYNTHETIC_HISTORY_SOURCE text'},'history-hidden-note');
 f.app.store.insertMessage(f.user,{conversation_id:f.main,text:question},'user');
 f.app.store.insertMessage(f.user,{conversation_id:f.main,text:older,agent_id:'tormie',agent_name:'Tormie'},'assistant');
 const hidden=await f.app.store.insertMessage(f.user,{
  conversation_id:f.main,text:secret,agent_id:'tormie',agent_name:'Tormie',
  sources:[{record_id:note.id,version:1,quote:'SYNTHETIC_HISTORY_SOURCE'}]
 },'assistant');
 const hiddenId=hidden.id;
 f.app.store.db.prepare('INSERT INTO library_exclusions VALUES(?,?,?)').run(f.user,note.id,new Date().toISOString());
 const path='/messages?conversation_id='+f.main+'&include_runs=true';
 const viewer=f.issue(undefined,'session');
 const accountPage=await f.request(path,{credential:viewer});
 assert.equal(accountPage.status,200,JSON.stringify(accountPage.error));
 assert.equal(accountPage.messages.find(message=>message.id===hiddenId)?.text,secret);
 const terminalPage=await f.request(path);
 assert.equal(terminalPage.status,200,JSON.stringify(terminalPage.error));
 const withheld=terminalPage.messages.find(message=>message.id===hiddenId);
 assert.equal(withheld?.text,'');
 assert.equal(withheld?.evidence_state,'unavailable');
 assert.equal(withheld?.evidence_withheld,true);

 const session=terminal(t,{...f},['--conversation-id',f.main]);
 await session.visible('Reply saved.',{attempts:400});
 await session.visible("permission to show its text",{attempts:400});
 await session.visible('Open the conversation in Tormie to read it',{attempts:400});
 assert.ok(session.text().includes(older));
 assert.ok(!session.text().includes(secret));
 assert.ok(!session.text().includes('Message text unavailable.'));
 const beforeRefresh=historyReads;
 session.key('\x1b[15~');
 await until(()=>historyReads>beforeRefresh,'F5 withheld-history refresh');
 await session.visible("permission to show its text");
 assert.ok(!session.text().includes(secret));
 session.clearRaw();
 session.send('/copy');
 await session.visible('The latest reply is saved',{attempts:400});
 await session.visible("permission to show its text",{attempts:400});
 const raw=session.raw();
 assert.ok(!raw.includes(Buffer.from(older).toString('base64')),'copy must not use the older reply');
 assert.ok(!raw.includes(Buffer.from(secret).toString('base64')),'copy must not use the withheld body');
 assert.ok(!raw.includes('\x1b]52;'),'copy emits no OSC 52 payload for a withheld reply');
 await session.exit();
 assert.equal(modelCalls,0);
});
