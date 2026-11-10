import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium,webkit} from 'playwright';
import {fixture} from './helpers/mac-surface.mjs';

const open=page=>page.locator('#record-work-completed').click();
const mode=page=>page.locator('.workspace').getAttribute('data-discussion-mode');
for(const engine of [chromium,webkit]){
  test(`${engine.name()}: notes and AI resize together, retain native draft through refresh, persist geometry`,async t=>{
    const {page,state,errors,mutations}=await fixture(t,engine);await open(page);
    const divider=page.getByRole('separator',{name:'Resize notes and AI'});await divider.waitFor();assert.equal(await mode(page),'split');
    const before=await page.locator('.inspector').boundingBox(),notes=await page.locator('.records-pane').boundingBox();assert.ok(before.width>=300&&notes.width>=320);
    const reply=page.locator('#reply');await reply.fill('Synthetic follow-up 你好');await reply.evaluate(n=>{window.originalReply=n;n.setSelectionRange(2,9);});
    const b=await divider.boundingBox();await page.mouse.move(b.x+4,b.y+100);await page.mouse.down();await page.mouse.move(b.x-130,b.y+100);
    state.recordsRevision='refresh';await page.evaluate(next=>window.emitSyntheticState(next),state);assert.equal(await page.locator('.workspace').getAttribute('data-discussion-dragging'),'true');
    await page.mouse.up();await page.waitForFunction(()=>document.querySelector('.workspace')?.dataset.discussionMode==='split'&&!document.querySelector('.workspace').dataset.discussionDragging);await page.locator('.inspector').waitFor();
    await page.waitForFunction(w=>document.querySelector('.inspector')?.getBoundingClientRect().width>w+100,before.width);
    assert.equal(await reply.evaluate(n=>n===window.originalReply),true);assert.equal(await reply.inputValue(),'Synthetic follow-up 你好');
    assert.deepEqual(await reply.evaluate(n=>[n.selectionStart,n.selectionEnd]),[2,9]);
    const stored=await page.evaluate(()=>JSON.parse(localStorage.getItem('tormie.macos.discussion.v1')));assert.ok(stored.ratio>0.44);assert.deepEqual(Object.keys(stored),['ratio']);
    await page.reload();await open(page);await page.waitForFunction(w=>document.querySelector('.inspector')?.getBoundingClientRect().width>w+100,before.width);
    await divider.focus();await page.keyboard.press('Home');assert.ok(Math.abs((await page.locator('.inspector').boundingBox()).width-300)<2);
    await page.keyboard.press('End');assert.ok(Math.abs((await page.locator('.records-pane').boundingBox()).width-320)<2);
    await page.keyboard.press('Enter');assert.ok(Math.abs((await page.locator('.inspector').boundingBox()).width-before.width)<2);
    assert.deepEqual(errors,[]);assert.deepEqual(mutations,[]);
  });
  test(`${engine.name()}: cancelled resize restores geometry and selection; narrow AI overlays without losing drafts`,async t=>{
    const {page,errors}=await fixture(t,engine);await open(page);const divider=page.getByRole('separator',{name:'Resize notes and AI'});await divider.waitFor();
    const initial=await page.locator('.inspector').boundingBox(),b=await divider.boundingBox();
    await page.mouse.move(b.x+4,b.y+80);await page.mouse.down();await page.mouse.move(b.x-80,b.y+80);await page.keyboard.press('Escape');await page.mouse.up();
    assert.ok(Math.abs((await page.locator('.inspector').boundingBox()).width-initial.width)<2);assert.equal(await page.evaluate(()=>document.body.style.userSelect),'');
    await page.locator('#reply').fill('A synthetic draft across widths.');await page.setViewportSize({width:650,height:500});await page.waitForFunction(()=>document.querySelector('.workspace').dataset.discussionMode==='overlay');
    assert.equal(await page.locator('.records-pane').evaluate(n=>n.inert),true);assert.equal(await page.locator('#reply').inputValue(),'A synthetic draft across widths.');
    const close=page.getByRole('button',{name:'Close record discussion'});assert.ok((await close.boundingBox()).y<500);await close.click();assert.equal(await page.locator('.inspector').count(),0);
    await page.setViewportSize({width:1200,height:820});assert.equal(await page.locator('.inspector').count(),0);await open(page);assert.equal(await page.locator('#reply').inputValue(),'A synthetic draft across widths.');assert.deepEqual(errors,[]);
  });
  test(`${engine.name()}: owner replacement aborts a held divider without leaving body selection disabled`,async t=>{
    const {page,state,errors}=await fixture(t,engine);await open(page);const divider=page.getByRole('separator',{name:'Resize notes and AI'});await divider.waitFor();const b=await divider.boundingBox();
    await page.mouse.move(b.x+4,b.y+80);await page.mouse.down();await page.mouse.move(b.x-50,b.y+80);
    const next=structuredClone(state);next.account={status:'signed_out',workspaceKey:'retired',generation:2};next.workspaceKey='retired';await page.evaluate(next=>window.emitSyntheticBoundary(next),{account:next.account});
    await page.waitForFunction(()=>!document.querySelector('.workspace'));assert.equal(await page.evaluate(()=>document.body.style.userSelect),'');assert.equal(await page.locator('#reply').count(),0);await page.mouse.up();assert.deepEqual(errors,[]);
  });
}
