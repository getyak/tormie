import { randomUUID } from 'node:crypto';
import MarkdownIt from 'markdown-it';
import { noteReferences } from '../apps/web/record-link.mjs';
import { fail, validateID } from './store.mjs';
import { recordTextLayer } from './record-text.mjs';

const saved = value => Number.isSafeInteger(value) && value > 0;
// Keep the reverse lookup proportional to authored link candidates. The
// partial index stores owner/row keys only. Parsing and authorization still
// run against the live record, including after an edit or a trash restore.
const linkCandidate = `deleted_at IS NULL AND (
  instr(text,'record=')>0 OR instr(text,'tormie://record/')>0
  OR json_type(meta,'$.annotation_source.record_id')='text')`;
const markdown = new MarkdownIt({html:false,breaks:true,linkify:true});
const validate = markdown.validateLink;
markdown.validateLink = value => validate(value) && /^(?:https?:\/\/|mailto:|#)/i.test(value);

// Only a rendered link to this installation is a citation. Code, examples,
// images and lookalike addresses never become references.
export function noteTargets(text, origins) {
  if (!text?.includes('record=') && !text?.includes('tormie://record/')) return [];
  if (/^(?:[ \t]*>[ \t]*){20}/m.test(text)) return [];
  return noteReferences(markdown.parse(text,{}),origins);
}

// A connection is an owner's bookmark between two revisions. It never edits
// either original and it grants no additional Agent access.
export function createNoteLinks(store) {
  const db = store.db;
  db.exec(`CREATE TABLE IF NOT EXISTS note_connections (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    a TEXT NOT NULL REFERENCES records(id) ON DELETE CASCADE, av INTEGER NOT NULL,
    b TEXT NOT NULL REFERENCES records(id) ON DELETE CASCADE, bv INTEGER NOT NULL,
    UNIQUE(user_id,a,b)
  );
  CREATE INDEX IF NOT EXISTS note_connections_reverse ON note_connections(user_id,b);
  CREATE INDEX IF NOT EXISTS note_link_candidates ON records(user_id) WHERE ${linkCandidate};`);
  const read = (user, id, version) => {
    store.requireAgentSource(user,id);
    return store.getRecordVersion(user,id,version,{currentTextMetadataOnly:true}).record;
  };
  function change(user, id, input) {
    const other = validateID(input?.record_id);
    if (other === id) fail(400,'same_note','Choose a different note.');
    const [a,av,b,bv] = id < other ? [id,input.version,other,input.other_version] : [other,input.other_version,id,input.version];
    read(user,a,av);
    read(user,b,bv);
    if (input.remove!==undefined) {
      db.prepare('DELETE FROM note_connections WHERE user_id=? AND id=? AND a=? AND b=? AND av=? AND bv=?')
        .run(user,validateID(input.remove),a,b,av,bv);
      return { removed:true };
    }
    const prior = db.prepare('SELECT id,av,bv FROM note_connections WHERE user_id=? AND a=? AND b=?').get(user,a,b);
    if (prior) {
      if (prior.av!==av || prior.bv!==bv) fail(409,'already_linked','These notes are connected at a different revision.');
      return {id:prior.id};
    }
    const key = randomUUID();
    db.prepare('INSERT INTO note_connections VALUES(?,?,?,?,?,?)').run(key,user,a,av,b,bv);
    return {id:key};
  }
  function list(user, id, version, origins, {exactAnchor=false,admit}={}) {
    const source = read(user,id,version), items = new Map();
    function add(ref, kind, extra={}) {
      if (!ref || ref.record_id===id || typeof ref.record_id!=='string' || !saved(ref.version)) return;
      if (exactAnchor && extra.anchor_version!==undefined && extra.anchor_version!==version) return;
      if (admit && !admit(ref,kind)) return;
      const key = ref.record_id+'@'+ref.version;
      if (items.has(key)) return;
      let note;
      try { note = read(user, ref.record_id, ref.version); }
      catch (error) { if ([400,404].includes(error.status)) return; throw error; }
      const {text,coordinate} = recordTextLayer(note);
      items.set(key,{ref:{record_id:note.id,version:note.version,coordinate},kind,
        preview:text.slice(0,600),captured_at:note.captured_at,...extra});
    }
    for (const row of db.prepare('SELECT * FROM note_connections WHERE user_id=? AND (a=? OR b=?)').all(user,id,id)) {
      const first = row.a===id;
      add({record_id:first?row.b:row.a,version:first?row.bv:row.av},'manual',
        {link_id:row.id,anchor_version:first?row.av:row.bv});
    }
    add(source.meta?.annotation_source,'parent');
    if (recordTextLayer(source).coordinate==='original_text')
      for (const target of noteTargets(source.text,origins)) add(target,'outgoing');
    const revisions = db.prepare('SELECT 1 FROM revisions WHERE user_id=? AND record_id=? AND version=?');
    const exists = v => saved(v) && (v===version || !exactAnchor && revisions.get(user,id,v));
    // Read only current incoming mentions, independent of the feed window.
    // Pre-select potential matches in SQLite before parsing Markdown.
    const candidates = db.prepare(`SELECT id,version,text,kind,meta,json_extract(meta,'$.annotation_source.record_id') AS parent,
      json_extract(meta,'$.annotation_source.version') AS original
      FROM records r WHERE user_id=? AND ${linkCandidate} AND id<>?
      AND (instr(meta,?)>0 OR instr(text,?)>0) AND ${store.agentSourcePredicate('r')}`);
    for (const row of candidates.iterate(user,id,id,id)) {
      const ref = {record_id:row.id,version:row.version};
      if (row.parent===id && exists(row.original)) add(ref,'child',{anchor_version:row.original});
      if (recordTextLayer({...row,meta:JSON.parse(row.meta)}).coordinate!=='original_text') continue;
      const citation = noteTargets(row.text,origins).find(item=>item.record_id===id && exists(item.version));
      if (citation) add(ref,'incoming',{anchor_version:citation.version});
    }
    return {items:[...items.values()]};
  }
  return {list,change};
}
