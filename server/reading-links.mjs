import {randomBytes, randomUUID} from 'node:crypto';
import {fail, validateID} from './store.mjs';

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
    create(user,input) {
      const {ciphertext,hours}=input;
      if (![1,24,168].includes(hours) || typeof ciphertext!=='string' ||
          ciphertext.length>88000 || ciphertext.length<40 || !/^[a-z0-9+/]+={0,2}$/i.test(ciphertext) ||
          Buffer.from(ciphertext,'base64').toString('base64')!==ciphertext) fail(400,'invalid_snapshot','Choose a valid text snapshot and lifetime.');
      expire();
      if (db.prepare('SELECT count(*) AS n FROM reading_links WHERE user_id=?').get(user).n>=20) {
        fail(409,'too_many_links','Revoke an active link before creating another.');
      }
      const id=randomUUID(), created=Date.now(), expires=created+hours*3600000;
      db.prepare('INSERT INTO reading_links VALUES(?,?,?,?,?)').run(id,user,ciphertext,created,expires);
      return {id,created,expires};
    },
    remove(user,id) {
      db.prepare('DELETE FROM reading_links WHERE user_id=? AND id=?').run(user,validateID(id));
      return {ok:true};
    },
    read(response,id) {
      const row=db.prepare('SELECT ciphertext FROM reading_links WHERE id=? AND expires>?').get(validateID(id),Date.now());
      if(!row)fail(404,'unavailable','This reading link is no longer available.');
      const nonce=randomBytes(16).toString('base64');
      response.writeHead(200,{
        'Content-Type':'text/html; charset=utf-8','X-Robots-Tag':'noindex, nofollow, noarchive',
        'Content-Security-Policy':`default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'`
      });
      response.end(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
        <title>Tormie</title><style nonce="${nonce}">body{margin:0 auto;padding:10vh 7vw;max-width:36em;color:#28352d;background:#fbfaf5;font:clamp(18px,3vw,22px)/1.85 Georgia,serif}main{white-space:pre-wrap;overflow-wrap:anywhere}</style>
        <main>Open the complete link to read this page.</main>
        <script nonce="${nonce}">
        (async()=>{
          const decode=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
          const key=await crypto.subtle.importKey('raw',decode(location.hash.slice(1)),{name:'AES-GCM'},false,['decrypt']);
          const bytes=decode('${row.ciphertext}');
          const text=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(0,12)},key,bytes.slice(12));
          document.querySelector('main').textContent=new TextDecoder().decode(text);
        })().catch(()=>{});
        </script></html>`);
    }
  };
}
