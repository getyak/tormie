'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {EventEmitter} = require('node:events');
const {mkdtemp, rm, mkdir} = require('node:fs/promises');
const {tmpdir} = require('node:os');
const {join} = require('node:path');
const {randomUUID} = require('node:crypto');
const {chromium} = require('playwright');

const words = '明天一起看日出，记得带上相机。';
const finalWords = words + ' Meet at six.';
const evidence = '.local/web-tests/live-voice';
async function capture(page, name) {
  if (!process.env.TORMIE_VOICE_EVIDENCE) return;
  await mkdir(evidence, {recursive:true});
  await page.screenshot({path:join(evidence, name+'.png')});
}

// Only the provider is simulated. A synthetic Chromium microphone exercises
// MediaRecorder and Web Audio, the actual cookie-bound socket and PCM framing.
async function fixture(t, {touch = false} = {}) {
  const [{createApplication}, {configuration}, {createPreviewServer,closePreviewServer}, {grantSyntheticProcessing}] = await Promise.all([
    import('../../server/http.mjs'), import('../../server/config.mjs'), import('../../scripts/serve.mjs'), import('../helpers/privacy.mjs'),
  ]);
  const directory = await mkdtemp(join(tmpdir(), 'tormie-live-voice-'));
  const calls = [];
  class Provider extends EventEmitter {
    bufferedAmount = 0;
    constructor() {
      super();
      this.index = calls.push(this);
      this.frames = [];
      queueMicrotask(() => this.emit('open'));
    }
    send(packet) {
      if ((packet[1] >> 4) !== 2) return;
      const final = packet[1] === 0x22;
      if (!final) this.frames.push(packet.length - 8);
      const text = this.index === 3 ? (final ? 'Meet at six.' : 'Meet at') :
        final ? finalWords : this.frames.length === 1 ? '明天' : words;
      const bytes = Buffer.from(JSON.stringify({result:{text}}));
      const header = Buffer.from([0x11, final ? 0x92 : 0x90, 0x10, 0, 0, 0, 0, 0]);
      header.writeUInt32BE(bytes.length, 4);
      queueMicrotask(() => this.emit('message', Buffer.concat([header,bytes])));
    }
    terminate() { this.emit('close'); }
  }
  const config = configuration({TORMIE_DATA_DIR:directory, TORMIE_AI_PROVIDER:'none',
    TORMIE_TRANSCRIPTION_PROVIDER:'doubao', DOUBAO_ASR_APP_ID:'synthetic', DOUBAO_ASR_ACCESS_TOKEN:'synthetic'});
  const app = createApplication({config, voiceProvider:Provider, fetchImpl:async()=>{ throw Error('No external service'); }});
  const user = app.store.createUser('voice-qa@example.invalid','synthetic-password');
  grantSyntheticProcessing(app, user);
  if (touch) app.store.createRecord(user.id,{text:'Synthetic discussion note.'},randomUUID());
  const guide = app.onboarding.get(user.id);
  app.onboarding.save(user.id,{expected_version:guide.version,status:'skipped',step:'finish'},randomUUID());
  const server = createPreviewServer({application:app});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin = 'http://127.0.0.1:'+server.address().port;
  let browser;
  const errors = [];
  t.after(async()=>{
    await browser?.close();
    await closePreviewServer(server,app);
    await rm(directory,{recursive:true,force:true});
    assert.deepEqual(errors,[]);
  });
  browser = await chromium.launch({args:['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream']});
  const viewport = touch ? {width:360,height:740} : {width:1160,height:800};
  const context = await browser.newContext({viewport, hasTouch:touch, isMobile:touch, serviceWorkers:'block',permissions:['microphone']});
  await context.addCookies([{name:'tormie_session', value:app.store.issueSession(user.id).token, url:origin}]);
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror',error=>errors.push(error.message));
  return {page,origin,calls};
}

test('Web Notes and Chat show real streaming revisions, keep the original, and never send on stop', async t=>{
  const {page,origin,calls} = await fixture(t);
  const writes = [];
  page.on('request',req=>{if(req.method()==='POST' && /\/(messages|records|assets|transcription)$/.test(new URL(req.url()).pathname))writes.push(req.url());});
  await page.goto(origin);
  const action = name => page.getByRole('button',{name,exact:true});
  const live = page.locator('[data-capture-live-words]:visible');
  const draft = page.locator('.capture-audio-draft:visible');
  await page.locator('[data-capture-rest]').click();
  await page.locator('[data-capture-ready][data-editor-ready=true]').waitFor();
  await action('Record voice').click();
  await live.filter({hasText:words}).waitFor();
  assert.ok(calls[0].frames.includes(6400));
  await capture(page,'notes-active');
  await action('Finish recording').click();
  await draft.filter({hasText:finalWords}).waitFor();
  await capture(page,'notes-review');
  await page.locator('#sidebar-nav-conversation').click();
  const question = page.locator('.conversation-composer textarea');
  await question.fill('Synthetic question');
  await question.selectText();
  await capture(page,'chat-ready');
  await page.locator('.conversation-voice .capture-mic').click();
  await live.filter({hasText:words}).waitFor();
  assert.equal(await action('Send').isDisabled(),true);
  await capture(page,'chat-active');
  await page.setViewportSize({width:360,height:640});
  const stable = async () => {
    await page.waitForFunction(() => {
      const form = document.querySelector('.conversation-composer');
      const controls = form?.querySelectorAll('.capture-finish-recording, .capture-pause-recording, .capture-cancel-recording');
      return form && controls?.length === 3 && form.scrollWidth <= form.clientWidth + 1
        && Array.from(controls).every(control => {
          const { left, right, width } = control.getBoundingClientRect();
          return width > 0 && left >= 0 && right <= innerWidth;
        });
    });
    for (const name of ['Finish recording','Pause recording','Cancel recording']) {
      const button = action(name);
      const box = await button.boundingBox();
      assert.ok(box && box.x >= 0 && box.x+box.width <= 360, name+' must stay in the viewport');
    }
  };
  await stable();
  await capture(page,'chat-360');
  await action('Pause recording').click();
  await capture(page,'chat-paused-360');
  await action('Resume recording').click();
  await live.filter({hasText:'Meet at'}).waitFor();
  assert.equal(calls.length,3);
  await action('Finish recording').click();
  await draft.filter({hasText:'Meet at six.'}).waitFor();
  assert.equal(await draft.locator('.capture-media-transcript').innerText(),words+'\nMeet at six.');
  assert.equal(await question.inputValue(),'Synthetic question');
  await capture(page,'chat-review-360');
  await draft.getByRole('button',{name:'Use text',exact:true}).click();
  assert.ok((await question.inputValue()).startsWith('Synthetic question\n'+words));
  assert.equal(await draft.locator('audio').count(),1);
  assert.deepEqual(writes,[]);
  await capture(page,'chat-edit-360');
  await page.locator('.conversation-attachments > summary').click();
  await capture(page,'chat-options-360');
  await action('Record audio only').click();
  await action('Pause recording').waitFor();
  assert.equal(await live.count(),0);
  await action('Cancel recording').click();
  assert.equal(await draft.count(),1);
  assert.equal(calls.length,3);
});

test('Touch note discussion keeps recording and send controls in view on short screens', async t=>{
  const {page,origin} = await fixture(t,{touch:true});
  await page.goto(origin);
  await page.getByRole('button',{name:'Note actions',exact:true}).tap();
  await page.getByRole('menuitem',{name:'Discuss',exact:true}).tap();
  const pane = page.getByRole('dialog',{name:'Note discussion'});
  const action = name => pane.getByRole('button',{name,exact:true});
  const inView = async name => {
    const box = await action(name).boundingBox();
    assert.ok(box && box.y >= 0 && box.y + box.height <= page.viewportSize().height, name+' must be in view');
  };
  await pane.locator('.conversation-voice .capture-mic').tap();
  await pane.locator('[data-capture-live-words]:visible').filter({hasText:words}).waitFor();
  await inView('Finish recording');
  await capture(page,'discussion-live-touch');
  await action('Finish recording').tap();
  await pane.locator('.capture-audio-draft').filter({hasText:finalWords}).waitFor();
  await inView('Send');
  await capture(page,'discussion-review-touch');
  await page.setViewportSize({width:320,height:580});
  await inView('Use text');
  await inView('Send');
  await capture(page,'discussion-review-320');
  await action('Use text').tap();
  assert.equal(await pane.locator('textarea').inputValue(),finalWords);
});

test('Compatibility capture checks current permission, pauses without saving, and keeps the final preview separate', async t=>{
  const {page,origin,calls} = await fixture(t);
  for (const endpoint of ['config','auth/session']) {
    await page.route('**/api/v1/'+endpoint,async route=>{
      const response=await route.fetch(), data=await response.json();
      const config=data.workspace || data;
      if(config.capabilities) config.capabilities.desktop_application=false;
      await route.fulfill({response,json:data});
    });
  }
  await page.goto(origin);
  const record = page.locator('#voiceButton');
  await page.locator('#liveVoiceChoice').waitFor();
  await record.click();
  await page.locator('#voicePreview .capture-live-words').filter({hasText:words}).waitFor();
  await capture(page,'compat-active');
  await page.getByRole('button',{name:'Pause recording'}).click();
  await page.locator('#captureInput').fill('Synthetic original.');
  assert.equal(await page.locator('#saveCapture').isDisabled(),true);
  await record.click();
  await page.locator('#voiceWords').filter({hasText:words}).waitFor();
  await page.locator('#discardVoice').click();
  await page.locator('#liveVoiceEnabled').uncheck();
  await record.click();
  await page.getByRole('button',{name:'Pause recording'}).waitFor();
  await page.getByRole('button',{name:'Cancel recording'}).click();
  await page.locator('#liveVoiceEnabled').waitFor();
  assert.equal(calls.length,1);
  assert.equal(await page.locator('#captureInput').inputValue(),'Synthetic original.');
  assert.equal(await page.locator('#saveCapture').isDisabled(),false);
});

test('Chat rechecks pending consent and never submits a preview as a question', async t=>{
  const {WorkspaceDrafts}=await import('../../apps/web/workspace-drafts.mjs');
  const {WorkspaceDelivery}=await import('../../apps/web/workspace-delivery.mjs');
  const identity={origin:'https://synthetic.example.invalid', userId:randomUUID(), generation:1};
  const conversation_id=randomUUID();
  for(const condition of ['allowed','revoked','mismatch','revoked-at-admission']) {
    let queue, saved;
    const calls=[];
    const drafts=new WorkspaceDrafts({getIdentity:()=>identity,adapter:{
      read:async()=>structuredClone(queue), save:async(_,value)=>{queue=structuredClone(value);},
    }});
    const delivery=WorkspaceDelivery({drafts,getIdentity:()=>identity,request:async(path,{body,headers})=>{
      calls.push({path,body});
      if(path==='/assets')return {asset:{id:randomUUID(),filename:'synthetic.wav',mime_type:body.type,size_bytes:body.size,sha256:headers['X-Content-SHA256']}};
      if(path==='/records') {
        saved={...body,version:1,user_id:identity.userId};
        return {record:saved};
      }
      if(path==='/privacy')return {user_id:condition==='mismatch'?randomUUID():identity.userId,voice_transcription:condition!=='revoked'};
      if(path.endsWith('/transcription')) {
        if(condition==='revoked-at-admission')throw Object.assign(Error('Synthetic permission revoked'),{code:'voice_consent_required'});
        return {record:saved,job:{id:randomUUID()}};
      }
      if(path==='/messages')return {message:{...body,user_id:identity.userId}};
      throw Error('Unexpected fixture request '+path);
    }});
    t.after(()=>delivery.dispose());
    const {id}=await delivery.enqueueMessage({body:{text:'',conversation_id},
      media:[{filename:'synthetic.wav',blob:new Blob(['Synthetic audio.'],{type:'audio/wav'}),
        transcriptionRequested:true,automaticTranscription:true,transcriptionConsentPending:true,liveCaption:finalWords}]});
    await delivery.flushMessages(id);
    if (condition==='mismatch') {
      assert.deepEqual(calls.map(call=>call.path),['/assets','/records','/privacy']);
      assert.equal((await delivery.list())[0]?.error?.code,'delivery_identity');
      continue;
    }
    assert.deepEqual(calls.map(call=>call.path),['/assets','/records','/privacy',
      ...(['allowed','revoked-at-admission'].includes(condition)?['/records/'+saved.id+'/transcription']:[]),'/messages']);
    assert.equal(JSON.stringify(calls).includes(finalWords),false);
    assert.equal(calls.at(-1).body.request_ai,false);
    assert.deepEqual(await delivery.list(),[]);
  }
});
