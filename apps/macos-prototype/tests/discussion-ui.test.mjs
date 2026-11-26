import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium,webkit} from 'playwright';
import {fixture} from './helpers/mac-surface.mjs';

const open=page=>page.locator('#record-work-completed').click();
const mode=page=>page.locator('.workspace').getAttribute('data-discussion-mode');
const commandW=page=>page.evaluate(()=>!window.dispatchEvent(
  new Event('tormie-command-w',{cancelable:true})
));

test('Mac Command-W closes only a selected AI pane and preserves its draft',async t=>{
  const {page}=await fixture(t,webkit,{native:true});
  const notes=page.getByRole('textbox',{name:'New record',exact:true});
  const reply=page.locator('#reply');
  const pane=page.locator('.inspector');
  await open(page);
  await reply.fill('Synthetic Command-W draft.');
  await notes.focus();
  assert.equal(await commandW(page),false);
  assert.equal(await pane.isVisible(),true);
  await reply.focus();
  assert.equal(await commandW(page),true);
  await pane.waitFor({state:'detached'});
  assert.equal(await commandW(page),false);
  await open(page);
  assert.equal(await reply.inputValue(),'Synthetic Command-W draft.');
  await pane.locator('.markdown p').first().click();
  assert.equal(await commandW(page),true);
  assert.equal(await pane.count(),0);
});

test('Mac Command-W keeps the AI pane visible when saving its draft fails',async t=>{
  let release,started;
  const waiting=new Promise(resolve=>{release=resolve;});
  const began=new Promise(resolve=>{started=resolve;});
  t.after(release);
  const {page}=await fixture(t,webkit,{native:true,async saveReply(route){
    started();
    await waiting;
    return route.fulfill({status:409,json:{error:'Synthetic draft save failed.'}});
  }});
  const reply=page.locator('#reply');
  await open(page);
  await reply.fill('Keep this synthetic draft open.');
  await began;
  assert.equal(await commandW(page),true);
  await page.getByRole('textbox',{name:'New record',exact:true}).focus();
  assert.equal(await commandW(page),true);
  release();
  await page.getByText('Synthetic draft save failed.',{exact:true}).waitFor();
  assert.equal(await reply.inputValue(),'Keep this synthetic draft open.');
  assert.equal(await page.locator('.inspector').isVisible(),true);
});

test('Mac Command-W closes a discussion opened from the Conversations directory',async t=>{
  const {page,state}=await fixture(t,webkit,{native:true});
  state.threads[0].messages.unshift({role:'user',text:'Synthetic note discussion.',at:'2026-11-10T00:00:00Z'});
  await page.evaluate(value=>window.emitSyntheticState(value),state);
  await page.getByRole('button',{name:'More',exact:true}).click();
  await page.getByRole('menuitem',{name:'Conversations',exact:true}).click();
  const row=page.locator('.directory-row[data-id="earlier"]');
  await row.click();
  await page.locator('#reply').focus();
  assert.equal(await commandW(page),true);
  assert.equal(await page.locator('.inspector').count(),0);
  assert.equal(await row.evaluate(node=>node===document.activeElement),true);
  assert.equal(await commandW(page),false);
});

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
  test(`${engine.name()}: cancelled resize restores geometry and selection; narrow AI leaves note editing available`,async t=>{
    const {page,errors}=await fixture(t,engine);await open(page);const divider=page.getByRole('separator',{name:'Resize notes and AI'});await divider.waitFor();
    const initial=await page.locator('.inspector').boundingBox(),b=await divider.boundingBox();
    await page.mouse.move(b.x+4,b.y+80);await page.mouse.down();await page.mouse.move(b.x-80,b.y+80);await page.keyboard.press('Escape');await page.mouse.up();
    assert.ok(Math.abs((await page.locator('.inspector').boundingBox()).width-initial.width)<2);assert.equal(await page.evaluate(()=>document.body.style.userSelect),'');
    await page.locator('#reply').fill('A synthetic draft across widths.');await page.setViewportSize({width:650,height:500});await page.waitForFunction(()=>document.querySelector('.workspace').dataset.discussionMode==='stacked');
    assert.equal(await page.locator('.records-pane').evaluate(n=>n.inert),false);assert.equal(await page.locator('#reply').inputValue(),'A synthetic draft across widths.');
    const records=await page.locator('.records-pane').boundingBox(),inspector=await page.locator('.inspector').boundingBox();
    assert.ok(records.y+records.height<=inspector.y+1);
    const card=page.locator('[data-record="note"]');
    await card.locator('.record-body').dblclick();
    const editor=card.getByRole('textbox',{name:'Edit note',exact:true});
    await editor.fill('Synthetic original draft while AI is visible.');
    const close=page.getByRole('button',{name:'Close record discussion'});assert.ok((await close.boundingBox()).y<500);await close.click();assert.equal(await page.locator('.inspector').count(),0);
    assert.equal(await editor.inputValue(),'Synthetic original draft while AI is visible.');
    await page.setViewportSize({width:1200,height:820});assert.equal(await page.locator('.inspector').count(),0);await open(page);assert.equal(await page.locator('#reply').inputValue(),'A synthetic draft across widths.');assert.deepEqual(errors,[]);
  });
  test(`${engine.name()}: owner replacement aborts a held divider without leaving body selection disabled`,async t=>{
    const {page,state,errors}=await fixture(t,engine);await open(page);const divider=page.getByRole('separator',{name:'Resize notes and AI'});await divider.waitFor();const b=await divider.boundingBox();
    await page.mouse.move(b.x+4,b.y+80);await page.mouse.down();await page.mouse.move(b.x-50,b.y+80);
    const next=structuredClone(state);next.account={status:'signed_out',workspaceKey:'retired',generation:2};next.workspaceKey='retired';await page.evaluate(next=>window.emitSyntheticBoundary(next),{account:next.account});
    await page.waitForFunction(()=>!document.querySelector('.workspace'));assert.equal(await page.evaluate(()=>document.body.style.userSelect),'');assert.equal(await page.locator('#reply').count(),0);await page.mouse.up();assert.deepEqual(errors,[]);
  });
}

for(const engine of [chromium,webkit]){
  test(`${engine.name()}: focused AI reads the complete answer with one exact source and inspectable details`,async t=>{
    const {page,state,old,errors,mutations}=await fixture(t,engine);const replyText='# Synthetic design review\n\n'+('A complete source-linked paragraph without automatic truncation. '.repeat(14)+'\n\n').repeat(4)+'The final synthetic recommendation is visible.';
    state.threads[0].messages[0].text=replyText;state.runs[0].text=replyText;state.runs[0].accountSpaceVersion=2;state.runs[0].activity=[{label:'Read original',detail:'Exact version 1',status:'completed'}];await page.evaluate(next=>window.emitSyntheticState(next),state);await open(page);
    const inspector=page.locator('.inspector');assert.equal(await inspector.getByText('On this record',{exact:true}).count(),0);
    await inspector.locator('.markdown').getByText('The final synthetic recommendation is visible.',{exact:true}).waitFor({state:'visible'});
    assert.equal(await inspector.getByText('Read full reply',{exact:true}).count(),0);assert.equal(await inspector.locator('.message-head strong').count(),0);
    assert.equal(await inspector.getByRole('button',{name:'Inspect derived transcript',exact:true}).count(),1);await inspector.locator('.discussion-source').getByText('v1',{exact:true}).waitFor();
    assert.equal(await inspector.getByText('Account setup v2',{exact:true}).isVisible(),false);await inspector.locator('.message-details > summary').click();await inspector.getByText('Account setup v2',{exact:true}).waitFor();
    await inspector.getByRole('button',{name:'Inspect derived transcript',exact:true}).click();await page.locator('.source-original').getByText(old,{exact:true}).waitFor();await page.keyboard.press('Escape');
    assert.equal(await page.locator('#record-work-completed .feedback-preview').isVisible(),false);assert.equal(await page.locator('#record-work-working .feedback-preview').isVisible(),true);
    await inspector.locator('.discussion-actions > summary').click();await inspector.getByRole('button',{name:'Invite another',exact:true}).waitFor();await page.keyboard.press('Escape');assert.equal(await inspector.locator('.discussion-actions').getAttribute('open'),null);
    assert.deepEqual(errors,[]);assert.deepEqual(mutations,[]);
  });
  test(`${engine.name()}: conversation switching preserves separate drafts and legacy setup never sends`,async t=>{
    const {page,state,errors,mutations}=await fixture(t,engine);state.runs[1].status='completed';state.runs[1].text='A synthetic second opinion.';state.threads[1].messages[0].text=state.runs[1].text;await page.evaluate(next=>window.emitSyntheticState(next),state);await open(page);
    await page.locator('#reply').fill('First synthetic thread draft.');await page.locator('#thread-select').selectOption('second');await page.locator('#reply').fill('Second synthetic thread draft.');await page.locator('#thread-select').selectOption('earlier');assert.equal(await page.locator('#reply').inputValue(),'First synthetic thread draft.');await page.locator('#thread-select').selectOption('second');assert.equal(await page.locator('#reply').inputValue(),'Second synthetic thread draft.');
    state.threads[1].requiresNewConversation=true;await page.evaluate(next=>window.emitSyntheticState(next),state);await page.getByText('This earlier conversation predates versioned Skills. Start with the current setup to continue.',{exact:true}).waitFor();assert.equal(await page.locator('[data-action="send-reply"]').isDisabled(),true);assert.equal(await page.locator('#reply').isDisabled(),true);assert.deepEqual(mutations,[]);assert.deepEqual(errors,[]);
  });
  test(`${engine.name()}: reduction keeps actual approval, failures and verified files visible`,async t=>{
    const {page,state,errors,mutations}=await fixture(t,engine);const run=state.runs[1];run.status='awaiting_approval';run.toolRequests=[{id:'request',connectionName:'Synthetic service',name:'synthetic_read',arguments:{source:'version2'},status:'awaiting_approval'}];run.artifacts=[{id:'verified-file',name:'Synthetic result.txt',workspaceLabel:'Synthetic workspace'}];await page.evaluate(next=>window.emitSyntheticState(next),state);await page.locator('#record-work-working').click();
    const inspector=page.locator('.inspector');await inspector.getByRole('button',{name:'Review tool call',exact:true}).waitFor();await inspector.getByText('Waiting for your decision. This tool call has not been sent.',{exact:true}).waitFor();await inspector.getByText('Synthetic result.txt',{exact:true}).waitFor();
    run.status='failed';run.error='Synthetic provider is unavailable.';run.toolRequests[0].status='blocked';await page.evaluate(next=>window.emitSyntheticState(next),state);await inspector.getByText(run.error,{exact:true}).waitFor();assert.deepEqual(mutations,[]);assert.deepEqual(errors,[]);
  });
}

test('capture Save stays anchored to the trailing edge when a split column wraps tools',async t=>{
 const {page}=await fixture(t);await page.setViewportSize({width:1480,height:1000});await open(page);const footer=await page.locator('.capture-footer').boundingBox(),save=await page.locator('[data-action="save-record"]').boundingBox();assert.ok(Math.abs(footer.x+footer.width-save.x-save.width)<5,'wrapped Save must stay at the trailing edge');
});

test('resizing before reading keeps the conversation at its start',async t=>{
 const {page}=await fixture(t);await open(page);await page.locator('#conversation').evaluate(n=>n.scrollTop=0);await page.getByRole('separator',{name:'Resize notes and AI'}).focus();await page.keyboard.press('End');assert.equal(await page.locator('#conversation').evaluate(n=>n.scrollTop),0);
});

test('asking again preserves the unsent follow-up in the earlier conversation',async t=>{
 const {page,state}=await fixture(t);await open(page);await page.locator('#reply').fill('Keep this earlier synthetic follow-up.');
 await page.route('**/api/records/note/again',async route=>{const next=structuredClone(state);next.threads.push({...next.threads[0],id:'fresh-thread',recordVersion:2,originalText:'Synthetic current version.',messages:[]});await route.fulfill({json:{state:next,threadId:'fresh-thread'}});});
 await page.locator('.discussion-actions > summary').click();await page.getByRole('button',{name:'Ask again',exact:true}).click();await page.waitForFunction(()=>document.querySelector('#thread-select')?.value==='fresh-thread');await page.locator('#thread-select').selectOption('earlier');assert.equal(await page.locator('#reply').inputValue(),'Keep this earlier synthetic follow-up.');
});

test('background refresh preserves keyboard focus on the discussion close control',async t=>{
 const {page,state}=await fixture(t);await page.setViewportSize({width:650,height:620});await open(page);const close=page.getByRole('button',{name:'Close record discussion'});await close.focus();state.recordsRevision='keyboard-focus';await page.evaluate(next=>window.emitSyntheticState(next),state);assert.equal(await page.evaluate(()=>document.activeElement.id),'discussion-close');
});
