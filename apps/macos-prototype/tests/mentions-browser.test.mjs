import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, mkdir} from 'node:fs/promises';
import {extname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';

async function fixture(page,{records=false,many=false}={}) {
 const account={status:'local_archive',generation:1,workspaceKey:'synthetic:mentions'},requests=[],errors=[],preferenceRequests=[],invitations=[],flags={failPreferenceOnce:false};
 const agents=[
  {id:'tormie',name:'Tormie',kind:'tormie',description:'A little perspective, grounded in your own words.',enabled:true,revision:1,accountSetup:{status:'ready'},tags:[]},
  {id:'pi-reading',name:'Pi',kind:'pi',description:'Read closely. Find the connections worth keeping.',enabled:true,revision:1,tags:[]},
  {id:'research',name:'Research companion with a deliberately long name',kind:'pi',description:'Compare sources and keep disagreements visible.',enabled:false,revision:1,tags:[]}
 ];
 if(many)for(let index=0;index<9;index++)agents.push({id:'extra-'+index,name:'Companion '+index,kind:'pi',enabled:true,revision:1,tags:[]});
 const state={account,workspaceKey:account.workspaceKey,preferences:{replyLanguage:'auto'},recordsRevision:'synthetic',recordsTotal:records?2:0,records:records?[
  {id:'note-1',text:'A quieter place to think.\n\nKeep the original thought, then invite another perspective.\n#product',version:1,createdAt:'2026-11-10T02:10:00Z',synthetic:true},
  {id:'note-2',text:'Good tools make room for the work.\n\nLess interface. More attention.',version:1,createdAt:'2026-11-10T01:00:00Z',synthetic:true}
 ]:[],threads:records?[{id:'thread-1',recordId:'note-1',recordVersion:1,agentId:'pi-reading',agentRevision:1,messages:[{id:'message-1',runId:'run-1',role:'assistant',text:'Start with the thought you want to keep. The Agent can help you return to it from another angle.',at:'2026-11-10T02:11:00Z'}]}]:[],runs:records?[{id:'run-1',recordId:'note-1',recordVersion:1,threadId:'thread-1',agentId:'pi-reading',agentRevision:1,status:'completed',finishedAt:'2026-11-10T02:11:00Z',activity:[],artifacts:[]}]:[],host:{connected:true,checking:false},harnesses:[],library:{skills:[],connections:[]},agents};
 page.setDefaultTimeout(7000);page.on('pageerror',error=>errors.push(error.message));
 await page.route('http://localhost:57961/**',async route=>{
  const url=new URL(route.request().url()),path=url.pathname;
  if(path==='/api/account/status')return route.fulfill({json:{account}});
  if(path==='/api/state')return route.fulfill({json:state});
  if(path==='/api/preferences'){
   const input=route.request().postDataJSON();preferenceRequests.push({method:route.request().method(),...input});
   if(flags.failPreferenceOnce){flags.failPreferenceOnce=false;return route.fulfill({status:503,json:{error:'Could not save. Try choosing the language again.'}});}
   state.preferences={replyLanguage:input.replyLanguage};return route.fulfill({json:state});
  }
  if(path==='/api/records/note-1/invite'){
   const input=route.request().postDataJSON();invitations.push(input);
   state.runs.push({id:'direct-run',agentId:input.agentId,agentRevision:1,threadId:'direct-thread',recordId:'note-1',recordVersion:1,status:'queued',activity:[],artifacts:[],replyLanguage:state.preferences.replyLanguage});
   state.threads.push({id:'direct-thread',agentId:input.agentId,agentRevision:1,recordId:'note-1',recordVersion:1,originalText:state.records[0].text,messages:[...Array.from({length:12},(_,i)=>({id:'earlier-'+i,role:'user',text:'An earlier synthetic question, retained as context in this long discussion.',at:'2026-11-10T02:11:00Z'})),{id:'pending-reply',runId:'direct-run',role:'assistant',text:'',at:'2026-11-10T02:12:00Z'}]});
   return route.fulfill({json:{state,threadId:'direct-thread',runId:'direct-run'}});
  }
  if(path==='/api/events')return route.fulfill({status:200,contentType:'text/event-stream',body:': synthetic\n\n'});
  if(path==='/api/records'){const payload=route.request().postDataJSON();requests.push(payload);return route.fulfill({json:{recordId:'synthetic-new',record:{id:'synthetic-new',version:1,text:payload.text}}});}
  if(path==='/api/records/view')return route.fulfill({json:{revision:'synthetic',records:state.records,earlier:[],nextOffset:null}});
  let file;
  if(path.startsWith('/vendor/vditor/'))file=new URL('../../../node_modules/vditor/'+path.slice('/vendor/vditor/'.length),import.meta.url);
  else if(path.startsWith('/vendor/markdown-it/'))file=new URL('../../../node_modules/markdown-it/'+path.slice('/vendor/markdown-it/'.length),import.meta.url);
  else if(path.endsWith('.png'))file=new URL('../../../design/assets/tormie/'+path.slice(1),import.meta.url);
  else {
      file=new URL('../web/'+(path==='/'?'index.html':path.slice(1)),import.meta.url);
      if(/^\/[a-z0-9-]+\.(?:mjs|css)$/.test(path)) {
        try {await readFile(file);} catch {file=new URL('../../web/'+path.slice(1),import.meta.url);}
      }
    }
  try {const body=await readFile(file),extension=extname(fileURLToPath(file));return route.fulfill({contentType:extension==='.mjs'||extension==='.js'?'text/javascript':extension==='.css'?'text/css':extension==='.png'?'image/png':'text/html',body});}
  catch{return route.fulfill({status:404,body:'Synthetic fixture asset unavailable'});}
 });
 await page.goto('http://localhost:57961/');await page.getByRole('textbox',{name:'New record',exact:true}).waitFor();
 return {state,requests,errors,preferenceRequests,invitations,flags};
}

async function screenshot(page,name) {
 const directory=process.env.TORMIE_PICKER_EVIDENCE;if(!directory)return;
 await mkdir(directory,{recursive:true});await page.screenshot({path:directory+'/'+name+'.png',animations:'disabled'});
}

// All URLs are intercepted. Only synthetic state is used; no service, account,
// provider or model request participates in this editor proof.
test('real Vditor authors explicit mentions with exact ranges and deliberate independent routing',async()=>{
 const browser=await chromium.launch({headless:true});
 try {
  const page=await browser.newPage({viewport:{width:1280,height:900}}),errors=[],requests=[];page.setDefaultTimeout(7000);
  page.on('pageerror',error=>errors.push(error.message));
  const account={status:'local_archive',generation:1,workspaceKey:'synthetic:mentions'};
  const state={account,workspaceKey:account.workspaceKey,recordsRevision:'synthetic',recordsTotal:0,records:[],threads:[],runs:[],host:{connected:true,checking:false},harnesses:[],library:{skills:[],connections:[]},agents:[{id:'tormie',name:'Tormie',kind:'tormie',enabled:true,revision:1,accountSetup:{status:'ready'},tags:[]},{id:'pi-reading',name:'Pi',kind:'pi',enabled:true,revision:1,tags:[]}]};
  await page.route('http://localhost:57961/**',async route=>{
   const url=new URL(route.request().url()),path=url.pathname;
   if(path==='/api/account/status')return route.fulfill({json:{account}});
   if(path==='/api/state')return route.fulfill({json:state});
   if(path==='/api/events')return route.fulfill({status:200,contentType:'text/event-stream',body:': synthetic\n\n'});
   if(path==='/api/records'){const payload=route.request().postDataJSON();requests.push(payload);return route.fulfill({json:{recordId:'synthetic-new',record:{id:'synthetic-new',version:1,text:payload.text}}});}
   if(path==='/api/records/view')return route.fulfill({json:{revision:'synthetic',records:[],earlier:[],nextOffset:null}});
   if(path.endsWith('.png'))return route.fulfill({status:204});
   let file;
   if(path.startsWith('/vendor/vditor/'))file=new URL('../../../node_modules/vditor/'+path.slice('/vendor/vditor/'.length),import.meta.url);
   else if(path.startsWith('/vendor/markdown-it/'))file=new URL('../../../node_modules/markdown-it/'+path.slice('/vendor/markdown-it/'.length),import.meta.url);
   else {
      file=new URL('../web/'+(path==='/'?'index.html':path.slice(1)),import.meta.url);
      if(/^\/[a-z0-9-]+\.(?:mjs|css)$/.test(path)) {
        try {await readFile(file);} catch {file=new URL('../../web/'+path.slice(1),import.meta.url);}
      }
    }
   try {const body=await readFile(file),extension=extname(fileURLToPath(file));return route.fulfill({contentType:extension==='.mjs'||extension==='.js'?'text/javascript':extension==='.css'?'text/css':'text/html',body});}
   catch{return route.fulfill({status:404,body:'Synthetic fixture asset unavailable'});}
  });
  await page.goto('http://localhost:57961/');
  const editor=page.getByRole('textbox',{name:'New record',exact:true});await editor.waitFor();
  assert.equal(await page.locator('#capture-recipient').count(), 0); // Saving starts without Agent selection.
  await editor.pressSequentially('@Tor');
  const tormie=page.locator('.mention-option[data-id="tormie"]');await tormie.waitFor();await tormie.click();
  await editor.pressSequentially('Read this synthetic note.');
  assert.equal(requests.length,0);
  // Pending is disabled too; wait until the completed empty composer is idle.
  await page.locator('[data-action="save-record"]').click();await page.waitForFunction(()=>{const button=document.querySelector('[data-action="save-record"]');return button?.disabled&&button.getAttribute('aria-busy')!=='true';});
  assert.equal(requests.length,1);assert.equal(requests[0].recipient_agent_ids[0],'tormie',JSON.stringify(requests));assert.deepEqual(requests[0].mentions[0].range_utf16,[0,7]);assert.match(requests[0].text,/^@Tormie Read this synthetic note\./);
  // A saved recipient remains visible, while selecting a new first mention
  // deliberately replaces that persisted recipient.
  await editor.pressSequentially('@Pi');await page.locator('.mention-option[data-id="pi-reading"]').click();
  await editor.pressSequentially('Compare ');await editor.pressSequentially('@Tor');await page.locator('.mention-option[data-id="tormie"]').click();
  await page.locator('[data-action="save-record"]').click();assert.equal(requests.length,1);
  await page.locator('[data-action="ask-separately"]').click();await page.locator('[data-action="save-record"]').click();
  await page.waitForFunction(()=>{const button=document.querySelector('[data-action="save-record"]');return button?.disabled&&button.getAttribute('aria-busy')!=='true';});
  assert.equal(requests.length,2);assert.equal(requests[1].dispatch_mode,'separate');assert.deepEqual(requests[1].recipient_agent_ids,['pi-reading','tormie']);
  assert.deepEqual(errors,[]);
 } finally {await browser.close();}
});

test('Settings separates interface and reply language, recovers a failed save, and Agent choice starts analysis without another dialog',async()=>{
 const browser=await chromium.launch({headless:true});
 try {
  const page=await browser.newPage({viewport:{width:1200,height:820}}),f=await fixture(page,{records:true});
  await page.getByRole('button',{name:'Open Settings',exact:true}).click();
  assert.equal(await page.getByLabel('Interface language').isDisabled(),true);
  assert.equal(await page.getByLabel('Interface language').inputValue(),'English');
  const language=page.getByLabel('Agent reply language');await language.selectOption('zh-Hans');
  await page.locator('.settings-save-state').getByText('Saved',{exact:true}).waitFor();
  assert.deepEqual(f.preferenceRequests,[{method:'PATCH',replyLanguage:'zh-Hans'}]);assert.equal(f.invitations.length,0);
  await screenshot(page,'reply-language-settings');
  f.flags.failPreferenceOnce=true;await language.selectOption('en');await page.getByRole('alert').getByText(/Could not save/).waitFor();
  assert.equal(await language.inputValue(),'zh-Hans');assert.equal(await language.isDisabled(),false);
  await language.selectOption('en');await page.locator('.settings-save-state').getByText('Saved',{exact:true}).waitFor();
  await page.reload();await page.getByRole('button',{name:'Open Settings',exact:true}).click();assert.equal(await language.inputValue(),'en');
  await page.keyboard.press('Escape');
  const card=page.locator('[data-record="note-1"]');
  await card.hover();
  await card.getByRole('button',{name:'Discuss with AI',exact:true}).click();
  await page.locator('#discussion-actions').click();await page.getByRole('button',{name:'Invite another',exact:true}).click();
  await page.locator('[data-action="invite-agent"][data-id="tormie"]').click();
  await page.locator('.reply-state').waitFor();assert.equal(f.invitations.length,1);assert.equal(f.invitations[0].expectedVersion,1);
  assert.equal(await page.locator('#tormie-request').count(),0);assert.equal(await page.getByText('Your request',{exact:true}).count(),0);
  assert.match(await page.locator('.reply-state').innerText(),/Queued|Connecting|Working/);
  assert.doesNotMatch(await page.locator('.conversation').innerText(),/has this record|reply will appear/);
  const pane=await page.locator('.conversation').boundingBox(),latest=await page.locator('.conversation .message').last().boundingBox();
  assert.ok(latest.y>=pane.y&&latest.y+latest.height<=pane.y+pane.height,'Selecting an Agent must reveal its latest analysis in a long discussion');
  await screenshot(page,'direct-tormie-analysis');assert.deepEqual(f.errors,[]);
 } finally {await browser.close();}
});

test('source-mode switching preserves exact spacing and every owned contact remains reachable',async()=>{
 const browser=await chromium.launch({headless:true});
 try {
  const page=await browser.newPage({viewport:{width:820,height:700}}),{requests,errors}=await fixture(page,{many:true});
  await page.locator('[data-action="toggle-source"]').click();
  const source=page.getByRole('textbox',{name:'New record Markdown source',exact:true});
  await source.pressSequentially('@Pi');await page.locator('.mention-option[data-id="pi-reading"]').click();
  const original=await source.inputValue()+'\t  Read **one** thing.\n\nLiteral @Pi stays.';await source.fill(original);
  await page.locator('#capture-routing [data-action="choose-recipient"]').click();
  assert.equal(await page.locator('.mention-option').count(),12);
  await page.locator('.mention-option[data-id="tormie"]').click();
  const start=original.indexOf('@Pi'),expected=original.slice(0,start)+'@Tormie'+original.slice(start+3);
  assert.equal(await source.inputValue(),expected);
  await page.locator('[data-action="save-record"]').click();await page.waitForFunction(()=>{const button=document.querySelector('[data-action="save-record"]');return button?.disabled&&button.getAttribute('aria-busy')!=='true';});
  assert.equal(requests[0].text,expected);assert.deepEqual(requests[0].mentions[0].range_utf16,[start,start+7]);
  await page.locator('[data-action="toggle-quick"]').click();
  for(const [width,height] of [[420,340],[380,280]]) {
   await page.setViewportSize({width,height});await page.locator('#capture-routing [data-action="choose-recipient"]').click();
   const bounds=await page.locator('#capture-mention-picker .mention-picker').boundingBox();
   const titlebar=await page.locator('.topbar').boundingBox();
   assert.ok(bounds.x>=0&&bounds.x+bounds.width<=width&&bounds.y>=titlebar.y+titlebar.height&&bounds.y+bounds.height<=height,JSON.stringify({width,height,bounds,titlebar}));
   await screenshot(page,'agent-quick-note-'+width);
   await source.press('Escape');
   const save=await page.locator('[data-action="save-record"]').boundingBox();assert.ok(save.y>=0&&save.y+save.height<=height);
  }
  assert.deepEqual(errors,[]);
 } finally {await browser.close();}
});

test('recipient pills switch exact rich Markdown without touching repeated literals, and retain compact keyboard access',async()=>{
 const browser=await chromium.launch({headless:true});
 try {
  const page=await browser.newPage({viewport:{width:1200,height:820}}),{requests,errors}=await fixture(page,{records:true});
  const editor=page.getByRole('textbox',{name:'New record',exact:true});
  assert.equal(await page.locator('#capture-recipient').count(), 0); // Saving starts without Agent selection.
  await editor.pressSequentially('A thought for ');await editor.pressSequentially('@Pi');await page.locator('.mention-option[data-id="pi-reading"]').click();
  await editor.pressSequentially('Keep the original. Literal @Pi stays.');
  const pill=page.locator('#capture-routing [data-action="choose-recipient"]');
  await pill.click();await screenshot(page,'agent-picker-refined');
  await page.locator('.mention-option[data-id="tormie"]').click();
  assert.match(await editor.innerText(),/A thought for @Tormie Keep the original\. Literal @Pi stays\./);
  assert.equal(await page.locator('#capture-routing .mention-recipient-name').innerText(),'Tormie');
  assert.equal(await pill.getAttribute('data-id'),'tormie');
  assert.equal(requests.length,0);
  await screenshot(page,'agent-selected-refined');
  assert.equal(await pill.getAttribute('data-id'),'tormie');
  // Undo is still an editor action; body formatting and original whitespace are
  // not reconstructed through setValue when the selected token changes.
  await page.locator('[data-action="save-record"]').click();await page.waitForFunction(()=>{const button=document.querySelector('[data-action="save-record"]');return button?.disabled&&button.getAttribute('aria-busy')!=='true';});
  assert.equal(requests.length,1);assert.match(requests[0].text,/Literal @Pi stays/);assert.deepEqual(requests[0].recipient_agent_ids,['tormie']);
  assert.deepEqual(requests[0].mentions[0].range_utf16,[14,21]);
  // Persisted recipient has no authored token: switching leaves the draft intact.
  await editor.pressSequentially('**A small next step.**');
  await pill.click();await editor.press('ArrowDown');await editor.press('Enter');
  assert.equal(await page.locator('#capture-routing .mention-recipient-name').innerText(),'Pi');
  await page.locator('[data-action="save-record"]').click();await page.waitForFunction(()=>{const button=document.querySelector('[data-action="save-record"]');return button?.disabled&&button.getAttribute('aria-busy')!=='true';});
  assert.equal(requests.length,2);assert.equal(requests[1].text.trim(),'**A small next step.**');assert.deepEqual(requests[1].mentions,[]);
  await page.locator('[data-action="show-discussion"]').click();
  const reply=page.locator('#reply');await reply.fill('What is one useful next step?');
  const replyPill=page.locator('#reply-routing [data-action="choose-recipient"]');await replyPill.click();
  await page.locator('.mention-option[data-id="tormie"]').click();
  assert.equal(await reply.inputValue(),'What is one useful next step?');
  assert.equal(await page.locator('#reply-routing .mention-source').count(),0);
  assert.equal(await page.locator('.discussion-source b').innerText(),'v1');
  await screenshot(page,'agent-reply-selected-refined');
  for(const width of [420,380]) {
   await page.setViewportSize({width,height:620});await replyPill.click();
   const bounds=await page.locator('#reply-mention-picker .mention-picker').boundingBox();
   assert.ok(bounds.x>=0&&bounds.x+bounds.width<=width&&bounds.y>=0&&bounds.y+bounds.height<=620,JSON.stringify({width,bounds}));
   await screenshot(page,'agent-picker-compact-'+width);
   await reply.press('Escape');assert.equal(await page.locator('.mention-picker').count(),0);
   const send=await page.locator('[data-action="send-reply"]').boundingBox();assert.ok(send.x>=0&&send.x+send.width<=width);
   assert.equal(await reply.inputValue(),'What is one useful next step?');
  }
  await page.locator('#reply-routing [data-action="remove-mention"]').click();
  assert.equal(await reply.inputValue(),'What is one useful next step?');assert.equal(await page.locator('[data-action="send-reply"]').isDisabled(),true);
  assert.deepEqual(errors,[]);
 } finally {await browser.close();}
});
