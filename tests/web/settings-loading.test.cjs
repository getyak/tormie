const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createServer}=require('node:http');
const {readFile}=require('node:fs/promises');
const {resolve}=require('node:path');
const {chromium,webkit}=require('playwright');

async function fixture(t,engine){
 const server=createServer(async(req,res)=>{const path=new URL(req.url,'http://local').pathname;if(path==='/')return res.writeHead(200,{'Content-Type':'text/html'}).end('<!doctype html><title>Synthetic settings loading</title><main></main>');try{const bytes=await readFile(resolve(__dirname,'../../apps/web',path.slice(1)));res.writeHead(200,{'Content-Type':path.endsWith('.css')?'text/css':'text/javascript'}).end(bytes);}catch{res.writeHead(404).end();}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await engine.launch({headless:true}),page=await browser.newPage();page.setDefaultTimeout(2000);
 const errors=[];page.on('pageerror',e=>errors.push(e.message));t.after(async()=>{await browser.close();await new Promise(r=>server.close(r));assert.deepEqual(errors,[]);});
 await page.goto('http://127.0.0.1:'+server.address().port);
 await page.evaluate(async()=>{
  const {createAccountSettings}=await import('/account-settings.mjs');
  window.identity={origin:location.origin,userId:'10000000-0000-4000-8000-000000000001',generation:1,workspaceKey:'synthetic-settings'};
  window.calls=[];window.completed=[];window.gates={};window.fail={};window.gate=path=>{let release;gates[path]=new Promise(r=>release=r);return window.release=()=>{delete gates[path];release();};};
  window.values={session:{user:{id:identity.userId,email:'synthetic@example.invalid',providers:['email']},session:{realm:identity.origin}},onboarding:{onboarding:{version:1,status:'active',step:'welcome'}},config:{auth:{providers:{email:true,google:true},identity_linking:true}},privacy:{user_id:identity.userId,ai_processing:false,voice_transcription:false,disclosure:{version:'synthetic-v1',ai:{provider:'Synthetic AI'},voice:{provider:'Synthetic voice'}}}};
  window.request=async(path,options={})=>{
   const method=options.method||'GET';calls.push({path,method,owner:options.expectedUserID,generation:options.expectedGeneration,body:options.body});
   let result=structuredClone(path==='/config'?values.config:path==='/auth/session'?values.session:path==='/onboarding'?values.onboarding:path==='/privacy'?values.privacy:path==='/auth/email/password'?{user:values.session.user}:path==='/tokens?history=1'?{tokens:[],revoked:[]}:null);
   if(gates[method+' '+path])await gates[method+' '+path];if(fail[path])throw new Error('Synthetic unavailable '+path);
   if(path==='/privacy'&&method==='PUT'){values.privacy={...values.privacy,...options.body};result=structuredClone(values.privacy);}
   if(path==='/onboarding'&&method==='PUT'){values.onboarding.onboarding={...values.onboarding.onboarding,...options.body,version:2};result=structuredClone(values.onboarding);}
   completed.push({path,method});return result;
  };
  const drafts={read:async()=>null,save:async()=>{},remove:async()=>{}};
  window.makeSettings=()=>createAccountSettings({source:'web',root:document.querySelector('main'),getIdentity:()=>identity,request:(...args)=>request(...args),drafts,linkProvider:async()=>{values.session.user.providers=['email','google'];},onSignOut:()=>{identity=null;}});window.settings=makeSettings();
 });return page;
}
for(const engine of [chromium,webkit]){
 test(engine.name()+': account is usable before an unrelated guide response',async t=>{const page=await fixture(t,engine);await page.evaluate(()=>{gate('GET /onboarding');window.opening=settings.open();});await page.locator('.as-profile').waitFor();assert.equal(await page.evaluate(()=>calls.filter(c=>c.path==='/onboarding').length),1);await page.evaluate(async()=>{release();await opening;});});
 test(engine.name()+': cold Privacy can load while configuration and guide remain pending',async t=>{const page=await fixture(t,engine);await page.evaluate(()=>{gate('GET /config');gates['GET /onboarding']=gates['GET /config'];window.opening=settings.open({section:'privacy'});});await page.getByRole('switch',{name:'Allow AI processing',exact:true}).waitFor();assert.equal(await page.getByRole('switch',{name:'Allow AI processing',exact:true}).isEnabled(),true);await page.evaluate(async()=>{release();delete gates['GET /onboarding'];await opening;});});
 test(engine.name()+': repeated active opens join one in-flight load',async t=>{const page=await fixture(t,engine);await page.evaluate(()=>{gate('GET /onboarding');window.first=settings.open();window.second=settings.open({section:'security'});});await page.getByRole('button',{name:'Change password',exact:true}).waitFor();assert.deepEqual(await page.evaluate(()=>['/config','/auth/session','/onboarding'].map(path=>calls.filter(c=>c.path===path).length)),[1,1,1]);await page.evaluate(async()=>{release();await Promise.all([first,second]);});await page.waitForFunction(()=>completed.some(c=>c.path==='/onboarding'));await page.evaluate(()=>settings.open({section:'account'}));assert.equal(await page.evaluate(()=>calls.filter(c=>c.path==='/auth/session').length),2);});
 test(engine.name()+': failed privacy revalidation cannot leave old permission controls usable',async t=>{const page=await fixture(t,engine);await page.evaluate(()=>settings.open({section:'privacy'}));await page.getByRole('switch',{name:'Allow AI processing',exact:true}).check();await page.getByRole('button',{name:'Account',exact:true}).click();await page.evaluate(()=>fail['/privacy']=true);await page.getByRole('button',{name:'Privacy',exact:true}).click();await page.getByText('Synthetic unavailable /privacy',{exact:true}).waitFor();assert.equal(await page.locator('[data-privacy-form] input:enabled').count(),0);assert.equal(await page.locator('[data-privacy-form] button[type=submit]:enabled').count(),0);});
 test(engine.name()+': background guide completion preserves a typed password node and focus',async t=>{const page=await fixture(t,engine);await page.evaluate(()=>{gate('GET /onboarding');window.opening=settings.open({section:'security'});});await page.getByRole('button',{name:'Change password',exact:true}).click();const field=page.getByLabel('New password',{exact:true});await field.fill('synthetic-unsent-password');await field.evaluate(n=>window.typed=n);await page.evaluate(async()=>{release();await opening;});assert.equal(await field.inputValue(),'synthetic-unsent-password');assert.equal(await field.evaluate(n=>n===typed&&n===document.activeElement),true);});
 test(engine.name()+': identity replacement retires old partial loads',async t=>{const page=await fixture(t,engine);await page.evaluate(()=>{gate('GET /auth/session');window.old=settings.open();identity={...identity,generation:2};values.session.user.email='new-synthetic@example.invalid';window.latest=settings.open();release();});await page.evaluate(()=>Promise.all([old,latest]));await page.getByText('new-synthetic@example.invalid',{exact:true}).waitFor();assert.equal(await page.getByText('synthetic@example.invalid',{exact:true}).count(),0);});
 test(engine.name()+': an uncertain privacy write revalidates untouched permissions before retry',async t=>{
  const page=await fixture(t,engine);await page.evaluate(async()=>{values.privacy.ai_processing=true;await settings.open({section:'privacy'});const original=request;request=async(path,options={})=>{if(path==='/privacy'&&options.method==='PUT'){values.privacy.ai_processing=false;throw new Error('Synthetic lost permission acknowledgement');}return original(path,options);};});
  await page.getByRole('switch',{name:'Allow audio transcription',exact:true}).check();await page.getByRole('button',{name:'Save permissions',exact:true}).click();await page.getByText('Synthetic lost permission acknowledgement',{exact:true}).waitFor();
  assert.equal(await page.getByRole('switch',{name:'Allow AI processing',exact:true}).isChecked(),false);assert.equal(await page.getByRole('switch',{name:'Allow audio transcription',exact:true}).isChecked(),true);
 });
 test(engine.name()+': selecting Privacy before identity completes does not fetch it twice',async t=>{
  const page=await fixture(t,engine);await page.evaluate(()=>{gate('GET /auth/session');window.opening=settings.open();});
  await page.getByRole('button',{name:'Privacy',exact:true}).click({timeout:6000});
  await page.waitForFunction(()=>calls.some(c=>c.path==='/privacy'));await page.evaluate(async()=>{release();await opening;});await page.getByRole('switch',{name:'Allow AI processing',exact:true}).waitFor();assert.equal(await page.evaluate(()=>calls.filter(c=>c.path==='/privacy').length),1);
 });
 test(engine.name()+': successful account writes invalidate reusable identity details',async t=>{
  const page=await fixture(t,engine);await page.evaluate(()=>settings.open({section:'security'}));await page.getByRole('button',{name:'Change password',exact:true}).click();await page.getByLabel('New password',{exact:true}).fill('synthetic-updated-password');await page.getByLabel('Confirm password',{exact:true}).fill('synthetic-updated-password');await page.getByRole('button',{name:'Save password',exact:true}).click();await page.getByText('Password updated.',{exact:true}).waitFor();await page.evaluate(()=>settings.open({section:'account'}));assert.equal(await page.evaluate(()=>calls.filter(c=>c.path==='/auth/session').length),2);
 });

 test(engine.name()+': a background identity read cannot undo completed provider linking',async t=>{
  const page=await fixture(t,engine);await page.evaluate(()=>settings.open({section:'security'}));await page.waitForFunction(()=>completed.some(c=>c.path==='/onboarding'));
  await page.evaluate(()=>{gate('GET /auth/session');window.opening=settings.open({section:'security'});});await page.waitForFunction(()=>calls.filter(c=>c.path==='/auth/session').length===2);await page.evaluate(()=>{window.releaseOld=release;delete gates['GET /auth/session'];});
  await page.getByRole('button',{name:'Link Google',exact:true}).click();await page.getByText('Sign-in methods refreshed from the service.',{exact:true}).waitFor();await page.evaluate(async()=>{releaseOld();await opening;});assert.equal(await page.getByRole('button',{name:'Link Google',exact:true}).count(),0);
 });

 test(engine.name()+': explicit navigation leaves a dirty Privacy form without losing its draft',async t=>{
  const page=await fixture(t,engine);await page.evaluate(()=>settings.open({section:'privacy'}));await page.getByRole('switch',{name:'Allow AI processing',exact:true}).check();await page.evaluate(()=>settings.open({section:'account'}));await page.locator('.as-profile').waitFor();await page.evaluate(()=>settings.open({section:'privacy'}));assert.equal(await page.getByRole('switch',{name:'Allow AI processing',exact:true}).isChecked(),true);
 });
 test(engine.name()+': explicit navigation leaves a typed developer name',async t=>{
  const page=await fixture(t,engine);
  await page.evaluate(async()=>{values.config.capabilities={cli_knowledge_read:true};await settings.open({section:'developer'});});
  await page.locator('[data-developer-create-open]').click();
  await page.locator('[data-developer-create-dialog] #as-developer-name').fill('Synthetic unsent terminal');
  await page.evaluate(()=>settings.open({section:'security'}));
  await page.getByRole('button',{name:'Change password',exact:true}).waitFor();
  assert.equal(await page.locator('[data-developer-create-dialog][open]').count(),0);
 });

 test(engine.name()+': account, origin, workspace and sign-out boundaries retire pending Privacy',async t=>{
  const page=await fixture(t,engine);
  for(const boundary of ['account','origin','workspace','signout']){
   await page.evaluate(async()=>{settings.dispose();identity={origin:location.origin,userId:'10000000-0000-4000-8000-000000000001',generation:1,workspaceKey:'synthetic-settings'};values.session.user={id:identity.userId,email:'old-synthetic@example.invalid',providers:['email']};values.session.session.realm=identity.origin;values.privacy.user_id=identity.userId;values.privacy.ai_processing=true;settings=makeSettings();await settings.open({section:'privacy'});gate('GET /privacy');window.retired=document.querySelector('[data-privacy-form]');window.old=settings.open({section:'privacy'});});
   await page.evaluate(async boundary=>{identity=boundary==='signout'?null:{...identity,...(boundary==='account'?{userId:'20000000-0000-4000-8000-000000000002'}:boundary==='origin'?{origin:'https://synthetic-settings.example.invalid'}:{workspaceKey:'synthetic-next-workspace'})};if(identity){values.session.user={id:identity.userId,email:'new-synthetic@example.invalid',providers:['email']};values.session.session.realm=identity.origin;values.privacy.user_id=identity.userId;values.privacy.ai_processing=false;}const latest=settings.open({section:'privacy'});release();await Promise.all([old,latest]);},boundary);
   assert.equal(await page.evaluate(()=>retired.isConnected),false);
   if(boundary==='signout')assert.equal(await page.locator('[data-privacy-form]').count(),0);else assert.equal(await page.getByRole('switch',{name:'Allow AI processing',exact:true}).isChecked(),false);
  }
 });

 test(engine.name()+': an offscreen Privacy draft does not block Account guide updates',async t=>{
  const page=await fixture(t,engine);await page.evaluate(()=>settings.open({section:'privacy'}));await page.getByRole('switch',{name:'Allow AI processing',exact:true}).check();await page.evaluate(()=>{values.onboarding.onboarding.status='completed';gate('GET /onboarding');window.opening=settings.open({section:'account'});});await page.locator('.as-profile').waitFor();await page.evaluate(async()=>{release();await opening;});await page.waitForFunction(()=>{const button=document.querySelector('.as-row [data-guide-restart]');return button&&!button.disabled;});
 });

}
