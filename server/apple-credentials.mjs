import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
import {constants,openSync,closeSync,readFileSync,writeFileSync,fstatSync,fchmodSync} from 'node:fs';
import {join} from 'node:path';
import {fail} from './store.mjs';

// Separate private key, copied with backups; never derived from account passwords.
export class AppleCredentials {
 constructor(store){this.store=store;store.db.exec('CREATE TABLE IF NOT EXISTS apple_credentials(user_id TEXT PRIMARY KEY REFERENCES users(id),client_id TEXT NOT NULL,credentials TEXT NOT NULL)');}
 key({create=true}={}){
  const path=join(this.store.directory,'apple-credentials.key');let fd;
  const retained=this.store.db.prepare('SELECT 1 FROM apple_credentials LIMIT 1').get();
  if(create&&!retained)try{fd=openSync(path,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);writeFileSync(fd,randomBytes(32));}catch(error){if(error.code!=='EEXIST')throw error;}finally{if(fd!==undefined)closeSync(fd);}
  fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);try{const info=fstatSync(fd);if(!info.isFile()||info.size!==32||(process.getuid&&info.uid!==process.getuid()))throw new Error('Invalid Apple credential key');fchmodSync(fd,0o600);return readFileSync(fd);}finally{closeSync(fd);}
 }
 retain(user,tokens,clientID){
  const refresh=typeof tokens.refresh_token==='string'&&tokens.refresh_token.length<=8192?tokens.refresh_token:null;
  const access=typeof tokens.access_token==='string'&&tokens.access_token.length<=8192?tokens.access_token:null;
  if(!refresh&&!access)return;
  const previous=this.store.db.prepare('SELECT client_id FROM apple_credentials WHERE user_id=?').get(user);
  if(!refresh&&previous?.client_id===clientID&&this.read(user).type==='refresh_token')return;
  const value={token:refresh||access,type:refresh?'refresh_token':'access_token'};
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',this.key(),iv);cipher.setAAD(Buffer.from(user+':'+clientID));
  const body=Buffer.concat([cipher.update(JSON.stringify(value)),cipher.final()]);const sealed=Buffer.concat([iv,cipher.getAuthTag(),body]).toString('base64');
  this.store.db.prepare('INSERT INTO apple_credentials VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET client_id=excluded.client_id,credentials=excluded.credentials').run(user,clientID,sealed);
 }
 read(user){const row=this.store.db.prepare('SELECT * FROM apple_credentials WHERE user_id=?').get(user);if(!row)fail(409,'apple_reauthentication_required','Sign out and sign in again with Apple using this account’s verified email, then return here to delete your account.');
  try{const bytes=Buffer.from(row.credentials,'base64'),cipher=createDecipheriv('aes-256-gcm',this.key({create:false}),bytes.subarray(0,12));cipher.setAAD(Buffer.from(user+':'+row.client_id));cipher.setAuthTag(bytes.subarray(12,28));return {...JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)),cipher.final()]).toString()),client_id:row.client_id};}catch{fail(503,'apple_credential_unavailable','Apple authorization could not be opened. Contact support before deleting your account.');}
 }
}
