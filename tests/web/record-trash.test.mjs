import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {chromium,webkit} from 'playwright';
async function fixture(t){
 const server=createServer(async(req,res)=>{if(req.url==='/')return res.writeHead(200,{'Content-Type':'text/html'}).end('<!doctype html><textarea id="draft">Synthetic unsent words</textarea><button id="delete">Delete</button><button id="trash">Trash</button>');try{const bytes=await readFile(new URL('../../apps/web'+req.url,import.meta.url));res.writeHead(200,{'Content-Type':req.url.endsWith('.css')?'text/css':'text/javascript'}).end(bytes);}catch{res.writeHead(404).end();}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await(process.env.TORMIE_TEST_BROWSER==='webkit'?webkit:chromium).launch({headless:true}),page=await browser.newPage({viewport:{width:820,height:720}});t.after(async()=>{await browser.close();await new Promise(r=>server.close(r));});await page.goto('http://127.0.0.1:'+server.address().port);
 await page.evaluate(async()=>{
  const {createRecordTrash}=await import('/record-trash.mjs');window.owner='A:1';window.calls=[];window.errors=[];window.deleted=[];window.restored=[];window.rows=[];window.clock=0;window.timers=[];window.fail='';window.failureCode='';window.conflicts=0;window.pending=null;
  window.note={id:'10000000-0000-4000-8000-000000000001',text:'Synthetic note <text>\nOriginal words',version:2};
  const request=async(path,options={})=>{calls.push({path,options,owner});if(pending)await new Promise(resolve=>window.release=resolve);if(fail)throw Object.assign(new Error(fail),{status:fail==='Stale deletion'?409:503,code:failureCode});if(options.method==='DELETE'){const receipt={deleted:true,record_id:path.split('/').at(-1),version:2,deleted_at:'2026-11-11T00:00:00.000Z',expires_at:'2026-11-18T00:00:00.000Z'};rows.push({...note,id:receipt.record_id,...receipt});return receipt;}if(options.method==='POST'){rows=rows.filter(item=>item.id!==path.split('/')[2]);return {restored:true,record:{...note,id:path.split('/')[2]}};}return {records:rows,next_cursor:null,total:rows.length,retention_days:7};};
  window.trash=createRecordTrash({request,onDeleteConflict:()=>conflicts++,getOwner:()=>owner,onDeleted:id=>deleted.push(id),onRestored:record=>restored.push(record),onError:error=>errors.push(error.message),setTimer:(callback,delay)=>{const timer={callback,deadline:clock+delay};timers.push(timer);return timer;},clearTimer:timer=>{timers=timers.filter(item=>item!==timer);}});
  window.advance=ms=>{clock+=ms;for(const timer of [...timers])if(timer.deadline<=clock){timers=timers.filter(item=>item!==timer);timer.callback();}};
  document.querySelector('#delete').onclick=()=>trash.remove(note).catch(error=>errors.push(error.message));document.querySelector('#trash').onclick=()=>trash.open();
 });return page;
}
test('T-10 deletion retries the observed snapshot and a restored version gets a separate intent',async t=>{
 const page=await fixture(t);
 const attempts=await page.evaluate(async()=>{
  fail='Synthetic offline';
  const first={...note,updated_at:'2026-12-25T05:12:43.002Z'};
  await trash.remove(first).catch(()=>{});
  await trash.remove(first).catch(()=>{});
  const latest={...note,updatedAt:'2026-12-25T05:12:44.008Z'};
  await trash.remove(latest).catch(()=>{});
  return calls.map(call=>call.options);
 });
 assert.equal(attempts.length,3);
 assert.deepEqual(attempts[0].body,{expected_version:2,expected_updated_at:'2026-12-25T05:12:43.002Z'});
 assert.deepEqual(attempts[1],attempts[0]);
 assert.equal(attempts[2].body.expected_updated_at,'2026-12-25T05:12:44.008Z');
 assert.notEqual(attempts[2].idempotencyKey,attempts[0].idempotencyKey);
});
test('Delete is immediate, confirmed bottom Undo lasts exactly six seconds, preserves draft/focus and restores exact deletion',async t=>{
 const page=await fixture(t);await page.locator('#draft').focus();await page.locator('#delete').evaluate(node=>node.click());const notice=page.locator('.record-trash-notice');await notice.waitFor();assert.equal(await page.getByRole('dialog').count(),0);assert.match(await notice.innerText(),/Deleted\. Recover from Trash within 7 days\./);assert.equal(await page.locator('#draft').inputValue(),'Synthetic unsent words');assert.equal(await page.locator('#draft').evaluate(node=>node===document.activeElement),true);const box=await notice.boundingBox();assert.ok(box.y>600);
 await page.evaluate(()=>advance(5999));assert.equal(await notice.count(),1);await page.getByRole('button',{name:'Undo deletion'}).click();assert.equal(await notice.count(),0);const calls=await page.evaluate(()=>calls);assert.equal(calls[1].path,'/records/'+(await page.evaluate(()=>note.id))+'/restore');assert.equal(calls[1].options.body.expected_deleted_at,'2026-11-11T00:00:00.000Z');assert.equal((await page.evaluate(()=>restored))[0].version,2);
 await page.locator('#delete').click();await notice.waitFor();await page.evaluate(()=>advance(6000));assert.equal(await notice.count(),0);
});
test('Trash lists expiry and original text safely, Restore failures stay visible with a stable retry and successful refresh reconciles another-device restore',async t=>{
 const page=await fixture(t);await page.locator('#delete').click();await page.locator('.record-trash-notice').waitFor();await page.locator('#trash').click();const dialog=page.getByRole('dialog',{name:'Trash',exact:true});await dialog.getByText('Synthetic note <text>',{exact:false}).waitFor();assert.match(await dialog.innerText(),/Expires/);await page.evaluate(()=>fail='Offline synthetic failure');await dialog.getByRole('button',{name:'Restore',exact:true}).click();await dialog.getByRole('alert').waitFor();await dialog.getByRole('button',{name:'Restore',exact:true}).click();const keys=await page.evaluate(()=>calls.filter(call=>call.options.method==='POST').map(call=>call.options.idempotencyKey));assert.equal(keys.length,2);assert.equal(keys[0],keys[1]);assert.equal(await page.locator('#draft').inputValue(),'Synthetic unsent words');await page.evaluate(()=>{fail='';rows=[];});await dialog.getByRole('button',{name:'Refresh',exact:true}).click();await dialog.getByText('Trash is empty.',{exact:true}).waitFor();
});
test('failed deletion never earns Undo, retry keeps identity, multiple notes Undo correctly, account changes retire late results',async t=>{
 const page=await fixture(t);await page.evaluate(()=>fail='Offline');await page.locator('#delete').click();await page.waitForFunction(()=>errors.length===1);assert.equal(await page.locator('.record-trash-notice').count(),0);await page.evaluate(()=>fail='');await page.locator('#delete').click();await page.locator('.record-trash-notice').waitFor();assert.equal(await page.evaluate(()=>calls[0].options.idempotencyKey===calls[1].options.idempotencyKey),true);
 await page.evaluate(()=>trash.remove({...note,id:'20000000-0000-4000-8000-000000000002'}));assert.equal(await page.locator('.record-trash-notice').count(),2);await page.getByRole('button',{name:'Undo deletion'}).first().click();assert.equal(await page.evaluate(()=>restored[0].id),await page.evaluate(()=>note.id));
 await page.evaluate(()=>{owner='B:2';});await page.waitForFunction(()=>!document.querySelector('.record-trash-notice'));assert.equal(await page.evaluate(()=>restored.length),1);
 await page.evaluate(()=>{pending=true;void trash.remove(note).catch(error=>errors.push(error.message));});await page.waitForFunction(()=>typeof release==='function');await page.evaluate(()=>{owner='C:3';release();pending=null;});await page.waitForFunction(()=>errors.length===2);assert.equal(await page.locator('.record-trash-notice').count(),0);assert.equal(await page.evaluate(()=>deleted.length),2);
});
test('stale restore retains exact cycle and key on retry; owner switch closes Trash and exposes no old originals',async t=>{
 const page=await fixture(t);await page.locator('#delete').click();await page.locator('.record-trash-notice').waitFor();await page.locator('#trash').click();const dialog=page.getByRole('dialog',{name:'Trash',exact:true});await dialog.getByRole('button',{name:'Restore',exact:true}).waitFor();await page.evaluate(()=>fail='Stale deletion');await dialog.getByRole('button',{name:'Restore',exact:true}).click();await dialog.getByRole('alert').waitFor();await page.evaluate(()=>{owner='B:2';});await dialog.waitFor({state:'detached'});assert.equal(await page.evaluate(()=>restored.length),0);
});

test('a definite stale deletion retires that attempt; only a later explicit Delete receives a new key',async t=>{const page=await fixture(t);await page.evaluate(()=>fail='Offline');await page.locator('#delete').click();await page.waitForFunction(()=>calls.length===1&&errors.length===1);await page.evaluate(()=>{fail='Stale deletion';failureCode='stale_deletion';});await page.locator('#delete').click();await page.waitForFunction(()=>errors.length===2);assert.equal(await page.evaluate(()=>calls[0].options.idempotencyKey===calls[1].options.idempotencyKey),true);assert.equal(await page.evaluate(()=>calls.length),2,'no automatic replacement deletion');assert.equal(await page.evaluate(()=>conflicts),1);await page.evaluate(()=>{fail='';failureCode='';});await page.locator('#delete').click();await page.locator('.record-trash-notice').waitFor();assert.equal(await page.evaluate(()=>calls[1].options.idempotencyKey!==calls[2].options.idempotencyKey),true);});
test('keyboard Restore stays on the same deletion when a refresh removes the row above it',async t=>{const page=await fixture(t);await page.evaluate(()=>{rows=['A','B','C'].map((label,index)=>({...note,id:'10000000-0000-4000-8000-00000000000'+(index+1),text:'Synthetic '+label,deleted_at:'2026-11-11T00:00:00.000Z',expires_at:'2026-11-18T00:00:00.000Z'}));});await page.locator('#trash').click();const buttons=page.getByRole('button',{name:'Restore',exact:true});await buttons.nth(1).focus();await page.evaluate(()=>{pending=true;void trash.refresh();});await page.waitForFunction(()=>typeof release==='function');await page.evaluate(()=>{rows.shift();pending=null;release();});await page.waitForFunction(()=>document.querySelectorAll('[data-restore]').length===2);assert.match(await page.evaluate(()=>document.activeElement.closest('article')?.innerText),/Synthetic B/);await page.keyboard.press('Enter');await page.waitForFunction(()=>restored.length===1);assert.equal(await page.evaluate(()=>restored[0].id),'10000000-0000-4000-8000-000000000002');});

test('embedded Trash filters all pages by text, original media and expiry and clears filters without losing notes',async t=>{
 const page=await fixture(t);
 await page.evaluate(async()=>{
  trash.dispose();const root=document.createElement('main');root.id='page';document.body.append(root);
  const {createRecordTrash}=await import('/record-trash.mjs');
  const expiry=days=>new Date(Date.now()+days*86400000).toISOString();
  const base={...note,deleted_at:new Date().toISOString()};
  const first=[{...base,id:'text',text:'Synthetic cafe words',expires_at:expiry(6),assets:[]}];
  const second=[{...base,id:'voice',text:'Synthetic café voice',expires_at:expiry(.5),assets:[{mime_type:'audio/m4a'},{mime_type:'image/png'}]},{...base,id:'photo',text:'Synthetic photo',expires_at:expiry(2),assets:[{mime_type:'image/png',filename:'synthetic-afternoon.png'}]}];
  window.pageCalls=[];
  trash=createRecordTrash({getOwner:()=>owner,request:async path=>{pageCalls.push(path);return path.includes('cursor=')?{records:second,total:3,next_cursor:null}:{records:first,total:3,next_cursor:'second'};}});
  await trash.open({root});
 });
 assert.equal(await page.getByRole('dialog').count(),0);
 const surface=page.locator('.record-trash-page');
 await surface.getByRole('searchbox',{name:'Search deleted notes'}).fill('CAFÉ');
 await surface.getByRole('button',{name:'Voice',exact:true}).click();
 await surface.getByLabel('Recovery deadline').selectOption('day');
 await surface.getByText('Synthetic café voice',{exact:true}).waitFor();
 assert.equal(await surface.locator('[data-restore]').count(),1);
 assert.equal(await page.evaluate(()=>pageCalls.some(path=>path.includes('cursor=second'))),true);
 await surface.getByRole('button',{name:'Photos',exact:true}).click();
 assert.equal(await surface.locator('[data-restore]').count(),1,'mixed original media matches either type');
 await surface.getByRole('searchbox').fill('No synthetic match');
 await surface.getByText('No notes match these filters.',{exact:true}).waitFor();
 await surface.getByRole('button',{name:'Clear filters',exact:true}).click();
 assert.equal(await surface.locator('[data-restore]').count(),3);
 await surface.getByLabel('Sort deleted notes').selectOption('expiry');
 assert.equal(await surface.locator('[data-restore]').first().getAttribute('data-restore-id'),'voice');
 await surface.getByRole('searchbox').fill('afternoon.png');
 assert.equal(await surface.locator('[data-restore]').first().getAttribute('data-restore-id'),'photo');
 await page.setViewportSize({width:390,height:720});
 assert.equal(await surface.evaluate(node=>node.scrollWidth<=node.clientWidth),true);
 await page.evaluate(()=>{owner='B:2';});await surface.waitFor({state:'detached'});
});
