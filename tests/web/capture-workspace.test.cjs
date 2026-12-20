'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { readFile, mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { chromium, webkit } = require('playwright');

async function fixture(t, { live = false } = {}) {
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://local').pathname;
    if (path === '/') return res.writeHead(200, {'Content-Type':'text/html'}).end('<!doctype html><html lang="en"><title>Synthetic note capture</title><main id="capture-root"></main></html>');
    const vditor = '/vendor/vditor/', markdown = '/vendor/markdown-it/';
    if (!live && path.startsWith(vditor)) return res.writeHead(404).end();
    const base = path.startsWith(markdown) ? '../../node_modules/markdown-it/' + path.slice(markdown.length)
      : path.startsWith(vditor) ? '../../node_modules/vditor/' + path.slice(vditor.length) : '../../apps/web/' + path.slice(1);
    try { const body = await readFile(join(__dirname, base)); res.writeHead(200, {'Content-Type':path.endsWith('.css') ? 'text/css' : 'text/javascript'}).end(body); } catch { res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const profile = await mkdtemp(join(tmpdir(), 'tormie-note-synthetic-'));
  const context = await (process.env.TORMIE_TEST_BROWSER === 'webkit' ? webkit : chromium).launchPersistentContext(profile,{headless:true});
  const page = await context.newPage();
  t.after(async () => { await context.close(); await new Promise(resolve => server.close(resolve)); await rm(profile,{recursive:true,force:true}); });
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  const setup = () => page.evaluate(async () => {
    const { createCaptureWorkspace } = await import('/capture-workspace.mjs');
    const { WorkspaceDrafts } = await import('/workspace-drafts.mjs');
    window.identity ||= {origin:location.origin,userId:'10000000-0000-4000-8000-000000000001',generation:1};
    window.calls = []; window.events = []; window.offline = true;
    window.drafts = new WorkspaceDrafts({getIdentity:() => identity});
    window.capture = createCaptureWorkspace({root:document.querySelector('main'),drafts,getIdentity:() => identity,capabilities:{capture_context:true},getLocation:async () => { if(window.locationGate) return locationGate; throw new Error('Synthetic location denial'); },
      onQueued:(receipt,item) => events.push({type:'queued',receipt,item}),onSaved:(receipt,item) => events.push({type:'saved',receipt,item}),
      request:async (path,options) => {
        const pending = await drafts.read('workspace-delivery-v1');
        calls.push({path,body:options.body instanceof Blob ? {bytes:[...new Uint8Array(await options.body.arrayBuffer())]} : options.body,key:options.idempotencyKey,durable:pending?.items?.length > 0});
        if (window.networkGate) await networkGate;
        if (offline) throw new Error('Synthetic offline');
        if(path === '/assets') return {asset:{id:'20000000-0000-4000-8000-000000000001',filename:'synthetic.txt',mime_type:options.body.type,size_bytes:options.body.size,sha256:options.headers['X-Content-SHA256']}};
        return {record:{...options.body,version:1,user_id:identity.userId}};
      }});
    await capture.open();
  });
  await setup(); return {page,setup};
}
const input = page => page.getByRole('textbox', {name:'Note Markdown source',exact:true});

test('annotation keeps a separately scoped draft and saves an exact source reference without replacing the original',async t=>{
 const {page}=await fixture(t);await input(page).fill('Synthetic main note draft');
 await page.evaluate(async()=>{await capture.prepareClose();capture.dispose();const {createCaptureWorkspace}=await import('/capture-workspace.mjs');window.annotationSource={record_id:'30000000-0000-4000-8000-000000000001',version:1,quote:'  Exact synthetic source 🪷\n',purpose:'annotation'};window.capture=createCaptureWorkspace({root:document.querySelector('main'),getIdentity:()=>identity,drafts,draftKey:'note-annotation:'+annotationSource.record_id+':1',annotationSource,heading:'Annotation',request:async(path,options)=>{calls.push({path,body:options.body,key:options.idempotencyKey});return {record:{...options.body,version:1,user_id:identity.userId}};}});await capture.open();});
 await page.evaluate(()=>{window.expectedAnnotation=structuredClone(annotationSource);annotationSource.version=9;annotationSource.quote='Synthetic later source mutation';document.querySelector('.capture-workspace-actions input[type=checkbox]').checked=true;});
 await input(page).fill('Synthetic separate annotation');await page.getByRole('button',{name:'Save note',exact:true}).click();await page.waitForFunction(()=>calls.some(call=>call.path==='/records'));
 assert.deepEqual(await page.evaluate(()=>calls.find(call=>call.path==='/records').body.meta.annotation_source),await page.evaluate(()=>expectedAnnotation));
 assert.equal(await page.evaluate(async()=>(await drafts.read('note-capture-text')).text),'Synthetic main note draft');
 assert.deepEqual(await page.evaluate(()=>calls.map(call=>call.path)),['/records']);
});

test('exact authored source survives close/reopen and IndexedDB reload with no processing', async t => {
  const {page,setup}=await fixture(t);
  const text='  # Synthetic original  \n\nA  line & <b>literal</b>\n';
  await input(page).fill(text);
  await page.getByRole('button',{name:'Close note editor',exact:true}).click();
  await page.waitForFunction(() => document.querySelector('.capture-workspace').hidden);
  await page.evaluate(() => capture.open()); assert.equal(await input(page).inputValue(),text);
  await page.reload(); await setup(); assert.equal(await input(page).inputValue(),text);
  assert.deepEqual(await page.evaluate(() => calls),[]);
});

test('opening from an empty or different quick note preserves the recovered note draft', async t => {
  const {page,setup}=await fixture(t);
  await input(page).fill('Synthetic unfinished full note');
  await page.getByRole('button',{name:'Close note editor',exact:true}).click();
  await page.waitForFunction(() => document.querySelector('.capture-workspace').hidden);
  await page.evaluate(()=>capture.open({text:''}));
  assert.equal(await input(page).inputValue(),'Synthetic unfinished full note');
  await page.evaluate(()=>capture.open({text:'Synthetic separate quick note'}));
  assert.equal(await input(page).inputValue(),'Synthetic unfinished full note');
  await page.reload();await setup();
  assert.equal(await input(page).inputValue(),'Synthetic unfinished full note');
  assert.deepEqual(await page.evaluate(()=>calls),[]);
});

test('keyboard formatting is authored source and survives reload and Save',async t=>{
  const {page,setup}=await fixture(t);
  await input(page).fill('Synthetic selected');
  await input(page).evaluate(element=>{element.setSelectionRange(0,element.value.length);element.dispatchEvent(new KeyboardEvent('keydown',{key:'b',ctrlKey:true,bubbles:true,cancelable:true}));});
  assert.equal(await input(page).inputValue(),'**Synthetic selected**');
  await page.evaluate(()=>capture.prepareClose());
  // Formatting queues an IndexedDB write. Confirm the durable original before
  // destroying the page; a DOM value alone is not a storage acknowledgement.
  await page.waitForFunction(async()=> (await drafts.read('note-capture-text'))?.text==='**Synthetic selected**');
  await page.reload();await setup();
  assert.equal(await input(page).inputValue(),'**Synthetic selected**');
  await page.getByRole('button',{name:'Save note',exact:true}).click();
  await page.waitForFunction(()=>calls.some(call=>call.path==='/records'));
  assert.equal(await page.evaluate(()=>calls.find(call=>call.path==='/records').body.text),'**Synthetic selected**');
});

test('inner close finishes active recording and retains exact original before hiding',async t=>{
  const {page,setup}=await fixture(t);
  await page.evaluate(()=>{
    window.stops=0;
    Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getUserMedia:async()=>({getTracks:()=>[{stop:()=>stops++}]})}});
    window.MediaRecorder=class{static isTypeSupported(){return true;}constructor(){this.mimeType='audio/webm';this.state='inactive';}start(){this.state='recording';}stop(){this.state='inactive';this.ondataavailable?.({data:new Blob(['Synthetic exact recorded bytes'],{type:'audio/webm'})});this.onstop?.();}};
  });
  await page.getByRole('button',{name:'Record voice',exact:true}).click();
  await page.getByRole('button',{name:'Finish recording',exact:true}).waitFor();
  await page.getByRole('button',{name:'Close note editor',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('.capture-workspace').hidden);
  assert.ok(await page.evaluate(()=>stops>0));
  await page.reload();await setup();
  await page.locator('.capture-audio-draft[aria-label^="voice-"]').getByRole('button',{name:'Play original audio'}).waitFor();
  const recovered=await page.evaluate(async()=>{const draft=await drafts.read('note-capture-media');return {bytes:await draft.attachments[0].blob.text(),count:draft.attachments.length,calls:calls.length};});
  assert.deepEqual(recovered,{bytes:'Synthetic exact recorded bytes',count:1,calls:0});
});

test('local receipt precedes network and submitted text clears while newer writing survives', async t => {
  const {page}=await fixture(t);
  await input(page).fill('Synthetic frozen original');
  await page.evaluate(() => { window.networkGate = new Promise(resolve => window.releaseNetwork=resolve); });
  await page.getByRole('button',{name:'Save note',exact:true}).click();
  await page.waitForFunction(() => calls.length===1);
  assert.equal(await input(page).inputValue(),'');
  assert.deepEqual(await page.evaluate(() => ({durable:calls[0].durable,queued:events[0].type,saved:events.some(e=>e.type==='saved')})),{durable:true,queued:'queued',saved:false});
  await input(page).fill('Synthetic next draft');
  await page.evaluate(() => {offline=false;releaseNetwork();});
  await page.waitForFunction(() => events.some(e=>e.type==='saved'));
  assert.equal(await input(page).inputValue(),'Synthetic next draft');
});

test('media-only save retains original bytes offline and retries without invented text or AI', async t => {
  const {page}=await fixture(t);
  await page.getByLabel('Choose original files',{exact:true}).setInputFiles({name:'synthetic.txt',mimeType:'text/plain',buffer:Buffer.from([0,255,44])});
  await page.getByText('Draft kept on this device · not sent.',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Save note',exact:true}).click();
  await page.getByRole('button',{name:'Retry pending notes',exact:true}).waitFor();
  const queued=await page.evaluate(async () => { const q=await drafts.read('workspace-delivery-v1');return {text:q.items[0].body.text,feedback:q.items[0].askFeedback,bytes:[...new Uint8Array(await q.items[0].media[0].blob.arrayBuffer())]}; });
  assert.deepEqual(queued,{text:'',feedback:false,bytes:[0,255,44]});
  await page.waitForFunction(() => calls.length === 1);
  const firstKey=await page.evaluate(() => calls[0].key);
  await page.evaluate(() => {offline=false;});await page.getByRole('button',{name:'Retry pending notes',exact:true}).click();
  await page.waitForFunction(() => events.some(e=>e.type==='saved'));
  assert.equal(await page.evaluate(() => calls[1].key),firstKey);
  assert.equal(await page.evaluate(() => calls.find(c=>c.path==='/records').body.text),'');
  assert.equal(await page.evaluate(() => calls.some(c=>/transcribe|feedback/.test(c.path))),false);
});

test('location denial and an account switch during location leave owner drafts unchanged', async t => {
  const {page}=await fixture(t);
  await input(page).fill('Synthetic prior words');
  await page.getByRole('button',{name:'Add current location',exact:true}).click();
  await page.getByRole('status').filter({hasText:'Location was not added'}).waitFor();
  assert.equal(await input(page).inputValue(),'Synthetic prior words');
  await page.evaluate(() => {window.locationGate=new Promise(resolve => window.releaseLocation=resolve);});
  await page.getByRole('button',{name:'Add current location',exact:true}).click();
  await page.evaluate(async () => {identity={...identity,userId:'10000000-0000-4000-8000-000000000002',generation:2};await capture.refresh();releaseLocation({latitude:1,longitude:2});});
  assert.equal(await input(page).inputValue(),'');
  await page.evaluate(async () => {identity={...identity,userId:'10000000-0000-4000-8000-000000000001',generation:3};await capture.refresh();});
  assert.equal(await input(page).inputValue(),'Synthetic prior words');
  assert.equal(await page.evaluate(() => calls.length),0);
});

test('pinned real Vditor preserves restored source and offers live formatting without duplicate IDs', async t => {
  const {page}=await fixture(t,{live:true});
  await page.evaluate(async () => capture.open({text:'  # Synthetic heading  \n\n\nA  paragraph.\n\n'}));
  await page.getByRole('button',{name:'Show Markdown source',exact:true}).waitFor();
  await page.getByRole('button',{name:'Show Markdown source',exact:true}).click();
  assert.equal(await input(page).inputValue(),'  # Synthetic heading  \n\n\nA  paragraph.\n\n');
  await input(page).fill('Synthetic text');await page.locator('.capture-workspace-tools').getByRole('button',{name:'Bold',exact:true}).click();
  assert.match(await input(page).inputValue(),/\*\*/);
  await page.getByRole('button',{name:'Show live formatting',exact:true}).click();
  assert.equal(await page.getByRole('textbox',{name:'Note',exact:true}).isVisible(),true);
  assert.equal(await page.locator('#capture').count(),0);
  assert.equal(await page.evaluate(() => calls.length),0);
});

test('live history handles rapid undo, the platform redo shortcut, focused Edit commands and a new edit branch', async t => {
  const {page} = await fixture(t, {live:true});
  const live = page.getByRole('textbox', {name:'Note',exact:true});
  const original = 'Synthetic 中文 🌱';
  await live.focus();
  await page.keyboard.insertText(original);
  await page.keyboard.press('ControlOrMeta+z');
  assert.equal((await live.textContent()).trim(), '');
  await page.keyboard.press('ControlOrMeta+Shift+z');
  assert.equal(await live.textContent(), original);

  const menu = (target, action) => target.evaluate((element, command) => !element.dispatchEvent(new CustomEvent('tormie-edit-history', {
    detail:command, bubbles:true, cancelable:true
  })), action);
  const save = page.getByRole('button', {name:'Save note',exact:true});
  await save.focus();
  assert.equal(await menu(save, 'undo'), false);
  assert.equal(await live.textContent(), original);
  await live.focus();
  assert.equal(await menu(live, 'undo'), true);
  assert.equal((await live.textContent()).trim(), '');
  assert.equal(await live.evaluate(element => element.contains(getSelection().anchorNode)), true);

  const replacement = 'Synthetic fresh branch 🪷';
  await page.keyboard.insertText(replacement);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  assert.equal(await live.textContent(), replacement);
  assert.equal(await menu(live, 'undo'), true);
  assert.equal(await menu(live, 'redo'), true);
  assert.equal(await page.evaluate(() => calls.length), 0);
  await page.keyboard.press('ControlOrMeta+Enter');
  await page.waitForFunction(() => calls.some(call => call.path === '/records'));
  assert.equal(await page.evaluate(() => calls.find(call => call.path === '/records').body.text), replacement + '\n');
  await live.waitFor();
  await live.press('ControlOrMeta+Shift+z');
  assert.equal((await live.textContent()).trim(), '');
});

test('source toolbar formatting can be undone and redone in a restored draft', async t => {
  const {page} = await fixture(t);
  const raw = input(page), original = '  Synthetic 原文 🪷 & <text>\n\tSecond line  ';
  await page.evaluate(text => capture.open({text}), original);
  assert.equal(await raw.inputValue(), original);
  await raw.selectText();
  await page.locator('.capture-workspace-tools').getByRole('button', {name:'Bold',exact:true}).click();
  assert.equal(await raw.inputValue(), '**' + original + '**');
  await raw.press('ControlOrMeta+z');
  assert.equal(await raw.inputValue(), original);
  await raw.press('ControlOrMeta+Shift+z');
  assert.equal(await raw.inputValue(), '**' + original + '**');
  await page.waitForFunction(async value => (await drafts.read('note-capture-text'))?.text === value, '**' + original + '**');
});


test('new typed draft remains when a local queue commit completes late', async t => {
  const {page}=await fixture(t);
  await input(page).fill('Synthetic submitted original');
  await page.evaluate(() => {
    const real=drafts.forIdentity.bind(drafts);
    drafts.forIdentity=owner => {
      const store=real(owner),save=store.save.bind(store);
      store.save=async (key,value) => {if(key==='workspace-delivery-v1'&&!window.didGate){window.didGate=true;await new Promise(resolve=>window.releaseLocal=resolve);}return save(key,value);};
      return store;
    };
  });
  await page.getByRole('button',{name:'Save note',exact:true}).click();
  await page.waitForFunction(() => window.releaseLocal);
  await input(page).fill('Synthetic new words while saving');
  await page.evaluate(() => releaseLocal());
  await page.waitForFunction(() => events.some(e=>e.type==='queued'));
  assert.equal(await input(page).inputValue(),'Synthetic new words while saving');
  assert.equal(await page.evaluate(async () => (await drafts.read('workspace-delivery-v1')).items[0].body.text),'Synthetic submitted original');
});

test('redo with no history does not retain a submitted draft during a local save', async t => {
  const {page} = await fixture(t, {live:true});
  const live = page.getByRole('textbox', {name:'Note',exact:true});
  await live.fill('Synthetic wait for the save receipt');
  await page.evaluate(() => {
    const real = drafts.forIdentity.bind(drafts);
    drafts.forIdentity = owner => {
      const store = real(owner), save = store.save.bind(store);
      store.save = async (key, value) => {
        if (key === 'workspace-delivery-v1' && !window.releaseLocal) await new Promise(resolve => window.releaseLocal = resolve);
        return save(key, value);
      };
      return store;
    };
  });
  await live.press('ControlOrMeta+Enter');
  await page.waitForFunction(() => window.releaseLocal);
  await live.press('ControlOrMeta+Shift+z');
  await page.evaluate(() => releaseLocal());
  await page.waitForFunction(() => events.some(event => event.type === 'queued'));
  assert.equal((await live.textContent()).trim(), '');
});

test('explicit location is visible Markdown and capture metadata while restore never processes it', async t => {
  const {page}=await fixture(t);
  await input(page).fill('Synthetic place');
  await page.evaluate(() => {window.locationGate=Promise.resolve({coords:{latitude:1.25,longitude:-2.5,accuracy:12},timestamp:1000});});
  await page.getByRole('button',{name:'Add current location',exact:true}).click();
  await page.getByRole('status').filter({hasText:'Location added'}).waitFor();
  assert.match(await input(page).inputValue(),/\[Location: 1.250000, -2.500000\]\(https:\/\/maps.apple.com/);
  await page.getByRole('button',{name:'Save note',exact:true}).click();
  await page.waitForFunction(() => calls.length);
  assert.deepEqual(await page.evaluate(() => calls[0].body.meta.capture_context.location),{latitude:1.25,longitude:-2.5,horizontal_accuracy_meters:12,captured_at:'1970-01-01T00:00:01.000Z',precision:'full',source:'device_one_shot'});
});

test('undoing a location omits it from Save while redo restores its structured metadata', async t => {
  const {page} = await fixture(t);
  const raw = input(page), original = 'Synthetic note without a location';
  const location = page.getByRole('button', {name:'Add current location',exact:true});
  const save = page.getByRole('button', {name:'Save note',exact:true});
  await page.evaluate(() => {
    window.offline = false;
    window.locationGate = Promise.resolve({coords:{latitude:1.25,longitude:-2.5,accuracy:12}});
  });
  for (const redo of [false, true]) {
    await page.evaluate(text => capture.open({text}), original);
    await raw.evaluate(node => node.setSelectionRange(node.value.length, node.value.length));
    await location.click();
    await page.getByRole('status').filter({hasText:'Location added'}).waitFor();
    await raw.press('ControlOrMeta+z');
    assert.equal(await raw.inputValue(), original);
    if (redo) await raw.press('ControlOrMeta+Shift+z');
    await save.click();
    await page.waitForFunction(count => events.filter(event => event.type === 'saved').length === count, redo ? 2 : 1);
    const body = await page.evaluate(() => calls.at(-1).body);
    assert.equal(body.text.includes('maps.apple.com'), redo);
    assert.equal(body.meta.capture_context.location?.latitude, redo ? 1.25 : undefined);
  }
});

test('a text-only save retires the rejected attachment without adding it to the note',async t=>{
  const {page}=await fixture(t);
  await input(page).fill('Synthetic text only');
  const error=page.getByText('This file is empty. Choose another original.',{exact:true});
  await page.getByLabel('Choose original files',{exact:true}).setInputFiles({name:'empty.png',mimeType:'image/png',buffer:Buffer.alloc(0)});
  await error.waitFor();
  await page.getByRole('button',{name:'Save note',exact:true}).click();
  await page.waitForFunction(()=>events.some(event=>event.type==='queued'));
  assert.equal(await error.count(),0);
  const note=await page.evaluate(async()=>{const [item]=(await drafts.read('workspace-delivery-v1')).items;return [item.body.text,item.media.length]});
  assert.deepEqual(note,['Synthetic text only',0]);
});

test('failed local queue commit keeps the current draft and never starts network', async t => {
  const {page}=await fixture(t);
  await input(page).fill('Synthetic must remain');
  await page.evaluate(() => {
    const real=drafts.forIdentity.bind(drafts);drafts.forIdentity=owner=>{const store=real(owner),save=store.save.bind(store);store.save=(key,value)=>key==='workspace-delivery-v1'?Promise.reject(new Error('Synthetic device quota')):save(key,value);return store;};
  });
  await page.getByRole('button',{name:'Save note',exact:true}).click();
  await page.getByRole('status').filter({hasText:'Synthetic device quota'}).waitFor();
  assert.equal(await input(page).inputValue(),'Synthetic must remain');
  assert.equal(await page.evaluate(() => calls.length),0);
  assert.equal(await page.evaluate(() => events.length),0);
});

test('held voice can cancel a late permission grant without network or lost text', async t => {
  const {page}=await fixture(t);
  await input(page).fill('Synthetic text beside voice');
  await page.evaluate(() => {window.stops=0;Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getUserMedia:()=>new Promise(resolve=>window.grant=()=>resolve({getTracks:()=>[{stop:()=>stops++}]}))}});});
  const held=page.getByRole('button',{name:'Record voice',exact:true});await held.focus();await page.keyboard.down('Space');
  await page.waitForFunction(() => window.grant);
  await page.keyboard.up('Space');await page.evaluate(() => grant());
  await page.waitForFunction(() => stops===1);
  assert.equal(await input(page).inputValue(),'Synthetic text beside voice');
  assert.equal(await page.evaluate(() => calls.length),0);
});

test('real live edits save authored Markdown and narrow text scaling keeps actions reachable', async t => {
  const {page}=await fixture(t,{live:true});
  await page.getByRole('textbox',{name:'Note',exact:true}).fill('Synthetic live writing');
  await page.getByRole('button',{name:'Save note',exact:true}).click();
  await page.waitForFunction(() => calls.length);
  assert.equal(await page.evaluate(() => calls[0].body.text),'Synthetic live writing\n');
  await page.setViewportSize({width:320,height:740});
  await page.evaluate(() => {const style=document.createElement('style');style.textContent='.capture-workspace{font-size:24px}.capture-workspace button,.capture-workspace-actions label{font-size:20px}';document.head.append(style);});
  await page.getByRole('button',{name:'Save note',exact:true}).scrollIntoViewIfNeeded();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.equal(await page.getByRole('button',{name:'Save note',exact:true}).isVisible(),true);
  await page.screenshot({path:join(__dirname,'../../.local/parity/task-4d-narrow-'+(process.env.TORMIE_TEST_BROWSER||'chromium')+'.png'),fullPage:true});
});

test('an uncertain post-receipt draft clear retries the frozen save identity after reload', async t => {
  const {page,setup}=await fixture(t);
  await input(page).fill('Synthetic uncertain local cleanup');
  await page.evaluate(() => {
    const real=drafts.forIdentity.bind(drafts);drafts.forIdentity=owner=>{const store=real(owner),save=store.save.bind(store);store.save=(key,value)=>key==='note-capture-text'&&value.text===''?Promise.reject(new Error('Synthetic cleanup storage failure')):save(key,value);return store;};
  });
  await page.getByRole('button',{name:'Save note',exact:true}).click();
  await page.getByRole('status').filter({hasText:'current draft could not be cleared'}).waitFor();
  const first=await page.evaluate(async()=>{const q=await drafts.read('workspace-delivery-v1');return {id:q.items[0].id,key:q.items[0].key};});
  await page.reload();await setup();await page.getByRole('button',{name:'Save note',exact:true}).click();
  await page.waitForFunction(()=>events.some(e=>e.type==='queued'));
  const after=await page.evaluate(async()=>{const q=await drafts.read('workspace-delivery-v1');return q.items.map(item=>({id:item.id,key:item.key}));});
  assert.deepEqual(after,[first]);
});
