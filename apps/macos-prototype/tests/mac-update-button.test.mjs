import {test} from 'node:test';
import assert from 'node:assert/strict';
import {webkit} from 'playwright';
import {fixture} from './helpers/mac-surface.mjs';

for (const desktop of [false,true]) {
  test(`Mac update arrives in the ${desktop?'account':'local'} sidebar without stealing focus`,async t=>{
    const {page,errors}=await fixture(t,webkit,{desktop,native:true,signedIn:true});
    const footer = page.locator('.sidebar-bottom');
    const update = footer.getByRole('button',{name:'Update available, version 0.2.9'});
    assert.equal(await update.count(),0);
    await page.locator('#sidebar-toggle').focus();
    const announce = detail=>page.evaluate(detail=>{
      window.dispatchEvent(new CustomEvent('tormie-mac-update',{detail}));
    },detail);
    await announce({version:'0.2.9',phase:'available'});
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
    await announce({version:'0.2.9',phase:'ready'});
    const install = footer.getByRole('button',{name:'Restart to update, version 0.2.9'});
    await install.waitFor();
    await page.locator('#sidebar-toggle').click();
    await page.locator('.shell[data-sidebar-state="rail"]').waitFor();
    assert.equal(await install.locator('.mac-update-copy').isVisible(),false);
    assert.equal(await install.locator('.mac-update-icon svg').isVisible(),true);
    await install.click();
    assert.deepEqual(await page.evaluate(()=>window.macUpdateCalls),['reviewMacUpdate','reviewMacUpdate']);
    await announce({});
    assert.equal(await footer.getByRole('button',{name:/update.*0.2.9/i}).count(),0);
    assert.deepEqual(errors,[]);
  });
}

test('a waiting Mac restart explains its blocker and can be left for Quit',async t=>{
  const {page,errors}=await fixture(t,webkit,{desktop:true,native:true,signedIn:true});
  await page.evaluate(()=>{
    window.macUpdateCalls=[];
    window.webkit={messageHandlers:{tormie:{postMessage(message){
      window.macUpdateCalls.push(message.kind);
      window.dispatchEvent(new CustomEvent('tormie-native-result',{detail:{id:message.id,ok:true}}));
    }}}};
    window.dispatchEvent(new CustomEvent('tormie-mac-update',{detail:{version:'0.2.9',phase:'waiting',reason:'agent'}}));
  });
  const row=page.getByRole('button',{name:'Update queued, Waiting for Agent work, version 0.2.9'});
  await row.click();
  const panel=page.getByRole('region',{name:'Tormie 0.2.9'});
  assert.equal(await panel.isVisible(),true);
  await panel.getByRole('button',{name:'Install on Quit'}).click();
  assert.deepEqual(await page.evaluate(()=>window.macUpdateCalls),['deferMacUpdate']);
  assert.equal(await panel.isVisible(),false);
  assert.equal(await row.evaluate(node=>node===document.activeElement),true);
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('tormie-mac-update',{
    detail:{version:'0.2.9',phase:'ready'},
  })));
  const ready=page.getByRole('button',{name:'Restart to update, version 0.2.9'});
  assert.equal(await ready.evaluate(node=>node===document.activeElement),true);
  assert.deepEqual(await page.evaluate(()=>window.macUpdateCalls),['deferMacUpdate']);
  assert.deepEqual(errors,[]);
});

test('the Mac safety check reports Agent work and composition without locking the desk',async t=>{
  const {page}=await fixture(t,webkit,{desktop:true,native:true,signedIn:true});
  let calls=0,activeRuns=1;
  await page.route('**/api/lifecycle/inventory',route=>{
    calls++;
    return route.fulfill({json:{activeRuns,pendingReceipts:0,pendingUploads:3}});
  });
  await page.evaluate(()=>document.querySelector('#app').dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true})));
  assert.equal(await page.evaluate(()=>window.tormiePrepareForUpdate()),'editing');
  assert.equal(calls,0);
  await page.evaluate(()=>document.querySelector('#app').dispatchEvent(new CompositionEvent('compositionend',{bubbles:true})));
  assert.equal(await page.evaluate(()=>window.tormiePrepareForUpdate()),'agent');
  assert.equal(calls,1);
  assert.equal(await page.locator('#app').evaluate(node=>node.inert),false);
  assert.equal(await page.evaluate(()=>window.tormieMacUpdateBlocker()),'agent');
  activeRuns=0;
  assert.equal(await page.evaluate(()=>window.tormieMacUpdateBlocker()),'ready');
  assert.equal(await page.locator('#app').evaluate(node=>node.inert),false);
  const search=page.locator('#sidebar-toggle');
  await search.focus();
  assert.equal(await page.evaluate(()=>window.tormiePrepareForUpdate()),'ready');
  assert.equal(await page.locator('#app').evaluate(node=>node.inert),true);
  await page.evaluate(()=>window.tormieReleaseUpdateDesk());
  assert.equal(await search.evaluate(node=>node===document.activeElement),true);
});
