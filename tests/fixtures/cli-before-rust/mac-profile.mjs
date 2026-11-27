import {readFile,mkdir,open,unlink} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {homedir} from 'node:os';
import {createHash,randomUUID} from 'node:crypto';
import {TormieClient,apiOrigin} from '../../../packages/cli/client.mjs';
import {CliError} from './catalog.mjs';
import {KeychainVault,defaultVault} from './keychain.mjs';
import {selectMacApp} from './installation.mjs';
const scopes=['records:read','messages:read','space:read'];
const normal=value=>String(value??'').trim().toLowerCase();
const identity=(a,b)=>a?.id===b?.id&&normal(a?.email)&&normal(a.email)===normal(b?.email);
const failure=(code,message,next,status=409)=>new CliError(code,message,next,status);
const safe=value=>({connected:value?.state==='connected',stored:!!value,state:value?.state||'not_configured',...(value?{account:value.user,origin:value.origin,expires_at:value.expires_at,scopes:value.scopes||[]}:{} )});
export async function readMacAccount(appPath,{baseUrl}={}){
 const app=await selectMacApp(appPath),resources=join(app,'Contents/Resources');
 try{
  const packaged=JSON.parse(await readFile(join(resources,'runtime.json'),'utf8'));
  const preserved=await new KeychainVault().operation('app-settings');
  const runtime={...packaged,...preserved};
  const origin=apiOrigin(baseUrl??process.env.TORMIE_SERVICE_URL??runtime.service);
  const state=JSON.parse(await readFile(join(process.env.TORMIE_PROTO_DATA??runtime.data??join(homedir(),'Library/Application Support/Tormie Pi Prototype'),'account-state.json'),'utf8'));
  if(state.mode!=='account'||state.requiresSignIn!==false)throw Error();
  const namespace=process.env.TORMIE_SESSION_NAMESPACE??runtime.sessionNamespace;
  if(namespace!==undefined&&!/^[a-zA-Z0-9_-]{1,80}$/.test(namespace))throw Error();
  const suffix=namespace?'.profile.'+createHash('sha256').update(namespace).digest('hex'):'';
  const session=await new KeychainVault(join(resources,'TormieSessionVault'),'com.cubxxw.tormie.pi-prototype.session.'+origin+suffix).read();
  if(!session||normal(state.lastEmail)!==normal(session.user?.email)||session.origin!==origin||!session.token?.startsWith('tms_')||!identity(session.user,{id:session.user?.id,email:session.verifiedEmail})||!(Date.parse(session.expiresAt)>Date.now()))throw Error();
  return {...session,origin,appPath:app};
 }catch{throw failure('mac_account_unavailable','A verified saved Mac account could not be opened.','Open the signed Tormie app and sign in at the intended service, then retry auth connect. Use --base-url for an explicit service override.',401);}
}
export class MacProfile {
 constructor({vault=defaultVault(),readApp=readMacAccount,lockPath=join(homedir(),'.local/state/tormie-cli/profile.lock')}={}){this.vault=vault;this.readApp=readApp;this.lockPath=lockPath;}
 async locked(operation){
  if(!this.vault)throw failure('keychain_unavailable','A Mac Keychain helper is required.','Use the bundled Mac CLI or install its helper.',503);
  await mkdir(dirname(this.lockPath),{recursive:true,mode:0o700});let handle;
  try{handle=await open(this.lockPath,'wx',0o600);await handle.writeFile(JSON.stringify({pid:process.pid,created_at:new Date().toISOString()}));}
  catch(error){if(error.code==='EEXIST')throw failure('profile_busy','Another profile connection is active.','Wait for it to finish. Recover a stale lock only after verifying its recorded process has ended.');throw error;}
  try{return await operation();}finally{await handle.close();await unlink(this.lockPath);}
 }
 async stored(){return this.vault?await this.vault.read():null;}
 async appProof(path,options={}){
  const app=await this.readApp(path,options);
  if(apiOrigin(app.origin)!==app.origin||!app.token?.startsWith('tms_')||!identity(app.user,{id:app.user?.id,email:app.verifiedEmail})||!(Date.parse(app.expiresAt)>Date.now()))throw failure('workspace_mismatch','The saved Mac identity could not be verified.','Sign in to the intended Mac account first.');
  if((options.baseUrl && apiOrigin(options.baseUrl)!==app.origin) ||
     (options.expectedUserId && options.expectedUserId!==app.user.id) ||
     (options.expectedEmail && normal(options.expectedEmail)!==normal(app.user.email))){
   throw failure('workspace_mismatch','The requested account differs from the verified Mac account.','Check the expected account before connecting.');
  }
  const client=new TormieClient({baseUrl:app.origin,token:app.token,expectedUserId:app.user.id});
  const current=await client.session();
  if(!identity(app.user,current.user))throw failure('workspace_mismatch','The requested account differs from the verified Mac account.','Check the expected account before connecting.');
  return {client,user:current.user,origin:app.origin,appPath:app.appPath||path};
 }
 async verify(profile){
  if(profile?.state!=='connected')throw failure('profile_pending','CLI token delivery or revocation is unresolved.','Use auth status and auth disconnect to reconcile before reconnecting.');
  if(!profile.token?.startsWith('tmk_')||!profile.user?.id||apiOrigin(profile.origin)!==profile.origin)throw failure('profile_invalid','The saved CLI profile is invalid.','Disconnect and explicitly connect again.');
  if(!(Date.parse(profile.expires_at)>Date.now()))throw failure('profile_expired','The saved CLI token expired.','Run auth connect to refresh the same verified account.',401);
  const client=new TormieClient({baseUrl:profile.origin,token:profile.token,expectedUserId:profile.user.id});const session=await client.session();
  if(!session.user?.id)throw failure('profile_revoked','The saved CLI token was revoked.','Reconnect explicitly.',401);
  if(!identity(profile.user,session.user)||session.token?.kind!=='api')throw failure('workspace_mismatch','The CLI profile identity changed.','Disconnect and inspect the intended account.');
  if(scopes.some(x=>!session.token.scopes?.includes(x))||session.token.scopes.some(x=>!scopes.includes(x)))throw failure('profile_scopes_changed','The CLI token no longer has the expected read-only grant.','Reconnect explicitly; do not broaden access automatically.',403);
  return client;
 }
 async authority({baseUrl,token}={}){
  if(token!==undefined)return {baseUrl,token};
  const profile=await this.stored();if(!profile)return {baseUrl,token};
  if(baseUrl&&apiOrigin(baseUrl)!==profile.origin)throw failure('profile_origin_mismatch','The explicit service differs from the saved CLI profile.','Supply an explicit token for that service, or disconnect and connect the intended account.');
  try{await this.verify(profile);}catch(error){if(error.status===401)throw failure('profile_revoked','The saved CLI token is expired or revoked.','Explicitly reconnect the same verified Mac account.',401);throw error;}
  return {baseUrl:profile.origin,token:profile.token,expectedUserId:profile.user.id,expectedEmail:profile.user.email};
 }
 async status(){
  const profile=await this.stored();if(!profile)return safe(null);
  try{await this.verify(profile);return {...safe(profile),state:'verified'};}
  catch(error){return {...safe(profile),connected:false,state:profile.state!=='connected'?profile.state:error.code==='profile_expired'?'expired':error.status===401?'revoked':'unavailable',code:error.code||'verification_unavailable'};}
 }
 async revoke(proof,profile){
  let id=profile.token_id;
  if(!id){const listing=await proof.client.request('/tokens');if(!Array.isArray(listing.tokens))throw Error('Token inventory unavailable');const rows=listing.tokens.filter(row=>row.name===profile.marker);if(!rows.length)return false;if(rows.length!==1)return false;id=rows[0].id;}
  await proof.client.request('/tokens/'+encodeURIComponent(id),{method:'DELETE'});return true;
 }
 async connect(path,options={}){return this.locked(async()=>{
  const proof=await this.appProof(path,options),previous=await this.stored();
  if(previous&&(previous.origin!==proof.origin||!identity(previous.user,proof.user)))throw failure('profile_account_conflict','A different CLI account is already linked.','Disconnect that profile before selecting another account.');
  if(previous?.state==='connected'){try{await this.verify(previous);return {...safe(previous),reused:true};}catch(error){if(!['profile_expired','profile_revoked'].includes(error.code)&&error.status!==401)throw error;}}
  if(previous&&previous.state!=='connected')throw failure('profile_pending','A previous token outcome is unresolved.','Run auth disconnect to reconcile its exact issuance marker before reconnecting.');
  const pending={format:1,state:'issuing',origin:proof.origin,user:{id:proof.user.id,email:proof.user.email},app_path:proof.appPath||path,marker:'Tormie CLI '+randomUUID(),scopes};
  await this.vault.save(pending);let issued;
  try{issued=await proof.client.request('/tokens',{method:'POST',body:{name:pending.marker,scopes,expires_in_days:30}});}
  catch(error){if(error.status>=400&&error.status<500&&error.status!==408){await this.vault.clear();throw failure('token_issuance_rejected','The service rejected CLI token creation.','Check the verified account and request before explicitly trying again.',error.status);}
   let revoked=false;try{revoked=await this.revoke(proof,pending);if(revoked)await this.vault.clear();}catch{/* Preserve pending marker for exact reconciliation. */}throw failure('token_issuance_unconfirmed','Token issuance was not confirmed.','Do not retry issuance blindly. Run auth disconnect to reconcile the saved marker; then connect again.',503);}
  const profile={...pending,state:'connected',token:issued.token,token_id:issued.id,expires_at:issued.expires_at};
  try{await this.verify(profile);await this.vault.save(profile);}
  catch(error){let revoked=false;try{revoked=await this.revoke(proof,profile);if(revoked)await this.vault.clear();}catch{/* Pending marker still prevents new token creation. */}throw failure('profile_persistence_failed','The new CLI credential could not be securely retained.','Run auth status; reconcile any pending token before reconnecting.',503);}
  return safe(profile);
 });}
 async disconnect(){return this.locked(async()=>{
  const profile=await this.stored();if(!profile)return {local_cleared:true,revoked:true};
  let revoked=false;
  try {
   const expected={baseUrl:profile.origin,expectedUserId:profile.user.id,expectedEmail:profile.user.email};
   const proof=await this.appProof(profile.app_path,expected).catch(error=>{
    if(profile.app_path && error.code==='mac_app_missing')return this.appProof(undefined,expected);
    throw error;
   });
   revoked=await this.revoke(proof,profile);
  } catch { /* Do not revoke through a different or unavailable account. */ }
  if(revoked)await this.vault.clear();else{const {token,...pending}=profile;await this.vault.save({...pending,state:'revocation_pending'});}
  return {local_cleared:true,revoked,...(!revoked?{next_action:'Server revocation is unconfirmed; retry auth disconnect with the same signed-in Mac account before reconnecting.'}:{})};
 });}
}
