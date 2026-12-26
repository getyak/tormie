import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once, EventEmitter } from 'node:events';
import { mkdtemp, chmod, copyFile, rm } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { webkit } from 'playwright';
import { createApplication } from '../../../server/http.mjs';
import { configuration } from '../../../server/config.mjs';
import { createPreviewServer, closePreviewServer } from '../../../scripts/serve.mjs';
import { grantSyntheticProcessing } from '../../../tests/helpers/privacy.mjs';

// Exercise the real desktop bundle, local draft adapter, authenticated Mac
// proxy and shared service. Only the microphone and provider are synthetic.
test('Mac WebKit keeps words across a pause, accepts the final revision and can reuse text without sending', {timeout: 180000}, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'tormie-mac-voice-'));
  const streams = [], errors = [];
  const first = '傍晚去河边，记得带上相机。';
  const second = 'Meet at five.';
  let longSpeech;
  class Provider extends EventEmitter {
    bufferedAmount = 0;
    constructor() {
      super();
      this.index = streams.push([]) - 1;
      setTimeout(() => this.emit('open'), 320);
    }
    send(packet) {
      if ((packet[1] >> 4) !== 2) return;
      const final = packet[1] === 0x22;
      if (!final) streams[this.index].push(packet.length - 8);
      const text = longSpeech || (this.index === 0 ? first : final ? second : 'Meet at');
      const bytes = Buffer.from(JSON.stringify({result:{text}}));
      const header = Buffer.from([0x11, final ? 0x92 : 0x90, 0x10, 0, 0, 0, 0, 0]);
      header.writeUInt32BE(bytes.length, 4);
      setTimeout(() => this.emit('message', Buffer.concat([header,bytes])), final ? 150 : 5);
    }
    terminate() { this.emit('close'); }
  }
  const config = configuration({TORMIE_DATA_DIR:join(directory, 'service'), TORMIE_AI_PROVIDER:'none',
    TORMIE_TRANSCRIPTION_PROVIDER:'doubao', DOUBAO_ASR_APP_ID:'synthetic', DOUBAO_ASR_ACCESS_TOKEN:'synthetic'});
  const app = createApplication({config, voiceProvider:Provider, fetchImpl:async()=>{throw Error('No external service');}});
  const user = app.store.createUser('mac-voice@example.invalid','synthetic');
  grantSyntheticProcessing(app,user);
  const server = createPreviewServer({application:app});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const vault = join(directory,'vault');
  await copyFile(new URL('fixture-vault.mjs',import.meta.url),vault);
  await chmod(vault,0o700);
  const child = spawn(process.execPath, [process.env.TORMIE_TEST_MAC_SERVER || 'apps/macos-prototype/server.mjs'], {env:{
    PATH:[dirname(process.execPath),'/usr/bin','/bin'].join(':'), PORT:'0', TORMIE_PROTO_DATA:join(directory,'data'),
    TORMIE_SERVICE_URL:'http://127.0.0.1:'+server.address().port, TORMIE_KEYCHAIN_HELPER:vault,
    TORMIE_FIXTURE_VAULT:join(directory,'session.json'), TORMIE_PI_BIN:join(directory,'unused'),
    TORMIE_CODEX_BIN:join(directory,'unused'), TORMIE_CLAUDE_BIN:join(directory,'unused'),
  },stdio:['ignore','pipe','pipe']});
  let browser;
  t.after(async()=>{
    await browser?.close();
    if (child.exitCode === null && child.signalCode === null) {
      const exit = once(child,'exit');
      child.kill('SIGTERM');
      await exit;
    }
    await closePreviewServer(server,app);
    await rm(directory,{recursive:true,force:true});
    assert.deepEqual(errors,[]);
  });
  child.stderr.resume();
  const url = await new Promise((resolve,reject)=>{
    let output = '';
    child.stdout.on('data',chunk=>{
      output += chunk;
      if (output.includes('\n')) resolve(JSON.parse(output.split('\n')[0]).url);
    });
    child.once('exit',()=>reject(Error('The local helper did not start.')));
  });
  browser = await webkit.launch();
  const page = await browser.newPage({viewport:{width:1200,height:820}});
  page.setDefaultTimeout(25000);
  page.on('pageerror',error=>errors.push(error.message));
  const api = page.request;
  await api.get(url);
  const status = async () => (await (await api.get(url+'/api/account/status')).json()).account;
  const signedOut = await status();
  const login = await api.post(url+'/api/account/login',{headers:{Origin:url,'X-Tormie-Prototype':'1',
    'X-Tormie-Workspace':signedOut.workspaceKey,'X-Tormie-Epoch':String(signedOut.generation)},
    data:{email:user.email,password:'synthetic'}});
  assert.equal(login.status(),200);
  assert.equal((await status()).userId,user.id);
  await page.exposeFunction('fitVoiceCaptions',height=>page.setViewportSize({width:306,height:60+height}));
  await page.addInitScript(()=>{
    window.tormieDeviceCaptions = true;
    window.dictationCalls = [];
    window.captureResults = [];
    window.webkit = {messageHandlers:{tormie:{postMessage(message) {
      const detail = {id:message.id,ok:true};
      if(message.operation==='fitVoiceCaptions')void window.fitVoiceCaptions(message.height);
      if(message.operation==='dismissCapture')window.captureResults.push(message.saved);
      if (message.kind === 'deviceCaptions') {
        window.dictationCalls.push(message.operation);
        if (message.operation === 'audio') detail.text = 'Synthetic local';
        if (message.operation === 'finish') detail.text = 'Synthetic local dictation.';
      }
      queueMicrotask(() => dispatchEvent(new CustomEvent('tormie-native-result',{detail})));
    }}}};
    // Inspect exactly what the draft player receives. WebKit's media
    // element can play a blob URL even when fetch(blobURL) is unavailable.
    const makeURL = URL.createObjectURL.bind(URL);
    window.originals = new Map();
    URL.createObjectURL = blob => {
      const url = makeURL(blob);
      if (blob.type.startsWith('audio/')) window.originals.set(url,blob);
      return url;
    };
    window.takes = [];
    const start = MediaRecorder.prototype.start;
    MediaRecorder.prototype.start = function (...args) {
      window.takes.push(this);
      return start.apply(this,args);
    };
    Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getUserMedia:async()=>{
      const context=new AudioContext(), sink=context.createMediaStreamDestination(), oscillator=context.createOscillator(), gain=context.createGain();
      oscillator.connect(gain);gain.connect(sink);
      for(let i=0;i<180;i++)gain.gain.setValueAtTime(i%11>7?0:Math.pow(Math.sin((i+1)*1.4),2)*.16,context.currentTime+i*.09);
      oscillator.start();
      await context.resume();
      window.lastInput = sink.stream;
      return sink.stream;
    }}});
  });
  const snap = async name => {
    if (process.env.TORMIE_VOICE_EVIDENCE) await page.locator('#captureForm').screenshot({path:join(process.env.TORMIE_VOICE_EVIDENCE,'mac-'+name+'.png')});
  };
  await page.goto(url+'/?native=1');
  const action = name => page.getByRole('button',{name,exact:true});
  const live = page.locator('[data-capture-live-words]:visible');
  const draft = page.locator('.capture-audio-draft:visible');
  // A slow recovery grant must not delay the OS prompt, show fictional
  // levels, or start an encoder after the user has already pressed Escape.
  const grant = Promise.withResolvers();
  await page.route('**/api/client-drafts?*retain=1', async route => {
    await grant.promise;
    await route.continue();
  },{times:1});
  await page.locator('[data-capture-voice]').click();
  await page.waitForFunction(()=>window.lastInput);
  const meter = page.locator('[data-dictation] .capture-input-meter');
  assert.equal(await meter.isVisible(),true);
  assert.equal(await page.evaluate(()=>window.takes.length),0);
  assert.equal(await action('Finish recording').isVisible(),false);
  const pendingY = (await meter.boundingBox()).y;
  await snap('starting');
  await page.keyboard.press('Escape');
  assert.ok(await page.evaluate(()=>window.lastInput.getTracks().every(track=>track.readyState==='ended')));
  grant.resolve();
  await page.route('**/api/shared/privacy', route => route.fulfill({status:503,json:{}}), {times:1});
  await action('Record voice').click();
  await action('Retry live transcription').waitFor();
  await action('On this Mac').waitFor();
  for (const width of [1200, 470]) {
    await page.setViewportSize({width,height:820});
    await snap('permission-'+width);
    assert.ok(await live.locator('.capture-speech-heading').evaluate(heading => {
      const composer = heading.closest('.mac-note-composer');
      const controls = [...composer.querySelectorAll('.mac-composer-float,.mac-composer-close')];
      const buttons = [...heading.querySelectorAll('button')];
      return controls.length === 2 && buttons.every(button => {
        const rect = button.getBoundingClientRect();
        return rect.right <= heading.getBoundingClientRect().right && controls.every(control => {
          const box = control.getBoundingClientRect();
          return rect.right + 6 <= box.left || rect.top >= box.bottom + 6;
        });
      });
    }), 'Transcription actions clear the window controls');
  }
  await page.setViewportSize({width:1200,height:820});
  await action('Cancel recording').click();
  await page.evaluate(() => { window.takes.length = 0; });
  await action('Record voice').click();
  await live.getByText(first,{exact:true}).waitFor();
  if (process.env.TORMIE_VOICE_EVIDENCE) await page.waitForTimeout(1800);
  await page.waitForFunction(()=>[...document.querySelectorAll('[data-dictation] .capture-input-meter i')]
    .some(bar=>bar.getBoundingClientRect().height>15));
  assert.equal(await page.evaluate(()=>window.takes.length),1);
  assert.ok(await meter.evaluate(el=>el.clientWidth>el.closest('.capture-footer').clientWidth*.65));
  assert.equal(await action('Add files').isVisible(),false);
  assert.ok(Math.abs((await meter.boundingBox()).y-pendingY)<2,'No jump between preparation and recording');
  await snap('live');
  const stop = action('Finish recording');
  assert.match(await stop.getAttribute('aria-description'),/Finish saves.*Escape keeps a draft/);
  await stop.hover();
  await page.locator('.capture-stop-hint:visible').waitFor();
  await snap('hint');
  await action('Pause recording').click();
  const clock = page.locator('[data-recording-clock]');
  const time = await clock.textContent();
  const wave = await meter.innerHTML();
  assert.equal(await page.evaluate(()=>window.takes[0].state),'paused');
  await page.waitForTimeout(1100);
  assert.equal(await clock.textContent(),time);
  assert.equal(await meter.innerHTML(),wave);
  await snap('paused');
  await action('Resume recording').click();
  await live.filter({hasText:'Meet at'}).waitFor();
  await live.locator('.capture-speech-words').focus();
  await page.keyboard.press('Escape');
  await draft.filter({hasText:second}).waitFor();
  assert.equal(await draft.locator('.capture-media-transcript').textContent(),first+'\n'+second);
  assert.equal(streams.length,2);
  assert.ok(streams.every(packets => packets.includes(6400)));
  await draft.locator('[data-waveform=local]').waitFor();
  const audioCheck = await draft.locator('audio').evaluate(async el => {
    const context = new AudioContext();
    try {
      const bytes = await window.originals.get(el.src).arrayBuffer();
      const audio = await context.decodeAudioData(bytes);
      const samples = audio.getChannelData(0);
      const onset = samples.findIndex(value=>Math.abs(value)>.005)/audio.sampleRate;
      return {onset,seconds:audio.duration};
    } finally { await context.close(); }
  });
  assert.ok(audioCheck.onset>=0 && audioCheck.onset<.3,JSON.stringify(audioCheck));
  assert.ok(audioCheck.seconds>.3,JSON.stringify(audioCheck));
  await snap('review');
  const editor = page.getByRole('textbox',{name:'New record',exact:true});
  await editor.fill('Synthetic typed note.');
  await action('Use text').click();
  assert.match(await editor.innerText(),/Synthetic typed note\.[\s\S]+Meet at five\./);
  await action('Play original audio').click();
  await page.waitForFunction(()=>document.querySelector('.capture-audio-draft audio')?.currentTime>0);
  await page.setViewportSize({width:390,height:610});
  await page.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'});
  await snap('narrow');
  await page.locator('summary[aria-label="More tools"]').click();
  await action('Recording options').click();
  const oldReads = [];
  page.on('request', req => {
    if (req.method()==='GET' && req.url().includes('/api/client-drafts/assets/')) oldReads.push(req.method());
  });
  await action('Record audio only').click();
  await action('Pause recording').waitFor();
  assert.equal(await live.count(),0);
  assert.equal(oldReads.length,0,'No repeat download of prior audio during microphone startup');
  // Hold WebKit's stop event until the next recording already has captions.
  await page.evaluate(() => {
    const stop = MediaRecorder.prototype.stop;
    MediaRecorder.prototype.stop = function () {
      MediaRecorder.prototype.stop = stop;
      const notify = this.onstop;
      this.onstop = null;
      window.releaseStop = () => notify.call(this);
      stop.call(this);
      window.discardedStream = this.stream;
    };
  });
  await action('Cancel recording').click();
  assert.ok(await page.evaluate(() => window.discardedStream.getTracks().every(track => track.readyState === 'ended')));
  assert.equal(await page.locator('.mac-note-composer .capture-voice-slot').getAttribute('data-state'),'idle');
  assert.equal(await page.locator('[data-desktop-references]').isVisible(),false);
  assert.match(await editor.innerText(),/Synthetic typed note/);
  assert.equal(streams.length,2);
  assert.equal(await draft.count(),1);
  assert.deepEqual(await page.evaluate(() => window.dictationCalls),[]);
  await page.route('**/api/shared/privacy', route => route.fulfill({json:{user_id:user.id,voice_transcription:false}}));
  await action('Record voice').click();
  await action('On this Mac').click();
  await live.filter({hasText:'Synthetic local'}).waitFor();
  assert.ok(await live.locator('.capture-speech-words').evaluate(node => {
    const rect = node.getBoundingClientRect();
    const footer = node.closest('.capture').querySelector('.capture-footer').getBoundingClientRect();
    return rect.bottom <= footer.top + 1 && rect.top >= 0 && rect.width > 200;
  }));
  assert.ok(await draft.locator('audio').evaluate(audio=>audio.paused));
  await page.evaluate(() => window.releaseStop());
  assert.match(await live.innerText(),/Synthetic local/);
  assert.equal(await draft.count(),1);
  await snap('device');
  await action('Finish recording').click();
  const local = draft.filter({hasText:'Synthetic local dictation.'});
  await local.waitFor();
  assert.match(await local.innerText(), /On this Mac/);
  assert.equal(streams.length,2);
  const operations = await page.evaluate(() => window.dictationCalls);
  assert.equal(operations[0],'start');
  assert.equal(operations.at(-1),'finish');
  // A normal mic click can also be discarded while live dictation is active.
  await action('Record voice').click();
  await action('On this Mac').click();
  await live.filter({hasText:'Synthetic local'}).waitFor();
  await action('Cancel recording').click();
  assert.equal(await live.count(),0);
  assert.equal(await draft.count(),2);
  assert.equal(await page.locator('[data-desktop-references]').isVisible(),false);
  await page.unroute('**/api/shared/privacy');
  await page.setViewportSize({width:1200,height:820});
  await page.locator('#sidebar-more-toggle').click();
  await page.getByRole('menuitem',{name:'Find references',exact:true}).click();
  await page.locator('[data-writing-references-repository]').waitFor();
  await action('Hide repository search').click();
  assert.equal(await page.locator('[data-desktop-references]').isVisible(),false);
  await page.setViewportSize({width:420,height:270});
  await page.evaluate(() => dispatchEvent(new CustomEvent('tormie-open-shortcut-capture',
    {detail:{action:'voice'},cancelable:true})));
  const quick = page.locator('#mac-shortcut-capture');
  await quick.locator('.capture-speech-words').filter({hasText:'Meet at'}).waitFor();
  const finish = quick.getByRole('button',{name:'Finish recording'});
  const box = await finish.boundingBox();
  assert.ok(box && box.y >= 0 && box.y + box.height <= 270);
  assert.equal(await quick.evaluate(dialog=>getComputedStyle(dialog).colorScheme),'dark');
  if (process.env.TORMIE_VOICE_EVIDENCE)
    await quick.screenshot({path:join(process.env.TORMIE_VOICE_EVIDENCE,'mac-shortcut.png')});
  await page.evaluate(()=>dispatchEvent(new CustomEvent('tormie-close-shortcut-capture',{detail:{reason:'escape'}})));
  await quick.locator('.capture-media-transcript[contenteditable="plaintext-only"]').filter({hasText:second}).waitFor();
  assert.equal(await quick.locator('[data-transcription-requested]').count(),0);
  assert.ok(await quick.locator('.voice-controls').evaluate(row=>{
    const bottom = row.getBoundingClientRect().bottom;
    return bottom <= row.closest('[data-capture-media]').getBoundingClientRect().bottom + 1 &&
      bottom <= row.closest('.capture').querySelector('.capture-footer').getBoundingClientRect().top + 1;
  }), 'Quick Note leaves the playback controls in view');
  if (process.env.TORMIE_VOICE_EVIDENCE)
    await quick.screenshot({path:join(process.env.TORMIE_VOICE_EVIDENCE,'mac-shortcut-review.png')});
  assert.equal(streams.length,3);
  await page.evaluate(()=>dispatchEvent(new Event('tormie-close-shortcut-capture')));
  await quick.waitFor({state:'detached'});
  await page.setViewportSize({width:1200,height:820});
  await page.locator('#sidebar-nav-conversation').click();
  const form = page.locator('.conversation-composer:visible');
  await form.locator('.conversation-voice .capture-mic').click();
  await form.locator('.capture-speech-words').filter({hasText:'Meet at'}).waitFor();
  await form.getByRole('button',{name:'Pause recording'}).click();
  await form.locator('.capture-speech-words').filter({hasText:second}).waitFor();
  if (process.env.TORMIE_VOICE_EVIDENCE)
    await form.screenshot({path:join(process.env.TORMIE_VOICE_EVIDENCE,'mac-chat-paused.png')});
  await form.locator('textarea').focus();
  await page.keyboard.press('Escape');
  await form.locator('.capture-audio-draft').filter({hasText:second}).waitFor();
  assert.equal(await form.locator('textarea').inputValue(),'');
  assert.equal(await form.locator('audio').count(),1);
  assert.equal(streams.length,4);
  assert.equal(await page.locator('[data-desktop-feed] [data-record]').count(),0);

  // An empty Notes composer commits directly, including the provider's final
  // revision. The separate chat draft above must stay unsent.
  await page.locator('#sidebar-nav-records').click();
  const notes = page.locator('#captureForm');
  await notes.getByRole('button',{name:'Remove audio'}).first().click();
  await notes.getByRole('button',{name:'Remove audio'}).click();
  await editor.fill('');
  await page.emulateMedia({colorScheme:'light',reducedMotion:'no-preference'});
  await notes.locator('.capture-mic').click();
  const words = notes.locator('.capture-speech-words');
  await words.filter({hasText:'Meet at'}).waitFor();
  const initialHeight = (await words.boundingBox()).height;
  longSpeech = '傍晚去 河边散步，刚好赶上退潮。平时淹在水里的几级石阶都露出来了，上面有一排小小的脚印。我蹲下来看了半天，没猜出来是什么鸟。'
    + '走到桥底下，听见有人在练萨克斯。每次吹到同一个地方，他就会停下来，从前面几小节 重新开始。旁边钓鱼的大爷已经会跟着哼那段旋律了。'
    + '回来的时候我特意绕了点路，想再去听听他吹到哪儿了。这次一口气吹到了最后，钓鱼的大爷把鱼竿架好，给他鼓了鼓掌。';
  await words.filter({hasText:'去河边'}).waitFor();
  await words.evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished)).then(()=>{}));
  assert.ok((await words.boundingBox()).height>initialHeight+40);
  await snap('growing');
  assert.match(await notes.locator('.capture-finish-recording').getAttribute('aria-description'),/Finish saves/);
  longSpeech+='最后一句。';
  await notes.getByRole('button',{name:'Finish recording'}).click();
  const card=page.locator('[data-desktop-feed] [data-record]:not([data-local-pending])').filter({hasText:'最后一句'});
  await card.waitFor();
  assert.ok(await card.locator('.record-body p').count()>1);
  assert.equal(await notes.locator('.capture-audio-draft').count(),0);
  const saved=app.store.getRecord(user.id,await card.getAttribute('data-record')).record;
  assert.equal(saved.text,longSpeech);
  assert.equal(saved.assets.length,1);
  assert.equal(saved.version,1);

  // Recover the earlier shortcut audio first. The bar must never append a new
  // recording to a retained take or commit it by accident.
  const floating=(below=false)=>page.evaluate(captionsBelow=>dispatchEvent(new CustomEvent('tormie-open-shortcut-capture',
    {detail:{action:'voice',floating:true,captionsBelow},cancelable:true})),below);
  await floating();
  await quick.locator('.capture-audio-draft').waitFor();
  assert.equal(await quick.getAttribute('data-floating-voice'),null);
  await quick.getByRole('button',{name:'Remove audio'}).click();
  await page.evaluate(()=>dispatchEvent(new Event('tormie-close-shortcut-capture')));
  await quick.waitFor({state:'detached'});
  await page.setViewportSize({width:306,height:60});
  // If cloud transcription is disabled the user sees why, and can
  // choose local dictation without moving to the full editor.
  await page.route('**/api/shared/privacy',route=>route.fulfill({json:{user_id:user.id,voice_transcription:false}}),{times:1});
  const beforeLocal=streams.length;
  await floating();
  await quick.getByText('Enable transcription in Settings → Privacy.').waitFor({timeout:5000});
  const localChoice=quick.getByRole('button',{name:'On this Mac'});
  await page.waitForFunction(()=>{const box=document.querySelector('[data-floating-voice] .capture-live-words').getBoundingClientRect();return box.top>=0&&box.height===innerHeight-60;});
  assert.ok(await localChoice.isVisible());
  if(process.env.TORMIE_VOICE_EVIDENCE)await page.screenshot({path:join(process.env.TORMIE_VOICE_EVIDENCE,'floating-local.png')});
  await localChoice.click();
  await quick.locator('.capture-speech-words').filter({hasText:'Synthetic local'}).waitFor({timeout:5000});
  await quick.getByRole('button',{name:'Cancel recording'}).click();
  await quick.waitFor({state:'detached',timeout:5000});
  assert.equal(streams.length,beforeLocal);
  await page.setViewportSize({width:306,height:60});
  const extended=longSpeech;
  longSpeech='傍晚去 河边散步，刚好赶上退潮。';
  const strip=quick.locator('.capture-recording-panel:visible');
  const subtitles=quick.locator('.capture-speech-words:not([data-placeholder])');
  const checkStrip=async below=>{
    await page.waitForFunction(below=>{
      const dialog=document.querySelector('[data-floating-voice]');
      const words=dialog?.querySelector('.capture-speech-words:not([data-placeholder])');
      if(!words?.innerText.includes('去河边')||getComputedStyle(words).visibility!=='visible')return false;
      const rect=words.getBoundingClientRect(), panel=dialog.querySelector('.capture-recording-panel').getBoundingClientRect();
      const box=words.parentElement.getBoundingClientRect();
      return rect.height>0&&rect.top>=0&&rect.bottom<=innerHeight&&rect.left>=16&&rect.right<=innerWidth-16&&
        box.top>=0&&box.bottom<=innerHeight&&box.height===innerHeight-60&&
        document.elementFromPoint(rect.left+5,rect.top+6)===words&&
        (below?rect.top>=panel.bottom&&panel.top===9:rect.bottom<=panel.top&&panel.bottom===innerHeight-9);
    },below,{timeout:5000});
    for(const label of ['Cancel recording','Pause recording','Finish recording']){
      const rect=await strip.getByRole('button',{name:label}).boundingBox();
      assert.ok(rect&&rect.y>=0&&rect.x>=0&&rect.y+rect.height<=page.viewportSize().height&&rect.x+rect.width<=306,label+JSON.stringify(rect));
    }
  };
  await floating();
  await checkStrip(false);
  if(process.env.TORMIE_VOICE_EVIDENCE)await page.screenshot({path:join(process.env.TORMIE_VOICE_EVIDENCE,'floating.png')});
  const short=page.viewportSize().height;
  longSpeech=extended;
  await page.waitForFunction(()=>document.querySelector('[data-floating-voice] .capture-speech-words')?.innerText.includes('最后一句'));
  await page.waitForFunction(()=>document.querySelector('[data-floating-voice] .capture-speech-words')?.clientHeight===66);
  await checkStrip(false);
  await page.waitForFunction(()=>{const w=document.querySelector('[data-floating-voice] .capture-speech-words');return w.scrollTop>0&&w.scrollHeight-w.clientHeight-w.scrollTop<2;});
  assert.ok(page.viewportSize().height>short&&page.viewportSize().height<=180);
  if(process.env.TORMIE_VOICE_EVIDENCE)await page.screenshot({path:join(process.env.TORMIE_VOICE_EVIDENCE,'floating-long.png')});
  await subtitles.evaluate(w=>{w.scrollTop=0;});
  await strip.getByRole('button',{name:'Pause recording'}).click();
  await quick.locator('[data-paused] .capture-speech-words').waitFor();
  assert.equal(await subtitles.evaluate(w=>w.scrollTop),0);
  await strip.getByRole('button',{name:'Cancel recording'}).click();
  await quick.waitFor({state:'detached',timeout:5000});
  await page.setViewportSize({width:306,height:60});
  await page.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'});
  await floating(true);
  await checkStrip(true);
  await page.waitForFunction(()=>{const w=document.querySelector('[data-floating-voice] .capture-speech-words');return w.scrollHeight-w.clientHeight-w.scrollTop<2;});
  if(process.env.TORMIE_VOICE_EVIDENCE)await page.screenshot({path:join(process.env.TORMIE_VOICE_EVIDENCE,'floating-below.png')});
  await strip.getByRole('button',{name:'Finish recording'}).click();
  await quick.waitFor({state:'detached',timeout:6000});
  assert.deepEqual(await page.evaluate(()=>window.captureResults.slice(-2)),[false,true]);
  await page.evaluate(()=>{navigator.mediaDevices.getUserMedia=async()=>{throw new DOMException('Synthetic denial','NotAllowedError');};});
  await floating();
  await quick.locator('.capture-voice-slot[data-state="idle"]').waitFor({state:'attached'});
  await page.waitForFunction(()=>!document.querySelector('[data-floating-voice]'));
  await page.setViewportSize({width:420,height:270});
  await quick.getByText(/denied|microphone access/i).first().waitFor({timeout:4000});
  assert.equal(await page.evaluate(()=>window.captureResults.at(-1)),true);

});
