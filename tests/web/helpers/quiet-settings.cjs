const {createServer}=require('node:http');const {readFile}=require('node:fs/promises');const {resolve}=require('node:path');
async function settingsFixture(t,engine,{device=false,timeout=5000,privacy=false,unavailablePaths=[],hasTouch=false,viewport={width:1100,height:820}}={}){
 const server=createServer(async(req,res)=>{const path=new URL(req.url,'http://local').pathname;if(path==='/')return res.writeHead(200,{'Content-Type':'text/html'}).end('<!doctype html><html><head><style>html{font-size:14px}</style><meta name="viewport" content="width=device-width,initial-scale=1"><title>Synthetic quiet settings</title></head><body><button id="entry">Open settings</button></body></html>');try{const bytes=await readFile(resolve(__dirname,'../../../apps/web',path.slice(1)));res.writeHead(200,{'Content-Type':path.endsWith('.css')?'text/css':'text/javascript'}).end(bytes);}catch{res.writeHead(404).end();}});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const errors=[];
 let browser;
 t.after(async()=>{
  try {
   await browser?.close();
  } finally {
   await new Promise(resolve=>server.close(resolve));
  }
  require('node:assert/strict').deepEqual(errors,[]);
 });
 browser=await engine.launch({headless:true});
 const page=await browser.newPage({viewport,hasTouch});
 page.on('pageerror',error=>errors.push(error.message));
 page.setDefaultTimeout(timeout);
 await page.goto('http://127.0.0.1:'+server.address().port);
 await page.evaluate(async ({device,privacy})=>{const {createDesktopWorkspace}=await import('/desktop-workspace.mjs'),{WorkspaceDrafts}=await import('/workspace-drafts.mjs');window.identity={origin:location.origin,userId:'10000000-0000-4000-8000-000000000001',generation:1,workspaceKey:'synthetic:settings'};window.calls=[];window.signedOut=0;window.linked=[];window.more=0;window.drafts=new WorkspaceDrafts({getIdentity:()=>identity});window.deviceValue={replyLanguage:'auto',languages:[{code:'auto',label:'Automatic'},{code:'zh-Hans',label:'简体中文'}],syncLabel:'Up to date',total:42,lastSyncedAt:'2026-11-10T01:00:00Z',needsReview:0};window.deviceSettings=device?{read:()=>deviceValue,saveReplyLanguage:async(code,context)=>{calls.push({path:'device-language',code,owner:context.identity.userId});if(window.deviceGate)await deviceGate;if(context.isCurrent())deviceValue.replyLanguage=code;},synchronize:async()=>calls.push({path:'device-sync'})}:undefined;
 window.privacyValue={user_id:identity.userId,ai_processing:false,voice_transcription:false,disclosure:{version:'synthetic-v1',ai:{provider:'Synthetic AI provider',description:'Your request, bounded conversation context, selected sources and explicitly chosen images are sent only for requested replies. Tools have separate grants.'},voice:{provider:'Synthetic transcription provider',description:'Selected audio is sent for requested transcription. The original audio is preserved.'},terms:'Provider processing and retention follow the provider terms. Enabling a permission does not send existing records.'}};
 window.desktop=createDesktopWorkspace({getIdentity:()=>identity,drafts,deviceSettings,capabilities:{ai:false},onMoreSettings:()=>more++,onSignOut:()=>signedOut++,linkProvider:async(provider,context)=>linked.push({provider,owner:context.identity.userId}),request:async(path,options={})=>{calls.push({path,options:structuredClone(options)});if(window.unavailablePaths?.includes(path))throw Object.assign(new Error('Synthetic unavailable '+path),{status:503});if(window.gatePath===path)await window.gate;if(path==='/account/avatar'){
   window.avatar??={user_id:identity.userId,photo:'',tone:'sage',revision:0};
   if(options.method==='PUT'){
     if(options.body.revision!==avatar.revision)throw Object.assign(Error('Conflict'),{status:409});
     window.avatar={...avatar,...options.body,revision:avatar.revision+1};
   }
   return structuredClone(avatar);
 }if(path.startsWith('/auth/devices')&&window.devicesRequest)return window.devicesRequest(path,options);if(path==='/privacy'&&privacy){if(options.method==='PUT'){if(window.privacyConflict)throw Object.assign(new Error('Review the current processing disclosure.'),{status:409,code:'privacy_disclosure_changed'});if(window.failPrivacySave)throw Object.assign(new Error('Synthetic privacy write failed. Try again.'),{status:503});window.privacyValue={...privacyValue,...(options.body.chat_model?{chat_model:options.body.chat_model}:{}),ai_processing:options.body.ai_processing,voice_transcription:options.body.voice_transcription};}return structuredClone(privacyValue);}if(path==='/auth/account'&&options.method==='DELETE'){if(window.failAccountDelete)throw Object.assign(new Error('Synthetic account deletion was not confirmed.'),{status:503});return {deleted:true};}if(path==='/config')return {capabilities:{unified_capabilities:true},auth:{providers:{email:true,google:true},identity_linking:true}};if(path==='/auth/session')return {user:{id:identity.userId,email:'synthetic@example.invalid',email_verified:true,providers:['email']},session:{expires_at:'2027-12-10T00:00:00Z',realm:location.origin}};if(path==='/onboarding')return {onboarding:{version:1,status:'active',step:'welcome'}};if(path==='/auth/email/password')return {user:{id:options.expectedUserID,email:'synthetic@example.invalid',providers:['email']}};throw new Error('Unexpected synthetic route '+path);}});document.querySelector('#entry').onclick=()=>desktop.open('settings');},{device,privacy});
 await page.evaluate(paths=>{window.unavailablePaths=paths;},unavailablePaths);
 await page.locator('#entry').focus();await page.locator('#entry').press('Enter');await page.getByText('synthetic@example.invalid',{exact:true}).waitFor();return {page,errors};
}
module.exports={settingsFixture};
