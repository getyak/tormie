import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium,webkit} from 'playwright';
import {fixture} from './helpers/mac-surface.mjs';

for(const engine of [chromium,webkit]) {
  test(`${engine.name()}: collapsed navigation keeps writing essentials and contains a long account identity`,async t=>{
    const {page,state,errors}=await fixture(t,engine,{signedIn:true});
    state.account.email='a-long-synthetic-account-name@example.invalid';
    state.agents.push(...[3,4,5].map(id=>({id:String(id),name:'Synthetic Agent '+id,kind:'pi',enabled:true,tags:[]})));
    await page.evaluate(next=>window.emitSyntheticState(next),state);
    const editor=page.getByRole('textbox',{name:'New record',exact:true});
    await editor.fill('Synthetic unsent writing draft.');
    await page.locator('#sidebar-resize').focus();await page.keyboard.press('Home');
    await page.mouse.move(700,300);await page.locator('#sidebar-resize').blur();
    await page.waitForFunction(()=>document.querySelector('.shell').dataset.sidebarState==='rail');
    assert.equal(await page.locator('.nav > button:visible').count(),2);
    assert.equal(await page.locator('.agent-group .agent-nav:visible').count(),3);
    assert.equal(await page.locator('#sidebar-host').isVisible(),false);
    assert.equal(await page.locator('.account-row-copy').isVisible(),false);
    assert.equal(await page.locator('#sidebar-more-toggle').isVisible(),true);
    const geometry=await page.evaluate(()=>{
      const rail=document.querySelector('.sidebar').getBoundingClientRect();
      const nodes=[...document.querySelectorAll('.sidebar-bottom,.sidebar-bottom *')].filter(n=>n.getClientRects().length);
      return {width:rail.width,contained:nodes.every(n=>{const r=n.getBoundingClientRect();return r.left>=rail.left&&r.right<=rail.right&&r.bottom<=rail.bottom;})};
    });
    assert.equal(geometry.width,60);assert.equal(geometry.contained,true);
    await page.locator('#sidebar-more-toggle').focus();await page.keyboard.press('Enter');
    await page.waitForTimeout(180);
    assert.equal(await page.locator('.shell').getAttribute('data-sidebar-state'),'rail');
    assert.equal(await page.locator('#sidebar-more-menu').isVisible(),true);
    await page.keyboard.press('Escape');
    assert.equal(await editor.innerText(),'Synthetic unsent writing draft.');
    await page.locator('#sidebar-toggle').click();
    assert.equal(await page.locator('.account-row-copy').isVisible(),true);
    assert.equal(await page.locator('#sidebar-host').count(),0);
    assert.equal(await page.locator('#sidebar-more-menu').isVisible(),false);
    const row=page.locator('#sidebar-account');
    assert.equal(await row.locator('strong').innerText(),'a-long-synthetic-account-name');
    assert.equal(await row.locator('strong').getAttribute('title'),state.account.email);
    const baseline=await row.evaluate(n=>{
      const name=n.querySelector('strong').getBoundingClientRect(),status=n.querySelector('.account-row-status').getBoundingClientRect(),footer=n.closest('footer');
      return {sameLine:Math.abs(name.bottom-status.bottom)<5,contained:footer.scrollWidth<=footer.clientWidth};
    });
    assert.deepEqual(baseline,{sameLine:true,contained:true});
    assert.equal(await page.locator('.nav > button[data-page="conversation"]').count(),0);
    assert.equal(await page.locator('.nav > button[data-page="account-agent"]').count(),0);
    assert.deepEqual(errors,[]);
  });

  test(`${engine.name()}: More remains reachable by keyboard, closes deliberately and preserves the mounted draft`,async t=>{
    const {page,state,errors}=await fixture(t,engine,{signedIn:true});
    const editor=page.getByRole('textbox',{name:'New record',exact:true});
    await editor.fill('Synthetic draft kept while navigating.');
    const more=page.getByRole('button',{name:'More',exact:true});
    await more.focus();await page.keyboard.press('ArrowDown');
    const menu=page.getByRole('menu',{name:'More workspace options'});
    await menu.waitFor();assert.equal(await page.locator('#sidebar-more-conversations').evaluate(n=>n===document.activeElement),true);
    for(const name of ['Conversations','Account Agent','Agents','Library','Activity','Trash','On this Mac','Settings'])assert.equal(await menu.getByRole('menuitem',{name,exact:true}).isVisible(),true);
    await page.keyboard.press('End');assert.equal(await page.locator('#sidebar-more-settings').evaluate(n=>n===document.activeElement),true);
    await page.keyboard.press('Escape');assert.equal(await menu.isVisible(),false);assert.equal(await more.evaluate(n=>n===document.activeElement),true);
    await more.click();await page.setViewportSize({width:780,height:600});await menu.waitFor({state:'hidden'});assert.equal(await menu.isVisible(),false);
    await more.click();await menu.getByRole('menuitem',{name:'Activity',exact:true}).click();
    await page.locator('.full-pane h1').filter({hasText:'Activity'}).waitFor();
    await page.locator('#sidebar-nav-records').click();assert.equal(await editor.innerText(),'Synthetic draft kept while navigating.');
    await page.setViewportSize({width:380,height:420});
    await page.locator('#sidebar-toggle').click();await more.click();await menu.waitFor();
    const bounds=await menu.boundingBox();assert.ok(bounds.x>=0&&bounds.x+bounds.width<=380&&bounds.y>=0&&bounds.y+bounds.height<=420,JSON.stringify(bounds));
    await page.keyboard.press('Escape');assert.equal(await menu.isVisible(),false);
    await more.click();
    await page.evaluate(account=>window.emitSyntheticBoundary({account}),{...state.account,status:'signed_out',workspaceKey:'signed-out',generation:2});
    assert.equal(await page.locator('#sidebar-more-menu').isVisible(),false);
    assert.deepEqual(errors,[]);
  });
}

test('native account capture keeps infrequent tools reachable in a compact window',async t=>{
  const {page,errors}=await fixture(t,webkit,{signedIn:true,desktop:true,native:true,openCapture:false});
  await page.setViewportSize({width:380,height:280});
  assert.equal(await page.getByRole('textbox',{name:'New record',exact:true}).isVisible(),false);
  await page.keyboard.press('Meta+n');
  const capture=page.getByRole('region',{name:'Capture a note'});
  const editor=capture.getByRole('textbox',{name:'New record',exact:true});
  const more=capture.locator('summary[aria-label="More note tools"]');
  await editor.fill('A synthetic draft that stays in place.');
  assert.equal(await capture.getByRole('button',{name:'Add files',exact:true}).isVisible(),true);
  assert.equal(await capture.getByRole('button',{name:'Record voice',exact:true}).isVisible(),true);
  assert.equal(await capture.getByRole('button',{name:'Photo',exact:true}).isVisible(),false);
  await more.focus();
  await page.keyboard.press('Enter');
  const panel=capture.locator('.capture-more-panel');
  await panel.waitFor();
  for(const name of ['Add a tag','Bold','Add a list','Markdown source','Photo','Record video']){
    assert.equal(await panel.getByRole('button',{name,exact:true}).isVisible(),true);
  }
  assert.equal(await panel.getByRole('button',{name:'Add a tag',exact:true}).evaluate(element=>element===document.activeElement),true);
  await page.keyboard.press('ArrowRight');
  assert.equal(await panel.getByRole('button',{name:'Bold',exact:true}).evaluate(element=>element===document.activeElement),true);
  const bounds=await panel.boundingBox();
  assert.ok(bounds.x>=0&&bounds.y>=0&&bounds.x+bounds.width<=380&&bounds.y+bounds.height<=280);
  await page.keyboard.press('Escape');
  await panel.waitFor({state:'hidden'});
  assert.equal(await more.evaluate(element=>element===document.activeElement),true);
  assert.equal(await editor.innerText(),'A synthetic draft that stays in place.');
  assert.equal(await capture.getByRole('button',{name:'Save',exact:true}).isEnabled(),true);
  await page.getByRole('button',{name:'Close editor',exact:true}).click();
  await editor.waitFor({state:'hidden'});
  await page.getByRole('button',{name:'New note',exact:true}).click();
  assert.equal(await editor.innerText(),'A synthetic draft that stays in place.');
  assert.deepEqual(errors,[]);
});

test('Mac draft recovery opens the retained writer from a reading-only Notes page',async t=>{
  const {page,state,drafts,errors}=await fixture(t,webkit,{signedIn:true,desktop:true,native:true,openCapture:false});
  const {origin,userId,workspaceKey}=state.account;
  const text='Synthetic previous draft.';
  const draftKey=JSON.stringify(['tormie-workspace-draft-v1',origin,userId,'desktop-capture-v1:previous',workspaceKey]);
  drafts.set(draftKey,{key:'synthetic-previous',text,revision:1});
  const editor=page.getByRole('textbox',{name:'New record',exact:true});
  assert.equal(await editor.isVisible(),false);
  await page.locator('.desktop-other-drafts > summary').click();
  await page.getByRole('button',{name:'Find other drafts',exact:true}).click();
  await page.getByRole('button',{name:'Recover this draft',exact:true}).click();
  await editor.waitFor();
  assert.equal(await editor.innerText(),text);
  assert.equal(await editor.evaluate(node=>node===document.activeElement),true);
  assert.equal(drafts.get(draftKey).text,text);
  assert.deepEqual(errors,[]);
});
