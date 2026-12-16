import { parentPort, workerData } from 'node:worker_threads';
import { DatabaseSync } from 'node:sqlite';
import { WordEngine } from './word-engine.mjs';
import { noteIndexMatch } from './note-index.mjs';

const db = new DatabaseSync(workerData.path, {readOnly:true});
const get = db.prepare('SELECT snapshot FROM revisions WHERE user_id=? AND record_id=? AND version=? AND hash=?');
const active = new Map();
parentPort.on('message', ({id,user,manifest,args,shared,forget,snapshot}) => {
  if(forget){active.delete(user);return;}
  const now = new Date().toISOString();
  try {
    // A selected or filtered lookup must not inherit even candidate spellings
    // or segmentation decisions from the owner's unrestricted vocabulary.
    const engine = (shared && active.get(user)) || new WordEngine();
    function read(row) {
      const {snapshot} = get.get(user,row.id,row.version,row.hash);
      const {text,meta,kind,captured_at} = JSON.parse(snapshot);
      const derived = meta?.text_layer === 'derived_transcript' ||
        (!meta?.text_layer && meta?.source==='ios' && kind==='audio' && meta?.transcript?.derived===true);
      const available = meta?.transcript?.derived===true && typeof meta.transcript.text==='string';
      const fallback = !derived && available && (row.layer==='derived_transcript' || (!row.layer && !text.trim()));
      if (row.layer==='original_text' && derived || row.layer==='derived_transcript' && !derived && !fallback)
        throw new Error('Missing authorized text layer.');
      return {text:fallback?meta.transcript.text:text,captured_at,
        coordinate:derived||fallback?'derived_transcript':'original_text'};
    }
    if(!manifest && (!snapshot || engine.snapshot!==snapshot)){
      parentPort.postMessage({id,result:{need_manifest:true}});
      return;
    }
    const sync = manifest || (engine.dirty && engine.discovered!==now.slice(0,10))
      ? engine.synchronize(manifest ?? engine.manifest,read,now) : null;
    if(shared && manifest){
      engine.manifest=manifest;
      engine.snapshot=snapshot;
    }
    const evicted=[];
    if (shared) {
      active.delete(user);
      active.set(user,engine);
      // Bound idle workspace cache memory. Eviction never removes originals.
      if(process.memoryUsage().heapUsed>128*1024*1024 && active.size>1){
        const oldest=active.keys().next().value;
        active.delete(oldest);
        evicted.push(oldest);
      }
    }
    // FTS indexes current versions only. It narrows the possible notes,
    // never decides a hit. Include every write still waiting for FTS.
    function candidates(terms){
      const match=noteIndexMatch(user,terms.map(word=>[word]));
      if(!match)return;
      try {
        const rows=db.prepare(`SELECT record_id FROM note_fulltext WHERE note_fulltext MATCH ? AND user_id=?
          UNION SELECT record_id FROM note_fulltext_pending WHERE user_id=?`).all(match,user,user);
        return rows.map(({record_id})=>engine.docs.get(record_id)).filter(Boolean);
      } catch {
        // Very large additions can exceed SQLite's query expression depth.
        // Fall back to one complete scan of the authorized manifest.
        return undefined;
      }
    }
    const result = args ? engine.query(args,read,now,shared?candidates:undefined) : sync;
    parentPort.postMessage({id,result,evicted,owner:shared?user:null,dirtyDay:engine.dirty?engine.discovered:null});
  } catch {
    if(shared)active.delete(user);
    parentPort.postMessage({id,error:true,owner:shared?user:null});
  }
});
