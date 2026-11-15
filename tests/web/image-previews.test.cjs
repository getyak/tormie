'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {workspace}=require('./helpers/workspace.cjs');
test('default desktop feed and detail request renditions while Download original keeps original bytes',async t=>{
 const f=await workspace(t,{count:1}),{page,context,records,user}=f;
 const sharp=(await import('sharp')).default,preview=await sharp({create:{width:480,height:320,channels:3,background:'#667788'}}).webp().toBuffer();
 const original=Buffer.from('Synthetic unchanged original bytes'),id=randomUUID(),calls=[];
 records[0].assets=[{id,filename:'synthetic.png',mime_type:'image/png',size_bytes:10000000,sha256:'0'.repeat(64)}];
 await context.route('**/api/v1/config',route=>route.fulfill({json:{auth:{providers:{email:true},identity_policy:'email-scoped-v1'},capabilities:{desktop_application:true,shared_workspace:true,record_tags:true,image_previews:true,ai:false}}}));
 await context.route('**/api/v1/conversation-agents',route=>route.fulfill({json:{agents:[{id:'tormie',name:'Tormie',location:'cloud',status:'online'}]}}));
 await context.route('**/api/v1/record-work?*',route=>route.fulfill({json:{work:[]}}));
 await context.route('**/api/v1/assets/'+id+'**',route=>{const url=new URL(route.request().url());calls.push(url.pathname+url.search);return route.fulfill({contentType:url.pathname.endsWith('/preview')?'image/webp':'application/octet-stream',body:url.pathname.endsWith('/preview')?preview:original});});
 await page.reload();const image=page.locator('.desktop-original-image img');await image.waitFor();
 await page.waitForFunction(()=>{const i=document.querySelector('.desktop-original-image img');return i?.complete&&i.naturalWidth>0;});
 assert.match(await image.getAttribute('src'),/\/preview\?/);assert.match(await image.getAttribute('srcset'),/480w/);assert.equal(await image.getAttribute('decoding'),'async');
 assert.ok(calls.every(path=>path.includes('/preview?')));assert.ok(calls[0].includes('owner='+user.id));
 await page.locator('.desktop-original-image').click();await page.locator('[data-inspect-asset="0"]').click();
 await page.locator('.ar-media-viewer[open] img').waitFor();assert.ok(calls.some(path=>path.includes('size=1600')));
 const download=page.waitForEvent('download');await page.locator('.ar-media-viewer').getByRole('button',{name:'Download original',exact:true}).click();const file=await download;assert.equal(file.suggestedFilename(),'synthetic.png');assert.deepEqual(await require('node:fs/promises').readFile(await file.path()),original);
 assert.ok(calls.some(path=>path==='/api/v1/assets/'+id));
});

test('BMP files keep their original display path when server renditions are enabled',async t=>{
 const f=await workspace(t,{count:1}),{page,context,records}=f,id=randomUUID(),requests=[];
 const bmp=Buffer.alloc(58);bmp.write('BM');bmp.writeUInt32LE(58,2);bmp.writeUInt32LE(54,10);bmp.writeUInt32LE(40,14);bmp.writeInt32LE(1,18);bmp.writeInt32LE(1,22);bmp.writeUInt16LE(1,26);bmp.writeUInt16LE(24,28);bmp[54]=100;bmp[55]=120;bmp[56]=140;
 records[0].assets=[{id,filename:'synthetic.bmp',mime_type:'image/bmp',size_bytes:bmp.length}];
 await context.route('**/api/v1/config',route=>route.fulfill({json:{auth:{providers:{email:true},identity_policy:'email-scoped-v1'},capabilities:{desktop_application:true,shared_workspace:true,image_previews:true}}}));
 await context.route('**/api/v1/conversation-agents',route=>route.fulfill({json:{agents:[{id:'tormie',name:'Tormie'}]}}));
 await context.route('**/api/v1/record-work?*',route=>route.fulfill({json:{work:[]}}));
 await context.route('**/api/v1/assets/'+id+'**',route=>{requests.push(route.request().url());return route.fulfill({contentType:'image/bmp',body:bmp});});
 await page.reload();const image=page.locator('.desktop-original-image img');await image.waitFor();assert.ok(!(await image.getAttribute('src')).includes('/preview'));
 await page.locator('.desktop-original-image').click();await page.locator('[data-inspect-asset="0"]').click();const viewer=page.getByRole('dialog',{name:'Original file viewer',exact:true});await viewer.waitFor();
 await page.waitForFunction(()=>{const i=document.querySelector('.ar-media-viewer img');return i?.complete&&i.naturalWidth===1;});
 assert.ok(requests.length>=2&&requests.every(url=>!url.includes('/preview')));
});
