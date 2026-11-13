import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync,statSync,unlinkSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {generateKeyPairSync} from 'node:crypto';
import {Store} from '../../server/store.mjs';
import {OAuthBroker} from '../../server/oauth.mjs';
import {backupWorkspace,verifyRestoredWorkspace} from '../../scripts/backup.mjs';

test('Apple deletion credentials stay encrypted, revoke exact client token, and survive verified backup',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'tormie-apple-delete-'));const store=new Store(join(directory,'live'));t.after(()=>{store.close();rmSync(directory,{recursive:true,force:true});});
 const user=store.createUser('apple-delete@example.invalid','synthetic-password');store.resolveIdentity({provider:'apple',subject:'synthetic-apple-subject',email:user.email,email_verified:true},user.id);
 const {privateKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'});const config={apple:{client_id:'synthetic.client',team_id:'SYNTHETIC',key_id:'KEYID',private_key:privateKey.export({type:'pkcs8',format:'pem'})}};
 let calls=0;const oauth=new OAuthBroker({store,config,fetchImpl:async(url,options)=>{calls++;assert.equal(url,'https://appleid.apple.com/auth/revoke');const body=new URLSearchParams(options.body);assert.equal(body.get('token'),'synthetic-refresh-secret');assert.equal(body.get('token_type_hint'),'refresh_token');assert.equal(body.get('client_id'),'synthetic.client');assert.ok(body.get('client_secret'));return new Response('',{status:200});}});
 await assert.rejects(oauth.revokeApple(user.id),e=>e.code==='apple_reauthentication_required');assert.equal(calls,0);
 oauth.retainApple(user.id,{refresh_token:'synthetic-refresh-secret'},'synthetic.client');
 oauth.retainApple(user.id,{access_token:'synthetic-short-access'},'synthetic.client');
 const stored=store.db.prepare('SELECT credentials FROM apple_credentials WHERE user_id=?').get(user.id).credentials;assert.ok(!stored.includes('synthetic-refresh-secret'));assert.equal(statSync(join(store.directory,'apple-credentials.key')).mode&0o777,0o600);
 const backup=join(directory,'snapshot');const manifest=await backupWorkspace(store.directory,backup);assert.equal(manifest.apple_key_copied,true);assert.equal(readFileSync(join(backup,'apple-credentials.key')).length,32);await verifyRestoredWorkspace(backup);
 await oauth.revokeApple(user.id);assert.equal(calls,1);
});
test('failed Apple revocation preserves credentials and never declares completion',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'tormie-apple-fail-'));const store=new Store(directory);t.after(()=>{store.close();rmSync(directory,{recursive:true,force:true});});
 const user=store.createUser('apple-fail@example.invalid','synthetic-password');store.resolveIdentity({provider:'apple',subject:'synthetic-apple-fail',email:user.email,email_verified:true},user.id);
 const {privateKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'});const oauth=new OAuthBroker({store,config:{apple:{client_id:'synthetic.client',team_id:'SYNTHETIC',key_id:'KEYID',private_key:privateKey.export({type:'pkcs8',format:'pem'})}},fetchImpl:async()=>new Response('{}',{status:400})});
 oauth.retainApple(user.id,{refresh_token:'synthetic-refresh-secret'},'synthetic.client');await assert.rejects(oauth.revokeApple(user.id),e=>e.code==='apple_revocation_failed');assert.equal(store.publicUser(user.id).id,user.id);assert.ok(store.db.prepare('SELECT 1 FROM apple_credentials WHERE user_id=?').get(user.id));
});

test('a missing Apple key is never recreated over retained ciphertext and deletion fails closed',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'tormie-apple-missing-key-')),store=new Store(join(directory,'live'));t.after(()=>{store.close();rmSync(directory,{recursive:true,force:true});});
 const user=store.createUser('apple-key@example.invalid','synthetic-password');store.resolveIdentity({provider:'apple',subject:'synthetic-missing-key',email:user.email,email_verified:true},user.id);const original=store.createRecord(user.id,{text:'Synthetic retained original'},'key-original');
 const oauth=new OAuthBroker({store,config:{},fetchImpl:async()=>{throw new Error('Must not call Apple without a decryptable credential');}});oauth.retainApple(user.id,{refresh_token:'synthetic-durable-refresh'},'synthetic.client');const key=join(store.directory,'apple-credentials.key');unlinkSync(key);
 await assert.rejects(oauth.revokeApple(user.id),e=>e.code==='apple_credential_unavailable');assert.equal(existsSync(key),false);assert.equal(store.getRecord(user.id,original.id).record.text,'Synthetic retained original');
 assert.throws(()=>oauth.retainApple(user.id,{refresh_token:'synthetic-replacement-refresh'},'synthetic.client'));assert.equal(existsSync(key),false);
 await assert.rejects(backupWorkspace(store.directory,join(directory,'broken-snapshot')),/Apple credential key/);assert.equal(existsSync(key),false);
});
