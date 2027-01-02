'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { readFile, mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { chromium, webkit } = require('playwright');
const rootPath = join(__dirname, '../..');

test('note update drafts recover media-only slots without reusing a sibling discussion branch', async () => {
  const { readNoteUpdateDraft } = await import('../../apps/web/account-conversation.mjs');
  const legacy = 'tormie:card:synthetic-card';
  const branch = legacy + ':branch:10000000-0000-4000-8000-000000000001';
  const branchDraft = 'account-note-update:' + branch + ':10000000-0000-4000-8000-000000000002';
  const mediaOnly = 'account-note-update:' + legacy + ':10000000-0000-4000-8000-000000000003';
  const entries = new Map([[branchDraft, { text: 'Synthetic independent branch.' }]]);
  const storage = {
    keys: async prefix => [...entries.keys()].filter(key => key.startsWith(prefix)),
    read: async (key, { project } = {}) => {
      const value = entries.get(key) ?? null;
      return project ? project(value) : value;
    },
  };
  assert.equal(await readNoteUpdateDraft(storage, legacy), null);
  assert.deepEqual(await readNoteUpdateDraft(storage, branch), { key: branchDraft, draft: { text: 'Synthetic independent branch.' } });
  entries.set(mediaOnly + ':media', { attachments: [{ id: 'synthetic-media' }] });
  assert.deepEqual(await readNoteUpdateDraft(storage, legacy), { key: mediaOnly, draft: {} });
});

test('a sole exact reference can start and reopen an isolated note update without sending', async t => {
  const { page, setup } = await fixture(t);
  const open = () => page.evaluate(async () => {
    const { createAccountConversation } = await import('/account-conversation.mjs');
    window.chat = createAccountConversation({ root: document.querySelector('#chat'), drafts, request,
      getIdentity: () => identity, capabilities: { ai: true, note_edit_proposals: true, focused_card_discussions: true } });
    await chat.open();
  });
  await open();
  await page.evaluate(async () => {
    const source = { record_id: ids.record, version: 2, coordinate: 'original_text', quote: 'Exact old original' };
    await chat.reference(source);
    const { WorkspaceDrafts } = await import('/workspace-drafts.mjs');
    const save = WorkspaceDrafts.prototype.save;
    const gate = new Promise(resolve => { window.releaseNoteUpdate = resolve; });
    WorkspaceDrafts.prototype.save = async function (key, value) {
      if (key.startsWith('account-note-update:') && value.noteEditTarget) {
        window.retainingNoteUpdate = true;
        await gate;
      }
      return save.call(this, key, value);
    };
    window.stagingNoteUpdate = chat.draftNoteEdit(source).catch(error => { window.stagingError = error.message; });
  });
  await page.waitForFunction(() => window.retainingNoteUpdate || window.stagingError);
  assert.equal(await page.evaluate(() => window.stagingError), undefined);
  const input = page.getByRole('textbox', { name: 'Message', exact: true });
  await page.getByText('Note update target', { exact: true }).waitFor();
  assert.equal(await input.inputValue(), 'Draft updated wording for this note based on what we just found.');
  assert.equal(await page.evaluate(() => calls.some(call => call.path === '/messages')), false);
  await page.evaluate(async () => { window.releaseNoteUpdate(); await window.stagingNoteUpdate; });

  await page.reload();
  await setup();
  await open();
  assert.equal(await input.inputValue(), 'Draft updated wording for this note based on what we just found.');
  const target = page.locator('.conversation-reference').filter({ hasText: 'Note update target' });
  assert.equal(await target.locator('.sent-source').getAttribute('data-source-version'), '2');
  const retained = await page.evaluate(async () => (await drafts.read('account-conversation:tormie')).references);
  assert.deepEqual(retained.map(({ version, quote }) => [version, quote]), [[2, 'Exact old original']]);
  assert.equal(await page.evaluate(() => calls.some(call => call.path === '/messages')), false);
});

test('note update guards inspect retained media without opening its original bytes', async t => {
  const { page } = await fixture(t);
  const result = await page.evaluate(async () => {
    const { createAccountConversation, readNoteUpdateDraft } = await import('/account-conversation.mjs');
    window.chat = createAccountConversation({ root: document.querySelector('#chat'), drafts, request,
      getIdentity: () => identity, capabilities: { ai: true, note_edit_proposals: true } });
    await chat.open();
    const bytes = new Uint8Array(3 * 1024 * 1024);
    bytes.fill(53);
    const attachment = { ...media(), blob: new Blob([bytes], { type: 'audio/wav' }) };
    const mediaKey = 'account-conversation-media:tormie';
    const branch = 'account-note-update:tormie:' + crypto.randomUUID();
    await drafts.save(mediaKey, { attachments: [attachment] });
    await drafts.save(branch + ':media', { attachments: [attachment] });

    let copiedBytes = 0;
    const arrayBuffer = Blob.prototype.arrayBuffer;
    Blob.prototype.arrayBuffer = function () { copiedBytes += this.size; return arrayBuffer.call(this); };
    let guard, retained;
    try {
      await chat.draftNoteEdit({ record_id: ids.record, version: 2, coordinate: 'original_text', quote: 'Exact source' });
    } catch (error) {
      guard = error.code;
    }
    try { retained = await readNoteUpdateDraft(drafts, 'tormie'); }
    finally { Blob.prototype.arrayBuffer = arrayBuffer; }

    const saved = (await drafts.read(mediaKey)).attachments[0].blob;
    const digest = async value => [...new Uint8Array(await crypto.subtle.digest('SHA-256', value))];
    const sameMedia = JSON.stringify(await digest(await saved.arrayBuffer())) === JSON.stringify(await digest(bytes));
    return { guard, retained: retained?.key === branch, copiedBytes, sameMedia, writes: calls.filter(call => call.path === '/messages').length };
  });
  assert.deepEqual(result, { guard: 'draft_occupied', retained: true, copiedBytes: 0, sameMedia: true, writes: 0 });
});

test('a delayed note draft resume leaves files newly added to the ordinary draft in place', async t => {
  const { page } = await fixture(t);
  await page.evaluate(async () => {
    const [{ createAccountConversation }, { WorkspaceDrafts }] = await Promise.all([
      import('/account-conversation.mjs'), import('/workspace-drafts.mjs'),
    ]);
    const note = 'account-note-update:tormie:10000000-0000-4000-8000-000000000003';
    await drafts.save('account-conversation:tormie', { text: 'Synthetic ordinary words.' });
    await drafts.save(note, { text: 'Synthetic note update words.' });
    const noteMedia = { ...media(), filename: 'Earlier note original.wav', transcriptionKey: crypto.randomUUID() };
    await drafts.save(note + ':media', { attachments: [noteMedia] });
    const read = WorkspaceDrafts.prototype.read;
    const gate = new Promise(resolve => { window.releaseNoteMedia = resolve; });
    WorkspaceDrafts.prototype.read = async function (key, ...options) {
      const value = await read.call(this, key, ...options);
      if (key === note + ':media') { window.noteMediaReading = true; await gate; window.noteMediaResumed = true; }
      return value;
    };
    window.chat = createAccountConversation({ root: document.querySelector('#chat'), drafts, request, getIdentity: () => identity,
      capabilities: { ai: true, note_edit_proposals: true } });
    await chat.open();
  });
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('');
  const resume = page.getByRole('button', { name: 'Resume note update draft', exact: true });
  await resume.click();
  await page.waitForFunction(() => window.noteMediaReading === true);
  await page.getByLabel('Choose original files', { exact: true }).setInputFiles({ name: 'New ordinary original.txt', mimeType: 'text/plain', buffer: Buffer.from('Synthetic new bytes.') });
  await page.waitForFunction(async () => (await drafts.read('account-conversation-media:tormie'))?.attachments?.[0]?.filename === 'New ordinary original.txt');
  await page.evaluate(() => window.releaseNoteMedia());
  await page.waitForFunction(() => window.noteMediaResumed === true);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await resume.count(), 1);
  assert.equal(await page.getByRole('textbox', { name: 'Message', exact: true }).inputValue(), '');
  assert.equal(await page.getByText('New ordinary original.txt', { exact: true }).count(), 1);
  assert.equal(await page.getByText('Earlier note original.wav', { exact: true }).count(), 0);
});

test('a picker original survives a same-blob checkpoint and a browser reload after its old slot is removed', async t => {
  const { page, setup } = await fixture(t);
  const bytes = Buffer.from(Array.from({ length: 65536 }, (_, index) => index % 251));
  const sha256 = buffer => Array.from(new Uint8Array(buffer), byte => byte.toString(16).padStart(2, '0')).join('');
  const expected = sha256(await crypto.subtle.digest('SHA-256', bytes));
  await page.evaluate(() => {
    const picker = document.createElement('input'); picker.type = 'file'; picker.setAttribute('aria-label', 'Synthetic checkpoint original'); document.body.append(picker);
  });
  await page.getByLabel('Synthetic checkpoint original', { exact: true }).setInputFiles({ name: 'synthetic-checkpoint.bin', mimeType: 'application/octet-stream', buffer: bytes });
  await page.evaluate(async () => {
    const original = document.querySelector('input[type="file"]').files[0];
    await drafts.save('synthetic-original-slot', { blob: original });
    const materialized = await drafts.read('synthetic-original-slot');
    await drafts.save('synthetic-checkpoint-slot', { ...materialized, receipt: 'saved' });
    await drafts.remove('synthetic-original-slot');
  });
  await page.reload(); await setup();
  const result = await page.evaluate(async () => {
    const previous = await drafts.read('synthetic-original-slot');
    const checkpoint = await drafts.read('synthetic-checkpoint-slot');
    const digest = await crypto.subtle.digest('SHA-256', await checkpoint.blob.arrayBuffer());
    return { previous, receipt: checkpoint.receipt, size: checkpoint.blob.size,
      hash: Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('') };
  });
  assert.deepEqual(result, { previous: null, receipt: 'saved', size: bytes.length, hash: expected });
});

async function fixture(t) {
  const server = createServer(async (req,res) => {
    if(req.url === '/') return res.writeHead(200,{'Content-Type':'text/html'}).end('<!doctype html><html lang="en"><title>Synthetic shared Conversation</title><link rel="stylesheet" href="/account-conversation.css"><link rel="stylesheet" href="/card-citations.css"><main id="chat"></main></html>');
    if (['/design/assets/tormie/idle.png','/design/assets/tormie/thinking.png'].includes(req.url)) {
      res.writeHead(200, {'Content-Type':'image/png'}).end(await readFile(join(rootPath,req.url.slice(1))));
      return;
    }
    const file = req.url.startsWith('/vendor/') ? join(rootPath, 'node_modules', req.url.slice('/vendor/'.length)) : join(rootPath,'apps/web',req.url.slice(1));
    try { const bytes=await readFile(file); res.writeHead(200, {'Content-Type':req.url.endsWith('.css')?'text/css':'text/javascript'}).end(bytes); } catch { res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  const profile = await mkdtemp(join(tmpdir(),'tormie-conversation-synthetic-'));
  const context = await (process.env.TORMIE_TEST_BROWSER === 'webkit' ? webkit : chromium).launchPersistentContext(profile,{headless:true,hasTouch:t.name.startsWith('compact source preview')});
  const page = await context.newPage();
  t.after(async()=>{await context.close(); await new Promise(resolve=>server.close(resolve)); await rm(profile,{recursive:true,force:true});});
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  const setup = async () => page.evaluate(async () => {
    const {WorkspaceDrafts} = await import('/workspace-drafts.mjs');
    const {WorkspaceDelivery} = await import('/workspace-delivery.mjs');
    const {createAccountConversation} = await import('/account-conversation.mjs');
    window.ids = {owner:'10000000-0000-4000-8000-000000000001',other:'10000000-0000-4000-8000-000000000002',conversation:'20000000-0000-4000-8000-000000000001',message:'30000000-0000-4000-8000-000000000001',record:'40000000-0000-4000-8000-000000000001',asset:'50000000-0000-4000-8000-000000000001',run:'60000000-0000-4000-8000-000000000001'};
    window.identity={origin:location.origin,userId:ids.owner,generation:1};
    window.calls=[];window.events=[];window.shared=[];window.originals=[];window.lost={};window.assetReceipts=new Map();window.conversationIDs=new Map([['tormie',ids.conversation]]);window.previewSignals=[];
    window.syntheticMessages=[{id:ids.message,role:'assistant',text:'**Synthetic** complete words\n\n<script>window.unsafe=true</script>\n\n![private](https://example.invalid/tracker.png)',status:'complete',sources:[{record_id:ids.record,version:2,quote:'Exact old original',purpose:'reference'}],reactions:[{actor:'assistant',emoji:'👍'},{actor:'user',emoji:'❤️'}],memory_sources:[{item_id:'memory-one',text:'Synthetic interpretation',sources:[{record_id:ids.record,version:1,quote:'Old source'}]}]}];
    window.request=async(path,options={})=>{
      const captured={path,key:options.idempotencyKey,body:options.body instanceof Blob ? null : structuredClone(options.body),owner:options.expectedUserID,origin:options.expectedOrigin,generation:options.expectedGeneration,bytes:options.body instanceof Blob?[...new Uint8Array(await options.body.arrayBuffer())]:null};calls.push(captured);
      if(path==='/card-tools/call')previewSignals.push(options.signal);
      if(window.gatePath && path.startsWith(gatePath)) await window.gate;
      if(window.offline) throw new Error('Synthetic offline');
      let result;
      if(path==='/config')result={capabilities:{typed_replies:true}};
      else if(path.startsWith('/assets/')) result=new Blob([new Uint8Array([0,255,17,30])],{type:'audio/wav'});
      else if(path==='/card-tools/call') result={result:window.citationReadResult||{ref:{record_id:options.body.arguments.record_id,version:options.body.arguments.version,coordinate:options.body.arguments.coordinate,source_hash:options.body.arguments.source_hash},text:'Synthetic exact cited text',text_truncated:true}};
      else if(path==='/assets') {const cacheKey=options.headers['X-Content-SHA256']+options.headers['X-Filename'];if(!assetReceipts.has(cacheKey))assetReceipts.set(cacheKey,{id:assetReceipts.size?crypto.randomUUID():ids.asset,sha256:options.headers['X-Content-SHA256'],size_bytes:options.body.size,filename:decodeURIComponent(options.headers['X-Filename']),mime_type:options.body.type});result={asset:assetReceipts.get(cacheKey)};}
      else if(path==='/records') result={record:{...options.body,user_id:ids.owner,version:1}};
      else if(path.endsWith('/feedback')) result={run:{id:ids.run,status:'pending'}};
      else if(path==='/messages') result={message:{...options.body,user_id:ids.owner,role:'user',status:'complete'},run:{id:options.body.request_ai?ids.run:null,status:options.body.request_ai?'pending':'not_requested'}};
      else if(path.includes('/conversation')) {const agent=decodeURIComponent(path.split('/')[2]);if(!conversationIDs.has(agent))conversationIDs.set(agent,crypto.randomUUID());result={conversation:{id:conversationIDs.get(agent)}};}
      else if(path.startsWith('/messages?')) result={conversation_id:new URLSearchParams(path.split('?')[1]).get('conversation_id')||ids.conversation,messages:window.syntheticMessages,runs:window.syntheticRuns||[],next_cursor:window.nextCursor||null};
      else if(path.endsWith('/reaction')) {result={message:{...syntheticMessages[0],reactions:[{actor:'assistant',emoji:'👍'},...(options.body.emoji?[{actor:'user',emoji:options.body.emoji}]:[])]}};syntheticMessages[0]=result.message;}
      else if(path.startsWith('/runs/')) result={run:{id:ids.run,status:window.runStatus||'running',partial_text:window.partial||'Synthetic partial',message_id:ids.message}};
      else result={record:{id:ids.record,text:'Current source',version:3},versions:[{version:2,snapshot:{id:ids.record,text:'Exact old original',version:2}}]};
      const stage = path==='/assets'?'asset':path==='/records'?'record':path==='/messages'?'message':path.endsWith('/feedback')?'feedback':path.endsWith('/reaction')?'reaction':null;
      if(stage && lost[stage]) {lost[stage]--;throw new Error('Synthetic lost acknowledgement');}
      return result;
    };
    window.drafts=new WorkspaceDrafts({getIdentity:()=>identity});
    window.delivery=WorkspaceDelivery({drafts,request,getIdentity:()=>identity,onChange:e=>events.push(e)});
    window.makeChat=(options={})=>{window.chat=createAccountConversation({root:document.querySelector('#chat'),drafts,request,getIdentity:()=>identity,sharing:{shareMessages:(messages,selected)=>shared.push({messages,selected:[...selected]}),exportFile:window.exportOriginal},onOriginal:(...args)=>originals.push(args),onInspect:window.inspectResult,capabilities:()=>({ai:window.chatAI!==false,message_reactions:true,typed_replies:true}),...options});return chat;};
    window.media=()=>({id:crypto.randomUUID(),key:crypto.randomUUID(),filename:'Synthetic original.wav',mime:'audio/wav',blob:new Blob([new Uint8Array([0,255,17,30])],{type:'audio/wav'}),transcript:null});
  });
  await setup();return{page,setup};
}

test('shared chat Enter sends while Shift Enter, IME and held Enter preserve the draft',async t=>{
 const {page}=await fixture(t);await page.evaluate(async()=>{await makeChat().open();});
 const input=page.getByRole('textbox',{name:'Message',exact:true});
 await page.evaluate(()=>{window.chatAI=false;});
 await input.fill('Synthetic first line');await input.press('Shift+Enter');await input.press('x');
 assert.equal(await input.inputValue(),'Synthetic first line\nx');
 await input.evaluate(n=>{
  n.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',repeat:true,bubbles:true,cancelable:true}));
  n.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));
  n.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));
  n.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}));
  n.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));
 });
 assert.equal(await page.evaluate(()=>calls.filter(c=>c.path==='/messages').length),0);
 assert.equal(await input.inputValue(),'Synthetic first line\nx');
 await page.waitForTimeout(60);await input.press('Enter');
 await page.waitForFunction(()=>calls.filter(c=>c.path==='/messages').length===1,{},{timeout:2000});
 assert.equal(await page.evaluate(()=>calls.find(c=>c.path==='/messages').body.text),'Synthetic first line\nx');
 await input.fill('Synthetic compatible shortcut');await input.press('Control+Enter');
 await page.waitForFunction(()=>calls.filter(c=>c.path==='/messages').length===2,{},{timeout:2000});
 assert.equal(await input.inputValue(),'');
});

test('DSH questions retain input across polling and post a choice without granting a tool',async t=>{
 const {page}=await fixture(t);
 await page.evaluate(async()=>{
  const transport=request;
  window.request=async(path,options)=>{
   if(path.endsWith('/answer')){window.answer=options.body;return {accepted:true};}
   if(path.startsWith('/runs/'))return {run:{id:ids.run,status:'running',tool_requests:[],
     goal:{state:'waiting_for_answer',events:[{kind:'review_complete',at:'2026-12-13T00:00:00Z'}]},
     todos:[{content:'Review month',status:'in_progress'}],
     question:{id:'batch',questions:[{id:'month',question:'Which month?',options:['May','June'],multiple:false}]}}};
   return transport(path,options);
  };
  await makeChat({chatPage:true,capabilities:{ai:true,dsh_interactions:true}}).open();
 });
 const input=page.getByRole('textbox',{name:'Message',exact:true});
 await input.fill('Synthetic review');
 await input.press('Enter');
 await page.getByText('Goal · Waiting for your answer').click();
 await page.getByText(/Received review/).waitFor();
 await page.getByText('Plan · 0 of 1 complete').click();
 await page.getByRole('radio',{name:'June'}).check();
 await page.waitForTimeout(700);
 assert.ok(await page.getByText(/Received review/).isVisible());
 assert.ok(await page.locator('details.dsh-plan[open]').isVisible());
 await page.getByRole('button',{name:'Answer',exact:true}).click();
 await page.waitForFunction(()=>window.answer);
 assert.deepEqual(await page.evaluate(()=>window.answer),{id:'batch',answers:[{id:'month',selected:['June']}]});
 assert.equal(await page.evaluate(()=>calls.find(call=>call.path==='/messages').body.dsh_interactive),true);
});

test('Tormie responds to delivery and reply states with one motion-aware character',async t=>{
 const {page}=await fixture(t);
 await page.evaluate(async()=>{
  syntheticMessages=[];
  const transport=request;
  window.request=async(path,options)=>{
   const response=await transport(path,options);
   if(path==='/messages'){
    await new Promise(resolve=>{window.acknowledge=resolve;});
    syntheticMessages.push(response.message);
    return {...response,run:{...response.run,trigger_message_id:response.message.id}};
   }
   if(path.startsWith('/runs/'))return {run:{id:ids.run,status:window.replyPhase||'running',partial_text:window.replyWords||'',message_id:ids.message}};
   return response;
  };
  await makeChat({chatPage:true,capabilities:{ai:true,conversation_run_retry:true}}).open();
 });
 const activity=page.locator('.conversation-reply-activity');
 await activity.waitFor({state:'hidden'});
 const input=page.getByRole('textbox',{name:'Message',exact:true});
 await input.fill('你好，帮我想一个开头');
 assert.deepEqual(await page.evaluate(()=>{
  const avatar=document.querySelector('.conversation-agent-avatar img');
  return [getComputedStyle(avatar).animationName,document.querySelector('.conversation-reply-activity').hidden,
    calls.some(c=>c.path==='/messages')];
 }),['reply-draft-start',true,false]);
 await input.press('Enter');
 await activity.getByText('Sending…',{exact:true}).waitFor();
 await page.waitForFunction(()=>typeof window.acknowledge==='function');
 await page.evaluate(()=>window.acknowledge());
 await activity.getByText('Thinking…',{exact:true}).waitFor();
 const pose=activity.locator('.spirit-head');
 assert.equal(await pose.evaluate(node=>getComputedStyle(node).animationName),'reply-activity-ponder');
 const orbit=activity.locator('.reply-comet');
 assert.equal(await orbit.evaluate(node=>getComputedStyle(node).animationName),'reply-orbit');
 await page.emulateMedia({reducedMotion:'reduce'});
 assert.equal(await pose.evaluate(node=>getComputedStyle(node).animationName),'none');
 assert.equal(await orbit.evaluate(node=>getComputedStyle(node).animationName),'none');
 await page.setViewportSize({width:350,height:640});
 await page.evaluate(()=>{window.replyPhase='waiting_for_agent';});
 await activity.getByText('Waiting for agent…',{exact:true}).waitFor();
 assert.equal(await activity.getByRole('button').count(),0);
 if(process.env.TORMIE_UI_EVIDENCE_DIR)await activity.screenshot({path:join(process.env.TORMIE_UI_EVIDENCE_DIR,'waiting-'+(process.env.TORMIE_TEST_BROWSER||'chromium')+'.png')});
 await page.evaluate(()=>{window.replyPhase='running';window.replyWords='Synthetic first words';});
 await activity.getByText('Replying…',{exact:true}).waitFor();
 await page.evaluate(()=>{window.replyPhase='awaiting_approval';});
 await page.getByText('Waiting for explicit tool approval',{exact:true}).waitFor();
 await activity.waitFor({state:'hidden'});
 await page.evaluate(()=>{
  syntheticMessages.push({id:ids.message,role:'assistant',text:'Synthetic finished reply',status:'complete'});
  window.replyPhase='complete';
 });
 await page.getByText('Synthetic finished reply',{exact:true}).waitFor();
 await activity.waitFor({state:'hidden'});
});

test('live reply ink follows rendered additions once, including the final receipt', async t => {
  const {page}=await fixture(t);
  await page.evaluate(async()=>{
    const prompt={id:crypto.randomUUID(),role:'user',text:'Write a short poem.'};
    syntheticMessages=[{id:crypto.randomUUID(),role:'assistant',text:'An earlier reply.'},prompt];
    window.live={id:ids.run,conversation_id:ids.conversation,kind:'conversation',trigger_message_id:prompt.id,status:'running'};
    window.syntheticRuns=[live];
    const transport=request;
    window.request=async(path,options)=>path.startsWith('/runs/')?{run:structuredClone(live)}:transport(path,options);
    window.ink=[];
    new MutationObserver(records=>{
      for(const {addedNodes} of records)for(const node of addedNodes){
        if(node.nodeType!==1 || !node.isConnected)continue;
        const marks=[...node.querySelectorAll('.reply-ink')];
        if(marks.length)ink.push({words:marks.map(el=>el.textContent),delays:marks.map(el=>parseFloat(el.style.animationDelay)),
          animation:getComputedStyle(marks[0]).animationName});
      }
    }).observe(document.querySelector('#chat'),{childList:true,subtree:true});
    await makeChat({chatPage:true}).open();
    live.partial_text='**初雪**，Tormie 👩🏽‍🎨';
  });
  await page.waitForFunction(()=>ink.length);
  const first=await page.evaluate(()=>ink[0]);
  assert.deepEqual(first.words,['初','雪','，','Tormie ','👩🏽‍🎨']);
  assert.equal(first.animation,'reply-ink-arrive');
  assert.ok(first.delays[3]-first.delays[2]>first.delays[1]-first.delays[0]);
  const partial=page.locator('.partial-reply .message-body');
  await partial.locator('.reply-ink').first().waitFor({state:'detached'});
  assert.equal(await partial.textContent(),'初雪，Tormie 👩🏽‍🎨');
  const origin=locator=>locator.evaluate(el=>{
    const {x,y}=el.getBoundingClientRect(), first=el.querySelector('strong').getBoundingClientRect();
    return [first.x-x,first.y-y];
  });
  const start=await origin(partial);
  await page.evaluate(()=>{live.partial_text+='。  \n路灯亮了，';});
  await page.waitForFunction(()=>ink.length>=2);
  assert.equal(await page.evaluate(()=>ink[1].words.join('')),'。\n路灯亮了，');
  await partial.locator('.reply-ink').first().waitFor({state:'detached'});
  assert.deepEqual(await origin(partial),start);
  await page.evaluate(()=>{
    live.status='complete';live.message_id=ids.message;
    syntheticMessages.push({id:ids.message,role:'assistant',text:live.partial_text+'雪落在车筐里。',status:'complete'});
  });
  await page.waitForFunction(()=>ink.length>=3);
  const answer=page.locator('[data-message-id="30000000-0000-4000-8000-000000000001"] .message-body');
  assert.equal(await page.evaluate(()=>ink[2].words.join('')),'雪落在车筐里。');
  await answer.dispatchEvent('pointerdown');
  assert.equal(await answer.locator('.reply-ink').count(),0);
  assert.equal(await answer.locator('strong').textContent(),'初雪');
  assert.deepEqual(await origin(answer),start);
  assert.equal(await answer.locator('br').count(),1);
  assert.equal(await answer.textContent(),'初雪，Tormie 👩🏽‍🎨。\n路灯亮了，雪落在车筐里。');
  await page.evaluate(()=>chat.refresh());
  assert.equal(await page.evaluate(()=>ink.length),3);
});

test('reply ink skips history, rewrites, controls, code and reduced motion',async t=>{
  const {page}=await fixture(t);
  const exercise=()=>page.evaluate(async()=>{
    const {revealReply}=await import('/reply-ink.mjs');
    const body=document.createElement('div');
    document.body.append(body);
    function show(html,previous){
      body.innerHTML=html;
      const state=revealReply(body,previous,true);
      return [state,body.querySelectorAll('.reply-ink').length];
    }
    const [old,count]=show('already on screen');
    const [,rewrite]=show('a correction',old);
    const [,code]=show('already on screen<pre><code>abc</code></pre>',old);
    const [,control]=show('already on screen<button>Approve</button>',old);
    const [next,normal]=show('already on screen。再写一句。',old);
    const [saved]=show('already on screen。再写一句。',next);
    const [long]=show('already on screen'+'星光'.repeat(250),old);
    body.remove();
    return {count,rewrite,code,control,normal,continuous:next.beats[0]?.at===saved.beats[0]?.at,
      bounded:long.beats.length<=48 && (!long.beats.length || long.beats.at(-1).at-long.beats[0].at<=160)};
  });
  const result={count:0,rewrite:0,code:0,control:0,normal:6,continuous:true,bounded:true};
  assert.deepEqual(await exercise(),result);
  await page.emulateMedia({reducedMotion:'reduce'});
  assert.deepEqual(await exercise(),{...result,normal:0});
});

test('stop command bypasses a busy conversation and cancels only the live run',async t=>{
 const {isStopReplyCommand}=await import('../../apps/web/workspace-chat-tools.mjs');
 for(const text of ['停止','请停下！','停止当前任务','stop','/stop','Please stop.'])assert.ok(isStopReplyCommand(text));
 for(const text of ['不要停止','“停止”','stop the music','please do not stop','解释停止这个词'])assert.ok(!isStopReplyCommand(text));
 const {page}=await fixture(t);
 page.setDefaultTimeout(5000);
 await page.evaluate(async()=>{
  const run={id:ids.run,conversation_id:ids.conversation,kind:'conversation',status:'waiting_for_agent'};
  syntheticRuns=[run];
  const transport=request;
  window.request=async(path,options)=>{
   if(path==='/conversation')return {conversation:{id:ids.conversation}};
   if(path==='/runs/'+ids.run)return {run};
   if(path.endsWith('/cancel')){
    window.cancelPath=path;
    await new Promise(resolve=>window.confirmStop=resolve);
    return {run:{...run,status:'cancelled'}};
   }
   return transport(path,options);
  };
  await makeChat({chatPage:true,capabilities:{ai:true,shared_agent_conversation:true,conversation_run_retry:true}}).open();
 });
 const input=page.getByRole('textbox',{name:'Message',exact:true});
 await page.getByText('Waiting for agent…',{exact:true}).first().waitFor();
 await input.fill('不要停止');
 assert.ok(await page.getByRole('button',{name:'Send',exact:true}).isDisabled());
 await input.fill('停止');await input.press('Enter');
 await page.waitForFunction(()=>window.cancelPath==='/runs/'+ids.run+'/cancel');
 await input.fill('A newer draft');
 await page.evaluate(()=>confirmStop());
 const activity=page.locator('.conversation-reply-activity');
 await activity.waitFor({state:'hidden'});
 // The messages fixture still advertises the old waiting snapshot. Read it
 // explicitly instead of depending on the background refresh beating the test.
 await page.evaluate(()=>chat.refresh());
 assert.ok(await activity.isHidden(),'a stale timeline must not resurrect the cancelled reply');
 assert.ok(await page.getByRole('button',{name:'Send',exact:true}).isEnabled());
 assert.equal(await input.inputValue(),'A newer draft');
 assert.equal(await page.evaluate(()=>calls.filter(c=>c.path==='/messages').length),0);
});

test('shared chat keyboard cannot bypass loading or disabled input gates',async t=>{
 const {page}=await fixture(t);
 await page.evaluate(()=>{
  window.gatePath='/messages?';window.gate=new Promise(resolve=>window.releaseLoad=resolve);
  window.opening=makeChat().open();
 });
 await page.waitForFunction(()=>calls.some(c=>c.path.startsWith('/messages?')));
 await page.getByRole('textbox',{name:'Message',exact:true}).evaluate(n=>{n.value='Synthetic retained draft';n.dispatchEvent(new Event('input',{bubbles:true}));n.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',ctrlKey:true,bubbles:true,cancelable:true}));});
 await page.waitForTimeout(50);
 assert.equal(await page.evaluate(()=>calls.filter(c=>c.path==='/messages').length),0);
 await page.evaluate(async()=>{gatePath=null;releaseLoad();await opening;});
 const input=page.getByRole('textbox',{name:'Message',exact:true});
 await input.fill('Synthetic disabled draft');
 await input.evaluate(n=>{n.disabled=true;n.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));n.disabled=false;});
 await page.waitForTimeout(50);
 assert.equal(await page.evaluate(()=>calls.filter(c=>c.path==='/messages').length),0);
 assert.equal(await input.inputValue(),'Synthetic disabled draft');
});

test('shared chat re-enables Enter retry after local draft storage rejects a send',async t=>{
 const {page}=await fixture(t);await page.evaluate(async()=>{await makeChat().open();});
 const input=page.getByRole('textbox',{name:'Message',exact:true});
 await page.evaluate(()=>{window.chatAI=false;});
 await input.fill('Synthetic retryable draft');
 await page.evaluate(async()=>{
  const {WorkspaceDrafts}=await import('/workspace-drafts.mjs');const save=WorkspaceDrafts.prototype.save;
  let reject=true;
  WorkspaceDrafts.prototype.save=function(key,value){if(reject&&value?.prepared){reject=false;return Promise.reject(new Error('Synthetic local storage refusal'));}return save.call(this,key,value);};
 });
 await input.press('Enter');await page.getByText('Synthetic local storage refusal',{exact:true}).waitFor();
 assert.equal(await input.inputValue(),'Synthetic retryable draft');
 assert.equal(await page.evaluate(()=>calls.some(c=>c.path==='/messages')),false);
 assert.equal(await page.getByRole('button',{name:'Send',exact:true}).isEnabled(),true);
 await input.press('Enter');await page.waitForFunction(()=>calls.some(c=>c.path==='/messages'),{},{timeout:2000});
});

test('shared chat accepts a pasted image beside the typed draft without sending until Enter',async t=>{
 const {page}=await fixture(t);await page.evaluate(async()=>{await makeChat().open();});
 const input=page.getByRole('textbox',{name:'Message',exact:true});
 await page.evaluate(()=>{window.chatAI=false;});
 await input.fill('Synthetic image caption');
 await input.evaluate(n=>{
  const transfer=new DataTransfer();transfer.items.add(new File([new Uint8Array([137,80,78,71,0,255])],'Synthetic pasted.png',{type:'image/png'}));
  n.dispatchEvent(new ClipboardEvent('paste',{clipboardData:transfer,bubbles:true,cancelable:true}));
 });
 await page.getByText('Synthetic pasted.png',{exact:true}).waitFor({timeout:2000});
 assert.equal(await input.inputValue(),'Synthetic image caption');
 assert.equal(await page.evaluate(()=>calls.some(c=>c.path==='/assets'||c.path==='/messages')),false);
 await page.waitForFunction(()=>!document.querySelector('button[type="submit"]').disabled);
 await input.press('Enter');await page.waitForFunction(()=>calls.some(c=>c.path==='/messages'),{},{timeout:2000});
 assert.deepEqual(await page.evaluate(()=>calls.find(c=>c.path==='/assets').bytes),[137,80,78,71,0,255]);
 assert.equal(await page.evaluate(()=>calls.find(c=>c.path==='/messages').body.text),'Synthetic image caption');
});

test('Conversation stays contained in both desktop hosts with compact input and deliberate message actions',async t=>{
 const {page}=await fixture(t);
 for(const host of ['mac','web']){
  const hostCSS=await readFile(join(rootPath,host==='mac'?'apps/macos-prototype/web/styles.css':'apps/web/style.css'),'utf8');
  const style=await page.addStyleTag({content:hostCSS});
  await page.addStyleTag({url:'/desktop-workspace.css'});await page.addStyleTag({url:'/account-conversation.css'});await page.addStyleTag({url:'/capture-media.css'});
  await page.evaluate(async()=>{
   window.chat?.dispose?.();document.body.innerHTML='<dialog class="desktop-workspace-dialog" data-workspace-kind="conversation"><header class="desktop-workspace-heading"><strong>Tormie</strong><nav><button>Conversation</button></nav><button>Close</button></header><main class="desktop-workspace-content"><section id="chat"></section></main></dialog>';
   syntheticMessages=Array.from({length:24},(_,i)=>({id:crypto.randomUUID(),role:i%2?'assistant':'user',text:'Synthetic conversation '+i+' · '+('Readable words. '.repeat(i%2?30:3)),sources:[]}));
   document.querySelector('dialog').showModal();await makeChat().open();
  });
  for(const viewport of [{width:1280,height:820},{width:390,height:640}]){
   await page.setViewportSize(viewport);
   const metrics=await page.evaluate(()=>{
    const content=document.querySelector('.desktop-workspace-content'),chat=document.querySelector('#chat'),scroller=document.querySelector('.account-conversation .message-scroller'),form=document.querySelector('.conversation-composer'),input=form.querySelector('textarea');
    return{contentOverflow:content.scrollHeight-content.clientHeight,rootHeight:chat.clientHeight,contentHeight:content.clientHeight,scrolls:scroller.scrollHeight>scroller.clientHeight,inputHeight:input.getBoundingClientRect().height,formBottom:form.getBoundingClientRect().bottom,dialogBottom:document.querySelector('dialog').getBoundingClientRect().bottom,overflow:document.documentElement.scrollWidth>innerWidth};
   });
   assert.ok(metrics.contentOverflow<=1,host+' has no outer conversation scroll');assert.ok(Math.abs(metrics.rootHeight-metrics.contentHeight)<=1,host+' fills the available pane');assert.equal(metrics.scrolls,true);assert.ok(metrics.inputHeight<=70);assert.ok(metrics.formBottom<=metrics.dialogBottom);assert.equal(metrics.overflow,false);
   assert.equal(await page.getByRole('button',{name:'Reply',exact:true}).first().isVisible(),false);
   assert.equal(await page.getByRole('button',{name:'Record voice',exact:true}).isVisible(),false);
  }
  const last=page.locator('.message').last();await last.locator('.conversation-message-menu summary').click();await last.getByRole('button',{name:'Reply',exact:true}).click();await page.getByText(/Reply to Tormie/).waitFor();
  assert.equal(await page.getByRole('textbox',{name:'Message',exact:true}).inputValue(),'');assert.equal(await page.evaluate(()=>calls.some(call=>call.path==='/messages')),false);
  await page.getByLabel('Attachments',{exact:true}).click();assert.equal(await page.getByRole('button',{name:'Record voice',exact:true}).isVisible(),true);
  await style.evaluate(element=>element.remove());
 }
});

test('durable media-only enqueue precedes all network; reload preserves exact original bytes and IDs',async t=>{
 const{page,setup}=await fixture(t);
 const first=await page.evaluate(async()=>{const receipt=await delivery.enqueueMessage({body:{text:'',conversation_id:ids.conversation,request_ai:true},media:[media()]});const item=(await delivery.list())[0];return{receipt,itemID:item.id,mediaID:item.media[0].id,calls:calls.length};});
 assert.equal(first.calls,0);await page.reload();await setup();
 const recovered=await page.evaluate(async()=>{const item=(await delivery.list())[0];return{id:item.id,mediaID:item.media[0].id,bytes:[...new Uint8Array(await item.media[0].blob.arrayBuffer())]};});
 assert.deepEqual(recovered,{id:first.itemID,mediaID:first.mediaID,bytes:[0,255,17,30]});
 await page.evaluate(()=>delivery.flush());
 const sent=await page.evaluate(()=>calls.filter(c=>c.path==='/messages'));
 assert.equal(sent.length,1);assert.equal(sent[0].body.text,'');assert.equal(sent[0].body.request_ai,false);assert.equal(sent[0].body.sources[0].version,1);assert.equal(sent[0].body.sources[0].purpose,'attachment');
});

test('lost asset, record and message acknowledgements reuse original identities and payloads',async t=>{
 const{page}=await fixture(t);
 const result=await page.evaluate(async()=>{lost={asset:1,record:1,message:1};await delivery.enqueueMessage({body:{text:'Synthetic response',conversation_id:ids.conversation,request_ai:false},media:[media()]});for(let i=0;i<4;i++)await delivery.flush();return{calls,remaining:(await delivery.list()).length};});
 assert.equal(result.remaining,0);
 for(const path of ['/assets','/records','/messages']){const attempts=result.calls.filter(c=>c.path===path);assert.equal(attempts.length,2);assert.equal(attempts[0].key,attempts[1].key);assert.deepEqual(attempts[0].body,attempts[1].body);assert.deepEqual(attempts[0].bytes,attempts[1].bytes);assert.ok(attempts[0].owner);assert.ok(attempts[0].origin);assert.equal(attempts[0].generation,1);}
});

test('account switch during original upload retains old owner obligation and stops later requests',async t=>{
 const{page}=await fixture(t);
 const result=await page.evaluate(async()=>{gatePath='/assets';let release;gate=new Promise(r=>release=r);await delivery.enqueueMessage({body:{text:'Synthetic',conversation_id:ids.conversation},media:[media()]});const pending=delivery.flush();while(!calls.length)await new Promise(r=>setTimeout(r,5));identity={...identity,userId:ids.other,generation:2};release();await pending;const other=await delivery.list();identity={...identity,userId:ids.owner,generation:3};const old=await delivery.list();return{paths:calls.map(c=>c.path),other:other.length,old:old.length,bytes:await old[0].media[0].blob.text()};});
 assert.deepEqual(result.paths,['/assets']);assert.equal(result.other,0);assert.equal(result.old,1);assert.ok(result.bytes);
});

test('record failure does not block unrelated notes; failed message preserves message order',async t=>{
 const{page}=await fixture(t);
 const result=await page.evaluate(async()=>{const base=request;window.requestFailure=null;const d=delivery;lost.record=1;await d.enqueueRecord({body:{text:'Synthetic note one'}});await d.enqueueRecord({body:{text:'Synthetic note two'}});await d.flush();const notes=await d.list();lost.message=1;await d.enqueueMessage({body:{text:'Synthetic message one',conversation_id:ids.conversation,request_ai:false}});await d.enqueueMessage({body:{text:'Synthetic message two',conversation_id:ids.conversation,request_ai:false}});await d.flush();return{notes:notes.length,messages:calls.filter(c=>c.path==='/messages').map(c=>c.body.text)};});
 assert.equal(result.notes,1);assert.deepEqual(result.messages,['Synthetic message one']);
});

test('storage rejection never uploads or claims a durable receipt',async t=>{
 const{page}=await fixture(t);
 const result=await page.evaluate(async()=>{const put=IDBObjectStore.prototype.put;IDBObjectStore.prototype.put=function(){throw new DOMException('Synthetic quota','QuotaExceededError');};let code;try{await delivery.enqueueRecord({body:{text:'Synthetic original'},media:[media()]});}catch(e){code=e.code;}IDBObjectStore.prototype.put=put;return{code,calls:calls.length};});
 assert.ok(result.code);assert.equal(result.calls,0);
});

test('rendered safe Markdown retains full text without remote images; source/version paging stays exact',async t=>{
 const{page}=await fixture(t);await page.evaluate(async()=>{nextCursor='synthetic-older';await makeChat().open();});
 assert.equal(await page.locator('.message-body strong').textContent(),'Synthetic');assert.equal(await page.evaluate(()=>!!window.unsafe),false);assert.equal(await page.locator('.message-body img').count(),0);
 await page.getByRole('button',{name:'1 source',exact:true}).first().click();await page.getByRole('button',{name:/version 2/}).first().click();assert.equal(await page.evaluate(()=>originals[0][0].version),2);
 await page.getByRole('button',{name:'Earlier messages',exact:true}).click();assert.ok(await page.evaluate(()=>calls.some(c=>c.path.includes('cursor=synthetic-older'))));
});

test('source groups float without shifting messages and keep attachments behind explicit actions', async t => {
 const {page}=await fixture(t);
 await page.evaluate(async()=>{
  const asset={id:ids.asset,filename:'Synthetic field recording.wav',mime_type:'audio/wav'};
  syntheticMessages[0]={id:ids.message,role:'user',text:'What did I notice on the walk?',sources:[
   {record_id:ids.record,version:2,coordinate:'derived_transcript',quote:'The streets were still quiet when the bakery turned its lights on.\n\nI took the longer path home and stopped by the river. The first thing I noticed was how quickly the light changed.\n\n'+ 'A longer transcript continues here. '.repeat(100),assets:[asset]}
  ]};
  await makeChat({chatPage:true}).open();
 });
 const row=page.locator('[data-message-id]').first(), trigger=row.getByRole('button',{name:'1 source',exact:true});
 const height=(await row.boundingBox()).height;
 await trigger.hover({timeout:2500});
 const panel=page.getByRole('dialog',{name:'Sources',exact:true});
 await panel.getByText('Derived transcript · v2',{exact:true}).waitFor({timeout:2500});
 assert.equal((await row.boundingBox()).height,height);
 assert.ok((await panel.locator('.source-preview-excerpt').textContent()).length<600);
 assert.equal(await page.evaluate(()=>calls.some(c=>c.path.startsWith('/assets/')||c.path==='/card-tools/call')),false);
 await panel.getByRole('button',{name:'Open original Synthetic field recording.wav'}).hover();
 assert.equal(await panel.isVisible(),true);
 if(process.env.TORMIE_UI_EVIDENCE_DIR)await page.screenshot({path:join(process.env.TORMIE_UI_EVIDENCE_DIR,'source-preview-desktop.png'),animations:'disabled'});
 await trigger.focus(); await trigger.press('ArrowDown'); await page.keyboard.press('Escape');
 assert.equal(await panel.count(),0);
 assert.equal(await trigger.evaluate(el=>document.activeElement===el),true);
 await trigger.press('Enter');
 await page.keyboard.press('Tab');
 await panel.waitFor({state:'detached'});
 await trigger.press('Enter');
 await panel.getByRole('button',{name:'Derived transcript · version 2'}).click();
 await page.waitForFunction(()=>originals.length===1);
 const original=await page.evaluate(()=>originals[0][0]);
 assert.equal(original.version,2);assert.equal(original.coordinate,'derived_transcript');
 assert.equal(await page.evaluate(()=>calls.some(c=>c.path==='/messages')),false);
});

test('compact source preview closes on outside tap and retires with its account', async t => {
 const {page}=await fixture(t);
 await page.setViewportSize({width:390,height:700});
 await page.evaluate(()=>makeChat().open());
 const trigger=page.getByRole('button',{name:'Memory evidence',exact:true});
 const panel=page.getByRole('dialog',{name:'Memory evidence',exact:true});
 await trigger.tap();
 await panel.getByText('Synthetic interpretation',{exact:true}).waitFor();
 await panel.getByText('Original · v1',{exact:true}).waitFor();
 const {x,width,y,height}=await panel.boundingBox();
 assert.ok(x>=0&&x+width<=390&&y>=0&&y+height<=700);
 if(process.env.TORMIE_UI_EVIDENCE_DIR)await page.screenshot({path:join(process.env.TORMIE_UI_EVIDENCE_DIR,'source-preview-compact.png'),animations:'disabled'});
 await page.locator('.message-body').first().tap();
 assert.equal(await panel.count(),0);
 await trigger.tap();
 await panel.waitFor();
 await page.evaluate(async()=>{identity={...identity,userId:ids.other,generation:2};syntheticMessages=[];await chat.refresh();});
 assert.equal(await panel.count(),0);
});

test('a fixed source preview closes when its trigger scrolls behind the message pane', async t => {
 const {page}=await fixture(t);
 await page.evaluate(async()=>{
  const tail=Array.from({length:12},(_,i)=>({id:crypto.randomUUID(),role:'user',text:'Synthetic later message '+i}));
  syntheticMessages.push(...tail);
  await makeChat().open();
  const scroller=document.querySelector('.message-scroller');
  scroller.style.height='220px';
  scroller.style.flex='none';
  scroller.scrollTop=0;
 });
 const trigger=page.getByRole('button',{name:'Memory evidence',exact:true});
 await trigger.scrollIntoViewIfNeeded();
 await trigger.click();
 const panel=page.getByRole('dialog',{name:'Memory evidence',exact:true});
 await panel.waitFor();
 const clipped=await trigger.evaluate(button=>{
  const scroller=button.closest('.message-scroller');
  const top=scroller.getBoundingClientRect().top;
  scroller.scrollTop+=button.getBoundingClientRect().bottom-top+12;
  const bottom=button.getBoundingClientRect().bottom;
  return bottom>0&&bottom<top;
 });
 assert.equal(clipped,true);
 await panel.waitFor({state:'detached'});
});

test('inline card citations stay lazy across many links and open the exact source without sending',async t=>{
 const{page}=await fixture(t);
 await page.evaluate(async()=>{
  const source={record_id:ids.record,version:2,coordinate:'derived_transcript',source_hash:'synthetic-v2-hash',captured_at:'2026-11-10T10:00:00Z'};
  syntheticMessages=[{id:ids.message,role:'assistant',text:Array.from({length:30},(_,i)=>`[Card ${i+1}](#tormie-source/${ids.record}/2/derived_transcript)`).join(' · ')+` [Unavailable](#tormie-source/${ids.record}/3/original_text)`,sources:[source]}];
  await makeChat().open();
 });
 const links=page.locator('.message-body a.card-citation');assert.equal(await links.count(),30);
 assert.equal(await page.locator('.message-body a[href*="/3/"]').count(),0);
 assert.equal(await page.evaluate(()=>calls.filter(c=>c.path==='/card-tools/call').length),0);
 await page.getByRole('textbox',{name:'Message',exact:true}).fill('Synthetic unsent draft');
 await links.first().focus();
 const preview=page.getByRole('dialog',{name:'Cited card',exact:true});await preview.getByText('Synthetic exact cited text',{exact:true}).waitFor();
 await preview.getByText('Derived transcript · v2',{exact:true}).waitFor();
 const read=await page.evaluate(()=>calls.find(c=>c.path==='/card-tools/call'));
 const ref={record_id:'40000000-0000-4000-8000-000000000001',version:2,coordinate:'derived_transcript',source_hash:'synthetic-v2-hash'};
 assert.deepEqual(read.body,{name:'tormie_notes_read',arguments:{...ref,offset:0,length:3000},scope:{kind:'selected',refs:[{record_id:ref.record_id,version:ref.version}]}});
 assert.equal(read.owner,'10000000-0000-4000-8000-000000000001');assert.equal(read.generation,1);
 await preview.getByRole('button',{name:'Open cited version',exact:true}).click();
 const original=await page.evaluate(()=>originals[0][0]);assert.equal(original.version,2);assert.equal(original.coordinate,'derived_transcript');assert.equal(original.source_hash,'synthetic-v2-hash');
 assert.equal(await page.getByRole('textbox',{name:'Message',exact:true}).inputValue(),'Synthetic unsent draft');
 assert.equal(await page.evaluate(()=>calls.filter(c=>c.path==='/messages').length),0);
});

test('card preview cancellation and account changes discard late reads',async t=>{
 const{page}=await fixture(t);
 await page.evaluate(async()=>{
  syntheticMessages=[{id:ids.message,role:'assistant',text:`[Saved card](#tormie-source/${ids.record}/2/original_text)`,sources:[{record_id:ids.record,version:2}]}];
  await makeChat().open();gatePath='/card-tools/call';gate=new Promise(resolve=>window.releasePreview=resolve);
 });
 await page.locator('.card-citation').focus();await page.waitForFunction(()=>previewSignals.length===1);
 await page.evaluate(async()=>{identity={...identity,userId:ids.other,generation:2};syntheticMessages=[];await chat.refresh();releasePreview();});
 await page.waitForFunction(()=>previewSignals[0].aborted);
 assert.equal(await page.locator('.card-citation-preview').count(),0);
 assert.equal(await page.getByText('Synthetic exact cited text',{exact:true}).count(),0);
 assert.equal(await page.evaluate(()=>calls.filter(c=>c.path==='/card-tools/call').length),1);
});

test('inline sources admit inspected tool receipts and reject candidates or a mismatched read',async t=>{
 const{page}=await fixture(t);
 await page.evaluate(async()=>{
  const ref={record_id:ids.record,version:2,coordinate:'original_text',source_hash:'synthetic-frozen'};
  syntheticMessages=[{id:ids.message,role:'assistant',text:`[Inspected](#tormie-source/${ids.record}/2/original_text) [Candidate](#tormie-source/${ids.asset}/1/original_text)`,sources:[]}];
  syntheticRuns=[{id:ids.run,status:'complete',message_id:ids.message,tool_requests:[
   {id:'read',connection_id:'tormie-cards',tool:'tormie_notes_read',status:'complete',result:{ref,text:'Synthetic inspected original'}},
   {id:'search',connection_id:'tormie-cards',tool:'tormie_notes_search',status:'complete',result:{items:[{ref:{record_id:ids.asset,version:1},preview:'Synthetic candidate'}]}}
  ]}];
  citationReadResult={ref:{...ref,version:3},text:'Synthetic wrong version'};await makeChat().open();
 });
 assert.equal(await page.locator('.message-body a.card-citation').count(),1);
 await page.locator('.card-citation').focus();await page.locator('.card-citation-preview[data-unavailable=true]').waitFor();
 assert.equal(await page.getByText('Synthetic wrong version',{exact:true}).count(),0);
 assert.equal(await page.evaluate(()=>calls.filter(c=>c.path==='/messages').length),0);
});

test('shared replies honor an authoritative citation catalog while retaining their Sources disclosure',async t=>{
 const{page}=await fixture(t);
 await page.evaluate(async()=>{
  const ref={record_id:ids.record,version:2,coordinate:'original_text',source_hash:'synthetic-candidate'};
  syntheticMessages=[{id:ids.message,role:'assistant',text:`[Candidate only](#tormie-source/${ids.record}/2/original_text)`,sources:[ref],citation_sources:[]}];
  syntheticRuns=[{id:ids.run,status:'complete',message_id:ids.message,tool_requests:[{id:'read',connection_id:'tormie_cards',tool:'tormie_notes_read',status:'complete',result:{ref,text:'Inspected but omitted from the authoritative saved catalog.'}}]}];
  await makeChat().open();
 });
 assert.equal(await page.locator('.message-body a.card-citation').count(),0);
 await page.locator('.message-body .card-citation-unavailable').getByText('Candidate only',{exact:true}).waitFor();
 await page.getByRole('button',{name:'1 source',exact:true}).first().click();await page.getByRole('button',{name:'Original · version 2',exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>calls.filter(c=>c.path==='/card-tools/call'||c.path==='/messages').length),0);
});

test('reply keeps exact visible quote plus typed draft through restart and reference selection never sends',async t=>{
 const{page,setup}=await fixture(t);await page.evaluate(async()=>{syntheticMessages[0].text='Exact 🧠 quote\nSecond line';await makeChat().open();});
 await page.getByRole('textbox',{name:'Message'}).fill('Typed draft remains');await page.locator('.conversation-message-menu summary').first().click();await page.getByRole('button',{name:'Reply',exact:true}).first().click();
 await page.evaluate(()=>chat.reference({record_id:ids.record,version:2,quote:'Exact old original'}));
 await page.waitForFunction(async()=>!!(await drafts.read('account-conversation:tormie'))?.reply);
 assert.equal(await page.evaluate(()=>calls.filter(c=>c.path==='/messages').length),0);
 await page.reload();await setup();await page.evaluate(()=>makeChat().open());
 assert.equal(await page.getByRole('textbox',{name:'Message'}).inputValue(),'Typed draft remains');await page.getByText('Exact 🧠 quote\nSecond line',{exact:true}).waitFor();
 await page.getByRole('button',{name:'Send',exact:true}).click();await page.waitForFunction(()=>calls.some(c=>c.path==='/messages'));
 const body=await page.evaluate(()=>calls.find(c=>c.path==='/messages').body);
 assert.equal(body.text,'Typed draft remains');assert.equal(body.reply_to_message_id,'30000000-0000-4000-8000-000000000001');
 assert.doesNotMatch(JSON.stringify(body),/Exact 🧠 quote/);
});

test('user reactions have explicit actor display and change only the selected message',async t=>{
 const{page}=await fixture(t);await page.evaluate(()=>makeChat().open());
 await page.locator('.conversation-message-menu summary').first().click();await page.getByRole('button',{name:'React',exact:true}).click();await page.getByRole('button',{name:'React 👍',exact:true}).click();
 await page.waitForFunction(()=>calls.some(c=>c.path.endsWith('/reaction')));
 const change=await page.evaluate(()=>calls.find(c=>c.path.endsWith('/reaction')));assert.equal(change.path,'/messages/30000000-0000-4000-8000-000000000001/reaction');assert.deepEqual(change.body,{emoji:'👍'});
 await page.getByText('Tormie reacted 👍',{exact:true}).waitFor();await page.getByText('You reacted 👍',{exact:true}).waitFor();
});

test('multiple selection shares only explicitly selected messages without requesting AI',async t=>{
 const{page}=await fixture(t);await page.evaluate(async()=>{syntheticMessages.push({id:crypto.randomUUID(),role:'user',text:'Unselected synthetic private context',sources:[]});await makeChat().open();});
 await page.locator('.conversation-message-menu summary').first().click();await page.getByRole('checkbox',{name:'Select message by Tormie'}).check();await page.getByRole('button',{name:'Share selected',exact:true}).click();
 const result=await page.evaluate(()=>({shared,posts:calls.filter(c=>c.path==='/messages').length}));assert.equal(result.posts,0);assert.equal(result.shared[0].selected.length,1);assert.equal(result.shared[0].messages.length,1);assert.equal(result.shared[0].messages[0].id,'30000000-0000-4000-8000-000000000001');assert.equal('sources' in result.shared[0].messages[0],false);
});

test('partial reply is visible and late updates cannot repaint another account',async t=>{
 const{page}=await fixture(t);await page.evaluate(()=>makeChat().open());await page.getByRole('textbox',{name:'Message'}).fill('Synthetic requested reply');await page.getByRole('button',{name:'Send',exact:true}).click();
 await page.getByText('Synthetic partial',{exact:true}).waitFor();
 await page.evaluate(async()=>{gatePath='/runs/';let release;gate=new Promise(r=>release=r);window.release=release;await new Promise(r=>setTimeout(r,650));identity={...identity,userId:ids.other,generation:2};partial='Must never paint another account';release();await chat.refresh();});
 assert.equal(await page.getByText('Must never paint another account',{exact:true}).count(),0);assert.equal(await page.getByRole('textbox',{name:'Message'}).inputValue(),'');
});

test('a saved reply replaces its partial while the run endpoint catches up', async t => {
  const { page } = await fixture(t);
  await page.evaluate(async () => {
    syntheticMessages = [];
    window.partial = 'Synthetic reply retained once';
    window.syntheticRuns = [{ id: ids.run, conversation_id: ids.conversation, status: 'running', partial_text: partial }];
    await makeChat().open();
  });
  const answer = page.getByText('Synthetic reply retained once', { exact: true });
  await answer.waitFor();
  await page.evaluate(async () => {
    syntheticMessages = [{ id: ids.message, role: 'assistant', text: partial, status: 'complete', sources: [] }];
    syntheticRuns = [{ id: ids.run, conversation_id: ids.conversation, status: 'complete', message_id: ids.message }];
    window.previousPolls = calls.filter(call => call.path.startsWith('/runs/')).length;
    await chat.refresh();
  });
  assert.equal(await answer.count(), 1);
  await page.waitForFunction(() => calls.filter(call => call.path.startsWith('/runs/')).length > previousPolls + 1);
  assert.equal(await answer.count(), 1);
  assert.equal(await page.locator('.partial-reply').count(), 0);
});

test('request ID and diagnostic log follow the saved answer and the selected tool without copying private content', async t => {
  const {page}=await fixture(t);
  const ids=await page.evaluate(async()=>{
    document.body.dataset.chatPage='';
    window.copies=[];
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async value=>copies.push(value)}});
    const prompt={id:crypto.randomUUID(),role:'user',text:'Synthetic private question'};
    const answer={id:ids.message,role:'assistant',text:'Synthetic private answer'};
    syntheticMessages=[prompt,answer,{id:crypto.randomUUID(),role:'assistant',text:'Earlier service without a receipt'}];
    const search={connection_id:'tormie_cards',tool:'tormie_notes_search',service:'Private service'};
    const failed=crypto.randomUUID();
    window.syntheticRuns=[{id:ids.run,kind:'conversation',status:'complete',message_id:answer.id,trigger_message_id:prompt.id,
      created_at:'2026-12-31T05:45:00.000Z',tool_requests:[
        {...search,id:crypto.randomUUID(),status:'complete',arguments:{query:'Private place',sort:'captured_asc'},
          result:{items:[{preview:'Private text'}],query_info:{sort:'captured_asc'},coverage:{matched_revisions:2},next_cursor:'page_5'}},
        {...search,id:failed,status:'failed',arguments:{query:'Private place',cursor:'page_5'},
          error:'The page cursor does not match this query.',result:{error:{code:'invalid_card_cursor',hint:'Private hint'}}},
        {id:crypto.randomUUID(),connection_id:'other',service:'Private account',tool:'private_tool',status:'failed',
          arguments:{token:'Secret'},result:{error:{code:'private_code'}},error:'Private error'}
      ]}];
    await makeChat({chatPage:true,source:'macos'}).open();
    return {...window.ids,failed};
  });
  const menu=page.locator('[data-message-id="'+ids.message+'"] .conversation-message-menu');
  const trigger=menu.locator('summary');
  const copy=async name=>{
    await trigger.press('Enter');
    await menu.getByRole('button',{name,exact:true}).click();
    assert.equal(await menu.getAttribute('open'),null);
    return page.evaluate(()=>copies.at(-1));
  };
  assert.equal(await page.locator('.conversation-message-actions .chat-copy-log').count(),1);
  assert.equal(await copy('Copy request ID'),ids.run);
  const log=await copy('Copy diagnostic log');
  assert.doesNotMatch(log,/private|secret|page_5|cursor does not match/i);
  const receipt=JSON.parse(log);
  assert.equal(receipt.run_id,ids.run);
  assert.equal(receipt.steps[0].effective_sort,'captured_asc');
  assert.equal(receipt.steps[0].matched,2);
  assert.equal(receipt.steps[0].has_next_page,true);
  assert.equal(receipt.steps[0].returned,1);
  assert.deepEqual(receipt.steps[1],{step:2,tool_request_id:ids.failed,tool:'tormie_notes_search',
    status:'failed',error_code:'invalid_card_cursor',continues_step:1,requested_sort:'omitted'});
  assert.match(await copy('Copy'),/Synthetic private answer/);
  const card=page.locator('[data-chat-tool="'+ids.run+':'+ids.failed+'"]');
  assert.match(await card.innerText(),/Couldn’t load the next page/);
  await card.locator('.chat-trace-heading').click();
  assert.match(await card.innerText(),/Earlier results are unchanged/);
  await card.getByRole('button',{name:'Copy request ID'}).click();
  assert.equal(await page.evaluate(()=>copies.at(-1)),ids.run);
  await card.getByRole('button',{name:'Copy tool call ID'}).click();
  assert.equal(await page.evaluate(()=>copies.at(-1)),ids.failed);
  await page.evaluate(async()=>{
    syntheticRuns[0].tool_requests[2].status='cancelled';
    await chat.refresh();
  });
  await card.getByRole('button',{name:'Copy diagnostic log'}).click();
  const focused=JSON.parse(await page.evaluate(()=>copies.at(-1)));
  assert.equal(focused.selected_tool_request_id,ids.failed);
  assert.equal(focused.steps[2].status,'cancelled');
  assert.equal(focused.run_id,ids.run);
  assert.equal(await page.evaluate(()=>shared.length||calls.some(call=>call.body)),false);
  await page.evaluate(()=>{navigator.clipboard.writeText=async()=>{throw Error('Private clipboard failure');};});
  await copy('Copy request ID');
  assert.match(await page.locator('.conversation-status').textContent(),/clipboard access/);
  assert.equal(await page.evaluate(()=>copies.length),6);
});

test('desktop tool activity and a late reply stay with their earlier turn when sending a follow-up', async t => {
  const { page } = await fixture(t);
  await page.evaluate(async () => {
    const first = { id: crypto.randomUUID(), role: 'user', text: 'Find my synthetic notes' };
    const answer = { id: ids.message, role: 'assistant', text: 'Here are the matching notes.' };
    const followUp = { id: crypto.randomUUID(), role: 'user', text: 'Which one should I read first?' };
    syntheticMessages = [first, followUp, answer];
    window.syntheticRuns = [{
      id: ids.run, kind: 'conversation', status: 'complete', trigger_message_id: first.id, message_id: answer.id,
      tool_requests: [{
        id: crypto.randomUUID(), connection_id: 'tormie_cards', service: 'Tormie cards', tool: 'tormie_notes_search',
        status: 'complete', arguments: { query: 'synthetic notes' },
        result: { items: [{ preview: 'Synthetic raw search result' }, { preview: 'Second synthetic result' }] }
      }]
    }];
    document.body.setAttribute('data-chat-page', '');
    document.querySelector('#chat').style.height = '320px';
    await makeChat({ chatPage: true, request: async (path, options) => {
      const response = await request(path, options);
      if (path !== '/messages' || options.method !== 'POST') return response;
      if (!syntheticMessages.some(message => message.id === response.message.id)) {
        syntheticMessages.push(response.message);
      }
      return { ...response, run: { id: null, status: 'not_requested' } };
    }}).open();
  });
  const card = page.locator('[data-chat-tool]');
  const order = () => page.locator('[data-account-messages]').evaluate(list =>
    [...list.querySelectorAll(':scope > [data-message-id]')].map(row => row.querySelector('.message-body').textContent.trim()));
  assert.deepEqual(await order(), ['Find my synthetic notes', 'Here are the matching notes.', 'Which one should I read first?'],
    await page.locator('.conversation-status').textContent());
  assert.equal(await page.locator('.message.assistant > .message-body + .conversation-turn-tools').count(), 1);
  assert.equal(await page.locator('[data-account-messages] > .conversation-turn-tools').count(), 0);
  assert.equal(await card.evaluate(tool => tool.closest('.message.assistant')?.querySelector('.message-body')?.textContent.trim()), 'Here are the matching notes.');
  assert.match(await card.innerText(), /Searched notes/);
  assert.match(await card.innerText(), /2 matches/);
  assert.equal(await card.getByText('Synthetic raw search result', { exact: false }).isVisible(), false);
  await card.locator('summary').first().click();
  await card.getByText('Raw result', { exact: true }).click();
  assert.equal(await card.getByText('Synthetic raw search result', { exact: false }).isVisible(), true);
  const rawResult = card.getByText('Raw result', { exact: true });
  await rawResult.focus();
  await page.evaluate(() => chat.refresh());
  assert.equal(await rawResult.evaluate(summary => summary === document.activeElement), true);
  assert.equal(await card.getByText('Synthetic raw search result', { exact: false }).isVisible(), true);
  await card.locator('summary').first().click();

  await page.evaluate(() => {
    syntheticRuns[0].tool_requests[0].status = 'failed';
    syntheticRuns[0].tool_requests[0].error = 'Synthetic connection failed';
    delete syntheticRuns[0].tool_requests[0].result;
    return chat.refresh();
  });
  assert.match(await card.innerText(), /Couldn’t search notes/);
  const input = page.getByRole('textbox', { name: 'Message' });
  const scroller = page.locator('.message-scroller');
  await scroller.evaluate(element => { element.scrollTop = 0; });
  await input.fill('One more question at the bottom');
  await input.press('Enter');
  await page.locator('[data-account-messages] > [data-message-id]')
    .getByText('One more question at the bottom', { exact: true }).waitFor();
  assert.equal(await card.evaluate(tool => Boolean(tool.compareDocumentPosition(
    [...document.querySelectorAll('.message.user')].find(row => row.textContent.includes('One more question at the bottom'))
  ) & Node.DOCUMENT_POSITION_FOLLOWING)), true);
  assert.equal(await scroller.evaluate(element => element.scrollTop > 0 &&
    element.scrollHeight - element.clientHeight - element.scrollTop < 2), true);
  await page.evaluate(() => { syntheticRuns = []; return chat.refresh(); });
  assert.deepEqual(await order(), [
    'Find my synthetic notes', 'Here are the matching notes.', 'Which one should I read first?', 'One more question at the bottom'
  ]);
});

test('consecutive desktop tools share a live summary and keep independent reviews and warnings visible', async t => {
  const { page } = await fixture(t);
  await page.evaluate(async () => {
    const trigger = crypto.randomUUID();
    syntheticMessages = [{ id: trigger, role: 'user', text: 'Review my synthetic material' }];
    window.syntheticRuns = [{
      id: ids.run, trigger_message_id: trigger, status: 'running',
      tool_requests: ['tormie_notes_search', 'tormie_notes_read'].map((tool, index) => ({
        id: crypto.randomUUID(), connection_id: 'tormie_cards', service: 'Notes', tool,
        status: index ? 'running' : 'complete', result: index ? undefined : { items: [{ text: 'Synthetic result' }] }
      }))
    }];
    await makeChat({ chatPage: true, request: (path, options) =>
      path.startsWith('/runs/') ? { run: syntheticRuns[0] } : request(path, options)
    }).open();
  });
  const section = page.locator('[data-account-messages] .conversation-turn-tools');
  const group = section.locator('.chat-tool-group');
  const summary = group.locator(':scope > summary');
  await summary.waitFor();
  assert.match(await summary.innerText(), /Reading notes…/);
  assert.equal(await summary.locator('.reply-portrait:visible').count(),1);
  assert.equal(await summary.locator('.reply-orbit:visible').count(),1);
  assert.equal(await page.locator('.conversation-reply-activity').isVisible(), false);
  assert.equal(await section.locator('[data-chat-tool]:visible').count(), 0);
  await page.evaluate(async () => {
    syntheticRuns[0].tool_requests[1].status = 'complete';
    await chat.refresh();
  });
  assert.match(await summary.innerText(), /Reviewing results…/);
  assert.equal(await page.locator('.conversation-reply-activity').isVisible(), false);
  await page.evaluate(async () => {
    syntheticRuns[0].partial_text = 'I found one possible match.';
    await chat.refresh();
  });
  assert.equal(await page.locator('.chat-turn-status:has(.message-body) + .conversation-turn-tools').count(), 1);
  assert.equal(await section.locator('.reply-portrait:visible').count(),0);
  assert.equal(await page.locator('.conversation-reply-activity').isVisible(), false);
  await page.evaluate(async () => {
    const run = syntheticRuns[0];
    run.tool_requests.push({ id: crypto.randomUUID(), service: 'Synthetic calendar', tool: 'create_event',
      arguments: { guests: ['review@example.invalid'] }, status: 'awaiting_approval', permission_choices: ['once','task','always'] });
    run.status = 'awaiting_approval';
    await chat.refresh();
  });
  assert.match(await summary.innerText(), /2 steps/);
  assert.equal(await group.getAttribute('open'), null);
  const review = section.locator('[data-chat-tool]:visible');
  assert.equal(await review.count(), 1);
  assert.equal(await review.locator('pre').isVisible(), true);
  assert.match(await review.innerText(), /review@example.invalid/);
  const permission = review.getByRole('button', { name: 'Always allow', exact: true });
  assert.equal(await permission.isVisible(), true);
  assert.equal(await review.getByRole('button', { name: 'Allow once', exact: true }).isVisible(), true);
  assert.equal(await review.getByRole('combobox').count(), 0);
  await permission.focus();
  await page.evaluate(() => chat.refresh());
  assert.equal(await permission.evaluate(element => element === document.activeElement), true);
  assert.equal(await review.getByRole('button', { name: 'Allow for task' }).isVisible(), true);
  assert.equal(await page.evaluate(() => calls.some(call => call.path.endsWith('/decision'))), false);
  await summary.focus();
  await page.keyboard.press('Enter');
  assert.equal(await group.locator('[data-chat-tool]:visible').count(), 2);
  await page.evaluate(() => chat.refresh());
  assert.equal(await summary.evaluate(element => element === document.activeElement), true);
  await summary.click();
  await page.evaluate(async () => {
    const run = syntheticRuns[0];
    run.tool_requests[2].status = 'uncertain';
    run.tool_requests.push({ ...run.tool_requests[0], id: crypto.randomUUID(), result: { isError: true } });
    run.status = 'complete';
    run.message_id = ids.message;
    syntheticMessages.push({ id: ids.message, role: 'assistant', text: 'Partial results.' });
    await chat.refresh();
  });
  assert.equal(await page.locator('.message-body + .conversation-turn-tools .chat-tool-group:not([open])').count(), 1);
  assert.equal(await section.getByText('Not confirmed · not retried', { exact: true }).isVisible(), true);
  assert.match(await section.innerText(), /Ask again if you still need it/);
  assert.match(await section.innerText(), /Couldn’t search notes/);
  assert.equal(await section.locator('[data-decision]').count(), 0);
});

test('desktop tool approval shows the exact arguments at its turn before allowing the call', async t => {
  const { page } = await fixture(t);
  await page.evaluate(async () => {
    const trigger = crypto.randomUUID();
    syntheticMessages = [{ id: trigger, role: 'user', text: 'Create an event' }];
    const tool = {
      id: crypto.randomUUID(), tool: 'create_event', service: 'Synthetic calendar',
      arguments: { title: 'Exact event title' }, status: 'awaiting_approval'
    };
    const run = { id: ids.run, trigger_message_id: trigger, status: 'awaiting_approval', tool_requests: [tool] };
    window.syntheticRuns = [run];
    window.approvalRequests = [];
    await makeChat({ chatPage: true, request: (path, options) => {
      if (path.endsWith('/decision')) {
        approvalRequests.push(options.body);
        tool.status = 'complete';
        tool.result = { text: 'Event created' };
        run.status = 'complete';
        return { run };
      }
      return path.startsWith('/runs/') ? { run } : request(path, options);
    }}).open();
  });
  const activity = page.locator('[data-account-messages] [data-chat-tool]');
  assert.equal(await activity.locator('[aria-label="Approval needed"]').isVisible(), true);
  assert.equal(await activity.getByText('Synthetic calendar', { exact: true }).isVisible(), true);
  assert.equal(await activity.locator('pre').isVisible(), false);
  await activity.locator('.chat-argument-preview').click();
  assert.deepEqual(JSON.parse(await activity.locator('pre').innerText()), { title: 'Exact event title' });
  assert.match(await activity.innerText(), /Exact event title/);
  assert.deepEqual(await page.evaluate(() => approvalRequests), []);
  await activity.getByRole('button', { name: 'Allow once' }).click();
  await activity.locator('[data-state="complete"]').waitFor();
  assert.equal(await activity.locator('details[open]').count(), 0);
  assert.doesNotMatch(await activity.innerText(), /Completed|Exact arguments|Raw result/);
  assert.deepEqual(await page.evaluate(() => approvalRequests), [{ approved: true }]);
  const result = activity.getByText('Event created', { exact: true });
  assert.equal(await result.isVisible(), false);
  await activity.locator('.chat-trace-disclosure > summary').click();
  assert.equal(await result.isVisible(), true);
  assert.match(await activity.innerText(), /Exact event title/);
  assert.equal(await activity.locator('pre:visible').count(), 0);
  await result.click();
  assert.deepEqual(JSON.parse(await activity.locator('.chat-tool-result pre').innerText()), { text: 'Event created' });
});

test('delayed and repeated receipts converge without moving a newer message or losing reactions', async()=>{
  const {mergeMessageReceipt}=await import('../../apps/web/account-conversation.mjs');
  const rows=['a','b','c','d'].map((id,i)=>({id,created_at:new Date(1000*Math.floor(i/2)).toISOString()}));
  for(const a of rows)for(const b of rows)for(const c of rows)for(const d of rows){
    const arrivals=[a,b,c,d];
    if(new Set(arrivals).size!==4)continue;
    const merged=[...arrivals,...arrivals].reduce(mergeMessageReceipt,[]);
    assert.deepEqual(merged,rows);
  }
  const reacted={...rows[0],reaction_version:2,reactions:['👍']};
  assert.deepEqual(mergeMessageReceipt([reacted,rows[1]],rows[0]),[reacted,rows[1]]);
  assert.deepEqual(mergeMessageReceipt([{id:'a'},{id:'b'}],{id:'a'}),[{id:'a'},{id:'b'}]);
});

test('desktop queue uses server time despite device skew and retains it across reopen',async t=>{
  const {page}=await fixture(t);
  await page.evaluate(async()=>{
    const base=request;
    window.syntheticMessages=[{id:ids.message,role:'user',text:'Synthetic before',created_at:'2020-10-10T08:00:00Z'}];
    window.request=async(path,options)=>{
      if(path==='/messages'){
        window.sentBody=options.body;
        throw Object.assign(new Error('Synthetic permission failure'),{code:'ai_consent_required',status:403});
      }
      const result=await base(path,options);
      if(path.startsWith('/messages?'))result.server_time='2020-10-10T09:00:00Z';
      return result;
    };
    await makeChat({chatPage:true,source:'macos'}).open();
  });
  const input=page.getByRole('textbox',{name:'Message'});
  await input.fill('Synthetic local');
  await input.press('Enter');
  await page.locator('.conversation-ai-permission').waitFor();
  const info=await page.evaluate(async()=>{
    const [item]=await delivery.list();
    await chat.prepareClose();chat.dispose();
    syntheticMessages.push({id:crypto.randomUUID(),role:'user',text:'Synthetic after',created_at:'2020-10-10T10:00:00Z'});
    await makeChat({chatPage:true,source:'macos'}).open();
    return [item.orderAt?.slice(0,13),Object.hasOwn(sentBody,'orderAt')];
  });
  assert.deepEqual(info,['2020-10-10T09',false]);
  assert.deepEqual(await page.locator('.conversation-messages > .message.user > .message-body').allTextContents(),
    ['Synthetic before','Synthetic local','Synthetic after']);
});

test('a backwards device clock cannot reverse two queued sends across a synced turn', async t=>{
  const {page}=await fixture(t);
  await page.evaluate(async()=>{
    for(const text of ['Synthetic first local','Synthetic second local'])
      await delivery.enqueueMessage({body:{text,conversation_id:ids.conversation,request_ai:false}});
    const queue=await drafts.read('workspace-delivery-v1');
    for(const [i,item] of queue.items.entries()){
      item.createdAt=new Date(i===0?3000:1000).toISOString();
      item.status='withdrawn';
    }
    await drafts.save('workspace-delivery-v1',queue);
    window.syntheticMessages=[2000,4000].map(time=>({id:crypto.randomUUID(),role:'user',text:'Synthetic synced '+time,created_at:new Date(time).toISOString()}));
    await makeChat({chatPage:true,source:'macos'}).open();
  });
  const rows=page.locator('.conversation-messages > .message.user > .message-body');
  assert.deepEqual(await rows.allTextContents(),['Synthetic synced 2000','Synthetic first local','Synthetic second local','Synthetic synced 4000']);
});

test('desktop chat keeps older permission failures and saved recovery before the latest turn', async t => {
  const {page}=await fixture(t);
  await page.evaluate(async()=>{
    const {WorkspaceDelivery}=await import('/workspace-delivery.mjs');
    const queue=WorkspaceDelivery({drafts,getIdentity:()=>identity,request:async()=>{
      throw Object.assign(new Error('Synthetic permission failure'),{code:'ai_consent_required',status:403});
    }});
    await queue.enqueueMessage({body:{text:'Synthetic blocked',conversation_id:ids.conversation,request_ai:true}});
    await queue.flush();
    const [item]=await queue.list();
    const time=offset=>new Date(Date.parse(item.createdAt)+offset).toISOString();
    window.blockedID=item.id;
    window.syntheticMessages=[
      {id:crypto.randomUUID(),role:'user',text:'Synthetic earlier',created_at:time(-60000)},
      {id:crypto.randomUUID(),role:'user',text:'你好',created_at:time(60000)},
      {id:ids.message,role:'assistant',text:'Synthetic hello reply',created_at:time(61000)}
    ];
    await makeChat({chatPage:true,source:'macos'}).open();
  });
  const rows=page.locator('.conversation-messages > .message');
  const contents=()=>rows.evaluateAll(nodes=>nodes.map(row=>row.querySelector('.conversation-ai-permission summary')?.textContent||row.querySelector('.message-body')?.textContent.trim()||'recovery'));
  await page.locator('.conversation-ai-permission').waitFor();
  assert.deepEqual(await contents(),['Synthetic earlier','Synthetic blocked','Not sent · AI permission required','你好','Synthetic hello reply']);
  await page.evaluate(async()=>{
    syntheticMessages.splice(1,0,{id:blockedID,role:'user',text:'Synthetic blocked',created_at:syntheticMessages[0].created_at});
    await chat.refresh();
  });
  await page.locator('[data-saved-delivery-recovery]').waitFor();
  assert.deepEqual(await contents(),['Synthetic earlier','Synthetic blocked','recovery','你好','Synthetic hello reply']);
});

test('desktop chat shows offline sends immediately and retries the same message on click', async t => {
  const { page } = await fixture(t);
  await page.evaluate(async () => {
    window.offlineAttempts = [];
    await makeChat({ chatPage: true, request: async (path, options) => {
      if (path !== '/messages') return request(path,options);
      offlineAttempts.push({ key:options.idempotencyKey,id:options.body.id,text:options.body.text });
      if (window.offline) throw Object.assign(new Error('Synthetic connection unavailable'), { status: 503 });
      const response = { message:{...options.body,role:'user',status:'complete'},run:{id:null,status:'not_requested'} };
      syntheticMessages.push(response.message);
      return response;
    }}).open();
    window.offline = true;
  });
  const input=page.getByRole('textbox',{name:'Message'});
  await input.fill('Synthetic offline follow-up');
  await input.press('Enter');
  const pending=page.locator('[data-pending-message-id]').filter({hasText:'Synthetic offline follow-up'});
  await pending.waitFor();
  assert.equal(await pending.getByRole('button',{name:'Retry delivery'}).count(),0);
  assert.equal(await input.inputValue(),'');
  await pending.getByRole('button',{name:'Retry delivery'}).waitFor();
  assert.equal(await pending.locator('.chat-send-alert').innerText(),'!');
  assert.equal(await pending.evaluate(row=>getComputedStyle(row).borderTopColor),'rgb(198, 129, 123)');
  assert.equal(await page.evaluate(()=>offlineAttempts.length),3);
  await page.evaluate(async () => {
    offline=false;
    window.dispatchEvent(new Event('online'));
    await delivery.flush();
  });
  assert.equal(await page.evaluate(()=>offlineAttempts.length),3);
  await pending.getByRole('button',{name:'Retry delivery'}).click();
  const delivered=page.locator('[data-message-id]').filter({hasText:'Synthetic offline follow-up'});
  await delivered.waitFor();
  assert.equal(await pending.count(),0);
  assert.deepEqual(await page.evaluate(()=>offlineAttempts.slice(1)),await page.evaluate(()=>Array(3).fill(offlineAttempts[0])));
  assert.equal(await delivered.count(),1);
});

test('desktop chat keeps retry reachable when history already contains an unconfirmed send', async t => {
  const {page}=await fixture(t);
  await page.evaluate(async()=>{
    window.receiptAttempts=[];
    window.holdReceipt=true;
    await makeChat({chatPage:true,request:async(path,options)=>{
      if(path!=='/messages')return request(path,options);
      receiptAttempts.push(options.body.id);
      let message=syntheticMessages.find(item=>item.id===options.body.id);
      if(!message){message={...options.body,role:'user',status:'complete'};syntheticMessages.push(message);}
      if(holdReceipt)throw Object.assign(new Error('Synthetic acknowledgement lost'),{status:503});
      return {message,run:{id:null,status:'not_requested'}};
    }}).open();
  });
  const input=page.getByRole('textbox',{name:'Message'});
  await input.fill('Synthetic admitted before acknowledgement');
  await input.press('Enter');
  const admitted=page.locator('[data-message-id]').filter({hasText:'Synthetic admitted before acknowledgement'});
  await admitted.getByRole('button',{name:'Retry delivery'}).waitFor();
  assert.equal(await page.getByText('Synthetic admitted before acknowledgement',{exact:true}).count(),1);
  await input.fill('Synthetic next queued send');
  await input.press('Enter');
  await page.getByText('Synthetic next queued send',{exact:true}).waitFor();
  await page.evaluate(()=>{holdReceipt=false;});
  await admitted.getByRole('button',{name:'Retry delivery'}).click();
  await page.locator('[data-message-id]').filter({hasText:'Synthetic next queued send'}).waitFor();
  assert.equal(await admitted.getByRole('button',{name:'Retry delivery'}).count(),0);
  const attempts=await page.evaluate(()=>receiptAttempts);
  assert.equal(attempts.length,5);
  assert.equal(new Set(attempts.slice(0,4)).size,1);
  assert.notEqual(attempts[4],attempts[0]);
});

test('separate Notes and Conversation delivery instances retain concurrent obligations without overwriting',async t=>{
 const{page}=await fixture(t);
 const result=await page.evaluate(async()=>{const{WorkspaceDelivery}=await import('/workspace-delivery.mjs');const second=WorkspaceDelivery({drafts,request,getIdentity:()=>identity});await Promise.all([delivery.enqueueRecord({text:'Synthetic first note'}),second.enqueueRecord({text:'Synthetic second note'}),delivery.enqueueMessage({text:'Synthetic ordered message',conversation_id:ids.conversation,request_ai:false})]);const items=await delivery.list();second.dispose();return{count:items.length,sequence:items.map(item=>item.sequence),text:items.map(item=>item.body.text),calls:calls.length};});
 assert.equal(result.count,3);assert.equal(new Set(result.sequence).size,3);assert.equal(result.calls,0);assert.equal(result.text.length,3);
});

test('Main can send without Notes and retries only that route after a server downgrade', async t => {
  const {page}=await fixture(t);
  await page.evaluate(async()=>{
    window.messageOnlyAvailable=false;
    window.messageOnlyAttempts=[];
    const {WorkspaceDrafts}=await import('/workspace-drafts.mjs');
    const save=WorkspaceDrafts.prototype.save;
    const gate=new Promise(resolve=>{window.releaseMessageOnlyQueue=resolve;});
    WorkspaceDrafts.prototype.save=async function(key,value){
      if(key==='workspace-delivery-v1'&&value.items?.some(item=>item.restrictedMessage)&&!window.messageOnlyQueueHeld){
        window.messageOnlyQueueHeld=true;
        await gate;
      }
      return save.call(this,key,value);
    };
    const transport=request;
    window.request=async(path,options={})=>{
      if(path==='/conversation')return {conversation:{id:ids.conversation,is_primary:true}};
      if(path!=='/messages/message-only')return transport(path,options);
      messageOnlyAttempts.push({body:options.body,key:options.idempotencyKey});
      if(!messageOnlyAvailable)throw Object.assign(new Error('Synthetic older service'),{status:404,code:'not_found'});
      const message={...options.body,user_id:ids.owner,role:'user',status:'complete'};
      syntheticMessages.push(message);
      return {message,run:{id:ids.run,status:'complete',context_mode:'message_only'}};
    };
    await makeChat({chatPage:true,capabilities:{ai:true,shared_agent_conversation:true,message_only_chat:true,note_create_review:true,calendar_note_search:true,main_writing_draft:true,writing_draft_context:true},
      target:{writing:true,readWritingDraft:()=>{window.readWriting=true;return '';}}}).open();
  });
  const input=page.getByRole('textbox',{name:'Message',exact:true});
  const message='Synthetic: suggest a name for a fictional tree.';
  await input.fill(message);
  assert.equal(await page.getByRole('button',{name:'Send without Notes',exact:true}).isVisible(),false);
  await page.getByLabel('Message options',{exact:true}).click();
  await page.getByRole('button',{name:'Send without Notes',exact:true}).click();
  await page.waitForFunction(()=>window.messageOnlyQueueHeld===true);
  const staged=await page.evaluate(()=>drafts.read('account-conversation:'+ids.conversation));
  assert.equal(staged.text,'');
  assert.equal(staged.messageOnlyDraftText,message);
  assert.equal(staged.prepared.messageOnly,true);
  assert.equal(await page.evaluate(()=>window.readWriting),undefined);
  await page.evaluate(()=>releaseMessageOnlyQueue());
  const retry=page.getByRole('button',{name:'Retry unchanged delivery',exact:true});
  await retry.waitFor();
  const stored=await page.evaluate(async()=> (await delivery.list())[0]);
  assert.equal(stored.restrictedMessage.text,message);
  assert.equal(stored.body.text,'');
  assert.equal(stored.deliveryBody.text,'');
  assert.equal(stored.deliveryBody.request_ai,false);
  assert.deepEqual(stored.deliveryBody.sources,[]);
  assert.equal(await page.getByText(message,{exact:true}).count(),1);
  await page.evaluate(()=>{messageOnlyAvailable=true;});
  await retry.click();
  const saved=page.locator('[data-account-messages] .message.user:not(.conversation-pending)');
  await saved.getByText(message,{exact:true}).waitFor();
  const evidence=await page.evaluate(()=>({restricted:messageOnlyAttempts,normal:calls.filter(call=>call.path==='/messages')}));
  assert.equal(evidence.restricted.length,2);
  assert.deepEqual(evidence.restricted[0],evidence.restricted[1]);
  assert.deepEqual(evidence.restricted[0].body,{id:stored.id,conversation_id:stored.body.conversation_id,text:message});
  assert.equal(evidence.normal.length,0);

  await input.fill('Synthetic ordinary Main question.');
  await page.getByRole('button',{name:'Send',exact:true}).click();
  await page.waitForFunction(()=>calls.some(call=>call.path==='/messages'&&call.body.text==='Synthetic ordinary Main question.'));
  const ordinary = await page.evaluate(() => ({
    body: calls.find(call=>call.path==='/messages'&&call.body.text==='Synthetic ordinary Main question.').body,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  }));
  assert.equal(ordinary.body.note_create_review,true);
  assert.equal(ordinary.body.context_timezone,ordinary.timezone);
});

test('direct chat accepts the next message while an earlier acknowledgement and a note upload are held', async t => {
 const {page} = await fixture(t);
 await page.evaluate(async () => {
  window.gatePath = '/assets';
  window.gate = new Promise(resolve => { window.releaseNoteUpload = resolve; });
  const transport = window.request;
  window.request = async (path, options) => {
   if (path === '/messages' && options.body.text === 'Synthetic immediate message') {
    window.messageReachedService = true;
    await new Promise(resolve => { window.releaseMessage = resolve; });
   }
   const response=await transport(path, options);
   if(path==='/messages'){
    syntheticMessages.push(response.message);
    return {...response,run:{status:'not_requested'}};
   }
   return response;
  };
  await makeChat().open();
  await delivery.enqueueRecord({ body: { text: 'Synthetic independent note' }, media: [media()] });
  window.noteFlush = delivery.flush();
 });
 try {
  await page.waitForFunction(() => calls.some(call => call.path === '/assets'));
  assert.equal(await page.getByRole('checkbox', { name: /reply/i }).count(), 0);
  const input = page.getByRole('textbox', { name: 'Message', exact: true });
  await input.fill('Synthetic immediate message');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const bubble = page.locator('.conversation-messages .message.user').getByText('Synthetic immediate message', { exact: true });
  await bubble.waitFor({ timeout: 2500 });
  await page.waitForFunction(() => window.messageReachedService === true, null, { timeout: 8000 });
  const sendingBubble = page.locator('.conversation-messages .conversation-pending').filter({
    has: page.getByText('Synthetic immediate message', { exact: true }),
  });
  const deliveryStatus = page.locator('.conversation-reply-activity').getByText('Sending…',{exact:true});
  await deliveryStatus.waitFor({ timeout: 2500 });
  assert.equal(await sendingBubble.getAttribute('aria-busy'), 'true');
  await input.fill('Synthetic follow-up before acknowledgement', { timeout: 2500 });
  await page.getByRole('button', { name: 'Send', exact: true }).click({ timeout: 2500 });
  const second = page.locator('.conversation-messages .message.user').getByText('Synthetic follow-up before acknowledgement', { exact: true });
  await second.waitFor({ timeout: 2500 });
  assert.equal(await page.locator('.conversation-pending[aria-busy=true]').count(), 2);
  assert.equal(await deliveryStatus.count(), 1);
  await page.evaluate(() => window.releaseMessage());
  const saved = page.locator('[data-account-messages] .message.user:not(.conversation-pending)');
  await saved.getByText('Synthetic immediate message', { exact: true }).waitFor({ timeout: 8000 });
  await saved.getByText('Synthetic follow-up before acknowledgement', { exact: true }).waitFor({ timeout: 8000 });
  await sendingBubble.waitFor({ state: 'detached', timeout: 2500 });
  assert.equal(await bubble.count(), 1);
  assert.equal(await second.count(), 1);
  assert.deepEqual(await page.evaluate(() => calls.filter(call => call.path === '/messages').map(call => [call.body.text,call.body.request_ai])), [
   ['Synthetic immediate message',true], ['Synthetic follow-up before acknowledgement',true],
  ]);
  assert.equal(await page.evaluate(() => calls.some(call => call.path === '/records' && call.body?.text === 'Synthetic independent note')), false);
 } finally {
  await page.evaluate(async () => {
   window.releaseMessage?.();
   window.releaseNoteUpload();
   await window.noteFlush;
  });
 }
});

test('a restored save-only draft keeps its original intent and the next message addresses the Agent', async t=>{
 const {page}=await fixture(t);
 await page.evaluate(async()=>{
  await drafts.save('account-conversation:tormie',{text:'Synthetic save-only draft',replyPreferences:{tormie:false}});
  await makeChat().open();
 });
 const input=page.getByRole('textbox',{name:'Message',exact:true}),send=page.getByRole('button',{name:'Send',exact:true});
 assert.equal(await input.inputValue(),'Synthetic save-only draft');
 await send.click();
 await page.waitForFunction(()=>calls.some(call=>call.path==='/messages'));
 await input.fill('Synthetic next prompt');await send.click();
 await page.waitForFunction(()=>calls.filter(call=>call.path==='/messages').length===2);
 assert.deepEqual(await page.evaluate(()=>calls.filter(call=>call.path==='/messages').map(call=>call.body.request_ai)),[false,true]);
});

test('reopening a conversation during its first send reuses the confirmed new discussion', async t=>{
 const {page}=await fixture(t);
 await page.evaluate(async()=>{
  const {createAccountConversation}=await import('/account-conversation.mjs');
  const base=request, anchor={record_id:ids.record,version:2,coordinate:'original_text'};
  const confirmed={id:crypto.randomUUID(),user_id:ids.owner,agent_id:'tormie',kind:'card',anchor,context_revision:1};
  window.confirmedDiscussion=confirmed.id;
  window.cardTransport=async(path,options={})=>{
   if(path==='/messages'&&options.body.card_context){
    const ordinary=await base(path,options);
    window.firstCardMessage=true;
    await new Promise(resolve=>{window.releaseCardMessage=resolve;});
    const message={...ordinary.message,conversation_id:confirmed.id};
    syntheticMessages.push(message);
    return {message,conversation:confirmed,run:{status:'not_requested'}};
   }
   return base(path,options);
  };
  window.openForced=async()=>{
   window.chat=createAccountConversation({root:document.querySelector('#chat'),drafts,request:cardTransport,getIdentity:()=>identity,
    target:{kind:'card',draftScope:'synthetic-forced-branch',draftAgentID:'tormie',cardContext:{...anchor,force_new_conversation:true}},
    capabilities:{ai:false,focused_card_discussions:true},onResolved:receipt=>{window.boundDiscussion=receipt.id;}});
   await chat.open();
  };
  await openForced();
 });
 try {
  const input=page.getByRole('textbox',{name:'Message',exact:true}),send=page.getByRole('button',{name:'Send',exact:true});
  await input.fill('Synthetic first branch message');await send.click();
  await page.waitForFunction(()=>window.firstCardMessage===true);
  await page.evaluate(async()=>{await chat.prepareClose();chat.dispose();await openForced();});
  await input.fill('Synthetic same branch follow-up');
  assert.equal(await send.isDisabled(),true);
  await page.evaluate(()=>{
   const proto=Object.getPrototypeOf(drafts),read=proto.read;
   const receiptGate=new Promise(resolve=>{window.releaseDiscussionReceipt=resolve;});
   proto.read=async function(key,...args){
    const value=await read.call(this,key,...args);
    if(key.startsWith('conversation-scope-receipt:')&&value?.id){window.readingDiscussionReceipt=true;await receiptGate;}
    return value;
   };
   window.releaseCardMessage();
  });
  await page.waitForFunction(()=>window.readingDiscussionReceipt===true);
  assert.equal(await send.isDisabled(),true);
  await page.evaluate(()=>window.releaseDiscussionReceipt());
  await page.waitForFunction(()=>window.boundDiscussion===window.confirmedDiscussion);
  await send.click();
  await page.waitForFunction(()=>calls.filter(call=>call.path==='/messages').length===2);
  const [first,second]=await page.evaluate(()=>calls.filter(call=>call.path==='/messages').map(call=>call.body));
  assert.equal(first.card_context.force_new_conversation,true);
  assert.equal(second.card_context,undefined);
  assert.equal(second.conversation_id,await page.evaluate(()=>window.confirmedDiscussion));
 } finally {
  await page.evaluate(()=>{window.releaseCardMessage?.();window.releaseDiscussionReceipt?.();});
 }
});

test('rendered media-only offline send recovers pending original after panel disposal and restart',async t=>{
 const{page,setup}=await fixture(t);await page.evaluate(()=>makeChat().open());
 await page.getByLabel('Choose original files',{exact:true}).setInputFiles({name:'Synthetic original.wav',mimeType:'audio/wav',buffer:Buffer.from([0,255,17,30])});
 await page.getByText('Draft kept on this device · not sent.',{exact:true}).first().waitFor();
 await page.evaluate(()=>{offline=true;});await page.getByRole('button',{name:'Send',exact:true}).click();
 await page.getByText('Account delivery did not finish',{exact:true}).waitFor();
 await page.reload();await setup();await page.evaluate(()=>makeChat().open());
 assert.equal(await page.evaluate(()=>calls.filter(call=>call.path==='/assets').length),0,'restore must not silently upload');
 const before=await page.evaluate(async()=>{const item=(await delivery.list())[0];return{bytes:[...new Uint8Array(await item.media[0].blob.arrayBuffer())],text:item.body.text,request_ai:item.body.request_ai};});
 assert.deepEqual(before,{bytes:[0,255,17,30],text:'',request_ai:false});
 await page.getByRole('button',{name:'Retry delivery',exact:true}).click();await page.waitForFunction(()=>calls.some(call=>call.path==='/messages'));await page.waitForFunction(async()=>!(await delivery.list()).length);
 const sent=await page.evaluate(()=>({message:calls.find(call=>call.path==='/messages'),paths:calls.map(call=>call.path)}));assert.ok(sent.message,JSON.stringify(sent));assert.equal(sent.message.body.text,'');assert.equal(sent.message.body.request_ai,false);
});

test('same-account generation renewal and service-origin switch invalidate an active upload',async t=>{
 for(const change of ['generation','origin']){
 const{page}=await fixture(t);
 const result=await page.evaluate(async change=>{gatePath='/assets';let release;gate=new Promise(resolve=>release=resolve);const old={...identity};await delivery.enqueueRecord({body:{text:'Synthetic pinned note'},media:[media()]});const pending=delivery.flush();while(!calls.length)await new Promise(resolve=>setTimeout(resolve,5));identity=change==='generation'?{...identity,generation:2}:{...identity,origin:'https://other.synthetic.invalid'};release();await pending;const paths=calls.map(call=>call.path);identity=old;return{paths,retained:(await delivery.list()).length};},change);
 assert.deepEqual(result.paths,['/assets']);assert.equal(result.retained,1);
 }
});

test('fresh narrow and desktop Conversation layouts preserve long text, labels and reachable controls',async t=>{
 const{page}=await fixture(t);
 await page.evaluate(async()=>{syntheticMessages[0].text='Synthetic long ordinary words. '.repeat(150);await makeChat().open();document.querySelector('#chat').style.height='900px';});
 for(const width of [390,1280]){await page.setViewportSize({width,height:1000});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth),false);assert.equal(await page.getByRole('textbox',{name:'Message',exact:true}).isVisible(),true);await page.screenshot({path:join(rootPath,'.local/parity/task-4b-'+(width===390?'narrow':'desktop')+'.png'),fullPage:true});}
 assert.equal((await page.locator('.message-body').innerText()).trim(),'Synthetic long ordinary words. '.repeat(150).trim());
});

test('lost brief-feedback acknowledgement retries only frozen feedback after the original record is saved',async t=>{
 const{page}=await fixture(t);
 const result=await page.evaluate(async()=>{lost.feedback=1;await delivery.enqueueRecord({body:{text:'Synthetic new original'},media:[media()],askFeedback:true});await delivery.flush();const waiting=(await delivery.list())[0];await delivery.flush();return{stage:waiting.stage,bytesReleased:waiting.media.length,calls:calls.map(call=>({path:call.path,key:call.key})),remaining:(await delivery.list()).length};});
 assert.equal(result.stage,'feedback');assert.equal(result.bytesReleased,0);assert.equal(result.remaining,0);assert.equal(result.calls.filter(call=>call.path==='/records').length,1);assert.equal(result.calls.filter(call=>call.path==='/assets').length,1);const feedback=result.calls.filter(call=>call.path.endsWith('/feedback'));assert.equal(feedback.length,2);assert.equal(feedback[0].key,feedback[1].key);
});

test('switching away from a panel during a delayed draft commit preserves words and references',async t=>{
 const{page}=await fixture(t);await page.evaluate(()=>makeChat().open());
 await page.evaluate(async()=>{await chat.reference({record_id:ids.record,version:1,quote:'Exact old original'});const pin=drafts.forIdentity.bind(drafts);let release;const gate=new Promise(resolve=>release=resolve);window.releaseDraft=release;drafts.forIdentity=owner=>{const storage=pin(owner);return{read:key=>storage.read(key),remove:key=>storage.remove(key),save:async(key,value)=>{if(key.startsWith('account-conversation:'))await gate;return storage.save(key,value);}};};});
 await page.getByRole('textbox',{name:'Message',exact:true}).fill('Synthetic durable panel draft');
 await page.evaluate(async()=>{chat.dispose();const reopened=makeChat().open();releaseDraft();await reopened;});
 assert.equal(await page.getByRole('textbox',{name:'Message',exact:true}).inputValue(),'Synthetic durable panel draft');await page.getByText('Unsent reference',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>calls.filter(call=>call.path==='/messages').length),0);
});

test('pending recording blocks Send and keyboard submission without dropping the original',async t=>{
 const{page}=await fixture(t);await page.evaluate(async()=>{
  await makeChat().open();
  const audio=new AudioContext(),destination=audio.createMediaStreamDestination(),oscillator=audio.createOscillator();
  oscillator.connect(destination);oscillator.start();window.syntheticAudio=audio;
  window.syntheticRecordedChunks=[];window.syntheticRecordingErrors=[];
  const NativeMediaRecorder=window.MediaRecorder;
  window.MediaRecorder=class extends NativeMediaRecorder {
   constructor(...args){
    super(...args);window.syntheticRecorder=this;
    // Observe the real periodic data events without changing the product's
    // recording cadence or supplying replacement bytes.
    this.addEventListener('dataavailable',event=>{if(event.data?.size)syntheticRecordedChunks.push(event.data);});
    this.addEventListener('error',event=>syntheticRecordingErrors.push(event.error?.name||'recording_error'));
   }
  };
  document.addEventListener('click',()=>{void audio.resume();},{capture:true,once:true});
  Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getUserMedia:async()=>destination.stream}});
 });
 await page.getByLabel('Attachments',{exact:true}).click();await page.getByRole('button',{name:'Record voice',exact:true}).click();await page.getByRole('button',{name:'Finish recording',exact:true}).waitFor();
 const recordControl=page.getByRole('button',{name:'Finish recording',exact:true});
 await page.waitForFunction(()=>window.syntheticRecorder?.state==='recording');
 const checkEscape=async target=>{
   const escaped=await page.evaluate(selector=>{
     const control=document.querySelector(selector);
     if(!control?.isConnected)throw new Error('Recording control is missing');
     let bubbled=false;
     const onKey=()=>{bubbled=true;};
     document.addEventListener('keydown',onKey);
     const prevented=!control.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
     document.removeEventListener('keydown',onKey);
     return {bubbled,prevented};
   },target);
   assert.deepEqual(escaped,{bubbled:false,prevented:true},'Escape cannot reach the outer dialog while recording');
 };
 await checkEscape('.conversation-attachments[open] [data-focus-key="finish-recording"]');
 assert.equal(await recordControl.isVisible(),true);
 const recordingSummary=page.locator('.conversation-attachments > summary');
 await recordingSummary.click();
 assert.equal(await recordControl.isVisible(),false);
 await checkEscape('.conversation-composer textarea');
 assert.equal(await page.evaluate(()=>syntheticRecorder.state),'recording');
 await recordingSummary.click();
 await page.getByRole('textbox',{name:'Message',exact:true}).fill('Synthetic words while recording');assert.equal(await page.getByRole('button',{name:'Send',exact:true}).isDisabled(),true);
 await page.getByRole('textbox',{name:'Message',exact:true}).press('Enter');await page.getByRole('textbox',{name:'Message',exact:true}).press('Control+Enter');assert.equal(await page.evaluate(()=>calls.filter(call=>call.path==='/messages').length),0);
 try{await page.waitForFunction(()=>syntheticRecordedChunks.some(chunk=>chunk.size>0),null,{timeout:8000});}
 catch{assert.fail('Synthetic recorder produced no nonempty periodic chunk: '+JSON.stringify(await page.evaluate(()=>({audioState:syntheticAudio.state,recorderState:window.syntheticRecorder?.state,streamActive:window.syntheticRecorder?.stream?.active,chunks:syntheticRecordedChunks.map(chunk=>chunk.size),errors:syntheticRecordingErrors}))));}
 await page.getByRole('button',{name:'Finish recording',exact:true}).click();
 await page.locator('.chat-attachment-open').click();
 const original=page.getByRole('link',{name:'Download original',exact:true});await original.waitFor();
 const proof=await original.evaluate(async link=>{
  const retained=await (await fetch(link.href)).arrayBuffer(),recorded=await new Blob(syntheticRecordedChunks).arrayBuffer();
  const hash=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),value=>value.toString(16).padStart(2,'0')).join('');
  return {retainedBytes:retained.byteLength,recordedBytes:recorded.byteLength,retainedHash:await hash(retained),recordedHash:await hash(recorded)};
 });
 await page.getByRole('button',{name:'Close preview'}).click();
 assert.ok(proof.recordedBytes>0);assert.equal(proof.retainedBytes,proof.recordedBytes);assert.equal(proof.retainedHash,proof.recordedHash,'The downloadable original preserves every real recorded chunk.');
 assert.equal(await page.getByRole('textbox',{name:'Message',exact:true}).inputValue(),'Synthetic words while recording');await page.evaluate(()=>syntheticAudio.close());
});

test('reaction retry after a lost acknowledgement and restart keeps its original idempotency identity',async t=>{
 const{page,setup}=await fixture(t);await page.evaluate(async()=>{lost.reaction=1;await makeChat().open();});
 await page.locator('.conversation-message-menu summary').first().click();await page.getByRole('button',{name:'React',exact:true}).click();await page.getByRole('button',{name:'React 👍',exact:true}).click();await page.getByText('Synthetic lost acknowledgement',{exact:true}).waitFor();
 const key=await page.evaluate(()=>calls.find(call=>call.path.endsWith('/reaction')).key);
 await page.reload();await setup();await page.evaluate(()=>makeChat().open());await page.locator('.conversation-message-menu summary').first().click();await page.getByRole('button',{name:'React',exact:true}).click();await page.getByRole('button',{name:'React 👍',exact:true}).click();await page.getByText('You reacted 👍',{exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>calls.find(call=>call.path.endsWith('/reaction')).key),key);assert.equal(await page.evaluate(()=>calls.filter(call=>call.path==='/messages').length),0);
});

test('compact composer tools keep their icons, keyboard focus and unsent draft',async t=>{
 const {page}=await fixture(t);
 await page.setViewportSize({width:320,height:580});
 await page.evaluate(async()=>{await makeChat().open();});
 const editor=page.getByRole('textbox',{name:'Message',exact:true});
 const attachments=page.getByLabel('Attachments',{exact:true});
 const toggle=page.getByRole('button',{name:'Emoji',exact:true});
 const palette=page.getByRole('group',{name:'Insert emoji'});
 await editor.fill('Synthetic unsent words');
 await attachments.locator('svg').waitFor();
 const a=await attachments.boundingBox(),b=await toggle.boundingBox();
 assert.ok(a.x+a.width<=b.x && Math.abs(a.y-b.y)<2);
 await toggle.press('Enter');
 assert.equal(await toggle.getAttribute('aria-expanded'),'true');
 assert.equal(await palette.getByRole('button').first().evaluate(button=>button===document.activeElement),true);
 await page.keyboard.press('Escape');
 assert.equal(await toggle.getAttribute('aria-expanded'),'false');
 assert.equal(await toggle.evaluate(button=>button===document.activeElement),true);
 assert.equal(await palette.isVisible(),false);
 await attachments.press('Enter');
 await page.getByRole('button',{name:'Record voice',exact:true}).waitFor();
 await page.keyboard.press('Escape');
 assert.equal(await attachments.evaluate(button=>button===document.activeElement&&!button.parentElement.open),true);
 assert.equal(await editor.inputValue(),'Synthetic unsent words');
 assert.equal(await page.evaluate(()=>calls.some(c=>c.path==='/messages')),false);
});

test('emoji entry edits the selected body range while preserving an unsent reply quote',async t=>{
 const{page}=await fixture(t);await page.evaluate(async()=>{syntheticMessages[0].text='Synthetic exact quoted words';await makeChat().open();});
 await page.getByRole('textbox',{name:'Message',exact:true}).fill('Body text');await page.locator('.conversation-message-menu summary').first().click();await page.getByRole('button',{name:'Reply',exact:true}).first().click();await page.getByRole('textbox',{name:'Message',exact:true}).evaluate(input=>{input.focus();input.setSelectionRange(4,4);});await page.getByRole('button',{name:'Emoji',exact:true}).click();await page.getByRole('button',{name:'🧠',exact:true}).click();
 assert.equal(await page.getByRole('textbox',{name:'Message',exact:true}).inputValue(),'Body🧠 text');await page.getByText('Synthetic exact quoted words',{exact:true}).last().waitFor();assert.equal(await page.evaluate(()=>calls.filter(call=>call.path==='/messages').length),0);
});

test('original audio bytes are loaded through pinned transport and kept separate from message text',async t=>{
 const{page}=await fixture(t);await page.evaluate(async()=>{syntheticMessages[0].sources=[{record_id:ids.record,version:1,quote:'',purpose:'attachment',assets:[{id:ids.asset,filename:'Synthetic original.wav',mime_type:'audio/wav'}]}];await makeChat().open();});
 await page.getByRole('button',{name:'1 source',exact:true}).first().click();await page.getByRole('button',{name:'Open original Synthetic original.wav',exact:true}).click();await page.getByRole('link',{name:'Download original',exact:true}).waitFor();
 const result=await page.evaluate(async()=>{const url=document.querySelector('.source-preview-attachment audio').src;const bytes=[...new Uint8Array(await(await fetch(url)).arrayBuffer())];const call=calls.find(call=>call.path.startsWith('/assets/'));return{bytes,call,posts:calls.filter(call=>call.path==='/messages').length};});
 assert.deepEqual(result.bytes,[0,255,17,30]);assert.equal(result.call.owner,'10000000-0000-4000-8000-000000000001');assert.equal(result.call.generation,1);assert.equal(result.posts,0);
});

test('Notes delivery retains explicit derived transcript metadata beside unchanged typed originals and bytes',async t=>{
 const{page}=await fixture(t);
 const result=await page.evaluate(async()=>{const original=media();original.transcript={text:'Synthetic derived speech',provider:'synthetic',derived:true};await delivery.enqueueRecord({body:{text:'Exact typed original caption'},media:[original]});await delivery.flush();return{record:calls.find(call=>call.path==='/records').body,upload:calls.find(call=>call.path==='/assets').bytes,asr:calls.filter(call=>call.path.includes('transcrib')).length};});
 assert.equal(result.record.text,'Exact typed original caption');assert.equal(result.record.meta.transcript.text,'Synthetic derived speech');assert.equal(result.record.meta.transcript.derived,true);assert.equal(result.record.meta.transcript.original_asset_id,result.record.assets[0].id);assert.equal(result.record.meta.text_layer,undefined);assert.deepEqual(result.upload,[0,255,17,30]);assert.equal(result.asr,0);
});

test('Notes delivery maps multiple explicit transcripts to their separate acknowledged original assets',async t=>{
 const{page}=await fixture(t);
 const result=await page.evaluate(async()=>{const originals=[media(),media()];originals[0].filename='Synthetic first.wav';originals[1].filename='Synthetic second.wav';originals.forEach((m,i)=>m.transcript={text:'Synthetic transcript '+i,provider:'synthetic',derived:true});await delivery.enqueueRecord({body:{text:'Exact shared caption'},media:originals});await delivery.flush();return calls.find(call=>call.path==='/records').body;});
 assert.equal(result.text,'Exact shared caption');assert.equal(result.assets.length,2);assert.equal(Object.keys(result.meta.transcripts).length,2);for(let i=0;i<2;i++)assert.equal(result.meta.transcripts[result.assets[i].id].text,'Synthetic transcript '+i);
});

test('review: account and Agent transitions erase already rendered partial words and Memory evidence',async t=>{
 const{page}=await fixture(t);await page.evaluate(async()=>{const base=request;request=async(path,options)=>{const result=await base(path,options);if(path.startsWith('/runs/'))result.run.memory_sources=[{record_id:ids.record,version:2,quote:'Synthetic old partial Memory source'}];return result;};await makeChat().open();});await page.getByRole('textbox',{name:'Message'}).fill('Synthetic A request');await page.getByRole('button',{name:'Send',exact:true}).click();await page.getByText('Synthetic partial',{exact:true}).waitFor();
 await page.evaluate(async()=>{identity={...identity,userId:ids.other,generation:2};syntheticMessages=[];await chat.refresh();});assert.equal(await page.getByText('Synthetic partial',{exact:true}).count(),0);assert.equal(await page.getByText('Synthetic old partial Memory source',{exact:true}).count(),0);
});

test('review: a source selected before an account switch is rejected rather than persisted for the next owner',async t=>{
 const{page}=await fixture(t);
 const result=await page.evaluate(async()=>{await makeChat().open();const source={record_id:ids.record,version:2,quote:'Synthetic A exact secret'};identity={...identity,userId:ids.other,generation:2};let rejected=false;try{await chat.reference(source);}catch{rejected=true;}return{rejected,draft:await drafts.read('account-conversation:tormie'),visible:document.querySelector('#chat').textContent};});
 assert.equal(result.rejected,true);assert.equal(result.draft,null);assert.equal(result.visible.includes('Synthetic A exact secret'),false);
});

test('review: unused Agent starts with an empty enabled editor and cannot inherit another Agent draft',async t=>{
 const{page}=await fixture(t);await page.evaluate(()=>makeChat().open());await page.getByRole('textbox',{name:'Message'}).fill('Synthetic Agent A private draft');await page.evaluate(()=>chat.open({agentID:'synthetic-agent-b'}));assert.equal(await page.getByRole('textbox',{name:'Message'}).inputValue(),'');assert.equal(await page.getByRole('textbox',{name:'Message'}).isEnabled(),true);await page.getByRole('textbox',{name:'Message'}).fill('B');
 const result=await page.evaluate(async()=>{await chat.reference({record_id:ids.record,version:2,quote:'Exact old original'});return{a:await drafts.read('account-conversation:tormie'),b:await drafts.read('account-conversation:synthetic-agent-b')};});assert.equal(result.a.text,'Synthetic Agent A private draft');assert.equal(result.b.text,'B');
});

test('review: every attachment visible before Send is preserved in that message even while its local file copy is pending',async t=>{
 const{page}=await fixture(t);await page.evaluate(()=>makeChat().open());await page.evaluate(()=>{window.chatAI=false;});await page.getByRole('textbox',{name:'Message'}).fill('Synthetic handoff');await page.getByLabel('Choose original files',{exact:true}).setInputFiles({name:'Synthetic first.bin',mimeType:'application/octet-stream',buffer:Buffer.from([1,2,3])});await page.getByRole('button',{name:'Preview Synthetic first.bin',exact:true}).waitFor();
 await page.evaluate(()=>{const bytes=Blob.prototype.arrayBuffer;window.lateGate=new Promise(resolve=>window.releaseLate=resolve);Blob.prototype.arrayBuffer=async function(){if(this.name==='Synthetic late.bin'){window.lateReadPending=true;await lateGate;}return bytes.call(this);};const pin=drafts.forIdentity.bind(drafts);window.queueGate=new Promise(resolve=>window.releaseQueue=resolve);drafts.forIdentity=owner=>{const store=pin(owner);return{read:key=>store.read(key),remove:(key,options)=>store.remove(key,options),save:async(key,value)=>{if(key==='workspace-delivery-v1'){window.admitting=true;await queueGate;}return store.save(key,value);}};};});
 await page.getByLabel('Choose original files',{exact:true}).setInputFiles({name:'Synthetic late.bin',mimeType:'application/octet-stream',buffer:Buffer.from([8,9,255])});await page.waitForFunction(()=>window.lateReadPending);await page.getByText('Synthetic late.bin',{exact:true}).waitFor();assert.equal(await page.locator('.chat-attachment-open').count(),2);
 await page.getByRole('button',{name:'Send',exact:true}).click();await page.waitForFunction(()=>window.admitting);await page.evaluate(()=>releaseLate());await page.evaluate(()=>releaseQueue());await page.waitForFunction(()=>calls.some(call=>call.path==='/messages'));await page.waitForFunction(()=>!document.querySelector('textarea').disabled);
 const result=await page.evaluate(async()=>({draft:(await drafts.read('account-conversation-media:tormie'))?.attachments||[],uploads:calls.filter(call=>call.path==='/assets').map(call=>call.bytes),records:calls.filter(call=>call.path==='/records').map(call=>call.body),messages:calls.filter(call=>call.path==='/messages').map(call=>call.body)}));
 assert.deepEqual(result.uploads,[[1,2,3],[8,9,255]]);assert.equal(result.draft.length,0);assert.equal(result.records.length,2);assert.equal(result.messages.length,1);assert.equal(result.messages[0].text,'Synthetic handoff');
 assert.deepEqual(result.records.map(record=>record.assets[0].filename),['Synthetic first.bin','Synthetic late.bin']);assert.deepEqual(result.records.map(record=>record.assets[0].size_bytes),[3,3]);
 assert.deepEqual(result.messages[0].sources.map(source=>({id:source.record_id,version:source.version,purpose:source.purpose,coordinate:source.coordinate})),result.records.map(record=>({id:record.id,version:1,purpose:'attachment',coordinate:'original_text'})));
});

test('review: an attachment arriving after Send admission remains in the next draft and is delivered only by its next Send',async t=>{
 const{page}=await fixture(t);await page.evaluate(()=>makeChat().open());await page.evaluate(()=>{window.chatAI=false;});const input=page.getByRole('textbox',{name:'Message'});await input.fill('Synthetic first send');
 await page.getByLabel('Choose original files',{exact:true}).setInputFiles({name:'Synthetic submitted.bin',mimeType:'application/octet-stream',buffer:Buffer.from([1,2,3])});await page.getByText('Synthetic submitted.bin',{exact:true}).waitFor();
 await page.evaluate(()=>{const pin=drafts.forIdentity.bind(drafts);window.queueGate=new Promise(resolve=>window.releaseQueue=resolve);drafts.forIdentity=owner=>{const store=pin(owner);return{read:key=>store.read(key),remove:(key,options)=>store.remove(key,options),save:async(key,value)=>{if(key==='workspace-delivery-v1'){window.admitting=true;await queueGate;}return store.save(key,value);}};};});
 await page.getByRole('button',{name:'Send',exact:true}).click();await page.waitForFunction(()=>window.admitting);
 await page.getByLabel('Choose original files',{exact:true}).setInputFiles({name:'Synthetic next.bin',mimeType:'application/octet-stream',buffer:Buffer.from([8,9,255])});await page.getByText('Synthetic next.bin',{exact:true}).waitFor();await page.evaluate(()=>releaseQueue());await page.waitForFunction(()=>calls.some(call=>call.path==='/messages'));await page.waitForFunction(()=>!document.querySelector('textarea').disabled);
 const first=await page.evaluate(async()=>{const stored=await drafts.read('account-conversation-media:tormie');return{names:stored.attachments.map(item=>item.filename),bytes:[...new Uint8Array(await stored.attachments[0].blob.arrayBuffer())],uploads:calls.filter(call=>call.path==='/assets').map(call=>call.bytes),messages:calls.filter(call=>call.path==='/messages').map(call=>call.body)};});
 assert.deepEqual(first.names,['Synthetic next.bin']);assert.deepEqual(first.bytes,[8,9,255]);assert.deepEqual(first.uploads,[[1,2,3]]);assert.equal(first.messages.length,1);assert.equal(first.messages[0].sources.length,1);
 await input.fill('Synthetic second send');await page.getByRole('button',{name:'Send',exact:true}).click();await page.waitForFunction(()=>calls.filter(call=>call.path==='/messages').length===2);await page.waitForFunction(()=>!document.querySelector('textarea').disabled);
 const second=await page.evaluate(async()=>({names:(await drafts.read('account-conversation-media:tormie'))?.attachments?.map(item=>item.filename)||[],uploads:calls.filter(call=>call.path==='/assets').map(call=>call.bytes),records:calls.filter(call=>call.path==='/records').map(call=>call.body),messages:calls.filter(call=>call.path==='/messages').map(call=>call.body)}));
 assert.deepEqual(second.names,[]);assert.deepEqual(second.uploads,[[1,2,3],[8,9,255]]);assert.deepEqual(second.records.map(record=>record.assets[0].filename),['Synthetic submitted.bin','Synthetic next.bin']);assert.deepEqual(second.messages.map(message=>message.text),['Synthetic first send','Synthetic second send']);
 assert.deepEqual(second.messages.map(message=>message.sources.map(source=>source.record_id)),second.records.map(record=>[record.id]));
});

test('review: deterministic source and UTF-8 limits fail before durable admission or upload',async t=>{
 const{page}=await fixture(t);const result=await page.evaluate(async()=>{const sources=Array.from({length:20},()=>({record_id:ids.record,version:2,quote:'Exact old original'}));const failures=[];for(const input of[{body:{text:'Synthetic bounded',sources,conversation_id:ids.conversation},media:[media()]},{body:{text:'🙂'.repeat(64001),conversation_id:ids.conversation}}]){try{await delivery.enqueueMessage(input);}catch(error){failures.push(error.code);}}return{failures,items:(await delivery.list()).length,calls:calls.length};});assert.equal(result.failures.length,2);assert.equal(result.items,0);assert.equal(result.calls,0);
});

test('review: a permanently rejected message can be withdrawn with bytes retained and later messages continue',async t=>{
 const{page}=await fixture(t);const result=await page.evaluate(async()=>{const{WorkspaceDelivery}=await import('/workspace-delivery.mjs');const base=request;const d=WorkspaceDelivery({drafts,getIdentity:()=>identity,request:async(path,options)=>{if(path==='/messages'&&options.body.text==='Synthetic rejected'){calls.push({path,key:options.idempotencyKey,body:options.body});throw Object.assign(new Error('Synthetic permanent validation rejection'),{status:400,code:'invalid_message'});}return base(path,options);}});const first=await d.enqueueMessage({body:{text:'Synthetic rejected',conversation_id:ids.conversation,request_ai:false},media:[media()]});await d.enqueueMessage({body:{text:'Synthetic later valid',conversation_id:ids.conversation,request_ai:false}});await d.enqueueRecord({body:{text:'Synthetic independent note'}});await d.flush();await d.withdraw(first.id);await d.flush();const retained=(await d.list())[0];return{status:retained.status,bytes:[...new Uint8Array(await retained.media[0].blob.arrayBuffer())],sent:calls.filter(c=>c.path==='/messages').map(c=>c.body.text),notes:calls.filter(c=>c.path==='/records').map(c=>c.body.text)};});assert.equal(result.status,'withdrawn');assert.deepEqual(result.bytes,[0,255,17,30]);assert.deepEqual(result.sent,['Synthetic rejected','Synthetic later valid']);assert.ok(result.notes.includes('Synthetic independent note'));
});

test('review: a second flush requested during a send drains newly enqueued work',async t=>{
 const{page}=await fixture(t);const result=await page.evaluate(async()=>{gatePath='/messages';let release;gate=new Promise(resolve=>release=resolve);await delivery.enqueueMessage({body:{text:'Synthetic One',conversation_id:ids.conversation,request_ai:false}});const first=delivery.flush();while(!calls.some(call=>call.path==='/messages'))await new Promise(resolve=>setTimeout(resolve,5));await delivery.enqueueMessage({body:{text:'Synthetic Two',conversation_id:ids.conversation,request_ai:false}});const second=delivery.flush();release();await Promise.all([first,second]);return{sent:calls.filter(call=>call.path==='/messages').map(call=>call.body.text),remaining:(await delivery.list()).length};});assert.deepEqual(result.sent,['Synthetic One','Synthetic Two']);assert.equal(result.remaining,0);
});

test('message actions fit a narrow discussion and close without losing the selected message',async t=>{
 const {page}=await fixture(t);
 await page.setViewportSize({width:350,height:620});
 await page.evaluate(async()=>{
  document.body.classList.add('card-discussion-pane');
  document.querySelector('#chat').style.width='190px';
  window.inspectResult=message=>{window.inspectedMessage=message.id;};
  syntheticMessages[0]={...syntheticMessages[0],text:'Short reply.',sources:[],memory_sources:[],reactions:[]};
  await makeChat().open();
  const scroller=document.querySelector('.message-scroller');
  scroller.style.height='280px';scroller.style.flex='none';
 });
 const trigger=page.locator('.conversation-message-menu summary');
 const panel=page.locator('.conversation-message-actions');
 const scroller=page.locator('.message-scroller');
 async function assertPanelFits(){
  const layout=await panel.evaluate(element=>({
   bounds:element.getBoundingClientRect().toJSON(),
   region:element.closest('.message-scroller').getBoundingClientRect().toJSON(),
   anchor:element.parentElement.querySelector('summary').getBoundingClientRect().toJSON(),
  }));
  const {bounds,region}=layout;
  assert.ok(bounds.left>=region.left && bounds.right<=region.right,JSON.stringify(layout));
  assert.ok(bounds.top>=region.top && bounds.bottom<=region.bottom,JSON.stringify(layout));
  return layout;
 }
 await trigger.press('Enter');
 await panel.waitFor();
 await assertPanelFits();
 await panel.getByRole('button',{name:'Read result',exact:true}).click();
 assert.equal(await page.evaluate(()=>inspectedMessage),await page.evaluate(()=>ids.message));
 assert.equal(await panel.isVisible(),false);
 await trigger.click();
 await panel.getByRole('button',{name:'React',exact:true}).click();
 await assertPanelFits();
 await panel.getByRole('button',{name:'React 👍',exact:true}).press('Escape');
 assert.equal(await panel.isVisible(),false);
 assert.equal(await trigger.evaluate(el=>el===document.activeElement),true);
 await trigger.click();
 assert.equal(await panel.getByRole('button',{name:'React 👍',exact:true}).isVisible(),false);
 await panel.getByRole('checkbox',{name:'Select message by Tormie'}).check();
 assert.equal(await panel.isVisible(),false);
 await page.getByText('1 selected',{exact:true}).waitFor();
 await trigger.click();
 await page.getByRole('textbox',{name:'Message',exact:true}).click();
 assert.equal(await panel.isVisible(),false);
 // Leave room for the whole message while placing its trigger in the lower half.
 await scroller.evaluate(element=>{
  const message=element.querySelector('[data-message-id]');
  const trigger=message.querySelector('.conversation-message-menu summary');
  element.scrollTop=0;
  const region=element.getBoundingClientRect();
  const target=region.top+region.height*0.7;
  message.style.marginTop=Math.max(0,target-trigger.getBoundingClientRect().top)+'px';
 });
 const lowerAnchor=await trigger.evaluate(element=>{
  const anchor=element.getBoundingClientRect();
  const region=element.closest('.message-scroller').getBoundingClientRect();
  return anchor.top-region.top>region.bottom-anchor.bottom && anchor.bottom<=region.bottom;
 });
 assert.equal(lowerAnchor,true,'the trigger starts in the lower half of the scroller');
 await trigger.click();
 await panel.waitFor();
 const layout=await assertPanelFits();
 assert.ok(layout.bounds.bottom<=layout.anchor.top,JSON.stringify(layout));
});

test('review: concurrent delivery instances claim an owner drain once and report one saved event',async t=>{
 const{page}=await fixture(t);const result=await page.evaluate(async()=>{const{WorkspaceDelivery}=await import('/workspace-delivery.mjs');const extra=WorkspaceDelivery({drafts,request,getIdentity:()=>identity,onChange:event=>events.push(event)});gatePath='/messages';let release;gate=new Promise(resolve=>release=resolve);await delivery.enqueueMessage({body:{text:'Synthetic single claim',conversation_id:ids.conversation,request_ai:false}});const first=delivery.flush(),second=extra.flush();await new Promise(resolve=>setTimeout(resolve,150));release();await Promise.all([first,second]);return{writes:calls.filter(call=>call.path==='/messages').length,saved:events.filter(event=>event.type==='saved').length};});assert.equal(result.writes,1);assert.equal(result.saved,1);
});

test('review: owner-stamped reference cannot cross an awaited host handoff into a fresh account controller',async t=>{
 const{page}=await fixture(t);const result=await page.evaluate(async()=>{await makeChat().open();const selectedOwner={...identity},source={record_id:ids.record,version:2,quote:'Synthetic selected A quote'};chat.dispose();identity={...identity,userId:ids.other,generation:2};await makeChat().open();let code;try{await chat.reference(source,{identity:selectedOwner});}catch(error){code=error.code;}return{code,draft:await drafts.read('account-conversation:tormie'),visible:document.querySelector('#chat').textContent};});assert.equal(result.code,'conversation_identity');assert.equal(result.draft,null);assert.equal(result.visible.includes('Synthetic selected A quote'),false);
});

test('review: source selection invalidated during initial conversation loading never reaches the next account draft',async t=>{
 const{page}=await fixture(t);const result=await page.evaluate(async()=>{makeChat();gatePath='/agents/';let release;gate=new Promise(resolve=>release=resolve);const pending=chat.reference({record_id:ids.record,version:2,quote:'Synthetic awaiting A quote'}).catch(error=>error.code);while(!calls.length)await new Promise(resolve=>setTimeout(resolve,5));identity={...identity,userId:ids.other,generation:2};release();const code=await pending;return{code,draft:await drafts.read('account-conversation:tormie'),visible:document.querySelector('#chat').textContent};});assert.equal(result.code,'conversation_identity');assert.equal(result.draft,null);assert.equal(result.visible.includes('Synthetic awaiting A quote'),false);
});

test('review: separate browser tabs drain one owner obligation and publish one saved event',async t=>{
 const{page}=await fixture(t),other=await page.context().newPage();await other.goto(page.url());
 await other.evaluate(async()=>{const{WorkspaceDrafts}=await import('/workspace-drafts.mjs');const{WorkspaceDelivery}=await import('/workspace-delivery.mjs');window.writes=0;window.saved=0;const identity={origin:location.origin,userId:'10000000-0000-4000-8000-000000000001',generation:1};const drafts=new WorkspaceDrafts({getIdentity:()=>identity});window.drain=WorkspaceDelivery({drafts,getIdentity:()=>identity,onChange:event=>{if(event.type==='saved')saved++;},request:async(path,options)=>{if(path==='/messages'){writes++;return{message:{...options.body,user_id:identity.userId}};}throw new Error('Unexpected synthetic request');}});});
 await page.evaluate(async()=>{gatePath='/messages';gate=new Promise(resolve=>window.release=resolve);await delivery.enqueueMessage({body:{text:'Synthetic cross-tab single claim',conversation_id:ids.conversation,request_ai:false}});window.pending=delivery.flush();});await page.waitForFunction(()=>calls.some(call=>call.path==='/messages'));await other.evaluate(()=>{window.pending=drain.flush();});await page.evaluate(()=>release());await Promise.all([page.evaluate(()=>pending),other.evaluate(()=>pending)]);
 assert.equal((await page.evaluate(()=>calls.filter(call=>call.path==='/messages').length))+(await other.evaluate(()=>writes)),1);assert.equal((await page.evaluate(()=>events.filter(event=>event.type==='saved').length))+(await other.evaluate(()=>saved)),1);
});

test('review: changing Agent during a paused send clears editor and old partial output before restore',async t=>{
 const{page}=await fixture(t);await page.evaluate(()=>makeChat().open());await page.getByRole('textbox',{name:'Message'}).fill('Synthetic A pending private draft');
 await page.evaluate(()=>{gatePath='/messages';gate=new Promise(resolve=>window.releaseSend=resolve);});await page.getByRole('button',{name:'Send',exact:true}).click();await page.waitForFunction(()=>calls.some(call=>call.path==='/messages'));await page.evaluate(()=>{gatePath=null;return chat.open({agentID:'synthetic-agent-b'});});assert.equal(await page.getByRole('textbox',{name:'Message'}).inputValue(),'');assert.equal(await page.getByRole('textbox',{name:'Message'}).isEnabled(),true);assert.equal(await page.locator('.partial-reply').count(),0);await page.evaluate(()=>releaseSend());await page.evaluate(()=>new Promise(resolve=>setTimeout(resolve,180)));assert.equal(await page.getByText('Synthetic partial',{exact:true}).count(),0);
});

test('review: signing out removes an already visible partial and its source disclosure',async t=>{
 const{page}=await fixture(t);await page.evaluate(()=>makeChat().open());await page.getByRole('textbox',{name:'Message'}).fill('Synthetic request before sign out');await page.getByRole('button',{name:'Send',exact:true}).click();await page.getByText('Synthetic partial',{exact:true}).waitFor();await page.evaluate(async()=>{identity=null;await chat.refresh();});assert.equal(await page.getByText('Synthetic partial',{exact:true}).count(),0);assert.equal(await page.locator('.partial-reply').count(),0);assert.equal(await page.getByRole('textbox',{name:'Message'}).inputValue(),'');
});

test('review: rendered permanent-rejection recovery keeps originals and lets the next message send',async t=>{
 const{page}=await fixture(t);await page.evaluate(async()=>{const base=request;request=async(path,options={})=>{if(path==='/messages'&&options.body.text==='Synthetic invalid original'){calls.push({path,key:options.idempotencyKey,body:options.body});throw Object.assign(new Error('Synthetic permanent rejection'),{status:400,code:'invalid_message'});}return base(path,options);};await makeChat().open();});await page.getByLabel('Choose original files',{exact:true}).setInputFiles({name:'Synthetic retained.bin',mimeType:'application/octet-stream',buffer:Buffer.from([4,9,0,255])});await page.getByRole('button',{name:'Preview Synthetic retained.bin',exact:true}).waitFor();await page.getByRole('textbox',{name:'Message'}).fill('Synthetic invalid original');await page.evaluate(()=>{window.chatAI=false;});await page.getByRole('button',{name:'Send',exact:true}).click();await page.getByRole('button',{name:'Stop retrying; keep originals',exact:true}).click();await page.getByText('Retained on this device · retries stopped',{exact:true}).waitFor();await page.getByRole('textbox',{name:'Message'}).fill('Synthetic valid after withdrawal');await page.getByRole('button',{name:'Send',exact:true}).click();await page.waitForFunction(()=>calls.some(call=>call.path==='/messages'&&call.body.text==='Synthetic valid after withdrawal'));const item=await page.evaluate(async()=>{const stored=(await delivery.list()).find(item=>item.status==='withdrawn');return{bytes:[...new Uint8Array(await stored.media[0].blob.arrayBuffer())],text:stored.body.text};});assert.deepEqual(item.bytes,[4,9,0,255]);assert.equal(item.text,'Synthetic invalid original');
});

test('review: an invalid message blocks only its own conversation while another Agent and notes continue',async t=>{
 const{page}=await fixture(t);const result=await page.evaluate(async()=>{const{WorkspaceDelivery}=await import('/workspace-delivery.mjs');const base=request;const d=WorkspaceDelivery({drafts,getIdentity:()=>identity,request:async(path,options)=>{if(path==='/messages'&&options.body.text==='Synthetic invalid A')throw Object.assign(new Error('Synthetic invalid'),{status:400,code:'invalid_message'});return base(path,options);}});await d.enqueueMessage({body:{text:'Synthetic invalid A',conversation_id:ids.conversation}});await d.enqueueMessage({body:{text:'Synthetic later A',conversation_id:ids.conversation}});await d.enqueueMessage({body:{text:'Synthetic independent B',conversation_id:'20000000-0000-4000-8000-000000000002'}});await d.enqueueRecord({body:{text:'Synthetic independent note'}});await d.flush();return{sent:calls.filter(call=>call.path==='/messages').map(call=>call.body.text),notes:calls.filter(call=>call.path==='/records').map(call=>call.body.text),retained:(await d.list()).map(item=>item.body.text)};});assert.deepEqual(result.sent,['Synthetic independent B']);assert.deepEqual(result.notes,['Synthetic independent note']);assert.deepEqual(result.retained,['Synthetic invalid A','Synthetic later A']);
});

test('native original export uses the host adapter with exact saved bytes and current-owner guard',async t=>{
 const{page}=await fixture(t);await page.evaluate(async()=>{window.exports=[];window.exportOriginal=async({blob,filename,isCurrent})=>exports.push({filename,bytes:[...new Uint8Array(await blob.arrayBuffer())],current:isCurrent()});syntheticMessages[0].sources=[{record_id:ids.record,version:1,quote:'',purpose:'attachment',assets:[{id:ids.asset,filename:'Synthetic original.wav',mime_type:'audio/wav'}]}];await makeChat().open();});await page.getByRole('button',{name:'1 source',exact:true}).first().click();await page.getByRole('button',{name:'Open original Synthetic original.wav',exact:true}).click();await page.getByRole('button',{name:'Download original',exact:true}).click();await page.waitForFunction(()=>exports.length);assert.deepEqual(await page.evaluate(()=>exports),[{filename:'Synthetic original.wav',bytes:[0,255,17,30],current:true}]);
});

test('native retained-original export keeps exact device bytes and invalidates a delayed save after account change',async t=>{
 const{page}=await fixture(t);await page.evaluate(async()=>{window.exports=[];window.exportOriginal=async({blob,filename,isCurrent})=>{const bytes=[...new Uint8Array(await blob.arrayBuffer())];window.exportStarted=true;await window.exportGate;exports.push({filename,bytes,current:isCurrent()});};window.exportGate=new Promise(resolve=>window.releaseExport=resolve);await delivery.enqueueMessage({body:{text:'Synthetic retained media',conversation_id:ids.conversation},media:[media()]});await makeChat().open();});await page.getByRole('button',{name:'Download Synthetic original.wav',exact:true}).click();await page.waitForFunction(()=>window.exportStarted);await page.evaluate(async()=>{identity={...identity,userId:ids.other,generation:2};await chat.refresh();releaseExport();});await page.waitForFunction(()=>exports.length);assert.deepEqual(await page.evaluate(()=>exports),[{filename:'Synthetic original.wav',bytes:[0,255,17,30],current:false}]);
});

test('empty conversation history reaches its terminal guidance after loading finishes',async t=>{
 const{page}=await fixture(t);await page.evaluate(async()=>{syntheticMessages=[];await makeChat().open();});assert.equal(await page.getByText('Loading conversation…',{exact:true}).count(),0);await page.getByText('Leave a message when you want to talk.',{exact:true}).waitFor();assert.equal(await page.getByRole('textbox',{name:'Message',exact:true}).isEnabled(),true);assert.equal(await page.getByRole('button',{name:'Send',exact:true}).isDisabled(),true);
 await page.getByRole('textbox',{name:'Message',exact:true}).fill('Explicit words');assert.equal(await page.getByRole('button',{name:'Send',exact:true}).isEnabled(),true);
});

test('peer delivery appears without Refresh and keeps opened originals, selection and draft',async t=>{
 const{page}=await fixture(t);await page.evaluate(async()=>{await makeChat().open();});
 await page.locator('.conversation-message-menu summary').first().click();await page.getByRole('checkbox',{name:'Select message by Tormie'}).check();
 await page.getByRole('textbox',{name:'Message'}).fill('Unsent synthetic draft');
 await page.getByRole('button',{name:'1 source',exact:true}).first().click();
 await page.evaluate(()=>{window.retainedRow=document.querySelector('[data-message-id]');window.retainedSource=retainedRow.querySelector('[data-source-preview]');const audio=document.createElement('audio');audio.controls=true;retainedRow.append(audio);window.retainedAudio=audio;window.peerID=crypto.randomUUID();syntheticMessages.push({id:peerID,role:'user',text:'Synthetic peer delivery',sources:[]});});
 await page.getByText('Synthetic peer delivery',{exact:true}).waitFor({timeout:5500});
 assert.deepEqual(await page.evaluate(()=>({sameRow:document.querySelector('[data-message-id="'+ids.message+'"]')===retainedRow,sameAudio:retainedRow.querySelector('audio')===retainedAudio,sourceOpen:retainedSource.getAttribute('aria-expanded')==='true',selected:retainedRow.querySelector('input[type="checkbox"]').checked,draft:document.querySelector('textarea').value,posted:calls.filter(c=>c.path==='/messages').length})),{sameRow:true,sameAudio:true,sourceOpen:true,selected:true,draft:'Unsent synthetic draft',posted:0});
});

test('background message refresh preserves keyboard focus on Earlier messages', async t => {
  const { page } = await fixture(t);
  await page.evaluate(async () => {
    nextCursor = 'synthetic-previous-page';
    await makeChat().open();
  });
  const earlier = page.getByRole('button', { name: 'Earlier messages', exact: true });
  await earlier.focus();
  await page.evaluate(() => syntheticMessages.push({ id: crypto.randomUUID(), role: 'user', text: 'Synthetic latest update' }));
  await page.getByText('Synthetic latest update', { exact: true }).waitFor();
  assert.equal(await earlier.evaluate(button => document.activeElement === button), true);
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Latest messages', exact: true }).waitFor();
});

test('retry for an earlier conversation page survives latest updates and repeated failures', async t => {
  const { page } = await fixture(t);
  await page.evaluate(async () => {
    nextCursor = 'synthetic-previous-page';
    window.failOlderPages = 2;
    const read = request;
    window.request = async (path, options) => {
      if (path.includes('cursor=synthetic-previous-page')) {
        if (window.failOlderPages-- > 0) throw new Error('Synthetic history unavailable');
        return { conversation_id: ids.conversation, messages: [{ id: crypto.randomUUID(), role: 'user', text: 'Synthetic earlier history' }] };
      }
      return read(path, options);
    };
    await makeChat().open();
  });
  const input = page.getByRole('textbox', { name: 'Message', exact: true });
  await input.fill('Synthetic unsent draft');
  await page.getByRole('button', { name: 'Earlier messages', exact: true }).click();
  const retry = page.getByRole('button', { name: 'Try messages again', exact: true });
  const failure = page.getByText('Conversation did not load. Your draft is kept. Synthetic history unavailable', { exact: true });
  await retry.waitFor();
  await retry.focus();
  await page.evaluate(() => syntheticMessages.push({ id: crypto.randomUUID(), role: 'user', text: 'Synthetic latest while history is unavailable' }));
  await page.getByText('Synthetic latest while history is unavailable', { exact: true }).waitFor();
  assert.equal(await failure.isVisible(), true);
  assert.equal(await retry.count(), 1);
  assert.equal(await retry.evaluate(button => document.activeElement === button), true);
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.failOlderPages === 0);
  assert.equal(await retry.count(), 1);
  assert.equal(await retry.evaluate(button => document.activeElement === button), true);
  await page.keyboard.press('Enter');
  await page.getByText('Synthetic earlier history', { exact: true }).waitFor();
  assert.equal(await retry.count(), 0);
  assert.equal(await failure.count(), 0);
  assert.equal(await page.getByRole('button', { name: 'Latest messages', exact: true }).evaluate(button => document.activeElement === button), true);
  assert.equal(await input.inputValue(), 'Synthetic unsent draft');
  assert.equal(await page.evaluate(() => calls.filter(call => call.path === '/messages').length), 0);
});

for (const failEarlier of [false, true]) test(`a completed reply preserves ${failEarlier ? 'the earlier-page retry' : 'an in-flight earlier-page request'}`, async t => {
  const { page } = await fixture(t);
  await page.evaluate(async failEarlier => {
    nextCursor = 'synthetic-previous-page';
    const run = { id: ids.run, conversation_id: ids.conversation, status: 'running', kind: 'conversation' };
    syntheticRuns = [run];
    const completion = new Promise(resolve => { window.completeReply = resolve; });
    const earlier = new Promise(resolve => { window.finishEarlier = resolve; });
    const read = request;
    let earlierReads = 0;
    window.request = async (path, options) => {
      if (path === '/runs/' + ids.run) {
        await completion;
        const saved = { id: crypto.randomUUID(), role: 'assistant', text: 'Synthetic completed reply' };
        syntheticMessages.push(saved);
        const completedRun = { ...run, status: 'complete', message_id: saved.id };
        syntheticRuns = [completedRun];
        return { run: completedRun };
      }
      if (path.includes('cursor=synthetic-previous-page')) {
        if (++earlierReads === 1 && failEarlier) throw new Error('Synthetic unavailable history');
        await earlier;
        return { conversation_id: ids.conversation, messages: [{ id: ids.record, role: 'user', text: 'Synthetic history after reply' }] };
      }
      return read(path, options);
    };
    await makeChat().open();
  }, failEarlier);
  const input = page.getByRole('textbox', { name: 'Message', exact: true });
  await input.fill('Synthetic kept draft');
  await page.getByRole('button', { name: 'Earlier messages', exact: true }).click();
  const retry = page.getByRole('button', { name: 'Try messages again', exact: true });
  if (failEarlier) await retry.waitFor();
  await page.evaluate(() => completeReply());
  await page.locator('.partial-reply').waitFor({ state: 'detached' });
  if (failEarlier) {
    await page.getByText('Synthetic completed reply', { exact: true }).waitFor();
    assert.equal(await retry.isVisible(), true);
    await retry.click();
  }
  await page.evaluate(() => finishEarlier());
  await page.getByText('Synthetic history after reply', { exact: true }).waitFor({ timeout: 5000 });
  await page.getByRole('button', { name: 'Latest messages', exact: true }).click();
  await page.getByText('Synthetic completed reply', { exact: true }).waitFor();
  assert.equal(await input.inputValue(), 'Synthetic kept draft');
});

test('a late desktop receipt cannot jump out of history or leak a new send onto the old page',async t=>{
  const {page}=await fixture(t);
  await page.evaluate(async()=>{
    window.nextCursor='older';
    window.chatAI=false;
    const gate=new Promise(resolve=>window.releaseReceipt=resolve);
    await makeChat({chatPage:true,source:'macos',request:async(path,options)=>{
      if(path.includes('cursor=older'))return {conversation_id:ids.conversation,messages:[
        {id:ids.record,role:'user',text:'Synthetic old page',created_at:'2020-01-01T00:00:00Z'}]};
      if(path==='/messages'){
        window.awaitingReceipt=true;
        await gate;
        const result=await request(path,options);
        syntheticMessages.push(result.message);
        window.receivedID=result.message.id;
        return result;
      }
      return request(path,options);
    }}).open();
  });
  const input=page.getByRole('textbox',{name:'Message'});
  await input.fill('Synthetic newest send');
  await input.press('Enter');
  await page.waitForFunction(()=>window.awaitingReceipt);
  await page.getByRole('button',{name:'Earlier messages',exact:true}).click();
  const old=page.getByText('Synthetic old page',{exact:true});
  await old.waitFor();
  const newest=page.getByText('Synthetic newest send',{exact:true});
  try { assert.equal(await newest.count(),0); }
  finally { await page.evaluate(()=>releaseReceipt()); }
  await page.waitForFunction(async()=>window.receivedID && !(await delivery.list()).length);
  await page.evaluate(async()=>chat.refresh());
  assert.equal(await old.count(),1);
  await page.getByRole('button',{name:'Latest messages',exact:true}).click();
  await newest.waitFor();
  assert.equal(await newest.count(),1);
});

test('a saved message receipt does not invalidate an in-flight earlier-page request', async t => {
  const { page } = await fixture(t);
  const text = 'Synthetic send during pagination';
  await page.evaluate(async () => {
    chatAI = false;
    nextCursor = 'synthetic-previous-page';
    const earlier = new Promise(resolve => { window.finishEarlier = resolve; });
    const read = request;
    window.request = async (path, options) => {
      if (path.includes('cursor=synthetic-previous-page')) {
        await earlier;
        return { conversation_id: ids.conversation, messages: [{ id: ids.record, role: 'user', text: 'Synthetic history after sending' }] };
      }
      const result = await read(path, options);
      if (path === '/messages') syntheticMessages.push(result.message);
      return result;
    };
    await makeChat().open();
  });
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill(text);
  await page.getByRole('button', { name: 'Earlier messages', exact: true }).click();
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await page.locator('[data-account-messages]').getByText(text, { exact: true }).waitFor();
  await page.evaluate(() => finishEarlier());
  await page.getByText('Synthetic history after sending', { exact: true }).waitFor({ timeout: 5000 });
  await page.getByRole('button', { name: 'Latest messages', exact: true }).click();
  const saved = page.locator('[data-account-messages]').getByText(text, { exact: true });
  await saved.waitFor();
  assert.equal(await saved.count(), 1);
  assert.equal(await page.evaluate(() => calls.filter(call => call.path === '/messages').length), 1);
});

for (const invalidReceipt of [false, true]) test(`reopening older history ${invalidReceipt ? 'keeps the invalid receipt warning' : 'keeps a saved delivery confirmed'}`, async t => {
  const { page } = await fixture(t);
  const text = 'Synthetic message with a lost acknowledgement';
  await page.evaluate(async invalidReceipt => {
    chatAI = false;
    nextCursor = 'synthetic-previous-page';
    const read = request;
    window.request = async (path, options) => {
      if (path.endsWith('/inspection')) {
        return { message: syntheticMessages.find(message => message.id === path.split('/')[2]) };
      }
      if (path.includes('cursor=synthetic-previous-page')) {
        return { conversation_id: ids.conversation, messages: [{ id: crypto.randomUUID(), role: 'user', text: 'Synthetic earlier history' }] };
      }
      const result = await read(path, options);
      if (path === '/messages') {
        syntheticMessages.push(result.message);
        if (invalidReceipt) return { ...result, message: { ...result.message, id: ids.other } };
        throw new Error('Synthetic lost acknowledgement');
      }
      return result;
    };
    await makeChat({ target: { conversationID: ids.conversation, kind: 'topic' } }).open();
  }, invalidReceipt);
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill(text);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await page.waitForFunction(async () => (await delivery.list()).some(item => item.status === 'failed'));
  await page.locator('[data-account-messages]').getByText(text, { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Earlier messages', exact: true }).click();
  await page.getByText('Synthetic earlier history', { exact: true }).waitFor();
  const failure = page.getByText('Account delivery did not finish', { exact: true });
  assert.equal(await failure.count(), invalidReceipt ? 1 : 0);
  assert.equal(await page.getByText(text, { exact: true }).count(), invalidReceipt ? 1 : 0);
  await page.evaluate(async () => {
    await chat.prepareClose();
    chat.dispose();
    await makeChat({ target: { conversationID: ids.conversation, kind: 'topic' } }).open();
  });
  await page.getByText('Synthetic earlier history', { exact: true }).waitFor();
  if (!invalidReceipt) await page.locator('.conversation-pending').waitFor({ state: 'detached' });
  assert.equal(await failure.count(), invalidReceipt ? 1 : 0);
  assert.equal(await page.evaluate(async () => (await delivery.list())[0]?.status), 'failed');
  assert.equal(await page.evaluate(() => calls.filter(call => call.path === '/messages').length), 1);
});

test('reloading Main checks a lost acknowledgement beyond the latest 50 without sending again', async t => {
  const { page, setup } = await fixture(t);
  const text = 'Synthetic saved message outside the latest page';
  const unresolved = 'Synthetic earlier undelivered message';
  const openMain = state => page.evaluate(async state => {
    const { saved, unresolvedID } = state || {};
    const { createAccountConversation } = await import('/account-conversation.mjs');
    const read = request;
    const inspection = new Promise(resolve => { window.finishInspection = resolve; });
    if (saved) {
      syntheticMessages = Array.from({ length: 50 }, (_, index) => ({
        id: crypto.randomUUID(), role: 'user', text: 'Synthetic peer message ' + index,
      }));
    }
    window.request = async (path, options) => {
      if (path === '/conversation') return { conversation: { id: ids.conversation } };
      if (saved && path.endsWith('/inspection')) {
        calls.push({ path, owner: options.expectedUserID, generation: options.expectedGeneration });
        if (path === '/messages/' + unresolvedID + '/inspection') {
          throw Object.assign(new Error('Synthetic message not found'), { status: 404 });
        }
        await inspection;
        return { message: saved };
      }
      const result = await read(path, options);
      if (path === '/messages' && options?.method === 'POST') {
        syntheticMessages.push(result.message);
        if (!saved) throw new Error('Synthetic lost acknowledgement');
      }
      return result;
    };
    window.chat = createAccountConversation({ root: document.querySelector('#chat'), drafts, request,
      getIdentity: () => identity, capabilities: { ai: false, shared_agent_conversation: true } });
    await chat.open();
  }, state);
  await openMain(null);
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill(text);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await page.waitForFunction(async () => (await delivery.list()).some(item => item.status === 'failed'));
  await page.locator('[data-account-messages]').getByText(text, { exact: true }).waitFor();
  const state = await page.evaluate(async ({ text, unresolved }) => {
    const saved = syntheticMessages.find(message => message.text === text);
    const { id: unresolvedID } = await delivery.enqueueMessage({ body: { text: unresolved, conversation_id: ids.conversation } });
    const queue = await drafts.read('workspace-delivery-v1');
    const [later, earlier] = queue.items;
    later.manualRetry = true;
    earlier.status = 'failed';
    earlier.error = { code: 'delivery_unconfirmed', permanent: false, message: 'Synthetic failed delivery' };
    [earlier.sequence, later.sequence] = [later.sequence, earlier.sequence];
    queue.items = [earlier, later];
    await drafts.save('workspace-delivery-v1', queue);
    return { saved, unresolvedID };
  }, { text, unresolved });

  await page.reload();
  await setup();
  await openMain(state);
  assert.equal(await page.locator('[data-account-messages] > [data-message-id]').count(), 50);
  await page.waitForFunction(() => calls.filter(call => call.path.includes('/inspection')).length === 2, null, { timeout: 3500 });
  await page.getByText('Checking delivery…', { exact: true }).waitFor();
  assert.equal(await page.getByRole('textbox', { name: 'Message', exact: true }).isEnabled(), true);
  await page.evaluate(() => finishInspection());
  await page.getByText(text, { exact: true }).waitFor({ state: 'detached' });
  const retained = page.locator('.conversation-pending').filter({ hasText: unresolved });
  await retained.getByRole('button', { name: 'Retry delivery', exact: true }).waitFor();
  assert.equal(await page.getByText('Account delivery did not finish', { exact: true }).count(), 1);
  assert.deepEqual(await page.evaluate(() => calls.filter(call => call.path.includes('/inspection'))), [
    { path: '/messages/' + state.unresolvedID + '/inspection', owner: state.saved.user_id, generation: 1 },
    { path: '/messages/' + state.saved.id + '/inspection', owner: state.saved.user_id, generation: 1 },
  ]);
  assert.equal(await page.evaluate(() => calls.filter(call => call.path === '/messages').length), 0);
  const savedRecovery = page.locator('.conversation-pending').filter({ hasText: 'Message saved. Finish delivery on this device.' });
  await savedRecovery.getByRole('button', { name: 'Retry delivery', exact: true }).waitFor();
  await retained.getByRole('button', { name: 'Stop retrying; keep originals', exact: true }).click();
  await savedRecovery.getByRole('button', { name: 'Stop retrying; keep originals', exact: true }).click();
  await page.waitForFunction(async ids => {
    const items = await delivery.list();
    return ids.every(id => items.some(item => item.id === id && item.status === 'withdrawn'));
  }, [state.unresolvedID, state.saved.id]);
  const nextText = 'Synthetic next message after recovery';
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill(nextText);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await page.waitForFunction(text => calls.some(call => call.path === '/messages' && call.body?.text === text), nextText);
  const nextID = await page.evaluate(text => calls.find(call => call.path === '/messages' && call.body?.text === text).body.id, nextText);
  const confirmed = page.locator(`[data-account-messages] [data-message-id="${nextID}"]`).getByText(nextText, { exact: true });
  await confirmed.waitFor();
  await page.evaluate(() => chat.refresh());
  await confirmed.waitFor();
  assert.equal(await page.evaluate(() => calls.filter(call => call.path === '/messages').length), 1);
});

test('peer updates preserve a reading anchor and never detach an unchanged media row',async t=>{
 const{page}=await fixture(t);
 await page.evaluate(async()=>{syntheticMessages=Array.from({length:18},(_,i)=>({id:crypto.randomUUID(),role:'user',text:'Synthetic paragraph '+i+'\n'+('Readable words. '.repeat(40)),sources:[]}));await makeChat().open();const scroller=document.querySelector('.message-scroller');scroller.style.height='260px';scroller.style.flex='none';window.readerRow=document.querySelectorAll('[data-message-id]')[8];scroller.scrollTop=readerRow.getBoundingClientRect().top-scroller.getBoundingClientRect().top+20;window.readerTop=readerRow.getBoundingClientRect().top;const audio=document.createElement('audio');audio.controls=true;readerRow.append(audio);window.removedMedia=false;new MutationObserver(records=>{if(records.some(record=>[...record.removedNodes].some(node=>node===readerRow||node.contains?.(readerRow))))removedMedia=true;}).observe(document.querySelector('[data-account-messages]'),{childList:true});syntheticMessages[0].text='Updated synthetic earlier paragraph';syntheticMessages.push({id:crypto.randomUUID(),role:'user',text:'Second peer arrival',sources:[]});});
 await page.getByText('Second peer arrival',{exact:true}).waitFor({state:'attached',timeout:5500});
 const result=await page.evaluate(()=>({removedMedia,anchorDelta:Math.abs(readerRow.getBoundingClientRect().top-readerTop)}));assert.equal(result.removedMedia,false);assert.ok(result.anchorDelta<2,JSON.stringify(result));
});


test('reopening a loaded exact-version reference preserves the existing composer and reuses its message',async t=>{
 const {page}=await fixture(t);
 await page.evaluate(async()=>{
  window.source={record_id:ids.record,version:2,quote:'Exact old original'};
  syntheticMessages=[{id:ids.message,role:'user',text:'Existing reference context',sources:[source]}];
  await makeChat().open();
 });
 await page.getByRole('textbox',{name:'Message',exact:true}).fill('Keep this unsent draft');
 await page.evaluate(()=>chat.reference(source));
 assert.equal(await page.getByRole('textbox',{name:'Message',exact:true}).inputValue(),'Keep this unsent draft');
 assert.equal(await page.locator('.conversation-reference').count(),0);
 assert.equal(await page.evaluate(()=>document.activeElement.dataset.messageId),await page.evaluate(()=>ids.message));
 assert.equal(await page.evaluate(()=>calls.filter(row=>row.path==='/messages'&&row.body).length),0);
});
test('a failed message from another conversation leaves the current editor status and draft intact',async t=>{
 const {page}=await fixture(t);
 await page.evaluate(async()=>{
   const otherCID=crypto.randomUUID();
   await delivery.enqueueMessage({body:{text:'Synthetic pending elsewhere',conversation_id:otherCID}});
   delivery.dispose();
   const respond=request;
   window.request=async(path,opts)=>{
     if(path==='/messages'&&opts?.body?.conversation_id===otherCID)throw Object.assign(Error('Other conversation unavailable'),{status:409,code:'context_revision_conflict'});
     return respond(path,opts);
   };
   await makeChat().open();
 });
 await page.getByLabel('Message',{exact:true}).fill('Keep this draft');
 await page.getByText('Draft kept on this device · not sent.').waitFor();
 await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
 await page.waitForFunction(async()=>(await drafts.read('workspace-delivery-v1')).items[0]?.status==='failed');
 assert.equal(await page.getByLabel('Message',{exact:true}).inputValue(),'Keep this draft');
 assert.equal(await page.locator('.conversation-status').innerText(),'Draft kept on this device · not sent.');
 assert.equal(await page.locator('.conversation-pending').count(),0);
});

test('a queued typed reply rechecks the service before uploading an original and keeps its receipt across a downgrade',async t=>{
 const {page}=await fixture(t);
 const result=await page.evaluate(async()=>{
   const {WorkspaceDelivery}=await import('/workspace-delivery.mjs');
   let supported=false;
   const paths=[];
   const queue=WorkspaceDelivery({drafts,getIdentity:()=>identity,supportsTypedReplies:()=>supported,request:async(path,options)=>{
     paths.push(path);
     if(path==='/config')return {product:'Tormie',capabilities:supported?{typed_replies:true}:{}};
     return request(path,options);
   }});
   const job={body:{conversation_id:ids.conversation,reply_to_message_id:ids.message,text:'Retained original words',request_ai:false},media:[media()],key:crypto.randomUUID()};
   let denial;try{await queue.enqueueMessage(job);}catch(error){denial=error.code;}
   const empty=(await queue.list()).length,before=paths.slice();
   supported=true;await queue.enqueueMessage(job);const queued=(await queue.list())[0];
   supported=false;await queue.flush();const kept=(await queue.list())[0],during=paths.slice();
   supported=true;await queue.retry(kept.id);await queue.flush();const remaining=(await queue.list()).length;
   queue.dispose();
   return {denial,empty,before,during,remaining,original:queued.id,key:queued.key,keptID:kept.id,keptKey:kept.key,
     kind:kept.error.code,permanent:kept.error.permanent,bytes:[...new Uint8Array(await kept.media[0].blob.arrayBuffer())],
     frozen:kept.body.reply_to_message_id,sent:calls.filter(call=>call.path==='/messages').map(({key,body})=>({key,id:body.id,reply:body.reply_to_message_id}))};
 });
 assert.equal(result.denial,'typed_reply_unsupported');assert.equal(result.empty,0);assert.deepEqual(result.before,[]);
 assert.deepEqual(result.during,['/config']);assert.equal(result.kind,'typed_reply_unsupported');assert.equal(result.permanent,true);
 assert.equal(result.keptID,result.original);assert.equal(result.keptKey,result.key);assert.deepEqual(result.bytes,[0,255,17,30]);
 assert.equal(result.remaining,0);assert.deepEqual(result.sent,[{key:result.key,id:result.original,reply:result.frozen}]);
});

test('Mac chat keeps right-aligned questions inside the transcript after a long answer',async t=>{
  const {page}=await fixture(t);
  await page.addStyleTag({content:'*{box-sizing:border-box} body{margin:0;font:15px system-ui} #chat{height:100vh}'});
  await page.evaluate(async()=>{
    document.body.dataset.chatPage='';
    const message=(role,text)=>({id:crypto.randomUUID(),role,text});
    const latest=message('user','再写一首');
    syntheticMessages=[
      message('user','讲个故事。'),message('assistant','一场雪悄悄落下，'.repeat(45)),
      message('user','写一首小诗。'),message('assistant','**初雪**\n\n路灯亮了。'),latest
    ];
    const run={id:ids.run,conversation_id:ids.conversation,kind:'conversation',trigger_message_id:latest.id,status:'running'};
    window.syntheticRuns=[run];
    const transport=request;
    window.request=(path,options)=>path.startsWith('/runs/')?{run}:transport(path,options);
    await makeChat({source:'macos',chatPage:true}).open();
  });
  await page.locator('.conversation-reply-activity').waitFor();
  for(const width of [820,360,1280]){
    await page.setViewportSize({width,height:700});
    const bounds=await page.locator('[data-account-messages]').evaluate(list=>{
      const scroller=list.closest('.message-scroller');
      const {left,right}=list.getBoundingClientRect();
      const questions=[...list.querySelectorAll('.message.user')];
      return {overflow:scroller.scrollWidth-scroller.clientWidth,inside:questions.map(row=>{
        const box=row.getBoundingClientRect();
        return box.width>0 && box.left>=left-1 && Math.abs(right-box.right)<1;
      })};
    });
    assert.deepEqual(bounds,{overflow:0,inside:[true,true,true]},'chat width '+width+'px');
  }
});

test('Mac chat fits bubbles to text and keeps the tool disclosure outside the reply', async t => {
  const {page}=await fixture(t);
  await page.setViewportSize({width:420,height:800});
  await page.addStyleTag({content:'*{box-sizing:border-box} body{margin:0;font:15px system-ui} #chat{height:100vh}'});
  await page.evaluate(async()=>{
    document.body.dataset.chatPage='';
    const first={id:crypto.randomUUID(),role:'user',text:'找到了吗？'};
    const reply={id:ids.message,role:'assistant',text:'找到了。'};
    syntheticMessages=[first,reply,
      {id:crypto.randomUUID(),role:'user',text:'有哪些？'},
      {id:crypto.randomUUID(),role:'assistant',text:'两条笔记。\n\n- **散步**，写在上周五。\n- **阅读**，写在今天。'}];
    window.syntheticRuns=[{id:ids.run,kind:'conversation',status:'complete',trigger_message_id:first.id,message_id:reply.id,
      tool_requests:[{id:crypto.randomUUID(),connection_id:'tormie_cards',service:'Notes',tool:'tormie_notes_search',
        status:'complete',arguments:{query:'synthetic walk'},result:{items:[{preview:'Synthetic result'}]}}]}];
    await makeChat({source:'macos',chatPage:true}).open();
  });
  const user=page.locator('.message.user').first();
  const answer=page.locator('.message.assistant').first();
  const bubble=answer.locator(':scope > .message-body');
  const trace=answer.locator(':scope > .conversation-turn-tools');
  const background=node=>node.evaluate(n=>getComputedStyle(n).backgroundColor);
  const width=async()=>Math.round((await bubble.boundingBox()).width);
  const before=await width();
  assert.ok(before<130);
  assert.notEqual(await background(user),await background(bubble));
  assert.equal(await background(answer),'rgba(0, 0, 0, 0)');
  assert.equal(await bubble.evaluate(n=>getComputedStyle(n).padding),'7px 13px');
  const listBubble=page.locator('.message.assistant .message-body:has(ul)');
  assert.equal(await background(listBubble),await background(bubble));
  assert.equal(await listBubble.evaluate(n=>getComputedStyle(n).padding),'12px 15px');
  const radii=locator=>locator.evaluate(n=>[getComputedStyle(n).borderBottomLeftRadius,getComputedStyle(n).borderBottomRightRadius]);
  assert.deepEqual(await radii(bubble),['6px','17px']);
  assert.deepEqual(await radii(user),['17px','6px']);
  assert.ok(await page.locator('.message-body ul').evaluate(n=>parseFloat(getComputedStyle(n).paddingInlineStart)<22));
  await trace.locator('summary').first().click();
  assert.equal(await width(),before);
  const box=await bubble.boundingBox();
  assert.ok((await trace.boundingBox()).y>=box.y+box.height);
  const light=await background(bubble);
  await page.emulateMedia({colorScheme:'dark'});
  assert.notEqual(await background(bubble),light);
  assert.notEqual(await background(user),await background(bubble));
  await page.setViewportSize({width:340,height:740});
  assert.ok(await page.locator('[data-account-messages]').evaluate(n=>n.scrollWidth<=n.clientWidth+1));
});

test('Mac chat swaps voice and send in place and floats draft tools above the editor', async t => {
  const {page}=await fixture(t);
  await page.setViewportSize({width:420,height:660});
  await page.addStyleTag({url:'/capture-media.css'});
  await page.addStyleTag({content:'html,body {height:100%;margin:0;font:15px system-ui} #chat {height:calc(100vh - 12px);width:100%} * {box-sizing:border-box}'});
  await page.evaluate(async()=>{
    document.body.dataset.chatPage='';
    document.body.className='discussion-workspace';
    document.querySelector('#chat').className='discussion-detail';
    window.syntheticMessages=[
      {id:crypto.randomUUID(),role:'user',text:'What time did we pick for the walk?',status:'complete'},
      {id:ids.message,role:'assistant',text:'Six in the morning. You wanted to catch the sunrise.',status:'complete'}
    ];
    await makeChat({source:'macos',chatPage:true,liveCaptions:{enabled:true,start(){},device:{enabled:true,start(){}}},capabilities:{ai:true,shared_agent_conversation:true}}).open();
  });
  const mic=page.locator('.conversation-voice .capture-mic');
  const send=page.locator('.conversation-composer-actions > .solid-button');
  const input=page.locator('.conversation-composer textarea');
  const plus=page.locator('.conversation-attachments > summary');
  const panel=page.locator('.conversation-attachment-panel');
  await mic.waitFor({timeout:3000});
  const initial=await mic.boundingBox();
  assert.equal(await send.isVisible(),false);
  await input.fill('What should I bring?');
  assert.equal(await mic.isVisible(),false);
  assert.ok(Math.abs((await send.boundingBox()).x-initial.x)<2);
  const before=await plus.boundingBox();
  await plus.click();
  await panel.waitFor({timeout:3000});
  await panel.evaluate(el=>Promise.all(el.getAnimations().map(animation=>animation.finished)));
  const menu=await panel.boundingBox();
  assert.ok(menu.y>=0 && menu.y+menu.height<=(await input.boundingBox()).y);
  assert.deepEqual(await plus.boundingBox(),before);
  assert.equal(await panel.locator('[data-media-action=voice-draft]').isVisible(),true);
  await page.evaluate(()=>document.body.dispatchEvent(new FocusEvent('focusin',{bubbles:true})));
  await panel.locator('.conversation-recording-modes > summary').click({timeout:3000});
  assert.equal(await panel.locator('[data-media-action=voice-device]').isVisible(),true);
  await page.keyboard.press('Escape');
  await panel.waitFor({state:'hidden',timeout:2000});
  await input.fill('  ');
  assert.equal(await mic.isVisible(),true);
  await plus.click();
  await panel.waitFor({timeout:2000});
  assert.equal(await panel.locator('[data-media-action=voice-draft]').isVisible(),false);
  await input.click();
  await panel.waitFor({state:'hidden',timeout:2000});
  await input.fill('Synthetic follow-up');
  await send.click();
  await mic.waitFor({timeout:4000});
  await page.waitForFunction(()=>calls.some(c=>c.path==='/messages'),null,{timeout:4000});
  assert.equal(await input.inputValue(),'');
});

test('Mac Writing explains AI permission inline and copying never leaves a composer footer',async t=>{
  const {page}=await fixture(t);
  await page.evaluate(async()=>{
    document.body.dataset.chatPage='';
    document.body.className='discussion-workspace';
    document.querySelector('#chat').className='discussion-detail';
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async value=>{window.copied=value;}}});
    window.syntheticMessages=[];
    window.attempts=0;
    await makeChat({source:'macos',chatPage:true,target:{writing:true,readWritingDraft:()=> 'Synthetic excerpt'},
      capabilities:{ai:true,main_writing_draft:true,writing_draft_context:true},
      request:async(path,options)=>{
        if(path==='/config')return {capabilities:{main_writing_draft:true,writing_draft_context:true}};
        if(path==='/messages'){
          attempts++;
          throw Object.assign(new Error('Synthetic denial'),{code:'ai_consent_required',status:403});
        }
        return request(path,options);
      }}).open();
  });
  const input=page.locator('.conversation-composer textarea');
  assert.equal(await page.locator('.conversation-composer .chat-draft-option').count(),0);
  await input.fill('hi');
  await input.press('Enter');
  const disclosure=page.locator('.conversation-ai-permission');
  await disclosure.waitFor({timeout:5000});
  assert.match(await disclosure.innerText(),/Not sent · AI permission required/);
  assert.equal(await disclosure.getByText('Retry',{exact:true}).isVisible(),false);
  await disclosure.locator('summary').click();
  assert.match(await disclosure.innerText(),/writing excerpt/);
  await disclosure.getByRole('button',{name:'Copy message'}).click();
  await page.waitForFunction(()=>window.copied?.includes('hi'),null,{timeout:2500});
  assert.doesNotMatch(await page.locator('.conversation-composer').textContent(),/copied/i);
  assert.equal(await page.evaluate(()=>attempts),1);
  await disclosure.getByRole('button',{name:'Keep on this Mac'}).click();
  await page.getByText('Kept on this Mac · Not sent',{exact:true}).waitFor({timeout:3000});
  assert.equal(await page.evaluate(()=>attempts),1);
});

test('first AI send asks in chat, preserves a declined draft, then grants once without changing voice',async t=>{
  const {page}=await fixture(t);
  await page.setViewportSize({width:400,height:680});
  await page.addStyleTag({content:'html,body {height:100%;margin:0;font:15px system-ui} #chat {height:calc(100vh - 12px);width:100%} * {box-sizing:border-box}'});
  await page.evaluate(async()=>{
    document.body.dataset.chatPage='';
    document.body.className='discussion-workspace';
    document.querySelector('#chat').className='discussion-detail';
    window.syntheticMessages=[];
    window.grants=[];
    window.permission={user_id:ids.owner,ai_processing:false,voice_transcription:true,disclosure:{version:'1',
      ai:{provider:'DeepSeek',description:'Synthetic AI terms'},voice:{provider:'Synthetic voice'},terms:'Synthetic provider terms'}};
    window.startChat=async()=>makeChat({source:'macos',chatPage:true,capabilities:{ai:true,privacy_consent:true,continuous_chat:true},
      target:{writing:true,readWritingDraft:()=> 'Synthetic draft excerpt'},
      request:async(path,options)=>{
        if(path==='/privacy'){
          if(options.method==='PUT'){
            grants.push(options.body);
            permission.ai_processing=options.body.ai_processing;
          }
          return structuredClone(permission);
        }
        return request(path,options);
      }}).open();
    await startChat();
  });
  const input=page.locator('.conversation-composer textarea');
  const card=page.locator('.conversation-consent');
  const count=()=>page.evaluate(()=>calls.filter(c=>c.path==='/messages').length);
  await input.fill('Can you help me with this sentence?');
  await input.press('Enter');
  await card.waitFor({timeout:4000});
  assert.match(await card.innerText(),/DeepSeek/);
  assert.equal(await count(),0);
  if(process.env.TORMIE_CONSENT_PREVIEW)await page.screenshot({path:process.env.TORMIE_CONSENT_PREVIEW});
  await card.getByText('Not now').click();
  assert.equal(await input.inputValue(),'Can you help me with this sentence?');
  assert.equal(await page.evaluate(()=>grants.length),0);
  await input.press('Enter');
  await card.getByText('Enable & send').click({timeout:4000});
  await page.waitForFunction(()=>calls.some(c=>c.path==='/messages'),null,{timeout:4000});
  assert.equal(await count(),1);
  assert.deepEqual(await page.evaluate(()=>grants),[{ai_processing:true,ai_only:true,voice_transcription:true,disclosure_version:'1'}]);
  await input.fill('Second question');
  await input.press('Enter');
  await page.waitForFunction(()=>calls.filter(c=>c.path==='/messages').length===2,null,{timeout:4000});
  assert.equal(await card.count(),0);
  assert.equal(await page.evaluate(()=>grants.length),1);
  await page.evaluate(()=>{
    permission.ai_processing=false;
    permission.disclosure.version='2';
    const now=Date.now;
    Date.now=()=>now()+61000;
  });
  await input.fill('Synthetic question after a provider change');
  await input.press('Enter');
  await card.waitFor({timeout:4000});
  assert.equal(await count(),2);
  assert.equal(await page.evaluate(()=>grants.length),1);
  assert.equal(await input.inputValue(),'Synthetic question after a provider change');
});

test('a denied message stays local while a new authorized question sends, and account changes invalidate the card',async t=>{
  const {page}=await fixture(t);
  page.setDefaultTimeout(5000);
  await page.evaluate(async()=>{
    window.authorized=false;
    window.privacyCheck=false;
    window.sent=[];
    window.syntheticMessages=[];
    await makeChat({source:'macos',chatPage:true,capabilities:()=>({ai:true,privacy_consent:privacyCheck,continuous_chat:true}),
      request:async(path,options)=>{
        if(path==='/privacy'){
          if(options.method==='PUT')authorized=true;
          return {user_id:ids.owner,ai_processing:authorized,voice_transcription:false,disclosure:{version:'1',ai:{provider:'Synthetic'},voice:{provider:'Synthetic'}}};
        }
        if(path==='/messages'){
          sent.push(options.body.text);
          if(!authorized)throw Object.assign(new Error('Synthetic denial'),{code:'ai_consent_required',status:403});
        }
        return request(path,options);
      }}).open();
  });
  const input=page.locator('.conversation-composer textarea');
  await input.fill('Previous question');
  await input.press('Enter');
  await page.locator('.conversation-ai-permission').waitFor();
  await page.evaluate(()=>window.privacyCheck=true);
  await input.fill('New question');
  await input.press('Enter');
  await page.getByText('Enable & send',{exact:true}).click();
  await page.waitForFunction(()=>sent.length===2);
  assert.deepEqual(await page.evaluate(()=>sent),['Previous question','New question']);
  await page.locator('.conversation-ai-permission summary').click();
  await page.evaluate(()=>window.authorized=false);
  await page.getByText('Review & retry',{exact:true}).click();
  const retry=page.getByText('Enable & retry',{exact:true});
  await retry.waitFor();
  await retry.evaluate(element=>{identity.generation++;element.click();});
  await retry.waitFor({state:"detached"});
  assert.equal(await page.evaluate(()=>authorized),false);
  assert.equal(await page.evaluate(()=>sent.length),2);
});

test('Mac Agent picker separates unavailable contacts and never forwards drafts to an ACP chat',async t=>{
  const {page}=await fixture(t);
  await page.setViewportSize({width:440,height:708});
  await page.evaluate(async()=>{
    window.external=[];
    window.syntheticMessages=[];
    const agents=[{id:'tormie',name:'Tormie'}, {id:'one',name:'Codex',location:'mac',kind:'codex',host_name:'Studio',status:'online'},
      {id:'two',name:'Pi',kind:'pi',location:'mac',status:'offline'},
      {id:'qa',name:'Synthetic GET-537 production QA'},{id:'qa2',name:'Synthetic GET-537 production QA'}];
    await makeChat({source:'macos',chatPage:true,capabilities:{ai:true,shared_agent_conversation:true,continuous_chat:true},
      request:(path,options)=>path==='/conversation-agents'?{agents}:request(path,options),
      agentBridge:{
        authorize:async(operation,id)=>{external.push({operation,id});return {key:'local',name:'Codex'};},
        request:async(operation,input)=>{
          external.push({operation,input});
          if(operation==='list')return {canInstall:false,agents:[{id:'codex-acp',name:'Codex',installed:true}]};
          if(operation==='send')return {state:'running',text:'Hello'};
          if(operation==='read')return {state:'complete',text:'Hello there'};
          return {};
        }
      }}).open();
  });
  const trigger=page.locator('.asw-trigger'),menu=page.locator('.asw-menu'),dialog=page.locator('.asw-dialog');
  const input=page.getByRole('textbox',{name:'Message',exact:true});
  await input.fill('Private synthetic draft');
  await trigger.click();
  await menu.getByText('Studio').click();
  assert.equal(await trigger.textContent(),'Codex');
  await trigger.click();
  await menu.locator('.asw-direct').waitFor();
  assert.equal(await menu.locator('button.asw-row:visible').count(),3);
  await menu.locator('summary').click();
  assert.equal(await menu.locator('button.asw-row:visible').count(),6);
  assert.equal(await menu.locator('button.asw-row:disabled').count(),1);
  await menu.getByText('Connect Agent').click();
  await dialog.getByRole('button',{name:'Connect',exact:true}).click();
  const prompt=dialog.locator('textarea');
  assert.equal(await prompt.inputValue(),'');
  await prompt.fill('Hi');await prompt.press('Enter');
  await dialog.getByText('Hello there').waitFor();
  assert.deepEqual(await page.evaluate(()=>external.filter(e=>e.operation==='send')),[{operation:'send',input:{message:'Hi',key:'local'}}]);
  await page.keyboard.press('Escape');
  await dialog.waitFor({state:'hidden'});
  assert.equal(await page.evaluate(()=>external.at(-1).operation),'close');
  assert.equal(await input.inputValue(),'Private synthetic draft');
});

test('chat retries transient run reads silently and never submits the message again',async t=>{
 const {page}=await fixture(t);
 await page.evaluate(async()=>{
  const transport=request;
  window.polls=0;
  window.request=async(path,options)=>{
   if(path.startsWith('/runs/')){
    if(++polls<3)throw Error('Transient network failure');
    syntheticMessages=[{id:ids.message,role:'assistant',text:'Recovered answer',status:'complete'}];
    return {run:{id:ids.run,status:'complete',message_id:ids.message}};
   }
   return transport(path,options);
  };
  await makeChat({chatPage:true}).open();
 });
 const input=page.getByRole('textbox',{name:'Message',exact:true});
 await input.fill('Synthetic recovery');await input.press('Enter');
 await page.waitForFunction(()=>window.polls>=1);
 assert.equal(await page.getByText(/updates paused/i).count(),0);
 await page.getByText('Recovered answer').waitFor({timeout:12000});
 assert.equal(await page.evaluate(()=>calls.filter(c=>c.path==='/messages').length),1);
});

test('chat opens private MCP installation locally and requires explicit review',async t=>{
 const {page}=await fixture(t);
 await page.evaluate(async()=>{
  const transport=request;
  window.request=async(path,options)=>{
   if(path==='/connection-requests'){window.proposal=options.body;return {request:{id:ids.run}};}
   if(path==='/connection-requests/'+ids.run)return {request:{id:ids.run,kind:'setup',agent_id:'tormie',service_name:'Synthetic Docs',proposal,status:'awaiting_review',requires_credential:true}};
   return transport(path,options);
  };
  await makeChat({chatPage:true,capabilities:{ai:true,connection_management:true}}).open();
 });
 const input=page.getByRole('textbox',{name:'Message',exact:true});
 await input.fill('/mcp');await input.press('Enter');
 const dialog=page.getByRole('dialog');
 await dialog.getByLabel('Name',{exact:true}).fill('Synthetic Docs',{timeout:5000});
 await dialog.getByLabel('Public HTTPS endpoint').fill('https://example.invalid/mcp');
 await dialog.getByLabel('Authentication').selectOption('bearer');
 await dialog.getByText('Review connection').click();
 assert.equal(await dialog.getByLabel('Service token').getAttribute('type'),'password');
 await dialog.getByLabel('Service token').fill('synthetic-not-in-chat',{timeout:5000});
 await dialog.getByText('Close',{exact:true}).click();
 assert.equal(await page.evaluate(()=>calls.filter(c=>c.path==='/messages').length),0);
 assert.equal(await page.evaluate(()=>JSON.stringify(proposal).includes('synthetic-not-in-chat')),false);
});

test('chat review button uses a service receipt and grants only explicitly checked tools',async t=>{
 const {page}=await fixture(t);
 await page.evaluate(async()=>{
  const transport=request;
  window.syntheticRuns=[{id:ids.run,message_id:ids.message,status:'complete',kind:'conversation',connection_reviews:[ids.record]}];
  window.request=async(path,options)=>{
   const base='/connection-requests/'+ids.record;
   const review={id:ids.record,kind:'setup',agent_id:'tormie',agent_name:'Tormie',proposal:{},service_name:'Synthetic Docs',
     revision:1,agent_revision:2,status:'connection_created',connection:{generation:4,status:'connected',tools:[{name:'read',schemaHash:'a'},{name:'delete',schemaHash:'b'}]}};
   if(path===base)return {request:review};
   if(path===base+'/grant'){window.grant=options.body;return {request:{...review,status:'complete'}};}
   return transport(path,options);
  };
  await makeChat({chatPage:true,capabilities:{ai:true,connection_management:true}}).open();
 });
 await page.getByRole('button',{name:'Review connection',exact:true}).click({timeout:4000});
 await page.getByLabel('read',{exact:true}).check({timeout:4000});
 await page.getByRole('button',{name:'Grant selected tools'}).click();
 await page.getByText('Access saved.',{exact:false}).waitFor({timeout:4000});
 assert.deepEqual(await page.evaluate(()=>window.grant),{expected_revision:1,expected_generation:4,expected_agent_revision:2,tools:['read'],schema_hashes:{read:'a'}});
});

for(const mismatch of [false,true]) test(`verified lost receipt releases three queued sends ${mismatch?'after a mismatched inspection':'automatically'} without replaying the saved question`,async t=>{
  const {page}=await fixture(t);
  await page.evaluate(async mismatch=>{
    window.syntheticMessages=[];
    window.sentIDs=[];
    window.verify=!mismatch;
    await makeChat({source:'macos',chatPage:true,request:async(path,options)=>{
      if(path.endsWith('/inspection')){
        const message=syntheticMessages[0];
        return {message:verify?message:{...message,user_id:crypto.randomUUID()}};
      }
      if(path!=='/messages')return request(path,options);
      const message={...options.body,role:'user',user_id:ids.owner,status:'complete'};
      sentIDs.push(message.id);
      if(!syntheticMessages.some(m=>m.id===message.id))syntheticMessages.push(message);
      if(message.id===sentIDs[0])throw Object.assign(new Error('Lost response'),{status:503});
      return {message,run:{status:'not_requested'}};
    }}).open();
  },mismatch);
  const input=page.getByRole('textbox',{name:'Message'});
  for(let i=0;i<4;i++){
    await input.fill('Synthetic queued '+i);
    await input.press('Enter');
    await page.getByText('Synthetic queued '+i,{exact:true}).waitFor();
  }
  if(mismatch){
    await page.getByRole('button',{name:'Retry delivery'}).waitFor({timeout:10000});
    await page.waitForFunction(()=>document.body.innerText.includes('Resolve the earlier message first.'));
    assert.equal(await page.getByText('Sending…',{exact:true}).isVisible(),false);
    assert.equal(await page.evaluate(()=>new Set(sentIDs).size),1);
    await page.evaluate(async()=>{verify=true;await chat.refresh();});
  }
  await page.waitForFunction(()=>sentIDs.length===6,null,{timeout:8000});
  await page.locator('[data-pending-message-id]').first().waitFor({state:'detached',timeout:3000});
  assert.equal(await page.evaluate(async()=> (await delivery.list()).length),0);
  const result=await page.evaluate(()=>({ids:sentIDs.slice(),saved:syntheticMessages.map(m=>m.id)}));
  assert.equal(result.ids.length,6);
  assert.deepEqual(result.ids.slice(2),result.saved);
  assert.equal(await page.getByRole('button',{name:'Retry delivery'}).count(),0);
});

test('failed goal explains the timeout in its turn without leaking provider output or offering an unsafe retry',async t=>{
  const {page}=await fixture(t);
  await page.evaluate(async()=>{
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async value=>{window.copied=value;}}});
    window.syntheticMessages=[{id:ids.message,role:'user',text:'Synthetic long goal',status:'complete'}];
    window.syntheticRuns=[{id:ids.run,kind:'conversation',trigger_message_id:ids.message,status:'failed',attempt:2,
      goal:{state:'failed',events:[]},error:{code:'provider_timeout',message:'synthetic-private-diagnostic'},can_retry:false}];
    await makeChat({source:'macos',chatPage:true,capabilities:{ai:true,conversation_run_retry:true}}).open();
  });
  const reply=page.locator('.chat-turn-status .message.assistant .message-body');
  await reply.waitFor({timeout:3000});
  assert.equal(await reply.innerText(),'The goal timed out after 2 attempts. Your message is saved.');
  assert.doesNotMatch(await page.locator('body').innerText(),/synthetic-private-diagnostic|Retry reply|Sending…/);
  const requestID=await page.evaluate(()=>ids.run);
  await page.getByRole('button',{name:'Copy request ID'}).click();
  assert.equal(await page.evaluate(()=>copied),requestID);
  await page.getByRole('button',{name:'Copy diagnostic log'}).click();
  assert.deepEqual(await page.evaluate(()=>JSON.parse(copied)),{
    run_id:requestID,status:'failed',error_code:'provider_timeout',steps:[]
  });
});

test('expired reply polling shows an inline explanation without resending',async t=>{
  const {page}=await fixture(t);
  await page.evaluate(async()=>{
    window.syntheticMessages=[{id:ids.message,role:'user',text:'Synthetic earlier question',status:'complete'}];
    window.syntheticRuns=[{id:ids.run,kind:'conversation',trigger_message_id:ids.message,status:'running'}];
    await makeChat({source:'macos',chatPage:true,request:async(path,options)=>{
      if(path.startsWith('/runs/'))throw Object.assign(new Error('synthetic-internal'),{status:401});
      return request(path,options);
    }}).open();
  });
  const notice=page.locator('.chat-turn-status .message.assistant .message-body');
  await notice.waitFor({timeout:4000});
  assert.match(await notice.innerText(),/session expired/);
  assert.equal(await page.evaluate(()=>calls.filter(c=>c.path==='/messages').length),0);
  assert.doesNotMatch(await page.locator('body').innerText(),/Thinking…|synthetic-internal/);
});

test('a live writing task reports actual reading progress in its own turn and Stop keeps an unsent follow-up',async t=>{
  const {page}=await fixture(t);
  await page.setViewportSize({width:360,height:700});
  await page.addStyleTag({content:'body{margin:0;font:15px system-ui}*{box-sizing:border-box}#chat{height:100vh}'});
  await page.evaluate(async()=>{
    document.body.className='card-discussion-pane';
    const prompt={id:ids.message,role:'user',text:'Review the synthetic notes.',status:'complete'};
    const later={id:crypto.randomUUID(),role:'user',text:'A later message.',status:'complete'};
    window.syntheticMessages=[prompt,later];
    const run={id:ids.run,trigger_message_id:prompt.id,conversation_id:ids.conversation,
      kind:'conversation',status:'running',analysis_coverage:{inspected_records:6,matched_records:15,missing_text:0}};
    window.syntheticRuns=[run];
    window.cancels=[];
    await makeChat({source:'macos',contextBar:document.createElement('div'),
      target:{kind:'daily',writing:true,conversationID:ids.conversation,readWritingDraft:()=>''},
      capabilities:{ai:true,conversation_run_retry:true,continuous_chat:true},
      request:async(path,options)=>{
        if(path==='/runs/'+ids.run+'/cancel'){
          cancels.push([path,options.method]);
          window.syntheticRuns=[{...run,status:'cancelled'}];
          return {run:syntheticRuns[0]};
        }
        if(path==='/runs/'+ids.run)return {run:syntheticRuns[0]};
        return request(path,options);
      }
    }).open();
  });
  const progress=page.locator('.message.user:first-of-type + .chat-turn-status .conversation-reply-activity');
  await progress.getByText('Reading notes · 6 / 15').waitFor();
  const summary=page.locator('.chat-turn-status .chat-commentary');
  assert.match(await summary.innerText(),/all 15 matching notes/);
  if(process.env.TORMIE_UI_EVIDENCE_DIR)await page.screenshot({path:join(process.env.TORMIE_UI_EVIDENCE_DIR,'draft-scan.png')});
  // Replacing the parent on each poll would restart every animation.
  const orbit=progress.locator('.reply-comet');
  await orbit.evaluate(node=>{window.originalOrbit=node.getAnimations()[0];});
  await page.evaluate(async()=>{syntheticRuns[0].status='pending';syntheticRuns[0].analysis_coverage.inspected_records=9;await chat.refresh();});
  await progress.getByText('Reading notes · 9 / 15').waitFor();
  await page.evaluate(async()=>{syntheticRuns[0].status='running';await chat.refresh();});
  assert.ok(await orbit.evaluate(node=>window.originalOrbit && node.getAnimations()[0]===window.originalOrbit));
  const input=page.getByRole('textbox',{name:'Message',exact:true});
  await input.fill('Keep my third thought');
  await page.evaluate(()=>{syntheticRuns[0].goal={state:'running',events:[{kind:'review_started'}]};});
  await progress.getByText('Checking the answer…').waitFor();
  await page.getByRole('button',{name:'Stop reply',exact:true}).click();
  await page.getByText('Reply cancelled',{exact:true}).waitFor();
  assert.equal(await summary.count(),0);
  assert.equal(await page.locator('.reply-orbit:visible,.reply-portrait:visible').count(),0);
  assert.equal(await input.inputValue(),'Keep my third thought');
  assert.equal(await page.getByRole('button',{name:'Stop reply',exact:true}).count(),0);
  assert.deepEqual(await page.evaluate(()=>cancels),[['/runs/60000000-0000-4000-8000-000000000001/cancel','POST']]);
  assert.equal(await page.evaluate(()=>calls.some(c=>c.path==='/messages')),false);
});

test('a committed timeline receipt keeps progress visible and replaces only the partial reply', async t=>{
  const {page}=await fixture(t);
  await page.setViewportSize({width:360,height:700});
  await page.addStyleTag({content:'body{margin:0;font:15px system-ui}*{box-sizing:border-box}#chat{height:100vh}'});
  await page.evaluate(async()=>{
    const question={id:crypto.randomUUID(),user_id:ids.owner,conversation_id:ids.conversation,
      role:'user',text:'Synthetic question',status:'complete',sync_tag:'q'.repeat(22)};
    const running={id:ids.run,kind:'conversation',conversation_id:ids.conversation,
      status:'running',commentary:['I’ll check the dates first.','One entry looks back at an earlier year.'],partial_text:'Provisional',trigger_message_id:question.id};
    const message={...question,id:ids.message,role:'assistant',text:'Canonical reply',
      trigger_message_id:question.id,sync_tag:'m'.repeat(22)};
    const run={...running,status:'complete',message_id:message.id,sync_tag:'r'.repeat(22)};
    const api=window.request;
    window.historyReads=[];
    const held=new Promise(resolve=>window.releaseReceipt=resolve);
    await makeChat({chatPage:true,capabilities:{ai:true,chat_timeline:true,continuous_chat:true},request:async(path,options)=>{
      if(path.startsWith('/messages?')){
        historyReads.push(new URLSearchParams(path.split('?')[1]).get('timeline'));
        if(historyReads.length===1)return {conversation_id:ids.conversation,messages:[question],runs:[running]};
        return {conversation_id:ids.conversation,timeline:{messages:[question.sync_tag,message.sync_tag],runs:[run.sync_tag]},messages:[],runs:[]};
      }
      if(path==='/runs/'+ids.run+'?receipt=1'){await held;return {run,message};}
      return api(path,options);
    }}).open();
  });
  await page.getByText('Provisional',{exact:true}).waitFor();
  const updates=page.locator('.chat-commentary p');
  assert.equal(await updates.count(),2);
  assert.ok(await updates.first().isVisible());
  assert.ok(await updates.last().evaluate(p=>p.getBoundingClientRect().right<=innerWidth));
  // Live progress speaks in the same reply bubble as the answer, not a quote rule.
  const live=await updates.first().evaluate(p=>{const s=getComputedStyle(p),reply=getComputedStyle(document.querySelector('.chat-turn-status .message.partial-reply > .message-body'));return {rule:s.borderLeftWidth,radius:s.borderRadius,replyRadius:reply.borderRadius,fill:s.backgroundColor,replyFill:reply.backgroundColor};});
  assert.equal(live.rule,'0px');
  assert.equal(live.radius,live.replyRadius);
  assert.equal(live.fill,live.replyFill);
  if(process.env.TORMIE_UI_EVIDENCE_DIR)await page.screenshot({path:join(process.env.TORMIE_UI_EVIDENCE_DIR,'progress-live.png')});
  await page.evaluate(()=>releaseReceipt());
  await page.getByText('Canonical reply',{exact:true}).waitFor();
  assert.equal(await page.locator('.partial-reply').count(),0);
  assert.deepEqual(await page.evaluate(()=>historyReads),['0']);
  assert.equal(await page.locator('.chat-commentary summary').count(),0);
  assert.deepEqual(await updates.allInnerTexts(),['I’ll check the dates first.','One entry looks back at an earlier year.']);
  assert.ok(await updates.first().isVisible());
  assert.ok(await updates.last().isVisible());
  assert.equal(await page.locator('.message-body .chat-commentary').count(),0);
  if(process.env.TORMIE_UI_EVIDENCE_DIR)await page.screenshot({path:join(process.env.TORMIE_UI_EVIDENCE_DIR,'progress-done.png')});
  await page.evaluate(()=>chat.refresh());
  assert.deepEqual(await page.evaluate(()=>historyReads.at(-1).split('.')),['q'.repeat(22),'m'.repeat(22),'r'.repeat(22)]);
  assert.equal(await page.locator('.chat-commentary p:visible').count(),2);
  assert.equal(await page.getByText('Canonical reply',{exact:true}).count(),1);
  assert.equal(await page.getByText('Synthetic question',{exact:true}).count(),1);
});

for(const entry of ['chat','directory'])test('Mac chat history shows separate updates and copies only the answer via '+entry, async t=>{
  const {page}=await fixture(t);
  await page.setViewportSize({width:960,height:720});
  await page.addStyleTag({url:'/capture-media.css'});
  await page.addStyleTag({content:'html,body{height:100%;margin:0;font:15px system-ui}*{box-sizing:border-box}#chat{width:100%}'});
  await page.evaluate(async entry=>{
    const chatPage=entry==='chat';
    document.body.className='discussion-workspace';
    document.querySelector('#chat').className='discussion-detail';
    if(chatPage)document.body.dataset.chatPage='';
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async value=>{window.copied=value;}}});
    const question={id:crypto.randomUUID(),role:'user',text:'最近都去了哪些公园？'};
    const answer={id:ids.message,role:'assistant',text:'去了两处，西山公园和湖滨公园。'};
    window.syntheticMessages=[question,answer];
    window.syntheticRuns=[{id:ids.run,kind:'conversation',status:'complete',trigger_message_id:question.id,
      message_id:answer.id,commentary:['我先看看这个月的散步记录。','找到了三次散步，其中两次去了同一个公园。']}];
    await makeChat({source:'macos',chatPage,target:{kind:'topic',conversationID:ids.conversation}}).open();
  },entry);
  const row=page.locator('.message.assistant[data-message-id]');
  const bubbles=row.locator('.chat-commentary > p, .message-body');
  assert.deepEqual(await bubbles.allInnerTexts(),['我先看看这个月的散步记录。','找到了三次散步，其中两次去了同一个公园。','去了两处，西山公园和湖滨公园。']);
  const [first,second,answer]=await bubbles.evaluateAll(nodes=>nodes.map(node=>{
    const {x,y,bottom}=node.getBoundingClientRect();
    const {backgroundColor,borderRadius,padding,fontSize,lineHeight}=getComputedStyle(node);
    return {y,bottom,style:{x,backgroundColor,borderRadius,padding,fontSize,lineHeight}};
  }));
  assert.deepEqual(first.style,answer.style);
  assert.deepEqual(second.style,answer.style);
  assert.notEqual(first.style.backgroundColor,'rgba(0, 0, 0, 0)');
  assert.equal(await row.evaluate(node=>getComputedStyle(node).backgroundColor),'rgba(0, 0, 0, 0)');
  assert.ok(second.y>first.bottom && answer.y>second.bottom);
  assert.equal(second.y-first.bottom,answer.y-second.bottom);
  if(process.env.TORMIE_UI_EVIDENCE_DIR)await page.screenshot({path:join(process.env.TORMIE_UI_EVIDENCE_DIR,'progress-history-'+entry+'.png')});
  await row.locator('.conversation-message-menu summary').click();
  await row.getByRole('button',{name:'Copy',exact:true}).click();
  assert.equal(await page.evaluate(()=>copied),'Tormie:\n去了两处，西山公园和湖滨公园。');
  await page.setViewportSize({width:375,height:740});
  await row.locator('.conversation-message-menu summary').click();
  await row.getByRole('button',{name:'Reply',exact:true}).click();
  const quote=page.locator('.conversation-reply-context');
  assert.equal(await quote.locator('blockquote').innerText(),'去了两处，西山公园和湖滨公园。');
  const remove=quote.getByRole('button',{name:'Remove reply'});
  const title=await quote.locator('strong').boundingBox(),action=await remove.boundingBox();
  assert.ok(action.y<title.y+title.height && action.x>=title.x+title.width);
  await remove.click({timeout:5000});
  await quote.waitFor({state:'detached',timeout:3000});
  assert.equal(await page.evaluate(()=>calls.some(c=>c.path==='/messages')),false);
});

test('chat file preview stays local, falls back for undecodable photos and closes with its account',async t=>{
 const {page}=await fixture(t);
 await page.addStyleTag({url:'/capture-media.css'});
 await page.evaluate(()=>makeChat({chatPage:true}).open());
 const picker=page.getByLabel('Choose original files',{exact:true});
 await picker.setInputFiles([
  {name:'Synthetic image.heic',mimeType:'image/heic',buffer:Buffer.from([0,1,2])},
  {name:'Synthetic track.wav',mimeType:'audio/wav',buffer:Buffer.from([3,4,5])},
 ]);
 const list=page.locator('.chat-attachment-list');
 await list.getByText('Synthetic image.heic',{exact:true}).waitFor();
 await list.getByText('Synthetic track.wav',{exact:true}).waitFor();
 await list.getByRole('button',{name:'Preview Synthetic track.wav'}).click();
 const dialog=page.getByRole('dialog',{name:'Preview Synthetic track.wav'});
 await dialog.getByRole('button',{name:'Create transcript'}).waitFor();
 const data=await dialog.getByRole('link',{name:'Download original'}).evaluate(async link=>
  [...new Uint8Array(await (await fetch(link.href)).arrayBuffer())]);
 assert.deepEqual(data,[3,4,5]);
 assert.deepEqual(await page.evaluate(()=>calls.filter(c=>['/assets','/messages','/voice/transcribe'].includes(c.path))),[]);
 await page.evaluate(async()=>{identity=null;await chat.refresh();});
 await dialog.waitFor({state:'detached'});
 assert.equal(await list.locator('li').count(),0);
});

for(const mode of ['complete','disconnect','cancel','account','stall'])test('live chat SSE '+mode+' preserves the owner and commits at most once',async t=>{
 const {page}=await fixture(t);
 await page.evaluate(async mode=>{
   const question={id:crypto.randomUUID(),user_id:ids.owner,conversation_id:ids.conversation,role:'user',status:'complete',text:'Synthetic stream test'};
   const run={id:ids.run,conversation_id:ids.conversation,kind:'conversation',trigger_message_id:question.id,status:'running',partial_text:''};
   const message={...question,id:ids.message,role:'assistant',trigger_message_id:question.id,text:'雪花飘落。'};
   const saved={message,run:{...run,status:'complete',message_id:message.id,partial_text:message.text}};
   const api=window.request;
   window.trace={reads:0,streams:0,posts:0,polls:0};
   await makeChat({chatPage:true,capabilities:{ai:true,chat_timeline:true,chat_run_events:true,continuous_chat:true},request:async(path,options={})=>{
     if(path.startsWith('/messages?')){trace.reads++;return {conversation_id:ids.conversation,messages:[question],runs:[run]};}
     if(path==='/runs/'+ids.run+'/events'){
       trace.streams++;
       options.signal.addEventListener('abort',()=>{trace.stopped=true;});
       const stream=new ReadableStream({start(controller){
         const emit=data=>{for(const byte of new TextEncoder().encode('data: '+JSON.stringify(data)+'\r\n\r\n'))controller.enqueue(new Uint8Array([byte]));};
         emit({run});emit({id:ids.run,from:0,append:'雪花'});emit({id:ids.run,from:2,append:'飘'});
         window.finishStream=()=>{
           if(mode==='disconnect')controller.close();
           else if(mode==='cancel')emit({run:{...run,status:'cancelled'}});
           else emit(saved);
         };
       }});
       return new Response(stream,{headers:{'Content-Type':'text/event-stream'}});
     }
     if(path==='/runs/'+ids.run+'?receipt=1'){trace.polls++;return saved;}
     if(options.method==='POST')trace.posts++;
     return api(path,options);
   }}).open();
 },mode);
 await page.locator('.partial-reply .message-body').filter({hasText:'雪花飘'}).waitFor();
 await page.evaluate(mode=>{if(mode==='account'){identity={...identity,generation:2};chat.dispose();}else if(mode!=='stall')finishStream();},mode);
 await page.waitForFunction(()=>trace.stopped);
 if(['complete','disconnect','stall'].includes(mode)){
   await page.locator('[data-message-id] > .message-body').filter({hasText:'雪花飘落。'}).waitFor();
   assert.equal(await page.getByText('Synthetic stream test',{exact:true}).count(),1);
   assert.equal(await page.locator('.partial-reply').count(),0);
 }else assert.equal(await page.getByText('雪花飘落。',{exact:true}).count(),0);
 assert.deepEqual(await page.evaluate(()=>trace),{reads:1,streams:1,posts:0,polls:['disconnect','stall'].includes(mode)?1:0,stopped:true});
});

for(const source of ['web','macos'])test('chat bubbles grow at intentional breaks and reconcile once on '+source,async t=>{
  const {page}=await fixture(t);
  await page.setViewportSize({width:390,height:680});
  await page.addStyleTag({content:'body{margin:0;font:15px system-ui}*{box-sizing:border-box}#chat{height:100vh}'});
  await page.evaluate(async source=>{
    const prompt={id:crypto.randomUUID(),role:'user',text:'昨晚又熬到两点。'};
    const later={id:crypto.randomUUID(),role:'user',text:'今天就想早点睡。'};
    window.syntheticMessages=[prompt,later];
    window.live={id:ids.run,kind:'conversation',conversation_id:ids.conversation,trigger_message_id:later.id,
      steering_revision:1,status:'running',partial_text:'那今晚就先把闹钟往前挪。'};
    syntheticMessages.forEach(m=>{m.conversation_id=ids.conversation;m.status='complete';});
    window.syntheticRuns=[live];
    const transport=request;
    await makeChat({source,chatPage:true,capabilities:{ai:true,continuous_chat:true,chat_steering:true},
      request:async(path,opts)=>path.startsWith('/runs/')?{run:structuredClone(live)}:transport(path,opts)}).open();
  },source);
  const live=page.locator('.partial-reply .message-body');
  await live.waitFor();
  const first=await live.boundingBox();
  await page.evaluate(()=>{live.partial_text+='\n\n\n**睡前半小时**响，提醒自己收工。';});
  const pieces=live.locator('.reply-piece');
  await pieces.nth(1).waitFor();
  assert.equal(await live.evaluate(el=>getComputedStyle(el).backgroundColor),'rgba(0, 0, 0, 0)');
  const top=await pieces.first().boundingBox(),bottom=await pieces.last().boundingBox();
  assert.equal(top.x,first.x);
  assert.equal(top.width,first.width);
  assert.ok(bottom.y>=top.y+top.height+4);
  assert.equal(await pieces.last().locator('strong').innerText(),'睡前半小时');
  await page.evaluate(()=>{
    live.status='complete';live.message_id=ids.message;
    syntheticMessages.push({id:ids.message,role:'assistant',text:live.partial_text,status:'complete',
      conversation_id:ids.conversation,trigger_message_id:live.trigger_message_id});
  });
  const saved=page.locator('.assistant[data-message-id] .reply-piece');
  await saved.nth(1).waitFor();
  await live.waitFor({state:'detached'});
  await page.evaluate(()=>chat.refresh());
  assert.equal(await saved.count(),2);
  assert.equal(await page.locator('.assistant[data-message-id] .conversation-message-menu').count(),1);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  if(process.env.TORMIE_UI_EVIDENCE_DIR){
    const edge=await saved.last().boundingBox();
    await page.screenshot({path:join(process.env.TORMIE_UI_EVIDENCE_DIR,'chat-synthetic-'+source+'.png'),
      clip:{x:0,y:0,width:390,height:Math.ceil(edge.y+edge.height+16)}});
  }
});

test('chat bubbles preserve ordinary paragraphs, fenced code, nested lists and Markdown links',async()=>{
  const {chatReplyMarkdown,markdown}=await import('../../apps/web/workspace-markdown.mjs');
  for(const source of ['One.\n\nTwo.','First.\nSecond.','~~~js\nfoo\n\n\nbar\n~~~',
    '- first\n\n\n  still inside\n- second','a | b\n---|---\n1 | 2\n\n\nAfter table.']){
    assert.equal(chatReplyMarkdown(source),markdown(source));
  }
  const joined=chatReplyMarkdown('See [this][link].\n\n\nNext.\n\n[link]: https://example.invalid/');
  assert.match(joined,/href="https:\/\/example.invalid\//);
  assert.equal(joined.match(/class="reply-piece"/g).length,2);
});

test('quick plain sends share one composer sequence only on a steering service',async t=>{
  const {page}=await fixture(t);
  await page.evaluate(async()=>{
    window.syntheticMessages=[];
    await makeChat({chatPage:true,capabilities:{ai:true,continuous_chat:true,chat_steering:true}}).open();
  });
  const input=page.getByRole('textbox',{name:'Message',exact:true});
  for(const text of ['Synthetic trip','By train']){
    await input.fill(text);
    await input.press('Enter');
    await page.waitForFunction(text=>calls.some(c=>c.path==='/messages'&&c.body.text===text),text);
  }
  const sends=await page.evaluate(()=>calls.filter(c=>c.path==='/messages').map(c=>c.body));
  assert.equal(sends.length,2);
  assert.ok(sends[0].chat_sequence && sends[0].accept_while_replying);
  assert.equal(sends[1].chat_sequence,sends[0].chat_sequence);
  assert.notEqual(sends[0].id,sends[1].id);
});

test('a live follow-up moves the existing SSE reply and ignores the previous revision in flight',async t=>{
  const {page}=await fixture(t);
  await page.evaluate(async()=>{
    window.syntheticMessages=[];
    window.connections=0;
    const transport=request;
    await makeChat({chatPage:true,capabilities:{ai:true,continuous_chat:true,chat_steering:true,chat_run_events:true,chat_timeline:true},
      request:async(path,opts)=>{
        if(path==='/messages'){
          const {message}=await transport(path,opts);
          syntheticMessages.push(message);
          const run={id:ids.run,kind:'conversation',status:'running',conversation_id:message.conversation_id,
            trigger_message_id:message.id,partial_text:'',steering_revision:syntheticMessages.length-1};
          window.syntheticRuns=[run];
          return {message,run};
        }
        if(path==='/runs/'+ids.run+'/events'){
          connections++;
          const stream=new ReadableStream({start(controller){
            const first=syntheticRuns[0];
            const emit=data=>controller.enqueue(new TextEncoder().encode('data: '+JSON.stringify(data)+'\n\n'));
            emit({run:{...first,partial_text:'An early flight'}});
            window.late=()=>emit({id:ids.run,from:15,append:' is available'});
            window.resume=()=>{
              emit({run:syntheticRuns[0]});
              emit({id:ids.run,from:0,append:'By train.\n\n\nAfter lunch.'});
            };
          }});
          return new Response(stream,{headers:{'Content-Type':'text/event-stream'}});
        }
        return transport(path,opts);
      }}).open();
  });
  const input=page.getByRole('textbox',{name:'Message',exact:true});
  const send=async text=>{await input.fill(text);await input.press('Enter');};
  await send('Plan a synthetic trip');
  await page.getByText('An early flight',{exact:true}).waitFor();
  await send('Take the train after lunch');
  await page.waitForFunction(()=>syntheticMessages.length===2);
  const trigger=await page.evaluate(()=>syntheticMessages[1].id);
  const current=page.locator('[data-message-id="'+trigger+'"] + .chat-turn-status');
  await current.locator('.conversation-reply-activity').waitFor();
  await page.evaluate(async()=>{late();await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));});
  assert.doesNotMatch(await page.locator('#chat').innerText(),/early flight/);
  await page.evaluate(()=>resume());
  await current.locator('.reply-piece').nth(1).waitFor();
  assert.equal(await page.locator('.partial-reply').count(),1);
  assert.equal(await page.evaluate(()=>connections),1);
  await page.evaluate(()=>chat.dispose());
});

test('shared conversation title follows live interface language changes',async t=>{
 const {page}=await fixture(t);
 await page.evaluate(async()=>{await makeChat().open();});
 const heading=page.locator('.account-conversation h2');
 await heading.waitFor();
 assert.equal(await heading.textContent(),'With Tormie');
 for(const [language,expected] of [['zh-Hant','與 Tormie 對話'],['ja','Tormie との会話']]){
  await page.evaluate(async language=>{
   const {languageKey}=await import('/interface-language.mjs');
   localStorage.setItem(languageKey(identity),language);
   window.dispatchEvent(new Event('tormie-interface-change'));
  },language);
  assert.equal(await heading.textContent(),expected);
 }
});

test('context status uses the last model input and separates excerpts from usage',async t=>{
  const {page}=await fixture(t);
  await page.evaluate(async()=>{
    window.syntheticRuns=[{id:ids.run,agent_id:'tormie',kind:'conversation',status:'complete',
      conversation_id:ids.conversation,message_id:ids.message,metrics:{last_input_tokens:250,context_input_limit:1000,
        prompt_tokens:12000,context_input_bytes:60000,context_reductions:1}}];
    await makeChat().open();
  });
  const info=page.locator('.conversation-context-usage');
  await info.locator('summary').waitFor({state:'visible',timeout:5000});
  assert.equal(await info.locator('summary').textContent(),'Last input 25% · History condensed');
  await info.locator('summary').click();
  assert.match(await info.innerText(),/250 of 1,000 input tokens/);
  await page.setViewportSize({width:390,height:844});
  assert.ok(await info.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  const states=await page.evaluate(async()=>{
    const {contextStatus}=await import('/account-conversation.mjs');
    const failure=contextStatus({kind:'conversation',status:'failed',metrics:{context_recovery_failed:true}});
    const hidden=contextStatus({kind:'conversation',status:'running',metrics:{retained_turns:20,context_token_upper_bound:2000}});
    return [failure.label,hidden===undefined,...[{context_compacting:true},{history_compacted:true,retained_turns:8,history_omitted:2},
      {last_input_tokens:910,context_input_limit:1000}]
      .map(metrics=>contextStatus({kind:'conversation',status:'running',metrics}).label)];
  });
  assert.deepEqual(states,['History compression interrupted',true,'Condensing history…','History condensed · 2 omitted','Last input 91% · Near input limit']);
});

test('Main schedule cards open the reviewed task and follow external task changes without interpreting reply text',async t=>{
 const {page}=await fixture(t);
 await page.evaluate(async()=>{
  syntheticMessages[0].schedule_cards=[{id:ids.record,title:'Synthetic <em>task</em>',state:'draft',version:1,
    timezone:'UTC',rrule:'DTSTART:20991201T090000Z\nRRULE:FREQ=DAILY;COUNT=1',scheduled_at:'2099-12-01T09:00:00Z'}];
  await makeChat({onAgentSpace:detail=>{window.opened=detail;}}).open({});
 });
 const card=page.locator('.task-card');
 await card.waitFor();
 assert.equal(await card.locator('em').count(),0);
 assert.match(await card.innerText(),/Synthetic <em>task/);
 assert.equal(await card.getAttribute('data-task-state'),'draft');
 await card.locator('[data-task-action="open"]').click();
 assert.deepEqual(await page.evaluate(()=>window.opened),{agentID:'tormie',tab:'tasks',taskID:await page.evaluate(()=>ids.record)});
 await page.evaluate(()=>chat.updateTaskCard({...syntheticMessages[0].schedule_cards[0],version:2,enabled:true}));
 await page.waitForFunction(()=>document.querySelector('.task-card')?.dataset.taskState==='active');
 assert.match(await card.innerText(),/Enabled/);
 await page.evaluate(()=>chat.updateTaskCard({id:ids.record,version:2,archived:true}));
 await page.waitForFunction(()=>!document.querySelector('.task-card'));
});

for(const inspect of [false,true])test('a changed task requires review before '+(inspect?'reading instructions':'enabling a schedule'),async t=>{
 const {page}=await fixture(t);
 await page.evaluate(async()=>{
  const draft={id:ids.record,title:'Original task',state:'draft',version:1,timezone:'UTC',
   rrule:'DTSTART:20991201T090000Z\nRRULE:FREQ=DAILY;COUNT=1',scheduled_at:'2099-12-01T09:00:00Z'};
  syntheticMessages[0].schedule_cards=[draft];
  const original=window.request;
  window.taskWrites=0;
  window.request=async(path,options={})=>{
   if(path!=='/agents/tormie/tasks/'+ids.record)return original(path,options);
   if(options.method==='PUT')window.taskWrites++;
   return {task:{...draft,title:'Revised task',version:2,prompt:'Different instructions.',pending_review:true}};
  };
  await makeChat({}).open({});
 });
 const card=page.locator('.task-card');
 await card.locator(inspect?'details.task-card-instructions>summary':'[data-task-action="enable"]').click();
 await card.locator('.task-card-conflict').waitFor();
 assert.equal(await page.evaluate(()=>window.taskWrites),0);
 assert.match(await card.innerText(),/Revised task/);
});

test('a schedule card can inspect, enable, pause and edit the task in place with its version checked',async t=>{
 const {page}=await fixture(t);
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.evaluate(async()=>{
  window.taskCalls=[];window.opened=null;
  window.taskState={id:ids.record,agent_id:'tormie',version:1,title:'Synthetic <em>task</em>',prompt:'Check the synthetic weather.',
    timezone:'UTC',rrule:'DTSTART:20991201T090000Z\nRRULE:FREQ=DAILY;COUNT=1',enabled:false,pending_review:true,
    scheduled_at:'2099-12-01T09:00:00Z',next_run_at:null};
  const original=window.request;
  window.request=async(path,options={})=>{
   if(path==='/agents/tormie/tasks/'+ids.record){
    window.taskCalls.push({method:options.method||'GET',body:options.body&&structuredClone(options.body)});
    if(options.method==='PUT'){
     const body=options.body;
     if(body.expected_version!==window.taskState.version)
      throw Object.assign(new Error('Task changed on another device.'),{status:409,code:'version_conflict'});
     window.taskState={...window.taskState,version:window.taskState.version+1,title:body.title,prompt:body.prompt,
      rrule:body.rrule,enabled:body.enabled===true,pending_review:false,
      next_run_at:body.enabled?'2099-12-01T09:00:00Z':null};
     return {task:{...window.taskState}};
    }
    return {task:{...window.taskState}};
   }
   return original(path,options);
  };
  syntheticMessages[0].schedule_cards=[{id:ids.record,title:window.taskState.title,state:'draft',version:1,
    timezone:'UTC',rrule:window.taskState.rrule,scheduled_at:'2099-12-01T09:00:00Z'}];
  await makeChat({onAgentSpace:detail=>{window.opened=detail;}}).open({});
 });
 const card=page.locator('.task-card');
 await card.waitFor();
 await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});});
 const state=()=>card.getAttribute('data-task-state');
 const form=()=>card.locator('form.task-card-editor');
 const summary=card.locator('details.task-card-instructions>summary');
 assert.equal(await state(),'draft');
 assert.match(await card.innerText(),/Synthetic <em>task/);
 await summary.click();
 await card.getByText('Check the synthetic weather.',{exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>window.taskCalls.filter(c=>c.method==='GET').length),1);
 await card.locator('[data-task-action="enable"]').click();
 await page.waitForFunction(()=>document.querySelector('.task-card')?.dataset.taskState==='active');
 let last=await page.evaluate(()=>window.taskCalls.filter(c=>c.method==='PUT').at(-1));
 assert.equal(last.body.enabled,true);
 assert.equal(last.body.expected_version,1);
 assert.equal(last.body.prompt,'Check the synthetic weather.');
 assert.equal(await page.evaluate(()=>chat.visibleReply().schedule_cards[0].state),'active');
 await card.locator('[data-task-action="pause"]').click();
 await page.waitForFunction(()=>document.querySelector('.task-card')?.dataset.taskState==='paused');
 last=await page.evaluate(()=>window.taskCalls.filter(c=>c.method==='PUT').at(-1));
 assert.equal(last.body.enabled,false);
 assert.equal(last.body.expected_version,2);
 await card.locator('[data-task-action="enable"]').click();
 await page.waitForFunction(()=>document.querySelector('.task-card')?.dataset.taskState==='active');
 await card.locator('[data-task-action="edit"]').click();
 await form().waitFor();
 assert.equal(await form().locator('[name=title]').inputValue(),'Synthetic <em>task</em>');
 assert.equal(await form().locator('[name=prompt]').inputValue(),'Check the synthetic weather.');
 assert.equal(await form().locator('[name=rule_start]').inputValue(),'2099-12-01T09:00');
 assert.equal(await form().locator('[name=rule_zone]').inputValue(),'UTC');
 assert.equal(await form().locator('[name=rule_repeat]').inputValue(),'RRULE:FREQ=DAILY;COUNT=1');
 const putsBeforeEscape=await page.evaluate(()=>window.taskCalls.filter(c=>c.method==='PUT').length);
 await form().locator('[name=title]').fill('Discarded local title');
 await form().locator('[name=title]').press('Escape');
 await form().waitFor({state:'detached'});
 assert.equal(await state(),'active');
 assert.match(await card.innerText(),/Synthetic <em>task/);
 assert.doesNotMatch(await card.innerText(),/Discarded local title/);
 assert.equal(await page.evaluate(()=>window.taskCalls.filter(c=>c.method==='PUT').length),putsBeforeEscape);
 assert.equal(await card.locator('[data-task-action="edit"]').evaluate(el=>el===document.activeElement),true);
 await card.locator('[data-task-action="edit"]').click();
 await form().waitFor();
 assert.equal(await form().locator('[name=title]').inputValue(),'Synthetic <em>task</em>');
 await form().locator('[name=title]').fill('Synthetic edited task');
 await page.evaluate(()=>chat.updateTaskCard({...window.taskState,title:'Changed while editing'}));
 await form().waitFor();
 assert.equal(await form().locator('[name=title]').inputValue(),'Synthetic edited task');
 await form().locator('[name=prompt]').fill('Summarize the synthetic morning.');
 await form().locator('[name=rule_start]').fill('2099-12-02T10:30');
 await form().locator('[name=rule_repeat]').selectOption('RRULE:FREQ=WEEKLY');
 await form().locator('[name=prompt]').press('Control+Enter');
 await form().waitFor({state:'detached'});
 assert.equal(await state(),'active');
 assert.match(await card.innerText(),/Synthetic edited task/);
 assert.match(await card.innerText(),/Weekly/);
 last=await page.evaluate(()=>window.taskCalls.filter(c=>c.method==='PUT').at(-1));
 assert.equal(last.body.rrule,'DTSTART:20991202T103000Z\nRRULE:FREQ=WEEKLY');
 assert.equal(last.body.expected_version,4);
 assert.equal(last.body.enabled,true);
 assert.equal(await page.evaluate(()=>chat.visibleReply().schedule_cards[0].title),'Synthetic edited task');
 // Another device edits the task. Saving my draft must not overwrite blindly.
 await page.evaluate(()=>{window.taskState={...window.taskState,version:10,title:'Latest from Mac',prompt:'Latest instructions.'};});
 await card.locator('[data-task-action="edit"]').click();
 await form().waitFor();
 await form().locator('[name=title]').fill('My local title');
 await form().locator('[data-task-action="save"]').click();
 await card.locator('.task-card-conflict').waitFor();
 assert.match(await card.locator('.task-card-conflict').innerText(),/Latest from Mac/);
 assert.equal(await form().locator('[name=title]').inputValue(),'My local title');
 await card.locator('[data-task-action="keep-draft"]').click();
 await card.locator('.task-card-conflict').waitFor({state:'detached'});
 await form().locator('[data-task-action="save"]').click();
 await form().waitFor({state:'detached'});
 last=await page.evaluate(()=>window.taskCalls.filter(c=>c.method==='PUT').at(-1));
 assert.equal(last.body.expected_version,10);
 assert.equal(last.body.title,'My local title');
 assert.match(await card.innerText(),/My local title/);
 assert.deepEqual(errors,[]);
});

test('Draft chat keeps scan coverage distinct from citations and reports missing text in Chinese',async t=>{
  const {page}=await fixture(t);
  await page.setViewportSize({width:360,height:700});
  await page.addStyleTag({content:'body{margin:0;font:15px system-ui}*{box-sizing:border-box}#chat{height:100vh}'});
  await page.evaluate(async()=>{
    const {languageKey}=await import('/interface-language.mjs');
    localStorage.setItem(languageKey(identity),'zh-Hans');
    document.body.className='card-discussion-pane';
    window.syntheticMessages=[{id:ids.message,role:'user',text:'读完所有笔记，帮我整理这一年的经历。',status:'complete'}];
    window.syntheticRuns=[{id:ids.run,trigger_message_id:ids.message,conversation_id:ids.conversation,
      kind:'conversation',status:'running',analysis_coverage:{inspected_records:1009,matched_records:2638,missing_text:0}}];
    await makeChat({source:'macos',contextBar:document.createElement('div'),
      target:{kind:'topic',writing:true,writingID:ids.record,conversationID:ids.conversation,readWritingDraft:()=>''},
      capabilities:{ai:true,conversation_run_retry:true,continuous_chat:true},
      request:async(path,options)=>path==='/runs/'+ids.run?{run:syntheticRuns[0]}:request(path,options)
    }).open();
  });
  const status=page.locator('.chat-turn-status .chat-commentary');
  await status.getByText(/这 2638 条笔记/).waitFor({timeout:5000});
  await page.locator('.chat-turn-status').getByText('正在阅读笔记 · 1009 / 2638',{exact:true}).waitFor({timeout:5000});
  assert.ok(await status.evaluate(el=>el.scrollWidth<=el.clientWidth));
  if(process.env.TORMIE_UI_EVIDENCE_DIR)await page.screenshot({path:join(process.env.TORMIE_UI_EVIDENCE_DIR,'scan-zh.png')});
  await page.evaluate(async()=>{
    const id=crypto.randomUUID();
    const analysis_coverage={inspected_records:2638,matched_records:2638,complete:true,missing_text:2};
    syntheticMessages.push({id,role:'assistant',text:'合成示例：一月的笔记回忆了前年的旅行，未计入今年行程。',status:'complete',
      trigger_message_id:ids.message,analysis_coverage});
    Object.assign(syntheticRuns[0],{status:'complete',message_id:id,analysis_coverage});
    await chat.refresh();
  });
  await page.getByText('已检查 2638 / 2638 条笔记 · 其中 2 条没有可读文字',{exact:true}).waitFor({timeout:5000});
  assert.equal(await status.count(),0);
  if(process.env.TORMIE_UI_EVIDENCE_DIR)await page.screenshot({animations:'disabled',path:join(process.env.TORMIE_UI_EVIDENCE_DIR,'scan-complete-zh.png')});
});

test('place cards expand saved notes and open the exact cited version',async t=>{
 const {page}=await fixture(t);
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.evaluate(async()=>{
  syntheticMessages=[{id:crypto.randomUUID(),role:'assistant',text:'Two notes in Kyoto.',status:'complete',created_at:'2026-12-31T03:00:00Z',
   place_cards:[{id:'aaaaaaaa-1111-4111-8111-111111111111',state:'saved',places:[{id:'wikidata:Q34600',label:'Kyoto',category:'City',detail:'Kyoto Prefecture, Japan',count:2,notes:[
    {id:'11111111-1111-4111-8111-111111111111',title:'A quiet morning in Kyoto.',captured_at:'2026-12-31T02:00:00Z',version:3,quote:'A quiet morning in Kyoto.'},
    {id:'22222222-1111-4111-8111-111111111111',title:'Tea by the river.',captured_at:'2026-12-30T02:00:00Z',version:2,quote:'Tea by the river.'}]}]}]}];
  await makeChat().open();
 });
 const card=page.locator('.place-card');
 await card.waitFor({timeout:5000});
 await card.locator('details.place-row summary').click();
 await card.locator('.place-note').first().waitFor({timeout:5000});
 assert.equal(await card.locator('.place-note').count(),2);
 await card.locator('.place-note').first().click();
 const source=await page.evaluate(()=>originals[0][0]);
 assert.equal(source.record_id,'11111111-1111-4111-8111-111111111111');
 assert.equal(source.version,3);
 assert.equal(source.quote,'A quiet morning in Kyoto.');
 await page.evaluate(async()=>{
  syntheticMessages[0]={...syntheticMessages[0],text:syntheticMessages[0].text+' '};
  syntheticMessages.push({id:crypto.randomUUID(),role:'assistant',text:'Another quiet note.',status:'complete',created_at:'2026-12-31T04:00:00Z'});
  await chat.refresh();
 });
 await page.getByText('Another quiet note.',{exact:true}).waitFor({timeout:5000});
 assert.equal(await card.locator('details.place-row[open]').count(),1);
 assert.equal(await card.locator('.place-note').count(),2);
 assert.deepEqual(errors,[]);
});

test('json-render conversation keeps notes quiet, filters locally and only appends a draft',async t=>{
  const {page}=await fixture(t);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.setViewportSize({width:375,height:860});
  const sample=JSON.parse(await readFile(join(rootPath,'tests/fixtures/answer-view.json'),'utf8'));
  await page.evaluate(async message=>{
    syntheticMessages=[{...message,sources:message.citation_sources}];
    await makeChat().open();
  },sample);
  const root=page.locator('.answer-view');
  await root.waitFor({timeout:5000});
  assert.deepEqual(await root.locator('.av-passagelist .av-group-label').allTextContents(),['Draft','Rehearsal']);
  assert.equal(await root.locator('.av-columns[data-count="3"]').evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(' ').length),1);
  assert.equal(await root.evaluate(el=>getComputedStyle(el).animationName),'answer-view-arrive');
  assert.equal(await root.evaluate(el=>getComputedStyle(el).borderRadius),'18px');
  assert.equal(await root.evaluate(el=>getComputedStyle(el).borderTopWidth),'1px');
  assert.equal(await root.locator('summary').evaluate(el=>getComputedStyle(el).display),'flex');
  assert.equal(await root.locator('.av-note').count(),2);
  assert.doesNotMatch(await root.innerText(),/view source|version|\bv[23]\b/i);
  assert.ok(await root.evaluate(el=>el.clientWidth>240&&el.scrollWidth<=el.clientWidth));
  const input=page.locator('.conversation-composer textarea').first();
  await input.fill('Already here');
  await root.getByText('Rehearsal',{exact:true}).first().click();
  assert.equal(await root.locator('.av-note').count(),1);
  await root.locator('.av-note').click();
  assert.equal(await page.evaluate(()=>originals[0][0].version),3);
  await root.locator('.av-ask').click();
  assert.match(await input.inputValue(),/^Already here.*Down to three/s);
  assert.doesNotMatch(await input.inputValue(),/ten questions/);
  await root.locator('summary').click();
  assert.equal(await root.locator('output').innerText(),'8 evenings');
  await root.locator('input[type=range]').press('ArrowRight');
  assert.equal(await root.locator('output').innerText(),'6 evenings');
  assert.equal(await root.locator('.av-bar').count(),1);
  await root.locator('input[type=checkbox]').uncheck();
  assert.equal(await root.locator('.av-chart').isVisible(),false);
  await root.locator('.av-reset').click();
  assert.equal(await root.locator('.av-bar').count(),2);
  assert.equal(await root.locator('output').innerText(),'8 evenings');
  await root.getByText('Rehearsal',{exact:true}).first().click();
  await root.locator('input[type=range]').press('ArrowRight');
  assert.equal(await root.locator('.av-note').count(),1);
  assert.equal(await root.locator('output').innerText(),'6 evenings');
  await page.evaluate(async()=>{
    syntheticMessages[0]={...syntheticMessages[0],text:syntheticMessages[0].text+' '};
    await chat.refresh();
  });
  await root.waitFor({timeout:5000});
  assert.equal(await root.locator('.av-note').count(),1);
  assert.equal(await root.locator('output').innerText(),'6 evenings');
  assert.equal(await page.evaluate(()=>calls.some(c=>c.path==='/messages'||c.path==='/card-tools/call')),false);
  assert.deepEqual(errors,[]);
});

test('answer views compose like a readable page and stack unreadable columns',async t=>{
  const {page}=await fixture(t);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.setViewportSize({width:720,height:960});
  const sample=JSON.parse(await readFile(join(rootPath,'tests/fixtures/answer-view-reading.json'),'utf8'));
  await page.evaluate(async sample=>{
    syntheticMessages=[{...sample,id:crypto.randomUUID(),sources:sample.citation_sources}];
    await makeChat().open();
  },sample);
  const root=page.locator('.answer-view');
  await root.waitFor({timeout:5000});
  if(process.env.TORMIE_UI_EVIDENCE_DIR)await page.screenshot({animations:'disabled',path:join(process.env.TORMIE_UI_EVIDENCE_DIR,'answer-view-reading.png')});
  assert.notEqual(await root.evaluate(el=>getComputedStyle(el).backgroundColor),'rgba(0, 0, 0, 0)');
  assert.ok(parseFloat(await root.evaluate(el=>getComputedStyle(el).borderRadius))>=16);
  const fontSize=async selector=>parseFloat(await root.locator(selector).evaluate(el=>getComputedStyle(el).fontSize));
  const title=await fontSize('.av-heading[data-level="1"]');
  const section=await fontSize('.av-heading[data-level="2"]');
  const minor=await fontSize('.av-heading[data-level="3"]');
  assert.ok(title>section&&section>minor,'headings step down in size');
  const disclosure=root.locator('.av-disclosure');
  assert.equal(await disclosure.first().evaluate(el=>el.open),true);
  assert.equal(await disclosure.last().evaluate(el=>el.open),false);
  const tracks=async selector=>root.locator(selector).evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(' ').length);
  assert.equal(await tracks('.av-columns[data-count="2"]'),2);
  assert.ok(await root.evaluate(el=>el.scrollWidth<=el.clientWidth));
  assert.equal(await root.locator('.av-note').count(),2);
  assert.deepEqual(await root.locator('.av-passage-label').allInnerTexts(),['Draft','Rehearsal']);
  assert.equal(await root.locator('.av-heading[data-level="3"]').first().innerText(),'Themes');
  assert.equal(await root.getByText('Home · Cinema · On the train',{exact:true}).count(),1);
  assert.equal(await root.locator('.av-disclosure').last().locator('summary').innerText(),'Estimate assumptions');
  assert.match(await root.locator('output').innerText(),/8 evenings/);
  assert.equal(await page.evaluate(()=>calls.some(c=>c.path==='/messages'||c.path==='/card-tools/call')),false);
  assert.deepEqual(errors,[]);
});

test('interactive answers let readers tick a local checklist and reset it',async t=>{
  const {page}=await fixture(t);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.setViewportSize({width:390,height:860});
  const sample=JSON.parse(await readFile(join(rootPath,'tests/fixtures/answer-view-checklist.json'),'utf8'));
  await page.evaluate(async sample=>{
    syntheticMessages=[{...sample,sources:[]}];
    await makeChat().open();
  },sample);
  const root=page.locator('.answer-view');
  await root.waitFor({timeout:5000});
  const checks=root.locator('input[type=checkbox]');
  assert.equal(await checks.count(),3);
  assert.equal(await checks.nth(0).isChecked(),false);
  await root.locator('.av-check').first().click();
  assert.equal(await checks.nth(0).isChecked(),true);
  assert.match(await root.locator('.av-check span').first().evaluate(el=>getComputedStyle(el).textDecorationLine),/line-through/);
  assert.equal(await root.locator('.av-reset').isEnabled(),true);
  if(process.env.TORMIE_UI_EVIDENCE_DIR)await page.screenshot({animations:'disabled',path:join(process.env.TORMIE_UI_EVIDENCE_DIR,'answer-view-checklist.png')});
  await root.locator('.av-reset').click();
  assert.equal(await checks.nth(0).isChecked(),false);
  assert.equal(await root.locator('.av-reset').isEnabled(),false);
  assert.ok(await root.evaluate(el=>el.scrollWidth<=el.clientWidth));
  assert.equal(await page.evaluate(()=>calls.some(c=>c.path==='/messages'||c.path==='/card-tools/call')),false);
  assert.deepEqual(errors,[]);
});

test('interactive answers present metrics and a compact structured table without horizontal overflow',async t=>{
  const {page}=await fixture(t);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.setViewportSize({width:390,height:860});
  const sample=JSON.parse(await readFile(join(rootPath,'tests/fixtures/answer-view-table.json'),'utf8'));
  await page.evaluate(async sample=>{
    syntheticMessages=[{...sample,sources:[]}];
    await makeChat().open();
  },sample);
  const root=page.locator('.answer-view');
  await root.waitFor({timeout:5000});
  assert.equal(await root.locator('.av-metric').count(),2);
  assert.deepEqual(await root.locator('.av-metric-value').allInnerTexts(),['12','8']);
  assert.equal(await root.locator('.av-table th').count(),3);
  assert.equal(await root.locator('.av-table tbody tr').count(),3);
  assert.equal(await root.locator('.av-table td').count(),9);
  assert.equal(await root.locator('.av-table td').nth(1).evaluate(el=>getComputedStyle(el).textAlign),'end');
  assert.equal(await root.locator('.av-tablewrap').evaluate(el=>getComputedStyle(el).overflowX),'auto');
  assert.ok(await root.evaluate(el=>el.scrollWidth<=el.clientWidth));
  if(process.env.TORMIE_UI_EVIDENCE_DIR)await page.screenshot({animations:'disabled',path:join(process.env.TORMIE_UI_EVIDENCE_DIR,'answer-view-table.png')});
  assert.equal(await page.evaluate(()=>calls.some(c=>c.path==='/messages'||c.path==='/card-tools/call')),false);
  assert.deepEqual(errors,[]);
});

test('bounded replies send the chosen text without borrowing the composer draft',async t=>{
  const {page,setup}=await fixture(t);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.setViewportSize({width:375,height:860});
  const sample=JSON.parse(await readFile(join(rootPath,'tests/fixtures/answer-view-replies.json'),'utf8'));
  const capabilities={ai:true,message_reactions:true,typed_replies:true,shared_agent_conversation:true};
  await page.evaluate(async({message,capabilities})=>{
    syntheticMessages=[{...message,sources:[]}];
    await makeChat({chatPage:true,capabilities}).open();
  },{message:sample,capabilities});
  const root=page.locator('.answer-view');
  await root.waitFor({timeout:5000});
  const input=page.locator('.conversation-composer textarea').first();
  await input.fill('Keep my draft here');
  const replies=root.locator('.av-reply');
  assert.equal(await replies.count(),2);
  assert.equal(await root.locator('.av-replylist').getAttribute('role'),'group');
  assert.ok(await root.evaluate(el=>el.clientWidth>240&&el.scrollWidth<=el.clientWidth));
  if(process.env.TORMIE_UI_EVIDENCE_DIR)await page.screenshot({animations:'disabled',path:join(process.env.TORMIE_UI_EVIDENCE_DIR,'answer-replies-quiet.png')});
  await replies.first().click();
  await page.waitForFunction(()=>calls.some(call=>call.path==='/messages'),{},{timeout:4000});
  const sent=await page.evaluate(()=>calls.filter(call=>call.path==='/messages').map(call=>call.body));
  assert.equal(sent.length,1);
  assert.equal(sent[0].text,'Draft an opening from the three questions');
  assert.equal(sent[0].request_ai,true);
  assert.equal(sent[0].sources.length,0);
  assert.equal(await input.inputValue(),'Keep my draft here');
  assert.equal(await root.locator('.av-replies').isVisible(),false);
  await page.evaluate(async()=>{
    syntheticMessages[0].answer_view.spec.elements.options.props.style='prominent';
    await chat.refresh();
  });
  await page.locator('.av-replies').waitFor({state:'visible',timeout:5000});
  assert.equal(await page.locator('.av-replies').getAttribute('data-style'),'prominent');
  assert.equal(await page.locator('.av-replylist').evaluate(el=>getComputedStyle(el).flexDirection),'column');
  if(process.env.TORMIE_UI_EVIDENCE_DIR)await page.screenshot({animations:'disabled',path:join(process.env.TORMIE_UI_EVIDENCE_DIR,'answer-replies-prominent.png')});
  assert.deepEqual(errors,[]);
  await page.reload();await setup();
  await page.evaluate(async({message,capabilities})=>{
    syntheticMessages=[{...message,sources:[]},{id:crypto.randomUUID(),role:'user',text:'Draft an opening from the three questions'}];
    await makeChat({chatPage:true,capabilities}).open();
  },{message:sample,capabilities});
  await page.locator('.answer-view').waitFor({state:'attached',timeout:5000});
  assert.equal(await page.locator('.av-replies').isVisible(),false);
});

function silentWav(seconds=1.2,sampleRate=8000){
  const samples=Math.floor(seconds*sampleRate),buffer=Buffer.alloc(44+samples);
  buffer.write('RIFF',0);buffer.writeUInt32LE(36+samples,4);buffer.write('WAVE',8);buffer.write('fmt ',12);
  buffer.writeUInt32LE(16,16);buffer.writeUInt16LE(1,20);buffer.writeUInt16LE(1,22);buffer.writeUInt32LE(sampleRate,24);
  buffer.writeUInt32LE(sampleRate,28);buffer.writeUInt16LE(1,32);buffer.writeUInt16LE(8,34);buffer.write('data',36);
  buffer.writeUInt32LE(samples,40);buffer.fill(128,44);
  return buffer.toString('base64');
}

test('assistant voice replies load their account asset only on play and render a message player', async t => {
  const {page}=await fixture(t);
  const wav=silentWav(5);
  await page.evaluate(async wav=>{
    const binary=atob(wav),bytes=new Uint8Array(binary.length);
    for(let index=0;index<binary.length;index++)bytes[index]=binary.charCodeAt(index);
    syntheticMessages=[{id:ids.message,role:'assistant',text:'Here is the voice reply.',status:'complete',
      voice_replies:[{asset_id:ids.asset,filename:'voice-reply-synthetic.wav',mime_type:'audio/wav',size_bytes:bytes.length,text:'Synthetic speech'}]}];
    const transport=request;
    window.request=async(path,options)=>{
      if(path==='/assets/'+ids.asset){calls.push({path});return new Blob([bytes],{type:'audio/wav'});}
      return transport(path,options);
    };
    await makeChat({chatPage:true,capabilities:{ai:true}}).open();
  },wav);
  const player=page.locator('.chat-voice-reply');
  await player.waitFor();
  assert.equal(await page.locator('.message.assistant.has-voice').count(),1);
  assert.equal(await page.locator('.message.assistant .message-body').innerText(),'Here is the voice reply.');
  assert.equal(await page.locator('.message.assistant > .chat-voice-replies > .chat-voice-reply').count(),1);
  assert.equal(await page.evaluate(()=>calls.some(call=>call.path==='/assets/'+ids.asset)),false);
  const button=player.locator('.voice-reply-play');
  assert.equal(await button.getAttribute('aria-label'),'Play voice reply');
  assert.equal(await player.locator('.voice-reply-wave').getAttribute('aria-label'),'Voice reply position');
  assert.equal(await player.locator('.voice-reply-wave i').count(),26);
  const more=player.locator('.voice-reply-more');
  assert.equal(await more.getAttribute('aria-label'),'Voice reply options');
  const menu=player.locator('.voice-reply-menu');
  assert.equal(await menu.isVisible(),false);
  await more.click();
  assert.equal(await menu.isVisible(),true);
  assert.equal(await menu.locator('.voice-reply-menu-title').innerText(),'Speed');
  assert.equal(await menu.locator('.voice-reply-speed').count(),3);
  assert.equal(await menu.locator('.voice-reply-speed[aria-checked="true"]').innerText(),'1×');
  await menu.locator('.voice-reply-speed[data-rate="2"]').click();
  assert.equal(await menu.isVisible(),false);
  assert.equal(await page.evaluate(()=>document.querySelector('.chat-voice-reply audio').playbackRate),2);
  await more.click();
  assert.equal(await menu.isVisible(),true);
  await page.keyboard.press('Escape');
  assert.equal(await menu.isVisible(),false);
  await button.click();
  await page.waitForFunction(()=>calls.some(call=>call.path==='/assets/'+ids.asset));
  await page.waitForFunction(()=>document.querySelector('.voice-reply-time')?.textContent==='0:05');
  await page.waitForFunction(()=>document.querySelectorAll('.voice-reply-wave i.is-played').length>0);
  const loaded=await page.evaluate(async()=>{
    const root=document.querySelector('.chat-voice-reply'),audio=root.querySelector('audio');
    return {src:audio.src.startsWith('blob:'),state:root.dataset.state,paused:audio.paused,
      label:root.querySelector('.voice-reply-play').getAttribute('aria-label'),
      slider:root.querySelector('.voice-reply-wave').getAttribute('aria-valuemax'),
      played:root.querySelectorAll('.voice-reply-wave i.is-played').length};
  });
  assert.equal(loaded.src,true);
  assert.equal(loaded.state,'playing');
  assert.equal(loaded.paused,false);
  assert.equal(loaded.label,'Pause voice reply');
  assert.equal(loaded.slider,'5');
  assert.ok(loaded.played>0);
  await button.click();
  await page.waitForFunction(()=>document.querySelector('.chat-voice-reply')?.dataset.state==='paused');
  assert.equal(await button.getAttribute('aria-label'),'Play voice reply');
});

test('a user voice message shows its transcript below the shared voice bubble and loads audio only on play', async t => {
  const {page}=await fixture(t);
  const wav=silentWav(5);
  await page.evaluate(async wav=>{
    const binary=atob(wav),bytes=new Uint8Array(binary.length);
    for(let index=0;index<binary.length;index++)bytes[index]=binary.charCodeAt(index);
    syntheticMessages=[{id:ids.message,role:'user',text:'',status:'complete',sources:[{record_id:ids.record,version:2,quote:'Spoken synthetic words.',purpose:'attachment',coordinate:'derived_transcript',kind:'audio',assets:[{id:ids.asset,filename:'voice-1.wav',mime_type:'audio/wav',size_bytes:bytes.length}]}]}];
    const transport=request;
    window.request=async(path,options)=>{
      if(path==='/assets/'+ids.asset){calls.push({path});return new Blob([bytes],{type:'audio/wav'});}
      return transport(path,options);
    };
    await makeChat({chatPage:true,capabilities:{ai:true}}).open();
  },wav);
  const row=page.locator('.message.user');
  await row.waitFor();
  assert.equal(await row.evaluate(el=>el.classList.contains('has-voice')&&el.classList.contains('voice-only')),true);
  assert.equal(await row.locator('.chat-voice-transcript').innerText(),'Spoken synthetic words.');
  assert.equal(await row.locator('.message-body').count(),0);
  assert.equal(await row.locator('.source-preview-trigger').count(),0);
  const order=await row.evaluate(el=>[...el.children].map(child=>child.className));
  assert.ok(order.indexOf('chat-voice-replies')>=0&&order.indexOf('chat-voice-replies')<order.indexOf('chat-voice-transcript'));
  const player=row.locator('.chat-voice-reply');
  await player.waitFor();
  assert.equal(await player.locator('.voice-reply-play').getAttribute('aria-label'),'Play voice message');
  assert.equal(await player.locator('.voice-reply-wave').getAttribute('aria-label'),'Voice message position');
  assert.equal(await player.locator('.voice-reply-wave i').count(),26);
  assert.equal(await player.locator('.voice-reply-more').getAttribute('aria-label'),'Voice message options');
  assert.equal(await page.evaluate(()=>calls.some(call=>call.path==='/assets/'+ids.asset)),false);
  await player.locator('.voice-reply-play').click();
  await page.waitForFunction(()=>calls.some(call=>call.path==='/assets/'+ids.asset));
  await page.waitForFunction(()=>document.querySelector('.message.user .voice-reply-time')?.textContent==='0:05');
  assert.equal(await player.locator('.voice-reply-play').getAttribute('aria-label'),'Pause voice message');
});

test('a pending voice message shows the shared bubble and transcribing state before delivery', async t => {
  const {page}=await fixture(t);
  await page.evaluate(async()=>{
    const {WorkspaceDelivery}=await import('/workspace-delivery.mjs');
    window.gatePath='/assets';
    window.gate=new Promise(()=>{});
    const outgoing=WorkspaceDelivery({drafts,getIdentity:()=>identity,request});
    await outgoing.enqueueMessage({body:{id:crypto.randomUUID(),text:'',conversation_id:ids.conversation,request_ai:true,allow_reaction:true},
      media:[{id:crypto.randomUUID(),filename:'voice-pending.wav',mime:'audio/wav',blob:new Blob([new Uint8Array([0,255,17,30])],{type:'audio/wav'}),transcriptionRequested:true,automaticTranscription:true,duration:2.4}]});
    await makeChat({chatPage:true,capabilities:{ai:true}}).open();
  });
  const row=page.locator('.message.user.conversation-pending');
  await row.waitFor();
  assert.equal(await row.evaluate(el=>el.classList.contains('has-voice')&&el.classList.contains('voice-only')),true);
  assert.equal(await row.locator('.message-body').count(),0);
  const player=row.locator('.chat-voice-reply');
  await player.waitFor();
  assert.equal(await player.locator('.voice-reply-play').getAttribute('aria-label'),'Play voice message');
  assert.equal(await player.locator('.voice-reply-wave').getAttribute('aria-label'),'Voice message position');
  assert.equal(await player.locator('.voice-reply-more').getAttribute('aria-label'),'Voice message options');
  assert.equal((await row.innerText()).includes('Transcribing voice message…'),true);
  assert.equal((await row.innerText()).includes('Original attachment'),false);
});



async function liveCallFixture(t,capabilities={live_calls:true}) {
  const {page}=await fixture(t);
  page.setDefaultTimeout(10000);
  await page.addStyleTag({url:'/capture-media.css'});
  await page.addStyleTag({content:'body{margin:0;font:15px system-ui}*{box-sizing:border-box}#chat{height:100vh}'});
  await page.evaluate(async capabilities=>{
    window.sent=[];
    window.WebSocket=class {
      readyState=1;
      bufferedAmount=0;
      constructor(url){window.socket=this;window.endpoint=String(url);queueMicrotask(()=>this.onopen());}
      send(bytes){
        if(typeof bytes!=='string'){window.audioBytes=bytes.byteLength;return;}
        const event=JSON.parse(bytes);sent.push(event);
        if(event.type==='start' && window.refuseCall)return this.deliver({type:'ended',reason:window.blockReason||'call_unavailable',seconds:0});
        if(event.type==='start')this.deliver({type:'ready',sample_rate:24000,model:window.readyModel||event.model||'gpt-live-1.2',max_seconds:600});
        if(event.type==='mute')this.deliver({type:'muted',value:event.value});
        if(event.type==='end')this.deliver({type:'ended',reason:'ended',seconds:12});
      }
      close(){this.readyState=3;}
      deliver(event){this.onmessage({data:JSON.stringify(event)});}
    };
    Object.defineProperty(navigator,'mediaDevices',{value:{getUserMedia:async()=>{
      const context=new AudioContext(),out=context.createMediaStreamDestination();
      const oscillator=context.createOscillator();oscillator.connect(out);oscillator.start();
      await context.resume();
      window.mic=out.stream.getAudioTracks()[0];
      return out.stream;
    }}});
    await makeChat({chatPage:true,capabilities:{ai:true,...capabilities}}).open();
  },capabilities);
  return page;
}

test('Seeduplex changes the disclosure, clears sharing, and keeps the chosen model on manual retry',async t=>{
  const page=await liveCallFixture(t,{live_calls:true,live_seeduplex:true});
  await page.setViewportSize({width:340,height:670});
  await page.locator('.call-launch').click();
  const action=name=>page.locator('[data-action="'+name+'"]');
  const field=name=>page.locator('.call-config [name="'+name+'"]');
  assert.equal(await field('model').inputValue(),'gpt-live-1.2');
  await page.locator('.call-config summary').click();
  await field('recent').check();
  await field('keep').check();
  await field('model').selectOption('doubao-seeduplex-3.0');
  assert.equal(await field('voice').isVisible(),false);
  assert.equal(await field('recent').isVisible(),false);
  assert.equal(await field('keep').isChecked(),false);
  assert.match(await page.locator('.call-config p').textContent(),/Volcengine/);
  await field('model').selectOption('gpt-live-1.2');
  assert.equal(await field('recent').isChecked(),false);
  assert.equal(await field('voice').isVisible(),true);
  await field('model').selectOption('doubao-seeduplex-3.0');
  assert.ok(await page.locator('.live-call').evaluate(n=>n.scrollWidth<=n.clientWidth+1));
  if(process.env.CALL_SCREEN_DIR)await page.screenshot({path:join(process.env.CALL_SCREEN_DIR,'model.png')});
  await page.evaluate(()=>{window.refuseCall=true;});
  await action('start').click();
  await action('retry').click();
  assert.equal(await field('model').inputValue(),'doubao-seeduplex-3.0');
  assert.equal(await page.evaluate(()=>sent.length),1);
  const first=await page.evaluate(()=>sent[0]);
  assert.equal(first.disclosure,'volcengine-seeduplex-v1');
  assert.equal(first.voice,'vv');
  assert.equal(first.model,'doubao-seeduplex-3.0');
  assert.equal(first.recent,false);
  assert.equal(first.keep,false);
  assert.equal(first.note,undefined);
  await page.evaluate(()=>{window.refuseCall=false;});
  await action('start').click();
  await action('end').waitFor();
  await page.evaluate(()=>window.socket.deliver({type:'interrupt'}));
  await action('end').click();
  await action('done').click();
  assert.equal(await page.evaluate(()=>mic.readyState),'ended');
});

test('blocked model setup offers a manual switch without redialing or sharing earlier context',async t=>{
  const page=await liveCallFixture(t,{live_seeduplex:true,live_calls:true});
  await page.evaluate(()=>{window.refuseCall=true;window.blockReason='call_model_access';});
  await page.locator('.call-launch').click();
  const select=page.locator('.call-config [name=model]');
  await select.selectOption('doubao-seeduplex-3.0');
  await page.locator('[data-action=start]').click();
  await page.getByRole('button',{name:'Choose model'}).click();
  assert.equal(await select.inputValue(),'doubao-seeduplex-3.0');
  assert.equal(await page.evaluate(()=>sent.length),1);
  assert.equal(await page.evaluate(()=>mic.readyState),'ended');
  await select.selectOption('gpt-live-1.2');
  assert.equal(await page.evaluate(()=>sent.length),1);
  await page.evaluate(()=>{window.refuseCall=false;});
  await page.locator('[data-action=start]').click();
  await page.locator('[data-action=end]').click();
  await page.locator('[data-action=done]').click();
  assert.deepEqual(await page.evaluate(()=>sent.filter(e=>e.type==='start').map(e=>[e.disclosure,e.recent,e.keep])),
    [['volcengine-seeduplex-v1',false,false],['openai-live-v1',false,false]]);
});

test('Seeduplex alone is usable and a mismatched model cannot receive audio',async t=>{
  const page=await liveCallFixture(t,{live_seeduplex:true});
  await page.locator('.call-launch').click();
  assert.equal(await page.locator('.call-config [name=model]').inputValue(),'doubao-seeduplex-3.0');
  await page.evaluate(()=>{window.readyModel='gpt-live-1.2';});
  await page.locator('[data-action=start]').click();
  await page.locator('[data-action=done]').waitFor();
  assert.equal(await page.evaluate(()=>mic.readyState),'ended');
  assert.equal(await page.evaluate(()=>!!window.audioBytes),false);
  assert.equal(await page.evaluate(()=>sent.length),1);
});

test('GPT-Live unavailable before ready releases audio, keeps the draft and waits for a manual retry',async t=>{
  const page=await liveCallFixture(t);
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.setViewportSize({width:340,height:670});
  await page.evaluate(()=>{window.refuseCall=true;});
  const input=page.getByRole('textbox',{name:'Message',exact:true});
  await input.fill('Synthetic unsent draft');
  await page.locator('.call-launch').click();
  const action=name=>page.locator('[data-action="'+name+'"]');
  await action('start').click();
  await action('done').waitFor();
  assert.equal(await page.locator('.call-stage h2').textContent(),'Voice calls are temporarily unavailable. Try again later.');
  assert.equal(await page.evaluate(()=>mic.readyState),'ended');
  assert.equal(await page.evaluate(()=>window.socket.readyState),3);
  assert.equal(await page.evaluate(()=>!!window.audioBytes),false);
  assert.equal(await page.evaluate(()=>document.activeElement.dataset.action),'done');
  assert.equal(await action('retry').isVisible(),true);
  assert.ok(await page.locator('.live-call').evaluate(n=>n.scrollWidth<=n.clientWidth+1));
  if(process.env.CALL_SCREEN_DIR)await page.screenshot({path:join(process.env.CALL_SCREEN_DIR,'unavailable.png')});
  await action('done').click();
  assert.deepEqual(await page.evaluate(()=>sent.map(e=>e.type)),['start']);
  assert.equal(await input.inputValue(),'Synthetic unsent draft');
  assert.equal(await page.evaluate(()=>calls.some(c=>['/records','/messages'].includes(c.path))),false);
});

for(const reason of ['call_unavailable','call_disconnected']){
  test('GPT-Live reports missing caption confirmation after '+reason,async t=>{
    const page=await liveCallFixture(t);
    await page.locator('.call-launch').click();
    await page.locator('.live-call [name="keep"]').check();
    await page.locator('.live-call [data-action="start"]').click();
    await page.waitForFunction(()=>window.audioBytes===1920);
    await page.evaluate(reason=>{
      socket.deliver({type:'caption',id:1,speaker:'user',text:'A synthetic sentence.'});
      socket.deliver({type:'ended',reason,seconds:2});
    },reason);
    await page.locator('.live-call [data-action="done"]').waitFor();
    assert.equal(await page.evaluate(()=>mic.readyState),'ended');
    assert.match(await page.locator('.call-stage h2').textContent(),
      reason==='call_unavailable'?/temporarily unavailable/:/Check your connection/);
    assert.match(await page.locator('.call-sub').textContent(),/confirm that captions were saved/);
  });
}

test('GPT-Live calls keep drafts, gate context, bookmark a correction and release the microphone',async t=>{
  const page=await liveCallFixture(t);
  const input=page.getByRole('textbox',{name:'Message',exact:true});
  await page.setViewportSize({width:375,height:740});
  await input.fill('Synthetic draft stays here');
  const entry=page.locator('.call-launch');
  await entry.waitFor();
  assert.equal(await entry.getAttribute('aria-haspopup'),'dialog');
  assert.equal(await entry.evaluate(node=>{
    const b=node.getBoundingClientRect(),mic=document.querySelector('.conversation-voice').getBoundingClientRect();
    return b.x>=mic.right-1 && b.right<=innerWidth && Math.abs(b.y+b.height/2-mic.y-mic.height/2)<4;
  }),true);
  if(process.env.CALL_SCREEN_DIR)await page.screenshot({path:join(process.env.CALL_SCREEN_DIR,'composer.png')});
  await input.press('Control+Shift+l');
  const key=a=>page.locator('[data-action="'+a+'"]');
  await key('start').waitFor();
  assert.equal(await page.evaluate(()=>!!window.mic),false);
  if(process.env.CALL_SCREEN_DIR)await page.screenshot({path:join(process.env.CALL_SCREEN_DIR,'ready.png')});
  await key('start').click();
  await page.waitForFunction(()=>window.audioBytes===1920);
  assert.deepEqual(await page.evaluate(()=>sent[0]),{
    type:'start',disclosure:'openai-live-v1',conversation_id:'20000000-0000-4000-8000-000000000001',
    voice:'marin',patience:'medium',keep:false,recent:false});
  await page.keyboard.press('m');
  assert.equal(await page.evaluate(()=>mic.enabled),false);
  await key('mute').click();
  assert.equal(await page.evaluate(()=>mic.enabled),true);
  await page.evaluate(()=>{
    socket.deliver({type:'caption',id:0,speaker:'user',text:'Take a short walk'});
    socket.deliver({type:'caption',id:1,speaker:'assistant',text:'Five minutes out, then turn around.'});
  });
  await key('bookmark').click();
  assert.equal(await key('bookmark').getAttribute('aria-disabled'),'true');
  assert.ok(await page.locator('dialog.live-call').evaluate(node=>node.contains(document.activeElement)));
  await page.evaluate(()=>socket.deliver({type:'caption',id:0,speaker:'user',text:'Take a short walk tomorrow.'}));
  assert.equal(await page.locator('.call-words > div').count(),2);
  await page.setViewportSize({width:350,height:650});
  if(process.env.CALL_SCREEN_DIR)await page.screenshot({path:join(process.env.CALL_SCREEN_DIR,'active.png')});
  assert.ok(await page.locator('.live-call').evaluate(n=>n.scrollWidth<=n.clientWidth+1));
  await page.keyboard.press('c');
  assert.ok(await page.locator('.call-words').isHidden());
  await page.keyboard.press('Escape');
  await key('done').waitFor();
  assert.equal(await page.evaluate(()=>mic.readyState),'ended');
  assert.equal(await page.locator('dialog textarea').inputValue(),'Take a short walk tomorrow.');
  await key('done').click();
  assert.equal(await input.inputValue(),'Synthetic draft stays here');
  assert.deepEqual(await page.evaluate(()=>sent.map(e=>e.type)),['start','mute','mute','end']);
  assert.equal(await page.evaluate(()=>calls.some(c=>['/records','/messages'].includes(c.path))),false);
});

test('GPT-Live cancels pending microphone permission and stays hidden without the capability',async t=>{
  const {page}=await fixture(t);
  page.setDefaultTimeout(10000);
  await page.evaluate(async()=>{await makeChat({chatPage:true}).open();});
  assert.ok(await page.locator('.call-launch').isHidden());
  await page.evaluate(async()=>{
    chat.dispose();
    Object.defineProperty(navigator,'mediaDevices',{value:{getUserMedia:()=>new Promise(resolve=>{
      window.grant=()=>resolve({getTracks:()=>[{stop(){window.stopped=true;}}]});
    })}});
    await makeChat({chatPage:true,source:'macos',capabilities:{ai:false,live_calls:true}}).open();
  });
  await page.locator('.call-launch').click();
  await page.locator('[data-action=start]').click();
  await page.waitForFunction(()=>!!window.grant);
  await page.locator('[data-action=cancel]').click();
  await page.evaluate(()=>grant());
  await page.waitForFunction(()=>window.stopped);
  assert.equal(await page.locator('dialog.live-call').count(),0);
});

test('GPT-Live permission denial offers a fresh retry without sending or losing a draft',async t=>{
  const {page}=await fixture(t);
  page.setDefaultTimeout(10000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.evaluate(async()=>{
    Object.defineProperty(navigator,'mediaDevices',{value:undefined});
    await makeChat({chatPage:true,capabilities:{ai:true,live_calls:true}}).open();
  });
  const input=page.getByRole('textbox',{name:'Message',exact:true});
  await input.fill('Unsent');
  await page.locator('.call-launch').click();
  await page.locator('dialog input[name=keep]').check();
  await page.locator('dialog [data-action=start]').click();
  await page.locator('dialog [data-action=retry]').click();
  assert.equal(await page.locator('dialog input[name=keep]').isChecked(),false);
  await page.keyboard.press('Escape');
  await page.locator('dialog.live-call').waitFor({state:'detached'});
  assert.equal(await input.inputValue(),'Unsent');
  assert.equal(await page.evaluate(()=>calls.some(c=>c.path==='/messages')),false);
  assert.deepEqual(errors,[]);
});

test('missing delivery keeps an old backlog resumable without replay and releases new messages in the same chat',async t=>{
  const {page}=await fixture(t);
  const originals=await page.evaluate(async()=>{
    window.syntheticMessages=[];
    for(let i=0;i<5;i++)await delivery.enqueueMessage({automaticRetry:true,backgroundText:true,
      body:{text:'Synthetic retained '+i,agent_id:'tormie',conversation_id:ids.conversation,context_revision:1}});
    const queue=await drafts.read('workspace-delivery-v1');
    Object.assign(queue.items[0],{status:'failed',manualRetry:true,retryCount:4,retryAt:null,
      error:{code:'message_delivery_unconfirmed',message:'Synthetic missing',permanent:false}});
    await drafts.save('workspace-delivery-v1',queue);
    window.sent=[];
    await makeChat({source:'macos',chatPage:true,request:async(path,options)=>{
      if(path.endsWith('/inspection'))throw Object.assign(new Error('Synthetic missing'),{status:404,code:'not_found'});
      if(path!=='/messages')return request(path,options);
      const message={...options.body,role:'user',user_id:ids.owner,status:'complete'};
      sent.push([message.id,options.idempotencyKey,message.text]);
      syntheticMessages.push(message);
      return {message,run:{status:'not_requested'}};
    }}).open();
    return queue.items.map(i=>[i.id,i.key,i.body.text]);
  });
  await page.waitForFunction(async()=> (await delivery.list()).filter(i=>i.status==='withdrawn').length===5,null,{timeout:5000});
  await page.evaluate(async()=>{await delivery.flush();await chat.refresh();});
  assert.deepEqual(await page.evaluate(()=>sent),[]);
  assert.equal(await page.getByText('Checking delivery…',{exact:true}).count(),0);
  const input=page.getByRole('textbox',{name:'Message',exact:true});
  await input.fill('Synthetic new question');
  await input.press('Enter');
  await page.waitForFunction(()=>sent.length>0,null,{timeout:4000});
  assert.deepEqual(await page.evaluate(()=>sent.map(x=>x[2])),['Synthetic new question']);
  const resume=page.getByRole('button',{name:'Resume unchanged delivery',exact:true});
  assert.equal(await resume.count(),5);
  await resume.nth(1).click({timeout:3000});
  await page.waitForFunction(()=>sent.length===2,null,{timeout:4000});
  await resume.nth(4).waitFor({state:'detached',timeout:4000});
  assert.deepEqual(await page.evaluate(()=>sent[1]),originals[1]);
  assert.deepEqual(await page.evaluate(async()=> (await delivery.list()).map(i=>[i.id,i.key,i.body.text])),originals.filter((_,i)=>i!==1));
});

test('only exact missing receipts release a snapshot and never withdraw a later send, other chat or concurrent retry',async t=>{
  const {page}=await fixture(t);
  const statuses=await page.evaluate(async()=>{
    const enqueue=(id,text)=>delivery.enqueueMessage({automaticRetry:true,body:{text,conversation_id:id}});
    await enqueue(ids.conversation,'Synthetic earlier');
    await enqueue(crypto.randomUUID(),'Synthetic other');
    const queue=await drafts.read('workspace-delivery-v1');
    Object.assign(queue.items[0],{status:'failed',manualRetry:true,retryCount:4,error:{code:'message_delivery_unconfirmed'}});
    await drafts.save('workspace-delivery-v1',queue);
    const snapshot=await delivery.list(),item=snapshot[0],missing={status:404,code:'not_found'};
    const checks=[];
    for(const error of [{status:404},{code:'not_found',status:503},{status:404,code:'invalid_response'}])
      checks.push(await delivery.retainMissing(item,snapshot,error));
    checks.push(await delivery.retainMissing({...item,key:crypto.randomUUID()},snapshot,missing));
    await enqueue(ids.conversation,'Synthetic later');
    checks.push(await delivery.retainMissing(item,snapshot,missing));
    const state=(await delivery.list()).map(i=>i.status);
    await delivery.retry(item.id);
    checks.push(await delivery.retainMissing(item,snapshot,missing));
    return {checks,state};
  });
  assert.deepEqual(statuses,{checks:[false,false,false,false,true,false],state:['withdrawn','queued','queued']});
});

test('chat only previews matched images on verified answers and opens the owned version',async t=>{
  const {page}=await fixture(t);
  await page.route('**/assets/*/preview?**',route=>route.fulfill({contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLzWQAAAABJRU5ErkJggg==','base64')}));
  await page.evaluate(async()=>{
    const photo={id:ids.asset,mime_type:'image/png',filename:'Synthetic photo',url:'https://example.invalid/image'};
    const ref={record_id:ids.record,version:2,coordinate:'original_text',source_hash:'version2',matched_media:'image',assets:[photo]};
    window.syntheticMessages=[{id:ids.message,role:'assistant',text:'Synthetic photos',source_scope:'reply',status:'complete',
      sources:[ref,ref,{...ref,matched_media:undefined,assets:[{...photo,id:crypto.randomUUID()}]},
        {...ref,source_hash:'',assets:[{...photo,id:crypto.randomUUID()}]}]}];
    await makeChat({chatPage:true,capabilities:{ai:true,image_previews:true},assetURL:asset=>'/api/v1/assets/'+asset.id+'?owner='+ids.owner}).open();
  });
  const thumbs=page.locator('.chat-matched-images img');
  await thumbs.first().waitFor({timeout:4000});
  assert.equal(await thumbs.count(),1);
  assert.match(await thumbs.getAttribute('src'),/\/api\/v1\/assets\/50000000-0000-4000-8000-000000000001\/preview\?owner=.*&size=480$/);
  await page.getByRole('button',{name:'Open original Synthetic photo'}).click({timeout:3000});
  assert.deepEqual(await page.evaluate(()=>originals.map(([ref])=>[ref.record_id===ids.record,ref.version,ref.identity.userId===ids.owner])),[[true,2,true]]);
});
