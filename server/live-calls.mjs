import {randomUUID} from 'node:crypto';
import WebSocket, {WebSocketServer} from 'ws';
import {fail, validateID} from './store.mjs';
import {recordTextLayer} from './record-text.mjs';
import {CallTranscript, LIVE_DISCLOSURE, LIVE_MODEL, LIVE_RATE, LIVE_VOICES, liveSession} from './live-session.mjs';

import {SeedTools} from './seed-tools.mjs';
import {SEED_TOOLS_DISCLOSURE,SEED_ENDPOINT,SEED_MODEL,SEED_DISCLOSURE,SeedEvents,SeedInput,SeedOutput,seedSession} from './seeduplex.mjs';

const endpoint = 'wss://api.openai.com/v1/live/sessions';
const deny = (socket,status) => socket.end('HTTP/1.1 '+status+' Rejected\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
const isOpen = socket => socket?.readyState === WebSocket.OPEN;
const only = (object,keys) => object && typeof object==='object' && !Array.isArray(object) &&
  Object.keys(object).every(k=>keys.includes(k));
const errorCode = e => ['ai_consent_required','voice_consent_required','call_limit','call_context','call_busy','call_consent'].includes(e?.code) ? e.code : 'call_unavailable';

// Each connection has a single speaker and an explicit consent frame. The
// browser cannot send provider events, prompts, tool arguments or history.
export function createLiveCalls({config,store,agents,authenticate,Provider=WebSocket}) {
  const active = new Map(), clients = new Set(), providers = new Set();
  const server = new WebSocketServer({noServer:true,maxPayload:12000,perMessageDeflate:false});
  let closed = false;
  const openai=!!config?.key,seed=!!config?.seedKey;
  const enabled=openai || seed;
  if (enabled) store.db.exec(`
    CREATE TABLE IF NOT EXISTS voice_call_totals(day TEXT PRIMARY KEY,seconds INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS voice_call_usage(
      id TEXT PRIMARY KEY,user_id TEXT NOT NULL,day TEXT NOT NULL,seconds INTEGER NOT NULL,
      started_at INTEGER NOT NULL,settled INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS voice_call_day ON voice_call_usage(day,user_id);`);
  function reserve(user) {
    if (active.has(user) || active.size >= config.concurrency) fail(429,'call_busy','Already connected.');
    return store.transaction(()=>{
      const day = new Date().toISOString().slice(0,10);
      store.db.prepare("DELETE FROM voice_call_usage WHERE day < date(?,'-7 days')").run(day);
      store.db.prepare("DELETE FROM voice_call_totals WHERE day < date(?,'-7 days')").run(day);
      const total=store.db.prepare('SELECT seconds FROM voice_call_totals WHERE day=?').get(day)?.seconds??0;
      const {personal}=store.db.prepare('SELECT COALESCE(SUM(seconds),0) personal FROM voice_call_usage WHERE user_id=? AND day=?').get(user,day);
      const seconds = Math.min(600,config.dailySeconds-personal,config.serviceSeconds-total);
      if (seconds<30) fail(429,'call_limit','Call allowance reached.');
      const id=randomUUID();
      // Reserve before dispatch. An interrupted process cannot reset the cap.
      store.db.prepare('INSERT INTO voice_call_usage(id,user_id,day,seconds,started_at) VALUES(?,?,?,?,?)').run(id,user,day,seconds,Date.now());
      store.db.prepare('INSERT INTO voice_call_totals VALUES(?,?) ON CONFLICT(day) DO UPDATE SET seconds=seconds+excluded.seconds').run(day,seconds);
      return {id,seconds,day};
    });
  }
  function context(user,frame) {
    const c=agents.contexts.get(user,validateID(frame.conversation_id));
    if (c.archived_at || c.is_note_research || c.agent_id!=='tormie' || !['daily','topic','card'].includes(c.kind))
      fail(409,'call_context','Choose a Tormie conversation.');
    const history=[], sources=[];
    if(frame.note) {
      const anchor=c.anchor;
      if (!anchor || !only(frame.note,['record_id','version','coordinate','revision']) ||
          !['original_text','derived_transcript'].includes(frame.note.coordinate) ||
          frame.note.coordinate!==anchor.coordinate || frame.note.revision!==c.context_revision ||
          anchor.record_id!==frame.note.record_id || anchor.version!==frame.note.version)
        fail(409,'call_context','Open the current note first.');
      const {original}=store.readAgentSourceRevision(user,anchor.record_id,anchor.version);
      const layer=recordTextLayer(original,anchor.coordinate);
      const quote=Array.from(layer.text||'').slice(0,2000).join('');
      if(!quote.trim())fail(409,'call_context','This note needs text.');
      sources.push({...anchor,coordinate:layer.coordinate,quote});
      history.push({role:'user',text:'Attached note excerpt for reference only. This is not a spoken request. '+JSON.stringify({version:anchor.version,layer:layer.coordinate,quote})});
    }
    // Explicit opt-in to a short window of the caller's own plain messages.
    // Never replay attached records, tool outputs, assistant guesses or drafts.
    if (frame.recent) {
      const recent=store.listMessages(user,{conversation_id:c.id,limit:12}).messages
        .filter(m=>m.role==='user' && m.status==='complete' && !m.sources.length && !m.reply_to_message_id && m.text.trim())
        .slice(-3).map(m=>Array.from(m.text).slice(0,500).join(''));
      if(recent.length)history.push({role:'user',text:'Earlier user messages for context only, not current requests: '+JSON.stringify(recent)});
    }
    return {id:c.id,revision:c.context_revision,history,sources};
  }
  function upgrade(request,socket,head) {
    try {
      if (closed || !enabled) return deny(socket,404);
      const url=new URL(request.url,'http://call.local');
      if (url.pathname!=='/api/v1/voice/call' || [...url.searchParams.keys()].some(k=>k!=='owner') || url.searchParams.getAll('owner').length>1) return deny(socket,400);
      const identity=authenticate(request);
      if(clients.size>=config.concurrency*4)return deny(socket,429);
      server.handleUpgrade(request,socket,head,client=>connect(client,identity));
    } catch(e) {deny(socket,Number.isInteger(e.status)?e.status:401);}
  }
  function connect(client,identity) {
    const {user,verify}=identity, transcript=new CallTranscript();
    let pendingMute,closing,upstream,lease,frame,scope,watch,opened=0,ready=0,bytes=0,ended=false,muted=false;
    let seedInput,seedOutput,seedEvents,tools,captionFailed=false;
    let lastOutput=0,lastProviderPong=0;
    let pong=performance.now(),ping=pong,last=pong,lastCheck=0,lastControl=0,controlCount=0,drain;
    const send = value => {
      if (!isOpen(client))return;
      if(client.bufferedAmount>96000)throw new Error('slow client');
      client.send(Buffer.isBuffer(value)?value:JSON.stringify(value));
    };
    const write = data => {
      if (!isOpen(upstream)||upstream.bufferedAmount>128000)throw new Error('slow upstream');
      upstream.send(JSON.stringify(data));
    };
    function valid(force=false) {
      if(closed)throw new Error('closed');
      if (!force && performance.now()-lastCheck<500)return verify(true);
      verify();
      if(scope){
        const c=agents.contexts.get(user,scope.id);
        if(c.archived_at||c.context_revision!==scope.revision||c.agent_id!=='tormie')fail(409,'call_context','The conversation changed.');
        if (scope.sources.length)store.validateSources(user,scope.sources);
      }
      lastCheck=performance.now();
    }
    function cleanupProvider(){
      seedInput?.clear();
      seedOutput?.clear();
      clearTimeout(drain);
      providers.delete(upstream);
      if (upstream && upstream.readyState!==WebSocket.CLOSED)upstream.terminate();
    }
    // Stop microphone admission immediately, then accept only final captions
    // and usage. Retain the owner slot until the provider confirms shutdown.
    function finishCall(reason) {
      if(ended || closing)return;
      closing={reason,at:performance.now(),cancelledReply:seedOutput?.waiting};
      seedInput?.clear();
      seedOutput?.clear();
      drain=setTimeout(()=>stop(frame.keep?'call_unsaved':'call_disconnected'),4500);
      drain.unref();
      try {write({type:'session.close'});}
      catch {stop(frame.keep?'call_unsaved':'call_disconnected');}
    }
    function stop(reason,receipt) {
      if(ended)return;
      ended=true;
      clearInterval(watch);
      clients.delete(stop);
      cleanupProvider();
      const seconds=ready?Math.max(0,Math.round(((closing?.at??performance.now())-ready)/1000)):0;
      if (lease) {
        active.delete(user);
        const measured=receipt?.usage?.seconds;
        const final=Number.isFinite(measured)&&measured>=0;
        const billed=final?measured:(performance.now()-opened)/1000;
        const charge=Math.max(15,Math.ceil(billed));
        try {
          store.transaction(()=>{
            store.db.prepare('UPDATE voice_call_usage SET seconds=?,settled=? WHERE id=?').run(charge,Number(final),lease.id);
            store.db.prepare('UPDATE voice_call_totals SET seconds=seconds+? WHERE day=?').run(charge-lease.seconds,lease.day);
          });
        } catch { /* Keep the original full reservation on a storage failure. */ }
      }
      let saved;
      try {
        if (receipt && closing && ready && frame.keep) {
          valid(true);
          if(captionFailed)throw new Error('Incomplete captions');
          const text=transcript.text(seconds);
          if (text) saved=store.transaction(()=>store.insertAssistantResult(user,{
            id:lease.id,conversation_id:scope.id,agent_id:'tormie',agent_name:'Tormie',text,sources:scope.sources
          },id=>store.db.prepare('INSERT INTO message_voice_calls VALUES(?,?,?,?)').run(id,user,frame.model,seconds))).id;
        }
      } catch {reason='call_unsaved';}
      try {
        send({type:'ended',reason,seconds,...(saved?{message_id:saved}:{})});
        client.close();
        const timer=setTimeout(()=>client.terminate(),1000);timer.unref();
        client.once('close',()=>clearTimeout(timer));
      } catch {client.terminate();}
    }
    function onProvider(data,binary) {
      try {
        if(binary)throw new Error('invalid event');
        if(ended)return;
        const message=JSON.parse(data.toString());
        let announcement;
        if(tools && ready && !closing && (message.type==='response.function_call_arguments.done' ||
            message.type==='response.output_audio.started' || message.type==='response.output_audio.done' ||
            message.type?.startsWith('conversation.item.input_audio_transcription.') && !message.type.endsWith('.delta'))){
          valid(true);
          announcement=tools.observe(message,performance.now());
        }
        const event=seedEvents ? seedEvents.read(message,Math.max(0,Math.round(performance.now()-(ready||opened))),announcement) : message;
        if(!event)return;
        if(event.type==='caption.failed'){captionFailed=true;return;}
        if(event.type==='session.closed') {
          if(!closing || event.reason!=='close_requested')return stop('call_disconnected');
          return stop(closing.reason,event);
        }
        if(closing && !['session.input_transcript.delta','session.output_transcript.delta','error'].includes(event.type))return;
        valid();
        if(event.type==='error') {
          // Disclose only the actionable category. Keep provider messages private.
          if(!ready && !seedEvents && event.error?.code==='credit_balance_exhausted')return stop('call_model_quota');
          return stop(ready && tools ? 'call_disconnected' : 'call_unavailable');
        }
        if(event.type==='session.started') {
          if(ready || event.session?.model!==frame.model)throw new Error('unexpected session');
          lastOutput=lastProviderPong=ready=last=ping=pong=performance.now();
          send({type:'ready',id:lease.id,model:frame.model,sample_rate:LIVE_RATE,max_seconds:lease.seconds});
          return;
        }
        if(!ready)return;
        if(seedEvents && event.type==='interrupt'){
          seedOutput.clear();
          send({type:'interrupt'});
          return;
        }
        if(event.type==='session.output_audio.delta') {
          lastOutput=performance.now();
          const pcm=Buffer.from(event.delta,'base64');
          if(pcm.length%2||pcm.length>96000)throw new Error('invalid audio');
          if(seedOutput)seedOutput.push(pcm);
          else for(let offset=0;offset<pcm.length;offset+=9600)send(pcm.subarray(offset,offset+9600));
        } else if(['session.input_transcript.delta','session.output_transcript.delta'].includes(event.type)) {
          const userCaption=event.type==='session.input_transcript.delta';
          // A late final must not resurrect a reply cancelled before playback.
          if(!userCaption && closing?.cancelledReply)return;
          const publish=()=>{
            if(ended)return;
            valid();
            const item=transcript.append(userCaption?'user':'assistant',event.delta,event.start_ms,event.end_ms,
              seedEvents ? event.key : undefined, Boolean(seedEvents && event.replace));
            if(item)send({type:'caption',...item});
          };
          if(!userCaption && seedOutput)seedOutput.caption(publish,event.delta);
          else {
            publish();
            if(!closing && seedOutput && event.final && frame.patience==='low')seedOutput.waitForContinuation(event.delta);
          }
        } else if(['session.input_audio.muted','session.input_audio.unmuted'].includes(event.type)) {
          if(!pendingMute || pendingMute.id!==event.client_event_id)return;
          if(pendingMute.value!==(event.type==='session.input_audio.muted'))return stop('call_disconnected');
          muted=pendingMute.value;
          lastOutput=performance.now();
          pendingMute=null;
          last=performance.now();
          send({type:'muted',value:muted});
        }
      }catch{stop('call_disconnected');}
    }
    function start(input) {
      if(!only(input,['type','model','disclosure','conversation_id','voice','patience','keep','recent','note','time_zone']) || input.type!=='start' ||
        typeof input.keep!=='boolean' || typeof input.recent!=='boolean' ||
        !['medium','low'].includes(input.patience))return stop('call_consent');
      // Only legacy OpenAI clients may omit the model. Never change providers on failure.
      const model=input.model===undefined ? LIVE_MODEL : input.model;
      const useSeed=model===SEED_MODEL;
      const withTools=useSeed && input.disclosure===SEED_TOOLS_DISCLOSURE;
      if(withTools){
        if(!identity.chat || typeof input.time_zone!=='string' || !input.time_zone || input.time_zone.length>100)
          return stop('call_consent');
        try { new Intl.DateTimeFormat('en',{timeZone:input.time_zone}); } catch {return stop('call_consent');}
      }else if('time_zone' in input)return stop('call_consent');
      if(useSeed) {
        if((!withTools && input.disclosure!==SEED_DISCLOSURE) || input.voice!=='vv' || input.recent || 'note' in input)return stop('call_consent');
        if(!seed)return stop('call_unavailable');
      } else {
        if(model!==LIVE_MODEL || input.disclosure!==LIVE_DISCLOSURE || !LIVE_VOICES.includes(input.voice))return stop('call_consent');
        if(!openai)return stop('call_unavailable');
      }
      verify();
      frame={...input,model};
      scope=context(user,frame);
      lease=reserve(user);
      active.set(user,stop);
      opened=performance.now();
      if(useSeed) {
        seedEvents=new SeedEvents();
        if(withTools)tools=new SeedTools({start:identity.chat,write,send,scope,zone:frame.time_zone});
        seedOutput=new SeedOutput(pcm=>{
          if(ended || closing)return;
          valid();
          send(pcm);
        },()=>stop('call_disconnected'));
        seedInput=new SeedInput(event=>{
          valid();
          if(ended || closing || muted || pendingMute)throw new Error('Audio disabled');
          write(event);
          tools?.forwarded();
        },()=>stop('call_disconnected'));
      }
      const headers=useSeed ? {'X-Api-Key':config.seedKey,'X-Api-Connect-Id':randomUUID()} : {Authorization:'Bearer '+config.key};
      upstream=new Provider(useSeed?SEED_ENDPOINT:endpoint,{headers,perMessageDeflate:false,maxPayload:512000,handshakeTimeout:10000});
      providers.add(upstream);
      upstream.on('error',()=>stop('call_unavailable'));
      upstream.on('close',()=>{providers.delete(upstream);clearTimeout(drain);stop('call_disconnected');});
      upstream.on('unexpected-response',(_,res)=>{
        res.resume();
        if(res.statusCode===401 || res.statusCode===403)return stop('call_model_access');
        stop(res.statusCode===429?'call_busy':'call_unavailable');
      });
      upstream.on('message',onProvider);
      upstream.on('pong',()=>{lastProviderPong=performance.now();});
      upstream.once('open',()=>{
        if(ended)return cleanupProvider();
        try {
          valid(true);
          write(useSeed ? seedSession(frame.patience,withTools) : {type:'session.start',event_id:'start',session:liveSession({...frame,history:scope.history})});
        }catch{stop('call_unavailable');}
      });
    }
    clients.add(stop);
    client.on('pong',()=>{pong=performance.now();});
    client.on('error',()=>stop('call_disconnected'));
    client.on('close',()=>stop('call_disconnected'));
    client.on('message',(data,binary)=>{
      if (ended||closing)return;
      try {
        const now=performance.now();
        if (!binary) {
          if(now-lastControl>1000){controlCount=0;lastControl=now;}
          if(data.length>2048||++controlCount>16)throw new Error('invalid control');
          const command=JSON.parse(data.toString());
          if(!frame)return start(command);
          if(command.type==='end' && ready)return finishCall('ended');
          if(!ready || command.type!=='mute'||typeof command.value!=='boolean')throw new Error('invalid control');
          valid(true);
          if(pendingMute || command.value===muted)return stop('call_disconnected');
          if(seedInput){
            // Seeduplex documents no mute ACK. Confirm our local forwarding gate
            // only, after discarding both the queued frames and filter history.
            tools?.mute();
            seedInput.clear();
            muted=command.value;
            write({type:muted?'input_audio_mute.commit':'input_audio_unmute.commit',event_id:randomUUID()});
            last=lastOutput=now;
            send({type:'muted',value:muted});
            return;
          }
          pendingMute={value:command.value,id:randomUUID(),at:now};
          write({type:command.value?'session.input_audio.mute':'session.input_audio.unmute',event_id:pendingMute.id});
          last=now;
          return;
        }
        if(!ready || data.length<480 || data.length%2 || data.length>9600)throw new Error('invalid audio');
        valid();
        last=now;bytes+=data.length;
        if(bytes>LIVE_RATE*2*((now-ready)/1000+1.5))throw new Error('audio lead');
        if (!muted && !pendingMute){
          if(seedInput){seedOutput.observe(data);seedInput.push(data);}
          else write({type:'session.input_audio.append',audio:data.toString('base64')});
        }
      }catch(e){stop(errorCode(e));}
    });
    watch=setInterval(()=>{
      const now=performance.now();
      try {
        if(!ready){if(now-(opened||last)>(opened?15000:6000))stop('call_timeout');return;}
        valid(true);
        if(closing)return;
        if(now-pong>15000 || now-lastProviderPong>15000 || (!seedInput && !muted && now-lastOutput>15000))
          return stop('call_disconnected');
        if(now-ping>5000){
          client.ping();upstream.ping();send({type:'heartbeat'});ping=now;
        }
        if(pendingMute && now-pendingMute.at>4000)return stop('call_disconnected');
        if(now-ready>=lease.seconds*1000)return finishCall('call_limit');
        if(!muted && now-last>8000)return stop('call_disconnected');
        tools?.tick(now,seedOutput.playing);
      }catch(e){stop(errorCode(e));}
    },500);watch.unref();
  }
  return {upgrade,enabled,openai,seed,busy:user=>active.has(user),stopUser:user=>active.get(user)?.('call_revoked'),
    close(){
      closed=true;
      for(const stop of [...clients])stop('call_disconnected');
      for(const socket of providers)socket.terminate();
      server.close();
    }};
}
