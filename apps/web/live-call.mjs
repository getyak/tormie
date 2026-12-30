import {icon} from './desktop-icons.mjs';
import {activeTranslator} from './interface-language.mjs';

const say = key => activeTranslator()('call.'+key);
const clock = seconds => Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
const reasons = {
  ended:'ended', call_limit:'limit', call_busy:'busy', call_context:'context',
  call_revoked:'consent', ai_consent_required:'consent', voice_consent_required:'consent',
  call_model_access:'modelAccess', call_model_quota:'modelQuota',
  call_unsaved:'unsaved', call_unavailable:'unavailable', microphone:'mic'
};

export function callURL(identity,mac) {
  const url=new URL(mac?'/api/live-call':'/api/v1/voice/call',location.origin);
  url.protocol=url.protocol==='https:'?'wss:':'ws:';
  url.searchParams.set('owner',identity.userId);
  if(mac){
    url.searchParams.set('workspace',identity.workspaceKey);
    url.searchParams.set('epoch',identity.generation);
  }
  return url;
}

// A new dialog owns exactly one call. No persistent preferences or audio.
export function openLiveCall({preferred,openai,seed,identity,mac,conversation,note,character,current,onSaved,onClose,onRetry}) {
  const dialog=document.createElement('dialog');
  dialog.setAttribute('aria-labelledby','call-name');
  dialog.className='live-call';
  dialog.dataset.mode='setup';
  dialog.innerHTML=`
    <header><span id="call-name">${icon('phone',17)} ${say('title')}</span>
      <button data-action="cancel" aria-label="${say('cancel')}">${icon('close',19)}</button></header>
    <section class="call-stage">
      <div class="call-art">${character}</div>
      <h2 role="status"></h2>
      <div class="call-sub"></div>
      <div class="call-meter" aria-hidden="true">${'<i></i>'.repeat(21)}</div>
    </section>
    <div class="call-config">
      ${seed?'<label>'+say('model')+'<select name="model"'+(openai?'':' disabled')+'>'+
          (openai?'<option value="gpt-live-1.2">GPT-Live 1.2</option>':'')+
          '<option value="doubao-seeduplex-3.0">'+say('seed')+'</option></select></label>':''}
      <details><summary>${say('options')} ${icon('down',16)}</summary>
        <label>${say('voice')} <select name="voice">${['Marin','Bailin','Tanyang','Gleam'].map(v=>'<option value="'+v.toLowerCase()+'">'+v+'</option>').join('')}</select></label>
        <label><input type="checkbox" name="slow">${say('low')}</label>
        <label><input type="checkbox" name="recent">${say('recent')}</label>
        ${note?'<label><input type="checkbox" name="note">'+say('note')+' · '+activeTranslator()(note.coordinate==='derived_transcript'?'chat.transcriptVersion':'chat.originalVersion',{n:note.version})+'</label>':''}
      </details>
      <label><input type="checkbox" name="keep">${say('keep')}</label>
      <p>${say('privacy')}</p>
      <button data-action="start" autofocus>${icon('phone',19)} ${say('start')}</button>
    </div>
    <section class="call-during" hidden>
      <div class="call-words" tabindex="0" aria-label="${say('captions')}"></div>
      <p role="status"></p>
      <footer>
        <button data-action="mute" aria-keyshortcuts="M" aria-pressed="false"></button>
        <button data-action="captions" aria-pressed="true" aria-label="${say('captions')}" aria-keyshortcuts="C">${icon('captions',22)}</button>
        <button data-action="bookmark" disabled aria-keyshortcuts="B" aria-label="${say('bookmark')}">${icon('markCall',21)}</button>
        <button data-action="end" aria-keyshortcuts="Escape">${icon('phone',22)} ${say('end')}</button>
      </footer>
    </section>
    <div class="call-result" hidden>
      <label hidden>${say('review')}<textarea rows="4"></textarea></label>
      <footer><button data-action="copy" hidden>${say('copy')}</button>
        <button data-action="retry" hidden>${say('retry')}</button><button data-action="done">${say('done')}</button></footer>
    </div>`;
  const get = s => dialog.querySelector(s);
  const control = action => get('[data-action="'+action+'"]');
  const option = name => get('[name="'+name+'"]');
  const heading=get('h2'),sub=get('.call-sub'),words=get('.call-words'),notice=get('.call-during p');
  const bars = Array.from(dialog.querySelectorAll('i'));
  const lines = new Map(),marks=new Set();
  let audio,stream,processor,socket,timeout,ticker,opened=0,latest,muted=false,started=false;
  let requestedMute,heard=0,speakingUntil=0,remaining=0,wasSpeaking=false;
  let selected='gpt-live-1.2';
  function selectModel() {
    selected=option('model')?.value || 'gpt-live-1.2';
    const doubao=selected==='doubao-seeduplex-3.0';
    for(const key of ['recent','note','keep']){
      const field=option(key);
      if(field)field.checked=false;
    }
    for(const key of ['voice','recent','note']){
      const field=option(key);
      if(field)field.closest('label').hidden=doubao;
    }
    get('summary').firstChild.textContent=say(doubao?'seedOptions':'options')+' ';
    get('.call-config p').textContent=say(doubao?'seedPrivacy':'privacy');
  }
  if(seed){
    if(preferred==='doubao-seeduplex-3.0')option('model').value=preferred;
    option('model').onchange=()=>{if(mode()==='setup')selectModel();};
    selectModel();
  }
  const mode = () => dialog.dataset.mode;
  const live = () => ['connecting','permission','active'].includes(mode());
  function stage(key,detail='') {
    heading.textContent=say(key);
    sub.textContent=detail;
  }
  function releaseMedia() {
    clearTimeout(timeout);
    stream?.getTracks().forEach(track=>track.stop());
    processor?.disconnect();
    if(audio && audio.state!=='closed')void audio.close().catch(()=>{});
    stream=processor=audio=null;
  }
  function disconnect(){
    releaseMedia();
    socket?.close();
    socket=null;
  }
  function dismiss() {
    if(mode()==='closed')return;
    dialog.dataset.mode='closed';
    clearInterval(ticker);
    window.removeEventListener('pagehide',dismiss);
    document.removeEventListener('visibilitychange',hide);
    disconnect();
    dialog.close();
    dialog.remove();
    onClose();
  }
  function finish({reason,seconds,message_id:id}) {
    if(!['ending','permission','connecting','active'].includes(mode()))return;
    if(!current())return dismiss();
    const failed=!['ended','call_limit'].includes(reason);
    dialog.dataset.mode='result';
    disconnect();
    get('.call-during').hidden=true;
    get('.call-result').hidden=false;
    control('cancel').hidden=true;
    const text=Array.from(marks,k=>lines.get(k)?.text.trim()).filter(Boolean).join('\n');
    get('textarea').value=text;
    get('textarea').parentNode.hidden=control('copy').hidden=!text;
    const blocked=reason==='call_model_access' || reason==='call_model_quota';
    control('retry').hidden=!failed || !!text || reason==='call_revoked' || (blocked && !(openai && seed));
    if(blocked)control('retry').textContent=say('chooseModel');
    const saved=id?say('saved'):failed && started && option('keep').checked?say('unsaved'):say('temporary');
    stage(reasons[reason]||'lost',started?clock(seconds??Math.floor((performance.now()-opened)/1000))+' · '+saved:'');
    control('done').focus();
    if(id || (started&&option('keep').checked))onSaved();
  }
  const fail = () => finish({reason:'call_disconnected'});
  function end() {
    if(mode()==='ending')return;
    if(mode()!=='active')return dismiss();
    dialog.dataset.mode='ending';
    releaseMedia();
    stage('ending');
    get('.call-during').hidden=true;
    timeout=setTimeout(fail,6000);
    if(socket?.readyState===1)socket.send('{"type":"end"}');
    else fail();
  }
  function hide(){if(document.hidden && live())end();}
  function meter({data:{pcm,input,output}}) {
    if(mode()!=='active')return;
    if(!current())return dismiss();
    if(socket.readyState!==1 || socket.bufferedAmount>48000)return fail();
    if(pcm && !muted)socket.send(pcm);
    if(output>.021)speakingUntil=performance.now()+350;
    const speaking=speakingUntil>performance.now();
    if(wasSpeaking!==speaking){
      wasSpeaking=speaking;
      heading.textContent=say(speaking?'speaking':muted?'muted':'listening');
    }
    const level=Math.min(1,Math.sqrt(Math.max(muted?0:input,output)*3));
    dialog.style.setProperty('--level',String(level));
    bars.forEach((bar,i)=>{
      const envelope=1-Math.abs(i-10)/12;
      bar.style.transform='scaleY('+(1+level*envelope*(2+Math.abs(Math.sin(i*3.7+performance.now()/260))*5))+')';
    });
  }
  function caption(event) {
    const {id,speaker,text}=event;
    let line=lines.get(id);
    const stick=words.scrollHeight-words.scrollTop-words.clientHeight<42;
    if(!line){
      const row=document.createElement('div');
      const label=document.createElement('b');
      label.textContent=speaker==='user'?say('me'):'Tormie';
      line={body:document.createElement('span')};
      lines.set(id,line);
      row.dataset.speaker=speaker;
      row.append(label,line.body);
      words.append(row);
    }
    line.text=line.body.textContent=text.trim();
    if(speaker==='user'&&line.text){
      latest=id;
      control('bookmark').disabled=false;
      control('bookmark').setAttribute('aria-disabled',String(marks.has(id)));
    }
    if(stick)words.scrollTop=words.scrollHeight;
  }
  function updateMute(){
    const button=control('mute');
    button.setAttribute('aria-pressed',String(muted));
    button.setAttribute('aria-label',say(muted?'unmute':'mute'));
    button.title=button.getAttribute('aria-label')+' (M)';
    button.innerHTML=icon(muted?'micOff':'mic',22);
    heading.textContent=say(wasSpeaking?'speaking':muted?'muted':'listening');
  }
  function tick(){
    if(!current())return dismiss();
    if(mode()!=='active')return;
    const secs=Math.floor((performance.now()-opened)/1000);
    sub.textContent=(remaining-secs<=30?say('remaining')+' '+clock(Math.max(0,remaining-secs)):clock(secs))+(muted&&wasSpeaking?' · '+say('muted'):'');
    if(performance.now()-heard>15000 || secs>remaining+6)fail();
  }
  function receive({data}) {
    heard=performance.now();
    if(!current())return dismiss();
    if(data instanceof ArrayBuffer){
      if(mode()==='active')processor.port.postMessage(data,[data]);
      return;
    }
    const e=JSON.parse(data);
    if(e.type==='interrupt' && mode()==='active'){
      processor.port.postMessage('interrupt');
      speakingUntil=0;
      wasSpeaking=false;
      updateMute();
      return;
    }
    if(e.type==='ended')return finish(e);
    if(e.type==='muted'&&mode()==='active'){
      if(requestedMute===undefined || e.value!==requestedMute)return fail();
      requestedMute=undefined;
      muted=e.value;
      stream.getAudioTracks()[0].enabled=!muted;
      processor.port.postMessage(!muted);
      control('mute').removeAttribute('aria-disabled');
      updateMute();
    }
    if(e.type==='connected' && mac && mode()==='connecting')sendStart();
    if(e.type==='caption' && (mode()==='active'||mode()==='ending'))caption(e);
    if(e.type!=='ready'||mode()!=='connecting')return;
    if(e.sample_rate!==24000||e.model!==selected||!Number.isInteger(e.max_seconds)||e.max_seconds<1||e.max_seconds>600)return fail();
    clearTimeout(timeout);
    dialog.dataset.mode='active';
    opened=performance.now();remaining=e.max_seconds;started=true;
    get('.call-during').hidden=false;
    control('cancel').hidden=true;
    updateMute();tick();
    processor.port.postMessage(true);
    control('mute').focus({preventScroll:true});
  }
  function sendStart(){
    if(!current())return dismiss();
    const doubao=selected==='doubao-seeduplex-3.0';
    socket.send(JSON.stringify({
      type:'start',conversation_id:conversation,
      ...(doubao ? {model:selected,disclosure:'volcengine-seeduplex-v1',voice:'vv'} :
        {disclosure:'openai-live-v1',voice:option('voice').value}),
      patience:option('slow').checked?'low':'medium',
      keep:option('keep').checked,recent:!doubao && option('recent').checked,
      ...(!doubao && option('note')?.checked?{note:{record_id:note.record_id,version:note.version,coordinate:note.coordinate,revision:note.revision}}:{})
    }));
  }
  async function start(){
    if(mode()!=='setup'||!current())return;
    if(selected==='doubao-seeduplex-3.0' ? !seed : !openai)return dismiss();
    dialog.dataset.mode='permission';
    get('.call-config').hidden=true;
    stage('permission');
    control('cancel').focus();
    try{
      if(!navigator.mediaDevices?.getUserMedia)return finish({reason:'microphone'});
      const context=audio=new AudioContext({latencyHint:'interactive'});
      if(!context.audioWorklet)return finish({reason:'microphone'});
      const permission=navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true,noiseSuppression:true,autoGainControl:true},video:false});
      const take=permission.then(media=>{
        if(audio!==context||!current())media.getTracks().forEach(track=>track.stop());
        else stream=media;
      });
      await Promise.all([take,context.audioWorklet.addModule(new URL('./live-call-audio.mjs',import.meta.url)),context.resume()]);
      if(audio!==context||!current()||!stream)return;
      const track=stream.getAudioTracks()[0];
      track.onended=()=>finish({reason:'microphone'});
      context.onstatechange=()=>{if(audio===context&&context.state!=='running')finish({reason:'microphone'});};
      processor=new AudioWorkletNode(context,'live-audio',{channelCount:1,channelCountMode:'explicit',outputChannelCount:[1]});
      processor.port.onmessage=meter;
      processor.onprocessorerror=()=>finish({reason:'microphone'});
      context.createMediaStreamSource(stream).connect(processor).connect(context.destination);
      dialog.dataset.mode='connecting';
      stage('connecting');
      timeout=setTimeout(fail,22000);
      socket=new WebSocket(callURL(identity,mac));
      socket.binaryType='arraybuffer';
      socket.onopen=()=>{if(!mac&&mode()==='connecting')sendStart();};
      socket.onmessage=event=>{try{receive(event);}catch{fail();}};
      socket.onclose=socket.onerror=fail;
    }catch{finish({reason:mode()==='permission'?'microphone':'call_unavailable'});}
  }
  control('start').onclick=start;
  control('cancel').onclick=control('done').onclick=dismiss;
  control('end').onclick=end;
  control('retry').onclick=()=>{
    dismiss();
    if(current())onRetry(selected);
  };
  control('mute').onclick=()=>{
    if(mode()!=='active'||requestedMute!==undefined)return;
    const value=requestedMute=!muted;
    // Keep focus in the modal while the service acknowledges the toggle.
    control('mute').setAttribute('aria-disabled','true');
    if(value){
      muted=true;
      stream.getAudioTracks()[0].enabled=false;
      processor.port.postMessage(false);
      updateMute();
    }
    socket.send(JSON.stringify({type:'mute',value}));
  };
  control('bookmark').onclick=()=>{
    if(latest===undefined || marks.has(latest))return;
    marks.add(latest);
    notice.textContent=say('marked');
    control('bookmark').setAttribute('aria-disabled','true');
  };
  control('captions').onclick=()=>{
    words.hidden=!words.hidden;
    control('captions').setAttribute('aria-pressed',String(!words.hidden));
    if(!words.hidden)words.scrollTop=words.scrollHeight;
  };
  for(const [key,shortcut] of [['captions','C'],['bookmark','B']])control(key).title=say(key)+' ('+shortcut+')';
  control('copy').onclick=async()=>{
    try{await navigator.clipboard.writeText(get('textarea').value);control('copy').textContent=say('copied');}
    catch{get('textarea').select();}
  };
  get('textarea').oninput=()=>{control('copy').textContent=say('copy');};
  dialog.oncancel=e=>{e.preventDefault();end();};
  dialog.onclick=event=>{
    // WebKit may drop focus to the document when a button is clicked.
    if(mode()==='active' && !dialog.contains(document.activeElement))
      event.target.closest('button')?.focus({preventScroll:true});
  };
  dialog.onkeydown=e=>{
    e.stopPropagation();
    if(mode()!=='active'||e.repeat||e.metaKey||e.ctrlKey||e.altKey||e.isComposing)return;
    const action={m:'mute',c:'captions',b:'bookmark'}[e.key.toLowerCase()];
    if(action){e.preventDefault();control(action).click();}
  };
  stage('intro',say('hint'));
  document.body.append(dialog);
  dialog.showModal();
  window.addEventListener('pagehide',dismiss);
  document.addEventListener('visibilitychange',hide);
  ticker=setInterval(tick,250);
  return {dismiss};
}
