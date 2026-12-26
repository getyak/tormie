import test from 'node:test';
import assert from 'node:assert/strict';
import {webkit} from 'playwright';
import {fixture} from './helpers/mac-surface.mjs';

const capabilities={desktop_application:true,conversation_context_management:true,focused_card_discussions:true,shared_agent_conversation:true,ai:true,voice:true,voice_jobs:true};

test('Mac discussion stays ready while recorded activity stalls, fails or arrives after switching notes',async t=>{
 const {page,state,errors}=await fixture(t,webkit,{signedIn:true,desktop:true,native:true,openCapture:false,capabilities,sync:({route,state})=>route.fulfill({json:state})});
 const ownerID='11111111-1111-4111-8111-111111111111';
 const aID=crypto.randomUUID(),bID=crypto.randomUUID();
 const recordA={id:aID,version:1,text:'Synthetic readiness note A',createdAt:'2026-12-01T00:00:00Z',synthetic:true,versions:[{version:1,text:'Synthetic readiness note A'}]};
 const recordB={id:bID,version:1,text:'Synthetic readiness note B',createdAt:'2026-12-01T01:00:00Z',synthetic:true,versions:[{version:1,text:'Synthetic readiness note B'}]};
 state.records.unshift(recordB,recordA);state.recordsRevision='readiness-1';
 const writes=[],postMessages=[];
 let releaseWork,requestedWork,workCalls=0;
 const held=new Promise(resolve=>releaseWork=resolve),started=new Promise(resolve=>requestedWork=resolve);
 t.after(()=>releaseWork());
 const conversations=new Map(),messages=new Map();
 const anchorFor=id=>({record_id:id,version:1,coordinate:'original_text',quote:state.records.find(row=>row.id===id).text});
 await page.route('**/api/shared/**',async route=>{
  const request=route.request(),url=new URL(request.url()),path=url.pathname.replace('/api/shared','');
  if(request.method()!=='GET')writes.push({method:request.method(),path});
  if(path==='/conversations/card-context'){
   const query=url.searchParams;
   return route.fulfill({json:{anchor:{record_id:query.get('record_id'),version:Number(query.get('version')),coordinate:query.get('coordinate')||'original_text'},
    conversation:null,context:null,latest_space_version:1,latest_configuration_key:'synthetic-key',discussion_status:'new',message_count:0}});
  }
  if(path==='/conversations')return route.fulfill({json:{conversations:[],note_work:[]}});
  if(path==='/conversation')return route.fulfill({json:{conversation:{id:crypto.randomUUID(),is_primary:true,agent_id:'tormie'}}});
  if(path==='/conversation-agents'||path==='/agents')return route.fulfill({json:{agents:[{id:'tormie',name:'Tormie',location:'cloud',status:'online'}]}});
  if(path==='/records')return route.fulfill({json:{records:state.records,tag_scope:null,next_cursor:null,sort_scope:'newest'}});
  if(path==='/record-work'){
   workCalls++;requestedWork();await held;
   return route.fulfill({status:503,json:{error:{code:'unavailable',message:'Synthetic activity unavailable'}}});
  }
  if(path==='/messages'&&request.method()==='POST'){
   const body=request.postDataJSON(),card=body.card_context,anchor=anchorFor(card.record_id);
   const existing=conversations.get(card.record_id);
   const conversation=existing||{id:crypto.randomUUID(),title:'Discuss note',kind:'card',agent_id:body.agent_id||'tormie',user_id:ownerID,anchor,context_revision:1};
   conversations.set(card.record_id,conversation);
   const message={id:body.id,conversation_id:conversation.id,user_id:ownerID,role:'user',text:body.text,created_at:'2026-12-01T02:00:00Z',sources:[anchor]};
   const run={id:crypto.randomUUID(),agent_id:conversation.agent_id,conversation_id:conversation.id,status:'complete',message_id:message.id};
   messages.set(conversation.id,[...(messages.get(conversation.id)||[]),message]);
   postMessages.push(body);
   return route.fulfill({json:{conversation,message,run,conversation_id:conversation.id}});
  }
  if(path==='/messages'&&request.method()==='GET'){
   const cid=url.searchParams.get('conversation_id'),conversation=conversations.get([...conversations.keys()].find(key=>conversations.get(key).id===cid));
   return route.fulfill({json:{conversation_id:cid,conversation,messages:messages.get(cid)||[],runs:[],conversation_title:conversation?.title||'Discuss note',context_revision:1}});
  }
  if(path.startsWith('/conversations/')&&path.endsWith('/context')){
   const cid=path.slice('/conversations/'.length,-'/context'.length),conversation=[...conversations.values()].find(row=>row.id===cid);
   return route.fulfill({json:{conversation,context:{anchor:conversation?.anchor,revision:1,sources:[]}}});
  }
  if(path.startsWith('/records/')){
   const id=decodeURIComponent(path.slice('/records/'.length)),row=state.records.find(item=>item.id===id);
   if(!row)return route.fulfill({status:404,json:{error:'No note'}});
   return route.fulfill({json:{record:row,versions:row.versions||[row],current:{version:row.version,coordinate:'original_text'}}});
  }
  return route.fulfill({status:404,json:{error:'Unknown synthetic path'}});
 });
 // Let the initial background draft read settle before the navigation.
 await page.waitForTimeout(150);
 await page.reload();
 await page.waitForTimeout(150);
 await started;
 assert.equal(workCalls,1);
 const openDiscuss=async id=>{
  await page.locator('[data-desktop-menu="'+id+'"]').click();
  await page.getByRole('menuitem',{name:'Discuss',exact:true}).click();
  const message=page.getByRole('textbox',{name:'Message',exact:true});
  await message.waitFor();
  await page.waitForFunction(()=>document.querySelector('.conversation-composer textarea')?.matches(':enabled'));
  return message;
 };
 const back=async()=>{
  await page.getByRole('button',{name:'Back to note',exact:true}).click();
  await page.locator('.card-discussion-pane').waitFor({state:'detached'});
 };
 let message=await openDiscuss(aID);
 assert.equal(workCalls,1,'opening Mac Discuss does not wait on another activity request');
 await message.fill('Mac reply while activity stalls');
 await page.getByRole('button',{name:'Send',exact:true}).click();
 await page.locator('[data-account-messages]').getByText('Mac reply while activity stalls',{exact:true}).waitFor();
 await page.waitForFunction(()=>document.querySelector('.conversation-composer textarea')?.value==='');
 assert.equal(postMessages.length,1);
 assert.equal(await page.locator('.discussion-toolbar').getByRole('button',{name:/Discussion reply|Note feedback|Try again/}).count(),0);
 const idleSend=page.getByRole('button',{name:'Send',exact:true});
 if(await idleSend.count())assert.equal(await idleSend.isDisabled(),true,'an empty composer cannot send a duplicate reply');
 assert.equal(postMessages.length,1);
 await back();
 message=await openDiscuss(bID);
 await message.fill('Mac draft on the second note');
 assert.equal(workCalls,1);
 releaseWork();
 await page.waitForTimeout(150);
 assert.equal(await message.inputValue(),'Mac draft on the second note');
 assert.equal(await page.locator('.discussion-toolbar').getByRole('button',{name:/Discussion reply|Note feedback|Try again/}).count(),0);
 assert.equal(await page.locator('.discussion-workspace > [role=status]').innerText(),'');
 assert.equal(postMessages.length,1);
 assert.deepEqual(writes.filter(item=>item.path==='/messages'),[{method:'POST',path:'/messages'}]);
 assert.deepEqual(errors,[]);
});
