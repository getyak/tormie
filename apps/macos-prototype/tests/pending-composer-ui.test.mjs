import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium,webkit} from 'playwright';
import {fixture} from './helpers/mac-surface.mjs';

const value=input=>input.evaluate(node=>node.value??node.innerText);
const output=process.env.TORMIE_FLOW_AUDIT_OUTPUT;
for(const engine of [chromium,webkit]) for(const kind of ['capture','reply']) {
  test(`${engine.name()}: pending ${kind} exposes busy feedback without replacing its editor and retries the same failed intent`,async t=>{
    const {page,errors}=await fixture(t,engine);let entered;const releases=[],requests=[];
    const path=kind==='capture'?'/api/records':'/api/threads/earlier/messages';
    await page.route(url=>url.pathname===path,async route=>{requests.push(route.request().postDataJSON());entered?.();await new Promise(resolve=>releases.push(resolve));await route.fulfill({status:503,json:{error:'Synthetic unconfirmed '+kind+'.'}});});
    try{
      await page.waitForLoadState('networkidle');
      if(kind==='reply')await page.locator('#record-work-completed').click();
      const input=kind==='capture'?page.getByRole('textbox',{name:'New record',exact:true}):page.locator('#reply');
      const button=page.locator(`[data-action="${kind==='capture'?'save-record':'send-reply'}"]`);
      await input.fill('Synthetic unconfirmed '+kind+' draft.');const draft=await value(input);
      await input.evaluate(node=>{window.syntheticPendingEditor=node;});
      for(let attempt=0;attempt<2;attempt++){
        const ready=new Promise(resolve=>entered=resolve);await button.click();await ready;
        assert.equal(await button.isDisabled(),true,'a pending request must be visible as unavailable');
        assert.equal(await button.getAttribute('aria-busy'),'true');
        if(kind==='capture')assert.equal(await button.innerText(),'Saving…');
        assert.equal(await input.isEnabled(),true,'pending controls must not disable writing');
        assert.equal(await input.evaluate(node=>node===window.syntheticPendingEditor),true);
        await button.evaluate(node=>{node.click();node.click();});await input.press('Meta+Enter');
        assert.equal(requests.length,attempt+1,'pointer and keyboard repeats cannot admit another request');
        if(attempt===0){
          if(kind==='capture')await page.getByRole('button',{name:'Quick note',exact:true}).click();
          await page.setViewportSize({width:380,height:280});
          await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
          const bounds=await button.boundingBox();assert.ok(bounds&&bounds.x>=0&&bounds.y>=44&&bounds.x+bounds.width<=380&&bounds.y+bounds.height<=280,'the pending control remains reachable in the minimum window');
        }
        if(output&&attempt===0){await mkdir(output,{recursive:true});await page.screenshot({path:join(output,`pending-${kind}-${engine.name()}.png`)});}
        const response=page.waitForResponse(url=>new URL(url.url()).pathname===path);releases.shift()();await response;
        await page.waitForFunction(selector=>{const button=document.querySelector(selector);return button&&!button.disabled;},`[data-action="${kind==='capture'?'save-record':'send-reply'}"]`);
        assert.equal(await button.getAttribute('aria-busy'),'false');assert.equal(await value(input),draft);
      }
      assert.deepEqual(requests[1],requests[0],'a rejected unchanged intent keeps its receipt and source version');
      assert.deepEqual(errors,[]);
    }finally{for(const release of releases)release();}
  });
}

for(const engine of [chromium,webkit]) {
  test(`${engine.name()}: a retired owner's failed save cannot unlock the current owner's pending save`,async t=>{
    const {page,state,errors}=await fixture(t,engine);const releases=[],requests=[];let entered;
    await page.route(url=>url.pathname==='/api/records',async route=>{requests.push(route.request().headers()['x-tormie-workspace']);entered?.();await new Promise(resolve=>releases.push(resolve));await route.fulfill({status:503,json:{error:'Synthetic owner save failed.'}});});
    try{
      await page.waitForLoadState('networkidle');
      const input=()=>page.getByRole('textbox',{name:'New record',exact:true}),button=()=>page.locator('[data-action="save-record"]');
      await input().fill('Synthetic owner A.');let ready=new Promise(resolve=>entered=resolve);await button().click();await ready;
      state.workspaceKey='synthetic:pending-b';Object.assign(state.account,{workspaceKey:state.workspaceKey,generation:2});state.records=[];state.recordsTotal=0;state.threads=[];state.runs=[];state.recordsRevision='synthetic-owner-b';
      await page.evaluate(account=>window.emitSyntheticBoundary({account}),state.account);
      await page.getByRole('button',{name:'Continue',exact:true}).click();
      await input().fill('Synthetic owner B.');const draft=await value(input());ready=new Promise(resolve=>entered=resolve);await button().click();await ready;
      assert.notEqual(requests[0],requests[1]);
      const stale=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/records');releases.shift()();await stale;
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      assert.equal(await page.getByText('The workspace changed before this request finished.',{exact:true}).count(),0);
      assert.equal(await button().isDisabled(),true);assert.equal(await button().getAttribute('aria-busy'),'true');assert.equal(await value(input()),draft);
      releases.shift()();await page.getByText('Synthetic owner save failed.',{exact:true}).waitFor();
      await page.waitForFunction(()=>!document.querySelector('[data-action="save-record"]').disabled);
      assert.equal(await button().getAttribute('aria-busy'),'false');assert.equal(await value(input()),draft);assert.deepEqual(errors,[]);
    }finally{for(const release of releases)release();}
  });
}
