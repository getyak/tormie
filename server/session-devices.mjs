import {randomUUID} from 'node:crypto';

export const DEVICE_ONLINE_SECONDS = 120;
const HISTORY_DAYS = 30, HISTORY_LIMIT = 30, DAY = 86400000;

// Client labels are hints, never identity or authority. No raw UA, IP or fingerprint is stored.
export function deviceMetadata(headers = {}, fallback) {
  const hint = headers['x-tormie-client'];
  const ua = String(headers['user-agent'] || '').slice(0, 1024);
  if (hint === 'macos') return {client:'macos',platform:'macOS',browser:null};
  if (hint === 'ios' || hint === 'ipados') return {client:hint,platform:hint === 'ios' ? 'iOS' : 'iPadOS',browser:null};
  if (fallback === 'cli' || hint === 'cli') return {client:'cli',platform:'Unknown',browser:null};
  const platform = /iPad/.test(ua) ? 'iPadOS' : /iPhone|iPod/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Macintosh|Mac OS X/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'Unknown';
  const browser = /Edg(?:e|A|iOS)?\//.test(ua) ? 'Edge' : /Firefox\/|FxiOS\//.test(ua) ? 'Firefox' : /Chrome\/|CriOS\//.test(ua) ? 'Chrome' : /Version\/.*Safari\//.test(ua) ? 'Safari' : null;
  return {client:browser ? 'web' : fallback === 'native' ? 'native' : 'unknown',platform,browser};
}

export class SessionDevices {
  constructor(db, clock = Date.now) {
    this.db = db; this.clock = clock;
    db.exec(`CREATE TABLE IF NOT EXISTS session_devices(
      id TEXT PRIMARY KEY,session_hash TEXT NOT NULL UNIQUE,user_id TEXT NOT NULL REFERENCES users(id),
      client TEXT NOT NULL,platform TEXT NOT NULL,browser TEXT,sign_in_method TEXT NOT NULL,
      created_at TEXT NOT NULL,last_seen_at TEXT,ended_at TEXT,end_reason TEXT);
      CREATE INDEX IF NOT EXISTS session_devices_owner ON session_devices(user_id,created_at DESC,id);`);
    for (const session of db.prepare("SELECT s.* FROM sessions s LEFT JOIN session_devices d ON d.session_hash=s.hash WHERE s.kind='session' AND d.id IS NULL").all()) this.create(session.hash,session.user_id,session.created_at);
    this.prune();
  }
  create(hash,user,createdAt,metadata = {}) {
    const known = metadata.client && metadata.client !== 'unknown';
    this.db.prepare('INSERT INTO session_devices VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(randomUUID(),hash,user,metadata.client || 'unknown',metadata.platform || 'Unknown',metadata.browser || null,['email','google','apple'].includes(metadata.sign_in_method) ? metadata.sign_in_method : 'unknown',createdAt,known ? createdAt : null,null,null);
  }
  touch(session,metadata) {
    if (session.kind !== 'session') return;
    const row = this.db.prepare('SELECT client,last_seen_at FROM session_devices WHERE session_hash=? AND ended_at IS NULL').get(session.hash);
    if (!row) return;
    const stamp = new Date(this.clock()).toISOString();
    if ((row.client === 'unknown' || row.client === 'native') && metadata.client !== 'unknown') this.db.prepare('UPDATE session_devices SET client=?,platform=?,browser=?,last_seen_at=? WHERE session_hash=? AND ended_at IS NULL').run(metadata.client,metadata.platform,metadata.browser,stamp,session.hash);
    else if (!row.last_seen_at || this.clock() - Date.parse(row.last_seen_at) >= 30000) this.db.prepare('UPDATE session_devices SET last_seen_at=? WHERE session_hash=? AND ended_at IS NULL').run(stamp,session.hash);
  }
  rotate(previousHash,nextHash,user) { return this.db.prepare('UPDATE session_devices SET session_hash=? WHERE session_hash=? AND user_id=? AND ended_at IS NULL').run(nextHash,previousHash,user).changes > 0; }
  end(hash,reason = 'signed_out') { this.db.prepare('UPDATE session_devices SET ended_at=COALESCE(ended_at,?),end_reason=COALESCE(end_reason,?) WHERE session_hash=?').run(new Date(this.clock()).toISOString(),reason,hash); }
  prune() {
    const cutoff = new Date(this.clock() - HISTORY_DAYS * DAY).toISOString();
    this.db.prepare('DELETE FROM session_devices WHERE created_at<? AND (ended_at IS NOT NULL OR NOT EXISTS(SELECT 1 FROM sessions s WHERE s.hash=session_hash AND s.expires_at>?))').run(cutoff,new Date(this.clock()).toISOString());
  }
  list(user,currentHash) {
    this.prune();
    const stamp = this.clock(),time = new Date(stamp).toISOString();
    const rows = this.db.prepare("SELECT d.*,s.expires_at FROM session_devices d LEFT JOIN sessions s ON s.hash=d.session_hash AND s.user_id=d.user_id AND s.kind='session' WHERE d.user_id=? ORDER BY d.created_at DESC,d.id").all(user);
    const project = row => {
      const status = row.ended_at ? 'signed_out' : !row.expires_at || row.expires_at <= time ? 'expired' : !row.last_seen_at ? 'unknown' : stamp - Date.parse(row.last_seen_at) <= DEVICE_ONLINE_SECONDS * 1000 ? 'online' : 'offline';
      return {id:row.id,client:row.client,platform:row.platform,browser:row.browser,sign_in_method:row.sign_in_method,created_at:row.created_at,last_seen_at:row.last_seen_at,ended_at:row.ended_at,expires_at:row.expires_at || null,status,current:row.session_hash === currentHash};
    };
    return {user_id:user,server_time:time,online_window_seconds:DEVICE_ONLINE_SECONDS,history_days:HISTORY_DAYS,history_limit:HISTORY_LIMIT,
      devices:rows.filter(row=>!row.ended_at && row.expires_at > time).map(project).sort((a,b)=>Number(b.current)-Number(a.current)||(b.last_seen_at || '').localeCompare(a.last_seen_at || '')),
      recent_sign_ins:rows.filter(row=>Date.parse(row.created_at)>=stamp-HISTORY_DAYS*DAY).slice(0,HISTORY_LIMIT).map(project)};
  }
  revoke(user,id,currentHash) {
    const row = this.db.prepare('SELECT session_hash FROM session_devices WHERE user_id=? AND id=?').get(user,id);
    if (!row) return 'missing';
    if (row.session_hash === currentHash) return 'current';
    this.end(row.session_hash);this.db.prepare("DELETE FROM sessions WHERE hash=? AND user_id=? AND kind='session'").run(row.session_hash,user);return 'revoked';
  }
  revokeOthers(user,currentHash) {
    const rows = this.db.prepare("SELECT hash FROM sessions WHERE user_id=? AND kind='session' AND hash!=? AND expires_at>?").all(user,currentHash,new Date(this.clock()).toISOString());
    for (const row of rows) {this.end(row.hash);this.db.prepare('DELETE FROM sessions WHERE hash=?').run(row.hash);}
    return rows.length;
  }
}
