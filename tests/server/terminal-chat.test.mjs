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

const terminalScopes=['messages:write','messages:read','agent:run','records:read','space:read'];
const response=message=>Response.json({choices:[{message,finish_reason:message.tool_calls?'tool_calls':'stop'}]});
const call=(name,args)=>response({tool_calls:[{id:randomUUID(),type:'function',function:{name,arguments:JSON.stringify(args)}}]});

async function fixture(t,provider,intercept){
 const directory=await mkdtemp(join(tmpdir(),'tormie-terminal-chat-'));
 const config=configuration({TORMIE_DATA_DIR:directory,TORMIE_TOOL_NAMESPACES_ENABLED:'1',
  TORMIE_WEB_SEARCH_ENABLED:'1',DEEPSEEK_API_KEY:'synthetic-web-key'});
 Object.assign(config.ai,{enabled:true,key:'synthetic',model:'synthetic',base_url:'https://model.invalid'});
 const app=createApplication({config,fetchImpl:async(url,{body})=>{
  assert.ok(['https://model.invalid/chat/completions','https://api.deepseek.com/v1/tools/fetch'].includes(String(url)));
  return provider(JSON.parse(body),String(url));
 }});
 const server=createServer((request,response)=>{
  if(!intercept?.(request,response))return app.handle(request,response);
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await app.close();await rm(directory,{recursive:true,force:true});});
 const user=app.store.createUser('terminal-eval@example.invalid','synthetic-password').id;
 grantSyntheticProcessing(app,user);
 const issue=(scopes=terminalScopes,kind='api')=>app.store.issueSession(user,{kind,scopes}).token;
 const token=issue(),main=app.agents.sharedConversation(user).id;
 async function request(path,{credential=token,method='GET',body,tools,key=randomUUID()}={}){
  const result=await fetch('http://127.0.0.1:'+server.address().port+'/api/v1'+path,{method,
   headers:{Authorization:'Bearer '+credential,'X-Tormie-User-ID':user,'Content-Type':'application/json',Connection:'close',
    'Idempotency-Key':key,...(tools?{'X-Tormie-Chat-Tools':tools}:{})},body:body?JSON.stringify(body):undefined});
  return {status:result.status,...await result.json()};
 }
 async function wait(id,accept,credential=token){
  for(let i=0;i<600;i++){
   const result=await request('/runs/'+id,{credential});
   assert.equal(result.status,200,JSON.stringify(result.error));
   if(accept(result.run))return result.run;
   await new Promise(resolve=>setTimeout(resolve,8));
  }
  assert.fail('Synthetic terminal run did not settle.');
 }
 return {app,user,main,token,issue,request,wait,origin:'http://127.0.0.1:'+server.address().port};
}

test('a scoped terminal run survives twenty-five advancing reads, emits citations and remains discoverable after reopening',async t=>{
 let note,count=0;
 let reached,release;
 const running=new Promise(resolve=>{reached=resolve;});
 const resume=new Promise(resolve=>{release=resolve;});
 const f=await fixture(t,async message=>{
  ++count;
  assert.ok(message.tools.every(tool=>['search_tools','load_tool_namespace','tormie_notes_read'].includes(tool.function.name)));
  if(count===1){reached();await resume;return call('load_tool_namespace',{namespace:'notes',query:'tormie_notes_read'});}
  if(count<=26)return call('tormie_notes_read',{record_id:note.id,version:1,offset:26-count,length:28});
  assert.match(JSON.stringify(message.messages),/SYNTHETIC_TERMINAL_NOTE/);
  return response({content:`Exact original. [Read the note](#tormie-source/${note.id}/1/original_text)`});
 });
 t.after(release);
 note=f.app.store.createRecord(f.user,{text:'SYNTHETIC_TERMINAL_NOTE '+ 'more text '.repeat(4)},'terminal-note');
 f.app.cardTools.save(f.user,'tormie',{expected_generation:0,enabled:true,tools:['tormie_notes_read','tormie_collection_save'],
  scope:{kind:'selected',refs:[{record_id:note.id,version:1}]},allow_collection_save:true},'terminal-grant');
 const body={conversation_id:f.main,text:'Check the selected note.',allow_reaction:true};
 const limited=f.issue(['messages:read','messages:write','agent:run']);
 const denied=await f.request('/agent/run',{method:'POST',credential:limited,tools:'read',body});
 assert.equal(denied.error?.code,'scope_denied');
 const start=await f.request('/agent/run',{method:'POST',tools:'read',body,key:'start-terminal'});
 assert.equal(start.status,201,JSON.stringify(start.error));
 const runID=start.run.id;
 assert.equal((await f.request('/agent/run',{method:'POST',tools:'read',body,key:'start-terminal'})).run.id,runID);
 await running;
 const path='/messages?include_runs=true&conversation_id='+f.main;
 assert.ok((await f.request(path)).runs.some(run=>run.id===runID && run.status==='running'));
 assert.ok(!(await f.request(path,{credential:limited})).runs.some(run=>run.id===runID));
 assert.equal((await f.request('/runs/'+runID,{credential:limited})).error.code,'scope_denied');
 release();
 const done=await f.wait(runID,run=>['complete','failed'].includes(run.status));
 assert.equal(done.status,'complete',JSON.stringify(done.error));
 assert.equal(done.metrics.provider_requests,27);
 assert.equal(done.grounding.state,'verified_sources');
 assert.equal(done.tool_requests.length,25);
 assert.ok(done.tool_requests.every(tool=>tool.tool==='tormie_notes_read'&&tool.status==='complete'));
 assert.ok((await f.request(path)).messages.some(message=>message.id===done.message_id&&message.citation_sources?.some(source=>source.record_id===note.id)));
});

test('scoped terminal reads cannot invoke write, delegation or external tools',async t=>{
 const f=await fixture(t,()=>call('tormie_collection_save',{title:'Forbidden synthetic write'}));
 const start=await f.request('/agent/run',{method:'POST',tools:'read',body:{conversation_id:f.main,text:'Synthetic draft.'}});
 assert.equal(start.status,201,JSON.stringify(start.error));
 const done=await f.wait(start.run.id,run=>run.status==='failed');
 assert.equal(done.error.code,'tool_scope_denied');
 assert.deepEqual(done.tool_requests,[]);
 assert.equal(f.app.store.db.prepare('SELECT count(*) n FROM card_collections').get().n,0);
});

test('revoking a terminal history review releases Main for the next send',async t=>{
 const name='tormie_conversations_list';
 let calls=0;
 const f=await fixture(t,()=>{
  switch(++calls){
   case 1:return call('load_tool_namespace',{namespace:'conversations',query:name});
   case 2:return call(name,{limit:1});
   default:return response({content:'Synthetic next answer.'});
  }
 });
 const grant=f.app.conversationTools.save(f.user,'tormie',{expected_generation:0,enabled:true,tools:[name]},'ask-history');
 const initial=await f.request('/agent/run',{method:'POST',tools:'read',body:{conversation_id:f.main,text:'Look up my conversation.'}});
 assert.equal(initial.status,201);
 const pending=await f.wait(initial.run.id,run=>run.status==='awaiting_approval');
 assert.equal(pending.tool_requests[0].status,'awaiting_approval');
 f.app.conversationTools.save(f.user,'tormie',{expected_generation:grant.generation,enabled:false,tools:[]},'revoke-history');
 const next=await f.request('/agent/run',{method:'POST',body:{conversation_id:f.main,text:'A new question.'}});
 assert.equal(next.status,201,JSON.stringify(next.error));
 const stale=await f.wait(initial.run.id,run=>run.status==='failed');
 assert.ok(['capability_permission_changed','tool_permission_changed'].includes(stale.error.code));
 assert.equal(stale.tool_requests[0].status,'cancelled');
 assert.equal((await f.wait(next.run.id,run=>run.status==='complete')).message_id!==null,true);
});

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
const cli=process.env.TORMIE_CHAT_SMOKE_BIN;
async function until(predicate,description,{attempts=200,delay=25}={}){
 for(let i=0;i<attempts;i++){
  const value=await predicate();
  if(value)return value;
  await new Promise(resolve=>setTimeout(resolve,delay));
 }
 assert.fail('Timed out waiting for '+description);
}
function terminalScreen(){
 // Ratatui updates individual cells at absolute positions. Joining the
 // output chunks would lose unchanged characters between cursor movements.
 const height=32,width=120;
 const lines=Array.from({length:height},()=>Array(width).fill(' '));
 let row=0,column=0,remainder='';
 return {
  write(chunk){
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
  line(row){return lines[row-1].join('').trim();}
 };
}
function terminal(t,fixture,options=[]){
 const conversation=options.includes('--new')||options.includes('--message-only')?[]:['--conversation-id',fixture.main];
 const process=spawn('python3',['-c',ptyDriver,cli,'chat',...conversation,...options],{
  env:{PATH:'/usr/bin:/bin:/opt/homebrew/bin',TERM:'xterm-256color',
   TORMIE_API_URL:fixture.origin,TORMIE_EXPECTED_USER_ID:fixture.user,TORMIE_TOKEN:fixture.token},
  stdio:['pipe','pipe','ignore']
 });
 const screen=terminalScreen();
 const exited=once(process,'exit');
 process.stdin.on('error',()=>{});
 process.stdout.setEncoding('utf8').on('data',chunk=>screen.write(chunk));
 t.after(()=>{if(process.exitCode===null && process.signalCode===null)process.stdin.end();});
 return {key:sequence=>process.stdin.write(sequence),send:text=>process.stdin.write(text+'\r'),
  sees:text=>screen.contains(text),line:row=>screen.line(row),
  visible:(text,options)=>until(()=>screen.contains(text),text,options),
  async waitForExit(code){assert.deepEqual(await exited,[code,null]);},
  async exit(sequence='/exit\r'){process.stdin.write(sequence);assert.deepEqual(await exited,[0,null]);}};
}

async function pageUpToHistoryBoundary(session,text){
 // At the top of a window the history starts with its pagination prompt.
 const prompt='Page Up at the top loads earlier messages.';
 const visibleStart=()=>[3,4,5,6].map(row=>session.line(row)).join('\n');
 for(let page=0;page<12;page++){
  if(session.line(3)===prompt){
   await until(()=>session.line(6)===text,'the first message in the visible window');
   return;
  }
  const previous=visibleStart();
  session.key('\x1b[5~');
  await until(()=>visibleStart()!==previous,'the next visible history page');
 }
 assert.fail('The terminal did not reach the earlier history prompt.');
}

test('message-only chat stays in Main and never sends through ordinary chat',{skip:!cli,timeout:30000},async t=>{
 const old='SYNTHETIC_HISTORY_EXCLUDED';
 const prompt='What is two plus two?';
 const reply='Two plus two is four.';
 const drafts='SYNTHETIC_DRAFT_AFTER_UNAVAILABLE';
 const writes=[];
 let providerCalls=0,routeAvailable=true;
 const f=await fixture(t,input=>{
  providerCalls++;
  assert.ok(input.messages.some(message=>message.role==='user'&&message.content===prompt));
  assert.equal(JSON.stringify(input.messages).includes(old),false);
  assert.equal(input.tools?.length??0,0);
  return response({content:reply});
 },(request,res)=>{
  if(request.method!=='POST')return false;
  writes.push({path:request.url,tools:request.headers['x-tormie-chat-tools']});
  if(routeAvailable||request.url!=='/api/v1/messages/message-only')return false;
  res.writeHead(404,{'Content-Type':'application/json'});
  res.end(JSON.stringify({error:{code:'not_found'}}));
  return true;
 });
 f.app.store.createMessage(f.user,{conversation_id:f.main,text:old},randomUUID());
 const credential=f.issue(['messages:read','messages:write','agent:run']);
 const session=terminal(t,{...f,token:credential},['--message-only']);
 await session.visible('Message only');
 await session.visible(old);
 session.send('/new Another conversation');
 await session.visible('Message-only chat stays in Main');
 session.send('/resume');
 await session.visible('Message-only chat stays in Main');
 session.send(prompt);
 await session.visible(reply);
 await session.visible('Reply saved.');
 const page=await f.request('/messages?conversation_id='+f.main);
 assert.equal(page.messages.filter(message=>message.text===prompt).length,1);
 assert.equal(page.messages.filter(message=>message.text===reply).length,1);

 routeAvailable=false;
 session.send(drafts);
 await session.visible('(not_found)');
 assert.equal(session.sees(drafts),true);
 await session.exit('\x03');
 assert.equal(providerCalls,1);
 assert.deepEqual(writes,[
  {path:'/api/v1/messages/message-only',tools:undefined},
  {path:'/api/v1/messages/message-only',tools:undefined}
 ]);
});

test('message-only chat requires its service capability before opening Main',{skip:!cli,timeout:30000},async t=>{
 let configurationReads=0,mainReads=0,sends=0;
 const f=await fixture(t,()=>assert.fail('Message-only startup must never call a model.'),(request,res)=>{
  if(request.method==='POST')sends++;
  if(request.url==='/api/v1/conversation')mainReads++;
  if(request.url!=='/api/v1/config')return false;
  configurationReads++;
  res.writeHead(200,{'Content-Type':'application/json'});
  res.end(JSON.stringify({capabilities:{}}));
  return true;
 });
 await terminal(t,f,['--message-only']).waitForExit(1);
 assert.equal(configurationReads,1);
 assert.equal(mainReads,0);
 assert.equal(sends,0);
});

test('an idle terminal discovers a peer turn and preserves the draft through the reply',
 {skip:!cli,timeout:30000},async t=>{
  let calls=0,release;
  const gate=new Promise(resolve=>{release=resolve;});
  const f=await fixture(t,async()=>{
   if(++calls===1){await gate;return response({content:'Hi! What’s on your mind?'});}
   return response({content:'How can I help?'});
  });
  t.after(release);
  const scopes=['messages:read','messages:write','agent:run'];
  const credential=f.issue(scopes),peerCredential=f.issue(scopes);
  const session=terminal(t,{...f,token:credential});
  await session.visible('Ready');
  session.key('\x1b[200~DRAFT_AFTER_PEER_TURN\x1b[201~');
  await session.visible('DRAFT_AFTER_PEER_TURN');

  const peer=await f.request('/agent/run',{credential:peerCredential,method:'POST',body:{
   conversation_id:f.main,text:'SYNTHETIC_PEER_MESSAGE'
  }});
  assert.equal(peer.status,201,JSON.stringify(peer.error));
  await session.visible('SYNTHETIC_PEER_MESSAGE',{attempts:320});
  await session.visible('Tormie is replying');

  release();
  const completed=await f.wait(peer.run.id,run=>run.status==='complete');
  await session.visible('Hi! What’s on your mind?');
  session.key('\r');
  await session.visible('How can I help?');
  const state=await f.request('/messages?conversation_id='+f.main);
  assert.equal(state.messages.filter(message=>message.id===peer.message.id).length,1);
  assert.equal(state.messages.filter(message=>message.id===completed.message_id).length,1);
  assert.equal(state.messages.filter(message=>message.text==='DRAFT_AFTER_PEER_TURN').length,1);
  assert.equal(calls,2);
  await session.exit();
});

test('an expired idle session keeps its draft open and blocks sending',
 {skip:!cli,timeout:30000},async t=>{
  let expired=false,sends=0,deniedReads=0;
  const f=await fixture(t,()=>response({content:'Synthetic response.'}),(request,res)=>{
   if(request.method==='POST'&&request.url==='/api/v1/agent/run')sends++;
   if(!expired||!request.url.startsWith('/api/v1/messages?'))return false;
   deniedReads++;
   res.writeHead(401,{'Content-Type':'application/json'});
   res.end(JSON.stringify({error:{code:'unauthenticated',message:'Synthetic expired session.'}}));
   return true;
  });
  const session=terminal(t,f);
  await session.visible('Ready');
  session.key('\x1b[200~EXPIRY_DRAFT\x1b[201~');
  await session.visible('EXPIRY_DRAFT');
  expired=true;
  await session.visible('Session expired. Copy your draft',{attempts:320});
  session.key('\r\x1b[200~_STILL_EDITABLE\x1b[201~');
  await session.visible('_STILL_EDITABLE');
  session.key('\x1b[15~');
  await until(()=>deniedReads===2,'manual refresh after the blocked send');
  assert.equal(sends,0);
  await session.exit('\x03');
});

test('an idle terminal reconciles a committed message whose acknowledgement was lost',
 {skip:!cli,timeout:30000},async t=>{
  let f,sends=0,committed;
  f=await fixture(t,()=>response({content:'Hey! What would you like to talk about?'}),(request,res)=>{
   if(request.method!=='POST'||request.url!=='/api/v1/agent/run'||request.headers.accept!=='application/json')return false;
   sends++;
   void (async()=>{
    const chunks=[];
    for await(const chunk of request)chunks.push(chunk);
    const body=JSON.parse(Buffer.concat(chunks));
    committed=await f.request('/agent/run',{method:'POST',body,key:request.headers['idempotency-key']});
    res.destroy();
   })().catch(error=>res.destroy(error));
   return true;
  });
  const session=terminal(t,f);
  await session.visible('Ready');
  session.send('SYNTHETIC_LOST_ACK_MESSAGE');
  await session.visible('Could not confirm the send');
  await session.visible('Hey! What would you like to talk about?',{attempts:320});
  assert.equal(session.sees('You · send unconfirmed'),false);
  assert.equal(committed.status,201);
  session.key('\x1b[17~');
  await session.exit();
  assert.equal(sends,1);
  const page=await f.request('/messages?include_runs=true&conversation_id='+f.main);
  assert.equal(page.messages.filter(message=>message.id===committed.message.id).length,1);
  assert.equal(page.runs.length,1);
});

test('terminal history can page through a peer backlog larger than the latest window',
 {skip:!cli,timeout:30000},async t=>{
  let olderReads=0,holdLatest=false;
  const f=await fixture(t,()=>response({content:'I’m here'}),(request,res)=>{
   const url=new URL(request.url,'http://127.0.0.1');
   if(url.pathname==='/api/v1/agent/run'&&request.method==='POST')holdLatest=false;
   if(url.pathname==='/api/v1/messages'){
    if(url.searchParams.has('cursor'))olderReads++;
    else if(holdLatest){
     res.writeHead(503,{'Content-Type':'application/json'});
     res.end(JSON.stringify({error:{code:'synthetic_temporary_unavailable',message:'Hold history until the next send.'}}));
     return true;
    }
   }
   return false;
  });
  function addMessage(text,offset){
   const message=f.app.store.createMessage(f.user,{conversation_id:f.main,text},randomUUID());
   f.app.store.db.prepare('UPDATE messages SET created_at=? WHERE id=?')
    .run(new Date(Date.UTC(2026,0,1,0,0,offset)).toISOString(),message.id);
  }
  for(let index=0;index<65;index++)addMessage('Synthetic existing message '+index,index);
  const session=terminal(t,f);
  await session.visible('Synthetic existing message 64');
  await pageUpToHistoryBoundary(session,'Synthetic existing message 5');
  session.key('\x1b[5~');
  await until(()=>session.line(4)==='Synthetic existing message 0','rendered history from the original window');
  assert.equal(olderReads,1);

  holdLatest=true;
  for(let index=0;index<120;index++){
   const label=index===2?'SYNTHETIC_GAP_BOUNDARY':'Synthetic peer message '+index;
   addMessage(label,65+index);
  }
  session.send('Send a terminal message after the peer backlog.');
  await session.visible('I’m here',{attempts:320});
  await pageUpToHistoryBoundary(session,'Synthetic peer message 62');
  session.key('\x1b[5~');
  await until(()=>session.line(6)==='SYNTHETIC_GAP_BOUNDARY','the rendered peer page at the gap');
  assert.equal(olderReads,2);
  await session.exit();
});

test('the built terminal CLI reopens a long run, recovers a poll failure and cancels the next run',
 {skip:!cli,timeout:30000},async t=>{
  let note,modelCalls=0,injectPollFailure=false;
  const terminalPolls=[];
  let resumeFirst,finishCancelled;
  const firstGate=new Promise(resolve=>{resumeFirst=resolve;});
  const cancelGate=new Promise(resolve=>{finishCancelled=resolve;});
  const fixtureApp=await fixture(t,async body=>{
   ++modelCalls;
   if(modelCalls===1){await firstGate;return call('load_tool_namespace',{namespace:'notes',query:'tormie_notes_read'});}
   if(modelCalls<=26)return call('tormie_notes_read',{record_id:note.id,version:1,offset:modelCalls-2,length:14});
   if(modelCalls===27)return response({content:`SYNTHETIC_TERMINAL_REPLY [Note](#tormie-source/${note.id}/1/original_text)`});
   await cancelGate;
   return response({content:'SYNTHETIC_LATE_REPLY'});
  },(request,response)=>{
   if(!/^\/api\/v1\/runs\/[^/]+$/.test(request.url)||request.headers.accept!=='application/json')return false;
   terminalPolls.push(request.url.split('/').at(-1));
   if(!injectPollFailure)return false;
   injectPollFailure=false;
   response.writeHead(503,{'Content-Type':'application/json'});
   response.end(JSON.stringify({error:{code:'synthetic_transient',message:'Synthetic poll failure.',retryable:true}}));
   return true;
  });
  t.after(()=>{resumeFirst();finishCancelled();});
  note=fixtureApp.app.store.createRecord(fixtureApp.user,{text:'SYNTHETIC_PTY_NOTE '.repeat(4)},'pty-note');
  fixtureApp.app.cardTools.save(fixtureApp.user,'tormie',{expected_generation:0,enabled:true,tools:['tormie_notes_read'],
   scope:{kind:'selected',refs:[{record_id:note.id,version:1}]}},'pty-tools');
  const listing=()=>fixtureApp.request('/messages?include_runs=true&conversation_id='+fixtureApp.main);
  const first=terminal(t,fixtureApp,['--tools']);
  await first.visible('Ready');
  first.send('Run the long synthetic note task.');
  await until(()=>modelCalls===1,'initial model request');
  const original=(await listing()).runs[0];
  assert.equal(original.status,'running');
  await first.exit();

  injectPollFailure=true;
  const previousPolls=terminalPolls.length;
  const reopened=terminal(t,fixtureApp,['--tools']);
  await until(()=>terminalPolls.length>=previousPolls+2,'poll recovery without refresh');
  assert.deepEqual(terminalPolls.slice(previousPolls,previousPolls+2),[original.id,original.id]);
  resumeFirst();
  const done=await fixtureApp.wait(original.id,run=>['complete','failed'].includes(run.status));
  assert.equal(done.status,'complete',JSON.stringify(done.error));
  assert.equal(done.metrics.provider_requests,27);
  await reopened.visible('SYNTHETIC_TERMINAL_REPLY');

  reopened.send('Start the cancel verification.');
  await until(()=>modelCalls===28,'the cancellable model request');
  const active=(await listing()).runs.find(run=>run.status==='running');
  assert.ok(active);
  await reopened.visible('Tormie is replying');
  reopened.send('/stop');
  await fixtureApp.wait(active.id,run=>run.status==='cancelled');
  finishCancelled();
  assert.ok(!(await listing()).messages.some(message=>message.text.includes('SYNTHETIC_LATE_REPLY')));
  await reopened.exit();
});

test('the built terminal CLI resumes after exact approval in the interactive workspace',
 {skip:!cli,timeout:30000},async t=>{
  let calls=0,lookups=0;
  const visited=[],polled=[];
  const exact='https://example.com/synthetic-terminal-approval';
  const f=await fixture(t,(body,url)=>{
   if(url.endsWith('/fetch')){
    ++lookups;assert.deepEqual(body,{url:exact});
    return Response.json({title:'Synthetic reviewed page',content:'SYNTHETIC_APPROVED_PAGE'});
   }
   switch(++calls){
    case 1:return call('load_tool_namespace',{namespace:'web',query:'web_fetch'});
    case 2:return call('web_fetch',{url:exact});
    default:
     assert.match(JSON.stringify(body.messages),/SYNTHETIC_APPROVED_PAGE/);
     return response({content:'SYNTHETIC_APPROVED_RESULT'});
   }
  },request=>{
   const url=new URL(request.url,'http://127.0.0.1');
   if(url.pathname==='/api/v1/messages' && request.headers.accept==='application/json')
    visited.push(url.searchParams.get('conversation_id'));
   if(url.pathname.startsWith('/api/v1/runs/') && request.method==='GET' && request.headers.accept==='application/json')
    polled.push(url.pathname.split('/').at(-1));
   return false;
  });
  const interactive=f.issue(undefined,'session');
  const session=terminal(t,{...f,token:interactive},['--tools','--new']);
  await session.visible('Ready');
  session.send('Fetch one approved synthetic page.');
  const conversation=await until(()=>f.app.store.db.prepare('SELECT id FROM conversations WHERE user_id=? AND id<>?').get(f.user,f.main),'fresh conversation');
  const row=await until(()=>f.app.store.db.prepare("SELECT id FROM runs WHERE conversation_id=? AND status='awaiting_approval'").get(conversation.id),'exact approval');
  await until(()=>polled.includes(row.id),'terminal polling the suspended run');
  assert.equal(lookups,0);
  assert.equal((await f.request('/runs/'+row.id)).error.code,'session_required');
  const pending=await f.wait(row.id,run=>run.status==='awaiting_approval',interactive);
  assert.deepEqual(pending.tool_requests[0].arguments,{url:exact});
  const decision='/runs/'+row.id+'/tools/'+pending.tool_requests[0].id+'/decision';
  assert.equal((await f.request(decision,{method:'POST',body:{approved:true}})).error.code,'session_required');
  const approval={credential:interactive,method:'POST',body:{approved:true},key:'pty-approve'};
  assert.equal((await f.request(decision,approval)).status,200);
  const completed=await f.wait(row.id,run=>run.status==='complete',interactive);
  assert.equal(completed.tool_requests[0].status,'complete');
  assert.equal((await f.request(decision,approval)).status,200);
  await session.visible('SYNTHETIC_APPROVED_RESULT');
  assert.equal(lookups,1);
  session.send('/rename Synthetic reviewed conversation');
  await until(()=>session.line(1).includes('Synthetic reviewed conversation'),'the saved title rendered');
  assert.equal(f.app.store.db.prepare('SELECT title FROM conversations WHERE id=?').get(conversation.id).title,'Synthetic reviewed conversation');
  const before=visited.length;
  session.send('/main');
  await until(()=>session.line(2).includes(f.main),'the exact Main conversation rendered');
  assert.ok(visited.slice(before).includes(f.main));
  session.send('/resume '+conversation.id);
  await until(()=>session.line(2).includes(conversation.id),'the exact saved conversation rendered');
  assert.ok(session.line(1).includes('Synthetic reviewed conversation'));
  assert.equal(visited.at(-1),conversation.id);
  await session.exit();
});

test('terminal refresh reconciles a run that ended while status polling was unavailable',
 {skip:!cli,timeout:30000},async t=>{
  let calls=0,unreachable,refused=0,refreshes=0,release;
  const gate=new Promise(resolve=>{release=resolve;});
  const f=await fixture(t,async()=>{
   if(++calls===1)await gate;
   return response({content:'SYNTHETIC_REFRESH_CONTINUATION'});
  },(request,response)=>{
   if(request.url.startsWith('/api/v1/messages?')&&request.headers.accept==='application/json')
    response.once('finish',()=>{refreshes++;});
   if(!unreachable||request.url!=='/api/v1/runs/'+unreachable||request.headers.accept!=='application/json')return false;
   refused++;
   response.writeHead(403,{'Content-Type':'application/json'});
   response.end(JSON.stringify({error:{code:'synthetic_run_poll_denied',retryable:false}}));
   return true;
  });
  t.after(release);
  const session=terminal(t,f);
  await session.visible('Ready');
  session.send('Start a synthetic pending turn.');
  await until(()=>calls===1,'initial turn');
  const rows=await f.request('/messages?include_runs=true&conversation_id='+f.main);
  unreachable=rows.runs[0].id;
  await until(()=>refused>0,'blocked terminal run polling');
  assert.equal((await f.request('/runs/'+unreachable+'/cancel',{method:'POST',body:{}})).run.status,'cancelled');
  release();
  const priorRefreshes=refreshes;
  session.key('\x1b[15~');
  await until(()=>refreshes>priorRefreshes,'F5 fetching the durable conversation status');
  await new Promise(resolve=>setTimeout(resolve,100));
  session.send('Send after the manual refresh.');
  await until(()=>calls===2,'next turn after manual refresh');
  const next=(await f.request('/messages?include_runs=true&conversation_id='+f.main)).runs.find(run=>run.id!==unreachable);
  assert.ok(next);
  const finished=await f.wait(next.id,run=>['complete','failed'].includes(run.status));
  assert.equal(finished.status,'complete',JSON.stringify(finished.error));
  assert.ok(finished.message_id);
  await session.exit();
});

test('interactive CLI sends a batch answer to its run without creating another message',{skip:!cli,timeout:30000},async t=>{
 const id=randomUUID(),batch=randomUUID();
 let sent,answered;
 const f=await fixture(t,()=>assert.fail('unexpected provider'),(req,res)=>{
  const reply=value=>{res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(value));};
  const read=done=>{let raw='';req.on('data',chunk=>raw+=chunk);req.on('end',()=>done(JSON.parse(raw)));};
  if(req.url==='/api/v1/agent/run'){
   read(body=>{
    sent=body;
    reply({message:{...body,role:'user'},run:{id,status:'running'}});
   });
  }else if(req.url==='/api/v1/runs/'+id){
   reply({run:{id,status:'running',todos:[{status:'in_progress',content:'Synthetic plan'}],
    question:answered?undefined:{id:batch,questions:[
     {id:'color',question:'Choose colors',multiple:true,options:['Red','Blue']},
     {id:'name',question:'Choose name',multiple:false,options:[]}]}}});
  }else if(req.url==='/api/v1/runs/'+id+'/answer'){
   read(body=>{answered=body;reply({accepted:true});});
  }else return false;
  return true;
 });
 f.app.config.ai.dsh={};
 const session=terminal(t,{...f,token:f.issue(undefined,'session')},['--tools']);
 await session.visible('Ready');
 session.send('Synthetic question');
 await session.visible('Choose colors');
 assert.equal(sent.dsh_interactive,true);
 assert.ok(sent.context_timezone);
 await session.visible('Synthetic plan');
 session.send('/answer #1,2 | Sky');
 await until(()=>answered,'batch answer');
 assert.deepEqual(answered,{id:batch,answers:[{id:'color',selected:['Red','Blue']},{id:'name',selected:[],custom:'Sky'}]});
 await session.exit();
});
