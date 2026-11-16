import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,unlinkSync,existsSync,readFileSync,writeFileSync} from 'node:fs';
import {cp,readFile,rm,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createCipheriv,randomBytes,randomUUID} from 'node:crypto';
import {Store} from '../../server/store.mjs';
import {AgentModule} from '../../server/agents.mjs';
import {createConnectionRoutes} from '../../server/connections.mjs';
import {createApplication} from '../../server/http.mjs';
import {configuration} from '../../server/config.mjs';
import {AccountPrivacy} from '../../server/privacy.mjs';
import {backupWorkspace,verifyRestoredWorkspace} from '../../scripts/backup.mjs';

async function fixture(t,{status='pending'}={}){
 const root=mkdtempSync(join(tmpdir(),'tormie-nango-backup-')),directory=join(root,'live'),store=new Store(directory);
 const routes=createConnectionRoutes({store,agents:new AgentModule(store),config:{directory}});await routes.close();
 const key=readFileSync(join(directory,'connections.key'));
 store.db.prepare('INSERT INTO nango_connection_cleanup(id,owner_hash,payload,status,updated_at) VALUES(?,?,?,?,?)').run('synthetic-cleanup','synthetic-owner-hash','synthetic-encrypted-payload',status,new Date().toISOString());
 t.after(()=>{store.close();rmSync(root,{recursive:true,force:true});});
 return {root,directory,store,key};
}

for(const status of ['pending','watching','complete'])test('startup cannot replace a missing key while only '+status+' Nango cleanup remains',async t=>{
 const f=await fixture(t,{status});assert.equal(f.store.db.prepare('SELECT count(*) n FROM agent_connections').get().n,0);
 unlinkSync(join(f.directory,'connections.key'));let app;
 t.after(async()=>{await app?.close();});
 assert.throws(()=>{app=createApplication({store:f.store,config:configuration({TORMIE_DATA_DIR:f.directory}),startBackgroundWork:false});},/key|ENOENT/i);
 assert.equal(existsSync(join(f.directory,'connections.key')),false,'The retained encrypted cleanup must not receive a replacement key.');
});

test('keyless cleanup-only backup and restore reject absent keys even without a manifest key flag',async t=>{
 const f=await fixture(t);unlinkSync(join(f.directory,'connections.key'));
 const output=join(f.root,'invalid-backup');
 await assert.rejects(backupWorkspace(f.directory,output),/connection key/i);
 assert.equal(existsSync(output),false,'An invalid partial backup is removed.');
 const restored=join(f.root,'restored');await cp(f.directory,restored,{recursive:true});
 writeFileSync(join(restored,'manifest.json'),JSON.stringify({format:'tormie-server-backup-v1',connection_key_copied:false}),{mode:0o600});
 await assert.rejects(verifyRestoredWorkspace(restored),/connection key/i);
 assert.equal(existsSync(join(restored,'connections.key')),false);
});

test('cleanup-only encrypted data keeps its original private key across backup and restore',async t=>{
 const f=await fixture(t),backup=join(f.root,'backup'),restored=join(f.root,'restored');
 const manifest=await backupWorkspace(f.directory,backup);assert.equal(manifest.connection_key_copied,true);
 assert.deepEqual(await readFile(join(backup,'connections.key')),f.key);assert.equal((await stat(join(backup,'connections.key'))).mode&0o777,0o600);
 await cp(backup,restored,{recursive:true});assert.equal((await verifyRestoredWorkspace(restored)).restored,true);
 const copy=new Store(restored);try{assert.equal(copy.db.prepare('SELECT count(*) n FROM agent_connections').get().n,0);assert.equal(copy.db.prepare('SELECT payload FROM nango_connection_cleanup').get().payload,'synthetic-encrypted-payload');}finally{copy.close();}
 await rm(join(restored,'connections.key'));writeFileSync(join(restored,'manifest.json'),JSON.stringify({...manifest,connection_key_copied:false}));
 await assert.rejects(verifyRestoredWorkspace(restored),/connection key/i);
});

test('actual application startup queues encrypted pending Nango cleanup before deletion replay erases the owner',async t=>{
 const root=mkdtempSync(join(tmpdir(),'tormie-nango-deletion-replay-')),store=new Store(root),config=configuration({TORMIE_DATA_DIR:root});let app;
 t.after(async()=>{if(app)await app.close();else store.close();rmSync(root,{recursive:true,force:true});});
 const routes=createConnectionRoutes({store,agents:new AgentModule(store),config});
 const user=store.createUser('synthetic-deleted@example.invalid','synthetic-password'),peer=store.createUser('synthetic-retained@example.invalid','synthetic-password');
 const original=store.createRecord(user.id,{text:'Synthetic restored deleted original'},'deleted-original'),safe=store.createRecord(peer.id,{text:'Synthetic retained peer original'},'retained-original');
 const key=readFileSync(join(root,'connections.key')),id=randomUUID(),iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);
 cipher.setAAD(Buffer.from(user.id+':tormie:'+id));
 const plaintext=JSON.stringify({nango:{binding:{request_id:'synthetic-pending-oauth',expires_at:new Date(Date.now()+600000).toISOString()},state:'synthetic-state'}});
 const body=Buffer.concat([cipher.update(plaintext),cipher.final()]),credentials=Buffer.concat([iv,cipher.getAuthTag(),body]).toString('base64');
 store.db.prepare("INSERT INTO agent_connections(id,user_id,agent_id,name,url,auth_type,status,credentials,updated_at) VALUES(?,?,'tormie','Synthetic pending OAuth','https://mcp.synthetic.invalid/mcp','oauth','authorization_required',?,?)").run(id,user.id,credentials,new Date().toISOString());
 new AccountPrivacy({store,config});store.db.prepare('INSERT INTO account_deletions VALUES(?,?)').run(user.id,new Date().toISOString());await routes.close();
 app=createApplication({store,config,startBackgroundWork:false});
 assert.equal(store.db.prepare('SELECT 1 FROM users WHERE id=?').get(user.id),undefined);assert.equal(store.db.prepare('SELECT 1 FROM records WHERE id=?').get(original.id),undefined);assert.equal(store.getRecord(peer.id,safe.id).record.text,'Synthetic retained peer original');
 assert.equal(store.db.prepare('SELECT count(*) n FROM agent_connections WHERE user_id=?').get(user.id).n,0);
 const cleanup=store.db.prepare('SELECT payload,status FROM nango_connection_cleanup').get();assert.equal(cleanup.status,'pending');assert.ok(cleanup.payload);assert.equal(cleanup.payload.includes('synthetic-pending-oauth'),false);
 assert.deepEqual(readFileSync(join(root,'connections.key')),key);
});
