import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {webkit} from 'playwright';
import {desktopStyles} from '../../web/shell-styles.mjs';

test('Mac sidebar contains the photo before Settings loads and restores initials on failure',async t=>{
  const browser=await webkit.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1000,height:540}});
  await page.route('http://avatar.synthetic/**',async route=>{
    const path=new URL(route.request().url()).pathname;
    if(path==='/')return route.fulfill({contentType:'text/html',body:
      '<div id="app" class="common-desktop-root"><main class="shell desktop-surface"><aside class="sidebar"><footer class="sidebar-bottom"><button id="accountButton" class="account-row"></button></footer></aside></main></div>'});
    return route.fulfill({contentType:'text/javascript',body:await readFile(new URL('../../web'+path,import.meta.url))});
  });
  await page.goto('http://avatar.synthetic/');
  for(const path of [...desktopStyles.map(file=>'../../web/'+file),'../web/styles.css','../web/work-ui.css','../web/sidebar-layout.css']){
    await page.addStyleTag({content:await readFile(new URL(path,import.meta.url),'utf8')});
  }
  await page.evaluate(async()=>{
    const {renderAccountAvatar}=await import('/account-profile.mjs');
    document.querySelector('#accountButton').innerHTML='<span class="account-avatar"></span><span class="account-row-copy"><strong>Synthetic</strong></span>';
    const canvas=document.createElement('canvas');
    canvas.width=480;canvas.height=240;
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='#385d81';ctx.fillRect(0,0,480,240);
    ctx.fillStyle='#efcc83';ctx.beginPath();ctx.arc(240,120,65,0,Math.PI*2);ctx.fill();
    window.render=photo=>renderAccountAvatar(document.querySelector('.account-avatar'),{tone:'lake',photo},'Synthetic');
    window.render(canvas.toDataURL('image/jpeg'));
  });
  const avatar=page.locator('.account-avatar');
  await avatar.locator('img').evaluate(img=>img.decode());
  for(const state of ['rail','expanded']){
    await page.locator('.shell').evaluate((el,value)=>el.dataset.sidebarState=value,state);
    const box=await avatar.boundingBox();
    assert.equal(box.width,26);
    assert.equal(box.height,26);
    assert.deepEqual(await avatar.locator('img').boundingBox(),box);
    assert.equal(await avatar.locator('img').evaluate(el=>getComputedStyle(el).objectFit),'cover');
    assert.equal(await avatar.evaluate(el=>getComputedStyle(el).overflow),'hidden');
    assert.equal(await avatar.evaluate(el=>getComputedStyle(el).borderRadius),'50%');
    if(process.env.TORMIE_AVATAR_PROOF)await page.locator('#accountButton').screenshot({path:process.env.TORMIE_AVATAR_PROOF+'/'+state+'.png'});
  }
  await page.evaluate(()=>window.render('data:image/jpeg;base64,AAAA'));
  await avatar.locator('img').waitFor({state:'detached',timeout:3000});
  assert.equal(await avatar.innerText(),'S');
  await page.addStyleTag({content:await readFile(new URL('../../web/account-settings.css',import.meta.url),'utf8')});
  assert.deepEqual(await avatar.locator('.ac-portrait').boundingBox(),await avatar.boundingBox());
});
