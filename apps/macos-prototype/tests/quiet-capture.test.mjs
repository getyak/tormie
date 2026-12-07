import {test} from 'node:test';
import assert from 'node:assert/strict';
import {webkit} from 'playwright';
import {fixture} from './helpers/mac-surface.mjs';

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
 for(const name of ['Add a tag','Bold','Add a list','Markdown source','Add files','Record voice','Photo','Record video','Add location']){
  assert.equal(await toolbar.getByRole('button',{name,exact:true}).isVisible(),true,name);
 }
 const open=toolbar.getByRole('button',{name:'Add location',exact:true});
 const picker=page.getByRole('dialog',{name:'Choose a place'});
 const address=picker.getByRole('textbox',{name:'Place name or address'});
 const useCurrent=picker.getByRole('button',{name:'Use current location'});
 const remove=page.getByRole('button',{name:'Remove location',exact:true});
 await open.click();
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
