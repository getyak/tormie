// Only public sign-ups get the new defaults. A stored choice always wins,
// including an explicit "off". Never infer consent from account creation.
export function installAccountDefaults(store) {
  const { db } = store;
  db.exec(`CREATE TABLE IF NOT EXISTS account_defaults(
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    awaiting_ai INTEGER NOT NULL)`);
  store.hasAgentDefaults = user => !!db.prepare('SELECT 1 FROM account_defaults WHERE user_id=?').get(user);
  store.initializeAccount = user => {
    db.prepare('INSERT INTO account_defaults VALUES(?,1)').run(user);
    store.library.collections.settings(user, { mode: 'edit' });
    db.prepare('INSERT INTO library_settings(user_id,enabled,agent_read_enabled) VALUES(?,1,1)').run(user);
  };
  store.activateAgentDefaults = user => {
    if (!store.personalMemory.agent && !store.library.organize) return;
    if (!db.prepare('UPDATE account_defaults SET awaiting_ai=0 WHERE user_id=? AND awaiting_ai=1').run(user).changes) return;
    const disclosure = store.privacy.disclosure().version;
    db.prepare('UPDATE library_settings SET organization_disclosure=? WHERE user_id=? AND enabled=1').run(disclosure,user);
    db.prepare('INSERT OR IGNORE INTO personal_settings VALUES(?,?,?)')
      .run(user, JSON.stringify({notes:true,messages:true,chat:true,timezone:'UTC'}), disclosure);
    if (!store.proactive.row(user))
      store.proactive.save(user,{enabled:true,cards:true,start:'',end:'',timezone:'UTC'});
  };
}
