import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {chromium,webkit} from 'playwright';

async function fixture(t,{width=900,height=900}={}){
 const server=createServer(async(req,res)=>{if(req.url==='/')return res.writeHead(200,{'Content-Type':'text/html'}).end('<!doctype html><link rel="stylesheet" href="/card-menu.css"><button id="before">Before</button><textarea id="draft">Synthetic untouched draft</textarea><button id="dots" style="position:fixed;right:12px;top:12px">Actions</button><button id="outside">Outside</button>');try{const bytes=await readFile(new URL(req.url.startsWith('/desktop-')||req.url==='/record-link.mjs'?'../../web'+req.url:'../web'+req.url,import.meta.url));res.writeHead(200,{'Content-Type':req.url.endsWith('.css')?'text/css':'text/javascript'}).end(bytes);}catch{res.writeHead(404).end();}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await(process.env.TORMIE_TEST_BROWSER==='webkit'?webkit:chromium).launch({headless:true});const page=await browser.newPage({viewport:{width,height}});t.after(async()=>{await browser.close();await new Promise(r=>server.close(r));});await page.goto('http://127.0.0.1:'+server.address().port);
 await page.evaluate(async()=>{const {createCardMenu}=await import('/card-menu.mjs');window.owner='synthetic-A:1';window.actions=[];window.note={id:'10000000-0000-4000-8000-000000000001',text:'Hello 中文 world',version:1,createdAt:'2026-11-10T00:00:00Z',updatedAt:'2026-11-10T01:00:00Z',canDeleteFromAccount:true};window.menu=createCardMenu({getIdentity:()=>owner,onAction:(action,record,context)=>actions.push({action,record,current:context.isCurrent()})});document.querySelector('#dots').onclick=()=>menu.open({anchor:document.querySelector('#dots'),record:note});});return page;
}

test('ellipsis exposes grouped real card abilities and a separate More submenu without remounting drafts',async t=>{
 const page=await fixture(t);await page.locator('#dots').click();await page.getByRole('menu',{name:'Note actions',exact:true}).waitFor();
 for(const name of ['Share','Edit','Reference in conversation','Ask an Agent','Open in new window','Pin','Floating window','Related notes','Add annotation','Copy link','More','Delete'])assert.equal(await page.getByRole('menuitem',{name,exact:true}).count(),1);
 assert.match(await page.locator('.card-menu-meta').innerText(),/3 words.*Version 1/s);
 await page.getByRole('menuitem',{name:'More',exact:true}).click();
 for(const name of ['Original and versions','Remind me','Copy text','Export Markdown'])assert.equal(await page.getByRole('menuitem',{name,exact:true}).isVisible(),true);
 assert.equal(await page.locator('#draft').inputValue(),'Synthetic untouched draft');
 await page.getByRole('menuitem',{name:'Copy text',exact:true}).click();assert.equal(await page.locator('[role=menu]').count(),0);assert.equal(await page.evaluate(()=>actions[0].action),'copy-text');
});

test('keyboard navigation, source snapshot and identity invalidation keep actions on the intended original',async t=>{
 const page=await fixture(t);await page.locator('#dots').click();await page.getByRole('menu',{name:'Note actions',exact:true}).waitFor();assert.equal(await page.getByRole('menuitem',{name:'Share',exact:true}).evaluate(n=>n===document.activeElement),true);
 await page.evaluate(()=>note={...note,text:'Synthetic later version',version:2});await page.keyboard.press('Enter');
 assert.deepEqual(await page.evaluate(()=>actions.map(x=>[x.action,x.record.version,x.record.text,x.current])),[['share',1,'Hello 中文 world',true]]);
 await page.locator('#dots').click();await page.getByRole('menu',{name:'Note actions',exact:true}).waitFor();await page.keyboard.press('End');assert.equal(await page.getByRole('menuitem',{name:'Delete',exact:true}).evaluate(n=>n===document.activeElement),true);await page.keyboard.press('Escape');assert.equal(await page.locator('#dots').evaluate(n=>n===document.activeElement),true);
 await page.locator('#dots').click();await page.getByRole('menu',{name:'Note actions',exact:true}).waitFor();await page.evaluate(()=>owner='synthetic-B:2');await page.waitForFunction(()=>!document.querySelector('.card-menu'));assert.equal(await page.evaluate(()=>actions.length),1);
});

test('tabbing out of the menu closes it and never strands focus inside the menu',async t=>{
 const page=await fixture(t);await page.locator('#dots').click();await page.getByRole('menu',{name:'Note actions',exact:true}).waitFor();
 await page.keyboard.press('Tab');await page.waitForFunction(()=>!document.querySelector('.card-menu'));
 assert.equal(await page.locator('#dots').getAttribute('aria-expanded'),'false');
 assert.equal(await page.evaluate(()=>!!document.querySelector('.card-menu')||document.querySelector('.card-menu-sub')!==null),false);
 // This build of WebKit only moves Tab between text fields, so it cannot show the next stop.
 if(process.env.TORMIE_TEST_BROWSER==='webkit')return;
 assert.equal(await page.evaluate(()=>document.activeElement?.id||document.activeElement?.tagName),'outside');
 await page.locator('#dots').click();await page.getByRole('menu',{name:'Note actions',exact:true}).waitFor();
 await page.keyboard.press('Shift+Tab');await page.waitForFunction(()=>!document.querySelector('.card-menu'));
 assert.equal(await page.evaluate(()=>document.activeElement?.id||document.activeElement?.tagName),'draft');
});

test('menu stays within a short narrow viewport and outside interaction closes without stealing focus',async t=>{
 const page=await fixture(t,{width:320,height:280});await page.locator('#dots').click();await page.getByRole('menu',{name:'Note actions',exact:true}).waitFor();const rect=await page.locator('.card-menu').boundingBox();assert.ok(rect.x>=8&&rect.y>=8&&rect.x+rect.width<=312.5&&rect.y+rect.height<=272.5);
 await page.getByRole('menuitem',{name:'More',exact:true}).scrollIntoViewIfNeeded();await page.getByRole('menuitem',{name:'More',exact:true}).click();const sub=await page.locator('.card-menu-sub').boundingBox();assert.ok(sub.x>=8&&sub.x+sub.width<=312.5);
 await page.locator('#outside').click({force:true});await page.waitForFunction(()=>!document.querySelector('.card-menu'));
});

test('pending originals and an older account service never advertise a destructive action as ready',async t=>{
 const page=await fixture(t);await page.evaluate(()=>note={...note,syncState:'pending',canDeleteFromAccount:false});await page.locator('#dots').click();await page.getByRole('menu',{name:'Note actions',exact:true}).waitFor();assert.equal(await page.getByRole('menuitem',{name:'Delete',exact:true}).isDisabled(),true);assert.match(await page.getByRole('menuitem',{name:'Delete',exact:true}).getAttribute('title'),/sync|service/i);
});
