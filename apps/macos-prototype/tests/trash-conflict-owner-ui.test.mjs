import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './helpers/mac-surface.mjs';
test('a delayed stale-deletion sync response cannot reinstall the preceding Mac owner',async t=>{
 const {page,state,errors}=await fixture(t);const old=structuredClone(state);let release,arrived;const held=new Promise(resolve=>release=resolve),ready=new Promise(resolve=>arrived=resolve);
 await page.route('**/api/records/note',route=>route.fulfill({status:409,json:{error:'This deletion was already restored.',code:'stale_deletion'}}));
 await page.route('**/api/account/sync',async route=>{arrived();await held;await route.fulfill({json:old});});
 await page.locator('[data-record="note"] [data-action="record-menu"]').click();await page.getByRole('menuitem',{name:'Delete',exact:true}).click();await ready;
 Object.assign(state.account,{workspaceKey:'synthetic:owner-B',generation:2});state.workspaceKey=state.account.workspaceKey;state.recordsRevision='owner-B';state.records=[{id:'b-note',version:1,text:'Synthetic owner B original',createdAt:'2026-11-11T00:00:00Z',synthetic:true}];state.recordsTotal=1;state.threads=[];state.runs=[];
 await page.evaluate(next=>window.emitSyntheticBoundary(next),state);await page.locator('[data-action="adopt-workspace"]').click();await page.locator('[data-record="b-note"]').waitFor();const response=page.waitForResponse('**/api/account/sync');release();await response;await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 assert.equal(await page.locator('[data-record="b-note"]').count(),1);assert.equal(await page.locator('[data-record="note"]').count(),0);assert.deepEqual(errors,[]);
});
