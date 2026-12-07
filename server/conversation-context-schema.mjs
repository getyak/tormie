// Only the association table changes. SQLite table-level UNIQUE constraints
// cannot be relaxed with ALTER TABLE. Keep all nine original columns verbatim.
const originalColumns='conversation_id,user_id,agent_id,kind,record_id,version,coordinate,sources,archived_at';
const createTable=`CREATE TABLE conversation_contexts(
 conversation_id TEXT PRIMARY KEY REFERENCES conversations(id),user_id TEXT NOT NULL,agent_id TEXT NOT NULL,
 kind TEXT NOT NULL,record_id TEXT,version INTEGER,coordinate TEXT,sources TEXT,archived_at TEXT,
 revision INTEGER NOT NULL DEFAULT 1,excluded_sources TEXT NOT NULL DEFAULT '[]',
 excluded_conversations TEXT NOT NULL DEFAULT '[]',space_version INTEGER,configuration_hash TEXT,
 is_default INTEGER NOT NULL DEFAULT 1)`;
const keyColumns='user_id,agent_id,kind,record_id,version,coordinate';

// A worker that predates message-only must fail its revision check before it
// can compile an ordinary conversation from a restricted pending run.
export const MESSAGE_ONLY_CONTEXT_FENCE = -1;
export function admittedRunContextRevision(input) {
 if(input.context_mode!=='message_only')return input.context_revision;
 const revision=input.message_only_context_revision;
 return input.context_revision===MESSAGE_ONLY_CONTEXT_FENCE && Number.isSafeInteger(revision) && revision>0 ? revision : null;
}

export function installContextSchema(store){
 const db=store.db;
 store.transaction(()=>{
  const columns=db.prepare('PRAGMA table_info(conversation_contexts)').all();
  if(!columns.some(c=>c.name==='configuration_hash')){
   if(columns.length)db.exec('ALTER TABLE conversation_contexts RENAME TO conversation_contexts_previous');
   db.exec(createTable);
   if(columns.length){
    db.exec(`INSERT INTO conversation_contexts(${originalColumns}) SELECT ${originalColumns} FROM conversation_contexts_previous`);
    if(db.prepare(`SELECT ${originalColumns} FROM conversation_contexts_previous EXCEPT SELECT ${originalColumns} FROM conversation_contexts LIMIT 1`).get())
     throw Error('Existing conversation associations did not transfer.');
    db.exec('DROP TABLE conversation_contexts_previous');
   }
   db.exec(`CREATE UNIQUE INDEX context_default_anchor ON conversation_contexts(${keyColumns}) WHERE is_default=1;
    CREATE UNIQUE INDEX context_configuration_anchor ON conversation_contexts(${keyColumns},configuration_hash) WHERE configuration_hash IS NOT NULL`);
  }
  if(!columns.some(c=>c.name==='is_preferred')){
   db.exec(`ALTER TABLE conversation_contexts ADD COLUMN is_preferred INTEGER NOT NULL DEFAULT 0;
    CREATE UNIQUE INDEX context_preferred_card ON conversation_contexts(user_id,record_id,version,coordinate)
    WHERE kind='card' AND is_preferred=1`);
  }
 });
}
