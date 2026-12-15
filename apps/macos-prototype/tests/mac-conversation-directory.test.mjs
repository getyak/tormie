import test from 'node:test';
import assert from 'node:assert/strict';
import { localRows, rowKey } from '../web/conversation-directory.mjs';
test('Mac directory separates transient work, local archive and durable owner/location keys',()=>{
 const account={origin:'https://example.invalid',userId:'owner'};
 const thread={id:'same',agentId:'pi',recordId:'gone',messages:[{role:'user',text:'Retained words'}]};
 const state={account,threads:[thread,{...thread,id:'brief',messages:[]},{...thread,id:'mirror',agentId:'tormie'}],runs:[{id:'r',threadId:'brief',status:'interrupted'}]};
 assert.deepEqual(localRows(state,'All','words').map(r=>r.id),['same']);
 assert.deepEqual(localRows(state,'Needs attention','').map(r=>r.id),['brief']);
 assert.notEqual(rowKey(state,'local','same'),rowKey(state,'account','same'));
 assert.notEqual(rowKey(state,'local','same'),rowKey({...state,account:{...account,userId:'another'}},'local','same'));
 thread.archived=true;assert.deepEqual(localRows(state,'Archived','').map(r=>r.id),['same']);
});

test('Mac chat directory groups local note discussions without hiding direct chats with note references',()=>{
 const message={role:'user',text:'Synthetic question'};
 const direct={id:'direct',agentId:'pi',direct:true,recordId:'reference',messages:[message]};
 const note={id:'note',agentId:'pi',recordId:'original',messages:[message]};
 const state={account:{origin:'https://example.invalid',userId:'owner'},threads:[direct,note],runs:[]};
 assert.deepEqual(localRows(state,'All','','chat').map(row=>row.id),['direct']);
 assert.deepEqual(localRows(state,'All','','notes').map(row=>row.id),['note']);
 assert.deepEqual(localRows(state,'All','').map(row=>row.id),['note','direct']);
});

test('Mac account work keeps the Agent, CID and attached transcript through result and message source buttons',async t=>{
 const {fixture}=await import('./helpers/mac-surface.mjs');
 const {page,state,errors}=await fixture(t,undefined,{signedIn:true});
 const id=crypto.randomUUID(),cid=crypto.randomUUID(),mid=crypto.randomUUID(),rid=crypto.randomUUID(),aid=crypto.randomUUID();
 const source={record_id:id,version:1,coordinate:'derived_transcript',quote:'Attached transcript wording'};
 const record={...state.records[1],id,cloud:true,kind:'audio',text:'Original caption wording',meta:{text_layer:'original_text',transcript:{derived:true,text:source.quote}}};
 const row={...source,run_id:rid,conversation_id:cid,message_id:mid,kind:'conversation',status:'complete',text:'Historical answer',agent_id:aid,agent_name:'Synthetic Cedar'};
 const conversation={id:cid,title:'Earlier discussion',agent_id:aid,kind:'card',anchor:source};
 const message={id:mid,conversation_id:cid,role:'assistant',status:'complete',text:row.text,sources:[source]};
 const lookups=[],writes=[];
 await page.route('**/api/shared/**',async route=>{
   const request=route.request(),url=new URL(request.url()),path=url.pathname.replace('/api/shared','');lookups.push(path);if(request.method()!=='GET')writes.push(path);
   const payload=path==='/record-work'?{work:[row]}:path==='/messages'?{conversation,messages:[message],conversation_id:cid}:
     path==='/conversations/'+cid+'/context'?{context:{anchor:source,revision:1,sources:[]}}:path==='/records/'+id?{record,versions:[record]}:
     path==='/runs/'+rid?{run:{id:rid,status:'complete',message_id:mid}}:path==='/messages/'+mid+'/inspection'?{message}:null;
   await route.fulfill({status:payload?200:404,json:payload||{error:'Unknown synthetic path'}});
 });
 state.records=[record];state.recordsRevision='layers';state.account.capabilities={conversation_context_management:true,conversation_contexts:true};
 await page.evaluate(value=>window.emitSyntheticState(value),state);
 const work=page.locator('[data-action=read-account-work]');await work.getByText('Synthetic Cedar',{exact:true}).waitFor();await work.click();
 const panel=page.locator('.discussion-inspection');await panel.getByRole('button',{name:/Attached transcript wording/}).click();
 await panel.getByText(source.quote,{exact:true}).waitFor();assert.doesNotMatch(await panel.innerText(),/Original caption wording/);
 await panel.getByRole('button',{name:'Back to discussion',exact:true}).click();
 await page.locator('[data-account-messages] [data-source-preview]').press('ArrowDown');
 const messageSource=page.locator('.source-preview-open[data-source-record="'+id+'"][data-source-version="'+source.version+'"]');
 assert.equal(await messageSource.getAttribute('aria-label'),'Derived transcript · version '+source.version);
 await messageSource.click();await panel.getByText(source.quote,{exact:true}).waitFor();
 assert.ok(lookups.includes('/conversations/'+cid+'/context'));assert.ok(!lookups.includes('/conversations/card-context'));assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);
 await panel.getByRole('button',{name:'Back to discussion',exact:true}).click();
 let retainedBytes;
 await page.route('**/api/client-drafts/assets/*',route=>{
   retainedBytes=route.request().postDataBuffer();return route.fulfill({json:{saved:true}});
 });
 const editor=page.getByRole('textbox',{name:'Message',exact:true});
 await editor.fill('Keep this draft under settings');
 await page.locator('.conversation-attachments summary').click();
 await page.locator('.conversation-media').getByLabel('Choose original files',{exact:true}).setInputFiles({name:'keep-me.bin',mimeType:'application/octet-stream',buffer:Buffer.from([1,3,255])});
 const original=page.getByText('keep-me.bin',{exact:true});await original.waitFor();
 await page.getByRole('button',{name:'More',exact:true}).click();await page.locator('#sidebar-more-assistant').click();
 const close=page.getByRole('dialog',{name:'Assistant settings'}).getByRole('button',{name:'Close dialog'});
 const onTop=await close.evaluate(button=>{
   const r=button.getBoundingClientRect();return button.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
 });
 assert.equal(onTop,true,'the modal close button receives the pointer above the card pane');
 await close.click();
 await original.waitFor();assert.equal(await editor.inputValue(),'Keep this draft under settings');
 await page.getByRole('button',{name:'Preview keep-me.bin'}).click();
 const download=page.waitForEvent('download');
 await page.getByRole('button',{name:'Download original',exact:true}).click();
 const file=await download,{readFile}=await import('node:fs/promises');
 assert.deepEqual(await readFile(await file.path()),Buffer.from([1,3,255]));assert.deepEqual(retainedBytes,Buffer.from([1,3,255]));assert.deepEqual(writes,[]);
});
