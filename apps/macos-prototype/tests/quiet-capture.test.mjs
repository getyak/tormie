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
