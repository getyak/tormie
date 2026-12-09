'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');const {workspace}=require('./helpers/workspace.cjs');
test('main Web conversation navigation enters the shared conversation with its Agent inspector',async t=>{
 const {page}=await workspace(t,{count:1});const id='30000000-0000-4000-8000-000000000001';
 await page.route('**/api/v1/config',route=>route.fulfill({json:{auth:{providers:{email:true},identity_policy:'email-scoped-v1'},capabilities:{shared_workspace:true,shared_agent_conversation:true,ai:false}}}));
 await page.route('**/api/v1/conversation',route=>route.fulfill({json:{conversation:{id,kind:'shared'}}}));
 await page.route('**/api/v1/messages?*',route=>route.fulfill({json:{conversation_id:id,messages:[]}}));
 await page.route('**/api/v1/agents',route=>route.fulfill({json:{agents:[{id:'tormie',name:'Tormie',status:'online'}]}}));
 await page.route('**/api/v1/agents/tormie/space',route=>route.fulfill({json:{space:{version:1,profile:{name:'Tormie',tagline:'',role:'',pose:'idle'},soul:'',prompt:'Synthetic instructions',memory:[],skills:[],links:[]},runtime:{configured:true}}}));
 await page.route('**/api/v1/agents/tormie/tasks',route=>route.fulfill({json:{tasks:[]}}));
 await page.reload();await page.locator('[data-record]').waitFor();await page.locator('[data-card-nav="conversation"]').click();
 await page.locator('.desktop-workspace-dialog[data-workspace-kind="conversation"]').waitFor();
 await page.getByRole('textbox',{name:'Message',exact:true}).fill('Synthetic actual Web draft');await page.getByRole('button',{name:'Open Tormie Agent space',exact:true}).click();await page.locator('[data-agent-inspector]').waitFor();assert.equal(await page.getByRole('textbox',{name:'Message',exact:true}).inputValue(),'Synthetic actual Web draft');
});
test('Web uses the shared Mac sidebar geometry and retains the native capture while resizing',async t=>{const {page}=await workspace(t,{count:8});const input=page.getByRole('textbox',{name:'Record text',exact:true});await input.fill('Synthetic shared writer 中文');const separator=page.getByRole('separator',{name:'Resize sidebar',exact:true});await separator.waitFor();const before=await page.locator('.sidebar').boundingBox();await separator.focus();await separator.press('ArrowLeft');const after=await page.locator('.sidebar').boundingBox();assert.ok(after.width<before.width);assert.equal(await input.inputValue(),'Synthetic shared writer 中文');await separator.press('Home');assert.equal(await page.locator('.shell').getAttribute('data-sidebar-state'),'rail');await page.getByRole('button',{name:'Conversations',exact:true}).focus();assert.equal(await page.locator('.shell').getAttribute('data-sidebar-state'),'peek');});
test('Web keeps the capture dock in place and removes redundant feed headings',async t=>{const {page}=await workspace(t,{count:40});assert.equal(await page.getByRole('heading',{name:'All records',exact:true}).isVisible().catch(()=>false),false);const capture=page.locator('.capture');const before=await capture.boundingBox();await page.locator('#recordScroller').evaluate(node=>node.scrollTop=900);const after=await capture.boundingBox();assert.ok(Math.abs(before.y-after.y)<1);assert.equal(await page.locator('#queryInput').isVisible(),true);});
test('double click edits the existing Web card and saves an exact new version with the capture untouched',async t=>{const {page,records}=await workspace(t,{count:2});const input=page.getByRole('textbox',{name:'Record text',exact:true});await input.fill('Synthetic separate capture');const card=page.locator('[data-record="'+records[0].id+'"]'),before=await card.boundingBox();await card.locator('.record-body').dblclick();const edit=card.getByRole('textbox',{name:'Edit note',exact:true});await edit.waitFor();assert.equal(await edit.inputValue(),records[0].text);assert.equal(await page.locator('dialog[open]').count(),0);assert.ok(Math.abs((await card.boundingBox()).y-before.y)<2);await edit.fill('  Synthetic exact edit 🪷\n\n#Ideas/Design  ');await edit.press('Meta+Enter');await page.waitForFunction(id=>document.querySelector('[data-record="'+id+'"] .record-body')?.textContent.includes('Synthetic exact edit'),records[0].id);assert.equal(records[0].version,2);assert.equal(records[0].text,'  Synthetic exact edit 🪷\n\n#Ideas/Design  ');assert.equal(await input.inputValue(),'Synthetic separate capture');});
test('accepted edit cleanup cannot remove a newer account-owned IndexedDB draft',async t=>{const {page,user}=await workspace(t,{count:1});const result=await page.evaluate(async user=>{const {WorkspaceDrafts}=await import('/workspace-drafts.mjs');const drafts=new WorkspaceDrafts({getIdentity:()=>({origin:location.origin,userId:user.id,generation:1})});await drafts.save('account-record-edit:synthetic',{text:'Earlier edit',key:'old'});await drafts.save('account-record-edit:synthetic',{text:'Newer unsent edit',key:'new'});const removed=await drafts.remove('account-record-edit:synthetic',{expectedKey:'old'}),saved=await drafts.read('account-record-edit:synthetic');await drafts.close();return {removed,saved};},user);assert.equal(result.removed.removed,false);assert.equal(result.saved.text,'Newer unsent edit');});
test('the native top-capture draft restores after browser reload without sending or rewriting it',async t=>{const {page,user,calls}=await workspace(t,{count:1});const original='  Synthetic unfinished thought 中文 🪷\n\nOriginal spaces.  ';await page.locator('#captureInput').fill(original);await page.waitForFunction(async({id,original})=>{const {WorkspaceDrafts}=await import('/workspace-drafts.mjs');const storage=new WorkspaceDrafts({getIdentity:()=>({origin:location.origin,userId:id,generation:1})});try{return (await storage.read('desktop-inline-record'))?.text===original;}finally{await storage.close();}},{id:user.id,original});await page.reload();await page.waitForFunction(original=>document.querySelector('#captureInput')?.value===original,original);assert.equal(calls.filter(call=>call.method==='POST'&&call.endpoint==='/records').length,0);});
test('the deployed v1 capability contract opens shared settings without a new local account or service flag',async t=>{const {page}=await workspace(t,{count:1});await page.route('**/api/v1/config',route=>route.fulfill({json:{auth:{providers:{email:true},identity_policy:'email-scoped-v1'},capabilities:{agent_module:true,agent_space:true,identity_context:true,record_tags:true,onboarding:true,sync:true}}}));await page.route('**/api/v1/onboarding',route=>route.fulfill({json:{onboarding:{version:1,status:'completed',step:'complete'}}}));await page.reload();await page.locator('[data-record]').waitFor();await page.locator('#accountButton').click();await page.locator('.desktop-workspace-dialog[data-workspace-kind="settings"]').waitFor();await page.getByRole('button',{name:'Security',exact:true}).waitFor();});
test('Web tag directory filters the original feed and clears back without a workspace dialog',async t=>{const {page,records}=await workspace(t,{count:3});records[0].tags=['#Ideas/Design'];await page.route('**/api/v1/tags',route=>route.fulfill({json:{tags:[{path:'#Ideas',name:'Ideas',parent:null,count:1},{path:'#Ideas/Design',name:'Design',parent:'#Ideas',count:1}]}}));await page.getByRole('button',{name:'Filter notes by tag',exact:true}).click();await page.getByRole('searchbox',{name:'Find a tag',exact:true}).waitFor();await page.getByRole('button',{name:'Expand #Ideas',exact:true}).click();await page.getByRole('button',{name:'#Ideas/Design, 1 note',exact:true}).click();await page.waitForFunction(()=>document.querySelectorAll('[data-record]').length===1);assert.equal(await page.locator('dialog[open]').count(),0);assert.equal(await page.locator('.capture').isVisible(),true);await page.getByRole('button',{name:'Clear tag filter',exact:true}).click();await page.waitForFunction(()=>document.querySelectorAll('[data-record]').length===3);});
test('Web notes and AI use the shared divider without losing an unsent native draft',async t=>{const {page}=await workspace(t,{count:3,viewport:{width:1500,height:900}});await page.locator('#captureInput').fill('Synthetic pinned thought');await page.locator('[data-card-nav="conversation"]').click();await page.waitForFunction(()=>document.querySelector('#workspace')?.dataset.discussionMode==='split');await page.locator('#chatInput').fill('Synthetic unsent follow-up');const divider=page.locator('#splitter');await divider.focus();const before=Number(await divider.getAttribute('aria-valuenow'));await divider.press('ArrowLeft');assert.ok(Number(await divider.getAttribute('aria-valuenow'))>before);assert.equal(await page.locator('#captureInput').inputValue(),'Synthetic pinned thought');assert.equal(await page.locator('#chatInput').inputValue(),'Synthetic unsent follow-up');});
test('shared paper cards render Markdown and clickable full-path tags while editing retains exact source',async t=>{const f=await workspace(t,{count:1});const source='# A synthetic thought\n\n**Bold words**, with room to think.\n\n- First idea\n- Second idea\n\n#Ideas/Design';f.records[0].text=source;f.records[0].tags=['#Ideas/Design'];await f.page.reload();const card=f.page.locator('[data-record]');await card.locator('.record-body h1').waitFor();await card.locator('.record-body strong').waitFor();assert.equal(await card.locator('.record-body strong').innerText(),'Bold words');assert.equal(await card.locator('.record-body li').count(),2);assert.equal(await card.locator('[data-record-tag]').getAttribute('data-record-tag'),'#Ideas/Design');await card.locator('.record-body h1').dblclick();assert.equal(await card.getByRole('textbox',{name:'Edit note',exact:true}).inputValue(),source);});
test('closing the shared menu restores polling eligibility and its source window opens the cited version',async t=>{const {page,records}=await workspace(t,{count:1});await page.locator('[data-card-menu]').click();await page.getByRole('menu',{name:'Note actions',exact:true}).waitFor();await page.keyboard.press('Escape');assert.equal(await page.locator('.card-menu').count(),0);await page.goto(new URL('?record='+records[0].id+'&version=1',page.url()).href);await page.locator('#accountDialog[open] .original-content').waitFor();assert.match(await page.locator('#accountDialog .original-content').innerText(),/Synthetic imported note 1/);assert.equal(new URL(page.url()).searchParams.has('record'),false);});
test('shared sidebar opener exposes drawer state and keeps focus visible across a real width crossing',async t=>{const {page}=await workspace(t,{count:1,viewport:{width:390,height:844}});const toggle=page.getByRole('button',{name:'Toggle sidebar',exact:true});assert.equal(await toggle.getAttribute('aria-expanded'),'false');await toggle.click();assert.equal(await toggle.getAttribute('aria-expanded'),'true');await page.locator('[data-card-nav="records"]').focus();await page.setViewportSize({width:1200,height:900});await page.waitForFunction(()=>document.querySelector('.shell').dataset.sidebarMode==='desktop');await page.setViewportSize({width:390,height:844});await page.waitForFunction(()=>document.querySelector('.shell').dataset.sidebarState==='closed');assert.equal(await page.evaluate(()=>!!document.activeElement?.getClientRects().length),true);});
test('the shared full-note entrance keeps its mounted action after entering Notes',async t=>{const {page}=await workspace(t,{count:1});await page.route('**/api/v1/config',route=>route.fulfill({json:{auth:{providers:{email:true},identity_policy:'email-scoped-v1'},capabilities:{shared_workspace:true,agent_module:true,agent_space:true,identity_context:true,record_tags:true}}}));await page.reload();await page.locator('[data-record]').waitFor();await page.locator('[data-card-nav="records"]').click();await page.getByRole('button',{name:'Write a note',exact:true}).click();await page.locator('.desktop-workspace-dialog[data-workspace-kind="capture"]').waitFor();});

test('Return inserts a line and Command-Return closes an unchanged inline edit without creating a version', async t => {
  const {page, records, calls} = await workspace(t, {count: 1});
  const {id, text, version} = records[0];
  const card = page.locator('[data-record]');
  const edit = card.getByRole('textbox', {name: 'Edit note', exact: true});
  await card.locator('.record-body').dblclick();
  await page.waitForFunction(() => document.querySelector('[data-inline-editor] textarea')?.readOnly === false);
  await edit.press('Meta+Enter');
  await edit.waitFor({state: 'detached'});
  await card.locator('.record-body').dblclick();
  await page.waitForFunction(() => document.querySelector('[data-inline-editor] textarea')?.readOnly === false);
  await edit.dispatchEvent('compositionstart');
  await edit.dispatchEvent('keydown', {key: 'Enter', isComposing: true});
  assert.equal(await edit.inputValue(), text);
  const confirmationReachedInput = await edit.evaluate(input => {
    input.dispatchEvent(new CompositionEvent('compositionend'));
    return input.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', cancelable: true}));
  });
  assert.equal(confirmationReachedInput, true);
  await edit.evaluate(input => input.setSelectionRange(input.value.length, input.value.length));
  await edit.press('Enter');
  assert.equal(await edit.inputValue(), text + '\n');
  await edit.press('Enter');
  assert.equal(await edit.inputValue(), text + '\n\n');
  assert.equal(records[0].version, version);
  assert.equal(records[0].text, text);
  assert.equal(calls.filter(call => call.method === 'PATCH' && call.endpoint === '/records/' + id).length, 0);
});

test('Return continues a saved numbered list in a shared inline edit and exits an empty item', async t => {
  const {page, records, calls} = await workspace(t, {count: 1});
  const original = 'Synthetic notes\n1. 第一项';
  records[0].text = original;
  await page.reload();
  const card = page.locator('[data-record]');
  const edit = card.getByRole('textbox', {name: 'Edit note', exact: true});
  await card.locator('.record-body li').dblclick();
  await page.waitForFunction(() => document.querySelector('[data-inline-editor] textarea')?.readOnly === false);
  await edit.evaluate(input => input.setSelectionRange(input.value.length, input.value.length));
  await edit.press('Enter');
  assert.equal(await edit.inputValue(), original + '\n2. ');
  assert.equal(await edit.evaluate(input => input.selectionStart), original.length + 4);
  await edit.press('ControlOrMeta+z');
  assert.equal(await edit.inputValue(), original);
  await edit.press('Enter');
  await page.keyboard.insertText('第二项');
  await edit.press('Enter');
  assert.equal(await edit.inputValue(), original + '\n2. 第二项\n3. ');
  await edit.press('Enter');
  assert.equal(await edit.inputValue(), original + '\n2. 第二项\n\n');
  await page.keyboard.insertText('Synthetic next paragraph');
  assert.equal(calls.filter(call => call.method === 'PATCH' && call.endpoint.startsWith('/records/')).length, 0);
  await edit.press('Meta+Enter');
  await edit.waitFor({state: 'detached'});
  assert.equal(records[0].text, original + '\n2. 第二项\n\nSynthetic next paragraph');
  assert.equal(await card.locator('.record-body > p').last().textContent(), 'Synthetic next paragraph');
});

test('inline list Return preserves indentation, plain code lines, and IME confirmation', async t => {
  const {page} = await workspace(t, {count: 1});
  await page.locator('.record-body').dblclick();
  const edit = page.getByRole('textbox', {name: 'Edit note', exact: true});
  await page.waitForFunction(() => document.querySelector('[data-inline-editor] textarea')?.readOnly === false);
  const original = '  09) Synthetic item';
  await edit.fill(original);
  await edit.press('Shift+Enter');
  assert.equal(await edit.inputValue(), original + '\n');

  await edit.fill(original);
  await edit.press('Enter');
  assert.equal(await edit.inputValue(), original + '\n  10) ');

  const code = '~~~\n1. Synthetic code';
  await edit.fill(code);
  await edit.press('Enter');
  assert.equal(await edit.inputValue(), code + '\n');

  const markerLine = '1. First\n2. ';
  await edit.fill(markerLine + '\n   Continued item');
  await edit.evaluate((input, caret) => input.setSelectionRange(caret, caret), markerLine.length);
  await edit.press('Enter');
  assert.equal(await edit.inputValue(), markerLine + '\n\n   Continued item');

  await edit.fill('2026.');
  await edit.press('Enter');
  assert.equal(await edit.inputValue(), '2026.\n');

  await edit.fill(original);
  const confirmationReachedInput = await edit.evaluate(input => {
    input.dispatchEvent(new CompositionEvent('compositionstart'));
    input.dispatchEvent(new CompositionEvent('compositionend'));
    return input.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', cancelable: true}));
  });
  assert.equal(confirmationReachedInput, true);
  assert.equal(await edit.inputValue(), original);
});
