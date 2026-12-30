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

async function fixture(t,options={},startError=null) {
  const directory=mkdtempSync(join(tmpdir(),'tormie-live-'));
  const config=configuration({TORMIE_DATA_DIR:directory,TORMIE_LIVE_CALLS:'1',TORMIE_OPENAI_API_KEY:'synthetic-live-secret',...options});
  const upstream=[], clients=[];
  class Provider extends EventEmitter {
    readyState=0; bufferedAmount=0; frames=[];
    constructor(url,settings) {
      super();this.url=url;this.settings=settings;upstream.push(this);
      queueMicrotask(()=>{
        if(this.readyState)return;
        if(startError?.http)return this.emit('unexpected-response',{},{
          statusCode:startError.http,headers:{private:'synthetic-private-info'},resume(){}
        });
        this.readyState=1;
        this.emit('open');
      });
    }
    send(bytes){
      const event=JSON.parse(bytes);
      this.frames.push(event);
      if(event.type==='session.create')queueMicrotask(()=>this.deliver(startError ?? {type:'session.created',session:{id:'fresh'}}));
      if(event.type==='session.start')queueMicrotask(()=>this.deliver(startError ?? {type:'session.started',session:{model:event.session.model}}));
      if(event.type==='session.close'&&!this.manualClose)queueMicrotask(()=>this.deliver(this.frames[0].type==='session.create'?{type:'session.closed'}:{type:'session.closed',reason:'close_requested',usage:{seconds:2}}));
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
  return {app,config,directory,origin,ws,auth,user,headers,upstream,chat,connect,open,status};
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

test('a provider rejection before audio stays private and writes no transcript',async t=>{
  const f=await fixture(t,{},{
    type:'error',error:{code:'credit_balance_exhausted',message:'Synthetic billing details'}
  });
  const {reply}=await f.open({keep:true});
  assert.deepEqual(reply,{type:'ended',reason:'call_model_quota',seconds:0});
  assert.deepEqual(f.upstream[0].frames.map(e=>e.type),['session.start']);
  assert.equal(f.app.store.listMessages(f.user.id,{conversation_id:f.chat.id}).messages.length,0);
  assert.equal(f.app.store.db.prepare('SELECT count(*) n FROM runs').get().n,0);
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
test('both call speeds distinguish unfinished speech from complete requests',()=>{
  for (const patience of ['medium','low']) {
    const session=liveSession({patience});
    assert.equal(session.speech_eagerness,patience);
    assert.match(session.instructions,/silence after an unfinished clause.*respond with silence/);
    assert.match(session.instructions,/complete request, answer promptly/);
    assert.match(session.instructions,/skip the preamble/i);
    assert.equal(session.instructions.includes('extra thinking time'),patience==='low');
  }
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

test('removing an account erases its transcript but cannot reset the service allowance',async t=>{
  const f=await fixture(t,{TORMIE_LIVE_SERVICE_SECONDS:'35'});
  const {socket}=await f.open();
  const caption=read(socket);
  f.upstream[0].deliver({type:'session.input_transcript.delta',delta:'Erasable.',start_ms:0,end_ms:12});
  await caption;
  assert.ok((await finish(socket)).message_id);
  const {store}=f.app;
  assert.equal(store.privacy.erase(f.user.id).deleted,true);
  for(const table of ['voice_call_usage','message_voice_calls','messages']){
    assert.equal(store.db.prepare('SELECT COUNT(*) n FROM '+table).get().n,0);
  }
  assert.equal(store.db.prepare('SELECT SUM(seconds) n FROM voice_call_totals').get().n,15);
});

test('a provider abort while hanging up cannot produce a success receipt',async t=>{
  const f=await fixture(t);
  const {socket}=await f.open();
  const p=f.upstream[0];p.manualClose=true;
  const caption=read(socket);
  p.deliver({type:'session.input_transcript.delta',delta:'Interrupted.',start_ms:0,end_ms:60});
  await caption;
  const done=finish(socket);
  while(p.frames.at(-1)?.type!=='session.close')await new Promise(r=>setImmediate(r));
  p.deliver({type:'session.closed',reason:'connection_lost'});
  assert.equal((await done).reason,'call_disconnected');
  assert.equal(f.app.store.listMessages(f.user.id,{}).messages.length,0);
});

test('disabling calls on restart preserves receipt isolation and account erasure',async t=>{
  const f=await fixture(t);
  const {socket}=await f.open();
  const caption=read(socket);
  f.upstream[0].deliver({type:'session.input_transcript.delta',delta:'Private caption.',start_ms:0,end_ms:60});
  await caption;
  const id=(await finish(socket)).message_id;
  assert.ok(id);
  await f.app.close();
  const config=configuration({TORMIE_DATA_DIR:f.directory,TORMIE_LIVE_CALLS:'0',TORMIE_OPENAI_API_KEY:'synthetic-live-secret'});
  const off=createApplication({config,startBackgroundWork:false});
  const server=createPreviewServer({application:off});
  try{
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const origin='http://127.0.0.1:'+server.address().port;
    const discovery=await (await fetch(origin+'/api/v1/config')).json();
    assert.equal(discovery.capabilities.live_calls,undefined);
    assert.equal(await f.status(f.headers,origin.replace('http:', 'ws:')+'/api/v1/voice/call'),404);
    const [message]=off.store.listMessages(f.user.id,{conversation_id:f.chat.id}).messages;
    assert.equal(message.id,id);
    assert.equal(message.voice_call.model,'gpt-live-1.2');
    assert.equal(off.conversationTools.evidence.inspect(f.user.id,message).state,'ineligible');
    assert.equal(off.store.privacy.erase(f.user.id).deleted,true);
    assert.equal(off.store.db.prepare('SELECT count(*) n FROM message_voice_calls').get().n,0);
  }finally{
    await off.close();
    await new Promise(r=>server.close(r));
  }
});

for(const mute of [true,false])test('a stalled '+(mute?'mute receipt':'provider stream')+' closes without persisting partial captions',async t=>{
  const f=await fixture(t);
  const {socket}=await f.open();
  const p=f.upstream[0],caption=read(socket);
  p.deliver({type:'session.input_transcript.delta',delta:'Partial.',start_ms:0,end_ms:12});
  await caption;
  const ended=read(socket);
  if(mute){
    socket.send(JSON.stringify({type:'mute',value:true}));
    while(p.frames.at(-1)?.type!=='session.input_audio.mute')await new Promise(r=>setImmediate(r));
    p.deliver({type:'session.input_audio.muted',client_event_id:'wrong'});
  }
  const now=performance.now();
  t.mock.method(performance,'now',()=>now+(mute?4600:16000));
  assert.equal((await ended).reason,'call_disconnected');
  assert.equal(p.readyState,3);
  assert.equal(f.app.store.listMessages(f.user.id,{}).messages.length,0);
});

const dual={TORMIE_SEEDUPLEX_API_KEY:'synthetic-voice-only'};
const seed={model:'doubao-seeduplex-3.0',voice:'vv',disclosure:'volcengine-seeduplex-v1'};

test('Seeduplex needs a separate capability and never borrows OpenAI or ASR credentials',async t=>{
  const legacy=await fixture(t,{DOUBAO_ASR_STREAMING_RESOURCE_ID:'synthetic-asr'});
  assert.equal((await legacy.open(seed)).reply.reason,'call_unavailable');
  assert.equal(legacy.upstream.length,0);
  const f=await fixture(t,{...dual,TORMIE_OPENAI_API_KEY:''});
  const info=await (await fetch(f.origin+'/api/v1/config')).json();
  assert.equal(info.capabilities.live_seeduplex,true);
  assert.equal(info.capabilities.live_calls,undefined);
  assert.ok(!JSON.stringify(info).includes(dual.TORMIE_SEEDUPLEX_API_KEY));
  assert.equal((await f.open()).reply.reason,'call_unavailable');
  assert.equal(f.upstream.length,0);
  const {socket,reply}=await f.open(seed);
  assert.equal(reply.model,seed.model);
  assert.equal((await finish(socket)).reason,'ended');
});

test('switching models never carries consent, notes, history or a remote session across calls',async t=>{
  const f=await fixture(t,dual);
  for(const invalid of [{model:null},{model:'unlisted'},{disclosure:seed.disclosure},
    {...seed,disclosure:'openai-live-v1'},{...seed,voice:'marin'},{...seed,note:null},
    {...seed,recent:true},{...seed,session_id:'outside'}]){
    assert.equal((await f.open(invalid)).reply.reason,'call_consent');
  }
  assert.equal(f.upstream.length,0);
  const a=await f.open();
  assert.equal(a.reply.model,'gpt-live-1.2');
  assert.equal((await f.open(seed)).reply.reason,'call_busy');
  await finish(a.socket);
  const b=await f.open(seed);
  assert.equal(b.reply.model,seed.model);
  const [gpt,p]=f.upstream;
  assert.equal(gpt.settings.headers['X-Api-Key'],undefined);
  assert.equal(p.url,'wss://openspeech.bytedance.com/api/v3/duplex/realtime/dialogue');
  assert.equal(p.settings.headers.Authorization,undefined);
  assert.equal(p.settings.headers['X-Api-Key'],dual.TORMIE_SEEDUPLEX_API_KEY);
  assert.match(p.settings.headers['X-Api-Connect-Id'],/^[a-f0-9-]{36}$/);
  assert.equal(p.frames[0].type,'session.create');
  const {session}=p.frames[0];
  assert.equal(session.model,'1.2.6.1');
  assert.equal(session.audio.input.format.rate,16000);
  assert.equal(session.audio.output.format.rate,24000);
  assert.equal(session.audio.output.voice,'zh_female_vv_jupiter_bigtts');
  assert.equal(session.id,undefined);
  assert.deepEqual(p.frames[0].extension.dialog.extra,{enable_volc_websearch:false,enable_music:false});
  assert.equal(session.extension,undefined);
  assert.ok(!JSON.stringify(session).includes(f.user.id));
  assert.ok(!JSON.stringify(session).includes(f.chat.id));
  await finish(b.socket);
});

test('Seeduplex reblocks PCM, clears queued sound on mute and replaces Chinese partial captions', {timeout:5000},async t=>{
  const f=await fixture(t,dual);
  const {socket,reply}=await f.open(seed);
  const p=f.upstream[0];
  socket.send(Buffer.alloc(1920,1));
  while(p.frames.length<3)await new Promise(r=>setTimeout(r,5));
  for(const frame of p.frames.slice(1)){
    assert.equal(frame.type,'input_audio_buffer.append');
    assert.equal(Buffer.from(frame.audio,'base64').length,640);
  }
  socket.send(Buffer.alloc(9600,2));
  socket.send(JSON.stringify({type:'mute',value:true}));
  assert.deepEqual(await read(socket),{type:'muted',value:true});
  socket.send(Buffer.alloc(1920,2));
  await new Promise(r=>setTimeout(r,60));
  assert.equal(p.frames.at(-1).type,'input_audio_mute.commit');
  socket.send(JSON.stringify({type:'mute',value:false}));
  assert.deepEqual(await read(socket),{type:'muted',value:false});
  socket.send(Buffer.alloc(960));
  while(p.frames.at(-1).type!=='input_audio_buffer.append')await new Promise(r=>setTimeout(r,5));
  assert.deepEqual(Buffer.from(p.frames.at(-1).audio,'base64'),Buffer.alloc(640));
  async function from(event){
    const next=read(socket);
    p.deliver(event);
    return next;
  }
  const user='conversation.item.input_audio_transcription.';
  assert.equal((await from({type:user+'started'})).type,'interrupt');
  const first=await from({type:user+'delta',delta:'我想'});
  const final=await from({type:user+'completed',transcript:'我想散步。'});
  assert.equal(final.id,first.id);
  assert.equal(final.text,'我想散步。');
  const ai=await from({type:'response.output_text.delta',response_id:'old',delta:'那就'});
  assert.equal((await from({type:'response.output_text.done',response_id:'old',text:'那就走吧。'})).id,ai.id);
  const pcm=Buffer.alloc(1920,1);
  const sound=once(socket,'message');
  p.deliver({type:'response.output_audio.delta',response_id:'old',audio:pcm.toString('base64')});
  assert.deepEqual((await sound)[0],pcm);
  assert.equal((await from({type:user+'started'})).type,'interrupt');
  p.deliver({type:'response.output_audio.delta',response_id:'old',audio:pcm.toString('base64')});
  assert.notEqual((await from({type:user+'completed',transcript:'等一下。'})).id,first.id);
  const ended=await finish(socket);
  assert.equal(ended.message_id,reply.id);
  const [message]=f.app.store.listMessages(f.user.id,{conversation_id:f.chat.id}).messages;
  assert.equal(message.voice_call.model,seed.model);
  assert.match(message.text,/You · 我想散步。/);
  assert.match(message.text,/Tormie · 那就走吧。/);
  assert.doesNotMatch(message.text,/我想我想|那就那就/);
});

test('Seeduplex rejects mismatched sessions and never retries another provider',async t=>{
  for(const error of [{type:'error',message:'private detail'},{type:'session.created',session:{id:'x',model:'wrong'}}]){
    const f=await fixture(t,dual,error);
    const {reply}=await f.open(seed);
    assert.equal(reply.type,'ended');
    assert.equal(reply.message_id,undefined);
    assert.ok(!JSON.stringify(reply).includes('private detail'));
    assert.equal(f.upstream.length,1);
  }
});

test('late audio cannot resume after a barge-in when ASR finishes first',async()=>{
  const {SeedEvents}=await import('../../server/seeduplex.mjs');
  const events=new SeedEvents();
  const audio={type:'response.output_audio.delta',delta:'AAAA'};
  events.read({...audio,response_id:'previous'});
  assert.equal(events.read({type:'conversation.item.input_audio_transcription.started'}).type,'interrupt');
  events.read({type:'conversation.item.input_audio_transcription.completed',transcript:'改成上海'},500);
  assert.equal(events.read(audio),undefined);
  assert.equal(events.read({...audio,response_id:'previous'}),undefined);
  events.read({type:'response.output_audio.started',response_id:'next'});
  assert.equal(events.read(audio).delta,audio.delta);
});

test('a failed Seeduplex caption or aborted shutdown cannot persist a partial call',async t=>{
  for(const failed of [true,false]){
    const f=await fixture(t,dual);
    const {socket}=await f.open(seed);
    const p=f.upstream[0];
    const caption=read(socket);
    p.deliver({type:'conversation.item.input_audio_transcription.delta',delta:'还没说完'});
    await caption;
    if(failed)p.deliver({type:'conversation.item.input_audio_transcription.failed'});
    p.manualClose=true;
    const receipt=finish(socket);
    while(p.frames.at(-1).type!=='session.close')await new Promise(r=>setTimeout(r,5));
    p.deliver({type:'session.closed',...(!failed?{reason:'connection_lost'}:{})});
    const end=await receipt;
    assert.equal(end.message_id,undefined);
    assert.equal(end.reason,failed?'call_unsaved':'call_disconnected');
    assert.equal(f.app.store.listMessages(f.user.id,{conversation_id:f.chat.id}).messages.length,0);
  }
});

test('timer jitter does not accumulate across a minute of Seeduplex speech',async()=>{
  const {SeedInput}=await import('../../server/seeduplex.mjs');
  let now=0,timer;
  const clock={
    performance:{now:()=>now},
    setTimeout(fn,ms) {
      assert.equal(timer,undefined);
      // Every wakeup is 3 ms late. A relative scheduler eventually overflows.
      return timer={fn,time:now+ms+3};
    },
    clearTimeout(){timer=undefined;}
  };
  const times=[];
  const input=new SeedInput(()=>times.push(now),()=>assert.fail('relay failed'),clock);
  function advance(end) {
    while(timer && timer.time<=end){
      const task=timer;
      timer=undefined;
      now=task.time;
      task.fn();
    }
    now=end;
  }
  const pcm=Buffer.alloc(1920);
  for(let ms=0;ms<60000;ms+=40) {
    advance(ms);
    input.push(pcm);
  }
  advance(60020);
  assert.equal(times.length,3000);
  assert.ok(times.at(-1)<=59984);
  assert.ok(times.every((value,i)=>!i || value-times[i-1]>=15));
  input.clear();
});

test('upstream access rejection is distinct from the caller session, rate limits and network faults',async t=>{
  for(const [http,reason] of [[401,'call_model_access'],[403,'call_model_access'],[429,'call_busy'],[500,'call_unavailable']]){
    const f=await fixture(t,dual,{http});
    const {reply}=await f.open(seed);
    assert.deepEqual(reply,{type:'ended',reason,seconds:0});
    assert.equal(f.upstream.length,1);
    assert.equal(f.upstream[0].frames.length,0);
    assert.equal(f.app.store.listMessages(f.user.id,{conversation_id:f.chat.id}).messages.length,0);
  }
});

test('Seeduplex cancels unsent playback on user speech and on hangup', {timeout:4500},async t=>{
  const f=await fixture(t,dual);
  const {socket}=await f.open(seed);
  const p=f.upstream[0],events=[];
  socket.on('message',(data,binary)=>events.push(binary?data.length:JSON.parse(data).type));
  const audio={type:'response.output_audio.delta',response_id:'first',delta:Buffer.alloc(48000,1).toString('base64')};
  p.deliver(audio);
  p.deliver({type:'conversation.item.input_audio_transcription.started'});
  while(!events.includes('interrupt'))await new Promise(r=>setTimeout(r,5));
  assert.deepEqual(events,[1920,1920,1920,'interrupt']);
  await new Promise(r=>setTimeout(r,100));
  assert.equal(events.at(-1),'interrupt');
  const received=once(socket,'message');
  p.deliver({...audio,response_id:'second'});
  await received;
  socket.send(JSON.stringify({type:'end'}));
  await once(socket,'close');
  assert.equal(events.at(-1),'ended');
  assert.ok(events.length<15);
  assert.equal(p.readyState,3);
});

function playbackClock(){
  let now=0,timer;
  return {
    performance:{now:()=>now},
    setTimeout(fn,delay){
      assert.equal(timer,undefined);
      return timer={fn,at:now+delay};
    },
    clearTimeout(id){if(timer===id)timer=undefined;},
    advance(end) {
      while(timer && timer.at<=end) {
        const task=timer;
        timer=undefined;
        now=task.at;
        task.fn();
      }
      now=end;
    }
  };
}

test('extended waiting defers captions and audio together, then cancels or releases both',async()=>{
  const {SeedOutput}=await import('../../server/seeduplex.mjs');
  const clock=playbackClock(),events=[];
  const output=new SeedOutput(()=>events.push('audio'),()=>assert.fail('playback failed'),clock);
  const reply=()=>{
    output.caption(()=>events.push('text'),'好');
    output.push(Buffer.alloc(1920));
  };
  output.waitForContinuation('让我想一想，我想把周五的会改到。');
  reply();
  clock.advance(3000);
  assert.deepEqual(events,[]);
  output.clear();
  clock.advance(3300);
  assert.deepEqual(events,[]);
  output.waitForContinuation('下周一上午。');
  reply();
  assert.deepEqual(events,['text','audio']);
  output.waitForContinuation('Let me think...');
  reply();
  clock.advance(6499);
  assert.equal(events.length,2);
  clock.advance(6500);
  assert.deepEqual(events,['text','audio','text','audio']);
  output.waitForContinuation('等我一下');
  assert.throws(()=>output.caption(()=>{},'大'.repeat(32001)),/Caption backlog/);
  output.clear();
});

test('near-end speech yields playback without discarding it on a false alarm',async()=>{
  const {SeedOutput}=await import('../../server/seeduplex.mjs');
  const clock=playbackClock();
  let bytes=0;
  const output=new SeedOutput(frame=>bytes+=frame.length,()=>assert.fail('playback failed'),clock);
  output.push(Buffer.alloc(48000));
  output.observe(Buffer.alloc(9600));
  output.observe(Buffer.alloc(960,7));
  clock.advance(120);
  assert.equal(bytes,6*1920);
  output.observe(Buffer.alloc(9600));
  output.observe(Buffer.alloc(2880,7));
  clock.advance(1319);
  assert.equal(bytes,6*1920);
  clock.advance(2400);
  assert.equal(bytes,48000);
  assert.throws(()=>output.push(Buffer.alloc(48000*30+2)),/Playback backlog/);
  output.clear();
});

test('hanging up while waiting cannot save a cancelled answer from a late final caption',{timeout:4500},async t=>{
  const f=await fixture(t,dual);
  const {socket}=await f.open({...seed,patience:'low',keep:true});
  const p=f.upstream[0],events=[];
  p.manualClose=true;
  socket.on('message',(data,binary)=>events.push(binary?'audio':JSON.parse(data).type));
  p.deliver({type:'conversation.item.input_audio_transcription.completed',text:'等我一下。'});
  p.deliver({type:'response.output_text.delta',response_id:'withheld',delta:'好的'});
  p.deliver({type:'response.output_audio.delta',response_id:'withheld',audio:Buffer.alloc(1920,1).toString('base64')});
  socket.send(JSON.stringify({type:'end'}));
  while(p.frames.at(-1)?.type!=='session.close')await new Promise(r=>setTimeout(r,5));
  const closed=once(socket,'close');
  p.deliver({type:'response.output_text.done',response_id:'withheld',text:'好的，你慢慢想。'});
  p.deliver({type:'session.closed'});
  await closed;
  assert.deepEqual(events,['caption','ended']);
  const [message]=f.app.store.listMessages(f.user.id,{conversation_id:f.chat.id}).messages;
  assert.match(message.text,/You · 等我一下。/);
  assert.doesNotMatch(message.text,/好的|慢慢想/);
});

test('a scoped voice pilot advertises and admits only the selected signed-in accounts',async t=>{
  const f=await fixture(t,{...dual,TORMIE_LIVE_USER_IDS:''});
  async function discover(headers){
    const response=await fetch(f.origin+'/api/v1/config',{headers});
    assert.match(response.headers.get('cache-control'),/no-store/);
    const {capabilities:c}=await response.json();
    assert.equal(c.live_call_session,true);
    return [!!c.live_calls,!!c.live_seeduplex];
  }
  assert.deepEqual(await discover(f.headers),[false,false]);
  assert.equal(await f.status(),403);
  assert.equal(f.upstream.length,0);
  f.config.liveCalls.users.add(f.user.id);
  assert.deepEqual(await discover(),[false,false]);
  assert.deepEqual(await discover({Authorization:'Bearer expired'}),[false,false]);
  assert.deepEqual(await discover(f.headers),[true,true]);
  const other=f.app.store.createUser('other-caller@example.invalid','synthetic-password');
  const session=f.app.store.issueSession(other.id);
  const headers={Authorization:'Bearer '+session.token,'X-Tormie-User-ID':other.id};
  assert.deepEqual(await discover(headers),[false,false]);
  assert.equal(await f.status(headers),403);
  assert.equal(f.upstream.length,0);
  const {socket,reply}=await f.open({...seed,keep:false});
  assert.equal(reply.type,'ready');
  f.config.liveCalls.users.clear();
  const end=read(socket);
  f.upstream[0].deliver({type:'response.output_text.delta',response_id:'late',delta:'withheld'});
  assert.equal((await end).type,'ended');
});

const toolSession={...seed,keep:false,disclosure:'volcengine-seeduplex-tools-v1',time_zone:'Asia/Shanghai'};
const enabledTools={...dual,DEEPSEEK_API_KEY:'synthetic-only'};
const started=item_id=>({type:'conversation.item.input_audio_transcription.started',item_id});
const completed=(item_id,text)=>({type:'conversation.item.input_audio_transcription.completed',item_id,text});
const invoke=(call_id,utterance)=>({type:'response.function_call_arguments.done',
  items:[{name:'tormie_chat',call_id,arguments:JSON.stringify({utterance})}]});

test('chat delegation needs signed-in discovery, an enabled chat engine and a separate disclosure',async t=>{
  const off=await fixture(t,dual);
  assert.equal((await off.open(toolSession)).reply.reason,'call_consent');
  const f=await fixture(t,enabledTools);
  const flags=async headers=>(await (await fetch(f.origin+'/api/v1/config',{headers})).json()).capabilities;
  assert.equal((await flags(f.headers)).live_seeduplex_tools,true);
  assert.equal((await flags({})).live_seeduplex_tools,undefined);
  for(const bad of [{...seed,time_zone:'UTC'},{...toolSession,time_zone:'not a zone'},{...toolSession,recent:true},
    {...toolSession,note:{}},{...toolSession,tools:[]},{...toolSession,model:'gpt-live-1.2'}])
    assert.equal((await f.open(bad)).reply.reason,'call_consent');
  assert.equal(f.upstream.length,0);
});

for(const question of [false,true])test('one scoped chat run for voice, returning to chat for '+
    (question?'interactive questions':'approval'),{timeout:6000},async t=>{
  const f=await fixture(t,enabledTools);
  f.app.runs.wake=()=>{};
  const {socket,reply}=await f.open(toolSession);
  assert.equal(reply.type,'ready');
  const p=f.upstream[0];
  assert.deepEqual(p.frames[0].session.tools.map(t=>t.name),['tormie_chat']);
  socket.send(Buffer.alloc(1920,3));
  for(let i=0;i<50&&!p.frames.some(e=>e.type==='input_audio_buffer.append');i++)await new Promise(r=>setTimeout(r,10));
  const text='请使用工具搜索我的笔记。';
  p.deliver(started('one'));assert.equal((await read(socket)).type,'interrupt');
  p.deliver(completed('one',text));assert.equal((await read(socket)).type,'caption');
  p.deliver(invoke('ok1','搜索我的笔记'));
  assert.deepEqual(await read(socket),{type:'tool',status:'running'});
  p.deliver(invoke('ok1','搜索我的笔记'));
  const rows=f.app.store.db.prepare("SELECT * FROM runs WHERE user_id=? AND kind='conversation'").all(f.user.id);
  assert.equal(rows.length,1);
  const row=rows[0],input=JSON.parse(row.input);
  assert.equal(input.tools_authorized,true);
  assert.equal(input.note_create_review,true);
  assert.equal(row.conversation_id,f.chat.id);
  assert.equal(f.app.store.listMessages(f.user.id,{}).messages[0].text,text);
  const status=question?'running':'awaiting_approval';
  f.app.store.db.prepare('UPDATE runs SET status=? WHERE id=?').run(status,row.id);
  if(question)f.app.runs.interactions.waiting.set(row.id,{});
  try { assert.deepEqual(await read(socket),{type:'tool',status:'review'}); }
  finally { f.app.runs.interactions.waiting.delete(row.id); }
  const lines=p.frames.filter(e=>e.type==='speech_text_buffer.commit');
  assert.deepEqual(lines.map(e=>e.text),['好，我来查一下。','需要你到聊天里确认一下。']);
  assert.equal(f.app.runs.owned(f.user.id,row.id).status,status);
  await finish(socket);
});

test('voice delegation ignores stale, muted, incomplete, repeated and rewritten instructions',async()=>{
  const {SeedTools}=await import('../../server/seed-tools.mjs');
  const submitted=[],replies=[];
  const tools=new SeedTools({write:e=>replies.push(e),send:()=>{},start:(_,text)=>{
    submitted.push(text);return ()=>({status:'complete',answer:'private answer'});
  }});
  const emit=event=>tools.observe(event,10);
  const turn=(id,text)=>{emit(started(id));emit(completed(id,text));};
  tools.forwarded();
  emit(started('first'));emit(invoke('a','unconfirmed'));
  emit(completed('first','find notes'));
  tools.mute();
  turn('delayed','old command');emit(invoke('b','old command'));
  tools.forwarded();turn('first','find notes');emit(invoke('c','find notes'));
  tools.forwarded();turn('price','记录价格 1.5 元');
  emit(invoke('price-value','记录价格 15 元'));
  tools.forwarded();turn('second','keep this note');
  emit({...invoke('d','keep this note'),response_id:'stale'});
  emit(invoke('e','delete this note'));
  emit({...invoke('f','keep this note'),item_id:'first'});
  assert.equal(submitted.length,0);
  emit(invoke('g','keep this note'));emit(invoke('g','keep this note'));emit(invoke('h','keep this note'));
  tools.forwarded();turn('third','interrupt');
  tools.tick(20);
  assert.deepEqual(submitted,['keep this note']);
  assert.equal(JSON.stringify(replies).includes('private answer'),false);
  tools.tick(2100);
  assert.equal(JSON.stringify(replies.at(-1)).includes('private answer'),true);
});

test('a delayed tool startup preserves queued speech, bounds silence and clears it on mute',async()=>{
  const {SeedInput}=await import('../../server/seeduplex.mjs');
  let now=0,timer;
  const clock={performance:{now:()=>now},setTimeout(fn,ms){return timer={fn,time:now+ms};},clearTimeout(){timer=undefined;}};
  const frames=[];
  const input=new SeedInput(event=>frames.push(Buffer.from(event.audio,'base64')),()=>assert.fail(),clock);
  function drain(){
    while(timer){const task=timer;timer=undefined;now=task.time;task.fn();}
  }
  // Server resumes with 1.6 seconds in the WebSocket receive queue.
  for(let i=0;i<40;i++)input.push(Buffer.alloc(1920,3));
  drain();
  assert.equal(frames.length,80);
  assert.ok(frames.every(f=>f.some(x=>x!==0)));
  const n=frames.length;
  for(let i=0;i<110;i++)input.push(Buffer.alloc(1920));
  input.push(Buffer.alloc(1920,3));drain();
  assert.ok(frames.length-n<45);
  assert.ok(frames.at(-1).some(x=>x!==0));
  input.push(Buffer.alloc(1920,2));input.clear();
  assert.equal(timer,undefined);
  assert.throws(()=>{for(let i=0;i<90;i++)input.push(Buffer.alloc(1920,5));},{code:'call_busy'});
  input.clear();
});

test('a slower chat search can still answer aloud without starting another run',async()=>{
  const {SeedTools}=await import('../../server/seed-tools.mjs');
  let done=false,starts=0;
  const replies=[];
  const tools=new SeedTools({write:e=>replies.push(e),send:()=>{},start:()=>{
    starts++;return ()=>done?{status:'complete',answer:'14:40'}:undefined;
  }});
  tools.forwarded();
  tools.observe(started('A'),1);
  tools.observe(completed('A','会议几点'),2);
  tools.observe(invoke('A1','会议几点'),3);
  tools.tick(21000);
  assert.deepEqual(replies,[{type:'speech_text_buffer.commit',text:'好，我来查一下。'}]);
  done=true;tools.tick(21500);tools.tick(47000);
  assert.equal(starts,1);
  assert.equal(replies.length,2);
  assert.deepEqual(replies[1],{type:'speech_text_buffer.commit',text:'14:40'});
});

test('a live time lookup uses a real scoped tool receipt and a verified note without a planning turn',{timeout:8500},async t=>{
  const f=await fixture(t,enabledTools);
  const {runs,store}=f.app;
  const user=f.user.id;
  const grant=runs.cardTools.snapshot(user);
  runs.cardTools.save(user,'tormie',{expected_generation:grant.generation,enabled:true,
    tools:['tormie_notes_search','tormie_notes_read'],scope:{kind:'library'}},'grant');
  const note=store.createRecord(user,{text:'[Synthetic] 松林项目的会议时间是下午三点半。'},'time');
  let dispatches=0;
  runs.fetch=async()=>{dispatches++;throw new Error('Unexpected model call');};
  const {socket}=await f.open(toolSession);
  const events=[];
  socket.on('message',(data,binary)=>{if(!binary)events.push(JSON.parse(data));});
  socket.send(Buffer.alloc(1920,3));
  const p=f.upstream[0];
  for(let i=0;i<50&&!p.frames.some(e=>e.type==='input_audio_buffer.append');i++)await new Promise(r=>setTimeout(r,10));
  const question='查一下我的笔记，松林项目几点开会？';
  p.deliver(started('one'));p.deliver(completed('one',question));p.deliver(invoke('lookup',question));
  p.deliver({type:'response.output_audio.started',tts_type:'chat_tts_text',response_id:'ack'});
  p.deliver({type:'response.output_audio.done',response_id:'ack'});
  for(let i=0;i<55 && events.filter(e=>e.type==='tool').length<2;i++)await new Promise(r=>setTimeout(r,80));
  assert.equal(dispatches,0);
  assert.deepEqual(events.filter(e=>e.type==='tool').map(e=>e.status),['running','complete']);
  assert.deepEqual(p.frames.filter(e=>e.type==='speech_text_buffer.commit').map(e=>e.text),['好，我来查一下。','笔记里写的是下午三点半。']);
  const reply=store.listMessages(user,{}).messages.find(m=>m.role==='assistant');
  assert.equal(reply.sources[0].record_id,note.id);
  p.deliver({type:'response.output_audio.started',tts_type:'chat_tts_text',response_id:'final'});
  assert.equal((await read(socket)).text,reply.text);
  assert.equal((await finish(socket)).reason,'ended');
});

async function backgroundLookup() {
  const {SeedTools}=await import('../../server/seed-tools.mjs');
  const messages=[],replies=[];
  let allowed=true,ready=true;
  const tools=new SeedTools({write:e=>replies.push(e),send:e=>messages.push(e.status),start:()=>()=>{
    if(!allowed)throw new Error('revoked');
    if(ready)return {status:'complete',answer:'**14:40** [note](tormie://private)'};
  }});
  tools.forwarded();
  tools.observe(started('first'),1);
  tools.observe(completed('first','查一下笔记'),2);
  tools.observe(invoke('lookup','查一下笔记'),3);
  tools.forwarded();
  assert.equal(replies[0].text,'好，我来查一下。');
  return {tools,messages,replies,revoke(){allowed=false;},delay(){ready=false;}};
}

test('background completion waits for ASR, the next reply and the playback queue, then speaks once',async()=>{
  const {tools,replies,messages}=await backgroundLookup();
  tools.observe(started('next'),100);
  tools.tick(3200);
  tools.observe(completed('next','三加五等于几'),3500);
  tools.tick(3850);
  tools.observe({type:'response.output_audio.started'},3900);
  tools.tick(6000);
  tools.observe({type:'response.output_audio.done'},6200);
  tools.tick(7000,true);
  assert.deepEqual(messages,['running']);
  tools.tick(7500);
  tools.tick(9600);
  assert.deepEqual(messages,['running','complete']);
  assert.equal(replies.length,2);
  assert.equal(replies[1].text,'14:40 note');
});

test('mute or a spoken privacy request only leaves the result in chat',async()=>{
  for(const text of ['请不要读出来，旁边有人','别说出来，只放聊天里','算了，不用了',"Please don't read it aloud.",null]){
    const {tools,replies,messages}=await backgroundLookup();
    if(text){
      tools.observe(started('other'),100);
      tools.observe(completed('other',text),1000);
    }else tools.mute();
    tools.tick(5000);
    assert.deepEqual(messages,['running','complete']);
    assert.equal(replies.length,1);
  }
});

test('revocation while busy and missing or duplicate provider events never leak or stall a result',async()=>{
  const {tools,replies,messages,revoke}=await backgroundLookup();
  tools.observe(started('first'),100);
  tools.tick(2700,true);
  revoke();tools.tick(3200);
  assert.deepEqual(messages,['running','failed']);
  assert.ok(!JSON.stringify(replies).includes('14:40'));
  for(const event of [started('unfinished'),{type:'response.output_audio.started',tts_type:'chat_tts_text'}]){
    const f=await backgroundLookup();
    f.tools.observe(event,100);
    f.delay();f.tools.tick(45005);
    assert.deepEqual(f.messages,['running','pending']);
    assert.equal(f.replies.length,1);
  }
});

test('a long answer speaks its lead once and keeps citation details in chat',async()=>{
  const {SeedTools}=await import('../../server/seed-tools.mjs');
  const replies=[];
  const tools=new SeedTools({write:e=>replies.push(e),send:()=>{},start:()=>()=>({
    status:'complete',answer:'下午 2:40 开会。来源是[原始笔记](#source/private)，也写了下午 2:40。\n\n其余细节见来源。'
  })});
  tools.forwarded();
  tools.observe(started('a'),0);
  tools.observe(completed('a','查一下我的笔记'),1);
  tools.observe(invoke('a','查一下我的笔记'),2);
  tools.tick(4500);
  assert.equal(replies[1].text,'下午 2:40 开会。 详细内容在聊天里。');
});

test('time lookup falls through on ambiguous, partial, stale or ungranted results',async()=>{
  const {voiceLookup}=await import('../../server/voice-chat.mjs');
  const question='请使用工具，搜索我的笔记，告诉我松林项目的会议是几点。';
  const input={voice_call:true,agent_id:'tormie',tools_authorized:true,sources:[],selected_sources:[],card_tool_grant:{enabled:true}};
  const item={exact_text:true,coordinate:'original_text',preview:'松林项目的会议时间是下午两点。'};
  let calls=0,items=[item],allowed=false;
  const runtime={input,row:{},state:{requests:[],turns:[]},
    service:{store:{db:{prepare:()=>({get:()=>({text:question})})}},
      cardTools:{catalog:()=>[{name:'tormie_notes_search'},{name:'tormie_notes_read'}]}},
    cardToolGranted:()=>allowed,
    prefetchCardRead:async(_,{query})=>{calls++;assert.equal(query,'松林项目');return {coverage:{exhaustive:true},items};}};
  assert.equal(await voiceLookup(runtime),undefined);
  assert.equal(calls,0);
  allowed=true;
  assert.equal(await voiceLookup(runtime),'笔记里写的是下午两点。');
  for(const result of [[],[item,item],[{...item,text_truncated:true}],[{...item,coordinate:'derived_transcript'}],
    [{...item,preview:'松林项目的会议时间是下午两点。已经取消。'}],
    [{...item,preview:'松林项目的会议时间是下午两点。下午三点结束。'}]]){
    items=result;
    assert.equal(await voiceLookup(runtime),undefined);
  }
});

test('a busy rejection consumes only the matched turn, including across a new call ID',async()=>{
  const {tools,messages,replies}=await backgroundLookup();
  tools.observe(started('second'),100);
  tools.observe(completed('second','帮我保存这条笔记'),200);
  tools.observe(invoke('late','查一下笔记'),250);
  tools.observe(invoke('write','帮我保存这条笔记'),300);
  assert.equal(JSON.parse(replies.at(-1).items[0].content[0].text).status,'busy');
  tools.tick(2600);
  assert.deepEqual(messages,['running','complete']);
  tools.observe(invoke('repeat','帮我保存这条笔记'),2900);
  assert.deepEqual(messages,['running','complete','failed']);
});

test('a stale ASR failure cannot erase the next request to keep results private',async()=>{
  for(const id of ['old',undefined]){
    const {tools,replies,messages}=await backgroundLookup();
    tools.observe(started('old'),100);
    tools.forwarded();
    tools.observe(started('new'),200);
    tools.observe({type:'conversation.item.input_audio_transcription.failed',item_id:id},250);
    tools.observe(completed('new','请不要读出来'),300);
    tools.tick(3100);
    assert.deepEqual(messages,['running','complete']);
    assert.equal(replies.length,1);
  }
});

test('a follow-up about privacy cannot start a second run or overwrite a successful status',async()=>{
  const {tools,replies,messages}=await backgroundLookup();
  tools.observe(started('private'),100);
  tools.observe(completed('private','请不要读出来，旁边有人'),200);
  tools.tick(300);
  tools.observe(invoke('quiet','请不要读出来'),400);
  tools.observe(invoke('quiet2','请不要读出来，旁边有人'),500);
  assert.deepEqual(messages,['running','complete']);
  assert.deepEqual(replies.slice(1).map(e=>JSON.parse(e.items[0].content[0].text)),[{status:'quiet'},{status:'quiet'}]);
});
