'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFile}=require('node:fs/promises');
const {createServer}=require('node:http');
const {chromium}=require('playwright');

test('an installed shell worker upgrades its manifest and retains the order module offline',{timeout:60000},async t=>{
 const {createPreviewServer}=await import('../../scripts/serve.mjs');
 const preview=createPreviewServer();
 const worker=await readFile(new URL('../../apps/web/sw.js','file://'+__filename),'utf8');
 const previousWorker=worker.replace(/^const CACHE=PREFIX\+'[^']+';$/m,"const CACHE=PREFIX+'synthetic-previous-manifest';");
 assert.notEqual(previousWorker,worker,'The fixture needs a distinct previous worker cache');
 const manifest=JSON.parse(await readFile(new URL('../../apps/web/desktop-assets.json','file://'+__filename),'utf8'));
 let upgraded=false;
 const server=createServer((req,res)=>{
  if(req.url==='/worker-harness'){res.writeHead(200,{'content-type':'text/html'});res.end('<!doctype html><title>Synthetic worker upgrade</title>');return;}
  if(req.url==='/sw.js'){res.writeHead(200,{'content-type':'text/javascript','cache-control':'no-store'});res.end(upgraded?worker:previousWorker);return;}
  if(req.url==='/desktop-assets.json'){res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify(upgraded?manifest:manifest.filter(name=>name!=='record-order.mjs')));return;}
  preview.emit('request',req,res);
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;
 t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));});
 const browser=await chromium.launch({headless:true});const context=await browser.newContext();const page=await context.newPage();
 t.after(async()=>{await browser.close();});
 await page.goto(origin+'/worker-harness');
 await page.evaluate(async()=>{await navigator.serviceWorker.register('/sw.js',{scope:'/'});await navigator.serviceWorker.ready;});
 await page.waitForFunction(()=>navigator.serviceWorker.controller!==null);
 assert.equal(await page.evaluate(async()=>!!await caches.match('/record-order.mjs')),false);
 upgraded=true;await page.evaluate(async()=>{
  const registration=await navigator.serviceWorker.getRegistration();
  const controlling=new Promise((resolve,reject)=>{
   const deadline=setTimeout(()=>reject(new Error('The updated worker did not take control')),15000);
   navigator.serviceWorker.addEventListener('controllerchange',()=>{clearTimeout(deadline);resolve();},{once:true});
  });
  await Promise.all([registration.update(),controlling]);
 });
 await page.waitForFunction(async()=>!!await caches.match('/record-order.mjs')&&
  !(await caches.keys()).some(key=>key.endsWith(':synthetic-previous-manifest')),null,{timeout:30000});
 await context.setOffline(true);
 const body=await page.evaluate(async()=>{const response=await fetch('/record-order.mjs');return {ok:response.ok,text:await response.text()};});
 assert.equal(body.ok,true);assert.match(body.text,/export function compareRecordOrder/);
 for(const asset of ['/opening-screen.mjs','/capture-preferences.mjs','/design/assets/tormie/opening.webp'])assert.equal(await page.evaluate(async path=>(await fetch(path)).ok,asset),true,asset+' must survive the offline upgrade');
});
