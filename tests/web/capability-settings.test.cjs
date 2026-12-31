const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createServer}=require('node:http');
const {readFile}=require('node:fs/promises');
const {join}=require('node:path');
const {chromium,webkit}=require('playwright');

async function fixture(t,{local=false,deferOpen=false,viewport={width:1280,height:720},hasTouch=false}={}){
 const server=createServer(async(req,res)=>{if(req.url==='/')return res.end('<!doctype html><html lang="en"><title>Synthetic unified setup</title><body></body></html>');try{if(/^\/assets\/plugins\/[a-z-]+\.png$/.test(req.url)){
  res.setHeader('Content-Type','image/png');
  return res.end(await readFile(join(__dirname,'../../apps/ios/Resources/ConnectApps',req.url.split('/').pop())));
 }res.setHeader('Content-Type',req.url.endsWith('.css')?'text/css':'text/javascript');res.end(await readFile(join(__dirname,'../../apps/web',req.url)));}catch{res.writeHead(404).end();}});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const browser=await chromium.launch();const context=await browser.newContext({viewport,hasTouch});const page=await context.newPage();page.setDefaultTimeout(1500);t.after(async()=>{await browser.close();await new Promise(resolve=>server.close(resolve));});await page.goto('http://127.0.0.1:'+server.address().port,{timeout:10000});
 await page.evaluate(async({local:addLocal,deferOpen})=>{
  window.calls=[];window.owner='synthetic-owner';window.setup={connections:[],skills:[],links:[]};
  const library=window.library={agents:[{id:'tormie',name:'Tormie'},{id:'contact',name:'Synthetic Pi',location:'mac'}],connections:[{id:'tormie-cards',name:'Tormie notes',status:'connected',kind:'cards',generation:1,tools:[{name:'tormie_notes_stats',schemaHash:'synthetic-stats-schema',description:'Count notes',inputSchema:{type:'object'}},{name:'tormie_notes_read',schemaHash:'synthetic-read-schema',description:'Read an original',inputSchema:{type:'object'}}]}],skills:[{id:'method',version:1,name:'Synthetic method',description:'Read a source',instructions:'Read the synthetic original.',requires:['tormie-cards'],resources:[]}]};
  if(addLocal)library.connections.push({id:'synthetic-host',name:'Synthetic local service',location:'host',hostStatus:'online',status:'unavailable',catalogHash:'synthetic-local-catalog',hostCatalogHash:'synthetic-host-catalog',hostCatalogRevision:2,tools:[{name:'echo',schemaHash:'synthetic-local-schema',description:'Synthetic local echo',inputSchema:{type:'object'}}]});
  const {createCapabilitySettings}=await import('/capability-settings.mjs');
  window.manager=createCapabilitySettings({getIdentity:()=>owner,...(addLocal?{manageLocal:()=>{window.localOpened=(window.localOpened||0)+1;}}:{}),request:async(path,options={})=>{calls.push({path,...options});if(window.unsupported)throw Object.assign(Error('Unavailable on this service'),{status:window.failureStatus||404});if(path==='/capability-library')return {library};if(path==='/workspace-setup'){if(options.method)window.setup=options.body.setup;return {revision:window.workspaceRevision||3,setup:structuredClone(setup)};}if(path.endsWith('/capabilities')){if(window.agentSelectionGate)await window.agentSelectionGate;return window.agentSelection||{revision:1,mode:'custom',setup:{connections:[],skills:[],links:[]}};}if(path.endsWith('/space'))return {space:window.migrationSpace};if(path.startsWith('/capability-migrations/'))return {selected:false,legacyUnchanged:true};if(path==='/link-import/preview')return {preview:window.linkPreview};if(path==='/skills/import')return {skill:window.importedSkill||{id:'imported-skill',version:1,name:'Synthetic imported skill'}};if(path.startsWith('/skills/')&&!options.method)return {skill:window.skillVersion};if(path==='/skills'||path.startsWith('/skills/'))return {skill:window.savedSkill||library.skills[0]};if(path==='/connection-catalog')return {presets:window.presets};if(path==='/connections'&&!options.method&&window.presets)return {connections:window.accountConnections||[]};if(path.startsWith('/connections/'))return window.connectionResponse||{connection:library.connections[0]};if(path==='/connections')return window.connectionResponse||{connection:library.connections[0]};throw Error('Unexpected route '+path);}});if(!deferOpen)await manager.open();
 },{local,deferOpen});if(!deferOpen)await page.locator('summary').filter({hasText:'Tormie notes'}).click();return page;
}

async function reveal(page,key) {
 const section=page.locator(`[data-plugin-disclosure="${key}"]`);
 if(!await section.evaluate(node=>node.open))await section.locator(':scope > summary').click();
}

async function reviewAccess(page) {
 await reveal(page,'review-access');
 await page.getByLabel('I reviewed the access and selected Agents').check();
}

test('the shared dialog waits for its stylesheet before opening', async t => {
 const page = await fixture(t, { deferOpen: true });
 let release;
 const gate = new Promise(resolve => { release = resolve; });
 await page.route('**/capability-settings.css', async route => { await gate; await route.continue(); });
 await page.evaluate(() => { window.pendingOpen = window.manager.open(); });
 await page.waitForTimeout(200);
 assert.equal(await page.locator('dialog.unified-capability-settings').count(), 0, 'no dialog appears before its stylesheet loads');
 assert.equal(await page.evaluate(() => Boolean(document.querySelector('link[data-unified-capability-style]'))), true, 'the stylesheet request starts first');
 release();
 await page.locator('dialog.unified-capability-settings[open]').waitFor({ timeout: 5000 });
 await page.locator('dialog.unified-capability-settings summary').filter({ hasText: 'Tormie notes' }).waitFor({ timeout: 5000 });
});

test('one workspace setup selects note scope and Skills then explicitly applies to an Agent',async t=>{
 const page=await fixture(t);await page.getByLabel('Count notes',{exact:true}).check();await page.getByLabel('Read an original',{exact:true}).check();await page.getByLabel('Note access').selectOption('library');await page.getByRole('button',{name:'Skills',exact:true}).click();await page.getByLabel('Synthetic method', {exact:true}).check();await reviewAccess(page);await page.getByRole('button',{name:'Save workspace setup',exact:true}).click();
 await page.getByRole('status').filter({hasText:'Workspace setup saved'}).waitFor();
 const body=await page.evaluate(()=>calls.find(x=>x.path==='/workspace-setup'&&x.method==='PATCH').body);assert.equal(body.expected_revision,3);assert.equal(body.setup.connections[0].scope,'library');assert.deepEqual(body.setup.skills,[{id:'method',version:1}]);
 await page.getByLabel('Configure').selectOption('contact');await reveal(page,'access-options');await page.getByLabel('Capability setup').selectOption('workspace');await reviewAccess(page);await page.getByRole('button',{name:'Apply to Agent',exact:true}).click();
 await page.getByRole('status').filter({hasText:'Agent setup saved'}).waitFor();const selection=await page.evaluate(()=>calls.find(x=>x.path==='/agents/contact/capabilities'&&x.method==='PATCH'));assert.equal(selection.body.mode,'workspace');assert.equal(selection.body.expected_revision,1);
});

test('a failed save keeps selected tools and setup draft',async t=>{
 const page=await fixture(t);await page.getByLabel('Read an original',{exact:true}).check();await reviewAccess(page);await page.evaluate(()=>{window.unsupported=true;});await page.getByRole('button',{name:'Save workspace setup',exact:true}).click();await page.getByRole('status').filter({hasText:'Unavailable'}).waitFor();assert.equal(await page.getByLabel('Read an original',{exact:true}).isChecked(),true);
});

test('the selected capability section keeps focus for the next Tab key', async t => {
 const page = await fixture(t);
 const skills = page.getByRole('button', {name: 'Skills', exact: true});
 await skills.press('Enter');
 assert.equal(await skills.getAttribute('aria-pressed'), 'true');
 assert.equal(await skills.evaluate(node => document.activeElement === node), true);
 await page.keyboard.press('Tab');
 const links = page.getByRole('button', {name: 'Reference links', exact: true});
 assert.equal(await links.evaluate(node => document.activeElement === node), true);
});

test('keyboard users can select and deselect a tool without finding the control again', async t => {
 const page = await fixture(t);
 const tool = page.getByRole('checkbox', {name: 'Read an original', exact: true});
 await tool.press('Space');
 assert.equal(await tool.isChecked(), true);
 assert.equal(await tool.evaluate(node => document.activeElement === node), true);
 await page.keyboard.press('Space');
 assert.equal(await tool.isChecked(), false);
 assert.equal(await page.evaluate(() => calls.some(call => call.method === 'PATCH')), false);
});

async function holdAgentSelection(page) {
 await page.evaluate(() => {
  window.agentSelectionGate = new Promise((resolve, reject) => {
   window.settleAgentSelection = failed => failed ? reject(Error('Synthetic Agent setup unavailable.')) : resolve();
  });
 });
}

async function waitForConfigureToSettle(page) {
 await page.waitForFunction(() => !document.querySelector('[aria-label="Configure"]').matches(':disabled,[aria-disabled="true"]'));
}

for (const failed of [false, true]) {
 test(`Configure keeps keyboard focus through a ${failed ? 'failed' : 'successful'} Agent setup request`, async t => {
  const page = await fixture(t);
  const configure = page.getByRole('combobox', {name: 'Configure', exact: true});
  await holdAgentSelection(page);
  await configure.focus();
  await configure.selectOption('tormie');
  assert.equal(await configure.inputValue(), 'tormie');
  assert.equal(await configure.isDisabled(), true);
  assert.equal(await configure.evaluate(node => document.activeElement === node), true);
  await page.keyboard.press('ArrowDown');
  assert.equal(await configure.inputValue(), 'tormie');
  assert.equal(await page.evaluate(() => calls.filter(call => call.path.endsWith('/capabilities')).length), 1);
  await page.evaluate(failed => settleAgentSelection(failed), failed);
  await waitForConfigureToSettle(page);
  if (failed) {
   await page.getByRole('status').filter({hasText: 'Synthetic Agent setup unavailable.'}).waitFor();
   await reveal(page,'review-access');
   assert.equal(await page.getByRole('button', {name: 'Apply to Agent', exact: true}).isDisabled(), true);
   await configure.focus();
  }
  assert.equal(await configure.evaluate(node => document.activeElement === node), true);
  await page.keyboard.press('Tab');
  const options=page.locator('[data-plugin-summary="access-options"]');
  assert.equal(await options.evaluate(node => document.activeElement === node), true);
  await options.press('Enter');
  await page.keyboard.press('Tab');
  const mode=page.getByRole('combobox',{name:'Capability setup',exact:true});
  assert.equal(await mode.evaluate(node=>document.activeElement===node),true);
 });
}

test('an Agent setup response respects focus moved while waiting', async t => {
 const page = await fixture(t);
 await holdAgentSelection(page);
 await page.getByRole('combobox', {name: 'Configure', exact: true}).press('ArrowDown');
 const close = page.getByRole('button', {name: 'Close settings', exact: true});
 await close.focus();
 assert.equal(await close.evaluate(node => document.activeElement === node), true);
 await page.evaluate(() => settleAgentSelection(false));
 await waitForConfigureToSettle(page);
 assert.equal(await close.evaluate(node => document.activeElement === node), true);
});

test('changing Capability setup keeps focus inside Access options', async t => {
 const page = await fixture(t);
 await page.getByRole('combobox', {name: 'Configure', exact: true}).selectOption('tormie');
 await waitForConfigureToSettle(page);
 await reveal(page,'access-options');
 const mode = page.getByRole('combobox', {name: 'Capability setup', exact: true});
 await mode.focus();
 await mode.selectOption('workspace');
 assert.equal(await mode.inputValue(), 'workspace');
 assert.equal(await mode.evaluate(node => document.activeElement === node), true);
 await page.keyboard.press('Shift+Tab');
 assert.equal(await page.locator('[data-plugin-summary="access-options"]').evaluate(node=>document.activeElement===node),true);
});

test('account replacement closes settings and removes the previous owner content',async t=>{
 const page=await fixture(t);await page.evaluate(()=>{window.owner='synthetic-replacement';});await page.waitForFunction(()=>!document.querySelector('dialog[open]'),null,{timeout:1500});assert.equal(await page.getByText('Synthetic method',{exact:true}).count(),0);
});
test('selected Skills show missing tool and file dependencies before setup is applied',async t=>{
 const page=await fixture(t);await page.evaluate(()=>{library.skills[0].instructions='Read references/missing.txt';});await page.getByRole('button',{name:'Skills',exact:true}).click();await page.getByLabel('Synthetic method',{exact:true}).check();
 await page.getByText('Needs setup',{exact:true}).waitFor();await page.getByRole('button',{name:'Details for Synthetic method'}).click();await page.getByText('Missing resource: references/missing.txt',{exact:true}).waitFor();await page.getByText('Requires Tormie notes',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'Save workspace setup',exact:true}).isVisible(),false);
});
test('workspace review names existing inheritors and CAS recovery retains the proposed scope',async t=>{
 const page=await fixture(t);await page.evaluate(()=>{library.agents[1].mode='workspace';});await page.getByRole('button',{name:'Skills',exact:true}).click();await reveal(page,'review-access');await page.getByRole('region',{name:'Affected Agents'}).getByText('Synthetic Pi · Mac',{exact:true}).waitFor();
 await page.getByRole('button',{name:'Connections',exact:true}).click();await page.getByLabel('Read an original',{exact:true}).check();await page.getByLabel('Note access').selectOption('library');await reviewAccess(page);await page.evaluate(()=>{window.unsupported=true;});await page.getByRole('button',{name:'Save workspace setup',exact:true}).click();await page.getByRole('status').filter({hasText:'Unavailable'}).waitFor();assert.equal(await page.getByLabel('Read an original',{exact:true}).isChecked(),true);assert.equal(await page.getByLabel('Note access').inputValue(),'library');
});
test('OAuth handoff rejects another service origin even when its path resembles Tormie',async t=>{
 const page=await fixture(t);await reveal(page,'connection-advanced');await reveal(page,'connection-create');await page.getByLabel('Service name').fill('Synthetic OAuth');await page.getByLabel('HTTPS endpoint').fill('https://synthetic.invalid/mcp');await page.getByLabel('Authentication',{exact:true}).selectOption('oauth');
 await page.evaluate(()=>{window.connectionResponse={authorization_url:'https://untrusted.invalid/api/v1/connections/oauth/start?state=synthetic',connection:{status:'authorization_required'}};window.opened=[];window.open=(url)=>opened.push(url);});await page.getByRole('button',{name:'Connect service',exact:true}).click();await page.getByRole('status').filter({hasText:'handoff could not be verified'}).waitFor();assert.deepEqual(await page.evaluate(()=>opened),[]);
});
test('selected historical Skill stays pinned until a deliberate version change',async t=>{
 const page=await fixture(t);await page.evaluate(async()=>{library.skills[0].version=2;window.skillVersion={...library.skills[0],version:1,instructions:'Synthetic earlier instructions',description:'Earlier synthetic method'};window.agentSelection={revision:1,mode:'custom',setup:{connections:[],skills:[{id:'method',version:1}],links:[]}};});await page.getByLabel('Configure').selectOption('contact');await page.getByRole('button',{name:'Skills',exact:true}).click();await page.getByText('Earlier synthetic method',{exact:true}).waitFor();assert.equal(await page.getByLabel('Skill version for Synthetic method').inputValue(),'1');
 await page.getByRole('button',{name:'Details for Synthetic method'}).click();
 await page.getByLabel('Skill version for Synthetic method').selectOption('2');await reviewAccess(page);await page.getByRole('button',{name:'Apply to Agent',exact:true}).click();await page.getByRole('status').filter({hasText:'Agent setup saved'}).waitFor();assert.equal((await page.evaluate(()=>calls.find(x=>x.path==='/agents/contact/capabilities'&&x.method==='PATCH').body.setup.skills[0].version)),2);
});

test('a revision conflict can review the latest setup without replacing the proposed draft',async t=>{
 const page=await fixture(t);await page.getByLabel('Read an original',{exact:true}).check();await page.getByLabel('Note access').selectOption('library');await reviewAccess(page);await page.evaluate(()=>{window.unsupported=true;window.failureStatus=409;});await page.getByRole('button',{name:'Save workspace setup',exact:true}).click();await page.getByRole('button',{name:'Review latest saved setup',exact:true}).waitFor();await page.evaluate(()=>{window.unsupported=false;window.workspaceRevision=6;});await page.getByRole('button',{name:'Review latest saved setup',exact:true}).click();await page.getByRole('status').filter({hasText:'Latest saved setup checked'}).waitFor();assert.equal(await page.getByLabel('Read an original',{exact:true}).isChecked(),true);assert.equal(await page.getByLabel('Note access').inputValue(),'library');await reviewAccess(page);await page.getByRole('button',{name:'Save workspace setup',exact:true}).click();await page.getByRole('status').filter({hasText:'Workspace setup saved'}).waitFor();assert.equal(await page.evaluate(()=>calls.filter(row=>row.path==='/workspace-setup'&&row.method==='PATCH').at(-1).body.expected_revision),6);
});
test('changing a selected schema is reviewed explicitly and cannot silently refresh the saved binding',async t=>{
 const page=await fixture(t);await page.getByRole('button',{name:'Close settings',exact:true}).click();await page.evaluate(async()=>{library.connections[0].tools[1].schemaHash='new-synthetic-hash';window.setup={connections:[{id:'tormie-cards',tools:['tormie_notes_read'],autoApprovedTools:[],schemaHashes:{tormie_notes_read:'earlier-synthetic-hash'},scope:'selected'}],skills:[],links:[]};await manager.open();});await page.getByRole('button',{name:'Accept current schema for tormie_notes_read',exact:true}).waitFor();
 await reviewAccess(page);await page.evaluate(()=>{window.unsupported=true;window.failureStatus=409;});await page.getByRole('button',{name:'Save workspace setup',exact:true}).click();await page.getByRole('status').filter({hasText:'Your draft is kept'}).waitFor();assert.equal(await page.evaluate(()=>calls.filter(row=>row.path==='/workspace-setup'&&row.method==='PATCH').at(-1).body.setup.connections[0].schemaHashes.tormie_notes_read),'earlier-synthetic-hash');
 await page.evaluate(()=>{window.unsupported=false;});await page.getByRole('button',{name:'Accept current schema for tormie_notes_read',exact:true}).click();await reviewAccess(page);await page.getByRole('button',{name:'Save workspace setup',exact:true}).click();await page.getByRole('status').filter({hasText:'Workspace setup saved'}).waitFor();assert.equal(await page.evaluate(()=>calls.filter(row=>row.path==='/workspace-setup'&&row.method==='PATCH').at(-1).body.setup.connections[0].schemaHashes.tormie_notes_read),'new-synthetic-hash');
});
test('an unavailable connection never claims to be connected after credential submission',async t=>{
 const page=await fixture(t);await reveal(page,'connection-advanced');await reveal(page,'connection-create');await page.getByLabel('Service name').fill('Synthetic unavailable');await page.getByLabel('HTTPS endpoint').fill('https://synthetic.invalid/mcp');await page.evaluate(()=>{window.connectionResponse={connection:{status:'unavailable'}};});await page.getByRole('button',{name:'Connect service',exact:true}).click();await page.getByRole('status').filter({hasText:'verified tools are not available yet'}).waitFor();
});
async function serviceFixture(t,engine=chromium){
 const {mkdtempSync,rmSync}=require('node:fs'),{tmpdir}=require('node:os');const {createApplication}=await import('../../server/http.mjs'),{configuration}=await import('../../server/config.mjs');
 const directory=mkdtempSync(join(tmpdir(),'tormie-settings-service-')),app=createApplication({config:configuration({TORMIE_DATA_DIR:directory})}),user=app.store.createUser('settings-http@synthetic.invalid','synthetic-password'),token=app.store.issueSession(user.id).token;
 const resource='Synthetic reference 中文. '.repeat(1200),skill=app.capabilities.skills.create(user.id,{name:'Synthetic package',description:'Synthetic immutable package',instructions:'Read references/guide.txt',requires:['tormie-cards'],resources:[{path:'references/guide.txt',text:resource}]});app.capabilities.saveWorkspace(user.id,{expected_revision:0,setup:{connections:[],skills:[{id:skill.id,version:1}],links:[]}});
 const server=createServer(async(req,res)=>{if(req.url.startsWith('/api/v1'))return app.handle(req,res);if(req.url==='/')return res.end('<!doctype html><html lang="en"><title>Synthetic settings service</title><body></body></html>');try{res.setHeader('Content-Type',req.url.endsWith('.css')?'text/css':'text/javascript');res.end(await readFile(join(__dirname,'../../apps/web',req.url)));}catch{res.writeHead(404).end();}});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const browser=await engine.launch(),page=await browser.newPage();page.setDefaultTimeout(3000);t.after(async()=>{await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await app.close();rmSync(directory,{recursive:true,force:true});});await page.goto('http://127.0.0.1:'+server.address().port);
 await page.evaluate(async({user,token})=>{const {createCapabilitySettings}=await import('/capability-settings.mjs');window.manager=createCapabilitySettings({getIdentity:()=>({userId:user,origin:location.origin}),request:async(path,options={})=>{const response=await fetch('/api/v1'+path,{method:options.method||'GET',headers:{Authorization:'Bearer '+token,'X-Tormie-User-ID':user,'Content-Type':'application/json','Idempotency-Key':options.idempotencyKey||crypto.randomUUID()},...(options.body?{body:JSON.stringify(options.body)}:{})});const value=await response.json();if(!response.ok)throw Object.assign(Error(value.error.message),{status:response.status});return value;}});await manager.open({section:'skills'});},{user:user.id,token});
 return {page,app,user,skill,resource};
}

test('actual shared service preserves every resource and dependency when saving a new Skill version',async t=>{
 const {page,app,user,skill,resource}=await serviceFixture(t);
 await page.getByRole('button',{name:'Details for Synthetic package'}).click();
 await page.getByRole('button',{name:'Edit latest version',exact:true}).click();await page.waitForFunction(()=>document.querySelector('[role="status"]').textContent.length>0);assert.match(await page.getByRole('status').innerText(),/Editing a new version/);await page.getByLabel('Resource text',{exact:true}).waitFor({state:'attached'});assert.equal(await page.getByLabel('Resource text',{exact:true}).inputValue(),resource);await page.getByLabel('Instructions',{exact:true}).fill('Read references/guide.txt with the updated synthetic method.');await page.getByLabel('I reviewed the instructions, dependencies and all package files').check();await page.getByRole('button',{name:'Save new Skill version',exact:true}).click();await page.getByRole('status').filter({hasText:'New Skill version saved'}).waitFor();
 const updated=app.capabilities.skills.get(user.id,skill.id,2);assert.deepEqual(updated.requires,['tormie-cards']);assert.equal(app.capabilities.skills.read(user.id,{id:skill.id,version:2,hash:updated.hash,path:'references/guide.txt',limit:8000}).text,Array.from(resource).slice(0,8000).join(''));assert.equal(await page.getByLabel('Skill version for Synthetic package').inputValue(),'1');assert.equal(app.capabilities.getWorkspace(user.id).setup.skills[0].version,1);
});

test('Skill folder import reviews and preserves every text reference before creating the package',async t=>{
 const page=await fixture(t);await page.getByRole('button',{name:'Skills',exact:true}).click();await page.locator('summary').filter({hasText:'Add a shared Skill'}).click();await page.getByLabel('Name',{exact:true}).fill('Synthetic imported method');
 await page.evaluate(()=>{const input=document.querySelector('[name=files]'),transfer=new DataTransfer();for(const [path,text]of [['Synthetic/SKILL.md','Read references/guide.txt'],['Synthetic/references/guide.txt','Synthetic full reference text']]){const file=new File([text],path.split('/').at(-1),{type:'text/plain'});Object.defineProperty(file,'webkitRelativePath',{value:path});transfer.items.add(file);}input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));});await page.getByRole('status').filter({hasText:'Package imported into this draft'}).waitFor();assert.equal(await page.getByLabel('Instructions',{exact:true}).inputValue(),'Read references/guide.txt');assert.equal(await page.getByLabel('Resource text',{exact:true}).inputValue(),'Synthetic full reference text');await page.getByLabel('I reviewed the instructions, dependencies and all package files').check();await page.getByRole('button',{name:'Save Skill',exact:true}).click();await page.getByRole('status').filter({hasText:'Skill saved'}).waitFor();assert.deepEqual(await page.evaluate(()=>calls.find(row=>row.path==='/skills'&&row.method==='POST').body.resources),[{path:'references/guide.txt',text:'Synthetic full reference text'}]);
});
test('a package with binary content cannot become a partly imported Skill',async t=>{
 const page=await fixture(t);await page.getByRole('button',{name:'Skills',exact:true}).click();await page.locator('summary').filter({hasText:'Add a shared Skill'}).click();await page.getByLabel('Name',{exact:true}).fill('Synthetic invalid package');await page.evaluate(()=>{const input=document.querySelector('[name=files]'),transfer=new DataTransfer();for(const [name,content]of [['SKILL.md','Use assets/image.bin'],['image.bin',new Uint8Array([0xff,0,0xff])]])transfer.items.add(new File([content],name));input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));});await page.getByRole('status').waitFor();assert.equal(await page.evaluate(()=>calls.some(row=>row.path==='/skills'&&row.method==='POST')),false);assert.equal(await page.getByLabel('Instructions',{exact:true}).inputValue(),'');
});

test('shared capability settings remain contained and keyboard reachable at desktop and phone widths',async t=>{
 const page=await fixture(t);await page.getByLabel('Read an original',{exact:true}).check();
 for(const [width,height,name]of [[1280,900,'desktop'],[390,844,'mobile']]){await page.setViewportSize({width,height});assert.equal(await page.locator('dialog').evaluate(node=>node.scrollWidth<=node.clientWidth+1),true);await page.screenshot({path:'/tmp/tormie-capabilities-settings-'+name+'.png'});}
 await page.getByRole('button',{name:'Close settings',exact:true}).focus();assert.equal(await page.getByRole('button',{name:'Close settings',exact:true}).evaluate(node=>node===document.activeElement),true);await page.keyboard.press('Escape');assert.equal(await page.locator('dialog[open]').count(),0);
});

test('legacy instruction import reviews the exact source and leaves current access unselected',async t=>{
 const page=await fixture(t);await page.evaluate(()=>{library.migration={skills:[{agentId:'tormie',spaceVersion:4,skillId:'legacy',hash:'synthetic-source-hash',name:'Synthetic legacy method',resourceReferences:['references/guide.txt'],status:'review_required'}]};window.migrationSpace={version:4,skills:[{id:'legacy',instructions:'Read references/guide.txt before the synthetic method.'}]};});await page.getByRole('button',{name:'Skills',exact:true}).click();await page.locator('summary').filter({hasText:'Existing Agent instructions'}).click();await page.getByRole('button',{name:'Review import',exact:true}).click();await page.getByText('Referenced files are missing from this instruction copy. Add all referenced resources before using the imported Skill.',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>calls.some(row=>row.path==='/capability-migrations/skills')),false);await page.getByLabel('I reviewed this exact instruction or reference').check();await page.getByRole('button',{name:'Import reviewed copy',exact:true}).click();await page.getByRole('status').filter({hasText:'existing access is unchanged'}).waitFor();assert.deepEqual(await page.evaluate(()=>calls.find(row=>row.path==='/capability-migrations/skills').body),{agentId:'tormie',spaceVersion:4,hash:'synthetic-source-hash',skillId:'legacy'});assert.equal(await page.evaluate(()=>calls.some(row=>row.method==='PATCH')),false);
});

test('a workspace inheritance apply sends the exact reviewed defaults revision',async t=>{const page=await fixture(t);await page.getByLabel('Configure').selectOption('contact');await reveal(page,'access-options');await page.getByLabel('Capability setup').selectOption('workspace');await reviewAccess(page);await page.getByRole('button',{name:'Apply to Agent',exact:true}).click();await page.getByRole('status').filter({hasText:'Agent setup saved'}).waitFor();assert.equal(await page.evaluate(()=>calls.find(row=>row.path==='/agents/contact/capabilities'&&row.method==='PATCH').body.expected_workspace_revision),3);});
test('retrying an unchanged setup after a lost acknowledgement reuses its immutable request key',async t=>{const page=await fixture(t);await page.getByLabel('Read an original',{exact:true}).check();await reviewAccess(page);await page.evaluate(()=>{window.unsupported=true;});await page.getByRole('button',{name:'Save workspace setup',exact:true}).click();await page.getByRole('status').filter({hasText:'Your draft is kept'}).waitFor();await page.evaluate(()=>{window.unsupported=false;});await reviewAccess(page);await page.getByRole('button',{name:'Save workspace setup',exact:true}).click();await page.getByRole('status').filter({hasText:'Workspace setup saved'}).waitFor();const keys=await page.evaluate(()=>calls.filter(row=>row.path==='/workspace-setup'&&row.method==='PATCH').map(row=>row.idempotencyKey));assert.equal(keys.length,2);assert.equal(keys[0],keys[1]);});

test('host-local setup requires explicit opt-in and pins the reviewed catalog before allowing a tool',async t=>{const page=await fixture(t,{local:true});await page.locator('summary').filter({hasText:'Synthetic local service'}).click();await page.getByLabel('Use this Mac’s local capabilities').check();await page.getByLabel('Synthetic local echo',{exact:true}).check();await reviewAccess(page);await page.getByRole('button',{name:'Save workspace setup',exact:true}).click();await page.getByRole('status').filter({hasText:'Workspace setup saved'}).waitFor();const binding=await page.evaluate(()=>calls.filter(row=>row.path==='/workspace-setup'&&row.method==='PATCH').at(-1).body.setup.connections.find(row=>row.id==='synthetic-host'));assert.equal(binding.allowHostLocal,true);assert.equal(binding.catalogHash,'synthetic-local-catalog');assert.equal(binding.hostCatalogHash,'synthetic-host-catalog');assert.equal(binding.hostCatalogRevision,2);assert.deepEqual(binding.schemaHashes,{echo:'synthetic-local-schema'});assert.deepEqual(binding.autoApprovedTools,[]);await page.getByLabel('Use this Mac’s local capabilities').uncheck();await reviewAccess(page);await page.getByRole('button',{name:'Save workspace setup',exact:true}).click();await page.getByRole('status').filter({hasText:'Workspace setup saved'}).waitFor();assert.equal(await page.evaluate(()=>calls.filter(row=>row.path==='/workspace-setup'&&row.method==='PATCH').at(-1).body.setup.connections.some(row=>row.id==='synthetic-host')),false);});
test('the Mac-only local capability entrance hands off after closing the shared dialog',async t=>{const page=await fixture(t,{local:true});await reveal(page,'connection-advanced');await page.getByRole('button',{name:'Local capabilities on this Mac',exact:true}).click();assert.equal(await page.locator('dialog[open]').count(),0);assert.equal(await page.evaluate(()=>window.localOpened),1);});

test('editing and re-reviewing a failed setup creates a new request identity even when values return',async t=>{const page=await fixture(t);await page.getByLabel('Read an original',{exact:true}).check();await reviewAccess(page);await page.evaluate(()=>{window.unsupported=true;});await page.getByRole('button',{name:'Save workspace setup',exact:true}).click();await page.getByRole('status').filter({hasText:'Your draft is kept'}).waitFor();await page.getByLabel('Read an original',{exact:true}).uncheck();await page.getByLabel('Read an original',{exact:true}).check();await page.evaluate(()=>{window.unsupported=false;});await reviewAccess(page);await page.getByRole('button',{name:'Save workspace setup',exact:true}).click();await page.getByRole('status').filter({hasText:'Workspace setup saved'}).waitFor();const keys=await page.evaluate(()=>calls.filter(row=>row.path==='/workspace-setup'&&row.method==='PATCH').map(row=>row.idempotencyKey));assert.notEqual(keys[0],keys[1]);});

test('an MCP link previews the tools the service exposes, then saves a connection whose tools can be ticked',async t=>{
 const page=await fixture(t);
 await page.evaluate(()=>{window.linkPreview={kind:'mcp',url:'https://mcp.synthetic.invalid/mcp',tools:[{name:'read_wiki_structure',description:'Read the structure'},{name:'ask_wiki_question',description:'Ask a question'}]};});
 await page.locator('[data-import-toggle]').click();
 await page.locator('#link-import-url').fill('https://mcp.synthetic.invalid/mcp');
 await page.locator('#link-import-preview').click();
 await page.getByRole('status').filter({hasText:'Review the tools this service exposes'}).waitFor();
 await page.getByText('This service exposes 2 tools:').waitFor();
 assert.equal(await page.getByText('read_wiki_structure',{exact:true}).count(),1);
 assert.equal(await page.getByText('ask_wiki_question',{exact:true}).count(),1);
 // A preview saves nothing.
 assert.equal(await page.evaluate(()=>calls.filter(row=>row.method==='POST'&&row.path!=='/link-import/preview').length),0);
 await page.evaluate(()=>{window.connectionResponse={connection:{id:'synthetic-wiki',name:'Synthetic wiki',status:'connected'}};window.library.connections.push({id:'synthetic-wiki',name:'Synthetic wiki',status:'connected',kind:'mcp',generation:1,tools:[{name:'read_wiki_structure',schemaHash:'synthetic-wiki-schema',description:'Read the structure',inputSchema:{type:'object'}},{name:'ask_wiki_question',schemaHash:'synthetic-ask-schema',description:'Ask a question',inputSchema:{type:'object'}}]});});
 await page.locator('#link-import-connection-name').fill('Synthetic wiki');
 await page.locator('#link-import-save-connection').click();
 await page.getByRole('status').filter({hasText:'Connection saved and verified'}).waitFor();
 const saved=await page.evaluate(()=>calls.find(row=>row.path==='/connections'&&row.method==='POST'));
 assert.deepEqual(saved.body,{name:'Synthetic wiki',url:'https://mcp.synthetic.invalid/mcp',auth:{type:'none'}});
 await page.getByLabel('Read the structure',{exact:true}).check();
 await reviewAccess(page);
 await page.getByRole('button',{name:'Save workspace setup',exact:true}).click();
 await page.getByRole('status').filter({hasText:'Workspace setup saved'}).waitFor();
 const body=await page.evaluate(()=>calls.find(row=>row.path==='/workspace-setup'&&row.method==='PATCH').body);
 assert.deepEqual(body.setup.connections.find(row=>row.id==='synthetic-wiki').tools,['read_wiki_structure']);
});

test('a public SKILL.md link previews the exact text, commit and missing files, then imports only that source',async t=>{
 const page=await fixture(t);
 const commit='c'.repeat(40),hash='h'.repeat(64);
 await page.evaluate(([commit,hash])=>{window.linkPreview={kind:'skill',url:'https://github.com/synthetic/skills/blob/main/SKILL.md',name:'Synthetic imported skill',description:'Reads a synthetic source.',source:{url:'https://raw.githubusercontent.com/synthetic/skills/'+commit+'/SKILL.md',commit,content_hash:hash,path:'SKILL.md',repository:'synthetic/skills'},text:'---\nname: Synthetic imported skill\n---\nRead scripts/build.sh before answering.',bytes:96,missing:[{path:'scripts/build.sh',reason:'runner_unavailable'}],issues:[]};},[commit,hash]);
 await page.locator('[data-import-toggle]').click();
 await page.locator('#link-import-url').fill('https://github.com/synthetic/skills/blob/main/SKILL.md');
 await page.locator('#link-import-preview').click();
 await page.getByRole('status').filter({hasText:'Review this Skill before importing it'}).waitFor();
 await page.getByText('Commit: '+commit).waitFor();
 await page.getByText('Content hash: '+hash).waitFor();
 await page.getByText('scripts/build.sh needs a script runner Tormie does not have').waitFor();
 await page.getByText('Read scripts/build.sh before answering.').waitFor();
 assert.equal(await page.evaluate(()=>calls.filter(row=>row.path==='/skills/import').length),0);
 await page.locator('#link-import-save-skill').click();
 await page.getByRole('status').filter({hasText:'Skill saved · Synthetic imported skill · version 1'}).waitFor();
 const imported=await page.evaluate(()=>calls.find(row=>row.path==='/skills/import'&&row.method==='POST'));
 // The request carries the previewed source and nothing else; the text is re-read from that commit.
 assert.deepEqual(imported.body,{url:'https://github.com/synthetic/skills/blob/main/SKILL.md',commit,content_hash:hash});
});

test('an ordinary page becomes a reference that only the saved setup keeps',async t=>{
 const page=await fixture(t);
 await page.evaluate(()=>{window.linkPreview={kind:'reference',url:'https://example.com/synthetic-post',label:'synthetic-post',host:'example.com'};});
 await page.locator('[data-import-toggle]').click();
 await page.locator('#link-import-url').fill('https://example.com/synthetic-post');
 await page.locator('#link-import-preview').click();
 await page.getByRole('status').filter({hasText:'This link is a reference'}).waitFor();
 await page.locator('#link-import-url').fill('https://example.com/new-link');
 assert.equal(await page.locator('#link-import-save-reference').count(),0,'editing the URL retires the previous preview');
 await page.locator('#link-import-url').fill('https://example.com/synthetic-post');
 await page.locator('#link-import-preview').click();
 await page.getByRole('status').filter({hasText:'This link is a reference'}).waitFor();
 await page.locator('#link-import-label').fill('Synthetic post');
 await page.locator('#link-import-save-reference').click();
 await page.getByRole('status').filter({hasText:'Reference added. Review access to save it.'}).waitFor();
 assert.equal(await page.evaluate(()=>calls.filter(row=>row.method==='POST'&&row.path!=='/link-import/preview').length),0);
 await reviewAccess(page);
 await page.getByRole('button',{name:'Save workspace setup',exact:true}).click();
 await page.getByRole('status').filter({hasText:'Workspace setup saved'}).waitFor();
 const body=await page.evaluate(()=>calls.find(row=>row.path==='/workspace-setup'&&row.method==='PATCH').body);
 assert.deepEqual(body.setup.links.map(link=>({label:link.label,url:link.url})),[{label:'Synthetic post',url:'https://example.com/synthetic-post'}]);
});

test('a link that is not a plain HTTPS address is refused before any request',async t=>{
 const page=await fixture(t);
 const before=await page.evaluate(()=>calls.length);
 await page.locator('[data-import-toggle]').click();
 await page.locator('#link-import-url').fill('http://example.com/synthetic-post');
 await page.locator('#link-import-preview').click();
 await page.getByRole('status').filter({hasText:'Enter one HTTPS link without credentials'}).waitFor();
 assert.equal(await page.evaluate(()=>calls.length),before);
});


test('a returning browser authorization reviews the exact connection for the selected Agent', async t => {
 const page=await fixture(t);
 await page.evaluate(()=>{
  window.presets=[{
   id:'notion',name:'Notion',flow:'browser',available:true,description:'Find project notes.',
   access_summary:'Read selected pages.',
  }];
  window.accountConnections=[];
  const connection={id:'synthetic-notion',name:'Synthetic Notion',preset_id:'notion',status:'authorization_required'};
  window.connectionResponse={connection,authorization_url:'/api/v1/connections/oauth/start?state=synthetic'};
  window.open=()=>({location:{replace:url=>{
   window.handoff=new URL(url).pathname;
   accountConnections=[connection,{id:'another-notion',name:'Other Notion',preset_id:'notion',status:'connected'}];
  }},close(){}});
 });
 await page.getByLabel('Configure').selectOption('contact');
 await waitForConfigureToSettle(page);
 await page.getByRole('button',{name:'Connect Apps',exact:true}).click();
 await page.getByRole('heading',{name:'Recommended for Tormie'}).waitFor();
 await page.getByRole('button',{name:'Connect Notion',exact:true}).click();
 const account=page.locator('.unified-plugin-accounts article').filter({hasText:'Synthetic Notion'});
 await account.getByRole('link',{name:'Continue authorization'}).waitFor();
 await account.getByRole('button',{name:'Check connection'}).click();
 await page.getByRole('status').filter({hasText:'Authorization is still pending'}).waitFor();
 assert.equal(await account.getByRole('button',{name:'Review tools',exact:true}).count(),0);
 assert.equal(await page.evaluate(()=>window.handoff),'/api/v1/connections/oauth/start');

 await page.evaluate(()=>{
  const connection=accountConnections[0];
  connection.status='connected';
  connection.tools=[{name:'notion_search',schemaHash:'synthetic-notion-schema',description:'Search selected pages'}];
  library.connections.push(connection);
  dispatchEvent(new Event('focus'));
 });
 await account.getByRole('button',{name:'Review tools',exact:true}).click();
 assert.equal(await page.getByLabel('Configure').inputValue(),'contact');
 assert.equal(await page.locator('[data-connection="synthetic-notion"]').evaluate(node=>node.open),true);
 const tool=page.getByRole('checkbox',{name:'Search selected pages',exact:true});
 assert.equal(await tool.isChecked(),false);
 assert.equal(await page.evaluate(()=>calls.some(call=>call.method==='PATCH')),false);
 await tool.check();
 await reviewAccess(page);
 await page.getByRole('button',{name:'Apply to Agent',exact:true}).click();
 await page.getByRole('status').filter({hasText:'Agent setup saved'}).waitFor();
 const grant=await page.evaluate(()=>calls.find(call=>call.path==='/agents/contact/capabilities'&&call.method==='PATCH').body.setup.connections[0]);
 assert.equal(grant.id,'synthetic-notion');
 assert.deepEqual(grant.tools,['notion_search']);
 await page.getByRole('button',{name:'Back to Notion',exact:true}).click();
 await account.getByRole('button',{name:'Review tools',exact:true}).waitFor();
});

for(const engine of [chromium,webkit])test(engine.name()+': project Skills install directly or from the review and require separate workspace selection',async t=>{
 const {page,app,user,skill}=await serviceFixture(t,engine);
 // On a cold WebKit worker the first layout after resizing or opening a modal
 // can exceed the fixture's 3 s action budget. Keep normal click actionability.
 if(engine===webkit)page.setDefaultTimeout(12_000);
 const {skillProjects}=await import('../../apps/web/skill-projects.mjs');
 await page.addStyleTag({url:'/capability-settings.css'});
 assert.equal(await page.locator('[data-skill-template]').count(),6);
 for(const width of [390,1100]){
  await page.setViewportSize({width,height:980});
  assert.ok(await page.locator('dialog').evaluate(node=>node.scrollWidth<=node.clientWidth+1));
  if(process.env.TORMIE_SKILL_PREVIEW)await page.screenshot({path:join(process.env.TORMIE_SKILL_PREVIEW,width+'.png')});
 }
 for(const item of skillProjects[0].skills){
  if(item.name==='Enrich Note'){
   await page.locator('.skill-summary .method-description').filter({hasText:item.description}).click();
   const review=page.getByRole('dialog',{name:item.name,exact:true});
   await review.waitFor({state:'visible'});
   await review.getByText('Full instructions',{exact:true}).click();
   await review.locator('details[open] p').waitFor({state:'visible'});
   assert.equal(await review.locator('details p').textContent(),item.instructions);
   assert.equal(await review.locator('a').getAttribute('href'),item.source);
   await review.getByRole('button',{name:'Download'}).click();
  }else await page.getByRole('button',{name:'Download '+item.name,exact:true}).click();
  await page.getByLabel(item.name,{exact:true}).waitFor();
  assert.equal(await page.getByLabel(item.name,{exact:true}).isChecked(),false);
  assert.equal(await page.getByRole('button',{name:'Review '+item.name,exact:true}).count(),0);
 }
 assert.deepEqual(app.capabilities.getWorkspace(user.id).setup.skills.map(s=>s.id),[skill.id]);
 await page.getByLabel('Decision Journal',{exact:true}).check();
 await reviewAccess(page);
 await page.getByRole('button',{name:'Save workspace setup'}).click();
 await page.getByRole('status').filter({hasText:'Workspace setup saved'}).waitFor();
 const setup=app.capabilities.getWorkspace(user.id).setup;
 assert.equal(setup.skills.length,2);
 assert.equal(setup.connections.length,0);
 const selected=setup.skills.find(s=>s.id!==skill.id);
 assert.equal(app.capabilities.skills.get(user.id,selected.id,selected.version).instructions,skillProjects[0].skills[0].instructions);
 const agent=app.capabilities.getAgent(user.id,'tormie');
 app.capabilities.saveAgent(user.id,'tormie',{mode:'custom',expected_revision:agent.revision,setup:{connections:[],skills:[selected],links:[]}});
 const manifest=app.capabilities.resolve(user.id,'tormie');
 assert.equal(manifest.skills.length,1);
 const {dshSkills}=await import('../../server/dsh-skills.mjs');
 const runtime={readsOnly:()=>false,authorize(){},persist(){},service:app,row:{user_id:user.id},input:{agent_id:'tormie',capability_manifest:manifest}};
 const methods=dshSkills(runtime);
 assert.deepEqual(methods.map(item=>item.name),['decision-journal']);
 assert.ok(methods[0].load().includes(skillProjects[0].skills[0].instructions));
 app.capabilities.saveAgent(user.id,'tormie',{mode:'none',expected_revision:manifest.revision});
 assert.throws(()=>methods[0].load());
});

test('project preview validates local data without submitting it and clears on close',async t=>{
 const page=await fixture(t);
 await page.getByRole('button',{name:'Skills',exact:true}).click();
 await reveal(page,'skill-project');
 const upload=skills=>page.locator('[data-project-file]').setInputFiles({name:'skills.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({project:'<img src=x>',skills}))});
 const item={name:'Local example',description:'Example',instructions:'Review the synthetic sample.'};
 await upload([{...item,source:'javascript:alert(1)'}]);
 await page.getByRole('status').filter({hasText:'GitHub'}).waitFor();
 await upload([item]);
 await page.getByRole('button',{name:'Review Local example'}).click();
 assert.equal(await page.locator('.skill-project').first().locator('img').count(),0);
 assert.equal(await page.locator('.skill-project img:not([src^="/assets/plugins/skill-"])').count(),0);
 assert.equal(await page.locator('.skill-project .method-mark img').count(),6);
 assert.equal(await page.getByLabel('Instructions',{exact:true}).inputValue(),item.instructions);
 assert.equal(await page.evaluate(()=>calls.some(call=>call.method==='POST')),false);
 await page.getByRole('button',{name:'Close settings'}).click();
 await page.evaluate(()=>manager.open({section:'skills'}));
 assert.equal(await page.getByRole('button',{name:'Review Local example'}).count(),0);
});

test('reviewing another template keeps an unsaved draft until explicitly replaced',async t=>{
 const page=await fixture(t);
 await page.getByRole('button',{name:'Skills',exact:true}).click();
 await page.getByRole('button',{name:'Review Clarity'}).click();
 await page.getByRole('button',{name:'Customize',exact:true}).click();
 const instructions=page.getByLabel('Instructions',{exact:true});
 await instructions.fill('Keep this synthetic draft');
 const writer=page.getByRole('button',{name:'Review Writer'});
 await writer.click();
 await page.getByRole('button',{name:'Customize',exact:true}).click();
 await page.getByRole('button',{name:'Keep draft'}).click();
 assert.equal(await instructions.inputValue(),'Keep this synthetic draft');
 await writer.click();
 await page.getByRole('button',{name:'Customize',exact:true}).click();
 await page.getByRole('button',{name:'Replace draft'}).click();
 assert.equal(await page.getByLabel('Name',{exact:true}).inputValue(),'Writer');
 assert.equal(await page.evaluate(()=>calls.some(call=>call.method==='POST')),false);
});

test('desktop Plugins paints before requests resolve, reuses display fields only and rechecks access',async t=>{
 const page=await fixture(t);
 await page.evaluate(async()=>{
  manager.dispose();
  const {createCapabilitySettings}=await import('/capability-settings.mjs');
  const root=document.createElement('div');
  document.body.append(root);
  window.pluginPreview={};
  window.mountPlugins=(userId,connected)=>{
   window.plugins?.dispose();
   const results={
    '/connection-catalog':{presets:[{id:'sample',name:'Sample app',description:'Synthetic preset',flow:'public',mark:'S',available:true,url:'https://private.invalid'}]},
    '/connections':{connections:connected?[{id:'private-id',preset_id:'sample',status:'connected',account:{email:'private@synthetic.invalid'}}]:[]},
    '/capability-library':{library},'/workspace-setup':{revision:1,setup}
   };
   window.release={};
   window.plugins=createCapabilitySettings({root,pluginPreview,getIdentity:()=>({origin:location.origin,userId}),request:path=>new Promise(resolve=>{release[path]=()=>resolve(results[path]);})});
   const start=performance.now();
   window.loaded=plugins.open();
   return {paths:Object.keys(release).sort(),ms:performance.now()-start};
  };
 });
 const cold=await page.evaluate(()=>mountPlugins('one',true));
 assert.deepEqual(cold.paths,['/capability-library','/connection-catalog','/connections','/workspace-setup']);
 await page.getByRole('heading',{name:'Notion'}).waitFor();
 await page.getByRole('button',{name:'Skills',exact:true}).click();
 assert.equal(await page.getByRole('button',{name:'Review Writer'}).isDisabled(),true);
 await page.getByRole('button',{name:'Connect Apps'}).click();
 await page.evaluate(()=>release['/connection-catalog']());
 await page.getByRole('heading',{name:'Sample app'}).waitFor();
 assert.equal(await page.locator('[data-create-preset]').count(),0);
 await page.evaluate(()=>{Object.values(release).forEach(fn=>fn());return loaded;});
 await page.getByRole('button',{name:'Manage Sample app'}).waitFor();
 assert.doesNotMatch(await page.evaluate(()=>JSON.stringify(pluginPreview)),/private/);
 const warm=await page.evaluate(()=>mountPlugins('one',false));
 t.diagnostic('Synchronous Plugins render (ms), cold '+cold.ms.toFixed(1)+', warm '+warm.ms.toFixed(1));
 await page.getByRole('heading',{name:'Sample app'}).waitFor();
 assert.equal(await page.locator('[data-create-preset],[data-app-detail],[data-connection]').count(),0);
 const search=page.getByRole('searchbox',{name:'Search apps'});
 await search.fill('sample');
 await page.evaluate(()=>{Object.values(release).forEach(fn=>fn());return loaded;});
 assert.equal(await search.inputValue(),'sample');
 assert.equal(await search.evaluate(node=>node===document.activeElement),true);
 await page.getByRole('button',{name:'Add Sample app'}).waitFor();
 await page.evaluate(()=>mountPlugins('two',false));
 assert.equal(await page.getByRole('heading',{name:'Sample app'}).count(),0);
 await page.getByRole('heading',{name:'Notion'}).waitFor();
});

test('failed Plugins setup stays read-only and late connections cannot replace a successful retry',async t=>{
 const page=await fixture(t);
 await page.evaluate(async()=>{
  manager.dispose();
  const {createCapabilitySettings}=await import('/capability-settings.mjs');
  const root=document.createElement('div');
  document.body.append(root);
  let first=true;
  window.plugins=createCapabilitySettings({root,getIdentity:()=>owner,request:async path=>{
   if(path==='/connections'&&first)return new Promise(resolve=>{window.finishOld=()=>resolve({connections:[{id:'old',preset_id:'sample',status:'connected'}]});});
   if(path==='/connection-catalog')return {presets:[{id:'sample',name:'Sample',mark:'S',flow:'public',description:'Synthetic',available:true}]};
   if(path==='/workspace-setup')return {revision:1,setup};
   if(path==='/capability-library'&&first)throw Error('Synthetic failure');
   if(path==='/capability-library')return {library};
   if(path==='/connections')return {connections:[]};
   throw Error(path);
  }});
  await plugins.open();
  first=false;
 });
 assert.equal(await page.locator('[data-create-preset],[data-app-detail]').count(),0);
 await page.getByRole('button',{name:'Retry setup'}).click();
 await page.getByRole('button',{name:'Add Sample'}).waitFor();
 await page.evaluate(()=>finishOld());
 await page.getByRole('searchbox').fill('Sam');
 await page.getByRole('button',{name:'Add Sample'}).waitFor();
 assert.equal(await page.locator('[data-connection],[data-skill]').count(),0);
});

test('desktop Skills shows the Agent selection and keeps filtered choices pending until review',async t=>{
 const page=await fixture(t);
 await page.getByRole('button',{name:'Close settings'}).click();
 await page.evaluate(async()=>{
  manager.dispose();
  document.querySelector('dialog')?.remove();
  const {createCapabilitySettings}=await import('/capability-settings.mjs');
  const {skillProjects}=await import('/skill-projects.mjs');
  library.skills=[{...skillProjects[0].skills[0],id:'journal',version:1,requires:[],resources:[]}];
  const root=document.createElement('div');document.body.append(root);
  window.writes=[];
  window.plugins=createCapabilitySettings({root,getIdentity:()=>owner,request:async(path,options={})=>{
   if(options.method)writes.push(options.body);
   return {'/capability-library':{library},'/workspace-setup':{revision:1,setup},
    '/connection-catalog':{presets:[]},'/connections':{connections:[]},
    '/agents/tormie/capabilities':{revision:2,mode:'custom',setup:options.body?.setup||setup}}[path];
  }});
  await plugins.open();
 });
 await page.getByRole('button',{name:'Skills',exact:true}).click();
 await page.locator('.method-switch').getByText('Off',{exact:true}).waitFor();
 assert.equal(await page.getByLabel('Configure').inputValue(),'tormie');
 assert.equal(await page.locator('[data-skill-template]').count(),5);
 for(const width of [390,1200]){
  await page.setViewportSize({width,height:840});
  await page.mouse.move(0,0);
  assert.ok(await page.locator('.method-browser').evaluate(node=>node.scrollWidth<=node.clientWidth+1));
  if(process.env.TORMIE_SKILL_PREVIEW)await page.screenshot({path:join(process.env.TORMIE_SKILL_PREVIEW,'desktop-'+width+'.png')});
 }
 await page.mouse.move(0,0);
 const explore=page.getByRole('button',{name:'Review Enrich Note'});
 for(const width of [390,1200]){
  await page.setViewportSize({width,height:840});
  await explore.click();
  const review=page.locator('.skill-reader');
  assert.ok(await review.evaluate(el=>el.scrollWidth<=el.clientWidth&&el.scrollHeight<=el.clientHeight));
  if(process.env.TORMIE_SKILL_PREVIEW)await page.screenshot({path:join(process.env.TORMIE_SKILL_PREVIEW,'review-'+width+'.png')});
  await page.keyboard.press('Escape');
  assert.ok(await explore.evaluate(el=>document.activeElement===el));
 }
 assert.deepEqual(await page.evaluate(()=>writes),[]);
 await page.getByRole('button',{name:'Details for Decision Journal'}).click();
 await page.getByLabel('Skill version for Decision Journal').waitFor();
 if(process.env.TORMIE_SKILL_PREVIEW)await page.screenshot({path:join(process.env.TORMIE_SKILL_PREVIEW,'details.png')});
 await page.getByRole('button',{name:'Details for Decision Journal'}).click();
 await page.getByLabel('Decision Journal',{exact:true}).check();
 await page.getByText('Pending',{exact:true}).waitFor();
 await page.getByLabel('Search skills').fill('Writer');
 assert.equal(await page.locator('.method-item').isVisible(),false);
 assert.equal(await page.locator('.skill-suggestion:visible').count(),1);
 assert.deepEqual(await page.evaluate(()=>writes),[]);
 await reveal(page,'review-access');
 await page.getByText('Decision Journal · Enable v1',{exact:true}).waitFor();
 await page.getByLabel('Search skills').fill('');
 if(process.env.TORMIE_SKILL_PREVIEW)await page.screenshot({path:join(process.env.TORMIE_SKILL_PREVIEW,'review.png')});
 await reviewAccess(page);
 await page.getByRole('button',{name:'Apply to Agent'}).click();
 await page.getByText('Enabled',{exact:true}).waitFor();
 assert.deepEqual(await page.evaluate(()=>writes[0].setup.skills),[{id:'journal',version:1}]);
});

test('inherited Skills can be inspected without changing access, and a failed Agent lookup never shows the previous switch',async t=>{
 const page=await fixture(t);
 await page.evaluate(()=>{
  library.skills[0].requires=[];
  window.agentSelection={revision:2,mode:'workspace',setup:{...setup,skills:[{id:'method',version:1}]},
   manifest:{skills:[{id:'method',version:1,ready:false}]}};
 });
 await page.getByRole('button',{name:'Skills',exact:true}).click();
 await page.getByLabel('Configure').selectOption('contact');
 const toggle=page.getByLabel('Synthetic method',{exact:true});
 await page.getByText('Needs setup',{exact:true}).waitFor();
 assert.ok(await toggle.isDisabled());
 assert.ok(await toggle.isChecked());
 await page.getByRole('button',{name:'Details for Synthetic method'}).click();
 await page.getByText('Check the required connections for this Agent.').waitFor();
 await page.evaluate(()=>{window.unsupported=true;});
 await page.getByLabel('Configure').selectOption('tormie');
 await page.getByText('Unknown',{exact:true}).waitFor();
 assert.ok(await toggle.isDisabled());
 assert.equal(await toggle.isChecked(),false);
});

test('one-click Skill download retries a lost receipt without duplicating the Skill or changing a draft',async t=>{
 const {page,app,user}=await serviceFixture(t);
 await reveal(page,'skill-create');
 const draft=page.getByLabel('Instructions',{exact:true});
 await draft.fill('Keep this synthetic work in progress.');
 const requests=[];
 await page.route('**/api/v1/skills',async route=>{
  requests.push(route.request().headers()['idempotency-key']);
  const response=await route.fetch();
  if(requests.length===1)await route.abort();
  else await route.fulfill({response});
 });
 const download=page.getByRole('button',{name:'Download Enrich Note'});
 await download.click();
 await page.locator('.skill-suggestion [role=alert]').waitFor();
 await download.click();
 await page.getByRole('button',{name:'Details for Enrich Note'}).waitFor();
 assert.equal(requests.length,2);
 assert.ok(requests[0]&&requests[0]===requests[1]);
 assert.equal(app.capabilities.skills.list(user.id).filter(skill=>skill.name==='Enrich Note').length,1);
 assert.equal(await draft.inputValue(),'Keep this synthetic work in progress.');
 assert.equal(await page.getByLabel('Enrich Note',{exact:true}).isChecked(),false);
});

test('plugin graphics rely on preset identity and keep custom names out of markup',async()=>{
 const {skillSymbol,pluginMark}=await import('../../apps/web/plugin-art.mjs');
 assert.equal(pluginMark({id:'context7-public'}),pluginMark({id:'context7'}));
 assert.match(pluginMark({id:'notion',name:'Custom alias'}),/notion\.png/);
 assert.doesNotMatch(pluginMark({id:'custom',name:'Notion',icon:'notion'}),/notion\.png/);
 assert.doesNotMatch(skillSymbol('<img src=x onerror=alert(1)>'),/img|onerror/);
 assert.equal(skillSymbol('写作'),skillSymbol(' 写作 '));
 assert.notEqual(skillSymbol('写作'),skillSymbol('Reading'));
});

test('plugin detail separates connection health from current Agent access',async()=>{
 const {accessCaption}=await import('../../apps/web/plugin-catalog.mjs');
 const account={status:'connected',grants:[]};
 assert.equal(accessCaption(account),'No Agent access');
 account.grants.push({agent_id:'tormie',enabled:true,tools:['search','resource'],auto_approved_tools:['search']});
 assert.equal(accessCaption(account),'Tormie · 1 of 2 tools can run without asking');
 account.grants[0].enabled=false;
 assert.equal(accessCaption(account),'No Agent access');
 account.status='disconnected';
 assert.equal(accessCaption(account),'');
});

test('Plugins observes pending connections on return without another sign-in or a focused popup',async t=>{
 const page=await fixture(t);
 await page.evaluate(()=>{
  window.presets=[{id:'notion',name:'Notion',flow:'browser',available:true,description:'Synthetic pages',access_summary:'Read selected pages.'}];
  window.accountConnections=[{id:'waiting',name:'Synthetic Notion',preset_id:'notion',status:'authorization_required'}];
 });
 await page.getByRole('button',{name:'Connect Apps',exact:true}).click();
 await page.getByRole('heading',{name:'Recommended for Tormie'}).waitFor();
 await page.evaluate(()=>{
  window.accountConnections=[{...accountConnections[0],status:'connected',tools:[]}];
  library.connections.push(accountConnections[0]);
 });
 await page.getByRole('status').filter({hasText:'Connection verified'}).waitFor({timeout:6500});
 assert.equal(await page.evaluate(()=>calls.filter(c=>c.path==='/connections'&&c.method==='POST').length),0);
});


test('slow preset setup leaves other plugins usable without allowing duplicate starts',async t=>{
 const page=await fixture(t);
 await page.evaluate(()=>{
  window.presets=['deepwiki','context7-public'].map(id=>({id,name:id,flow:'public',available:true,description:'Synthetic docs',access_summary:'Read docs'}));
  window.accountConnections=[];
  window.connectionResponse=new Promise(resolve=>{window.finishSetup=resolve;});
 });
 await page.getByRole('button',{name:'Connect Apps',exact:true}).click();
 await page.getByRole('button',{name:'Add deepwiki',exact:true}).click();
 await page.getByRole('button',{name:'Browse plugins'}).click();
 assert.equal(await page.getByRole('button',{name:'Add deepwiki',exact:true}).isDisabled(),true);
 assert.equal(await page.getByRole('button',{name:'Add context7-public',exact:true}).isEnabled(),true);
 await page.evaluate(()=>{
  const connection={id:'done',name:'deepwiki',preset_id:'deepwiki',status:'connected',tools:[]};
  window.accountConnections=[connection];library.connections.push(connection);
  finishSetup({connection});
 });
 await page.getByRole('button',{name:'Manage deepwiki',exact:true}).waitFor({timeout:5000});
});
test('the shared capability dialog keeps 44px touch targets and fits narrow phones', async t => {
  for (const width of [320, 390]) {
    const page = await fixture(t, { viewport: { width, height: 844 }, hasTouch: true });
    const smallControls = () => page.evaluate(() => {
      const root = document.querySelector('.unified-capability-settings');
      if (!root) return [{ label: 'missing root', width: 0, height: 0 }];
      const visible = e => { if (e.disabled || e.closest('[inert]') || e.closest('[hidden]')) return false; const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
      const controls = [...new Set([...root.querySelectorAll('button, summary, input:not([type=checkbox]):not([type=radio]), select, textarea')])].filter(visible);
      const small = controls.map(e => { const r = e.getBoundingClientRect(); return { label: (e.getAttribute('aria-label') || e.textContent || e.tagName).trim().replace(/\s+/g, ' ').slice(0, 26), width: Math.round(r.width), height: Math.round(r.height) }; }).filter(item => item.width < 44 || item.height < 44);
      const labels = [...root.querySelectorAll('label')].filter(l => l.querySelector('input[type=checkbox]') && !l.closest('[hidden]')).filter(visible).map(l => { const r = l.getBoundingClientRect(); return { label: 'label: ' + l.textContent.trim().replace(/\s+/g, ' ').slice(0, 24), width: Math.round(r.width), height: Math.round(r.height) }; }).filter(item => item.width < 44 || item.height < 44);
      return [...small, ...labels];
    });
    const assertClean = async state => {
      assert.deepEqual(await smallControls(), [], 'capability dialog controls are 44px at ' + width + ' (' + state + ')');
      assert.equal(await page.locator('.unified-capability-settings').evaluate(node => node.scrollWidth > node.clientWidth + 1), false, 'capability dialog has no horizontal overflow at ' + width + ' (' + state + ')');
    };
    await assertClean('connections');
    for (const tab of ['Connect Apps', 'Skills', 'Reference links', 'Connections']) {
      await page.getByRole('button', { name: tab, exact: true }).click();
      await page.waitForTimeout(150);
      await assertClean(tab);
    }
    for (const name of ['Add from link', 'Review access', 'Advanced']) {
      const summary = page.locator('.unified-capability-settings summary').filter({ hasText: name }).first();
      if (!(await summary.count())) continue;
      if (!(await summary.evaluate(node => node.parentElement.open))) await summary.click();
      await assertClean(name);
    }
  }
});
