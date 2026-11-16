/** Cleanup tombstones outlive their account rows and use the same private key.
 * Any retained ciphertext prevents key replacement and requires key backup. */
export function hasEncryptedConnectionData(db){
 const hasTable=name=>!!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
 return (hasTable('agent_connections')&&!!db.prepare("SELECT 1 FROM agent_connections WHERE credentials IS NOT NULL AND credentials!='' LIMIT 1").get())||
  (hasTable('nango_connection_cleanup')&&!!db.prepare('SELECT 1 FROM nango_connection_cleanup LIMIT 1').get());
}
