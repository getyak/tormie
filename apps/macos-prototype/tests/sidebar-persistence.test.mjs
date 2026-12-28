import assert from 'node:assert/strict';
import test from 'node:test';
import {webkit} from 'playwright';
import {fixture} from './helpers/mac-surface.mjs';

test('Mac restores sidebar changes without the previous web origin or login generation',async t=>{
 const {page,state,errors}=await fixture(t,webkit,{signedIn:true,native:true,openCapture:false,capabilities:{note_words:true},initScript:()=>{
  window.tormieSidebarPreferences=true;
  // Stand in for Mac preferences, independent of the helper's localStorage.
  const postMessage=({id,kind,workspaceKey,geometry,navigation})=>{
   const detail={id,ok:true};
   if(kind==='sidebarPreferences'){
    if(geometry)sessionStorage.setItem('geometry',JSON.stringify(geometry));
    if(navigation)sessionStorage.setItem(workspaceKey,JSON.stringify(navigation));
    detail.geometry=JSON.parse(sessionStorage.getItem('geometry'));
    detail.navigation=JSON.parse(sessionStorage.getItem(workspaceKey));
   }
   queueMicrotask(()=>window.dispatchEvent(new CustomEvent('tormie-native-result',{detail})));
  };
  Object.defineProperty(window,'webkit',{value:{messageHandlers:{tormie:{postMessage}}}});
 }});
 const reload=async(legacy=false)=>{
  // Let the synthetic Notes requests finish before WebKit tears down the document.
  await page.waitForLoadState('networkidle');
  if(!legacy)await page.evaluate(()=>localStorage.clear());
  state.account.generation++;
  await page.reload();
  await page.locator('.common-desktop-root .feed-heading').waitFor();
 };
 const order=()=>page.locator('[data-sidebar-item]:not([hidden])').evaluateAll(nodes=>nodes.map(node=>node.dataset.sidebarItem));
 const before=await order();
 await page.locator('#sidebar-nav-library').click();
 await page.locator('.words-cover').hover();
 await page.locator('[data-page=pin][data-id=words]').click();
 const words=page.locator('[data-space-id=words]');
 await words.waitFor();
 await reload();
 await words.waitFor();
 const fold=page.locator('.month-title [data-action-key="fold"]');
 await fold.click();
 await reload();
 assert.equal(await fold.getAttribute('aria-expanded'),'false');
 await page.locator('#sidebar-nav-conversation').press('Alt+ArrowUp');
 await page.locator('#sidebar-more-toggle').click();
 await page.locator('[data-customize-sidebar]').click();
 await page.locator('[data-pin="calendar"]').click();
 await page.locator('[data-pin="trash"]').click();
 await page.keyboard.press('Escape');
 const after=await order();
 assert.equal(after[0],'conversation');
 assert.ok(after.includes('trash'));
 const divider=page.locator('#sidebar-resize');
 await divider.press('End');
 await divider.press('Home');
 await reload();
 assert.deepEqual(await order(),after);
 assert.equal(await page.locator('.note-month').isHidden(),true);
 assert.equal(await divider.getAttribute('aria-valuenow'),'60');
 await divider.press('ArrowRight');
 assert.equal(await divider.getAttribute('aria-valuenow'),'360');
 state.workspaceKey=state.account.workspaceKey='synthetic:other';
 state.account.userId='22222222-2222-4222-8222-222222222222';
 await reload();
 assert.deepEqual(await order(),before);
 assert.equal(await words.count(),0);
 assert.equal(await fold.getAttribute('aria-expanded'),'true');
 assert.equal(await divider.getAttribute('aria-valuenow'),'360');
 // If the old origin is still readable, preserve its settings on first native load.
 await page.evaluate(({origin,userId,workspaceKey})=>{
  sessionStorage.removeItem('geometry');
  localStorage.setItem('tormie.macos.sidebar.v1',JSON.stringify({width:275,collapsed:false}));
  const key='tormie.sidebar.v1:'+JSON.stringify([origin,userId,workspaceKey,'macos']);
  localStorage.setItem(key,JSON.stringify({order:['trash','notes'],pinned:['trash','notes']}));
 },state.account);
 await reload(true);
 await reload();
 // Legacy orders predate the separate Calendar route restored in #381.
 assert.deepEqual(await order(),['trash','notes','calendar-page']);
 assert.equal(await divider.getAttribute('aria-valuenow'),'275');
 await page.locator('#sidebar-more-toggle').click();
 await page.locator('[data-customize-sidebar]').click();
 await page.locator('[data-reset-sidebar]').click();
 await reload();
 assert.deepEqual(await order(),before);
 assert.deepEqual(errors,[]);
});
