import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {fixture} from './helpers/mac-surface.mjs';

test('owned local discussions survive missing originals; assistant settings stay outside primary navigation',async t=>{
 const {page,state,mutations}=await fixture(t,chromium);
 state.threads[0].recordId='removed';state.threads[0].messages.unshift({role:'user',text:'An older human question',at:'2026-11-10T01:00:00Z'});
 await page.evaluate(value=>window.emitSyntheticState(value),state);
 assert.deepEqual(await page.locator('.sidebar [id^=sidebar-nav-] > span:first-of-type').allTextContents(),['Notes','Tags']);
 await page.getByRole('button',{name:'More',exact:true}).click();await page.locator('#sidebar-more-conversations').click();
 assert.equal(await page.getByRole('button',{name:/An older human question.*On this Mac/}).count(),1);
 assert.equal(await page.locator('[data-location="local"]').count(),1);
 await page.getByRole('button',{name:/An older human question.*On this Mac/}).click();
 await page.getByText('Original unavailable',{exact:true}).waitFor();
 assert.ok(await page.locator('.inspector .conversation').innerText().then(x=>x.includes('An older human question')));
 assert.equal(await page.locator('#reply').count(),0);
 assert.equal(mutations.length,0);
 await page.getByRole('button',{name:'More',exact:true}).click();await page.locator('#sidebar-more-assistant').click();
 await page.getByRole('button',{name:'Manage agents'}).waitFor();
 await page.getByRole('button',{name:'Tools & connections'}).waitFor();
 assert.equal(await page.getByRole('button',{name:'Activity and history'}).count(),1);
});

test('a deletion conflict retains only the readable discussion and original recovery actions',async t=>{
 const {page,state,mutations}=await fixture(t,chromium);
 Object.assign(state.records[0],{remoteDeleted:true,syncState:'conflict',pendingEdit:{text:'Retained edit',status:'conflict'}});
 await page.evaluate(v=>window.emitSyntheticState(v),state);await page.locator('#record-work-completed').click();
 await page.getByText('Original unavailable',{exact:true}).waitFor();
 assert.equal(await page.locator('.inspector [data-action="ask-again"],.inspector [data-action="invite"],#reply').count(),0);
 assert.equal(await page.locator('[data-record="note"] [data-action="invite-from-card"]').count(),0);
 assert.ok(await page.locator('.inspector .conversation').innerText().then(t=>t.includes('A useful result')));assert.deepEqual(mutations,[]);
});
test('native reply conflict keeps words and recipients through review, explicit transfer and relaunch',async t=>{
 const {page,state}=await fixture(t,chromium,{native:true});
 const thread=state.threads.find(t=>t.id==='earlier');
 const envelope={recipient_agent_ids:['one'],mentions:[],dispatch_mode:'single'};
 thread.replyDraft={revision:1,text:'Initial draft',envelope};
 const writes=[];let collide=true;
 await page.route('**/api/threads/earlier/draft',async route=>{
  if(route.request().method()==='GET')return route.fulfill({json:{generation:thread.runtimeGeneration||0,draft:thread.replyDraft||null}});
  const value=route.request().postDataJSON();writes.push(value);
  if(collide){collide=false;thread.replyDraft={revision:2,text:'Second window',envelope};}
  if(value.expectedRevision!==(thread.replyDraft?.revision||0)||value.generation!==(thread.runtimeGeneration||0))return route.fulfill({status:409,json:{error:'The draft changed.'}});
  thread.replyDraft={revision:value.expectedRevision+1,text:value.text,envelope:value.envelope};
  return route.fulfill({json:{revision:thread.replyDraft.revision}});
 });
 await page.evaluate(value=>window.emitSyntheticState(value),state);
 await page.locator('#record-work-completed').click();
 assert.equal(await page.locator('#reply').inputValue(),'Initial draft');
 await page.locator('#reply').fill('First window unsaved');await page.getByRole('button',{name:'Review draft conflict'}).waitFor();
 await page.locator('#discussion-close').click();await page.locator('#record-work-completed').click();
 assert.equal(await page.locator('#reply').inputValue(),'First window unsaved');
 await page.getByRole('button',{name:'Review draft conflict'}).click();
 await page.getByText('Second window',{exact:true}).waitFor();
 await Promise.all([page.waitForResponse(r=>r.url().endsWith('/earlier/draft')&&r.request().method()==='POST'&&r.ok()),page.getByRole('button',{name:'Keep my draft'}).click()]);
 assert.equal(thread.replyDraft.text,'First window unsaved');
 await page.locator('#reply').fill('Edited after recovery');
 await Promise.all([page.waitForResponse(r=>r.url().endsWith('/earlier/draft')&&r.request().method()==='POST'&&r.request().postDataJSON().envelope.recipient_agent_ids.length===0&&r.ok()),page.locator('#reply-routing [data-action="remove-mention"]').click()]);
 assert.equal(thread.replyDraft.text,'Edited after recovery');assert.deepEqual(thread.replyDraft.envelope.recipient_agent_ids,[]);
 await page.reload();await page.locator('#record-work-completed').click();assert.equal(await page.locator('#reply').inputValue(),'Edited after recovery');
 const old=thread.replyDraft;delete thread.replyDraft;thread.runtimeGeneration=1;thread.earlierReplyDraft={generation:0,...old};
 await page.evaluate(v=>window.emitSyntheticState(v),state);
 assert.equal(await page.locator('#reply').inputValue(),'');await page.getByRole('button',{name:'Review earlier draft'}).click();
 await page.getByRole('dialog',{name:'Review earlier draft'}).getByText('Edited after recovery',{exact:true}).waitFor();
 await page.getByRole('button',{name:'Use in this context'}).click();assert.equal(await page.locator('#reply').inputValue(),'Edited after recovery');
 assert.ok(writes.some(w=>w.generation===0&&w.expectedRevision===2));
});
test('a rejected stale Send reviews the new generation even before a workspace event arrives',async t=>{
 const {page,state}=await fixture(t,chromium);let sends=0,submitted;
 await page.locator('#record-work-completed').click();await page.locator('#reply').fill('Unsent old context');
 await page.route('**/api/threads/earlier/messages',route=>{
  sends++;submitted=route.request().postDataJSON();state.threads[0].runtimeGeneration=1;
  return route.fulfill({status:409,json:{error:'The runtime changed.',code:'runtime_generation_conflict'}});
 });
 await page.getByRole('button',{name:'Send follow-up',exact:true}).click();
 await page.getByRole('button',{name:'Review earlier draft'}).waitFor();
 assert.equal(await page.locator('#reply').inputValue(),'');assert.equal(submitted.runtime_generation,0);assert.equal(sends,1);
});
