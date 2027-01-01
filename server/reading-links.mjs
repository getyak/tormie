import {randomUUID} from 'node:crypto';
import {fail, validateID} from './store.mjs';
import {sendReadingPage} from './reading-page.mjs';

// Only client-sealed text snapshots live here. There is no route from a link to a note or attachment.
export function readingLinks(store) {
  const {db}=store;
  db.exec(`CREATE TABLE IF NOT EXISTS reading_links(
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), ciphertext TEXT NOT NULL,
    created INTEGER NOT NULL, expires INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS reading_links_expiry ON reading_links(expires);
    CREATE INDEX IF NOT EXISTS reading_links_owner ON reading_links(user_id);`);
  const expire=()=>db.prepare('DELETE FROM reading_links WHERE expires<=?').run(Date.now());
  expire();
  return {
    list(user) {
      expire();
      return {links:db.prepare('SELECT id,created,expires FROM reading_links WHERE user_id=? ORDER BY created DESC').all(user)};
    },
    create(user,input,idempotencyKey=null) {
      const {ciphertext,hours}=input && typeof input==='object' ? input : {};
      if (![1,24,168].includes(hours) || typeof ciphertext!=='string' ||
          ciphertext.length>88000 || ciphertext.length<40 || !/^[a-z0-9+/]+={0,2}$/i.test(ciphertext) ||
          Buffer.from(ciphertext,'base64').toString('base64')!==ciphertext) fail(400,'invalid_snapshot','Choose a valid text snapshot and lifetime.');
      const create=()=>{
        expire();
        if (db.prepare('SELECT count(*) AS n FROM reading_links WHERE user_id=?').get(user).n>=20) {
          fail(409,'too_many_links','Revoke an active link before creating another.');
        }
        const id=randomUUID(), created=Date.now(), expires=created+hours*3600000;
        db.prepare('INSERT INTO reading_links VALUES(?,?,?,?,?)').run(id,user,ciphertext,created,expires);
        return {id,created,expires};
      };
      // Optional idempotency keeps a retried client request from creating a second
      // link when the first response was lost. Older clients may omit the key.
      return typeof idempotencyKey==='string' && idempotencyKey
        ? store.receipt(user,'reading-links:create',idempotencyKey,{ciphertext,hours},create)
        : create();
    },
    remove(user,id) {
      db.prepare('DELETE FROM reading_links WHERE user_id=? AND id=?').run(user,validateID(id));
      return {ok:true};
    },
    read(response,path,acceptLanguage='') {
      // Any GET under /reading is the public recipient surface. Missing,
      // expired, revoked and malformed links share one quiet HTML page instead
      // of leaking service JSON or distinguishing which case applied.
      const raw=String(path||'').replace(/^\/reading\/?/,'').replace(/\/$/,'');
      let id=null;
      try { id=decodeURIComponent(raw); } catch { /* malformed escape stays unavailable */ }
      const row=id && /^[0-9a-f-]{36}$/i.test(id)
        ? db.prepare('SELECT ciphertext FROM reading_links WHERE id=? AND expires>?').get(id,Date.now())
        : null;
      sendReadingPage(response,row?.ciphertext ?? null,acceptLanguage);
    }
  };
}
