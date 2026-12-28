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
async function fixture(t, {touch = false, beforeReady, recognize} = {}) {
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
      if (beforeReady) beforeReady.then(() => this.emit('open'));
      else queueMicrotask(() => this.emit('open'));
    }
    send(packet) {
      if ((packet[1] >> 4) !== 2) return;
      const final = packet[1] === 0x22;
      if (!final) this.frames.push(packet.length - 8);
      const text = recognize ? recognize(final) : this.index === 3 ? (final ? 'Meet at six.' : 'Meet at') :
        final ? finalWords : this.frames.length === 1 ? '明天' : words;
      const bytes = Buffer.from(JSON.stringify({result:{text}}));
      const header = Buffer.from([0x11, final ? 0x92 : 0x90, 0x10, 0, 0, 0, 0, 0]);
      header.writeUInt32BE(bytes.length, 4);
      queueMicrotask(() => this.emit('message', Buffer.concat([header,bytes])));
    }
    terminate() { this.emit('close'); }
  }
  const config = configuration({TORMIE_DATA_DIR:directory, TORMIE_AI_PROVIDER:'none', TORMIE_FFMPEG_PATH:process.env.TORMIE_FFMPEG_PATH||'',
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
  return {page,origin,calls,app,user};
}

test('Web Notes Escape and Chat Finish keep the original for review without sending', async t=>{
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
  await live.locator('.capture-speech-words').focus();
  await page.keyboard.press('Escape');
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
    let queue, saved, assetID, jobID;
    const calls=[];
    const drafts=new WorkspaceDrafts({getIdentity:()=>identity,adapter:{
      read:async()=>structuredClone(queue), save:async(_,value)=>{queue=structuredClone(value);},
    }});
    const delivery=WorkspaceDelivery({drafts,getIdentity:()=>identity,request:async(path,{body,headers,method='GET'})=>{
      calls.push({path,body});
      if(path==='/assets')return {asset:{id:assetID=randomUUID(),filename:'synthetic.wav',mime_type:body.type,size_bytes:body.size,sha256:headers['X-Content-SHA256']}};
      if(path==='/records') {
        saved={...body,version:1,user_id:identity.userId};
        return {record:saved};
      }
      if(path==='/privacy')return {user_id:condition==='mismatch'?randomUUID():identity.userId,voice_transcription:condition!=='revoked'};
      if(path.endsWith('/transcription')) {
        if(condition==='revoked-at-admission')throw Object.assign(Error('Synthetic permission revoked'),{code:'voice_consent_required'});
        if(method==='POST') {
          jobID=randomUUID();
          return {record:saved,job:{id:jobID,record_id:saved.id,expected_version:1,asset_id:assetID,asset_ids:[assetID],status:'queued'}};
        }
        return {record:{...saved,version:2,text:'Recognized speech.',meta:{text_layer:'derived_transcript',transcript:{provider:'doubao',derived:true,original_asset_id:assetID}}},
          job:{id:jobID,record_id:saved.id,expected_version:1,asset_id:assetID,asset_ids:[assetID],status:'complete'}};
      }
      if(path==='/messages')return {message:{...body,user_id:identity.userId}};
      throw Error('Unexpected fixture request '+path);
    }});
    t.after(()=>delivery.dispose());
    const {id}=await delivery.enqueueMessage({body:{text:'',conversation_id,request_ai:true,allow_reaction:true},
      media:[{filename:'synthetic.wav',blob:new Blob(['Synthetic audio.'],{type:'audio/wav'}),
        transcriptionRequested:true,automaticTranscription:true,transcriptionConsentPending:true,liveCaption:finalWords}]});
    await delivery.flushMessages(id);
    if (condition==='mismatch') {
      assert.deepEqual(calls.map(call=>call.path),['/assets','/records','/privacy']);
      assert.equal((await delivery.list())[0]?.error?.code,'delivery_identity');
      continue;
    }
    assert.deepEqual(calls.map(call=>call.path),['/assets','/records','/privacy',
      ...(['allowed','revoked-at-admission'].includes(condition)?['/records/'+saved.id+'/transcription']:[]),
      ...(condition==='allowed'?['/records/'+saved.id+'/transcription']:[]),'/messages']);
    assert.equal(JSON.stringify(calls).includes(finalWords),false);
    assert.equal(calls.at(-1).body.request_ai,condition==='allowed');
    if(condition==='allowed')assert.deepEqual(calls.at(-1).body.sources,[{record_id:saved.id,version:2,quote:'Recognized speech.',purpose:'attachment',coordinate:'derived_transcript'}]);
    assert.deepEqual(await delivery.list(),[]);
  }
});

test('one completed stream opens as editable voice text in version one, without file ASR or feedback',async t=>{
  const {page,origin,app,user,calls}=await fixture(t);
  const writes=[];
  let taskCapture;
  page.on('request',req=>{
    if(req.method()!=='POST')return;
    const path=new URL(req.url()).pathname;
    writes.push(path);
    if(path==='/api/v1/records')taskCapture=req.postDataJSON().task_capture;
  });
  await page.goto(origin);
  await page.locator('[data-capture-rest]').click();
  await page.locator('[data-capture-ready][data-editor-ready=true]').waitFor();
  await page.getByRole('button',{name:'Record voice',exact:true}).click();
  await page.locator('[data-capture-live-words]:visible').filter({hasText:words}).waitFor();
  await page.getByRole('button',{name:'Finish recording',exact:true}).click();
  const card=page.locator('#saved-notes [data-record]:not([data-local-pending])').filter({hasText:finalWords});
  await card.waitFor();
  assert.doesNotMatch(await card.innerText(), /Live preview|Derived transcript|Transcribing/);
  const id=await card.getAttribute('data-record');
  const saved=app.store.getRecord(user.id,id).record;
  assert.equal(await page.locator('.capture-audio-draft').count(),0);
  assert.equal(writes.filter(path=>path==='/api/v1/records').length,1);
  assert.equal(saved.version,1);
  assert.equal(saved.text,finalWords);
  assert.equal(taskCapture,'new');
  assert.equal(saved.meta.text_layer,'derived_transcript');
  assert.equal(saved.meta.transcript.original_asset_id,saved.assets[0].id);
  await card.locator('[data-desktop-menu]').click();
  await page.getByRole('menuitem',{name:'Edit',exact:true}).click();
  const editor=page.locator('[data-inline-writing] [contenteditable=true]:visible,[data-inline-writing] textarea:not([readonly]):visible').first();
  await editor.waitFor();
  assert.equal(await editor.evaluate(x=>x.value??x.innerText),finalWords);
  assert.equal(await page.locator('[data-inline-conflict]').innerText(),'');
  assert.equal(await page.locator('[data-record] [data-voice-slot]').count(),1);
  const corrected='Synthetic correction: meet at seven.';
  await editor.fill(corrected);
  await page.locator('[data-inline-save]').click();
  await page.locator('#saved-notes .record-body').filter({hasText:corrected}).waitFor();
  const edited=app.store.getRecord(user.id,id).record;
  assert.equal(edited.meta.transcript.edited,true);
  assert.equal(edited.assets[0].id,saved.assets[0].id);
  assert.equal(calls.length,1);
  assert.ok(!writes.some(path=>/\/(feedback|transcription|messages)$/.test(path)));
});

test('slow live captions deliver the opening audio and accept the complete final revision',async t=>{
  let release;
  const beforeReady=new Promise(resolve=>{release=resolve;});
  const {page,origin,calls}=await fixture(t,{beforeReady});
  await page.addInitScript(()=>{
    window.processed=0;
    const create=AudioContext.prototype.createScriptProcessor;
    AudioContext.prototype.createScriptProcessor=function(...args){
      const processor=create.apply(this,args);
      processor.addEventListener('audioprocess',event=>{window.processed+=event.inputBuffer.duration;});
      return processor;
    };
  });
  await page.goto(origin);
  await page.locator('[data-capture-rest]').click();
  await page.locator('[data-capture-ready][data-editor-ready=true]').waitFor();
  await page.getByRole('button',{name:'Record voice',exact:true}).click();
  // Hold the provider open beyond the old 1.6 s queue, within its 5 s
  // startup timeout, so the opening speech must wait in memory.
  try { await page.waitForFunction(()=>window.processed>3); } finally { release(); }
  const live=page.locator('[data-capture-live-words]:visible');
  await live.filter({hasText:words}).waitFor();
  const processed=await page.evaluate(()=>window.processed);
  await page.locator('.capture-speech-words:visible').focus();
  await page.keyboard.press('Escape');
  const row=page.locator('.capture-audio-draft:visible');
  const draft=row.locator('[contenteditable="plaintext-only"]');
  await draft.filter({hasText:finalWords}).waitFor();
  assert.equal(await row.getAttribute('data-transcription-requested'),null);
  const received=calls[0].frames.length*0.2;
  assert.ok(received>=processed-0.8,'Expected the opening speech, got '+received.toFixed(1)+' s of '+processed.toFixed(1)+' s');
  assert.equal(await row.locator('audio').count(),1);
  await draft.fill('Synthetic complete correction.');
  assert.equal(await row.getAttribute('data-transcription-requested'),null);
});

test('queued voice correction survives a restart, keeps the same recording and cancels automatic file ASR',async t=>{
  const {WorkspaceDrafts}=await import('../../apps/web/workspace-drafts.mjs');
  const {WorkspaceDelivery}=await import('../../apps/web/workspace-delivery.mjs');
  const identity={origin:'https://synthetic.example.invalid',userId:randomUUID(),generation:1};
  let queue,record;
  const calls=[];
  const drafts=new WorkspaceDrafts({getIdentity:()=>identity,adapter:{
    read:async()=>structuredClone(queue), save:async(_,value)=>{queue=structuredClone(value);},
  }});
  const connect=()=>WorkspaceDelivery({drafts,getIdentity:()=>identity,request:async(path,{body,headers})=>{
    calls.push(path);
    if(path==='/assets')return {asset:{id:randomUUID(),filename:'voice.wav',mime_type:body.type,size_bytes:body.size,sha256:headers['X-Content-SHA256']}};
    if(path==='/records')return {record:record={...body,version:1,user_id:identity.userId}};
    throw Error(path);
  }});
  const delivery=connect();
  const {id}=await delivery.enqueueRecord({body:{text:''},media:[{filename:'voice.wav',blob:new Blob(['Synthetic audio'],{type:'audio/wav'}),
    automaticTranscription:true,transcriptionRequested:true,liveCaption:words}]});
  const first=(await delivery.list())[0].media[0];
  await delivery.correctPendingVoice(id,words,finalWords);
  await assert.rejects(delivery.correctPendingVoice(id,words,'Stale tab'),{code:'delivery_changed'});
  delivery.dispose();
  const reopened=connect();
  t.after(()=>reopened.dispose());
  await reopened.flush();
  assert.deepEqual(calls,['/assets','/records']);
  assert.equal(record.assets[0].sha256,first.sha256);
  assert.equal(record.text,finalWords);
  assert.equal(record.meta.transcript.edited,true);
});

test('opening Edit during file fallback follows the first result only in an untouched editor',async t=>{
  const {page,origin}=await fixture(t);
  await page.goto(origin);
  await page.locator('[data-capture-rest]').waitFor();
  const moduleURL=await page.evaluate(()=>performance.getEntriesByType('resource').find(entry=>entry.name.includes('/desktop-notes.mjs')).name);
  for(const dirty of [false,true]){
    await page.evaluate(async url=>{
      const {createDesktopNotes}=await import(url);
      const frame=document.createElement('section');
      frame.id='synthetic-board';
      frame.innerHTML='<div id="synthetic-heading"></div><div id="synthetic-search"></div><div id="synthetic-list"></div>';
      document.body.prepend(frame);
      const identity={origin:location.origin,userId:crypto.randomUUID(),generation:1,workspaceKey:'synthetic'};
      const clip={id:crypto.randomUUID(),mime_type:'audio/wav',filename:'synthetic.wav',size_bytes:10};
      let note={id:crypto.randomUUID(),kind:'audio',text:'',version:1,tags:[],assets:[clip],meta:{source:'macos'},captured_at:new Date().toISOString()};
      const host={source:'macos',getIdentity:()=>identity,capabilities:()=>({}),drafts:{read:async()=>null,save:async()=>{},remove:async()=>{},keys:async()=>[]},request:async()=>({work:[]}),readNotes:async scope=>({records:[structuredClone(note)],sort_scope:scope.sort,capture_scope:{from:null,before:null},next_cursor:null})};
      const board=createDesktopNotes({root:frame.querySelector('#synthetic-list'),titleRoot:frame.querySelector('#synthetic-heading'),searchRoot:frame.querySelector('#synthetic-search'),host,onError:e=>{throw e}});
      await board.ready;
      await board.saved(note,{captureVoicePreview:'Synthetic tacos',confirmedCapture:true});
      window.completeVoice=async()=>{
        note={...note,version:2,text:'Synthetic tacos!',meta:{source:'macos',text_layer:'derived_transcript',transcript:{derived:true,text:'Synthetic tacos!',original_asset_id:clip.id},parent_version:1}};
        await board.saved(note);
      };
      window.removeBoard=()=>{board.dispose();frame.remove();};
    },moduleURL);
    const card=page.locator('#synthetic-board [data-record]').first();
    await card.locator('[data-desktop-menu]').evaluate(b=>b.click());
    await page.getByRole('menuitem',{name:'Edit',exact:true}).evaluate(b=>b.click());
    const field=card.locator('[data-inline-writing] textarea:not([readonly]):visible,[data-inline-writing] [contenteditable=true]:visible').first();
    const read=()=>field.evaluate(x=>x.value??x.innerText);
    assert.equal(await read(),'Synthetic tacos');
    if(dirty)await field.fill('My correction');
    await page.evaluate(()=>window.completeVoice());
    assert.equal(await read(),dirty?'My correction':'Synthetic tacos!');
    assert.equal(await card.locator('[data-inline-rebase]').count(),dirty?1:0);
    await page.evaluate(()=>window.removeBoard());
  }
});

test('offline voice edits survive reload and synchronize once without duplicate transcription',async t=>{
  const {page,origin,app,user}=await fixture(t);
  await page.goto(origin);
  await page.locator('[data-capture-rest]').click();
  await page.locator('[data-capture-ready][data-editor-ready=true]').waitFor();
  await page.getByRole('button',{name:'Record voice',exact:true}).click();
  await page.locator('[data-capture-live-words]:visible').filter({hasText:words}).waitFor();
  const first=finalWords;
  let attempts=0;
  await page.route('**/api/v1/assets',route=>{attempts++;return route.abort('internetdisconnected');});
  await page.getByRole('button',{name:'Finish recording',exact:true}).click();
  const pending=page.locator('#saved-notes [data-local-pending]');
  await pending.filter({hasText:first}).waitFor();
  const id=await pending.getAttribute('data-record');
  await page.reload();
  await pending.filter({hasText:first}).waitFor();
  await pending.locator('[data-edit-pending-voice]').click();
  // The temporary Markdown textarea can disappear between reading and filling.
  const editor=pending.getByRole('textbox',{name:'Edit note',exact:true});
  await editor.waitFor();
  assert.equal(await pending.locator('.voice-play:visible').count(),1);
  assert.equal(await pending.locator('audio[controls],audio:visible').count(),0);
  assert.equal(await editor.evaluate(el=>el.value??el.innerText),first);
  const second='Another offline correction.';
  await editor.fill(second);
  await pending.locator('[data-inline-save]').click();
  await pending.locator('.record-body').filter({hasText:second}).waitFor();
  const writes=[];
  page.on('request',req=>{if(req.method()==='POST')writes.push(new URL(req.url()).pathname);});
  await page.unroute('**/api/v1/assets');
  await page.evaluate(()=>window.dispatchEvent(new Event('online')));
  await page.locator('#saved-notes [data-record]:not([data-local-pending])').filter({hasText:second}).waitFor();
  const record=app.store.getRecord(user.id,id).record;
  assert.equal(record.text,second);
  assert.equal(record.version,1);
  assert.equal(record.meta.transcript.edited,true);
  assert.ok(attempts>0);
  assert.ok(!writes.some(path=>path.endsWith('/transcription')));
});

test('new audio added to a written note keeps its own corrected transcript on the attachment',async t=>{
  const {page,origin,app,user}=await fixture(t);
  const record=app.store.createRecord(user.id,{text:'A written caption.'},randomUUID());
  await page.goto(origin);
  const card=page.locator('#saved-notes [data-record="'+record.id+'"]');
  await card.locator('[data-desktop-menu]').click();
  await page.getByRole('menuitem',{name:'Edit',exact:true}).click();
  await card.getByRole('button',{name:'Record voice',exact:true}).click();
  await card.locator('.capture-live-words').filter({hasText:words}).waitFor();
  await card.getByRole('button',{name:'Finish recording',exact:true}).click();
  const draft=card.locator('.capture-audio-draft:visible [contenteditable="plaintext-only"]');
  await draft.filter({hasText:finalWords}).waitFor();
  const edited='Synthetic corrected attachment.';
  await draft.fill(edited);
  await card.locator('[data-inline-save]').click();
  await card.locator('.voice-transcript').filter({hasText:edited}).waitFor();
  const saved=app.store.getRecord(user.id,record.id).record;
  assert.equal(saved.text,record.text);
  assert.equal(saved.meta.transcript.text,edited);
  assert.equal(saved.meta.transcript.edited,true);
  assert.equal(saved.meta.transcript.original_asset_id,saved.assets[0].id);
});

test('Chinese dictation grows, respects scrollback, and saves once without showing the draft editor',async t=>{
  const sentence='今天沿着 河边散步，走过了 一座小桥。';
  const story=sentence+'桥的另一头有家很小的咖啡店，门口只摆了两把椅子。昨天路过的时候我还以为它没开，今天 才发现门是朝里面推的。'
    +'店里放着一台老唱机，老板正在擦一张黑胶唱片。我问他能不能放一首，他指了指旁边的纸箱，说喜欢哪张就自己挑，放完记得放回去。'
    +'我挑了张封面上有一只蓝色小鸟的。等到整张唱片放完，外面的雨也停了，我才想起来，原来我只是进来借把伞的。';
  let speech=sentence;
  const {page,origin,app,user}=await fixture(t,{recognize:()=>speech});
  await page.goto(origin);
  await page.locator('[data-capture-voice]').click();
  const live=page.locator('.capture-speech-words:visible');
  await live.filter({hasText:'沿着河边'}).waitFor();
  const height=async()=> (await live.boundingBox()).height;
  const initial=await height();
  speech=story+'路过 Blue Bottle Coffee。';
  await live.filter({hasText:'Blue Bottle Coffee'}).waitFor();
  const settle=()=>live.evaluate(el=>Promise.all(el.getAnimations().map(anim=>anim.finished.catch(()=>{}))).then(()=>{}));
  await settle();
  assert.ok(await height()>initial+40);
  assert.match(await live.innerText(),/。\n\n/);
  await capture(page,'notes-growing');
  speech+=sentence.repeat(28)+'第一处。';
  await live.filter({hasText:'第一处'}).waitFor();
  await settle();
  const gap=()=>live.evaluate(el=>el.scrollHeight-el.clientHeight-el.scrollTop);
  assert.ok(await gap()<2);
  // A new caption may arrive between scrolling back and the next scroll event.
  await live.evaluate(el=>{
    el.addEventListener('scroll',event=>event.stopImmediatePropagation(),{capture:true,once:true});
    el.scrollTop=0;
  });
  speech+='第二处。';
  await live.filter({hasText:'第二处'}).waitFor();
  assert.equal(await live.evaluate(el=>el.scrollTop),0);
  await live.evaluate(el=>new Promise(resolve=>{
    el.addEventListener('scroll',()=>resolve(),{once:true});
    el.scrollTop=el.scrollHeight;
  }));
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.setViewportSize({width:390,height:540});
  speech=story+'明天再去看看。';
  await live.filter({hasText:'明天再去看看'}).waitFor();
  assert.equal(await live.evaluate(el=>el.getAnimations().length),0);
  const finish=page.getByRole('button',{name:'Finish recording',exact:true});
  const box=await finish.boundingBox();
  assert.ok(await gap()<2);
  assert.ok(box.y+box.height<=540);
  await capture(page,'notes-narrow');
  await page.evaluate(()=>{
    window.sawReview=false;
    new MutationObserver(()=>{
      if(document.querySelector('#captureForm .capture-audio-draft'))window.sawReview=true;
    }).observe(document.querySelector('#captureForm'),{childList:true,subtree:true});
  });
  await finish.click();
  const card=page.locator('#saved-notes [data-record]:not([data-local-pending])').filter({hasText:'沿着河边'});
  await card.waitFor();
  assert.equal(await page.evaluate(()=>window.sawReview),false);
  const saved=app.store.getRecord(user.id,await card.getAttribute('data-record')).record;
  assert.equal(saved.text,speech);
  assert.equal(saved.meta.transcript.text,speech);
  // The audio attachment has a separate, asynchronously updated waveform status paragraph.
  const textParagraphs=card.locator('.record-body > p');
  assert.ok(await textParagraphs.count()>1);
  await page.setViewportSize({width:1160,height:800});
  if(process.env.TORMIE_FFMPEG_PATH)await card.locator('[data-waveform=complete]').waitFor();
  await capture(page,'notes-paragraphs');
  const paragraphs=await textParagraphs.allTextContents();
  const search=page.getByRole('searchbox',{name:'Search Notes'});
  const found=page.waitForResponse(res=>new URL(res.url()).searchParams.get('q')==='黑胶唱片');
  await search.fill('黑胶唱片');
  await found;
  await page.waitForFunction(()=>CSS.highlights.get('tormie-notes-search')?.size>0);
  assert.deepEqual(await textParagraphs.allTextContents(),paragraphs);
  await capture(page,'notes-search');
  await card.locator('[data-desktop-menu]').click();
  await page.getByRole('menuitem',{name:'Edit',exact:true}).click();
  const editor=card.locator('[data-inline-writing] [contenteditable=true]:visible,[data-inline-writing] textarea:not([readonly]):visible').first();
  assert.match(await editor.evaluate(x=>x.value??x.innerText),/沿着河边[\s\S]*。\n+/);
  await capture(page,'notes-edit');
  await card.locator('[data-inline-save]').click();
  await editor.waitFor({state:'hidden'});
  assert.equal(app.store.getRecord(user.id,saved.id).record.version,1);
});

test('only automatic speech is reflowed and manual line breaks survive',async()=>{
  const {spokenParagraphs,readableNoteText}=await import('../../apps/web/record-text-layer.mjs');
  const raw='这里 有 一段， 里面有 New York 和 42 个例子。\n下一行。';
  const clean='这里有一段，里面有 New York 和 42 个例子。\n下一行。';
  assert.equal(spokenParagraphs(raw),clean);
  assert.equal(spokenParagraphs(raw,{edited:true}),raw);
  assert.equal(spokenParagraphs(raw,{provider:'user-edited'}),raw);
  assert.equal(readableNoteText({text:raw,meta:{text_layer:'original_text'}}),raw);
  assert.equal(readableNoteText({text:raw,meta:{text_layer:'derived_transcript',transcript:{derived:true}}}),clean);
  assert.match(spokenParagraphs('一段很长的合成口述，'.repeat(24)),/，\n\n/);
});

test('failed local recording retention restores a reviewable take without an upload',async t=>{
  const {page,origin}=await fixture(t);
  const posts=[];
  page.on('request',req=>{
    if(req.method()==='POST'&&/\/(assets|records)$/.test(new URL(req.url()).pathname))posts.push(req.url());
  });
  await page.goto(origin);
  await page.locator('[data-capture-voice]').click();
  await page.locator('.capture-speech-words').filter({hasText:words}).waitFor();
  await page.evaluate(()=>{
    const put=IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put=function(value,key){
      if(this.name==='drafts' && value?.attachments?.length)throw new DOMException('Synthetic full disk','QuotaExceededError');
      return put.apply(this,arguments);
    };
  });
  await page.getByRole('button',{name:'Finish recording',exact:true}).click();
  await page.locator('#captureForm .capture-audio-draft:visible').filter({hasText:finalWords}).waitFor();
  assert.equal(await page.locator('#captureForm .capture-audio-draft audio').count(),1);
  assert.equal(await page.locator('#saved-notes [data-record]').count(),0);
  assert.deepEqual(posts,[]);
});
