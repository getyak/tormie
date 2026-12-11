import test from 'node:test';import assert from 'node:assert/strict';import {chromium,webkit} from 'playwright';import {fixture} from './helpers/mac-surface.mjs';
for (const engine of [chromium, webkit]) {
  test(`${engine.name()}: inline edit toolbar stays steady during IME composition`, async t => {
    const {page, errors, drafts, writes} = await fixture(t, engine, {
      signedIn: true, native: true, desktop: true, openCapture: false,
      capabilities: {note_attachment_edits: true, note_capture_place_edits: true},
    });
    const card = page.locator('[data-record="note"]');
    await card.locator('.record-body').dblclick();
    const editor = card.getByRole('textbox', {name: 'Edit note', exact: true});
    await editor.waitFor();
    await editor.press('ControlOrMeta+a');
    await page.keyboard.insertText('Synthetic draft ');
    const footer = card.locator('.inline-edit-footer');
    const source = footer.locator('[data-source]');
    const save = footer.getByRole('button', {name: 'Save changes', exact: true});
    const cancel = footer.getByRole('button', {name: 'Cancel editing', exact: true});
    const appearance = () => footer.locator('button:visible').evaluateAll(buttons => buttons.map(button => {
      const {opacity, visibility, color, backgroundColor} = getComputedStyle(button);
      return {label: button.getAttribute('aria-label'), opacity, visibility, color, backgroundColor};
    }));
    const settleToolbar = () => footer.evaluate(async node => {
      await new Promise(resolve => requestAnimationFrame(resolve));
      await Promise.allSettled(node.getAnimations({subtree: true}).map(animation => animation.finished));
    });
    await page.mouse.move(0, 0);
    assert.equal(await source.isEnabled(), true);
    assert.equal(await footer.getByRole('button', {name: 'Add files', exact: true}).isEnabled(), true);
    await settleToolbar();
    const before = await appearance();

    for (const [pinyin, chinese] of [['ni', '你'], ['hao', '好']]) {
      await editor.dispatchEvent('compositionstart');
      await editor.dispatchEvent('compositionupdate', {data: pinyin});
      assert.deepEqual(await appearance(), before);
      const {x, y, width, height} = await source.boundingBox();
      await page.mouse.click(x + width / 2, y + height / 2);
      await page.mouse.move(0, 0);
      assert.equal(await editor.evaluate(node => node === document.activeElement), true);
      await cancel.evaluate(button => button.click());
      await save.evaluate(button => button.click());
      assert.equal(await editor.count(), 1);
      assert.deepEqual(writes, []);
      const retained = page.waitForResponse(response =>
        response.request().method() === 'PUT' &&
        decodeURIComponent(response.url()).includes('account-record-edit:note') &&
        response.request().postDataJSON().value.text.endsWith(chinese));
      await page.keyboard.insertText(chinese);
      await editor.dispatchEvent('compositionend', {data: chinese});
      await retained;
      await settleToolbar();
      assert.deepEqual(await appearance(), before);
    }

    assert.equal(await editor.innerText(), 'Synthetic draft 你好');
    assert.ok([...drafts.values()].some(draft => draft.text === 'Synthetic draft 你好'));
    await source.click();
    await card.getByRole('textbox', {name: 'Edit note Markdown source', exact: true}).waitFor();
    await cancel.click();
    await footer.waitFor({state: 'detached'});
    assert.equal(await card.locator('.record-body').innerText(), 'Synthetic current version.');
    assert.deepEqual(errors, []);
  });
}

for(const engine of [chromium,webkit]) {
 test(`${engine.name()}: double click edits the original card and cancel retains the independent capture`,async t=>{
  const {page,errors,writes}=await fixture(t,engine);const capture=page.getByRole('textbox',{name:'New record',exact:true});await capture.fill('Synthetic separate unsent capture.');
  const card=page.locator('[data-record="note"]'),before=await card.boundingBox();await card.locator('.record-body').dblclick();
  const editor=card.getByRole('textbox',{name:'Edit note',exact:true});await editor.waitFor();assert.equal(await editor.inputValue(),'Synthetic current version.');
  assert.equal(await page.getByRole('dialog').count(),0);const after=await card.boundingBox();assert.ok(Math.abs(after.x-before.x)<1&&Math.abs(after.width-before.width)<1&&Math.abs(after.y-before.y)<2);
  await editor.fill('Synthetic changed note.');await card.getByRole('button',{name:'Cancel editing',exact:true}).click();assert.equal(await editor.count(),0);assert.equal(await card.locator('.record-body').innerText(),'Synthetic current version.');assert.equal(await capture.innerText(),'Synthetic separate unsent capture.');assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);
 });
 test(`${engine.name()}: inline edit saves an exact version once while source-linked work remains`,async t=>{
  const {page,state,errors,writes}=await fixture(t,engine);const card=page.locator('[data-record="note"]');await card.locator('.record-body').dblclick();const editor=card.getByRole('textbox',{name:'Edit note',exact:true});await editor.fill('Synthetic edit 你好 🦦.\n\n**Markdown remains original.**  ');await editor.press('Meta+Enter');await page.waitForFunction(()=>!document.querySelector('[data-inline-editor]'));assert.equal(writes.length,1);assert.equal(writes[0].payload.expectedVersion,2);assert.equal(writes[0].payload.text,'Synthetic edit 你好 🦦.\n\n**Markdown remains original.**  ');assert.equal(state.records[0].versions.find(item=>item.version===2).text,'Synthetic current version.');assert.equal(state.threads[0].recordVersion,1);assert.equal(await card.locator('.record-work-item').count(),2);assert.deepEqual(errors,[]);
 });
 test(`${engine.name()}: inline writing keeps node, undo, exact selection and composition through background refresh`,async t=>{
  const {page,state,errors}=await fixture(t,engine);const card=page.locator('[data-record="note"]');await card.locator('.record-body').dblclick();const editor=card.getByRole('textbox',{name:'Edit note',exact:true});await editor.fill('Synthetic undo ');await editor.press('End');await page.keyboard.type('kept');await editor.press('Meta+z');assert.notEqual(await editor.inputValue(),'Synthetic undo kept');const undone=await editor.inputValue();await editor.evaluate(node=>{window.inlineNode=node;node.setSelectionRange(2,7,'backward');});state.runs[1].text='Synthetic update';await page.evaluate(next=>window.emitSyntheticState(next),state);assert.deepEqual(await editor.evaluate(node=>[node===window.inlineNode,node.selectionStart,node.selectionEnd,node.selectionDirection,node===document.activeElement]),[true,2,7,'backward',true]);await editor.dispatchEvent('compositionstart');state.runs[1].text='Synthetic composition update';await page.evaluate(next=>window.emitSyntheticState(next),state);await editor.press('Escape');assert.equal(await editor.count(),1);await editor.dispatchEvent('compositionend');assert.equal(await editor.inputValue(),undone);assert.deepEqual(errors,[]);
 });
}
for(const engine of [chromium,webkit])test(`${engine.name()}: quiet capture remains pinned while notes scroll and long writing stays natural inside its viewport`,async t=>{
 const {page,state,errors}=await fixture(t,engine);await page.waitForLoadState('networkidle');assert.equal(await page.getByRole('heading',{name:'All notes',exact:true}).count(),0);assert.equal(await page.locator('.feed-status').count(),0);
 state.records.push(...Array.from({length:30},(_,i)=>({id:'more-'+i,text:'Synthetic browse '+i,version:1,createdAt:'2026-11-10T01:00:00Z'})));await page.evaluate(next=>window.emitSyntheticState(next),state);
 const capture=page.locator('.capture'),before=await page.evaluate(()=>{const r=document.querySelector('.capture').getBoundingClientRect();return {y:r.y,height:r.height};});await page.locator('[data-record="ordinary"]').hover();await page.mouse.wheel(0,650);await page.waitForFunction(()=>document.querySelector('.record-scroll').scrollTop>600);const after=await page.evaluate(()=>{const r=document.querySelector('.capture').getBoundingClientRect();return {y:r.y,height:r.height};});assert.equal(after.y,before.y);assert.equal(after.height,before.height);
 const writer=page.getByRole('textbox',{name:'New record',exact:true});await writer.fill('Synthetic long writing.\n\n'.repeat(50));await page.waitForFunction(()=>document.querySelector('.capture').getBoundingClientRect().height>1200);const dock=await page.locator('.capture-dock').boundingBox(),notes=await page.locator('.record-scroll').boundingBox(),save=await page.locator('[data-action="save-record"]').boundingBox();assert.ok(dock.height<500&&notes.height>=96);assert.ok(save.y>=44&&save.y+save.height<=820);assert.equal(await writer.evaluate(node=>getComputedStyle(node).overflowY),'visible');assert.deepEqual(errors,[]);
});
for(const engine of [chromium,webkit]) {
 test(`${engine.name()}: a late edit acknowledgement preserves newer writing and cannot double-submit`,async t=>{
  let release,entered;const ready=new Promise(r=>entered=r);const {page,state,writes,errors}=await fixture(t,engine,{edit:async({route,payload,state})=>{entered();await new Promise(r=>release=r);state.records[0].versions.push({version:2,text:state.records[0].text});state.records[0].text=payload.text;state.records[0].version=3;state.recordsRevision='late-edit';await route.fulfill({json:state});}});const card=page.locator('[data-record="note"]');await card.locator('.record-body').dblclick();const editor=card.getByRole('textbox',{name:'Edit note',exact:true});await editor.fill('Synthetic submitted edit.');await editor.press('Meta+Enter');await ready;await editor.press('Meta+Enter');await editor.fill('Synthetic newer unsent edit.');release();await page.waitForFunction(()=>document.querySelector('[data-inline-status]')?.textContent!=='Saving…');assert.equal(await editor.inputValue(),'Synthetic newer unsent edit.');assert.equal(writes.length,1);assert.equal(state.records[0].text,'Synthetic submitted edit.');assert.deepEqual(errors,[]);
 });
 test(`${engine.name()}: inline conflict keeps the draft and only an explicit new-version action rebases`,async t=>{
  const {page,state,writes,errors}=await fixture(t,engine);const card=page.locator('[data-record="note"]');await card.locator('.record-body').dblclick();const editor=card.getByRole('textbox',{name:'Edit note',exact:true});await editor.fill('Synthetic my version.');state.records[0].version=3;state.records[0].text='Synthetic changed elsewhere.';state.recordsRevision='external';await page.evaluate(next=>window.emitSyntheticState(next),state);await card.getByText('This note changed. Your edit is kept.',{exact:true}).waitFor();assert.equal(await editor.inputValue(),'Synthetic my version.');assert.equal(await card.getByRole('button',{name:'Save edit',exact:true}).isDisabled(),true);assert.equal(writes.length,0);await card.getByRole('button',{name:'Save my edit as a new version',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('[data-inline-editor]'));assert.equal(writes[0].payload.expectedVersion,3);assert.deepEqual(errors,[]);
 });
 test(`${engine.name()}: account edit draft restores after reload and remains separate from top capture`,async t=>{
  const {page,drafts,errors}=await fixture(t,engine,{signedIn:true});const card=page.locator('[data-record="note"]');await card.locator('.record-body').dblclick();const editor=card.getByRole('textbox',{name:'Edit note',exact:true});const retained=page.waitForResponse(r=>decodeURIComponent(r.url()).includes('account-record-edit:note')&&r.request().method()==='PUT');await editor.fill('Synthetic durable card edit.');await retained;assert.ok([...drafts.values()].some(value=>value.text==='Synthetic durable card edit.'));await page.reload();await page.getByRole('textbox',{name:'New record',exact:true}).waitFor();await card.locator('.record-body').dblclick();await page.waitForFunction(()=>document.querySelector('[data-inline-editor] textarea')?.value==='Synthetic durable card edit.');await card.getByRole('button',{name:'Cancel editing',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('[data-inline-editor]'));assert.equal([...drafts.entries()].some(([key])=>key.includes('account-record-edit:note')),false);assert.deepEqual(errors,[]);
 });
 test(`${engine.name()}: card menu edits in place, links keep their own double click and two identical notes own separate drafts`,async t=>{
  const {page,state,errors,writes}=await fixture(t,engine);state.records[1].text=state.records[0].text;state.recordsRevision='identical';await page.evaluate(s=>window.emitSyntheticState(s),state);const card=page.locator('[data-record="note"]');await card.getByRole('button',{name:'Note actions',exact:true}).click();await page.getByRole('menuitem',{name:'Edit',exact:true}).click();await card.getByRole('textbox',{name:'Edit note',exact:true}).fill('Synthetic retained first edit.');const other=page.locator('[data-record="ordinary"]');await other.locator('.record-body').dblclick();assert.equal(await other.getByRole('textbox',{name:'Edit note',exact:true}).inputValue(),'Synthetic current version.');await other.getByRole('textbox',{name:'Edit note',exact:true}).fill('Synthetic second edit.');await other.getByRole('textbox',{name:'Edit note',exact:true}).press('Meta+Enter');await page.waitForFunction(()=>!document.querySelector('[data-inline-editor]'));assert.equal(writes[0].path,'/api/records/ordinary');assert.equal(writes[0].payload.expectedVersion,1);await card.locator('.record-body').dblclick();assert.equal(await card.getByRole('textbox',{name:'Edit note',exact:true}).inputValue(),'Synthetic retained first edit.');await card.getByRole('textbox',{name:'Edit note',exact:true}).press('Meta+Enter');await page.waitForFunction(()=>!document.querySelector('[data-inline-editor]'));assert.equal(writes[1].path,'/api/records/note');assert.equal(writes[1].payload.expectedVersion,2);state.records[0].text='[Synthetic link](#synthetic-target)';state.records[0].version++;state.recordsRevision='link';await page.evaluate(next=>window.emitSyntheticState(next),state);await card.locator('.record-body a').dblclick();assert.equal(await card.locator('[data-inline-editor]').count(),0);assert.deepEqual(errors,[]);
 });
}
for(const engine of [chromium,webkit])test(`${engine.name()}: typing during accepted-edit draft cleanup cannot be discarded`,async t=>{
 const {page,drafts,errors}=await fixture(t,engine,{signedIn:true});let release,entered;const ready=new Promise(r=>entered=r);await page.route('**/api/client-drafts?**',async route=>{if(route.request().method()!=='DELETE')return route.fallback();entered();await new Promise(r=>release=r);drafts.delete(new URL(route.request().url()).searchParams.get('key'));await route.fulfill({json:{removed:true}});});const card=page.locator('[data-record="note"]');await card.locator('.record-body').dblclick();const editor=card.getByRole('textbox',{name:'Edit note',exact:true});await editor.fill('Synthetic first accepted edit.');await editor.press('Meta+Enter');await ready;await editor.fill('Synthetic newer during cleanup.');release();await page.waitForFunction(()=>document.querySelector('[data-inline-status]')?.textContent!=='Saving…');assert.equal(await editor.inputValue(),'Synthetic newer during cleanup.');assert.deepEqual(errors,[]);
});
for(const engine of [chromium,webkit]) {
 test(`${engine.name()}: a failed inline save retains its exact text and never dispatches an Agent`,async t=>{
  const {page,writes,errors}=await fixture(t,engine,{edit:async({route})=>route.fulfill({status:503,json:{error:'Synthetic save not confirmed.'}})});const card=page.locator('[data-record="note"]');await card.locator('.record-body').dblclick();const editor=card.getByRole('textbox',{name:'Edit note',exact:true});await editor.fill('Synthetic unconfirmed edit.');await editor.press('Meta+Enter');await card.getByText('Synthetic save not confirmed.',{exact:true}).waitFor();assert.equal(await editor.inputValue(),'Synthetic unconfirmed edit.');assert.equal(writes.length,1);assert.deepEqual(errors,[]);
 });
 test(`${engine.name()}: a workspace boundary redacts inline text and rejects a late old-owner save`,async t=>{
  let release,entered;const ready=new Promise(r=>entered=r);const {page,state,errors}=await fixture(t,engine,{edit:async({route,state})=>{const old=structuredClone(state);entered();await new Promise(r=>release=r);await route.fulfill({json:old});}});const card=page.locator('[data-record="note"]');await card.locator('.record-body').dblclick();const editor=card.getByRole('textbox',{name:'Edit note',exact:true});await editor.fill('Synthetic retired edit.');const old=await editor.elementHandle();await editor.press('Meta+Enter');await ready;Object.assign(state.account,{workspaceKey:'synthetic:other',generation:2});state.workspaceKey='synthetic:other';state.records=[{id:'other',text:'Synthetic new workspace original.',version:1,createdAt:'2026-11-10T00:00:00Z'}];state.threads=[];state.runs=[];await page.evaluate(next=>window.emitSyntheticBoundary({account:next}),state.account);assert.equal(await old.evaluate(node=>node.isConnected),false);assert.equal(await old.evaluate(node=>node.value),'');release();await page.getByRole('button',{name:'Continue',exact:true}).click();await page.locator('[data-record="other"]').waitFor();assert.equal(await page.getByText('Synthetic retired edit.',{exact:true}).count(),0);assert.equal(await page.locator('[data-inline-editor]').count(),0);assert.deepEqual(errors,[]);
 });
}
