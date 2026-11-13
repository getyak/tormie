import {test} from 'node:test';import assert from 'node:assert/strict';import {mkdtempSync,rmSync,writeFileSync,existsSync,unlinkSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';
import {Store} from '../../server/store.mjs';import {AgentModule} from '../../server/agents.mjs';import {createConnectionRoutes} from '../../server/connections.mjs';import {backupWorkspace,verifyRestoredWorkspace} from '../../scripts/backup.mjs';

test('connection ciphertext cannot silently get a replacement key or a valid keyless backup',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'tormie-missing-connections-key-')),store=new Store(join(directory,'live'));t.after(()=>{store.close();rmSync(directory,{recursive:true,force:true});});
 const user=store.createUser('key-boundary@example.invalid','synthetic-password'),agents=new AgentModule(store);const initial=createConnectionRoutes({store,agents,config:{directory:store.directory}});await initial.close();store.db.prepare("INSERT INTO agent_connections(id,user_id,agent_id,name,url,auth_type,status,credentials,updated_at) VALUES(?,?,'tormie','Synthetic','https://synthetic.invalid','bearer','connected',?,?)").run(crypto.randomUUID(),user.id,'synthetic-retained-ciphertext',new Date().toISOString());unlinkSync(join(store.directory,'connections.key'));
 assert.throws(()=>createConnectionRoutes({store,agents:new AgentModule(store),config:{directory:store.directory}}),/key|ENOENT/i);assert.equal(existsSync(join(store.directory,'connections.key')),false);
 await assert.rejects(backupWorkspace(store.directory,join(directory,'snapshot')),/connection key/i);
 writeFileSync(join(store.directory,'manifest.json'),JSON.stringify({connection_key_copied:false}));await assert.rejects(verifyRestoredWorkspace(store.directory),/connection key/i);
});

test('the current UUID deletion ledger erases restored live originals before worker startup',async t=>{
 const {AccountPrivacy}=await import('../../server/privacy.mjs'),{configuration}=await import('../../server/config.mjs');
 const directory=mkdtempSync(join(tmpdir(),'tormie-deletion-replay-')),store=new Store(directory);t.after(()=>{store.close();rmSync(directory,{recursive:true,force:true});});
 const user=store.createUser('restored-deletion@example.invalid','synthetic-password'),peer=store.createUser('retained-peer@example.invalid','synthetic-password');const old=store.createRecord(user.id,{text:'Synthetic restored deleted original'},'restored'),safe=store.createRecord(peer.id,{text:'Synthetic retained peer'},'peer');
 const privacy=new AccountPrivacy({store,config:configuration({TORMIE_DATA_DIR:directory})});
 const at='2026-11-13T00:00:00.000Z';store.db.prepare('INSERT INTO account_deletions VALUES(?,?)').run(user.id,at);
 new AccountPrivacy({store,config:configuration({TORMIE_DATA_DIR:directory})});
 assert.throws(()=>store.publicUser(user.id));assert.equal(store.db.prepare('SELECT 1 FROM records WHERE id=?').get(old.id),undefined);assert.equal(store.getRecord(peer.id,safe.id).record.text,'Synthetic retained peer');assert.equal(store.db.prepare('SELECT deleted_at FROM account_deletions WHERE id=?').get(user.id).deleted_at,at);
});
