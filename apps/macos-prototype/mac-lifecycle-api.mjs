import {join,relative,isAbsolute} from 'node:path';
import {realpathSync,writeFileSync,existsSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {exportWorkspace,verifyWorkspaceExport,removeExportedWorkspace,assertResetReady,lifecycleSummary,assertSupportedWorkspace} from './lifecycle.mjs';
const fail=(message,status=409,code)=>Object.assign(new Error(message),{status,code});
export class MacLifecycleAPI{
 constructor({root,account,getStore,agentHost,isLifecycleBusy=()=>false,freeze=()=>{},finalize=()=>{},returning=()=>{},clearConnectionSecrets=async()=>{}}){Object.assign(this,{root,account,getStore,agentHost,isLifecycleBusy,freeze,finalize,returning,clearConnectionSecrets});this.receipts=new Map();}
 #updateHold=null;
 get updateHeld(){return this.#updateHold!==null;}
 releaseUpdate(token){
  if(!this.#updateHold||this.#updateHold.token!==token)return false;
  clearTimeout(this.#updateHold.expires);
  this.#updateHold=null;this.agentHost.restartPaused=false;
  return true;
 }
 async holdUpdate(verify){
  const unavailable=()=>fail('This Mac is already preparing to restart.',409,'update_hold_unavailable');
  if(this.isLifecycleBusy()||this.updateHeld||this.agentHost.restartPaused)throw unavailable();
  // Let the current claim finish and prevent the next poll from starting.
  this.agentHost.restartPaused=true;
  try{
   if(!await this.agentHost.waitForIdle(3000))throw fail('This Mac is still checking for Agent work. Try again.',409,'update_agent_poll_timeout');
   if(this.isLifecycleBusy())throw unavailable();
   verify();
   const token=randomUUID(),expires=setTimeout(()=>this.releaseUpdate(token),12000);expires.unref();
   this.#updateHold={token,expires};
   return token;
  }finally{if(!this.updateHeld)this.agentHost.restartPaused=false;}
 }
 async handle(method,path,input,{store,epoch,native=false}){
  const account=this.account,current=()=>this.getStore()===store&&account.epoch===epoch&&(account.status==='local_archive'||account.current(epoch,store));
  const signedOut=account.status==='signed_out'&&account.epoch===epoch&&this.getStore()===store;
  if(method==='POST'&&['/api/lifecycle/update-hold','/api/lifecycle/update-release'].includes(path)){
   if(!native)throw fail('Use this action in the Mac app.',403);
   const verifyOwner=()=>{
    if(!(account.status==='signed_out'&&account.epoch===epoch&&this.getStore()===store)
      &&(!current()||!['signed_in','local_archive'].includes(account.status)))throw fail('The workspace changed.',409,'workspace_changed');
   };
   verifyOwner();
   if(path.endsWith('release'))return {released:this.releaseUpdate(input.hold)};
   const verifyIdle=()=>{
    verifyOwner();
    const {activeRuns,pendingReceipts}=lifecycleSummary(store,account);
    if(activeRuns||pendingReceipts)throw fail('Finish active work before installing an update.',409,'update_work_pending');
   };
   verifyIdle();
   return {hold:await this.holdUpdate(verifyIdle)};
  }
  if(signedOut){if(method==='GET'&&path==='/api/lifecycle/inventory')return {inspectionAvailable:false,account:null};if(method==='POST'&&path==='/api/lifecycle/prepare'&&native)return {kept:true,inspectionAvailable:false,activeRuns:0};}
  if(!current()||!['local_archive','signed_in'].includes(account.status))throw fail('Sign in to inspect this Mac.',401);
  if(method==='GET'&&path==='/api/lifecycle/inventory')return {...lifecycleSummary(store,account),localArchive:account.status==='local_archive',exportAvailable:account.status==='signed_in'};
  if(!native)throw fail('Use this action in the Mac app.',403);
  const keepDraft=()=>{
   if(input.draft!==undefined){
    if(typeof input.draft?.text!=='string'||input.draft.text.length>40000||Buffer.byteLength(JSON.stringify(input.draft))>128*1024)throw fail('This unsent draft could not be kept. Keep Tormie open.',400);
    store.data.reinstallDraft={text:input.draft.text,envelope:structuredClone(input.draft.envelope||{recipient_agent_ids:[],mentions:[],dispatch_mode:'none'}),at:new Date().toISOString()};
   }
  };
  if(method==='POST'&&path==='/api/lifecycle/prepare'){keepDraft();store.save();if(input.intent==='uninstall')this.returning('kept');return {...lifecycleSummary(store,account),kept:true};}
  if(method==='POST'&&path==='/api/lifecycle/export'){
   const localOnly=account.status==='local_archive'&&!store.data.owner&&!account.session&&store.directory===this.root;
   if(!localOnly&&account.status!=='signed_in')throw fail('Sign in to export your account’s local desk. The local archive stays separate.',401);
   if(typeof input.destination!=='string'||input.destination.length>4096)throw fail('Choose a local archive destination.',400);
   keepDraft();store.save();const receipt=exportWorkspace(store.directory,input.destination,{localOnly});
   if(!current())throw fail('The account changed. Its archive is kept.');
   if(!localOnly)this.receipts.set(receipt.id,{...receipt,epoch,workspace:account.workspaceKey});
   return {verified:true,receipt:receipt.id,files:receipt.files,bytes:receipt.bytes};
  }
  if(method==='POST'&&path==='/api/lifecycle/reset'){
   const receipt=this.receipts.get(input.receipt);
   if(!receipt||receipt.epoch!==epoch||receipt.workspace!==account.workspaceKey||receipt.source!==realpathSync(store.directory))throw fail('Export this workspace before clearing this Mac.');
   if(account.status!=='signed_in'||store.data.owner?.id!==account.session?.user.id||store.data.owner?.origin!==account.origin)throw fail('The local account ownership could not be verified.');
   const realm=realpathSync(join(this.root,'accounts')),scope=relative(realm,realpathSync(store.directory));
   if(!scope||scope.startsWith('..')||isAbsolute(scope)||scope.includes('/'))throw fail('Only this account’s local workspace can be cleared.');
   assertSupportedWorkspace(store.directory);
   assertResetReady(lifecycleSummary(store,account));
   verifyWorkspaceExport(null,receipt);
   this.freeze(true);let hostRevoked=false,sessionRevoked=false;
   try{
    if(!current())throw fail('The account changed before cleanup.');
    // Save a final archive automatically if background sync refreshed the cache after the first export.
    store.save();let finalReceipt=receipt;
    try{verifyWorkspaceExport(store.directory,receipt);}catch{
     finalReceipt=exportWorkspace(store.directory,receipt.archive.replace(/\.tormiearchive$/,'')+'-latest-'+Date.now()+'.tormiearchive');
    }
    assertResetReady(lifecycleSummary(store,account));
    // Clear only this workspace’s scoped MCP grants while metadata and sign-in remain recoverable.
    await this.clearConnectionSecrets(store);
    if(!current())throw fail('The account changed. Local data is kept.');
    const host=store.data.agentHostID;
    if(host){
     let result;
     try{result=await account.signedInRequest('agent-hosts/'+encodeURIComponent(host),{method:'DELETE'},epoch);}
     catch(error){
      // The previous service checks account + enrolling session before this code.
      // Its exact rejection is an authoritative already-revoked acknowledgement.
      if(error.status!==403||error.code!=='host_revoked')throw error;
      result={ok:true};
     }
     if(result.ok!==true)throw fail('Device sign-out was not acknowledged. Local data is kept.');hostRevoked=true;
    }
    if(!current())throw fail('The account changed. Local data is kept.');
    // Do not use fire-and-forget AccountSync.signOut for a destructive operation.
    const session=account.session;
    await account.vault.clear();
    const result=await account.request(account.origin,'auth/logout',{method:'POST',body:{},token:session.token,owner:session.user.id});
    if(result.ok!==true)throw fail('Session sign-out was not acknowledged. Local data is kept.');
    sessionRevoked=true;
    if(!current())throw fail('The account changed. Local data is kept.');
    // All asynchronous writers lose their lease before the verified directory is removed.
    account.close();account.epoch++;account.session=null;account.status='signed_out';
    account.settings.mode='signed_out';account.settings.requiresSignIn=true;account.saveSettings();
    verifyWorkspaceExport(store.directory,finalReceipt);
    writeFileSync(join(this.root,'last-local-reset.json'),JSON.stringify({at:new Date().toISOString(),hostRevoked,sessionRevoked,archiveVerified:true}),{mode:0o600});
    const cleared=removeExportedWorkspace(store.directory,finalReceipt);
    this.finalize();return {...cleared,quit:true};
   }catch(error){
    if(hostRevoked){store.data.agentHostRevoked=true;if(existsSync(store.directory))store.save();}
    if(sessionRevoked){account.status='signed_out';account.session=null;}
    else if(account.session&&account.vault.save){try{await account.vault.save(account.session);}catch{/* The desk and metadata remain; Keychain retry is explicit. */}}
    this.freeze(false);throw error;
   }
  }
  throw fail('This Mac action was not found.',404);
 }
}
