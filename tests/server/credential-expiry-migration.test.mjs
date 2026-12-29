import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../../server/store.mjs';

test('legacy session migration preserves rows, indexes and revocation trigger', () => {
  const directory=mkdtempSync(join(tmpdir(),'tormie-expiry-migration-'));
  try {
    const db=new DatabaseSync(join(directory,'tormie.sqlite'));
    db.exec(`CREATE TABLE users(id TEXT PRIMARY KEY,email TEXT NOT NULL UNIQUE,password_hash TEXT,salt TEXT,email_verified INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL);
      INSERT INTO users VALUES('owner','synthetic@example.invalid',NULL,NULL,0,'2020-01-01');
      CREATE TABLE sessions(hash TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),kind TEXT NOT NULL,scopes TEXT NOT NULL,expires_at TEXT NOT NULL,name TEXT,created_at TEXT NOT NULL);
      CREATE TABLE token_activity(user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,id TEXT NOT NULL,created_at TEXT NOT NULL,last_used_at TEXT,revoked_at TEXT,name TEXT,scopes TEXT,expires_at TEXT,PRIMARY KEY(user_id,id,created_at));
      CREATE TRIGGER token_revoked AFTER DELETE ON sessions WHEN OLD.kind='api' BEGIN INSERT INTO token_activity(user_id,id,created_at,revoked_at,name,scopes,expires_at) VALUES(OLD.user_id,substr(OLD.hash,1,24),OLD.created_at,'2020-01-01',OLD.name,OLD.scopes,OLD.expires_at); END;
      CREATE INDEX session_test_index ON sessions(name);
      INSERT INTO sessions VALUES('hash','owner','api','["knowledge:read"]','2099-01-01','synthetic','2020-01-01');`);
    const insert=db.prepare('INSERT INTO sessions VALUES(?,?,?,?,?,?,?)');
    for (const [hash,scopes] of [['read','["records:read"]'],['write','["records:read","records:write"]'],['other','["knowledge:read"]'],['extra','["records:read","records:write","knowledge:read"]']])
      insert.run(hash,'owner','api',scopes,'2099-01-01','Tormie CLI','2020-01-01');
    db.close();
    const store=new Store(directory);
    assert.equal(store.db.prepare("SELECT name FROM sessions WHERE hash='hash'").get().name,'synthetic');
    assert.equal(store.db.prepare('SELECT count(*) AS n FROM cli_device_grants').get().n, 0, 'legacy token names and scopes cannot prove device approval');
    assert.equal(store.db.prepare("SELECT * FROM pragma_table_info('sessions') WHERE name='expires_at'").get().notnull,0);
    assert.ok(store.db.prepare("SELECT 1 FROM sqlite_master WHERE name='session_test_index'").get());
    store.db.prepare("DELETE FROM sessions WHERE hash='hash'").run();
    assert.equal(store.db.prepare('SELECT name FROM token_activity').get().name,'synthetic');
    store.close();
    const again=new Store(directory); again.close();
  } finally { rmSync(directory,{recursive:true,force:true}); }
});
