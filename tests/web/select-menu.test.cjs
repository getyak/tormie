'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFile}=require('node:fs/promises');
const {chromium,webkit}=require('playwright');

for(const engine of [chromium,webkit]) test(engine.name()+' select menu supports touch, keyboard, dialog boundaries and changing data',async t=>{
  const browser=await engine.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:340,height:430},hasTouch:true});
  page.setDefaultTimeout(5000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.setContent(`<style>dialog{width:280px;height:350px}select{width:154px;position:absolute;right:0;bottom:6px}</style>
    <dialog><select aria-label="Choose">
      <option>Alpha</option><option disabled>Beta</option>
      <optgroup disabled label="Disabled"><option>Gamma</option></optgroup>
      <option hidden>Hidden</option><option>Delta</option>
      ${'<option>Long name for mobile '.padEnd(88,'X').concat('</option>').repeat(12)}
    </select><input aria-label="Next"></dialog>`);
  const styles=await readFile('apps/web/desktop-surface.css','utf8');
  await page.addStyleTag({content:styles.replace(/^@import .*$/gm,'')});
  await page.addScriptTag({type:'module',content:(await readFile('apps/web/select-menu.mjs','utf8'))+
    '\ninstallSelectMenus(document); document.querySelector("dialog").showModal();'});
  const control=page.getByRole('combobox');
  const list=page.locator('.choice-menu:popover-open');
  await control.evaluate(n=>{
    n.events=[];
    for(const type of ['input','change'])n.addEventListener(type,()=>n.events.push(type));
  });
  await control.tap();
  await list.waitFor();
  assert.equal(await list.getByRole('option',{name:'Hidden'}).count(),0);
  const rect=await list.boundingBox();
  assert.ok(rect.x>=7 && rect.y>=7 && rect.x+rect.width<=333 && rect.y+rect.height<=(await control.boundingBox()).y);
  assert.ok(await list.evaluate(n=>n.scrollWidth<=n.clientWidth+1 && n.scrollHeight>n.clientHeight));
  await page.keyboard.press('ArrowDown');
  assert.equal(await list.locator('[data-current]').textContent(),'Delta');
  await page.keyboard.press('Escape');
  assert.equal(await control.inputValue(),'Alpha');
  assert.ok(await control.evaluate(n=>n===document.activeElement));
  await control.press('Enter');
  await page.keyboard.press('d');
  await page.keyboard.press('Enter');
  assert.equal(await control.inputValue(),'Delta');
  assert.deepEqual(await control.evaluate(n=>n.events),['input','change']);
  await control.tap();
  await list.getByRole('option',{name:'Alpha'}).tap();
  assert.equal(await control.inputValue(),'Alpha');
  await control.click();
  await control.click();
  assert.equal(await list.count(),0);
  await control.press('Space');
  await page.keyboard.press('Tab');
  assert.equal(await list.count(),0);
  assert.ok(await page.getByRole('textbox').evaluate(n=>document.activeElement===n));
  await control.click();
  await control.evaluate(n=>n.replaceChildren(new Option('New')));
  assert.equal(await list.count(),0);
  assert.equal(await control.getAttribute('aria-expanded'),null);
  assert.deepEqual(errors,[]);
});
