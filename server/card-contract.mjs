// Shared persistence and receipt helpers for editable chat cards.
// Every card kind stores owner-scoped draft rows, projects them only for the
// owner conversation, and runs each action through one idempotent receipt.
// A new card kind gains this contract by using these helpers instead of
// re-implementing table setup, lookups or receipt scoping.

const NAME = /^[a-z][a-z0-9_]*$/;
const table = name => {
  if (!NAME.test(name)) throw new Error('Invalid card table name');
  return name;
};

export const CARD_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isCardId = value => typeof value === 'string' && CARD_ID_PATTERN.test(value);

export function defineCardTable(db, tableName, indexName) {
  const name = table(tableName), index = table(indexName);
  db.exec(`CREATE TABLE IF NOT EXISTS ${name}(
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    data TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS ${index} ON ${name}(user_id,message_id);`);
}

export function attachCardRows(db, tableName, user, message, drafts) {
  const insert = db.prepare(`INSERT INTO ${table(tableName)} VALUES(?,?,?,?)`);
  for (const card of drafts || []) insert.run(card.id, user, message, JSON.stringify(card));
}

export function readCardRows(db, tableName, user, message) {
  return db.prepare(`SELECT data FROM ${table(tableName)} WHERE user_id=? AND message_id=? ORDER BY rowid`)
    .all(user, message).map(row => JSON.parse(row.data));
}

export function readRecentCardRows(db, tableName, user, conversationId, limit = 3) {
  return db.prepare(`SELECT c.data FROM ${table(tableName)} c
    JOIN messages m ON m.id=c.message_id AND m.user_id=c.user_id
    WHERE c.user_id=? AND m.conversation_id=? AND m.role='assistant'
    ORDER BY c.rowid DESC LIMIT ?`).all(user, conversationId, limit).map(row => JSON.parse(row.data));
}

export function readCardRow(db, tableName, user, id) {
  const row = db.prepare(`SELECT * FROM ${table(tableName)} WHERE user_id=? AND id=?`).get(user, id);
  return row ? {row, card: JSON.parse(row.data)} : null;
}

export function writeCardRow(db, tableName, user, id, card) {
  db.prepare(`UPDATE ${table(tableName)} SET data=? WHERE user_id=? AND id=?`).run(JSON.stringify(card), user, id);
  return card;
}

export function deleteCardRow(db, tableName, user, id) {
  db.prepare(`DELETE FROM ${table(tableName)} WHERE user_id=? AND id=?`).run(user, id);
}

// Keep the existing idempotency scope strings: <scope>:<action>.
export function cardReceipt(store, user, scope, action, key, input, run) {
  return store.receipt(user, scope + ':' + action, key, input, run);
}
