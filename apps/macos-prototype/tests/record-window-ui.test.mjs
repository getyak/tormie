import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { createServer } from 'node:http';
import { chromium, webkit } from 'playwright';

const recordID='30000000-0000-4000-8000-000000000001',assetID='40000000-0000-4000-8000-000000000001';
const sourceURL='https://example.test/image-source?view=full#caption';
const image=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==','base64');
const heic=Buffer.from('synthetic-heic-original');
const webp=Buffer.from('UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAwA0JaQAA3AA/vuUAAA=','base64');
const audio=Buffer.alloc(46);audio.write('RIFF');audio.writeUInt32LE(38,4);audio.write('WAVEfmt ',8);audio.writeUInt32LE(16,16);audio.writeUInt16LE(1,20);audio.writeUInt16LE(1,22);audio.writeUInt32LE(8000,24);audio.writeUInt32LE(16000,28);audio.writeUInt16LE(2,32);audio.writeUInt16LE(16,34);audio.write('data',36);audio.writeUInt32LE(2,40);
async function fixture(t,engine,{kind='image',derived=false,returnedVersion=2,capabilities={image_previews:true},previewStatus=200}={}){
 const control={account:{status:'signed_in',workspaceKey:'synthetic-reader',generation:4,userId:'10000000-0000-4000-8000-000000000001',origin:'https://synthetic.invalid',capabilities},gate:null,previewStatus};
 const record={id:recordID,version:returnedVersion,text:derived?'Synthetic derived words from the retained original.':kind==='image'?'Synthetic image source: '+sourceURL:'',kind,synthetic:true,meta:derived?{text_layer:'derived_transcript'}:{},assets:[{id:assetID,filename:kind==='image'?'synthetic.png':kind==='heic'?'synthetic.heic':'synthetic.wav',mime_type:kind==='image'?'image/png':kind==='heic'?'image/heic':'audio/wav'}]};
 const requests=[],errors=[];
 const server=createServer(async(request,response)=>{
  const url=new URL(request.url,'http://synthetic.invalid'),path=url.pathname;
  requests.push({path,query:Object.fromEntries(url.searchParams),method:request.method,headers:request.headers});
  const json=value=>{response.setHeader('Content-Type','application/json');response.end(JSON.stringify(value));};
  if(path==='/api/account/status')return json({account:control.account});
  if(path===`/api/records/${recordID}/card`)return json({record,latestVersion:3});
  if(path==='/api/client-drafts')return json({value:null});
  if(path===`/api/account/assets/${assetID}/preview`){if(control.previewStatus!==200){response.writeHead(control.previewStatus).end();return;}response.setHeader('Content-Type','image/webp');return response.end(webp);}
  if(path===`/api/account/assets/${assetID}`){if(control.gate)await control.gate;response.setHeader('Content-Type',kind==='image'?'image/png':kind==='heic'?'application/octet-stream':'audio/wav');return response.end(kind==='image'?image:kind==='heic'?heic:audio);}
  let file;
  if(path.startsWith('/vendor/markdown-it/'))file=new URL('../../../node_modules/markdown-it/'+path.slice(20),import.meta.url);
  else{file=new URL('../web/'+path.slice(1),import.meta.url);if(/^\/[a-z0-9-]+\.(?:mjs|css)$/.test(path)){try{await readFile(file);}catch{file=new URL('../../web/'+path.slice(1),import.meta.url);}}}
  try{const bytes=await readFile(file),extension=extname(file.pathname);response.setHeader('Content-Type',['.js','.mjs'].includes(extension)?'text/javascript':extension==='.css'?'text/css':'text/html');response.end(bytes);}catch{response.writeHead(404).end();}
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const browser=await engine.launch({headless:true});t.after(async()=>{await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));});
 const origin='http://127.0.0.1:'+server.address().port,context=await browser.newContext();await context.addCookies([{name:'synthetic-session',value:'reader-owner',url:origin}]);
 const page=await context.newPage();page.setDefaultTimeout(6000);page.on('pageerror',error=>errors.push(error.message));
 await page.addInitScript(()=>{window.nativeCalls=[];window.webkit={messageHandlers:{tormie:{postMessage(payload){nativeCalls.push(payload);queueMicrotask(()=>dispatchEvent(new CustomEvent('tormie-native-result',{detail:{id:payload.id,ok:true,floating:payload.floating}})));}}}};});
 await page.goto(origin+'/record-window.html?'+new URLSearchParams({record:recordID,version:'2',workspace:'synthetic-reader',epoch:'4',native:'1'}));
 return {page,record,control,requests,errors};
}

for(const engine of [chromium,webkit]){
 for(const scenario of [{kind:'image'},{kind:'audio'},{kind:'audio',derived:true}])test(`${engine.name()}: exact ${scenario.derived?'derived audio':scenario.kind+' original'} reader keeps media and source ownership`,async t=>{
  const {page,record,control,requests,errors}=await fixture(t,engine,scenario);
  await page.getByRole('button',{name:'Download original',exact:true}).waitFor();
  assert.equal(await page.locator('#provenance').textContent(),`${scenario.derived?'Derived transcript':'Original note'} · Version 2 · Synthetic example`);
  assert.equal(await page.locator('#original').textContent(),record.text);
  assert.equal(await page.locator('#original').getAttribute('aria-label'),scenario.derived?'Derived transcript':'Original note');
  if(scenario.kind==='image'){
   const link=page.locator('#original').getByRole('link',{name:sourceURL,exact:true});
   assert.equal(await link.getAttribute('href'),sourceURL);
   assert.equal(await link.getAttribute('target'),'_blank');
  }
  assert.equal(await page.getByRole('button',{name:'Share',exact:true}).isEnabled(),true);
  assert.equal(await page.getByRole('button',{name:'Original and versions',exact:true}).isEnabled(),true);
  await page.getByRole('button',{name:'Keep on top',exact:true}).click();await page.waitForFunction(()=>document.querySelector('#float').getAttribute('aria-pressed')==='true');
  const media=page.locator('#original-files '+(scenario.kind==='image'?'img':'audio'));
  if(scenario.kind==='audio'){
   assert.equal(await media.getAttribute('controls'),null);
   assert.equal(await media.isVisible(),false);
   assert.equal(await media.getAttribute('src'),null);
   await page.locator('#original-files .voice-play').click();
   await page.waitForFunction(()=>document.querySelector('#original-files audio').hasAttribute('src'));
  }
  const url=new URL(await media.getAttribute('src'),'http://localhost:57963');assert.equal(url.pathname,`/api/account/assets/${assetID}`);assert.equal(url.searchParams.get('workspace'),'synthetic-reader');assert.equal(url.searchParams.get('epoch'),'4');
  // Media in this window belongs to the exact saved version it keeps open.
  assert.equal(url.searchParams.get('record'),recordID);assert.equal(url.searchParams.get('version'),'2');
  if(scenario.kind==='image')await page.waitForFunction(()=>document.querySelector('#original-files img').naturalWidth===1);
  await page.waitForFunction(()=>document.querySelector('#notice').textContent.includes('Viewing an earlier version'));
  // Explicit original recovery traverses the actual sharing/native export adapter.
  await page.getByRole('button',{name:'Download original',exact:true}).click();await page.waitForFunction(()=>nativeCalls.some(call=>call.kind==='saveOriginal'));
  const exported=await page.evaluate(()=>nativeCalls.find(call=>call.kind==='saveOriginal'));assert.equal(exported.filename,record.assets[0].filename);assert.deepEqual(Buffer.from(exported.base64,'base64'),scenario.kind==='image'?image:audio);
  const source=requests.find(request=>request.path.endsWith('/card'));assert.equal(source.query.version,'2');assert.equal(source.headers['x-tormie-workspace'],'synthetic-reader');assert.equal(source.headers['x-tormie-epoch'],'4');
  const mediaRequest=requests.find(request=>request.path.includes('/assets/'));assert.match(mediaRequest.headers.cookie,/synthetic-session=reader-owner/);assert.equal(mediaRequest.query.workspace,'synthetic-reader');assert.equal(mediaRequest.query.epoch,'4');
  control.account={...control.account,workspaceKey:'synthetic-other',generation:5};
  await page.getByRole('status').filter({hasText:'The workspace changed.'}).waitFor();assert.equal(await page.locator('#card').textContent(),'');assert.equal(await page.locator('#original-files').textContent(),'');assert.equal(await page.locator('#provenance').textContent(),'');
  for(const id of ['share','edit','inspect','float'])assert.equal(await page.locator('#'+id).isDisabled(),true);
  assert.equal(await page.getByRole('button',{name:'Close',exact:true}).isEnabled(),true);
  assert.deepEqual(requests.filter(request=>request.method!=='GET'),[]);assert.deepEqual(errors,[]);
 });
 test(`${engine.name()}: a HEIC original shows the derived preview and keeps exact version ownership`,async t=>{
  const {page,requests,errors}=await fixture(t,engine,{kind:'heic'});
  const image=page.locator('#original-files img');await image.waitFor();
  const url=new URL(await image.getAttribute('src'),'http://localhost:57963');
  assert.equal(url.pathname,`/api/account/assets/${assetID}/preview`);assert.equal(url.searchParams.get('size'),'1600');
  assert.equal(url.searchParams.get('workspace'),'synthetic-reader');assert.equal(url.searchParams.get('epoch'),'4');
  assert.equal(url.searchParams.get('record'),recordID);assert.equal(url.searchParams.get('version'),'2');
  assert.equal(await image.getAttribute('alt'),'synthetic.heic');
  await page.waitForFunction(()=>document.querySelector('#original-files img').naturalWidth===1);
  // The original bytes stay recoverable through the same export adapter.
  await page.getByRole('button',{name:'Download original',exact:true}).click();await page.waitForFunction(()=>nativeCalls.some(call=>call.kind==='saveOriginal'));
  const exported=await page.evaluate(()=>nativeCalls.find(call=>call.kind==='saveOriginal'));assert.equal(exported.filename,'synthetic.heic');assert.deepEqual(Buffer.from(exported.base64,'base64'),heic);
  const original=requests.find(request=>request.path===`/api/account/assets/${assetID}`);assert.equal(original.query.record,recordID);assert.equal(original.query.version,'2');
  assert.deepEqual(requests.filter(request=>request.method!=='GET'),[]);assert.deepEqual(errors,[]);
 });
 test(`${engine.name()}: an unavailable HEIC preview leaves the original downloadable`,async t=>{
  const {page,requests,errors}=await fixture(t,engine,{kind:'heic',previewStatus:404});
  await page.getByRole('status').filter({hasText:'Preview unavailable.'}).waitFor();
  assert.equal(await page.locator('#original-files img').count(),0);
  await page.getByRole('button',{name:'Download original',exact:true}).click();await page.waitForFunction(()=>nativeCalls.some(call=>call.kind==='saveOriginal'));
  const exported=await page.evaluate(()=>nativeCalls.find(call=>call.kind==='saveOriginal'));assert.deepEqual(Buffer.from(exported.base64,'base64'),heic);
  assert.deepEqual(requests.filter(request=>request.method!=='GET'),[]);assert.deepEqual(errors,[]);
 });
 test(`${engine.name()}: an account without image previews never asks for a HEIC preview`,async t=>{
  const {page,requests,errors}=await fixture(t,engine,{kind:'heic',capabilities:{}});
  await page.getByRole('button',{name:'Download original',exact:true}).waitFor();
  assert.equal(await page.locator('#original-files img').count(),0);
  assert.equal(requests.some(request=>request.path.includes('/preview')),false);
  assert.deepEqual(requests.filter(request=>request.method!=='GET'),[]);assert.deepEqual(errors,[]);
 });
 test(`${engine.name()}: an original download finishing after owner retirement cannot export`,async t=>{
  const {page,control,requests,errors}=await fixture(t,engine,{kind:'audio',derived:true});await page.getByRole('button',{name:'Download original',exact:true}).waitFor();
  let release;control.gate=new Promise(resolve=>release=resolve);
  const started=page.waitForRequest(request=>request.url().includes('/assets/')&&request.resourceType()==='fetch');
  await page.getByRole('button',{name:'Download original',exact:true}).click();await started;
  control.account={...control.account,generation:5};await page.getByRole('status').filter({hasText:'The workspace changed.'}).waitFor();
  const finished=page.waitForEvent('requestfinished',{predicate:request=>request.url().includes('/assets/')&&request.resourceType()==='fetch'});release();await finished;await page.evaluate(()=>new Promise(resolve=>setTimeout(resolve,0)));
  assert.equal(await page.evaluate(()=>nativeCalls.some(call=>call.kind==='saveOriginal')),false);assert.equal(await page.locator('#original-files').textContent(),'');assert.deepEqual(requests.filter(request=>request.method!=='GET'),[]);assert.deepEqual(errors,[]);
 });
 test(`${engine.name()}: a mismatched saved version never becomes the selected original`,async t=>{
  const {page,requests,errors}=await fixture(t,engine,{returnedVersion:3});await page.getByRole('status').filter({hasText:'This exact saved version is unavailable.'}).waitFor();assert.equal(await page.locator('#card').textContent(),'');assert.equal(await page.locator('#original-files').textContent(),'');assert.equal(await page.getByRole('button',{name:'Share',exact:true}).isDisabled(),true);assert.equal(requests.some(request=>request.path.includes('/assets/')),false);assert.deepEqual(errors,[]);
 });
}
