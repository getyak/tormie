import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApplication} from '../../server/http.mjs';
import {configuration} from '../../server/config.mjs';
import {TormieClient} from '../../packages/cli/client.mjs';
import {runCli} from '../fixtures/cli-before-rust/index.mjs';
import {CliError} from '../fixtures/cli-before-rust/catalog.mjs';
async function fixture(t){
 const root=await mkdtemp(join(tmpdir(),'tormie-cli-mac-profile-'));
 const app=createApplication({config:configuration({TORMIE_DATA_DIR:root})});const server=createServer(app.handle);await new Promise(r=>server.listen(0,'127.0.0.1',r));
 t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));await app.close();await rm(root,{recursive:true,force:true});});
 const user=app.store.createUser('synthetic-mac-cli@example.invalid','synthetic-password'),origin=`http://127.0.0.1:${server.address().port}`,session=app.store.issueSession(user.id);
 let value=null,failSave=false;
 const vault={read:async()=>value,save:async v=>{if(failSave&&v.state==='connected')throw Error('Synthetic Keychain failure');value=structuredClone(v);},clear:async()=>{value=null;}};
 const appAccount={origin,user,token:session.token,expiresAt:session.expires_at,verifiedEmail:user.email};
 const {MacProfile}=await import('../fixtures/cli-before-rust/mac-profile.mjs');
 const profile=new MacProfile({vault,lockPath:join(root,'profile.lock'),readApp:async()=>appAccount});
 return {app,user,origin,session,vault,profile,appAccount,failSave:()=>{failSave=true;},stored:()=>value};
}
test('explicit Mac connect issues a separate read-only token and never returns a credential',async t=>{
 const f=await fixture(t);const result=await f.profile.connect('/synthetic/Tormie.app',{expectedEmail:f.user.email});
 assert.equal(result.connected,true);assert.equal(result.account.id,f.user.id);assert.doesNotMatch(JSON.stringify(result),/tm[ks]_/);
 const saved=f.stored();assert.match(saved.token,/^tmk_/);assert.notEqual(saved.token,f.session.token);assert.deepEqual([...saved.scopes].sort(),['messages:read','records:read','space:read']);
 const client=new TormieClient(await f.profile.authority({}));assert.equal((await client.session()).user.id,f.user.id);assert.equal(client.expectedUserId,f.user.id);
 assert.equal((await new TormieClient({baseUrl:f.origin,token:f.session.token}).session()).user.id,f.user.id);
 const again=await f.profile.connect('/synthetic/Tormie.app',{});assert.equal(again.reused,true);
 assert.equal(f.app.store.db.prepare("SELECT count(*) n FROM sessions WHERE user_id=? AND kind='api'").get(f.user.id).n,1);
});
test('identity and origin guards reject before issuing tokens, and explicit authority never falls back',async t=>{
 const f=await fixture(t);
 await assert.rejects(f.profile.connect('/synthetic/Tormie.app',{expectedEmail:'wrong@example.invalid'}),e=>e.code==='workspace_mismatch');
 f.appAccount.verifiedEmail='wrong@example.invalid';await assert.rejects(f.profile.connect('/synthetic/Tormie.app',{}),e=>e.code==='workspace_mismatch');f.appAccount.verifiedEmail=f.user.email;
 assert.equal(f.app.store.db.prepare("SELECT count(*) n FROM sessions WHERE kind='api'").get().n,0);
 await f.profile.connect('/synthetic/Tormie.app',{});
 await assert.rejects(f.profile.authority({baseUrl:'https://other.example.invalid'}),e=>e.code==='profile_origin_mismatch');
 assert.deepEqual(await f.profile.authority({baseUrl:'https://other.example.invalid',token:'tmk_explicit'}),{baseUrl:'https://other.example.invalid',token:'tmk_explicit'});
});
test('concurrent profile connections are serialized and persistence failure revokes exactly the new token',async t=>{
 const f=await fixture(t);f.failSave();
 const results=await Promise.allSettled([f.profile.connect('/synthetic/Tormie.app',{}),f.profile.connect('/synthetic/Tormie.app',{})]);
 assert.equal(results.filter(x=>x.status==='fulfilled').length,0);assert.ok(results.some(x=>x.reason.code==='profile_busy'));assert.ok(results.some(x=>x.reason.code==='profile_persistence_failed'));
 assert.equal(f.app.store.db.prepare("SELECT count(*) n FROM sessions WHERE kind='api'").get().n,0);assert.equal(f.stored(),null);
});
test('status verifies live token authority and disconnect preserves the Mac app session',async t=>{
 const f=await fixture(t);await f.profile.connect('/synthetic/Tormie.app',{});
 assert.equal((await f.profile.status()).state,'verified');
 const token=f.stored().token;f.app.store.db.prepare('DELETE FROM sessions WHERE kind=?').run('api');assert.equal((await f.profile.status()).state,'revoked');
 await assert.rejects(f.profile.authority({}),e=>e.code==='profile_revoked');
 const result=await f.profile.disconnect();assert.equal(result.local_cleared,true);assert.equal(f.stored(),null);
 assert.equal((await new TormieClient({baseUrl:f.origin,token:f.session.token}).session()).user.id,f.user.id);assert.ok(token);
});
test('saved Mac profile enables both knowledge and legacy reads with an expected UUID',async t=>{
 const f=await fixture(t);await f.profile.connect('/synthetic/Tormie.app',{});
 const note=f.app.store.createRecord(f.user.id,{text:'Synthetic profile-backed note.'},'profile-note');
 const a=await runCli(['search','--query','profile-backed'],{profile:f.profile});assert.equal(a.items[0].ref.record_id,note.id);
 const b=await runCli(['notes','read','--id',note.id],{profile:f.profile});assert.equal(b.record.id,note.id);
 const status=await runCli(['auth','status'],{profile:f.profile});assert.equal(status.state,'verified');assert.doesNotMatch(JSON.stringify(status),/tm[ks]_/);
});
test('a definitive rejection clears issuance state and uncertain issuance requires explicit reconciliation',async t=>{
 const f=await fixture(t),original=f.profile.appProof.bind(f.profile);
 f.profile.appProof=async(...args)=>{const proof=await original(...args);f.app.store.db.prepare("DELETE FROM sessions WHERE kind='session'").run();return proof;};
 await assert.rejects(f.profile.connect('/synthetic/Tormie.app',{}),e=>e.code==='token_issuance_rejected');assert.equal(f.stored(),null);
});
test('lost token acknowledgement is reconciled by unique marker without creating another token',async t=>{
 const f=await fixture(t),original=f.profile.appProof.bind(f.profile);let issues=0;
 f.profile.appProof=async(...args)=>{const proof=await original(...args),request=proof.client.request.bind(proof.client);proof.client.request=async(path,options)=>{const result=await request(path,options);if(path==='/tokens'&&options?.method==='POST'){issues++;throw Object.assign(Error('lost synthetic acknowledgement'),{status:0});}return result;};return proof;};
 await assert.rejects(f.profile.connect('/synthetic/Tormie.app',{}),e=>e.code==='token_issuance_unconfirmed');assert.equal(issues,1);assert.equal(f.stored(),null);assert.equal(f.app.store.db.prepare("SELECT count(*) n FROM sessions WHERE kind='api'").get().n,0);
});
test('an uncertain zero-match marker blocks reissuance when an empty inventory cannot rule out a late commit',async t=>{
 const f=await fixture(t),original=f.profile.appProof.bind(f.profile);let issues=0;
 f.profile.appProof=async(...args)=>{const proof=await original(...args),request=proof.client.request.bind(proof.client);proof.client.request=async(path,options)=>{if(path==='/tokens'&&options?.method==='POST'){issues++;throw Object.assign(Error('unknown delivery'),{status:0});}return request(path,options);};return proof;};
 await assert.rejects(f.profile.connect('/synthetic/Tormie.app',{}),e=>e.code==='token_issuance_unconfirmed');assert.equal(f.stored().state,'issuing');
 await assert.rejects(f.profile.connect('/synthetic/Tormie.app',{}),e=>e.code==='profile_pending');assert.equal(issues,1);
 const cleared=await f.profile.disconnect();assert.equal(cleared.revoked,false);assert.equal(f.stored().state,'revocation_pending');
});
test('auth connect respects exported expected identity before creating a token',async t=>{
 const f=await fixture(t),prior=process.env.TORMIE_EXPECTED_EMAIL;process.env.TORMIE_EXPECTED_EMAIL='wrong@example.invalid';
 try{await assert.rejects(runCli(['auth','connect','--app','/synthetic/Tormie.app'],{profile:f.profile}),e=>e.code==='workspace_mismatch');assert.equal(f.app.store.db.prepare("SELECT count(*) n FROM sessions WHERE kind='api'").get().n,0);}
 finally{if(prior===undefined)delete process.env.TORMIE_EXPECTED_EMAIL;else process.env.TORMIE_EXPECTED_EMAIL=prior;}
});

test('an uncertain issuance marker survives an empty inventory and reconciles a late commit',async t=>{
 const f=await fixture(t),original=f.profile.appProof.bind(f.profile);let late;
 f.profile.appProof=async(...args)=>{const proof=await original(...args),request=proof.client.request.bind(proof.client);proof.client.request=async(path,options)=>{if(path==='/tokens'&&options?.method==='POST'){late=()=>request(path,options);throw Object.assign(Error('delayed upstream delivery'),{status:0});}return request(path,options);};return proof;};
 await assert.rejects(f.profile.connect('/synthetic/Tormie.app',{}));
 assert.equal((await f.profile.disconnect()).revoked,false);assert.equal(f.stored().state,'revocation_pending');
 await late();assert.equal(f.app.store.db.prepare("SELECT count(*) n FROM sessions WHERE kind='api'").get().n,1);
 assert.equal((await f.profile.disconnect()).revoked,true);assert.equal(f.stored(),null);
 assert.equal(f.app.store.db.prepare("SELECT count(*) n FROM sessions WHERE kind='api'").get().n,0);
});

test('Mac auth accepts equals syntax and rejects duplicate authority flags before issuance',async t=>{
 const f=await fixture(t);
 await assert.rejects(runCli(['auth','connect','--expected-email='+f.user.email,'--expected-email=wrong@example.invalid'],{profile:f.profile}),e=>e.code==='invalid_arguments');
 assert.equal(f.app.store.db.prepare("SELECT count(*) n FROM sessions WHERE kind='api'").get().n,0);
 assert.equal((await runCli(['auth','connect','--app=/synthetic/Tormie.app','--expected-email='+f.user.email,'--json'],{profile:f.profile})).connected,true);
});

test('disconnect after relocation revokes only with the original verified account', async t => {
 const f=await fixture(t),previous='/synthetic/Previous/Tormie.app';
 const other=f.app.store.createUser('another-synthetic-mac-cli@example.invalid','synthetic-password');
 const otherSession=f.app.store.issueSession(other.id);
 await f.profile.connect(previous,{});
 const attempted=[];
 let movedAccount={...f.appAccount,user:other,verifiedEmail:other.email,token:otherSession.token,expiresAt:otherSession.expires_at};
 f.profile.readApp=async (path, options) => {
  attempted.push([path, options.baseUrl, options.expectedUserId, options.expectedEmail]);
  if(path===previous)throw new CliError('mac_app_missing','App moved.');
  return {...movedAccount, appPath:'/synthetic/Applications/Tormie.app'};
 };
 assert.equal((await f.profile.disconnect()).revoked,false);
 assert.deepEqual(attempted,[[previous,f.origin,f.user.id,f.user.email],[undefined,f.origin,f.user.id,f.user.email]]);
 assert.equal(f.stored().state,'revocation_pending');
 assert.equal(f.app.store.db.prepare("SELECT count(*) n FROM sessions WHERE kind='api'").get().n,1);
 movedAccount=f.appAccount;
 assert.equal((await f.profile.disconnect()).revoked,true);
 assert.equal(f.stored(),null);
 assert.equal(f.app.store.db.prepare("SELECT count(*) n FROM sessions WHERE kind='api'").get().n,0);
});
