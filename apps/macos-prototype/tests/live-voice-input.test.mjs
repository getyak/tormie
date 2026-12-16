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
      const text = this.index === 0 ? first : final ? second : 'Meet at';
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
  await page.addInitScript(()=>{
    window.tormieDeviceCaptions = true;
    window.dictationCalls = [];
    window.webkit = {messageHandlers:{tormie:{postMessage(message) {
      const detail = {id:message.id,ok:true};
      if (message.kind === 'deviceCaptions') {
        window.dictationCalls.push(message.operation);
        if (message.operation === 'audio') detail.text = 'Synthetic local';
        if (message.operation === 'finish') detail.text = 'Synthetic local dictation.';
      }
      queueMicrotask(() => dispatchEvent(new CustomEvent('tormie-native-result',{detail})));
    }}}};
    Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getUserMedia:async()=>{
      const context=new AudioContext(), sink=context.createMediaStreamDestination(), oscillator=context.createOscillator(), gain=context.createGain();
      oscillator.connect(gain);gain.connect(sink);
      for(let i=0;i<180;i++)gain.gain.setValueAtTime(i%11<3?0:Math.pow(Math.sin(i*1.4),2)*.16,context.currentTime+i*.09);
      oscillator.start();
      await context.resume();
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
  await page.locator('[data-capture-voice]').click();
  await live.getByText(first,{exact:true}).waitFor();
  if (process.env.TORMIE_VOICE_EVIDENCE) await page.waitForTimeout(1800);
  await snap('live');
  await action('Pause recording').click();
  const clock = page.locator('[data-recording-clock]');
  const time = await clock.textContent();
  await page.waitForTimeout(1100);
  assert.equal(await clock.textContent(),time);
  await snap('paused');
  await action('Resume recording').click();
  await live.filter({hasText:'Meet at'}).waitFor();
  await action('Finish recording').click();
  await draft.filter({hasText:second}).waitFor();
  assert.equal(await draft.locator('.capture-media-transcript').textContent(),first+'\n'+second);
  assert.equal(streams.length,2);
  assert.ok(streams.every(packets => packets.includes(6400)));
  await draft.locator('[data-waveform=local]').waitFor();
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
  await action('Record audio only').click();
  await action('Pause recording').waitFor();
  assert.equal(await live.count(),0);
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
  await finish.click();
  await quick.locator('.capture-media-transcript').filter({hasText:second}).waitFor();
  assert.ok(await quick.locator('.voice-controls').evaluate(row=>{
    const bottom = row.getBoundingClientRect().bottom;
    return bottom <= row.closest('[data-capture-media]').getBoundingClientRect().bottom + 1 &&
      bottom <= row.closest('.capture').querySelector('.capture-footer').getBoundingClientRect().top + 1;
  }), 'Quick Note leaves the playback controls in view');
  if (process.env.TORMIE_VOICE_EVIDENCE)
    await quick.screenshot({path:join(process.env.TORMIE_VOICE_EVIDENCE,'mac-shortcut-review.png')});
  assert.equal(streams.length,3);
  assert.equal(await page.locator('[data-desktop-feed] [data-record]').count(),0);
});
