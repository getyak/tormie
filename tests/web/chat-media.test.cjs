'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {workspace}=require('./helpers/workspace.cjs');
const {chooseView}=require('./helpers/ui.cjs');
test('received media has one user photo, intentional audio playback and collapsed assistant sources',async t=>{
 const f=await workspace(t,{count:1,viewport:{width:900,height:960}});
 const photo={id:randomUUID(),mime_type:'image/png',filename:'Synthetic photo.png',url:'/api/v1/assets/'+randomUUID()};
 const audio={id:randomUUID(),mime_type:'audio/wav',filename:'Synthetic voice.wav',url:'/api/v1/assets/'+randomUUID()};
 const imageSource={record_id:f.records[0].id,version:1,purpose:'attachment',kind:'image',quote:'',assets:[photo]};
 const voiceSource={record_id:f.records[0].id,version:1,purpose:'attachment',kind:'audio',coordinate:'derived_transcript',quote:'Synthetic unreviewed speech.',assets:[audio]};
 f.messages.push({id:randomUUID(),role:'user',text:'Synthetic media',sources:[imageSource,voiceSource]});
 f.messages.push({id:randomUUID(),role:'assistant',text:'Synthetic response',sources:[imageSource,voiceSource]});
 await f.page.reload();await f.page.locator('.card-workspace').waitFor();await chooseView(f.page,'chat');
 assert.equal(await f.page.locator('.chat-original-image').count(),1);
 assert.equal(await f.page.locator('.chat-original audio').getAttribute('preload'),'none');
 assert.equal(await f.page.locator('.message.assistant [data-source-preview]').getAttribute('aria-expanded'),'false');
 await f.page.getByText('Transcript · unreviewed',{exact:true}).click();
 assert.match(await f.page.locator('.chat-original').nth(1).innerText(),/Synthetic unreviewed speech/);
});

test('peer arrival leaves an opened voice message attached and its transcript expanded',async t=>{
 const f=await workspace(t,{count:1,viewport:{width:1000,height:960}}),id=randomUUID();
 f.messages.push({id,role:'user',text:'Synthetic retained voice',sources:[{record_id:f.records[0].id,version:1,purpose:'attachment',kind:'audio',coordinate:'derived_transcript',quote:'Synthetic unreviewed speech.',assets:[{id:randomUUID(),mime_type:'audio/wav',filename:'Synthetic voice.wav'}]}]});
 await f.page.reload();await f.page.locator('.card-workspace').waitFor();await chooseView(f.page,'chat');await f.page.getByText('Transcript · unreviewed',{exact:true}).click();
 await f.page.evaluate(id=>{window.voiceRow=document.querySelector('[data-message-id="'+id+'"]');window.voiceAudio=voiceRow.querySelector('audio');window.voiceDetached=false;new MutationObserver(records=>{if(records.some(r=>[...r.removedNodes].some(n=>n===voiceRow||n.contains?.(voiceRow))))voiceDetached=true;}).observe(document.querySelector('#messageList'),{childList:true});},id);
 f.messages.push({id:randomUUID(),role:'user',text:'Synthetic peer arrival during playback',sources:[]});await f.page.getByText('Synthetic peer arrival during playback',{exact:true}).waitFor({timeout:6000});
 assert.deepEqual(await f.page.evaluate(id=>({sameAudio:document.querySelector('[data-message-id="'+id+'"] audio')===voiceAudio,detached:voiceDetached,transcriptOpen:document.querySelector('[data-message-id="'+id+'"] details').open}),id),{sameAudio:true,detached:false,transcriptOpen:true});
});
