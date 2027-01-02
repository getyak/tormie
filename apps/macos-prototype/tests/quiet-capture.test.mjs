import {test} from 'node:test';
import assert from 'node:assert/strict';
import {webkit} from 'playwright';
import {fixture} from './helpers/mac-surface.mjs';

test('Notes grows with the draft and only scrolls the document when the pane fills',async t=>{
 const {page,errors}=await fixture(t,webkit,{signedIn:true,native:true,desktop:true});
 const writer=page.locator('#captureForm');
 const editor=writer.getByRole('textbox',{name:'New record',exact:true});
 const measure=()=>writer.evaluate(form=>{
  const body=form.querySelector('.capture-document');
  return {height:form.clientHeight,overflow:body.scrollHeight-body.clientHeight,
   saveBottom:form.querySelector('.capture-save').getBoundingClientRect().bottom,
   feed:document.querySelector('[data-mac-notes-scroll]').clientHeight};
 });
 await editor.fill('Synthetic');
 const short=await measure();
 await page.keyboard.insertText('沿着河边走一段，路过咖啡馆和书店。'.repeat(24));
 const wrapped=await measure();
 assert.ok(wrapped.height>short.height+180);
 assert.equal(wrapped.overflow,0);
 await page.setViewportSize({width:760,height:1000});
 const narrow=await measure();
 assert.ok(narrow.height>wrapped.height);
 assert.equal(narrow.overflow,0);
 await page.setViewportSize({width:760,height:420});
 const compact=await measure();
 assert.ok(compact.overflow>0 && compact.saveBottom<=420 && compact.feed>0);
 await page.setViewportSize({width:1200,height:820});
 assert.deepEqual(await measure(),wrapped);
 await editor.press('Enter');
 await page.keyboard.insertText('第二段');
 await editor.press('Meta+a');
 await editor.press('Backspace');
 await writer.locator('[data-writing-empty]').waitFor();
 assert.equal((await measure()).height,short.height);
 assert.deepEqual(errors,[]);
});

test('a long paste follows the caret but leaves manual scrolling alone until typing resumes',async t=>{
 const {page,errors}=await fixture(t,webkit,{signedIn:true,native:true,desktop:true});
 const writer=page.locator('#captureForm');
 const editor=writer.getByRole('textbox',{name:'New record',exact:true});
 await editor.focus();
 await editor.evaluate(node=>{
  const clipboardData=new DataTransfer();
  clipboardData.setData('text/plain','Synthetic long paragraph.\n\n'.repeat(40)+'End');
  node.dispatchEvent(new ClipboardEvent('paste',{clipboardData,bubbles:true,cancelable:true}));
 });
 const caretVisible=()=>{
  const body=document.querySelector('#captureForm .capture-document');
  const range=getSelection().getRangeAt(0).getBoundingClientRect();
  const box=body.getBoundingClientRect();
  return body.scrollTop>0 && range.height>0 && range.top>=box.top && range.bottom<=box.bottom;
 };
 await page.waitForFunction(caretVisible);
 await page.setViewportSize({width:680,height:430});
 await page.waitForFunction(caretVisible);
 const body=writer.locator('.capture-document');
 // Let the resize observer finish its scheduled layout before scrolling by hand.
 const settle=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 await settle();
 await body.evaluate(node=>{node.scrollTop=0;});
 await settle();
 assert.equal(await body.evaluate(node=>node.scrollTop),0);
 await page.keyboard.insertText('继续输入');
 await page.waitForFunction(caretVisible);
 await editor.press('Meta+a');
 await editor.press('Backspace');
 await writer.locator('[data-writing-empty]').waitFor();
 assert.equal(await body.evaluate(node=>node.scrollHeight-node.clientHeight),0);
 assert.deepEqual(errors,[]);
});

test('Float this draft keeps the mounted Mac writer, selection and attachment through expansion',async t=>{
 const {page,errors,mutations}=await fixture(t,webkit,{signedIn:true,native:true,desktop:true,
  capabilities:{voice_jobs:true,voice:true},account:{configuration:{voice:{live_captions:true}}},
  initScript:()=>{
   window.writerRequests=[];
   window.tormieDeviceCaptions=true;
   window.webkit={messageHandlers:{tormie:{postMessage(message){
    const result={id:message.id,ok:true,shortcuts:[]};
    if(message.kind==='window'){
     window.writerRequests.push(message.action);
     const quickNote=message.action==='floatWriter';
     dispatchEvent(new CustomEvent('tormie-window-state',{detail:{quickNote,pinned:quickNote,focusCapture:true,compact:quickNote}}));
    }
    queueMicrotask(()=>dispatchEvent(new CustomEvent('tormie-native-result',{detail:result})));
   }}}};
  }});
 const writer=page.locator('#captureForm');
 const editor=writer.getByRole('textbox',{name:'New record',exact:true});
 const float=page.getByRole('button',{name:'Float this draft'});
 await page.route('**/api/client-drafts/assets/*',route=>route.fulfill({json:{saved:true}}));
 await writer.getByLabel('Choose original files').setInputFiles({name:'synthetic.txt',mimeType:'text/plain',buffer:Buffer.from('Synthetic attachment')});
 const file=writer.getByText('synthetic.txt',{exact:true});
 await file.waitFor();
 await editor.fill('Synthetic draft.');
 await editor.evaluate(node=>{
  window.mountedWriter=node;
  const text=document.createTreeWalker(node,NodeFilter.SHOW_TEXT).nextNode();
  getSelection().setBaseAndExtent(text,10,text,15);
 });
 await float.click();
 await page.locator('.shell.quick-note').waitFor();
 await page.setViewportSize({width:420,height:262});
 assert.equal(await float.isVisible(),false);
 assert.equal(await editor.evaluate(node=>node===window.mountedWriter&&node===document.activeElement),true);
 assert.equal(await page.evaluate(()=>getSelection().toString()),'draft');
 await page.keyboard.insertText('writing');
 await file.waitFor();
 // At 420px the recording options fit. Narrow the same window to exercise overflow.
 await writer.getByLabel('Recording options',{exact:true}).waitFor();
 await page.setViewportSize({width:320,height:262});
 const more=writer.getByLabel('More tools',{exact:true});
 await more.click();
 const local=writer.getByRole('button',{name:'Record audio with live text'});
 assert.equal(await local.isVisible(),false);
 await writer.getByRole('button',{name:'Recording options'}).click();
 assert.match(await local.innerText(),/on this Mac/);
 assert.match(await writer.getByRole('button',{name:'Record video with live captions'}).innerText(),/Sends audio to Doubao/);
 await page.keyboard.press('Escape');
 await page.keyboard.press('Escape');
 await page.setViewportSize({width:1200,height:820});
 await page.evaluate(()=>dispatchEvent(new CustomEvent('tormie-window-state',{detail:{quickNote:false,pinned:false,compact:false}})));
 await float.waitFor();
 assert.equal(await editor.evaluate(node=>node===window.mountedWriter),true);
 assert.equal(await editor.innerText(),'Synthetic writing.');
 assert.equal(await file.isVisible(),true);
 assert.deepEqual(await page.evaluate(()=>window.writerRequests),['floatWriter']);
 assert.equal(mutations.includes('/api/records'),false);
 assert.deepEqual(errors,[]);
});

test('Mac Notes reveals its tools on demand and restores the same draft',async t=>{
 const {page,errors}=await fixture(t,webkit,{signedIn:true,desktop:true,openCapture:false});
 const idle=page.getByRole('button',{name:'Write a note',exact:true});
 const editor=page.getByRole('textbox',{name:'New record',exact:true});
 const tools=page.getByRole('group',{name:'Note tools',exact:true});
 await idle.waitFor({timeout:2000});
 assert.equal(await tools.isVisible(),false);
 await idle.focus();
 await page.keyboard.press('Enter');
 await editor.waitFor();
 assert.equal(await editor.evaluate(node=>node===document.activeElement),true);
 assert.equal(await tools.isVisible(),true);

 const address='https://example.test/journal?mode=read#day2';
 const destinations=[];
 page.on('request',request=>{if(request.url().startsWith('https://example.test/'))destinations.push(request.url());});
 await editor.evaluate((node,text)=>{
  const clipboardData=new DataTransfer();
  clipboardData.setData('text/plain',text);
  node.dispatchEvent(new ClipboardEvent('paste',{clipboardData,bubbles:true,cancelable:true}));
 },address);
 const source=page.getByText('example.test',{exact:true});
 await source.waitFor();
 const fullAddress=page.getByRole('link',{name:address,exact:true});
 assert.equal(await fullAddress.isVisible(),false);
 await source.click();
 assert.equal(await fullAddress.getAttribute('href'),address);
 assert.deepEqual(destinations,[]);
 assert.equal(await page.getByRole('button',{name:'Save',exact:true}).isEnabled(),true);
 await page.getByRole('button',{name:'Close editor',exact:true}).click();
 const resume=page.getByRole('button',{name:'Resume note draft',exact:true});
 await resume.waitFor();
 await resume.click();
 assert.equal(await editor.innerText(),address);
 assert.deepEqual(errors,[]);
});

test('External capture is separately retained and stays a draft until Save',async t=>{
 const {page,state,drafts,errors}=await fixture(t,webkit,{signedIn:true,native:true,desktop:true,initScript:()=>{
  window.captureBridge={pending:null,acknowledgments:[]};
  Object.defineProperty(window,'webkit',{configurable:true,value:{messageHandlers:{tormie:{postMessage(message){
   const bridge=window.captureBridge;
   if(message.kind==='workspaceChanged')return;
   const result={id:message.id,ok:true,noteActions:false};
   if(message.kind==='pendingCaptureLink'&&bridge.pending){
    result.draft=bridge.pending;
    dispatchEvent(new CustomEvent('tormie-window-state',{detail:{compact:true,quickNote:true,pinned:false,focusCapture:false}}));
   }
   if(message.kind==='acknowledgeCaptureLink'){
    bridge.acknowledgments.push(message.draftID);
    bridge.pending=null;
   }
   queueMicrotask(()=>dispatchEvent(new CustomEvent('tormie-native-result',{detail:result})));
  }}}}});
 }});
 let submission;
 await page.route(url=>url.pathname==='/api/records'&&url.searchParams.get('receipt')==='local',route=>{
  submission=route.request().postDataJSON();
  const record={id:'22222222-2222-4222-8222-222222222222',version:1,text:submission.text,createdAt:'2026-12-07T08:00:00Z',syncState:'pending'};
  state.records.unshift(record);
  return route.fulfill({json:{recordId:record.id,record}});
 });
 const main=page.getByRole('textbox',{name:'New record',exact:true});
 await main.fill('My unsent note.');
 const incoming={id:'44444444-4444-4444-8444-444444444444',text:'Selected text 中文',url:'https://example.test/reader?q=one%20two#heading'};
 await page.evaluate(draft=>{
  captureBridge.pending=draft;
  dispatchEvent(new Event('tormie-capture-link-ready'));
 },incoming);
 const dialog=page.getByRole('dialog',{name:'Quick note from a link',exact:true});
 const editor=dialog.getByRole('textbox',{name:'Imported note',exact:true});
 await editor.waitFor();
 const exact=incoming.text+'\n\n'+incoming.url;
 await page.waitForFunction(id=>captureBridge.acknowledgments.includes(id),incoming.id);
 assert.ok([...drafts.values()].some(draft=>draft.text===exact));
 assert.equal(submission,undefined);
 await dialog.getByRole('button',{name:'Save',exact:true}).click();
 await dialog.waitFor({state:'detached'});
 assert.equal(submission.text,exact);
 assert.equal(submission.reception,'none');
 assert.equal(await main.textContent(),'My unsent note.');
 assert.deepEqual(errors,[]);
});

test('Mac location picker keeps the note usable through failed fixes and saves the chosen place',async t=>{
 const {page,drafts,errors}=await fixture(t,webkit,{signedIn:true,native:true,desktop:true,openCapture:false,timeout:15000,initScript:()=>{
  window.fixRequests=0;
  window.mapsRequests=[];
  Object.defineProperty(window,'webkit',{configurable:true,value:{messageHandlers:{tormie:{postMessage(message){
   if(message.kind==='workspaceChanged')return;
   const result={id:message.id,ok:true,noteActions:false};
   if(message.kind==='location'){
    if(++window.fixRequests===1)result.error='Location did not arrive. Your draft is kept.';
    else Object.assign(result,{latitude:37.12345,longitude:-122.12345,accuracy:100,timestamp:Date.UTC(2026,11,7,8),precision:'reduced',place:{city:'Synthetic City'}});
   }
   if(message.kind==='openExternal')window.mapsRequests.push(message.url);
   queueMicrotask(()=>dispatchEvent(new CustomEvent('tormie-native-result',{detail:result})));
  }}}}});
 }});
 await page.setViewportSize({width:380,height:350});
 const toolbar=page.getByRole('group',{name:'Note tools'});
 const idle=page.getByRole('button',{name:'Write a note',exact:true});
 await idle.waitFor();
 assert.equal(await toolbar.isVisible(),false);
 await idle.click();
 const editor=page.getByRole('textbox',{name:'New record',exact:true});
 const original='Synthetic original.\n';
 await editor.fill(original.trimEnd());
 const formatting=toolbar.getByRole('button',{name:'Formatting',exact:true});
 await formatting.click();
 for(const name of ['Add a tag','Bold','Bulleted list','Numbered list','Code block']){
  assert.equal(await toolbar.getByRole('button',{name,exact:true}).isVisible(),true,name);
 }
 await formatting.click();
 for(const name of ['Add files','Record voice','Photo','Record video','Add location']){
  assert.equal(await toolbar.getByRole('button',{name,exact:true}).isVisible(),true,name);
 }
 const open=toolbar.getByRole('button',{name:'Add location',exact:true});
 const picker=page.getByRole('dialog',{name:'Choose a place'});
 const address=picker.getByRole('textbox',{name:'Place name or address'});
 const useCurrent=picker.getByRole('button',{name:'Use current location'});
 const remove=page.getByRole('button',{name:'Remove location',exact:true});
 await open.click();
 assert.equal(await toolbar.locator('.capture-more-panel').isVisible(),false);
 assert.equal(await address.evaluate(node=>node===document.activeElement),true);
 assert.equal(await page.evaluate(()=>fixRequests),0);
 await useCurrent.click();
 await picker.getByText('Current location unavailable. Enter a place above.',{exact:true}).waitFor();
 assert.equal(await remove.count(),0);
 assert.equal(await page.getByRole('button',{name:'Save',exact:true}).isEnabled(),true);
 await address.fill('测试路 87 号，二楼');
 await picker.getByRole('button',{name:'Look up in Maps'}).click();
 const maps=await page.evaluate(()=>mapsRequests);
 assert.equal(new URL(maps[0]).searchParams.get('q'),'测试路 87 号，二楼');
 await address.press('Enter');
 await picker.waitFor({state:'hidden'});
 await remove.waitFor();
 assert.equal(await editor.innerText(),original.trimEnd());
 await page.getByRole('button',{name:'Close editor',exact:true}).click();
 await page.getByRole('button',{name:'Resume note draft',exact:true}).click();
 const edit=page.getByRole('button',{name:'Change location, 测试路 87 号，二楼',exact:true});
 await edit.click();
 assert.equal(await address.inputValue(),'测试路 87 号，二楼');
 await address.press('Escape');
 await picker.waitFor({state:'hidden'});
 assert.equal(await editor.isVisible(),true);
 await remove.click();
 await remove.waitFor({state:'hidden'});
 // Larger targets in a taller window move the same place action into More.
 await page.setViewportSize({width:380,height:620});
 await toolbar.getByLabel('More tools',{exact:true}).click();
 await open.click();
 await useCurrent.click();
 await page.getByRole('button',{name:'Change location, Synthetic City',exact:true}).waitFor();
 let submission;
 await page.route(url=>url.pathname==='/api/records'&&url.searchParams.get('receipt')==='local',route=>{
  submission=route.request().postDataJSON();
  const record={id:'22222222-2222-4222-8222-222222222222',version:1,text:submission.text,createdAt:'2026-12-07T08:00:00Z',syncState:'pending'};
  return route.fulfill({json:{recordId:record.id,record}});
 });
 await page.getByRole('button',{name:'Save',exact:true}).click();
 await idle.waitFor();
 assert.equal(submission.text,original);
 assert.equal(submission.captureContext.location.latitude,37.12345);
 assert.equal(submission.captureContext.place.city,'Synthetic City');
 assert.equal(await page.evaluate(()=>fixRequests),2);
 assert.ok([...drafts.values()].some(draft=>draft.text===''&&!draft.capturePlace));
 assert.deepEqual(errors,[]);
});

test('Mac capture keeps Save available during composition and stores one of five matching places',async t=>{
 const {page,drafts,errors}=await fixture(t,webkit,{signedIn:true,desktop:true,capabilities:{note_places:true}});
 const editor=page.getByRole('textbox',{name:'New record',exact:true});
 const save=page.getByRole('button',{name:'Save',exact:true});
 let submission;
 await page.route(url=>url.pathname==='/api/records'&&url.searchParams.get('receipt')==='local',route=>{
  submission=route.request().postDataJSON();
  const record={id:'33333333-3333-4333-8333-333333333333',version:1,text:submission.text,
   meta:{capture_context:submission.captureContext},createdAt:'2026-12-07T08:00:00Z',syncState:'pending'};
  return route.fulfill({json:{recordId:record.id,record}});
 });
 await editor.fill('Synthetic original.');
 await editor.dispatchEvent('compositionstart');
 await editor.fill('Synthetic original. 上海');
 assert.equal(await save.isEnabled(),true);
 await save.dispatchEvent('click');
 assert.equal(submission,undefined);
 await editor.dispatchEvent('compositionend');

 const places=Array.from({length:7},(_,i)=>({
  id:'osm:N'+(100+i),label:i===0?'上海':'上海站',detail:'Synthetic district '+i,
  precision:i===0?'area':'place',latitude:31.2+i/100,longitude:121.5,category:'Station',aliases:['Shanghai'],
 }));
 const queries=[];
 const stale=Promise.withResolvers(), release=Promise.withResolvers();
 t.after(release.resolve);
 await page.route('**/api/shared/places/search?*',async route=>{
  const params=new URL(route.request().url()).searchParams;
  queries.push(Object.fromEntries(params));
  if(params.get('q')==='Paris'){
   stale.resolve();
   await release.promise;
   return route.fulfill({json:{places:[{...places[0],label:'Paris'}]}}).catch(()=>{});
  }
  return route.fulfill({json:{places,discovery_available:true}});
 });
 await page.getByRole('button',{name:'Add location',exact:true}).click();
 const picker=page.getByRole('dialog',{name:'Choose a place'});
 const input=picker.getByRole('combobox',{name:'Place name or address'});
 await input.fill('Paris');
 await stale.promise;
 await input.dispatchEvent('compositionstart');
 await input.fill('shang');
 await input.dispatchEvent('keydown',{key:'Enter',isComposing:true,bubbles:true});
 assert.equal(await picker.isVisible(),true);
 await input.fill('上海');
 await input.dispatchEvent('compositionend');
 const options=picker.getByRole('option');
 await options.nth(4).waitFor();
 release.resolve();
 assert.equal(await options.count(),5);
 assert.deepEqual(queries,[{q:'Paris',discover:'1'},{q:'上海',discover:'1'}]);
 assert.equal(await options.first().textContent(),'上海Synthetic district 0');
 await input.press('ArrowDown');
 await input.press('ArrowDown');
 assert.equal(await options.nth(1).getAttribute('aria-selected'),'true');
 await input.press('Enter');
 await picker.waitFor({state:'hidden'});
 const selected=page.getByRole('button',{name:'Change location, 上海站',exact:true});
 await selected.waitFor();
 assert.equal(await selected.getAttribute('title'),'上海站 · Synthetic district 1');

 await page.getByRole('button',{name:'Close editor',exact:true}).click();
 assert.ok([...drafts.values()].some(draft=>draft.capturePlace?.selected_place?.id===places[1].id));
 await page.getByRole('button',{name:'Resume note draft',exact:true}).click();
 await selected.waitFor();
 await save.click();
 await selected.waitFor({state:'hidden'});
 assert.equal(submission.text,'Synthetic original. 上海\n');
 assert.deepEqual(submission.captureContext,{selected_place:places[1]});
 assert.deepEqual(errors,[]);
});

test('editing a saved Mac note keeps Save changes available through IME confirmation',async t=>{
 const {page,state,errors}=await fixture(t,webkit,{signedIn:true,desktop:true});
 let savedText;
 await page.route('**/api/records/note/queue-edit',route=>{
  savedText=route.request().postDataJSON().text;
  return route.fulfill({json:{record:{...state.records[0],text:savedText,version:3},queued:false}});
 });
 const card=page.locator('[data-record="note"]');
 await card.locator('.record-body').dblclick();
 const editor=card.getByRole('textbox',{name:'Edit note'});
 const save=card.getByRole('button',{name:'Save changes'});
 await editor.fill('Synthetic edited note.');
 await editor.dispatchEvent('compositionstart');
 await editor.fill('Synthetic edited note. 你好');
 assert.equal(await save.isEnabled(),true);
 await save.dispatchEvent('click');
 assert.equal(savedText,undefined);
 await editor.dispatchEvent('compositionend');
 await save.click();
 await editor.waitFor({state:'detached'});
 assert.equal(savedText.trimEnd(),'Synthetic edited note. 你好');
 assert.deepEqual(errors,[]);
});

test('Mac capture saves both list types with a single icon and counts visible characters',async t=>{
 const {page,errors}=await fixture(t,webkit,{signedIn:true,desktop:true});
 const editor=page.getByRole('textbox',{name:'New record',exact:true});
 const toolbar=page.getByRole('group',{name:'Formatting',exact:true});
 const save=page.getByRole('button',{name:'Save',exact:true});
 const count=page.locator('[data-capture-count]');
 assert.equal(await save.locator('svg').count(),1);
 assert.equal(await save.textContent(),'');
 assert.equal(await count.isVisible(),false);

 await page.getByRole('button',{name:'Formatting',exact:true}).click();
 await toolbar.getByRole('button',{name:'Bulleted list',exact:true}).click();
 await editor.locator('ul > li').waitFor();
 assert.equal(await count.isVisible(),false);
 assert.equal(await save.isEnabled(),false);
 await page.keyboard.insertText('笔记👩‍💻');
 await page.waitForFunction(()=>document.querySelector('[data-capture-count]').textContent==='3');
 await page.keyboard.press('Enter');
 await page.keyboard.insertText('相册');
 await editor.locator('ul > li').nth(1).waitFor();
 await page.keyboard.press('Enter');
 await page.keyboard.press('Enter');

 await toolbar.getByRole('button',{name:'Numbered list',exact:true}).click();
 await editor.locator('ol > li').waitFor();
 await page.keyboard.insertText('第一步');
 await page.keyboard.press('Enter');
 await page.keyboard.insertText('第二步');
 await editor.locator('ol > li').nth(1).waitFor();
 await page.waitForFunction(()=>document.querySelector('[data-capture-count]').textContent==='11');

 let saved;
 await page.route(url=>url.pathname==='/api/records'&&url.searchParams.get('receipt')==='local',route=>{
  saved=route.request().postDataJSON();
  const record={id:'44444444-4444-4444-8444-444444444444',version:1,text:saved.text,
   createdAt:'2026-12-09T04:00:00Z',syncState:'pending'};
  return route.fulfill({json:{recordId:record.id,record}});
 });
 await save.click();
 await page.getByRole('button',{name:'Write a note',exact:true}).waitFor();
 assert.match(saved.text,/[*-] 笔记👩‍💻\n[*-] 相册/u);
 assert.match(saved.text,/1\. 第一步\n2\. 第二步/u);
 assert.deepEqual(errors,[]);
});

test('Mac inline edit inserts and continues a list in the same editor',async t=>{
 const {page,errors}=await fixture(t,webkit,{signedIn:true,desktop:true});
 const card=page.locator('[data-record="note"]');
 await card.locator('.record-body').dblclick();
 const tools=card.getByRole('toolbar',{name:'Edit note tools'});
 const editor=card.getByRole('textbox',{name:'Edit note',exact:true});
 assert.equal(await tools.locator('[data-source]').count(),0);
 await editor.fill('读原文');
 await editor.press('Meta+a');
 await tools.getByRole('button',{name:'Formatting',exact:true}).click();
 await tools.getByRole('button',{name:'Numbered list',exact:true}).click();
 await editor.locator('ol li').waitFor();
 await page.keyboard.press('ArrowRight');
 await page.keyboard.press('Enter');
 await page.keyboard.insertText('做摘记');
 assert.deepEqual(await editor.locator('ol li').allTextContents(),['读原文','做摘记']);
 await page.keyboard.press('Enter');
 await page.keyboard.press('Enter');
 await tools.getByRole('button',{name:'Bulleted list',exact:true}).click();
 await page.keyboard.insertText('记一个问题');
 await editor.locator('ul li').filter({hasText:'记一个问题'}).waitFor();
 const save=card.getByRole('button',{name:'Save changes',exact:true});
 assert.equal(await save.locator('svg').count(),1);
 assert.equal(await card.locator('[data-inline-count]').isVisible(),true);
 assert.deepEqual(errors,[]);
});

test('Mac inline edit accepts Return and finishes unchanged through the plane and native shortcut',async t=>{
 const {page,state,drafts,errors}=await fixture(t,webkit,{signedIn:true,native:true,desktop:true,openCapture:false,initScript:()=>{
  Object.defineProperty(window,'webkit',{configurable:true,value:{messageHandlers:{tormie:{postMessage(message){
   const result={id:message.id,ok:true,noteActions:false,shortcuts:[]};
   queueMicrotask(()=>dispatchEvent(new CustomEvent('tormie-native-result',{detail:result})));
  }}}}});
 }});
 const card=page.locator('[data-record="note"]');
 const rich=card.getByRole('textbox',{name:'Edit note',exact:true});
 const save=card.getByRole('button',{name:'Save changes',exact:true});
 const original=state.records[0].text;
 const requests=[];
 await page.route('**/api/records/note/queue-edit',route=>{
  const {text}=route.request().postDataJSON();
  requests.push(text);
  return route.fulfill({json:{record:{...state.records[0],text,version:3},queued:false}});
 });

 await card.locator('.record-body').dblclick();
 await rich.waitFor();
 assert.equal(await save.isEnabled(),true);
 await save.click();
 await rich.waitFor({state:'detached'});
 assert.deepEqual(requests,[]);
 assert.equal(await card.evaluate(node=>node===document.activeElement),true);

 await card.locator('.record-body').dblclick();
 await rich.waitFor();
 await rich.press('Meta+Enter');
 await rich.waitFor({state:'detached'});
 assert.deepEqual(requests,[]);

 const resumeDraft=Promise.withResolvers();
 await page.route('**/api/client-drafts?**',async route=>{
  const key=new URL(route.request().url()).searchParams.get('key');
  if(route.request().method()==='GET'&&key?.includes('account-record-edit:note'))await resumeDraft.promise;
  await route.fallback();
 });
 await card.locator('.record-body').dblclick();
 await rich.waitFor();
 assert.equal(await rich.getAttribute('aria-readonly'),'true');
 assert.equal(await rich.evaluate(node=>node===document.activeElement),true);
 resumeDraft.resolve();
 await page.locator('[data-record="note"] [data-inline-save]:enabled').waitFor();
 await page.evaluate(()=>dispatchEvent(new CustomEvent('tormie-run-shortcut',{detail:{action:'save'}})));
 await rich.waitFor({state:'detached'});
 assert.deepEqual(requests,[]);

 await card.locator('.record-body').dblclick();
 await rich.waitFor();
 await rich.fill('Synthetic temporary edit');
 await rich.fill(original);
 await save.click();
 await rich.waitFor({state:'detached'});
 assert.deepEqual(requests,[]);
 assert.equal([...drafts.keys()].some(key=>key.includes('account-record-edit:note')),false);

 await card.locator('.record-body').dblclick();
 await rich.waitFor();
 await rich.evaluate(node=>{
  const range=document.createRange();
  range.selectNodeContents(node);
  range.collapse(false);
  document.getSelection().removeAllRanges();
  document.getSelection().addRange(range);
 });
 await rich.press('Enter');
 assert.equal(await rich.isVisible(),true);
 await page.keyboard.insertText('第二段');
 await rich.locator('p').filter({hasText:'第二段'}).waitFor();
 await rich.press('Meta+Enter');
 await rich.waitFor({state:'detached'});
 assert.deepEqual(requests,[original+'\n\n第二段']);
 assert.deepEqual(errors,[]);
});

test('Mac Notes pins the writer and a blank composer exits without saving',async t=>{
 const {page,errors}=await fixture(t,webkit,{signedIn:true,native:true,desktop:true,openCapture:false,capabilities:{voice_jobs:true,voice:true},
  searchPage:({route,state})=>route.fulfill({json:{records:[...state.records,...Array.from({length:10},(_,index)=>({
   id:'synthetic-scroll-'+index,version:1,text:'A synthetic scroll fixture.',createdAt:new Date(Date.UTC(2026,10,9,index)).toISOString(),
  }))],next_cursor:null}}),
  initScript:()=>{
  Object.defineProperty(window,'webkit',{configurable:true,value:{messageHandlers:{tormie:{postMessage(message){
   queueMicrotask(()=>dispatchEvent(new CustomEvent('tormie-native-result',{detail:{id:message.id,ok:true,noteActions:false,shortcuts:[]}})));
  }}}}});
 }});
 const writes=[];
 page.on('request',req=>{if(req.method()!=='GET'&&/\/api\/(records|shared\/records|capture)(\/|$)/.test(new URL(req.url()).pathname))writes.push(req.url());});
 const start=page.getByRole('button',{name:'Write a note',exact:true});
 const editor=page.getByRole('textbox',{name:'New record',exact:true});
 await start.click();
 await editor.waitFor();
 const options=page.getByLabel('Recording options',{exact:true});
 const audioOnly=page.getByRole('button',{name:'Record audio only',exact:true});
 assert.equal(await audioOnly.isVisible(),false);
 await options.click();
 await audioOnly.waitFor();
 await page.keyboard.press('Escape');
 await audioOnly.waitFor({state:'hidden'});
 assert.equal(await editor.isVisible(),true);
 await editor.focus();
 await page.evaluate(()=>dispatchEvent(new CustomEvent('tormie-run-shortcut',{detail:{action:'save'}})));
 await editor.waitFor({state:'hidden'});
 assert.equal(await start.evaluate(node=>node===document.activeElement),true);
 await start.click();
 await editor.press('Escape');
 await editor.waitFor({state:'hidden'});
 assert.deepEqual(writes,[]);

 await page.setViewportSize({width:980,height:520});
 const heading=page.locator('[data-mac-notes] > .feed-heading'),headingBefore=await heading.boundingBox();
 await start.click();
 await editor.fill(Array.from({length:28},(_,index)=>'Synthetic paragraph '+index+'.').join('\n\n'));
 const layout=await page.locator('[data-mac-notes-scroll]').evaluate(pane=>{
  const dock=pane.parentElement.querySelector('[data-mac-notes-capture]');
  const documentBody=dock.querySelector('.capture-document');
  const footer=dock.querySelector('.capture-footer');
  const card=pane.querySelector('[data-record]');
  pane.scrollTop=0;
  const writerTop=dock.getBoundingClientRect().top,cardTop=card.getBoundingClientRect().top;
  pane.scrollTop=140;
  return {
   writerMoves:dock.getBoundingClientRect().top-writerTop,
   cardMoves:cardTop-card.getBoundingClientRect().top,
   scrollableDraft:documentBody.scrollHeight>documentBody.clientHeight,
   footerVisible:footer.getBoundingClientRect().bottom<=pane.getBoundingClientRect().top,
   availableFeedHeight:pane.clientHeight,
   writingHeight:documentBody.clientHeight,
  };
 });
 assert.equal(layout.writerMoves,0);
 assert.equal(layout.cardMoves,140);
 assert.equal(layout.scrollableDraft,true);
 assert.equal(layout.footerVisible,true);
 assert.ok(layout.availableFeedHeight>=40,'the next note remains reachable');
 assert.ok(layout.writingHeight>260,'a long draft can use the remaining pane');
 assert.deepEqual(await heading.boundingBox(),headingBefore);
 await heading.getByRole('button',{name:'Notes, filter notes'}).click();
 const filters=page.getByRole('dialog',{name:'Filter notes'});
 await filters.waitFor();
 await page.keyboard.press('Escape');
 await filters.waitFor({state:'hidden'});
 assert.deepEqual(errors,[]);
});

test('Mac double-click opens the editor at the original text position',async t=>{
 const {page,errors}=await fixture(t,webkit,{signedIn:true,native:true,desktop:true,openCapture:false});
 const card=page.locator('[data-record="note"]'), body=card.locator('.record-body');
 const click=await body.evaluate(body=>{
  const walker=document.createTreeWalker(body,NodeFilter.SHOW_TEXT);
  while(walker.nextNode()){
   const node=walker.currentNode,offset=node.data.indexOf('current');
   if(offset===-1)continue;
   const range=document.createRange();range.setStart(node,offset);range.collapse(true);
   const point=range.getBoundingClientRect();
   return {x:point.x+1,y:point.y+point.height/2};
  }
 });
 await page.mouse.dblclick(click.x,click.y);
 const editor=card.getByRole('textbox',{name:'Edit note',exact:true});
 await page.locator('[data-inline-save]:enabled').waitFor();
 await editor.evaluate(node=>node.focus({preventScroll:true}));
 const caret=await editor.evaluate(node=>{
  const selection=document.getSelection();
  return {mode:node.tagName,focused:node===document.activeElement,readonly:node.getAttribute('aria-readonly'),text:selection.anchorNode?.textContent,offset:selection.anchorOffset};
 });
 assert.equal(caret.offset,'Synthetic '.length,JSON.stringify(caret));
 await page.keyboard.insertText('visible ');
 await editor.getByText('Synthetic visible current version.',{exact:true}).waitFor();
 await page.keyboard.press('Meta+z');
 assert.match(await editor.innerText(),/Synthetic current version/);
 assert.deepEqual(errors,[]);
});

test('Mac Notes can write a new note alongside two in-place edits and save each independently',async t=>{
 const {page,state,errors}=await fixture(t,webkit,{signedIn:true,native:true,desktop:true,openCapture:false});
 const first=page.locator('[data-record="note"]'),second=page.locator('[data-record="ordinary"]');
 const firstEdit=first.getByRole('textbox',{name:'Edit note',exact:true});
 const secondEdit=second.getByRole('textbox',{name:'Edit note',exact:true});
 const capture=page.getByRole('textbox',{name:'New record',exact:true});
 const editing=page.locator('[data-inline-editor]');
 const requests=[];
 const releaseFirst=Promise.withResolvers();
 t.after(()=>releaseFirst.resolve());
 await page.route('**/api/records/*/queue-edit',async route=>{
  const id=new URL(route.request().url()).pathname.split('/').at(-2);
  const {text}=route.request().postDataJSON();
  requests.push({id,text:text.trim()});
  if(id==='note')await releaseFirst.promise;
  const original=state.records.find(note=>note.id===id);
  Object.assign(original,{text,version:original.version+1});
  return route.fulfill({json:{record:original,queued:false}});
 });
 let savedCapture;
 await page.route(url=>url.pathname==='/api/records'&&url.searchParams.get('receipt')==='local',route=>{
  savedCapture=route.request().postDataJSON().text;
  const record={id:'44444444-4444-4444-8444-444444444444',version:1,text:savedCapture,
   createdAt:'2026-12-09T04:00:00Z',syncState:'pending'};
  return route.fulfill({json:{recordId:record.id,record}});
 });

 await page.getByRole('button',{name:'Write a note',exact:true}).click();
 await capture.fill('Synthetic new draft.');
 await first.locator('.record-body').dblclick();
 await firstEdit.fill('Synthetic edit A.');
 await second.locator('.record-body').dblclick();
 await secondEdit.fill('Synthetic edit B.');
 assert.equal(await editing.count(),2);
 await capture.fill('Synthetic new draft while editing.');
 assert.equal(await firstEdit.innerText(),'Synthetic edit A.');
 assert.equal(await secondEdit.innerText(),'Synthetic edit B.');

 await firstEdit.press('Meta+Enter');
 await first.locator('[data-inline-save]:disabled').waitFor();
 await secondEdit.fill('Synthetic edit B continued.');
 await secondEdit.press('Meta+Enter');
 await secondEdit.waitFor({state:'detached'});
 assert.equal(await firstEdit.isVisible(),true);
 assert.equal(await capture.innerText(),'Synthetic new draft while editing.');
 await capture.press('Meta+Enter');
 await capture.waitFor({state:'hidden'});
 assert.equal(savedCapture.trim(),'Synthetic new draft while editing.');
 assert.equal(await firstEdit.isVisible(),true);
 releaseFirst.resolve();
 await firstEdit.waitFor({state:'detached'});
 assert.deepEqual(requests,[{id:'note',text:'Synthetic edit A.'},{id:'ordinary',text:'Synthetic edit B continued.'}]);
 assert.deepEqual(errors,[]);
});

test('Mac Notes shares tool order and commits text and a capture place together in edit mode',async t=>{
 const {page,state,drafts,errors}=await fixture(t,webkit,{signedIn:true,native:true,desktop:true,openCapture:false,
  capabilities:{note_attachment_edits:true,note_capture_place_edits:true,voice_jobs:true,voice:true}});
 const card=page.locator('[data-record="note"]');
 await page.getByRole('button',{name:'Write a note',exact:true}).click();
 const newNote=page.getByRole('region',{name:'Capture a note'});
 await newNote.getByRole('textbox',{name:'New record',exact:true}).fill('Synthetic new draft.');
 await card.locator('.record-body').dblclick();
 const inline=card.locator('[data-inline-editor]');
 const tools=locator=>locator.locator('.capture-tools :is(button,summary)').evaluateAll(nodes=>
  nodes.filter(node=>!node.closest('[hidden],[inert]')&&node.getClientRects().length).map(node=>node.getAttribute('aria-label')));
 const expected=['Formatting','Add files','Record voice','Photo','Record video','Recording options','Add location'];
 assert.deepEqual(await tools(newNote),expected);
 assert.deepEqual(await tools(inline),expected);
 for(const root of [newNote,inline]){
  const toggle=root.getByRole('button',{name:'Formatting',exact:true});
  await toggle.click();
  const commands=root.locator('.capture-format-panel button:visible');
  assert.deepEqual(await commands.evaluateAll(items=>items.map(b=>b.getAttribute('aria-label'))),
   ['Add a tag','Bold','Italic','Strikethrough','Bulleted list','Numbered list','Quote','Code block']);
  await toggle.click();
 }

 await inline.getByRole('button',{name:'Add location'}).click();
 const picker=inline.getByRole('dialog',{name:'Choose a place'});
 await picker.getByRole('textbox',{name:'Place name or address'}).fill('京都');
 await picker.getByRole('button',{name:'Add',exact:true}).click();
 await inline.getByRole('button',{name:'Change location, 京都'}).waitFor();
 let saved;
 const record=state.records.find(note=>note.id==='note');
 await page.route('**/api/records/note/queue-edit',route=>{
  saved=route.request().postDataJSON();
  Object.assign(record,{text:saved.text,version:3,meta:{capture_context:saved.capturePlace}});
  return route.fulfill({json:{record,queued:false}});
 });
 const editor=inline.getByRole('textbox',{name:'Edit note',exact:true});
 await editor.fill('Synthetic updated #Places.');
 await editor.press('Meta+Enter');
 await inline.waitFor({state:'detached'});
 assert.equal(saved.text,'Synthetic updated #Places.');
 assert.equal(saved.expectedVersion,2);
 assert.deepEqual(saved.capturePlace,{place_text:'京都'});
 assert.equal(await newNote.getByRole('textbox',{name:'New record',exact:true}).innerText(),'Synthetic new draft.');
 assert.ok([...drafts.values()].some(value=>value.text?.trim()==='Synthetic new draft.'));
 assert.deepEqual(errors,[]);
});

test('Mac Notes shows the end of a long note and the next card in the live editor',async t=>{
 const text=Array.from({length:42},(_,i)=>'Synthetic paragraph '+i+'. 中文文字，便于检查换行。').join('\n\n');
 const {page,errors}=await fixture(t,webkit,{signedIn:true,native:true,desktop:true,openCapture:false,
  searchPage:({route,state})=>route.fulfill({json:{records:[{...state.records[0],text},state.records[1]],next_cursor:null}})});
 const card=page.locator('[data-record="note"]'),next=page.locator('[data-record="ordinary"]');
 const body=card.locator('.record-body'),scroller=page.locator('[data-mac-notes-scroll]');
 const tail=body.getByText(/Synthetic paragraph 41/);
 await tail.waitFor();
 assert.equal(await card.getByRole('button',{name:/^(Read more|Show less)$/}).count(),0);
 assert.ok((await body.boundingBox()).height>1000);
 await card.locator('.record-body p').first().dblclick();
 const editor=card.getByRole('textbox',{name:'Edit note',exact:true});
 await editor.getByText(/Synthetic paragraph 41/).waitFor();
 const rich=await editor.evaluate(node=>({
  document:node.clientHeight,
  frame:node.closest('.vditor-ir').clientHeight,
  scroll:node.closest('.vditor-ir').scrollHeight,
 }));
 assert.ok(rich.document>1000);
 assert.ok(Math.abs(rich.scroll-rich.frame)<=1);
 assert.equal(await card.locator('[data-source]').count(),0);
 assert.ok((await next.boundingBox()).y>(await editor.boundingBox()).y+(await editor.boundingBox()).height);
 await scroller.evaluate(node=>{node.scrollTop=node.scrollHeight;});
 const bounds=await next.boundingBox();
 assert.ok(bounds.y>0&&bounds.y+bounds.height<=820);
 assert.equal(await card.locator('[data-inline-editor]').count(),1);
 assert.deepEqual(errors,[]);
});

test('Mac Notes uses live Markdown for typing, code and empty-line selections',async t=>{
 const {page,errors}=await fixture(t,webkit,{signedIn:true,desktop:true});
 const tools=page.getByRole('group',{name:'Note tools',exact:true});
 const editor=page.getByRole('textbox',{name:'New record',exact:true});
 assert.equal(await tools.locator('[data-source]').count(),0);
 await editor.click();
 await editor.press('Enter');
 await editor.press('Meta+a');
 assert.equal(await editor.locator('p').first().evaluate(el=>getComputedStyle(el,'::selection').backgroundColor),'rgba(0, 0, 0, 0)');
 await editor.press('Backspace');
 await tools.getByRole('button',{name:'Formatting',exact:true}).click();
 await tools.getByRole('button',{name:'Code block',exact:true}).click();
 await page.keyboard.insertText('print(42)');
 assert.equal((await editor.locator('pre code').textContent()).trim(),'print(42)');
 assert.ok(await editor.evaluate(el=>el===document.activeElement));
 assert.equal(await page.locator('.vditor-hint:visible').count(),0);
 assert.deepEqual(errors,[]);
});

for(const width of [1200,375])test('Mac code block keeps the selection between its original paragraphs at '+width+'px',async t=>{
 const {page,errors}=await fixture(t,webkit,{signedIn:true,desktop:true});
 await page.setViewportSize({width,height:680});
 const editor=page.getByRole('textbox',{name:'New record',exact:true});
 await editor.click();
 await page.keyboard.insertText('前文 abc 后文');
 await editor.evaluate(el=>{
  const text=document.createTreeWalker(el,NodeFilter.SHOW_TEXT).nextNode();
  window.getSelection().setBaseAndExtent(text,3,text,6);
 });
 const tools=page.getByRole('group',{name:'Note tools',exact:true});
 await tools.getByRole('button',{name:'Formatting',exact:true}).click();
 await tools.getByRole('button',{name:'Code block',exact:true}).click();
 await tools.locator('.capture-more-panel').waitFor({state:'hidden'});
 assert.deepEqual(await editor.locator(':scope > *').evaluateAll(nodes=>nodes.map(n=>(n.querySelector('pre code')||n).textContent.trim())),['前文','abc','后文']);
 assert.deepEqual(errors,[]);
});

test('Mac Notes accepts typed Markdown and saves the same syntax without a mode switch',async t=>{
 const {page,errors}=await fixture(t,webkit,{signedIn:true,desktop:true});
 const editor=page.getByRole('textbox',{name:'New record',exact:true});
 await editor.click();
 await page.keyboard.insertText('## Synthetic title');
 await editor.locator('h2').waitFor();
 await page.keyboard.press('Enter');
 await page.keyboard.insertText('**Synthetic text**');
 await editor.locator('strong').waitFor();
 let saved;
 await page.route(url=>url.pathname==='/api/records'&&url.searchParams.get('receipt')==='local',route=>{
  saved=route.request().postDataJSON();
  const record={id:crypto.randomUUID(),version:1,text:saved.text,createdAt:'2026-12-13T00:00:00Z',syncState:'pending'};
  return route.fulfill({json:{recordId:record.id,record}});
 });
 await page.getByRole('button',{name:'Save',exact:true}).click();
 await page.getByRole('button',{name:'Write a note',exact:true}).waitFor();
 assert.match(saved.text,/^## Synthetic title\n+\*\*Synthetic text\*\*\s*$/);
 assert.deepEqual(errors,[]);
});

for(const [name,tag,marker] of [['Bulleted list','ul','-'],['Numbered list','ol','1.']]){
 test('Mac first click on '+name+' creates a visible prefix before typing',async t=>{
  const {page,errors}=await fixture(t,webkit,{signedIn:true,desktop:true,native:true,openCapture:false});
  await page.getByRole('button',{name:'Write a note',exact:true}).click();
  const editor=page.getByRole('textbox',{name:'New record',exact:true});
  const tools=page.getByRole('group',{name:'Formatting',exact:true});
  await page.getByRole('button',{name:'Formatting',exact:true}).click();
  const button=tools.getByRole('button',{name,exact:true});
  await button.click();
  const item=editor.locator(tag+' > li');
  await item.waitFor();
  assert.deepEqual(await item.evaluate(el=>{
   const prefix=getComputedStyle(el,'::before');
   return [el.contains(getSelection().anchorNode),el.getBoundingClientRect().height>0,
    prefix.content,prefix.visibility,prefix.whiteSpace,el.innerText.trim()];
  }),[true,true,JSON.stringify(marker),'visible','nowrap','']);
  assert.ok(await page.getByRole('button',{name:'Save',exact:true}).isDisabled());
  await page.keyboard.insertText('第一项');
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('第二项');
  assert.deepEqual(await item.allTextContents(),['第一项','第二项']);
  assert.deepEqual(errors,[]);
 });
}
