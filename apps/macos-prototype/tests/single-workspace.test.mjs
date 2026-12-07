import assert from 'node:assert/strict';
import {test} from 'node:test';
import {chromium} from 'playwright';
import {fixture} from './helpers/mac-surface.mjs';

test('a signed-in Mac mounts the account workspace before remote capabilities arrive', async t => {
 const {page,state}=await fixture(t,chromium,{signedIn:true,native:true,openCapture:false});
 assert.equal(await page.locator('#app.common-desktop-root').count(),1);
 await page.getByRole('button',{name:'Write a note',exact:true}).waitFor();
 await page.locator('#sidebar-nav-records').evaluate(node=>{window.initialNotesButton=node;});
 await page.evaluate(next=>window.emitSyntheticState({...next,account:{...next.account,capabilities:{desktop_application:true}}}),state);
 assert.equal(await page.locator('#sidebar-nav-records').evaluate(node=>node===window.initialNotesButton),true);
});

test('Mac-local pages and chats keep the same account workspace mounted', async t => {
 const {page,state}=await fixture(t,chromium,{signedIn:true,native:true,desktop:true});
 await page.locator('#sidebar-nav-records').evaluate(node=>{window.initialNotesButton=node;});
 async function checkShell() {
  assert.equal(await page.locator('#app.common-desktop-root').count(),1);
  assert.equal(await page.locator('#sidebar-nav-records').evaluate(node=>node===window.initialNotesButton),true);
  assert.equal(await page.getByRole('button',{name:'Account workspace',exact:true}).count(),0);
 }
 for(const name of ['On this Mac','Local notes']){
  await page.getByText('More',{exact:true}).click();
  await page.getByRole('menuitem',{name,exact:true}).click();
  await page.getByRole('heading',{name:name==='On this Mac'?'Agents':'Local notes',exact:true}).waitFor({timeout:2500});
  await checkShell();
  await page.locator('#sidebar-nav-records').click();
 }
 const thread={id:'direct-one',direct:true,agentId:'one',agentRevision:1,messages:[]};
 state.threads.push(thread);
 await page.route('**/api/agents/one/chat',route=>route.fulfill({json:{threadId:thread.id,state}}));
 await page.locator('[data-desktop-agent="one"]').click();
 await page.getByRole('textbox',{name:'Reply to Pi',exact:true}).waitFor();
 await checkShell();
});
