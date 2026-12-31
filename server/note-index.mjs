import { foldCardText, noteFilterTerms } from '../apps/web/note-filter-terms.mjs';
import { derivedRecordBody, spokenParagraphs } from '../apps/web/record-text-layer.mjs';
import { aliasQueryPlan, hasSpellingMatch, supportsSpellingTolerance } from './card-search.mjs';
import { conceptTextMatches } from '../apps/web/retrieval-concepts.mjs';

const quoted = term => '"' + term.replaceAll('"', '""') + '"';
const hanPair = /^\p{Script=Han}{2}$/u;

function indexedTerm(term, includePlaces = true) {
  if (term.includes('\0')) return null;
  if (hanPair.test(term)) return 'han_pairs : ' + quoted('|' + term + '|');
  return [...term].length >= 3
    ? (includePlaces ? '{body transcript tags assets place} : ' : '{body transcript tags assets} : ') + quoted(term) : null;
}

function hanPairs(text) {
  const pairs = new Set();
  for (const { 0: run } of text.matchAll(/\p{Script=Han}+/gu)) {
    const characters = [...run];
    for (let i = 1; i < characters.length; i++) pairs.add(characters[i - 1] + characters[i]);
  }
  return pairs.size ? '|' + [...pairs].join('|') + '|' : '';
}

const speechIndexVersion = 'note-search-v5';
const speechBlocked = alias =>
  `(CASE WHEN json_extract(${alias}.meta,'$.transcript.edited')=1 OR json_extract(${alias}.meta,'$.transcript.provider')='user-edited' THEN 1 ELSE 0 END)`;
const derivedBody = alias => `tormie_derived_body(${alias}.meta, ${alias}.kind, ${alias}.text)`;
const readableBody = alias =>
  `${derivedBody(alias)} AND (json_extract(${alias}.meta,'$.transcript.text') IS NULL OR json_extract(${alias}.meta,'$.transcript.text')=${alias}.text)`;
const searchBody = alias =>
  `CASE WHEN ${readableBody(alias)} THEN tormie_search_speech_index(${alias}.text, ${speechBlocked(alias)}) ELSE tormie_search_fold(${alias}.text) END`;
const searchTranscript = alias =>
  `CASE WHEN json_extract(${alias}.meta,'$.transcript.text') IS NOT NULL THEN tormie_search_speech_index(json_extract(${alias}.meta,'$.transcript.text'), ${speechBlocked(alias)}) ELSE '' END`;
const placeMeta = alias => `CASE WHEN json_valid(${alias}.meta) THEN
  COALESCE(json_extract(${alias}.meta,'$.capture_context.place_text'),'') || char(10) ||
  COALESCE(json_extract(${alias}.meta,'$.capture_context.selected_place.label'),'') || char(10) ||
  COALESCE(json_extract(${alias}.meta,'$.capture_context.selected_place.detail'),'') || char(10) ||
  COALESCE(json_extract(${alias}.meta,'$.capture_context.selected_place.category'),'') || char(10) ||
  COALESCE(json_extract(${alias}.meta,'$.capture_context.place.city'),'') || char(10) ||
  COALESCE(json_extract(${alias}.meta,'$.capture_context.place.district'),'') || char(10) ||
  COALESCE((SELECT group_concat(item.value,char(10)) FROM json_each(${alias}.meta,'$.capture_context.selected_place.aliases') item WHERE item.type='text'),'')
  ELSE '' END`;
export const notePlaceTextSQL = alias => `tormie_search_fold(
  (CASE WHEN NOT EXISTS (SELECT 1 FROM record_places captured WHERE captured.user_id=${alias}.user_id AND captured.record_id=${alias}.id AND captured.role='captured')
    THEN ${placeMeta(alias)} ELSE '' END)
  || char(10) ||
  COALESCE((SELECT group_concat(name.value,char(10)) FROM record_places linked, json_each(linked.search_names) name
    WHERE linked.user_id=${alias}.user_id AND linked.record_id=${alias}.id),'')
)`;
const searchAttachments = alias =>
  `CASE WHEN json_valid(${alias}.assets) THEN tormie_search_fold(COALESCE((SELECT group_concat(
    (CASE WHEN json_type(a.value)='object' AND json_type(a.value,'$.filename')='text' THEN json_extract(a.value,'$.filename') ELSE '' END)
    || char(10) || COALESCE((SELECT t.text FROM asset_texts t WHERE t.user_id=${alias}.user_id
      AND t.asset_id=CASE WHEN json_type(a.value)='object' THEN json_extract(a.value,'$.id') ELSE a.value END),''), char(10))
    FROM json_each(${alias}.assets) a WHERE json_type(a.value) IN ('object','text')),'')) ELSE '' END`;
const searchAssets = alias => searchAttachments(alias);

export function installNoteIndex(store) {
  const { db } = store;
  db.exec(`CREATE TABLE IF NOT EXISTS asset_texts(asset_id TEXT PRIMARY KEY REFERENCES assets(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,provider TEXT NOT NULL,text TEXT NOT NULL,updated_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS asset_texts_owner ON asset_texts(user_id,asset_id);`);
  db.function('tormie_search_fold', { deterministic: true }, value => foldCardText(value ?? '').replaceAll('\0', ' '));
  db.function('tormie_derived_body', { deterministic: true }, (value, kind, text) => {
    let meta = {};
    try { meta = JSON.parse(value || '{}'); } catch { return 0; }
    return Number(derivedRecordBody({ kind, meta, text }));
  });
  db.function('tormie_search_spelling', { deterministic: true }, (value, term) => Number(hasSpellingMatch(String(value ?? ''), term)));
  db.function('tormie_search_han', { deterministic: true }, hanPairs);
  db.function('tormie_search_concept', { deterministic: true }, (value, encoded) => {
    try { return Number(conceptTextMatches(String(value ?? ''), [], JSON.parse(encoded))); } catch { return 0; }
  });
  db.function('tormie_search_speech_index', { deterministic: true }, (value, blocked) => {
    const source = String(value ?? '');
    const raw = foldCardText(source).replaceAll('\0', ' ');
    if (blocked) return raw;
    const spoken = foldCardText(spokenParagraphs(source, undefined)).replaceAll('\0', ' ');
    return spoken === raw ? raw : raw + '\n' + spoken;
  });
  store.transaction(() => {
    db.exec('CREATE TABLE IF NOT EXISTS note_index_meta(name TEXT PRIMARY KEY)');
    const existing = Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE name='note_fulltext'").get());
    const rebuild = !db.prepare('SELECT 1 FROM note_index_meta WHERE name=?').get(speechIndexVersion);
    // Removing every FTS5 posting with secure-delete enabled can block startup
    // for minutes. Replace the derived table in this transaction, preserving
    // the record triggers and restoring secure-delete before indexing any text.
    if (existing && rebuild) db.exec(`DROP TABLE note_fulltext;
      DROP TRIGGER IF EXISTS note_fulltext_insert;
      DROP TRIGGER IF EXISTS note_fulltext_update;
      DROP TRIGGER IF EXISTS note_fulltext_delete;`);
    if (!existing || rebuild) db.exec(`
      CREATE VIRTUAL TABLE note_fulltext USING fts5(
        record_id, user_id, body, transcript, tags, assets, place, han_pairs, tokenize='trigram case_sensitive 1',
        detail=full, columnsize=0
      );
      INSERT INTO note_fulltext(note_fulltext,rank) VALUES('secure-delete',1);
    `);
    if (!existing) db.exec(`
      CREATE TABLE note_fulltext_pending(record_id TEXT PRIMARY KEY,user_id TEXT NOT NULL);
      CREATE INDEX note_fulltext_pending_owner ON note_fulltext_pending(user_id);
      INSERT INTO note_fulltext_pending SELECT id,user_id FROM records WHERE deleted_at IS NULL;
    `);
    if (!existing || rebuild) db.exec(`
      CREATE TRIGGER note_fulltext_insert AFTER INSERT ON records WHEN new.deleted_at IS NULL
        BEGIN INSERT INTO note_fulltext_pending VALUES(new.id,new.user_id); END;
      CREATE TRIGGER note_fulltext_update AFTER UPDATE OF text,tags,meta,assets,deleted_at ON records
        WHEN old.text IS NOT new.text OR old.tags IS NOT new.tags OR old.meta IS NOT new.meta OR old.assets IS NOT new.assets OR old.deleted_at IS NOT new.deleted_at
        BEGIN
          DELETE FROM note_fulltext WHERE note_fulltext MATCH 'record_id : "'||old.id||'"'
            AND record_id=old.id AND user_id=old.user_id;
          DELETE FROM note_fulltext_pending WHERE record_id=old.id;
          INSERT INTO note_fulltext_pending SELECT new.id,new.user_id WHERE new.deleted_at IS NULL;
        END;
      CREATE TRIGGER note_fulltext_delete AFTER DELETE ON records
        BEGIN
          DELETE FROM note_fulltext WHERE note_fulltext MATCH 'record_id : "'||old.id||'"'
            AND record_id=old.id AND user_id=old.user_id;
          DELETE FROM note_fulltext_pending WHERE record_id=old.id;
        END;
    `);
    db.exec(`
      CREATE TRIGGER IF NOT EXISTS note_fulltext_place_insert AFTER INSERT ON record_places
        BEGIN
          DELETE FROM note_fulltext WHERE note_fulltext MATCH 'record_id : "'||new.record_id||'"' AND record_id=new.record_id AND user_id=new.user_id;
          INSERT OR IGNORE INTO note_fulltext_pending VALUES(new.record_id,new.user_id);
        END;
      CREATE TRIGGER IF NOT EXISTS note_fulltext_place_update AFTER UPDATE ON record_places
        BEGIN
          DELETE FROM note_fulltext WHERE note_fulltext MATCH 'record_id : "'||new.record_id||'"' AND record_id=new.record_id AND user_id=new.user_id;
          INSERT OR IGNORE INTO note_fulltext_pending VALUES(new.record_id,new.user_id);
        END;
      CREATE TRIGGER IF NOT EXISTS note_fulltext_place_delete AFTER DELETE ON record_places
        BEGIN
          DELETE FROM note_fulltext WHERE note_fulltext MATCH 'record_id : "'||old.record_id||'"' AND record_id=old.record_id AND user_id=old.user_id;
          INSERT OR IGNORE INTO note_fulltext_pending VALUES(old.record_id,old.user_id);
        END;
    `);
    if (rebuild) {
      if (existing) db.exec(`
        DELETE FROM note_fulltext_pending;
        INSERT INTO note_fulltext_pending SELECT id,user_id FROM records WHERE deleted_at IS NULL;
      `);
      db.prepare('INSERT INTO note_index_meta(name) VALUES(?)').run(speechIndexVersion);
    }
    const assetTextSync = 'asset-text-sync-v1';
    if (!db.prepare('SELECT 1 FROM note_index_meta WHERE name=?').get(assetTextSync)) {
      const insert = db.prepare('INSERT INTO changes(user_id,entity,id,operation,data,created_at) VALUES(?,?,?,?,?,?)');
      for (const row of db.prepare('SELECT user_id,asset_id,provider,text,updated_at FROM asset_texts ORDER BY user_id,asset_id').all()) {
        insert.run(row.user_id, 'asset_text', row.asset_id, 'upsert', JSON.stringify({ asset_id: row.asset_id, user_id: row.user_id, provider: row.provider, text: row.text }), row.updated_at);
      }
      db.prepare('INSERT INTO note_index_meta(name) VALUES(?)').run(assetTextSync);
    }
  });
  flushNoteIndex(store);
}

// Triggers use built-in SQL only, so prior builds can still write during a
// rollback. Changes stay queued until the normalized index can be rebuilt.
export function flushNoteIndex(store, user) {
  const { db } = store;
  const where = user ? 'WHERE p.user_id=?' : '';
  const params = user ? [user] : [];
  if (!db.prepare('SELECT 1 FROM note_fulltext_pending p ' + where + ' LIMIT 1').get(...params)) return;
  const rebuild = () => {
    const body = searchBody('r');
    const transcript = searchTranscript('r');
    const tags = "tormie_search_fold(COALESCE((SELECT group_concat(value,char(10)) FROM json_each(r.tags)),''))";
    const assets = searchAssets('r');
    const place = notePlaceTextSQL('r');
    db.prepare(`INSERT INTO note_fulltext(record_id,user_id,body,transcript,tags,assets,place,han_pairs)
      SELECT r.id,r.user_id,${body},${transcript},${tags},${assets},${place},tormie_search_han(${body}||char(10)||${transcript}||char(10)||${tags}||char(10)||${assets}||char(10)||${place})
      FROM note_fulltext_pending p JOIN records r ON r.id=p.record_id AND r.user_id=p.user_id ${where}`).run(...params);
    db.prepare('DELETE FROM note_fulltext_pending' + (user ? ' WHERE user_id=?' : '')).run(...params);
  };
  if (db.isTransaction) rebuild();
  else store.transaction(rebuild);
}

export function noteIndexMatch(user, branches, { includePlaces = true } = {}) {
  const usable = branches.map(branch => branch.map(term => indexedTerm(term, includePlaces)).filter(Boolean));
  if (!usable.length || usable.some(branch => !branch.length)) return null;
  return 'user_id : ' + quoted(user) + ' AND (' + usable.map(terms => '(' + terms.join(' AND ') + ')').join(' OR ') + ')';
}

export function noteFeedAliasPlan(store, user, query) {
  const library = store.library;
  if (!String(query ?? '').trim() || !library?.contacts || library.collections?.settings?.(user)?.mode === 'off') return null;
  return aliasQueryPlan(query, library.contacts.identities(user));
}

// Trigram candidates are verified against the owned note; terms may span fields.
function noteFeedTextCore(store, user, query, { spelling = true, indexed = true, includePlaces = true } = {}) {
  const terms = noteFilterTerms(query);
  // A spelling correction can change every trigram in a short word.
  // Exact required terms still narrow the candidates when present.
  const indexedTerms = spelling ? terms.filter(term => !supportsSpellingTolerance(term)) : terms;
  const match = indexed && noteIndexMatch(user, [indexedTerms], { includePlaces });
  const where = [], parameters = [];
  const check = (term, tolerance) => {
    const parts = [`instr(${searchBody('records')},?)>0`, `instr(${searchTranscript('records')},?)>0`,
      `instr(${searchAssets('records')},?)>0`, `EXISTS(SELECT 1 FROM json_each(records.tags) WHERE instr(tormie_search_fold(value),?)>0)`];
    if (includePlaces) parts.push(`instr(${notePlaceTextSQL('records')},?)>0`);
    if (tolerance) {
      parts.push(`tormie_search_spelling(records.text,?)`, `tormie_search_spelling(json_extract(records.meta,'$.transcript.text'),?)`,
        `tormie_search_spelling(${searchAssets('records')},?)`, `EXISTS(SELECT 1 FROM json_each(records.tags) WHERE tormie_search_spelling(value,?))`);
      if (includePlaces) parts.push(`tormie_search_spelling(${notePlaceTextSQL('records')},?)`);
    }
    return { sql: '(' + parts.join(' OR ') + ')', count: parts.length };
  };
  const values = (term, tolerance) => Array(check(term, tolerance).count).fill(term);
  if (match) {
    flushNoteIndex(store, user);
    // FTS5 phrase matching on normalized trigrams and Han pairs already proves
    // the indexed terms for current rows. Only records still waiting for the
    // flush, and spelling-tolerant terms omitted from the query, need the
    // slower JavaScript check. This keeps large-library searches bounded.
    const pending = terms.map(term => check(term, spelling && supportsSpellingTolerance(term)).sql);
    where.push(`(id IN (SELECT record_id FROM note_fulltext WHERE note_fulltext MATCH ? AND user_id=?)
      OR (id IN (SELECT record_id FROM note_fulltext_pending WHERE user_id=?)${pending.length ? ` AND ${pending.join(' AND ')}` : ''}))`);
    parameters.push(match, user, user, ...terms.flatMap(term => values(term, spelling && supportsSpellingTolerance(term))));
    for (const term of terms) {
      if (!(spelling && supportsSpellingTolerance(term))) continue;
      where.push(check(term, true).sql);
      parameters.push(...values(term, true));
    }
  } else {
    for (const term of terms) {
      const tolerance = spelling && supportsSpellingTolerance(term);
      where.push(check(term, tolerance).sql);
      parameters.push(...values(term, tolerance));
    }
  }
  return { where, parameters, spelling: spelling && terms.some(supportsSpellingTolerance) };
}

export function noteFeedTextFilter(store, user, query, options = {}) {
  const primary = noteFeedTextCore(store, user, query, options);
  const alias = noteFeedAliasPlan(store, user, query);
  if (!alias) return primary;
  const alternate = noteFeedTextCore(store, user, alias.alternate, options);
  return {
    where: [`((${primary.where.join(' AND ')}) OR (${alternate.where.join(' AND ')}))`],
    parameters: [...primary.parameters, ...alternate.parameters],
    spelling: primary.spelling || alternate.spelling,
  };
}

export function noteFeedConceptFilter(concept, { includePlaces = true } = {}) {
  const place = includePlaces ? ` || char(10) || ${notePlaceTextSQL('records')}` : '';
  const haystack = `(${searchBody('records')} || char(10) || ${searchTranscript('records')} || char(10) || ${searchAssets('records')}${place} || char(10) || COALESCE((SELECT group_concat(value,char(10)) FROM json_each(records.tags)),''))`;
  return { where: `tormie_search_concept(${haystack}, ?)`, parameters: [JSON.stringify(concept)] };
}
