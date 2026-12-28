'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createServer}=require('node:http');
const {readFile,mkdtemp,rm,mkdir}=require('node:fs/promises');
const {join,resolve}=require('node:path');
const {tmpdir}=require('node:os');
const {chromium,webkit}=require('playwright');

async function fixture(t,{real=false,voiceProvider=null}={}) {
 let app,directory;
 if(real){const [{createApplication},{configuration}]=await Promise.all([import('../../server/http.mjs'),import('../../server/config.mjs')]);directory=await mkdtemp(join(tmpdir(),'tormie-record-account-'));app=createApplication({config:configuration({TORMIE_DATA_DIR:directory,TORMIE_AI_PROVIDER:'none',...(voiceProvider?{TORMIE_TRANSCRIPTION_PROVIDER:'doubao',DOUBAO_ASR_APP_ID:'synthetic',DOUBAO_ASR_ACCESS_TOKEN:'synthetic'}:{})}),...(voiceProvider?{fetchImpl:voiceProvider}:{})});}
 const server=createServer(async(req,res)=>{
  if(req.url.startsWith('/api/v1/')&&app)return app.handle(req,res);
  if(req.url==='/')return res.writeHead(200,{'Content-Type':'text/html'}).end('<!doctype html><html lang="en"><title>Synthetic record and account proof</title><link rel="stylesheet" href="/account-records.css"><link rel="stylesheet" href="/account-settings.css"><main id="records"></main><aside id="settings"></aside></html>');
  try{const bytes=await readFile(join(__dirname,'../../apps/web',new URL(req.url,'http://localhost').pathname));res.writeHead(200,{'Content-Type':req.url.endsWith('.css')?'text/css':'text/javascript'}).end(bytes);}catch{res.writeHead(404).end();}
 });await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const origin=`http://127.0.0.1:${server.address().port}`;
 const browser=await (process.env.TORMIE_TEST_BROWSER==='webkit'?webkit:chromium).launch({headless:true});
 const context=await browser.newContext({viewport:{width:1100,height:900},serviceWorkers:'block'});const page=await context.newPage();page.setDefaultTimeout(5000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
 t.after(async()=>{await browser.close();await new Promise(r=>server.close(r));if(app)await app.close();if(directory)await rm(directory,{recursive:true,force:true});assert.deepEqual(errors,[]);});
 let user;
 if(real){const result=await context.request.post(origin+'/api/v1/auth/email/register',{data:{email:'synthetic-records@example.invalid',password:'synthetic-password',client:'web'}});assert.equal(result.status(),201);user=(await result.json()).user;}
 await page.goto(origin);
 const setup=async()=>page.evaluate(async({real,user})=>{
  const [{createAccountRecords},{createAccountSettings},{WorkspaceDrafts}]=await Promise.all([import('/account-records.mjs'),import('/account-settings.mjs'),import('/workspace-drafts.mjs')]);
  window.identity={origin:location.origin,userId:user?.id||'10000000-0000-4000-8000-000000000001',generation:1};
  window.id='40000000-0000-4000-8000-000000000001';window.assetID='50000000-0000-4000-8000-000000000001';
  window.calls=[];window.references=[];window.shares=[];window.changed=0;window.nativeSchedules=[];window.nativeCancels=[];window.links=[];window.navigations=[];
  window.versions=[1,2,3].map(version=>({id,version,text:`Synthetic original version ${version}`,kind:'audio',captured_at:'2026-11-10T04:00:00.000Z',tags:['#work/project'],assets:[{id:assetID,filename:'synthetic.wav',mime_type:'audio/wav'}],meta:{source:'flomo',source_id:'synthetic-source',original_html:'<p>Inert original</p><img src="https://example.invalid/tracker" onerror="window.unsafe=true">'}}));
  window.request=async(path,options={})=>{
   calls.push({path,options:structuredClone(options)});
   if(window.gatePath&&path.startsWith(gatePath))await window.gate;
   if(real){const response=await fetch('/api/v1'+path,{method:options.method||'GET',credentials:'same-origin',headers:{'Content-Type':'application/json','Idempotency-Key':options.idempotencyKey||'synthetic-read','X-Tormie-User-ID':options.expectedUserID||identity.userId},body:options.body?JSON.stringify(options.body):undefined});const body=options.responseType==='blob'?await response.blob():await response.json();if(!response.ok)throw Object.assign(new Error(body.error?.message),{status:response.status,code:body.error?.code});return body;}
   if(options.method==='PATCH'){if(window.conflict)throw Object.assign(new Error('Synthetic version conflict'),{status:409});if(window.failSave)throw new Error('Synthetic offline');versions.push({...versions.at(-1),text:options.body.text,version:versions.at(-1).version+1});return {record:versions.at(-1)};}
   if(path.endsWith('/transcript')){if(window.failTranscript)throw new Error('Synthetic lost acknowledgement');const saved={...versions.find(record=>record.version===options.body.expected_version),text:'Synthetic derived transcript',version:options.body.expected_version+1};if(!versions.some(record=>record.version===saved.version))versions.push(saved);versions.sort((a,b)=>a.version-b.version);return {record:saved};}
   if(path.startsWith('/assets/'))return new Blob(['synthetic original bytes'],{type:'audio/wav'});
   if(path.startsWith('/records/'))return {record:versions.at(-1),versions};
   if(path==='/tags')return {tags:[{path:'#work',name:'work',count:2},{path:'#work/project',name:'project',count:1}]};
   if(path.startsWith('/records?'))return {records:[versions[0]],tag_scope:'#work',next_cursor:window.nextCursor||null,total:2};
   if(path==='/config')return {auth:{providers:{email:true,google:true,apple:true},identity_linking:true,native_identity_linking:true}};
   if(path==='/auth/session')return {user:{id:identity.userId,email:'synthetic@example.invalid',email_verified:true,providers:['email']},session:{expires_at:'2027-12-10T00:00:00.000Z',realm:location.origin}};
   if(path==='/auth/email/password')return {user:{id:identity.userId,email:'synthetic@example.invalid',email_verified:true,providers:['email']}};
   if(path==='/onboarding')return {onboarding:{version:1,status:'active',step:'welcome',...(options.method==='PUT'?{version:2}:{} )}};
   throw new Error('Unexpected synthetic request: '+path);
  };
  window.drafts=new WorkspaceDrafts({getIdentity:()=>identity});
  window.makeRecords=(native=false,assetURL)=>window.records=createAccountRecords({root:document.querySelector('#records'),request,assetURL,getIdentity:()=>identity,drafts,capabilities:window.recordCapabilities,sharing:{shareNote:(...args)=>shares.push(args)},onReference:ref=>references.push(ref),onChanged:()=>changed++,scheduleReminder:native?async value=>nativeSchedules.push(value):undefined,cancelReminder:native?async value=>nativeCancels.push(value):undefined});
  window.settings=createAccountSettings({root:document.querySelector('#settings'),request,getIdentity:()=>identity,drafts,linkProvider:async(provider,context)=>{links.push({provider,context});if(window.linkGate)await linkGate;},onNavigate:value=>navigations.push(value)});
  makeRecords();
 },{real,user});await setup();return {app,page,context,origin,user,setup};
}

test('inspector fetches authoritative full versions, keeps exact cited version and inert imported HTML',async t=>{
 const {page}=await fixture(t);const remote=[];page.on('request',r=>{if(r.url().includes('example.invalid'))remote.push(r.url());});
 await page.evaluate(()=>records.open({source:{record_id:id,version:1,quote:'Cited excerpt'}}));
 assert.equal(await page.locator('[data-record-text]').textContent(),'Synthetic original version 1');
 assert.equal(await page.getByRole('combobox',{name:'Saved version'}).locator('option').count(),3);
 await page.getByText('Imported original HTML',{exact:true}).click();assert.match(await page.locator('[data-original-html]').textContent(),/<img src=/);assert.equal(await page.evaluate(()=>!!window.unsafe),false);assert.equal(remote.length,0);
 await page.getByRole('button',{name:'Reference in conversation',exact:true}).click();assert.equal(await page.evaluate(()=>references[0].version),1);assert.equal(await page.evaluate(()=>calls.some(c=>c.path==='/messages')),false);
 await page.getByRole('button',{name:'Share note',exact:true}).click();assert.equal(await page.evaluate(()=>shares[0][0].text),'Synthetic original version 1');
 await page.evaluate(()=>records.open({source:{record_id:id,version:99}}));await page.getByText('Version 99 is unavailable.',{exact:false}).waitFor();assert.equal(await page.locator('[data-record-text]').count(),0);
});

test('exact saved transcript timestamps seek a real original without dispatch on open or playing automatically', async t => {
  const { grantSyntheticProcessing } = await import('../helpers/privacy.mjs');
  let providerCalls = 0;
  const wave = Buffer.alloc(44 + 16000 * 2 * 4);
  wave.write('RIFF', 0); wave.writeUInt32LE(wave.length - 8, 4); wave.write('WAVEfmt ', 8);
  wave.writeUInt32LE(16, 16); wave.writeUInt16LE(1, 20); wave.writeUInt16LE(1, 22);
  wave.writeUInt32LE(16000, 24); wave.writeUInt32LE(32000, 28); wave.writeUInt16LE(2, 32); wave.writeUInt16LE(16, 34);
  wave.write('data', 36); wave.writeUInt32LE(wave.length - 44, 40);
  const voiceProvider = async (_url, options) => {
    providerCalls++;
    const body = JSON.parse(options.body);
    assert.equal(body.request.show_utterances, true);
    assert.deepEqual(Buffer.from(body.audio.data, 'base64'), wave);
    return Response.json({ audio_info: { duration: 4000 }, result: {
      text: '第一句。 第二句。', utterances: [
        { text: '第一句。', start_time: 200, end_time: 1000 }, { text: '第二句。', start_time: 1400, end_time: 2350 },
      ],
    } }, { headers: { 'X-Api-Status-Code': '20000000' } });
  };
  const { app, context, page, origin, user } = await fixture(t, { real: true, voiceProvider });
  grantSyntheticProcessing(app, user);
  const headers = key => ({ 'Idempotency-Key': key, 'X-Tormie-User-ID': user.id });
  const upload = await context.request.post(origin + '/api/v1/assets', { data: wave, headers: { 'Content-Type': 'audio/wav', ...headers('timing-browser-audio') } });
  assert.equal(upload.status(), 201);
  const { asset } = await upload.json();
  const create = await context.request.post(origin + '/api/v1/records', { data: { kind: 'audio', text: 'A saved caption.', assets: [asset.id] }, headers: headers('timing-browser-record') });
  assert.equal(create.status(), 201);
  const { record } = await create.json();
  const assetRequests = [];
  page.on('request', request => { if (new URL(request.url()).pathname === '/api/v1/assets/' + asset.id) assetRequests.push(request); });
  await page.evaluate(async record => {
    recordCapabilities = (await request('/config')).capabilities;
    records.dispose();
    makeRecords(false, asset => '/api/v1/assets/' + asset.id + '?owner=' + identity.userId);
    await records.open({ record: { id: record.id } });
  }, record);
  assert.equal(providerCalls, 0);
  assert.equal(assetRequests.length, 0);
  await page.getByRole('button', { name: 'Transcribe with timestamps', exact: true }).click();
  await page.getByText('Transcript timestamps', { exact: true }).waitFor();
  assert.equal(await page.getByRole('combobox', { name: 'Saved version' }).inputValue(), '2');
  await page.getByText('Transcript timestamps', { exact: true }).click();
  assert.equal(assetRequests.length, 0);
  await page.getByRole('button', { name: /0:01.*第二句/ }).click();
  const overlay = page.getByRole('dialog', { name: 'Original file viewer' });
  await overlay.getByText('Original at 0:01.', { exact: true }).waitFor();
  await page.waitForFunction(() => Math.abs(document.querySelector('.ar-media-viewer audio')?.currentTime - 1.4) < 0.01);
  assert.equal(await overlay.locator('audio').evaluate(audio => audio.paused), true);
  assert.equal(await overlay.locator('audio[controls],audio:visible').count(), 0);
  assert.equal(await overlay.locator('.voice-play:visible').count(), 1);
  assert.ok(assetRequests.length >= 1);
  await overlay.getByRole('button', { name: 'Close original' }).click();
  assert.equal(await page.locator('.ar-media-viewer audio').count(), 0);
  const correction = await context.request.patch(origin + '/api/v1/records/' + record.id, { data: { expected_version: 2, transcript_text: 'A corrected transcript.' }, headers: headers('timing-browser-correction') });
  assert.equal(correction.status(), 200);
  await page.evaluate(() => records.refresh());
  assert.equal(await page.getByText('Transcript timestamps', { exact: true }).count(), 0);
  await page.getByRole('combobox', { name: 'Saved version' }).selectOption('2');
  await page.getByText('Transcript timestamps', { exact: true }).click();
  await page.getByRole('button', { name: /0:01.*第二句/ }).waitFor();
  assert.equal(providerCalls, 1);
});

test('an older ordinary transcription receipt leaves a newer timed retry in durable storage', async t => {
  const { page } = await fixture(t);
  await page.evaluate(async () => {
    const baseRequest = request, record = versions.at(-1);
    window.recordCapabilities = { voice_jobs: true, voice_sentence_timing: true };
    window.request = async (path, options = {}) => {
      if (options.method !== 'POST' || !path.endsWith('/transcription')) return baseRequest(path, options);
      await new Promise(resolve => { window.receiveOrdinary = resolve; });
      return { record, job: { id: 'ordinary-receipt', record_id: record.id, expected_version: record.version, asset_ids: [assetID] } };
    };
    records.dispose(); makeRecords(); await records.open({ record: { id } });
  });
  await page.getByRole('button', { name: 'Transcribe audio', exact: true }).click();
  await page.waitForFunction(() => !!window.receiveOrdinary);
  await page.evaluate(async () => {
    await drafts.save('account-record-transcript:' + id, { key: 'newer-timed-key', expected_version: 4, asset_id: assetID, include_timestamps: true });
    receiveOrdinary();
  });
  await page.waitForFunction(() => changed === 1);
  assert.equal(await page.evaluate(async () => (await drafts.read('account-record-transcript:' + id)).key), 'newer-timed-key');
});

test('dirty edit survives failure and reopen; conflict compares latest before explicit rebase',async t=>{
 const {page}=await fixture(t);await page.evaluate(()=>records.open({record:{id}}));await page.getByRole('button',{name:'Edit as new version',exact:true}).click();await page.getByRole('textbox',{name:'New version text'}).fill('Synthetic durable human edit');
 await page.waitForFunction(async()=>!!(await drafts.read('account-record-edit:'+id))?.text);await page.evaluate(()=>window.failSave=true);await page.getByRole('button',{name:'Save new version',exact:true}).click();await page.getByRole('status').filter({hasText:'Synthetic offline'}).waitFor();
 await page.evaluate(async()=>{records.dispose();makeRecords();await records.open({record:{id}});});assert.equal(await page.getByRole('textbox',{name:'New version text'}).inputValue(),'Synthetic durable human edit');
 await page.evaluate(()=>{failSave=false;conflict=true;versions.push({...versions.at(-1),version:4,text:'Synthetic latest remote edit'});});await page.getByRole('button',{name:'Save new version',exact:true}).click();await page.getByRole('region',{name:'Record conflict'}).waitFor();await page.getByText('Synthetic latest remote edit',{exact:true}).waitFor();
 assert.equal(await page.getByRole('button',{name:'Save new version',exact:true}).isDisabled(),true);await page.getByRole('button',{name:'Keep my draft',exact:true}).click();await page.evaluate(()=>conflict=false);await page.getByRole('button',{name:'Save new version',exact:true}).click();await page.waitForFunction(()=>changed===1);assert.equal(await page.evaluate(()=>calls.filter(c=>c.options.method==='PATCH').at(-1).options.body.expected_version),4);
});

test('saved audio retry retains durable request identity through module reopening',async t=>{
 const {page}=await fixture(t);await page.evaluate(async()=>{failTranscript=true;versions.forEach(record=>record.meta.text_layer='derived_transcript');await records.open({record:{id}});});await page.getByRole('button',{name:'Transcribe audio',exact:true}).click();await page.getByRole('status').filter({hasText:'Synthetic lost acknowledgement'}).waitFor();
 await page.evaluate(async()=>{records.dispose();makeRecords();failTranscript=false;versions.push({...versions.at(-1),version:5,text:'Synthetic later written caption',meta:{source:'web'}});await records.open({record:{id}});});await page.getByRole('button',{name:'Transcribe audio',exact:true}).click();await page.waitForFunction(()=>changed===1);
 const attempts=await page.evaluate(()=>calls.filter(c=>c.path.endsWith('/transcript')));assert.equal(attempts.length,2);assert.equal(attempts[0].options.idempotencyKey,attempts[1].options.idempotencyKey);assert.deepEqual(attempts[1].options.body,{expected_version:3});assert.equal(await page.locator('[data-record-text]').textContent(),'Synthetic derived transcript');await page.getByText(/Latest is version 5/).waitFor();
});

test('tag scope search and paging preserve exact tag and do not mutate originals',async t=>{
 const {page}=await fixture(t);await page.evaluate(async()=>{nextCursor='synthetic-cursor';await records.open({tag:'#work'});});await page.getByRole('searchbox',{name:'Search this tag'}).fill('specific');await page.getByRole('button',{name:'Search',exact:true}).click();await page.getByRole('button',{name:'More records',exact:true}).click();
 const urls=await page.evaluate(()=>calls.filter(c=>c.path.startsWith('/records?')).map(c=>c.path));assert.ok(urls.some(x=>new URL(x,locationOrigin()).searchParams.get('q')==='specific'&&x.includes('cursor=')));await page.getByRole('button',{name:'#work/project (1)',exact:true}).click();await page.waitForFunction(()=>calls.some(c=>c.path.includes('tag=%23work%2Fproject')));assert.equal(await page.evaluate(()=>calls.some(c=>c.options.method)),false);
});
function locationOrigin(){return 'http://synthetic.invalid';}

test('exact source reminders can be changed/cancelled and revoke native callback authority on account switch',async t=>{
 const {page}=await fixture(t);await page.evaluate(async()=>{records.dispose();makeRecords(true);await records.open({source:{record_id:id,version:1}});});await page.getByLabel('Reminder time',{exact:true}).fill('2030-11-10T10:00');await page.getByRole('button',{name:'Save reminder',exact:true}).click();await page.waitForFunction(()=>nativeSchedules.length===1);const value=await page.evaluate(()=>nativeSchedules[0]);assert.equal(value.source.version,1);assert.equal(value.body,'You have a saved reminder.');
 await page.getByRole('button',{name:'Change reminder',exact:true}).click();await page.getByLabel('Reminder time',{exact:true}).fill('2030-11-11T10:00');await page.getByRole('button',{name:'Save reminder',exact:true}).click();await page.waitForFunction(()=>nativeSchedules.length===2);await page.getByRole('button',{name:'Cancel reminder',exact:true}).click();await page.waitForFunction(()=>nativeCancels.length>=2);
 await page.getByLabel('Reminder time',{exact:true}).fill('2030-11-12T10:00');await page.getByRole('button',{name:'Save reminder',exact:true}).click();await page.waitForFunction(()=>nativeSchedules.length===3);await page.evaluate(()=>identity={...identity,userId:'10000000-0000-4000-8000-000000000002',generation:2});await page.waitForFunction(()=>nativeCancels.length>=3);assert.equal(await page.locator('[data-record-text]').count(),0);await page.evaluate(async()=>{identity={...identity,userId:'10000000-0000-4000-8000-000000000001',generation:3};await records.open({source:{record_id:id,version:1}});});await page.waitForFunction(()=>nativeSchedules.length===4);assert.equal(await page.evaluate(()=>nativeSchedules[2].isCurrent()),false);assert.equal(await page.evaluate(()=>nativeSchedules[3].identity.generation),3);
});

test('browser reminder states its foreground limit and due restoration invokes no provider',async t=>{
 const {page}=await fixture(t);await page.evaluate(async()=>{await drafts.save('account-record-reminders',[{id:'synthetic-reminder',at:'2020-01-01T00:00:00.000Z',source:{record_id:id,version:1},state:'scheduled'}]);await records.open({record:{id}});});await page.getByText('Reminder due',{exact:true}).waitFor();await page.getByText(/only while this tab remains open/).waitFor();assert.equal(await page.evaluate(()=>calls.some(c=>c.path.endsWith('/transcript')||c.path==='/messages'||c.path==='/agent/run')),false);
});

test('source and account async completions cannot expose old owner after a switch',async t=>{
 const {page}=await fixture(t);await page.evaluate(()=>{gatePath='/records/';gate=new Promise(r=>window.releaseGate=r);window.pendingOpen=records.open({record:{id}});});await page.waitForFunction(()=>calls.length>0);await page.evaluate(async()=>{identity={...identity,generation:2};releaseGate();await pendingOpen;});assert.equal(await page.locator('[data-record-text]').count(),0);
 await page.evaluate(()=>{gatePath=null;return settings.open({section:'security'});});await page.getByRole('button',{name:'Change password',exact:true}).click();await page.getByLabel('New password',{exact:true}).fill('synthetic-new-password');await page.getByLabel('Confirm password',{exact:true}).fill('synthetic-new-password');await page.evaluate(()=>{gatePath='/auth/email/password';gate=new Promise(r=>window.releaseGate=r);});await page.getByRole('button',{name:'Save password',exact:true}).click();await page.waitForFunction(()=>calls.some(c=>c.path==='/auth/email/password'));await page.evaluate(()=>{identity={...identity,generation:3};releaseGate();});await page.waitForFunction(()=>!document.querySelector('[name=password]'));assert.equal(await page.locator('body').getByText('Password updated.',{exact:true}).count(),0);
 await page.evaluate(async()=>{gatePath=null;linkGate=new Promise(r=>window.releaseLink=r);await settings.open({section:'security'});});await page.getByRole('button',{name:'Link Google',exact:true}).click();await page.waitForFunction(()=>links.length===1);await page.evaluate(()=>{identity={...identity,generation:4};releaseLink();});await page.waitForFunction(()=>!document.querySelector('[name=password]'));assert.equal(await page.evaluate(()=>calls.filter(c=>c.path==='/auth/email/password').length),1);assert.equal(await page.evaluate(async()=>JSON.stringify(await drafts.execute('readonly',store=>store.getAll())).includes('synthetic-new-password')),false);
});

test('settings shows verified service identity/session, password and provider controls, and restarts shared onboarding',async t=>{
 const {page}=await fixture(t);await page.evaluate(()=>settings.open());await page.getByText('synthetic@example.invalid',{exact:true}).waitFor();await page.getByText('Verified email',{exact:true}).waitFor();await page.getByRole('button',{name:'Advanced',exact:true}).click();await page.getByText(/2027/).waitFor();await page.getByRole('button',{name:'Security',exact:true}).click();await page.getByRole('button',{name:'Link Google',exact:true}).click();await page.waitForFunction(()=>links.length===1);assert.equal(await page.evaluate(()=>links[0].context.identity.userId),await page.evaluate(()=>identity.userId));await page.getByRole('button',{name:'Account',exact:true}).click();await page.getByText('Guide options',{exact:true}).click();await page.getByRole('button',{name:'Restart getting started',exact:true}).click();await page.waitForFunction(()=>navigations.length===1);const body=await page.evaluate(()=>calls.find(c=>c.path==='/onboarding'&&c.options.method==='PUT').options.body);assert.deepEqual(body,{expected_version:1,restart:true});
 await page.setViewportSize({width:390,height:844});await mkdir(resolve('.local/parity/task-4c'),{recursive:true});await page.screenshot({path:resolve('.local/parity/task-4c/settings-narrow.png')});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
});

test('rendered record edit and tag scope round-trip against temporary real SQLite HTTP service',async t=>{
 const {page,app,user}=await fixture(t,{real:true});const record=app.store.createRecord(user.id,{text:'Synthetic actual original #proof/child',kind:'text'},'synthetic-record-create');app.store.updateRecord(user.id,record.id,{expected_version:1,text:'Synthetic actual second #proof/child'},'synthetic-record-edit');
 await page.evaluate(id=>records.open({source:{record_id:id,version:1}}),record.id);assert.equal(await page.locator('[data-record-text]').textContent(),'Synthetic actual original #proof/child');assert.equal(await page.getByRole('button',{name:'Edit as new version',exact:true}).count(),0);assert.equal(await page.getByRole('textbox',{name:'New version text'}).count(),0);await page.getByRole('combobox',{name:'Saved version'}).selectOption('2');await page.getByRole('button',{name:'Edit as new version',exact:true}).click();await page.getByRole('textbox',{name:'New version text'}).fill('Synthetic actual third #proof/child');await page.getByRole('button',{name:'Save new version',exact:true}).click();await page.waitForFunction(()=>changed===1);const saved=app.store.getRecord(user.id,record.id);assert.equal(saved.versions.length,3);assert.equal(saved.record.version,3);assert.equal(saved.versions[0].text,'Synthetic actual original #proof/child');
 await page.evaluate(()=>records.open({tag:'#proof'}));await page.getByRole('button',{name:'Inspect version 3',exact:true}).waitFor();assert.equal(app.store.db.prepare('SELECT count(*) AS n FROM runs').get().n,0);
});

test('a version page opens old originals on demand and ignores a late response from a previous selection', async t => {
 const { page, app, user, context, origin } = await fixture(t, { real: true });
 const capabilities = (await (await context.request.get(origin + '/api/v1/config')).json()).capabilities;
 const original = app.store.createRecord(user.id, { text: 'Synthetic first saved wording.' }, 'first');
 for (let version = 2; version <= 103; version++) {
  app.store.updateRecord(user.id, original.id, { expected_version: version - 1, text: `Synthetic wording at version ${version}.` }, `v${version}`);
 }
 const path = '/records/' + original.id;
 await page.evaluate(async ({ id, capabilities }) => {
  window.recordCapabilities = capabilities;
  records.dispose(); makeRecords();
  await records.open({ source: { record_id: id, version: 1 } });
 }, { id: original.id, capabilities });
 await page.getByText(original.text, { exact: true }).waitFor();
 assert.deepEqual(await page.evaluate(path => calls.filter(call => call.path.startsWith(path)).map(call => call.path), path), [path + '/versions', path + '/versions/1']);
 const versions = page.getByLabel('Saved version', { exact: true });
 assert.equal(await versions.locator('option').count(), 101);
 await page.getByRole('button', { name: 'More versions', exact: true }).click();
 await page.waitForFunction(() => document.querySelectorAll('select[aria-label="Saved version"] option').length === 103);

 let release, started;
 const hold = new Promise(resolve => { release = resolve; });
 const received = new Promise(resolve => { started = resolve; });
 t.after(release);
 await page.route('**/api/v1' + path + '/versions/2', async route => { started(); await hold; await route.continue(); });
 await versions.selectOption('2');
 await received;
 await versions.selectOption('3');
 await page.getByText('Synthetic wording at version 3.', { exact: true }).waitFor();
 const oldResponse = page.waitForResponse('**/api/v1' + path + '/versions/2');
 release(); await (await oldResponse).finished();
 await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
 assert.equal(await page.locator('[data-record-text]').textContent(), 'Synthetic wording at version 3.');

 await versions.selectOption('103');
 await page.getByRole('button', { name: 'Edit as new version', exact: true }).click();
 await page.getByRole('textbox', { name: 'New version text' }).fill('Synthetic reviewed version 104.');
 let releaseReceipt, written;
 const waitForReceipt = new Promise(resolve => { releaseReceipt = resolve; });
 const patchWritten = new Promise(resolve => { written = resolve; });
 t.after(releaseReceipt);
 await page.route('**/api/v1' + path, async route => {
  const response = await route.fetch();
  assert.equal(response.status(), 200); written();
  await waitForReceipt; await route.fulfill({ response });
 }, { times: 1 });
 let releaseIndex, requestedIndex;
 const holdIndex = new Promise(resolve => { releaseIndex = resolve; });
 const requestedLatest = new Promise(resolve => { requestedIndex = resolve; });
 t.after(releaseIndex);
 await page.route('**/api/v1' + path + '/versions', async route => { requestedIndex(); await holdIndex; await route.continue(); }, { times: 1 });
 await page.getByRole('button', { name: 'Save new version', exact: true }).click();
 await patchWritten;
 app.store.updateRecord(user.id, original.id, { expected_version: 104, text: 'Synthetic concurrent version 105.' }, 'v105');
 releaseReceipt();
 await page.getByText('New version saved. Previous versions retained.', { exact: true }).waitFor();
 assert.equal(await page.locator('[data-record-text]').textContent(), 'Synthetic reviewed version 104.');
 await requestedLatest;
 const reminder = page.getByLabel('Reminder time', { exact: true });
 await reminder.fill('2027-01-15T12:00');
 releaseIndex();
 await versions.locator('option').filter({ hasText: 'Version 105 · latest' }).waitFor({ state: 'attached' });
 assert.equal(await reminder.inputValue(), '2027-01-15T12:00');
 await versions.selectOption('105');
 await page.locator('[data-record-text]').getByText('Synthetic concurrent version 105.', { exact: true }).waitFor();
 assert.equal(await page.evaluate(path => calls.filter(call => call.path === path && !call.options.method).length, path), 0);
});

test('use latest after a restore conflict keeps the newest source when an older request is still loading', async t => {
 const { page, app, user, context, origin } = await fixture(t, { real: true });
 const capabilities = (await (await context.request.get(origin + '/api/v1/config')).json()).capabilities;
 const original = app.store.createRecord(user.id, { text: 'Synthetic version one.' }, 'original');
 app.store.updateRecord(user.id, original.id, { expected_version: 1, text: 'Synthetic version two.' }, 'edit-2');
 app.store.updateRecord(user.id, original.id, { expected_version: 2, text: 'Synthetic version three.' }, 'edit-3');
 await page.evaluate(async ({ id, capabilities }) => {
  window.recordCapabilities = capabilities;
  records.dispose(); makeRecords(); await records.open({ record: { id, version: 1 } });
 }, { id: original.id, capabilities });
 await page.getByRole('button', { name: 'Review text restoration', exact: true }).click();
 app.store.updateRecord(user.id, original.id, { expected_version: 3, text: 'Synthetic version four.' }, 'edit-4');
 await page.getByRole('button', { name: 'Restore as new version', exact: true }).click();
 const conflict = page.getByRole('region', { name: 'Record conflict' });
 await conflict.getByText('Synthetic version four.', { exact: true }).waitFor();
 let release, requested;
 const hold = new Promise(resolve => { release = resolve; });
 const received = new Promise(resolve => { requested = resolve; });
 t.after(release);
 const routePath = '**/api/v1/records/' + original.id + '/versions/2';
 await page.route(routePath, async route => { requested(); await hold; await route.continue(); });
 await page.getByLabel('Saved version', { exact: true }).selectOption('2');
 await received;
 await conflict.getByRole('button', { name: 'Use latest', exact: true }).click();
 await page.locator('[data-record-text]').getByText('Synthetic version four.', { exact: true }).waitFor();
 const prior = page.waitForResponse(routePath);
 release(); await (await prior).finished();
 await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
 assert.equal(await page.locator('[data-record-text]').textContent(), 'Synthetic version four.');
 assert.equal(await page.getByLabel('Saved version', { exact: true }).inputValue(), '4');
 await page.getByRole('button', { name: 'Reference in conversation', exact: true }).click();
 assert.equal(await page.evaluate(() => references.at(-1).version), 4);
});

test('T-11 the open inspector survives a network gap and a delayed failure without resubmitting audio', async t => {
 const { page } = await fixture(t);
 await page.clock.install();
 await page.evaluate(async () => {
  window.recordCapabilities = { voice_jobs: true };
  const stamp = '2026-12-25T06:12:00Z';
  const active = { id: 'job-b', record_id: id, expected_version: 3, status: 'processing', attempt: 2, updated_at: stamp };
  const current = versions.at(-1);
  current.voice_processing = active;
  window.checks = [];
  const base = request;
  request = async (path, options = {}) => {
   if (!path.endsWith('/transcription')) return base(path, options);
   checks.push(options.method || 'GET');
   if (checks.length === 1) throw new TypeError('Synthetic offline');
   if (checks.length === 2) return { record: { ...current, voice_processing: { ...active, id: 'job-a', attempt: 1, status: 'failed' } } };
   return { record: { ...current, version: 4, text: 'Synthetic clean words', voice_processing: { ...active, status: 'complete' } } };
  };
  records.dispose(); makeRecords(); await records.open({ record: { id } });
 });
 for (const [index, delay] of [2100, 4100, 2100].entries()) {
  await page.clock.fastForward(delay);
  assert.deepEqual(await page.evaluate(() => checks), Array(index + 1).fill('GET'));
  assert.equal(await page.evaluate(() => changed), index < 2 ? 0 : 1);
 }
 assert.equal(await page.locator('[data-record-text]').textContent(), 'Synthetic clean words');
 assert.equal(await page.locator('[data-status]').first().textContent(), '');
 await page.clock.fastForward(60000);
 assert.equal(await page.evaluate(() => checks.length), 3);
});

for(const action of ['focus','close','switch']) test('T-11 a deleted original stops voice progress and rechecks only the same open account on '+action, async t => {
 const { page } = await fixture(t);
 await page.clock.install();
 await page.evaluate(async () => {
  window.recordCapabilities = { voice_jobs: true };
  const original = versions.at(-1);
  original.updated_at = '2026-12-25T06:00:00Z';
  original.voice_processing = {id:'old',status:'processing',expected_version:original.version};
  window.reads = 0;
  window.polls = 0;
  const base = request;
  request = async (path, options = {}) => {
   if (path.endsWith('/transcription')) {
    polls++;
    throw Object.assign(new Error('Synthetic delete'), { status:404, code:'not_found' });
   }
   if (path === '/records/'+id) {
    reads++;
    if (reads > 1) {
     const restored = {...original,updated_at:'2026-12-25T06:01:00Z'};
     delete restored.voice_processing;
     return {record:restored,versions:[]};
    }
   }
   return base(path,options);
  };
  records.dispose(); makeRecords(); await records.open({ record:{id} });
 });
 await page.clock.fastForward(2100);
 assert.equal(await page.locator('[data-record-text]').count(),0);
 assert.match(await page.locator('[data-status]').textContent(),/no longer available/);
 assert.equal(await page.locator('[data-transcribe]').count(),0);
 if (action === 'close') await page.locator('[data-close]').click();
 await page.evaluate(mode => {
  if (mode === 'switch') identity={...identity,generation:identity.generation+1};
  window.dispatchEvent(new Event('focus'));
  window.dispatchEvent(new Event('online'));
 },action);
 if (action === 'focus') {
  await page.locator('[data-record-text]').waitFor();
  assert.ok(await page.locator('[data-transcribe]').first().isEnabled());
 }
 await page.clock.fastForward(15000);
 assert.deepEqual(await page.evaluate(()=>[reads,polls,changed]),action==='focus'?[2,1,1]:[1,1,0]);
});

for (const status of [404,403]) test('T-11 the cached inspector recovers a deletion but never reopens a permission denial '+status, async t => {
 const { page } = await fixture(t);
 await page.evaluate(async code => {
  const original = {...versions.at(-1),voice_processing:{id:'frozen',status:'processing'}};
  window.refetches = 0;
  const read = async () => {
   if (++refetches === 1) throw Object.assign(new Error('Synthetic unavailable'),{status:code,code:code === 404?'not_found':'forbidden'});
   return {record:versions.at(-1),versions};
  };
  records.dispose();
  records=(await import('/account-records.mjs')).createAccountRecords({
   root:document.querySelector('#records'),request:read,getIdentity:()=>identity,drafts,capabilities:{voice_jobs:true},
   readLocalOriginal:async()=>({cached:true,record:original,versions:[]}),
  });
  await records.open({record:{id}});
 },status);
 await page.getByText('This original is no longer available in your account.').waitFor();
 assert.equal(await page.locator('[data-transcribe]').count(),0);
 assert.equal(await page.getByRole('button',{name:'Refresh'}).count(),status===404?1:0);
 await page.evaluate(() => window.dispatchEvent(new Event('focus')));
 if (status===404) await page.locator('[data-record-text]').waitFor();
 assert.equal(await page.evaluate(()=>refetches),status===404?2:1);
});

test('an audio polling jump by more than a page leaves intervening versions reachable', async t => {
 const { page } = await fixture(t);
 await page.clock.install();
 await page.evaluate(async () => {
  window.recordCapabilities = { voice_jobs: true, record_version_pages: true, exact_record_versions: true };
  let advanced = false;
  const original = { ...versions.at(-1), version: 200, text: 'Synthetic audio version 200.', voice_processing: { status: 'queued' } };
  const newest = { ...original, version: 305, text: 'Synthetic audio version 305.', voice_processing: { status: 'complete' } };
  const base = request;
  const numbered = from => Array.from({ length: 100 }, (_, index) => from - index);
  request = async (path, options = {}) => {
   if (!path.startsWith('/records/' + id)) return base(path, options);
   calls.push({ path, options });
   if (path.endsWith('/transcription')) { advanced = true; return { record: newest }; }
   if (path.endsWith('/versions')) {
    const record = advanced ? newest : original;
    return { record, current_version: record.version, versions: numbered(record.version), next_before_version: record.version - 99 };
   }
   const before = Number(new URL(path, location.origin).searchParams.get('before_version'));
   return { current_version: 305, versions: numbered(before - 1), next_before_version: before - 100 };
  };
  records.dispose(); makeRecords(); await records.open({ record: { id } });
 });
 await page.clock.fastForward(2100);
 await page.getByLabel('Saved version', { exact: true }).locator('option').filter({ hasText: 'Version 206' }).waitFor({ state: 'attached' });
 await page.getByRole('button', { name: 'More versions', exact: true }).click();
 await page.getByLabel('Saved version', { exact: true }).locator('option').filter({ hasText: 'Version 205' }).waitFor({ state: 'attached' });
 assert.equal(await page.evaluate(() => calls.filter(call => call.path.includes('before_version=')).at(-1).path.endsWith('before_version=206')), true);
});

test('original media loads only on explicit inspection, uses authenticated Blob and releases viewer on account switch',async t=>{
 const {page}=await fixture(t);await page.evaluate(async()=>{
  const base=request;window.blobExports=[];window.copied=[];
  versions.forEach(record=>{record.kind='image';record.assets=[{id:assetID,filename:'synthetic.png',mime_type:'image/png'}];record.meta.transcript={text:'Synthetic derived words',derived:true,provider:'synthetic'};});
  request=async(path,options={})=>path.startsWith('/assets/')?(calls.push({path,options}),new Blob([Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg=='),c=>c.charCodeAt(0))],{type:'image/png'})):base(path,options);
  records.dispose();records=(await import('/account-records.mjs')).createAccountRecords({root:document.querySelector('#records'),request,getIdentity:()=>identity,drafts,sharing:{copyText:text=>copied.push(text),shareNote:()=>{},exportFile:async data=>blobExports.push({bytes:[...new Uint8Array(await data.blob.arrayBuffer())],filename:data.filename})}});await records.open({source:{record_id:id,version:1}});
 });assert.equal(await page.evaluate(()=>calls.some(c=>c.path.startsWith('/assets/'))),false);assert.equal(await page.locator('[data-derived-transcript]').textContent(),'Synthetic derived words');assert.equal(await page.locator('[data-record-text]').textContent(),'Synthetic original version 1');await page.getByRole('button',{name:'Copy original text',exact:true}).click();assert.equal(await page.evaluate(()=>copied[0]),'Synthetic original version 1');
 await page.getByRole('button',{name:'Inspect synthetic.png',exact:true}).click();await page.getByRole('dialog',{name:'Original file viewer',exact:true}).waitFor();assert.match(await page.locator('.ar-image-stage img').getAttribute('src'),/^blob:/);assert.equal(await page.evaluate(()=>calls.find(c=>c.path.startsWith('/assets/')).options.responseType),'blob');await page.getByRole('slider',{name:'Image zoom',exact:true}).fill('200');await page.getByRole('button',{name:'Close original',exact:true}).click();await page.getByRole('button',{name:'Download original',exact:true}).click();await page.waitForFunction(()=>blobExports.length===1);assert.equal(await page.evaluate(()=>blobExports[0].filename),'synthetic.png');assert.ok(await page.evaluate(()=>blobExports[0].bytes.length>20));
 await page.getByRole('button',{name:'Inspect synthetic.png',exact:true}).click();await page.evaluate(()=>identity={...identity,generation:2});await page.waitForFunction(()=>!document.querySelector('.ar-media-viewer'));
});

test('browser notification permission is explicit and its managed reminder remains exact and generic',async t=>{
 const {page}=await fixture(t);await page.clock.install({time:new Date('2030-11-10T10:00:00')});await page.evaluate(async()=>{window.notifications=[];window.permissionRequests=0;window.Notification=class {static permission='default';static async requestPermission(){permissionRequests++;this.permission='granted';return 'granted';}constructor(title,options){notifications.push({title,...options});}close(){}};await records.open({source:{record_id:id,version:1}});});assert.equal(await page.evaluate(()=>permissionRequests),0);await page.getByLabel('Reminder time',{exact:true}).fill('2030-11-10T10:01');await page.getByRole('button',{name:'Save reminder',exact:true}).click();await page.waitForFunction(()=>permissionRequests===1);await page.clock.fastForward(61000);await page.getByText('Reminder due',{exact:true}).waitFor();assert.deepEqual(await page.evaluate(()=>notifications),[{title:'Tormie reminder',body:'You have a saved reminder.'}]);assert.equal(await page.evaluate(async()=>(await drafts.read('account-record-reminders'))[0].source.version),1);assert.equal(await page.evaluate(()=>calls.some(c=>c.options.method==='POST')),false);
});

test('native provider linking uses native capability and password updates never persist credentials',async t=>{
 const {page}=await fixture(t);await page.evaluate(async()=>{const base=request;request=async(path,options)=>path==='/config'?{auth:{providers:{email:true,google:true},identity_linking:true,native_identity_linking:false}}:base(path,options);settings.dispose();const {createAccountSettings}=await import('/account-settings.mjs');const link=async(...args)=>links.push(args);link.native=true;settings=createAccountSettings({root:document.querySelector('#settings'),request,getIdentity:()=>identity,drafts,linkProvider:link});await settings.open({section:'security'});});assert.equal(await page.getByRole('button',{name:'Link Google',exact:true}).isDisabled(),true);
 await page.getByRole('button',{name:'Change password',exact:true}).click();await page.getByLabel('New password',{exact:true}).fill('synthetic-password-new');await page.getByLabel('Confirm password',{exact:true}).fill('synthetic-password-new');await page.getByRole('button',{name:'Save password',exact:true}).click();await page.getByText('Password updated.',{exact:true}).waitFor();await page.getByRole('button',{name:'Change password',exact:true}).click();assert.equal(await page.getByLabel('New password',{exact:true}).inputValue(),'');assert.equal(await page.evaluate(async()=>JSON.stringify(await drafts.execute('readonly',store=>store.getAll())).includes('synthetic-password-new')),false);
});

test('an edit draft survives page reload, and storage failure blocks dispatch with original words retained',async t=>{
 const {page,setup}=await fixture(t);await page.evaluate(()=>records.open({record:{id}}));await page.getByRole('button',{name:'Edit as new version',exact:true}).click();await page.getByRole('textbox',{name:'New version text'}).fill('Synthetic browser-restart edit');await page.waitForFunction(async()=>(await drafts.read('account-record-edit:'+id))?.text==='Synthetic browser-restart edit');await page.reload();await setup();await page.evaluate(()=>records.open({record:{id}}));assert.equal(await page.getByRole('textbox',{name:'New version text'}).inputValue(),'Synthetic browser-restart edit');await page.evaluate(()=>drafts.forIdentity=()=>({read:key=>drafts.read(key),save:async()=>{throw new Error('Synthetic storage unavailable');},remove:key=>drafts.remove(key)}));await page.evaluate(()=>records.open({record:{id}}));await page.getByRole('textbox',{name:'New version text'}).fill('Synthetic unsaved storage failure');await page.getByRole('button',{name:'Save new version',exact:true}).click();await page.getByRole('status').filter({hasText:'Synthetic storage unavailable'}).waitFor();assert.equal(await page.getByRole('textbox',{name:'New version text'}).inputValue(),'Synthetic unsaved storage failure');assert.equal(await page.evaluate(()=>calls.some(c=>c.options.method==='PATCH')),false);
});

test('settings accepts the service six-character minimum and rejects a shorter submitted password',async t=>{
 const {page,app,user,context,origin}=await fixture(t,{real:true});await page.evaluate(()=>settings.open({section:'security'}));await page.getByRole('button',{name:'Change password',exact:true}).click();await page.getByLabel('New password',{exact:true}).fill('abcde');await page.getByLabel('Confirm password',{exact:true}).fill('abcde');await page.evaluate(()=>{document.querySelector('[data-password-form]').noValidate=true;});await page.getByRole('button',{name:'Save password',exact:true}).click();await page.getByText('Use at least 6 characters for your password.',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>calls.some(c=>c.path==='/auth/email/password')),false);
 await page.evaluate(()=>{document.querySelector('[data-password-form]').noValidate=false;});await page.getByLabel('New password',{exact:true}).fill('abcdef');await page.getByLabel('Confirm password',{exact:true}).fill('abcdef');await page.getByRole('button',{name:'Save password',exact:true}).click();await page.getByText('Password updated.',{exact:true}).waitFor();const login=await context.request.post(origin+'/api/v1/auth/email/login',{data:{email:user.email,password:'abcdef',client:'web'}});assert.equal(login.status(),200);assert.equal((await login.json()).user.id,user.id);assert.equal(app.store.publicUser(user.id).id,user.id);assert.equal(await page.evaluate(async()=>JSON.stringify(await drafts.execute('readonly',store=>store.getAll())).includes('abcdef')),false);
});

test('delayed definitive transcript 409 preserves originals and requires inspect plus a new explicit request after refresh',async t=>{
 const {page}=await fixture(t);await page.evaluate(async()=>{
  versions.forEach(record=>{record.meta.text_layer='derived_transcript';});window.transcriptGate=new Promise(resolve=>window.releaseTranscript=resolve);window.transcriptAttempt=0;const base=request;
  request=async(path,options={})=>{if(!path.endsWith('/transcript'))return base(path,options);calls.push({path,options:structuredClone(options)});transcriptAttempt++;if(transcriptAttempt===1){await transcriptGate;throw Object.assign(new Error('Synthetic definitive version conflict'),{status:409});}const saved={...versions.at(-1),version:options.body.expected_version+1,text:'Synthetic explicitly refreshed transcript'};versions.push(saved);return {record:saved};};records.dispose();makeRecords();await records.open({record:{id}});
 });await page.getByRole('button',{name:'Transcribe audio',exact:true}).click();await page.waitForFunction(()=>transcriptAttempt===1);await page.evaluate(()=>{versions.push({...versions.at(-1),version:4,text:'Synthetic newer transcript on another client'});releaseTranscript();});await page.getByRole('region',{name:'Transcription conflict',exact:true}).waitFor();assert.equal(await page.locator('[data-record-text]').textContent(),'Synthetic original version 3');assert.equal(await page.evaluate(()=>transcriptAttempt),1);assert.equal(await page.getByRole('button',{name:'Transcribe audio',exact:true}).isDisabled(),true);
 await page.evaluate(()=>records.refresh());await page.getByRole('region',{name:'Transcription conflict',exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'Transcribe latest audio',exact:true}).isDisabled(),true);assert.equal(await page.evaluate(()=>transcriptAttempt),1);await page.getByRole('button',{name:'Inspect latest version 4',exact:true}).click();await page.waitForFunction(()=>document.querySelector('[data-record-text]')?.textContent==='Synthetic newer transcript on another client');assert.equal(await page.evaluate(()=>transcriptAttempt),1);await page.getByRole('button',{name:'Transcribe latest audio',exact:true}).click();await page.waitForFunction(()=>changed===1);const attempts=await page.evaluate(()=>calls.filter(c=>c.path.endsWith('/transcript')));assert.equal(attempts[0].options.body.expected_version,3);assert.equal(attempts[1].options.body.expected_version,4);assert.notEqual(attempts[0].options.idempotencyKey,attempts[1].options.idempotencyKey);assert.equal(await page.evaluate(()=>versions[0].text),'Synthetic original version 1');assert.equal(await page.evaluate(()=>versions.at(-1).assets[0].id),await page.evaluate(()=>assetID));
});

test('actual HTTP transcript version conflict offers explicit recovery without automatic provider dispatch',async t=>{
 const {page,app,user,context,origin}=await fixture(t,{real:true});const uploaded=await context.request.post(origin+'/api/v1/assets',{headers:{'X-Tormie-User-ID':user.id,'X-Filename':'synthetic.wav','Content-Type':'audio/wav'},data:Buffer.from('synthetic original audio bytes')});assert.equal(uploaded.status(),201);const asset=(await uploaded.json()).asset;const record=app.store.createRecord(user.id,{kind:'audio',text:'',assets:[asset.id]},'synthetic-conflict-audio');await page.evaluate(id=>records.open({record:{id}}),record.id);
 const remote=app.store.updateRecord(user.id,record.id,{expected_version:1,text:''},'synthetic-other-client-version');assert.equal(remote.version,2);await page.getByRole('button',{name:'Transcribe audio',exact:true}).click();await page.getByRole('region',{name:'Transcription conflict',exact:true}).waitFor();assert.equal(await page.evaluate(()=>calls.filter(c=>c.path.endsWith('/transcript')).length),1);await page.evaluate(()=>records.refresh());await page.getByRole('button',{name:'Inspect latest version 2',exact:true}).click();await page.getByRole('button',{name:'Transcribe latest audio',exact:true}).click();await page.waitForFunction(()=>calls.filter(c=>c.path.endsWith('/transcript')).length===2);const attempts=await page.evaluate(()=>calls.filter(c=>c.path.endsWith('/transcript')));assert.equal(attempts[1].options.body.expected_version,2);assert.notEqual(attempts[0].options.idempotencyKey,attempts[1].options.idempotencyKey);const unchanged=app.store.getRecord(user.id,record.id);assert.equal(unchanged.record.version,2);assert.equal(unchanged.record.assets[0].id,asset.id);assert.equal(unchanged.versions[0].text,'');assert.equal(app.store.db.prepare('SELECT count(*) AS n FROM runs').get().n,0);
});

test('a delayed transcript 409 after account switch cannot fetch or expose its previous owner latest original',async t=>{
 const {page}=await fixture(t);await page.evaluate(async()=>{versions.forEach(record=>record.meta.text_layer='derived_transcript');window.transcriptGate=new Promise(resolve=>window.releaseTranscript=resolve);const base=request;request=async(path,options={})=>{if(!path.endsWith('/transcript'))return base(path,options);calls.push({path,options:structuredClone(options)});await transcriptGate;throw Object.assign(new Error('Synthetic old-owner conflict'),{status:409});};records.dispose();makeRecords();await records.open({record:{id}});});await page.getByRole('button',{name:'Transcribe audio',exact:true}).click();await page.waitForFunction(()=>calls.some(c=>c.path.endsWith('/transcript')));await page.evaluate(()=>{identity={...identity,userId:'10000000-0000-4000-8000-000000000002',generation:2};releaseTranscript();});await page.waitForFunction(()=>!document.querySelector('[data-record-text]'));assert.equal(await page.getByRole('region',{name:'Transcription conflict',exact:true}).count(),0);assert.equal(await page.evaluate(()=>calls.filter(c=>c.path.startsWith('/records/')&&!c.path.endsWith('/transcript')).length),1);
});

test('transcription cannot bypass failed durable storage on a second explicit attempt',async t=>{
 const {page}=await fixture(t);await page.evaluate(async()=>{versions.forEach(record=>record.meta.text_layer='derived_transcript');drafts.forIdentity=()=>({read:key=>drafts.read(key),save:async()=>{throw new Error('Synthetic transcription storage failure');},remove:key=>drafts.remove(key)});await records.open({record:{id}});});for(let attempt=0;attempt<2;attempt++){await page.getByRole('button',{name:'Transcribe audio',exact:true}).click();await page.getByRole('status').filter({hasText:'Synthetic transcription storage failure'}).waitFor();}assert.equal(await page.evaluate(()=>calls.some(c=>c.path.endsWith('/transcript'))),false);
});


test('direct edit restores the durable draft, rejects a stale selected source, and reminder entry focuses its exact source',async t=>{
 const {page}=await fixture(t);
 await page.evaluate(()=>records.open({source:{record_id:id,version:1},edit:true}));
 await page.getByRole('status').filter({hasText:'Reopen the latest version'}).waitFor();
 assert.equal(await page.getByRole('textbox',{name:'New version text'}).count(),0);
 assert.equal(await page.evaluate(async()=>await drafts.read('account-record-edit:'+id)),null);
 await page.evaluate(()=>records.open({source:{record_id:id,version:3},edit:true}));
 assert.equal(await page.getByRole('textbox',{name:'New version text'}).inputValue(),'Synthetic original version 3');
 await page.getByRole('textbox',{name:'New version text'}).fill('Synthetic retained direct edit');
 await page.evaluate(()=>records.open({source:{record_id:id,version:3},edit:true}));
 assert.equal(await page.getByRole('textbox',{name:'New version text'}).inputValue(),'Synthetic retained direct edit');
 await page.evaluate(()=>records.open({source:{record_id:id,version:1},edit:true}));
 assert.equal(await page.getByRole('textbox',{name:'New version text'}).count(),0);
 assert.equal(await page.evaluate(async()=>(await drafts.read('account-record-edit:'+id)).text),'Synthetic retained direct edit');
 await page.evaluate(()=>records.open({source:{record_id:id,version:1},reminder:true}));
 assert.equal(await page.getByLabel('Reminder time',{exact:true}).evaluate(node=>node===document.activeElement),true);
 assert.equal(await page.locator('[data-record-text]').textContent(),'Synthetic original version 1');
 assert.equal(await page.evaluate(()=>calls.some(call=>call.options.method)),false);
});

test('historical wording is reviewed beside the current original and needs a confirmed versioned save', async t => {
 const { page, app, user, context, origin } = await fixture(t, { real: true });
 const config = await context.request.get(origin + '/api/v1/config');
 const capabilities = (await config.json()).capabilities;
 const record = app.store.createRecord(user.id, { text: 'Synthetic early wording.' }, 'original');
 app.store.updateRecord(user.id, record.id, { expected_version: 1, text: 'Synthetic current wording.' }, 'edit');
 const open = async version => page.evaluate(({ id, version, capabilities }) => {
  window.recordCapabilities = capabilities;
  records.dispose(); makeRecords();
  return records.open({ record: { id, version } });
 }, { id: record.id, version, capabilities });

 await open(2);
 await page.getByRole('button', { name: 'Edit as new version', exact: true }).click();
 await page.getByRole('textbox', { name: 'New version text' }).fill('Synthetic retained edit.');
 await open(1);
 assert.equal(await page.getByRole('button', { name: 'Review text restoration', exact: true }).count(), 0);
 assert.equal(await page.getByRole('textbox', { name: 'New version text' }).inputValue(), 'Synthetic retained edit.');
 await page.getByRole('button', { name: 'Discard edit draft', exact: true }).click();
 await page.getByRole('button', { name: 'Review text restoration', exact: true }).click();
 const preview = page.getByRole('form', { name: 'Review text restoration' });
 await preview.getByText('Synthetic early wording.', { exact: true }).waitFor();
 await preview.getByText('Synthetic current wording.', { exact: true }).waitFor();
 assert.equal(app.store.getCurrentRecord(user.id, record.id).version, 2);
 await open(1);
 await preview.getByText('Synthetic early wording.', { exact: true }).waitFor();
 app.store.updateRecord(user.id, record.id, { expected_version: 2, text: 'Synthetic concurrent wording.' }, 'other-device');
 await preview.getByRole('button', { name: 'Restore as new version', exact: true }).click();
 const conflict = page.getByRole('region', { name: 'Record conflict' });
 await conflict.getByText('Synthetic concurrent wording.', { exact: true }).waitFor();
 assert.equal(app.store.getCurrentRecord(user.id, record.id).version, 3);
 await conflict.getByRole('button', { name: 'Keep my draft', exact: true }).click();
 await preview.getByText('Synthetic concurrent wording.', { exact: true }).waitFor();
 await preview.getByRole('button', { name: 'Restore as new version', exact: true }).click();
 await page.getByText('Version 1 text restored as version 4.', { exact: true }).waitFor();
 const history = app.store.getRecord(user.id, record.id);
 assert.deepEqual(history.versions.map(version => version.text), ['Synthetic early wording.', 'Synthetic current wording.', 'Synthetic concurrent wording.', 'Synthetic early wording.']);
 assert.deepEqual(history.record.meta.text_restoration, { from_version: 1, to_version: 4 });
 assert.equal(await page.evaluate(() => calls.filter(call => call.path.endsWith('/text-restoration')).length), 2);
});

test('historical restoration retries a lost acknowledgement and leaves a separately open manual draft intact', async t => {
 const { page, app, user, context, origin } = await fixture(t, { real: true });
 const capabilities = (await (await context.request.get(origin + '/api/v1/config')).json()).capabilities;
 const original = app.store.createRecord(user.id, { text: 'Synthetic first wording.' }, 'first');
 const reviewed = app.store.updateRecord(user.id, original.id, { expected_version: 1, text: 'Synthetic second wording.' }, 'second');
 await page.evaluate(async ({ id, capabilities }) => {
  window.recordCapabilities = capabilities;
  records.dispose(); makeRecords();
  await records.open({ record: { id, version: 1 } });
  const { createAccountRecords } = await import('/account-records.mjs');
  const root = document.body.appendChild(document.createElement('aside')); root.id = 'other-records';
  window.otherRecords = createAccountRecords({ root, request, getIdentity: () => identity, drafts, capabilities });
  await otherRecords.open({ record: { id, version: 2 }, edit: true });
 }, { id: original.id, capabilities });
 await page.locator('#other-records').getByRole('textbox', { name: 'New version text' }).fill('Synthetic separate manual draft.');
 const manualKey = 'account-record-edit:' + original.id;
 await page.waitForFunction(async key => (await drafts.read(key))?.text === 'Synthetic separate manual draft.', manualKey);
 const history = page.locator('#records');
 await history.getByRole('button', { name: 'Review text restoration', exact: true }).click();
 const restoreURL = origin + '/api/v1/records/' + original.id + '/text-restoration';
 await page.route(restoreURL, async route => {
  assert.equal((await route.fetch()).status(), 200);
  await route.abort('failed');
 }, { times: 1 });
 await history.getByRole('button', { name: 'Restore as new version', exact: true }).click();
 await history.getByRole('status').filter({ hasText: /fetch|load/i }).waitFor();
 assert.equal(app.store.getCurrentRecord(user.id, original.id).version, 3);
 assert.equal((await page.evaluate(key => drafts.read(key), manualKey)).text, 'Synthetic separate manual draft.');
 await page.evaluate(async id => {
  records.dispose(); makeRecords(); await records.open({ record: { id, version: 1 } });
 }, original.id);
 await history.getByText('Reviewed version 2', { exact: true }).waitFor();
 // The valid receipt alone is enough to acknowledge the write on replay.
 await page.route(origin + '/api/v1/records/' + original.id, route => route.abort('failed'));
 await history.getByRole('button', { name: 'Retry restoration', exact: true }).click();
 await history.getByText('Version 1 text restored as version 3.', { exact: true }).waitFor();
 const writes = await page.evaluate(() => calls.filter(call => call.path.endsWith('/text-restoration')));
 assert.equal(writes.length, 2);
 assert.equal(writes[0].options.idempotencyKey, writes[1].options.idempotencyKey);
 assert.equal(writes[0].options.body.expected_updated_at, reviewed.updated_at);
 assert.deepEqual(writes[0].options.body, writes[1].options.body);
 assert.equal(app.store.getRecord(user.id, original.id).versions.length, 3);
 assert.equal((await page.evaluate(key => drafts.read(key), manualKey)).text, 'Synthetic separate manual draft.');
});

test('real Account settings opens the shared Connections and Skills destination for the current owner',async t=>{
 const {page,user}=await fixture(t,{real:true});await page.evaluate(()=>settings.open({section:'account'}));
 await page.getByRole('button',{name:'Connections & Skills',exact:true}).click();
 await page.getByRole('dialog',{name:'Connections & Skills',exact:true}).waitFor();await page.getByRole('combobox',{name:'Configure',exact:true}).waitFor();
 assert.equal(await page.getByRole('combobox',{name:'Configure',exact:true}).inputValue(),'workspace');
 assert.equal(await page.evaluate(()=>identity.userId),user.id);
 assert.ok(await page.evaluate(()=>calls.some(call=>call.path==='/capability-library')&&calls.some(call=>call.path==='/workspace-setup')));
});

test('legacy speech inference alone never enables a body-replacing transcription request', async t => {
 const {page} = await fixture(t);
 await page.evaluate(async () => {
   for (const record of versions) record.meta = { source: 'ios', transcript: { derived: true, text: record.text } };
   window.recordCapabilities = { voice_jobs: false };
   records.dispose(); makeRecords(); await records.open({ record: { id } });
 });
 assert.equal(await page.locator('[data-transcribe]:enabled').count(), 0);
 await page.evaluate(async () => {
   window.recordCapabilities = { voice_jobs: true };
   records.dispose(); makeRecords(); await records.open({ record: { id } });
 });
 assert.equal(await page.locator('[data-transcribe]:enabled').count(), 1);
});
