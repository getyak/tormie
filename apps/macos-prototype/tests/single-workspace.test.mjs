import assert from 'node:assert/strict';
import {test} from 'node:test';
import {chromium,webkit} from 'playwright';
import {fixture} from './helpers/mac-surface.mjs';
import {connectionPresets} from '../../../server/connection-catalog.mjs';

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

test('Ask Tormie and Chat share the main draft, saved turn order and Mac responders', async t => {
 const caps={desktop_application:true,conversation_context_management:true,shared_agent_conversation:true,
  remote_agent_chat:true,remote_note_research_scope:true,note_research_scope:true,conversation_run_retry:true,ai:true};
 const engine=process.env.TORMIE_TEST_BROWSER==='webkit'?webkit:chromium;
 const {page,mutations}=await fixture(t,engine,{signedIn:true,native:true,desktop:true,openCapture:false,capabilities:caps});
 const id='30000000-0000-4000-8000-000000000001';
 const agents=[
  {id:'tormie',name:'Tormie',location:'cloud',status:'available'},
  {id:'20000000-0000-4000-8000-000000000001',name:'Pi',kind:'pi',location:'mac',status:'online'},
  {id:'20000000-0000-4000-8000-000000000002',name:'Codex',kind:'codex',location:'mac',status:'online'},
 ];
 const conversation={id,title:'With Tormie',agent_id:'tormie',kind:'primary',is_primary:true};
 const created_at='2026-11-10T00:00:00.000Z';
 const first={id:'50000000-0000-4000-8000-000000000001',conversation_id:id,role:'user',text:'Earlier saved question',created_at};
 const oldRun={id:'60000000-0000-4000-8000-000000000001',kind:'conversation',status:'failed',agent_id:'tormie',conversation_id:id,trigger_message_id:first.id,tool_requests:[]};
 const messages=[first],runs=[oldRun],sent=[];
 await page.route('**/api/shared/**',async route=>{
  const request=route.request(),path=new URL(request.url()).pathname.replace('/api/shared','');
  if(path==='/config')return route.fulfill({json:{capabilities:caps}});
  if(path==='/conversation-agents')return route.fulfill({json:{agents}});
  if(path==='/conversation')return route.fulfill({json:{conversation}});
  if(path===`/conversations/${id}/context`)return route.fulfill({json:{context:{revision:1,sources:[]}}});
  if(path==='/messages'&&request.method()==='GET')return route.fulfill({json:{conversation,conversation_id:id,messages,runs}});
  if(path==='/messages'&&request.method()==='POST'){
   const body=request.postDataJSON();
   sent.push(body);
   const message={id:body.id,conversation_id:id,role:'user',text:body.text,created_at};
   const response={id:`70000000-0000-4000-8000-00000000000${sent.length}`,conversation_id:id,role:'assistant',
    text:`Synthetic reply from ${agents.find(agent=>agent.id===body.agent_id).name}`,agent_id:body.agent_id,created_at};
   messages.push(message,response);
   const run={id:`80000000-0000-4000-8000-00000000000${sent.length}`,kind:'conversation',status:'complete',
    agent_id:body.agent_id,conversation_id:id,trigger_message_id:message.id,message_id:response.id,tool_requests:[]};
   runs.unshift(run);
   return route.fulfill({json:{conversation,message,run:{...run,status:'pending'}}});
  }
  const run=runs.find(item=>path==='/runs/'+item.id);
  if(run)return route.fulfill({json:{run}});
  return route.fallback();
 });

 assert.equal(await page.getByText('Your agents',{exact:true}).isVisible(),false);
 const writing=page.getByRole('button',{name:'Ask Tormie',exact:true});
 await writing.click();
 await page.getByText(first.text,{exact:true}).waitFor();
 const input=page.getByRole('textbox',{name:'Message',exact:true});
 const responder=page.getByRole('button',{name:/^Choose Agent,/});
 const choose=async agent=>{
  await responder.click();
  await page.locator('.asw-row').filter({has:page.getByText(agent.name,{exact:true})}).click();
  await page.getByRole('button',{name:'Choose Agent, '+agent.name+' ·'}).waitFor();
 };
 await input.fill('Synthetic main question');
 await page.getByRole('button',{name:'Send',exact:true}).click();
 await page.getByText('Synthetic reply from Tormie',{exact:true}).waitFor();
 assert.equal(sent.length,1);
 assert.equal(sent[0].conversation_id,id);
 assert.equal(sent[0].note_research_scope,undefined);
 await choose(agents[1]);

 await input.fill('Draft kept while expanding Chat.');
 await page.locator('#sidebar-nav-conversation').click();
 await page.locator('dialog.web-conversations-page[open]').waitFor();
 await input.and(page.locator(':enabled')).waitFor();
 await input.evaluate(node=>{window.originalComposer=node;});
 assert.equal(await input.inputValue(),'Draft kept while expanding Chat.');
 assert.equal(await responder.textContent(),agents[1].name);
 await choose(agents[2]);
 await page.getByRole('button',{name:'Send',exact:true}).click();
 await page.getByText('Synthetic reply from Codex',{exact:true}).waitFor();

 await choose(agents[0]);
 await input.fill('One last turn on the same conversation.');
 await page.getByRole('button',{name:'Send',exact:true}).click();
  await page.getByText('Synthetic reply from Tormie',{exact:true}).nth(1).waitFor();
  assert.deepEqual(sent.map(body=>[body.conversation_id,body.agent_id]),[[id,'tormie'],[id,agents[2].id],[id,'tormie']]);
 assert.equal(mutations.some(path=>/^\/api\/agents\/[^/]+\/chat$/.test(path)),false);
 const firstRow=page.locator(`[data-message-id="${first.id}"]`);
 assert.match(await firstRow.evaluate(row=>row.nextElementSibling.textContent),/Reply interrupted/);

 await input.fill('Draft retained from Agent settings.');
 await page.getByRole('button',{name:'Tormie · Agent settings',exact:true}).click();
 const inspector=page.locator('.mac-agent-inspector');
 await inspector.getByRole('button',{name:'Back to Chat',exact:true}).click();
 assert.equal(await input.evaluate(node=>node===window.originalComposer),true);
 assert.equal(await input.inputValue(),'Draft retained from Agent settings.');

 await page.getByText('More',{exact:true}).click();
 await page.getByRole('menuitem',{name:'Agents',exact:true}).click();
 await page.getByRole('button',{name:'Configure Mac Agents',exact:true}).click();
 await page.locator('.agent-contact[data-id="one"]').click();
 await page.getByRole('button',{name:'Open Chat',exact:true}).click();
  await page.getByText('Synthetic reply from Tormie',{exact:true}).nth(1).waitFor();
 assert.equal(await responder.textContent(),'Tormie');
 assert.equal(mutations.some(path=>/^\/api\/agents\/[^/]+\/chat$/.test(path)),false);
});

test('Mac sidebar and Agent settings open the same Plugins page with reviewed access for the selected Agent', async t => {
 const engine=process.env.TORMIE_TEST_BROWSER==='webkit'?webkit:chromium;
 const capabilities={desktop_application:true,shared_agent_conversation:true,unified_capabilities:true,ai:true};
 const {page,errors}=await fixture(t,engine,{signedIn:true,native:true,desktop:true,openCapture:false,capabilities});
 const macID='20000000-0000-4000-8000-000000000001';
 const agents=[
  {id:'tormie',name:'Tormie',location:'cloud',status:'available'},
  {id:macID,name:'Synthetic Codex',kind:'codex',location:'mac',status:'online',host_name:'Test Mac'},
 ];
 const empty={connections:[],skills:[],links:[]};
 const catalog={agents,skills:[],links:[],connections:[
  {id:'tormie-cards',name:'Tormie notes',status:'connected',tools:[
   {name:'tormie_notes_read',schemaHash:'synthetic-read',description:'Read a synthetic note'},
  ]},
  {id:'account-conversations',name:'Account conversations',status:'connected',tools:[]},
  {id:'synthetic-context7',name:'Context7 Docs',status:'connected',tools:[]},
  {id:'71c4a738-6df7-4c2a-8efb-dcb195d24cd1',name:'Linear',status:'connecting',tools:[]},
  {id:'69bc3a0b-7d12-42cb-8829-59c242901c80',name:'Linear',status:'authorization_required',tools:[]},
  {id:'synthetic-old-source',name:'Previous synthetic source',status:'disconnected',tools:[]},
 ]};
 const reads=[],writes=[];
 const reply=(route,json)=>route.fulfill({json});
 await page.route('**/api/shared/**',async route=>{
  const request=route.request(),method=request.method(),path=new URL(request.url()).pathname.replace('/api/shared','');
  if(path==='/conversation-agents')return reply(route,{agents});
  if(path==='/connection-catalog')return reply(route,{presets:connectionPresets({accountLibrary:true,gmailAvailable:true})});
  if(path==='/connection-presets')return reply(route,{presets:[]});
  if(path==='/connections'&&method==='GET')return reply(route,{connections:[
   {id:'synthetic-context7',preset_id:'context7-public',status:'connected',grants:[]},
   {id:'71c4a738-6df7-4c2a-8efb-dcb195d24cd1',preset_id:'linear',status:'connecting'},
   {id:'69bc3a0b-7d12-42cb-8829-59c242901c80',preset_id:'linear',status:'authorization_required'},
  ]});
  if(path==='/link-import/preview'&&method==='POST')return reply(route,{preview:{
   kind:'reference',label:'Synthetic reference',url:'https://example.invalid/skill',
  }});
  if(path==='/capability-library')return reply(route,{library:catalog});
  if(path==='/workspace-setup')return reply(route,{revision:1,setup:empty});
  if(path===`/agents/${macID}/capabilities`){
   if(method==='PATCH'){
    writes.push({path,body:request.postDataJSON()});
    return reply(route,{revision:4,mode:'custom',setup:writes.at(-1).body.setup});
   }
   reads.push(path);
   return reply(route,{revision:3,mode:'custom',setup:empty});
  }
  if(path.endsWith('/space')){
   const agent=agents.find(item=>path.includes('/'+item.id+'/'));
   if(agent)return reply(route,{space:{version:1,prompt:'',soul:'',profile:{name:agent.name,pose:'idle'},memory:[],skills:[],links:[]},
    runtime:{location:agent.location,configured:true,provider:agent.kind||'cloud',...(agent.location==='mac'?{model:'Synthetic model',editable_fields:['profile.name','prompt']}:{})}});
  }
  if(path==='/connections'&&method==='POST'){
   writes.push({path,body:request.postDataJSON()});
   const connection={id:'synthetic-mcp',name:'Synthetic library',location:'remote',status:'connected',tools:[{name:'lookup',description:'Look up a synthetic record',schemaHash:'synthetic-schema'}]};
   catalog.connections.push(connection);
   return reply(route,{connection});
  }
  if(path==='/skills'&&method==='POST'){
   writes.push({path,body:request.postDataJSON()});
   const skill={...writes.at(-1).body,id:'synthetic-skill',version:1,hash:'synthetic-skill-hash'};
   catalog.skills.push(skill);
   return reply(route,{skill});
  }
  return route.fallback();
 });

 await page.locator('#sidebar-nav-records').evaluate(node=>{window.settingsNotesButton=node;});
 const sidebarPlugins=page.locator('#sidebar-nav-plugins');
 const plugins=page.getByRole('region',{name:'Plugins',exact:true});
 await sidebarPlugins.click();
 await plugins.getByRole('heading',{name:'Plugins',exact:true}).waitFor();
 await plugins.getByRole('button',{name:'Connect Apps',exact:true,pressed:true}).waitFor();
 await plugins.getByRole('heading',{name:'Context7 Docs',exact:true}).waitFor();
 // The first visit must fill the workspace without loading Agent settings first.
 assert.equal(await plugins.locator(':scope > .desktop-workspace-heading').isVisible(),false);
 assert.equal(await plugins.evaluate(node=>{
  const frame=node.parentElement.getBoundingClientRect(),page=node.getBoundingClientRect();
  return frame.width>0&&frame.x===page.x&&frame.width===page.width&&frame.height===page.height;
 }),true);
 const context7=plugins.locator('article').filter({has:page.getByRole('heading',{name:'Context7 Docs',exact:true})});
 await context7.getByText('Connected · No Agent access',{exact:true}).waitFor();
 await context7.getByRole('button',{name:'Manage Context7 Docs',exact:true}).waitFor();
 const recommendations=plugins.getByRole('heading',{name:'Recommended for Tormie'}).locator('..');
 assert.deepEqual(await recommendations.getByRole('heading',{level:4}).allTextContents(),['Notion','DeepWiki','Gmail']);
 await plugins.getByRole('button',{name:'Connected',exact:true}).click();
 await context7.getByRole('button',{name:'Manage Context7 Docs',exact:true}).click();
 await plugins.getByRole('heading',{name:'What it can access',exact:true}).waitFor();
 await plugins.getByRole('button',{name:'Browse plugins',exact:true}).click();
 assert.equal(await plugins.getByRole('button',{name:'Connected',exact:true}).getAttribute('aria-pressed'),'true');
 assert.equal(await plugins.getByRole('heading',{name:'DeepWiki',exact:true}).count(),0);
 await plugins.getByRole('button',{name:'All',exact:true}).click();
 await page.setViewportSize({width:500,height:620});
 assert.equal(await plugins.evaluate(node=>node.scrollWidth<=node.clientWidth),true);
 await page.setViewportSize({width:1200,height:820});
 const notionMark=plugins.locator('img[src="/assets/plugins/notion.png"]');
 await notionMark.evaluate(node=>node.decode());
 const appImages=plugins.locator('[data-catalog-app] .unified-app-mark img');
 const expectedApps=connectionPresets({accountLibrary:true,gmailAvailable:true}).map(app=>app.id).sort();
 const marks=await plugins.locator('[data-catalog-app]').evaluateAll(rows=>rows.map(row=>({
  id:row.dataset.catalogApp,count:row.querySelectorAll('.unified-app-mark :is(img,svg)').length,
 })));
 assert.deepEqual(marks.map(mark=>mark.id).sort(),expectedApps);
 for(const mark of marks)assert.equal(mark.count,1,mark.id);
 assert.equal(await appImages.count(),8);
 await appImages.evaluateAll(nodes=>Promise.all(nodes.map(node=>node.decode())));
 assert.equal(await context7.getByText('Connected · No Agent access',{exact:true}).count(),1);
 if(process.env.TORMIE_PLUGIN_PREVIEW){
  await plugins.locator('[data-catalog-advanced] > summary').click();
  await page.setViewportSize({width:1270,height:1024});
  await plugins.evaluate(node=>Promise.all(node.getAnimations({subtree:true}).filter(a=>a.effect.getTiming().iterations!==Infinity).map(a=>a.finished.catch(()=>{}))));
  await page.screenshot({path:process.env.TORMIE_PLUGIN_PREVIEW+'/apps.png',animations:'disabled'});
  await page.setViewportSize({width:1200,height:820});
  await plugins.locator('[data-catalog-advanced] > summary').click();
 }
 const linkInput=plugins.getByRole('textbox',{name:'HTTPS URL',exact:true});
 assert.equal(await linkInput.isVisible(),false);
 await plugins.getByText('Add from link',{exact:true}).first().click();
 await linkInput.fill('https://example.invalid/skill');
 await plugins.getByRole('button',{name:'Preview',exact:true}).click();
 await plugins.getByRole('button',{name:'Save as reference',exact:true}).waitFor();
 await linkInput.press('Escape');
 assert.equal(await linkInput.isVisible(),false);
 const searchApps=plugins.getByRole('searchbox',{name:'Search apps'});
 await searchApps.fill('github');
 await plugins.getByRole('heading',{name:'GitHub',exact:true}).waitFor();
 assert.equal(await plugins.getByRole('heading',{name:'Context7 Docs',exact:true}).isVisible(),false);
 await searchApps.clear();
 assert.equal(await plugins.getByRole('heading',{name:'GitHub',exact:true}).isVisible(),false);
 assert.equal(await sidebarPlugins.getAttribute('aria-current'),'page');
 await page.getByText('More',{exact:true}).click();
 assert.equal(await page.getByRole('menuitem',{name:'Chat',exact:true}).count(),1);
 assert.equal(await page.getByRole('menuitem',{name:'Settings',exact:true}).count(),0);
 assert.equal(await page.locator('#sidebar-nav-conversation').count(),1);
 await page.getByRole('menuitem',{name:'Agents',exact:true}).click();
 const settings=page.getByRole('region',{name:'Agent settings',exact:true});
 await settings.getByRole('heading',{name:'Tormie',exact:true}).waitFor();
 assert.equal(await settings.evaluate(node=>node.matches(':modal')),false);
 assert.equal(await page.getByRole('region',{name:'Notes',exact:true}).isVisible(),false);
 await settings.getByRole('button',{name:/Inspect Synthetic Codex/}).click();
 await settings.getByText('Synthetic model',{exact:true}).waitFor();

 assert.equal(await settings.getByRole('button',{name:'Connectors',exact:true}).count(),0);
 assert.equal(await settings.getByRole('button',{name:'Skills',exact:true}).count(),0);
 await page.setViewportSize({width:500,height:620});
 const chooser=settings.getByRole('combobox',{name:'Choose Agent',exact:true});
 await chooser.waitFor();
 assert.equal(await chooser.inputValue(),macID);
 assert.equal(await settings.evaluate(node=>node.scrollWidth<=node.clientWidth),true);
 await page.setViewportSize({width:1200,height:820});

 await settings.getByRole('button',{name:'Plugins',exact:true}).click();
 await plugins.getByRole('combobox',{name:'Configure',exact:true}).waitFor();
 assert.equal(await plugins.getByRole('combobox',{name:'Configure',exact:true}).inputValue(),macID);
 assert.equal(await plugins.getByRole('button',{name:'Connections',exact:true,pressed:true}).count(),1);
 await settings.waitFor({state:'hidden'});
 const connected=plugins.getByRole('heading',{name:'Connected',exact:true}).locator('..');
 assert.equal(await connected.locator('[data-connection]').count(),3);
 const attention=plugins.getByRole('heading',{name:'Needs attention',exact:true}).locator('..');
 assert.equal(await attention.locator('[data-connection]').count(),2);
 await attention.getByText('Needs authorization',{exact:true}).waitFor();
 const history=plugins.locator('[data-connection-history]');
 const oldSource=history.getByText('Previous synthetic source',{exact:true});
 assert.equal(await oldSource.isVisible(),false);
 await history.locator('summary').first().press('Enter');
 await oldSource.waitFor();
 await history.locator('summary').first().press('Enter');
 assert.equal(await oldSource.isVisible(),false);
 await page.setViewportSize({width:500,height:660});
 assert.equal(await plugins.evaluate(node=>node.scrollWidth<=node.clientWidth),true);
 await page.setViewportSize({width:1200,height:820});
 await plugins.locator('[data-plugin-summary="connection-advanced"]').click();
 await plugins.getByText('Add a remote MCP connection',{exact:true}).click();
 await plugins.getByLabel('Service name',{exact:true}).fill('Synthetic library');
 await plugins.getByLabel('HTTPS endpoint',{exact:true}).fill('https://mcp.example.invalid/mcp');
 await plugins.getByRole('button',{name:'Connect service',exact:true}).click();
 await plugins.getByText('Connection verified. Choose its tools in this setup.',{exact:true}).waitFor();
 await plugins.locator('[data-connection="synthetic-mcp"] > summary').click();
 await plugins.getByRole('checkbox',{name:'Look up a synthetic record',exact:true}).check();

 await plugins.getByRole('button',{name:'Skills',exact:true}).click();
 assert.equal(await plugins.getByText('Connection verified. Choose its tools in this setup.',{exact:true}).count(),0);
 assert.equal(await plugins.locator('[data-add-from-link]').count(),0);
 const methodImages=plugins.locator('.skill-summary .method-mark img');
 assert.equal(await methodImages.count(),6);
 assert.equal(await methodImages.evaluateAll(async nodes=>{
  await Promise.all(nodes.map(node=>node.decode()));
  return new Set(nodes.map(node=>node.src)).size;
 }),6);
 if(process.env.TORMIE_PLUGIN_PREVIEW)await plugins.screenshot({path:process.env.TORMIE_PLUGIN_PREVIEW+'/skills.png'});
 await plugins.getByText('Add a shared Skill',{exact:true}).click();
 const editor=plugins.locator('#unified-skill-create');
 await editor.getByLabel('Name',{exact:true}).fill('Synthetic reading Skill');
 await editor.getByLabel('Instructions',{exact:true}).fill('Summarize the given synthetic note.');
 await editor.getByRole('checkbox',{name:'I reviewed the instructions, dependencies and all package files'}).check();
 await editor.getByRole('button',{name:'Save Skill',exact:true}).click();
 await plugins.getByRole('checkbox',{name:'Synthetic reading Skill',exact:true}).check();
 assert.equal(await plugins.getByLabel('Skill version for Synthetic reading Skill').isVisible(),false);
 assert.equal(await plugins.locator('[data-inspect-skill] .method-mark[data-app-icon="custom"] svg').count(),1);
 assert.equal(await editor.isVisible(),false);
 await plugins.getByRole('button',{name:'Reference links',exact:true}).click();
 await plugins.getByText('No reference links yet.',{exact:true}).waitFor();
 assert.equal(await plugins.getByText('Skill saved. Select its exact version to use it.',{exact:true}).count(),0);
 assert.equal(await plugins.locator('[data-add-from-link]').count(),0);
 assert.equal(await plugins.locator('#unified-reference-url').isVisible(),false);
 assert.equal(await plugins.locator('button[type=submit]').filter({hasText:'Apply to Agent'}).isVisible(),false);
 await plugins.locator('[data-plugin-summary="add-reference"]').click();
 await plugins.locator('#unified-reference-label').fill('Synthetic article');
 await plugins.locator('#unified-reference-url').fill('https://example.invalid/article');
 await plugins.getByRole('button',{name:'Add to this setup',exact:true}).click();
 await plugins.getByRole('link',{name:'Synthetic article',exact:true}).waitFor();
 assert.equal(writes.length,2);
 await plugins.locator('[data-plugin-summary="review-access"]').click();
 await plugins.getByRole('checkbox',{name:'I reviewed the access and selected Agents'}).check();
 await plugins.getByRole('button',{name:'Apply to Agent',exact:true}).click();
 await plugins.getByText('Agent setup saved. New access applies on the next send.',{exact:true}).waitFor();
 assert.deepEqual(reads,[`/agents/${macID}/capabilities`]);
 assert.deepEqual(writes.map(write=>write.path),['/connections','/skills',`/agents/${macID}/capabilities`]);
 const applied=writes.at(-1).body;
 assert.deepEqual(applied.setup.links.map(({label,url})=>({label,url})),[
  {label:'Synthetic article',url:'https://example.invalid/article'},
 ]);
 assert.deepEqual(applied,{expected_revision:3,mode:'custom',setup:{
  connections:[{id:'synthetic-mcp',tools:['lookup'],autoApprovedTools:[],schemaHashes:{lookup:'synthetic-schema'}}],
  skills:[{id:'synthetic-skill',version:1}],links:applied.setup.links,
 }});
 assert.equal(await page.locator('dialog:modal').count(),0);
 await page.setViewportSize({width:500,height:620});
 assert.equal(await plugins.evaluate(node=>node.scrollWidth<=node.clientWidth),true);
 await page.setViewportSize({width:1200,height:820});
 await page.locator('#sidebar-nav-records').click();
 await plugins.waitFor({state:'hidden'});
 assert.equal(await page.locator('#sidebar-nav-records').evaluate(node=>node===window.settingsNotesButton),true);
 assert.deepEqual(errors,[]);
});
