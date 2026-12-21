import test from 'node:test';
import assert from 'node:assert/strict';
import {webkit} from 'playwright';
import {fixture} from './helpers/mac-surface.mjs';

const recordID='recovery-note';
const capabilities={desktop_application:true,conversation_context_management:true,focused_card_discussions:true,shared_agent_conversation:true,ai:true,voice:true,voice_jobs:true};

test('Mac card discussion offers an earlier-version draft after the note is revised',async t=>{
 const {page,state,errors}=await fixture(t,webkit,{signedIn:true,desktop:true,native:true,openCapture:false,capabilities});
 const record={id:recordID,version:1,text:'Synthetic original wording',createdAt:'2026-11-10T00:00:00Z',synthetic:true,versions:[{version:1,text:'Synthetic original wording'}]};
 state.records.unshift(record);state.recordsRevision='recovery-1';
 const writes=[];
 await page.route('**/api/shared/**',async route=>{
   const request=route.request(),url=new URL(request.url()),path=url.pathname.replace('/api/shared','');
   if(request.method()!=='GET')writes.push({method:request.method(),path});
   if(path==='/conversations/card-context'){
     const query=url.searchParams;
     return route.fulfill({json:{anchor:{record_id:query.get('record_id'),version:Number(query.get('version')),coordinate:query.get('coordinate')||'original_text'},
       conversation:null,context:null,latest_space_version:1,latest_configuration_key:'synthetic-key',discussion_status:'new',message_count:0}});
   }
   if(path==='/conversations')return route.fulfill({json:{conversations:[],note_work:[]}});
   if(path==='/conversation')return route.fulfill({json:{conversation:{id:'11111111-1111-4111-8111-111111111111',is_primary:true,agent_id:'tormie'}}});
   if(path==='/conversation-agents'||path==='/agents')return route.fulfill({json:{agents:[{id:'tormie',name:'Tormie',location:'cloud',status:'online'}]}});
   if(path==='/record-work')return route.fulfill({json:{work:[]}});
   if(path.startsWith('/records/')){
     const id=decodeURIComponent(path.slice('/records/'.length)),row=state.records.find(item=>item.id===id);
     if(!row)return route.fulfill({status:404,json:{error:'No note'}});
     return route.fulfill({json:{record:row,versions:row.versions||[row],current:{version:row.version,coordinate:'original_text'}}});
   }
   return route.fulfill({status:404,json:{error:'Unknown synthetic path'}});
 });
 const assets=new Map();
 await page.route('**/api/client-drafts/assets/*',async route=>{
   const request=route.request(),id=decodeURIComponent(new URL(request.url()).pathname.split('/').pop());
   if(request.method()==='PUT'){assets.set(id,Buffer.from([31,32,33]));return route.fulfill({json:{saved:true}});}
   const bytes=assets.get(id);
   return bytes?route.fulfill({body:bytes,contentType:'application/octet-stream'}):route.fulfill({status:404,json:{error:'No original'}});
 });
 // Let the initial background draft read settle before the navigation.
 await page.waitForTimeout(150);
 await page.reload();
 await page.waitForTimeout(150);
 const openDiscuss=async()=>{
   await page.locator('[data-desktop-menu="'+recordID+'"]').click();
   await page.getByRole('menuitem',{name:'Discuss',exact:true}).click();
   const message=page.getByRole('textbox',{name:'Message',exact:true});
   await message.waitFor();
   await page.waitForFunction(()=>document.querySelector('.conversation-composer textarea')?.matches(':enabled'));
   return message;
 };
 let message=await openDiscuss();
 const pane=page.locator('.card-discussion-pane');
 await message.fill('Mac draft from version one');
 await pane.locator('summary[aria-label="Attachments"]').click();
 await pane.locator('.conversation-media input[type=file]').first().setInputFiles({name:'mac-original.bin',mimeType:'application/octet-stream',buffer:Buffer.from([31,32,33])});
 await pane.locator('.conversation-media').getByText('mac-original.bin',{exact:true}).waitFor();
 await page.getByRole('button',{name:'Back to note',exact:true}).click();
 await page.locator('.card-discussion-pane').waitFor({state:'detached'});
 record.versions.push({version:1,text:record.text});record.version=20;record.text='Synthetic revised wording';state.recordsRevision='recovery-20';
 await page.waitForTimeout(150);
 await page.reload();
 await page.waitForTimeout(150);
 const reads=new Set();
 page.on('request',request=>{
   const url=new URL(request.url());
   if(request.method()==='GET'&&url.pathname==='/api/client-drafts'&&url.searchParams.get('key')?.includes(':card:'))
     reads.add(url.searchParams.get('key'));
 });
 message=await openDiscuss();
 const notice=page.locator('[data-draft-recovery]');
 await notice.getByText('An unsent draft from version 1 is kept on this device.',{exact:true}).waitFor();
 assert.ok(reads.size<10,'Opening v20 should skip missing draft keys, got '+reads.size);
 assert.equal(await message.inputValue(),'');
 await message.fill('Mac draft from version twenty');
 await notice.getByRole('button',{name:'Open version 1 draft',exact:true}).click();
 await page.waitForFunction(()=>document.querySelector('.conversation-composer textarea')?.value==='Mac draft from version one');
 await pane.locator('.conversation-media').getByText('mac-original.bin',{exact:true}).waitFor();
 assert.deepEqual(writes,[]);
 await page.getByRole('button',{name:'Back to note',exact:true}).click();
 await page.locator('.card-discussion-pane').waitFor({state:'detached'});
 message=await openDiscuss();
 assert.equal(await message.inputValue(),'Mac draft from version twenty');
 assert.equal(await page.locator('.card-discussion-pane .conversation-media').getByText('mac-original.bin',{exact:true}).count(),0);
 assert.deepEqual(writes,[]);
 assert.deepEqual(errors,[]);
});
