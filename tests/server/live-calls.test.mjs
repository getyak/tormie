import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter,once} from 'node:events';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import WebSocket from 'ws';
import {configuration} from '../../server/config.mjs';
import {createApplication} from '../../server/http.mjs';
import {createPreviewServer} from '../../scripts/serve.mjs';
import {grantSyntheticProcessing} from '../helpers/privacy.mjs';
import {CallTranscript,liveSession} from '../../server/live-session.mjs';

async function fixture(t,options={}) {
  const directory=mkdtempSync(join(tmpdir(),'tormie-live-'));
  const config=configuration({TORMIE_DATA_DIR:directory,TORMIE_LIVE_CALLS:'1',TORMIE_OPENAI_API_KEY:'synthetic-live-secret',...options});
  const upstream=[], clients=[];
  class Provider extends EventEmitter {
    readyState=0; bufferedAmount=0; frames=[];
    constructor(url,settings) {
      super();this.url=url;this.settings=settings;upstream.push(this);
      queueMicrotask(()=>{if(!this.readyState){this.readyState=1;this.emit('open');}});
    }
    send(bytes){
      const event=JSON.parse(bytes);
      this.frames.push(event);
      if(event.type==='session.start')queueMicrotask(()=>this.deliver({type:'session.started',session:{model:event.session.model}}));
      if(event.type==='session.close'&&!this.manualClose)queueMicrotask(()=>this.deliver({type:'session.closed',reason:'close_requested',usage:{seconds:2}}));
    }
    ping(){this.emit('pong');}
    deliver(event){this.emit('message',Buffer.from(JSON.stringify(event)),false);}
    terminate(){if(this.readyState===3)return;this.readyState=3;this.emit('close');}
  }
  const app=createApplication({config,liveProvider:Provider,startBackgroundWork:false});
  const server=createPreviewServer({application:app});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  const ws=origin.replace('http:', 'ws:')+'/api/v1/voice/call';
  t.after(async()=>{for(const c of clients)c.terminate();await app.close();await new Promise(r=>server.close(r));rmSync(directory,{recursive:true,force:true});});
  const user=app.store.createUser('call@example.invalid','synthetic-password');
  grantSyntheticProcessing(app,user);
  const auth=app.store.issueSession(user.id);
  const headers={Authorization:'Bearer '+auth.token,'X-Tormie-User-ID':user.id};
  const chat=app.store.primaryConversation(user.id);
  const start={type:'start',conversation_id:chat.id,disclosure:'openai-live-v1',voice:'marin',patience:'medium',keep:true,recent:false};
  const connect=(overrides=headers,path=ws)=>{
    const c=new WebSocket(path,{headers:overrides});
    clients.push(c);c.on('error',()=>{});return c;
  };
  async function open(extra={},socket=connect()) {
    if(socket.readyState===0)await once(socket,'open');
    socket.send(JSON.stringify({...start,...extra}));
    return {socket,reply:await read(socket)};
  }
  async function status(overrides=headers,path) {
    const c=connect(overrides,path);
    const [,res]=await once(c,'unexpected-response');res.resume();c.terminate();return res.statusCode;
  }
  return {app,origin,ws,auth,user,headers,upstream,chat,connect,open,status};
}
const read=async ws=>JSON.parse((await once(ws,'message'))[0].toString());
const finish=ws=>{ws.send(JSON.stringify({type:'end'}));return read(ws);};

test('live calls require explicit activation, account sessions, same origin and exact owner',async t=>{
  assert.equal(configuration({OPENAI_API_KEY:'synthetic'}).liveCalls,undefined);
  const f=await fixture(t);
  const discovery=await (await fetch(f.origin+'/api/v1/config')).json();
  assert.equal(discovery.capabilities.live_calls,true);
  assert.ok(!JSON.stringify(discovery).includes('synthetic-live-secret'));
  const limited=f.app.store.issueSession(f.user.id,{kind:'api',scopes:['records:write','agent:run']});
  assert.equal(await f.status({...f.headers,Authorization:'Bearer '+limited.token}),403);
  assert.equal(await f.status({...f.headers,Origin:'https://other.invalid'}),403);
  assert.equal(await f.status({...f.headers,'X-Tormie-User-ID':'wrong'}),409);
  assert.equal(await f.status(f.headers,f.ws+'?token=bad'),400);
  assert.equal(await f.status({Cookie:'tormie_session='+f.auth.token},f.ws+'?owner='+f.user.id),403);
  const c=f.connect({Cookie:'tormie_session='+f.auth.token,Origin:f.origin},f.ws+'?owner='+f.user.id);
  const {reply}=await f.open({},c);
  assert.equal(reply.model,'gpt-live-1.2');
  await finish(c);
});

test('disclosure, processing consent and conversation ownership precede provider contact', async t=>{
  const f=await fixture(t);
  const other=f.app.store.createUser('second@example.invalid','synthetic-password');
  assert.equal((await f.open({disclosure:'old'})).reply.reason,'call_consent');
  assert.equal((await f.open({instructions:'read other notes'})).reply.reason,'call_consent');
  assert.equal((await f.open({conversation_id:f.app.store.primaryConversation(other.id).id})).reply.type,'ended');
  assert.equal((await f.open({note:{record_id:crypto.randomUUID(),version:1}})).reply.reason,'call_context');
  f.app.store.privacy.update(f.user.id,{ai_processing:false,voice_transcription:true,disclosure_version:f.app.store.privacy.disclosure().version});
  assert.equal((await f.open()).reply.reason,'ai_consent_required');
  assert.equal(f.upstream.length,0);
});

test('real protocol boundary, separate captions, mute, graceful close and a single derived receipt',async t=>{
  const f=await fixture(t);
  const {reply,socket}=await f.open();
  assert.equal(reply.type,'ready');
  assert.equal(reply.sample_rate,24000);
  const p=f.upstream[0];
  assert.equal(p.url,'wss://api.openai.com/v1/live/sessions');
  assert.equal(p.frames[0].session.store,false);
  assert.ok(!JSON.stringify(p.frames).includes(f.user.id));
  assert.equal((await f.open()).reply.reason,'call_busy');
  const pcm=Buffer.alloc(1920,1);
  socket.send(pcm);
  for(const value of [true,false]){
    const seen=read(socket);
    socket.send(JSON.stringify({type:'mute',value}));
    socket.send(pcm);
    while(!p.frames.at(-1)?.type.endsWith(value?'.mute':'.unmute'))await new Promise(r=>setImmediate(r));
    const type=value?'session.input_audio.muted':'session.input_audio.unmuted';
    p.deliver({type,client_event_id:'stale'});
    await new Promise(r=>setImmediate(r));
    p.deliver({type,client_event_id:p.frames.at(-1).event_id});
    assert.deepEqual(await seen,{type:'muted',value});
  }
  const echoed=once(socket,'message');
  p.deliver({type:'session.output_audio.delta',delta:pcm.toString('base64')});
  const [bytes,binary]=await echoed;
  assert.ok(binary);assert.deepEqual(bytes,pcm);
  for(const [speaker,delta,start] of [['input','I like ',0],['output','Mm.',140],['input','tea.',200]]){
    const caption=read(socket);
    p.deliver({type:'session.'+speaker+'_transcript.delta',delta,start_ms:start,end_ms:start+100});
    assert.equal((await caption).type,'caption');
  }
  const ended=await finish(socket);
  assert.equal(ended.message_id,reply.id);
  assert.deepEqual(p.frames.map(e=>e.type),['session.start','session.input_audio.append','session.input_audio.mute','session.input_audio.unmute','session.close']);
  const messages=f.app.store.listMessages(f.user.id,{conversation_id:f.chat.id}).messages;
  assert.equal(messages.length,1);
  assert.equal(messages[0].role,'assistant');
  assert.equal(messages[0].voice_call.model,'gpt-live-1.2');
  const evidence=f.app.conversationTools.evidence;
  assert.equal(evidence.inspect(f.user.id,messages[0]).state,'ineligible');
  assert.equal(evidence.inspect(f.user.id,messages[0],undefined,{reply_to_message_id:reply.id}).state,'eligible');
  assert.match(messages[0].text,/You · I like tea\./);
  assert.match(messages[0].text,/Tormie · Mm\./);
  assert.equal(f.app.store.db.prepare('SELECT count(*) n FROM runs').get().n,0);
  assert.equal(f.app.store.db.prepare('SELECT count(*) n FROM records').get().n,0);
});
test('withdrawal ends the active stream without writing or replaying, even after late captions',async t=>{
  const f=await fixture(t);
  const {socket}=await f.open();
  const p=f.upstream[0];
  const caption=read(socket);
  p.deliver({type:'session.input_transcript.delta',delta:'synthetic',start_ms:0,end_ms:20});
  await caption;
  const ended=read(socket);
  f.app.store.privacy.update(f.user.id,{ai_processing:true,voice_transcription:false,disclosure_version:f.app.store.privacy.disclosure().version});
  assert.equal((await ended).reason,'call_revoked');
  p.deliver({type:'session.input_transcript.delta',delta:'late',start_ms:20,end_ms:50});
  assert.equal(f.app.store.listMessages(f.user.id,{}).messages.length,0);
});
test('signed out callers lose audio and cannot write a transcript',async t=>{
  const f=await fixture(t);
  const {socket}=await f.open();
  f.app.store.revoke(f.auth.token);
  assert.equal((await finish(socket)).reason,'call_unsaved');
  assert.equal(f.app.store.listMessages(f.user.id,{}).messages.length,0);
});
test('consent scopes recent text, enforces usage budget and supports ephemeral calls',async t=>{
  const f=await fixture(t,{TORMIE_LIVE_DAILY_SECONDS:'45'});
  f.app.store.insertMessage(f.user.id,{text:'synthetic user context'});
  f.app.store.insertMessage(f.user.id,{text:'not a user message'},'assistant');
  for(const recent of [false,true]){
    const {socket,reply}=await f.open({keep:false,recent});
    assert.equal(reply.max_seconds,recent?30:45);
    const p=f.upstream.at(-1);
    assert.equal(!!p.frames[0].session.input,recent);
    assert.equal(JSON.stringify(p.frames).includes('synthetic user context'),recent);
    assert.equal(JSON.stringify(p.frames).includes('not a user message'),false);
    const caption=read(socket);
    p.deliver({type:'session.input_transcript.delta',delta:'temporary',start_ms:0,end_ms:5});
    await caption;
    assert.equal((await finish(socket)).message_id,undefined);
  }
  assert.equal((await f.open()).reply.reason,'call_limit');
  assert.equal(f.app.store.listMessages(f.user.id,{}).messages.length,2);
});
test('short interruptions do not split the speaker and silence never creates a receipt',()=>{
  const tr=new CallTranscript();
  assert.equal(tr.text(1),'');
  tr.append('assistant','Hello',0,20);
  assert.equal(tr.text(1),'');
  assert.equal(liveSession({patience:'low'}).speech_eagerness,'low');
  assert.equal(liveSession({voice:'unknown'}).audio.output.voice,'marin');
});

test('a final spoken sentence is retained only after shutdown acknowledgement',async t=>{
  const f=await fixture(t);
  const {socket,reply}=await f.open();
  const p=f.upstream[0];
  p.manualClose=true;
  const final=finish(socket);
  while(p.frames.at(-1)?.type!=='session.close')await new Promise(r=>setImmediate(r));
  assert.equal(f.app.store.listMessages(f.user.id,{}).messages.length,0);
  assert.equal((await f.open()).reply.reason,'call_busy');
  p.deliver({type:'session.input_transcript.delta',delta:'Last words.',start_ms:0,end_ms:240});
  assert.equal((await final).text,'Last words.');
  const done=read(socket);
  p.deliver({type:'session.closed',reason:'close_requested',usage:{seconds:31}});
  assert.equal((await done).message_id,reply.id);
  assert.match(f.app.store.listMessages(f.user.id,{}).messages[0].text,/Last words\./);
  assert.equal(f.app.store.db.prepare('SELECT seconds FROM voice_call_usage WHERE id=?').get(reply.id).seconds,31);
});

test('a session revoked between packets never receives the next caption',async t=>{
  const f=await fixture(t);
  const {socket}=await f.open();
  const event=read(socket);
  f.app.store.revoke(f.auth.token);
  f.upstream[0].deliver({type:'session.output_transcript.delta',delta:'private',start_ms:0,end_ms:12});
  assert.equal((await event).type,'ended');
});

test('calls bind note excerpts to the exact coordinate and revision the caller reviewed',async t=>{
  const f=await fixture(t);
  const user=f.user.id;
  const record=f.app.store.createRecord(user,{text:'Synthetic note excerpt.'},'note');
  const ref={record_id:record.id,version:1,coordinate:'original_text'};
  const chat=f.app.agents.contexts.card(user,'tormie',ref);
  const note={...ref,revision:chat.context_revision};
  for(const change of [{revision:note.revision+1},{coordinate:'derived_transcript'},{version:2}]){
    assert.equal((await f.open({conversation_id:chat.id,note:{...note,...change}})).reply.reason,'call_context');
  }
  assert.equal(f.upstream.length,0);
  const {socket,reply}=await f.open({conversation_id:chat.id,note});
  assert.equal(reply.type,'ready');
  assert.ok(f.upstream[0].frames[0].session.input[0].content[0].text.includes(record.text));
  const caption=read(socket);
  f.upstream[0].deliver({type:'session.input_transcript.delta',delta:'Hi',start_ms:0,end_ms:10});
  await caption;
  assert.equal((await finish(socket)).message_id,reply.id);
  assert.equal(f.app.store.listMessages(user,{conversation_id:chat.id}).messages[0].sources[0].coordinate,ref.coordinate);
});
