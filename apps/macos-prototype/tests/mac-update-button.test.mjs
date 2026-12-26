import {test} from 'node:test';
import assert from 'node:assert/strict';
import {webkit} from 'playwright';
import {fixture} from './helpers/mac-surface.mjs';

for (const desktop of [false,true]) {
  test(`Mac update arrives in the ${desktop?'account':'local'} sidebar without stealing focus`,async t=>{
    const {page,errors}=await fixture(t,webkit,{desktop,native:true,signedIn:true,localNotes:!desktop});
    const footer = page.locator('.sidebar-bottom');
    const update = footer.getByRole('button',{name:'Update available, version 0.2.9'});
    assert.equal(await update.count(),0);
    await page.locator('#sidebar-toggle').focus();
    const announce = detail=>page.evaluate(detail=>{
      window.dispatchEvent(new CustomEvent('tormie-mac-update',{detail}));
    },detail);
    await announce({version:'0.2.9',ready:false});
    await update.waitFor();
    assert.equal(await page.locator('#sidebar-toggle').evaluate(node=>node===document.activeElement),true);
    await page.evaluate(()=>{
      window.macUpdateCalls=[];
      window.webkit={messageHandlers:{tormie:{postMessage(message){
        window.macUpdateCalls.push(message.kind);
        window.dispatchEvent(new CustomEvent('tormie-native-result',{detail:{id:message.id,ok:true}}));
      }}}};
    });
    await update.click();
    assert.deepEqual(await page.evaluate(()=>window.macUpdateCalls),['reviewMacUpdate']);
    await announce({version:'0.2.9',ready:true});
    const install = footer.getByRole('button',{name:'Install update, version 0.2.9'});
    await install.waitFor();
    await page.locator('#sidebar-toggle').click();
    await page.locator('.shell[data-sidebar-state="rail"]').waitFor();
    assert.equal(await install.locator('.mac-update-copy').isVisible(),false);
    assert.equal(await install.locator('svg').isVisible(),true);
    await install.click();
    assert.deepEqual(await page.evaluate(()=>window.macUpdateCalls),['reviewMacUpdate','reviewMacUpdate']);
    await announce({});
    assert.equal(await footer.getByRole('button',{name:/update.*0.2.9/i}).count(),0);
    assert.deepEqual(errors,[]);
  });
}
